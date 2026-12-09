// Barcos de voxel fino navegando em rotas pelo mar: cargueiro com contêineres, balsa, veleiros, pesqueiro e
// lancha (modelos em boatmodel). Jogam com as ondas, dão passagem ao maior e buzinam; à noite acendem as luzes
// de navegação e as janelas. Explosões, golpes, tiros e pedaços caindo arrancam pedaços do casco (os voxels
// finos, com cacos da cor de cada peça) e o fogo vai tostando a pintura; casco furado embaixo da linha d'água
// ou fogo a bordo: o barco aderna, empina a proa e afunda; já embaixo d'água vira um destroço que desce até o
// fundo e, um tempo depois, outro aparece longe da câmera.
// A malha de cada barco é feita em fatias de SW voxels finos (só as fatias atingidas são refeitas).
import * as THREE from 'three';
import { M, SOUND, KIND, K_STRUCT, K_GRANULAR, hash3 } from './materials';
import { seaH, seaSlope, addRipple } from './waves';
import { U } from './render';
import { carve, type CarveResult } from './destroy';
import { P_NOSETTLE } from './debris';
import { meshVehicle, makeVehMaterial } from './vmesh';
import { VS, type VModel } from './vehmodel';
import { BOAT_MAKERS, type BoatKind, type BoatModel } from './boatmodel';
import type { Game } from './game';
import type { Hit } from './raycast';

export type { BoatKind } from './boatmodel';
export interface BoatRoute { kind: BoatKind; path: [number, number][]; speed?: number }

const MODELS: Record<BoatKind, { rank: number; speed: number; horn: number }> = {
  cargo: { rank: 4, speed: 5, horn: 1 },
  ferry: { rank: 3, speed: 7, horn: 1 },
  fish: { rank: 2, speed: 5.5, horn: 0.5 },
  sail: { rank: 1, speed: 4.5, horn: 0 },
  speed: { rank: 0, speed: 14, horn: 0.3 },
  tour: { rank: 2, speed: 5, horn: 0.4 },
  barge: { rank: 3, speed: 3.6, horn: 0.6 },
};

// ---------- moldes: modelo fino, malha inteira (compartilhada por quem ainda não levou dano) e ocupação ----------
/** largura da fatia de malha (voxels finos em x) e a folga de vizinhos de cada lado (normal lisa e oclusão) */
const SW = 40, SP = 5;
interface Proto { bm: BoatModel; geo: [THREE.BufferGeometry, THREE.BufferGeometry][]; occ: Uint16Array }
const PROTOS = new Map<BoatKind, Proto>();
let MAT_O: THREE.MeshStandardMaterial | null = null, MAT_G: THREE.MeshStandardMaterial | null = null;

/** malha da fatia s (x de s·SW a (s+1)·SW) */
function meshSlice(m: VModel, s: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const x0 = s * SW, x1 = Math.min(m.nx, x0 + SW);
  const a = Math.max(0, x0 - SP), b = Math.min(m.nx, x1 + SP), w = b - a;
  const { ny, nz } = m;
  const vox = new Uint8Array(w * ny * nz), shade = new Uint8Array(vox.length);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
    const o = m.nx * (z + nz * y), p = w * (z + nz * y);
    vox.set(m.vox.subarray(o + a, o + b), p);
    shade.set(m.shade.subarray(o + a, o + b), p);
  }
  const [go, gg] = meshVehicle({ ...m, nx: w, vox, shade }, [x0 - a, x1 - a], { faceW: 0.32, minDot: 0.02, softAO: true });
  go.translate(a * VS, 0, 0); gg.translate(a * VS, 0, 0);
  return [go, gg];
}

/** quantos voxels finos há em cada voxel do mundo do barco */
function occupancy(bm: BoatModel) {
  const { m, F, L, H, W } = bm, occ = new Uint16Array(L * H * W);
  for (let y = 0; y < m.ny; y++) for (let z = 0; z < m.nz; z++) for (let x = 0; x < m.nx; x++)
    if (m.vox[x + m.nx * (z + m.nz * y)]) occ[((x / F) | 0) + L * (((z / F) | 0) + W * ((y / F) | 0))]++;
  return occ;
}

function proto(kind: BoatKind): Proto {
  let p = PROTOS.get(kind);
  if (!p) {
    const bm = BOAT_MAKERS[kind]();
    const geo: [THREE.BufferGeometry, THREE.BufferGeometry][] = [];
    for (let s = 0; s * SW < bm.m.nx; s++) geo.push(meshSlice(bm.m, s));
    p = { bm, geo, occ: occupancy(bm) };
    PROTOS.set(kind, p);
  }
  return p;
}

// ---------- rota: spline fechada amostrada a cada ~1 voxel ----------
class Path {
  px: Float32Array; pz: Float32Array; len: number; n: number;
  constructor(cp: [number, number][]) {
    const raw: number[] = [];
    const n = cp.length;
    for (let i = 0; i < n; i++) {
      const p0 = cp[(i - 1 + n) % n], p1 = cp[i], p2 = cp[(i + 1) % n], p3 = cp[(i + 2) % n];
      for (let k = 0; k < 24; k++) {
        const t = k / 24, t2 = t * t, t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        raw.push(f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]));
      }
    }
    // reamostra por comprimento
    const xs: number[] = [], zs: number[] = [];
    let acc = 0;
    xs.push(raw[0]); zs.push(raw[1]);
    for (let i = 2; i <= raw.length; i += 2) {
      const ax = raw[i - 2], az = raw[i - 1], bx = raw[i % raw.length], bz = raw[(i + 1) % raw.length];
      const d = Math.hypot(bx - ax, bz - az);
      acc += d;
      while (acc >= 1) {
        acc -= 1;
        const t = 1 - acc / Math.max(1e-6, d);
        xs.push(ax + (bx - ax) * t); zs.push(az + (bz - az) * t);
      }
    }
    this.px = new Float32Array(xs); this.pz = new Float32Array(zs);
    this.n = xs.length; this.len = xs.length;
  }
  at(s: number, out: THREE.Vector3) {
    const n = this.n;
    s = ((s % n) + n) % n;
    const i = Math.floor(s), f = s - i, j = (i + 1) % n;
    return out.set(this.px[i] + (this.px[j] - this.px[i]) * f, 0, this.pz[i] + (this.pz[j] - this.pz[i]) * f);
  }
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'XYZ'), _sl = { x: 0, z: 0 }, _yAxis = new THREE.Vector3(0, 1, 0), _lc = new THREE.Color();

// ---------- esteira: faixa de espuma deitada na água, abrindo em V atrás do barco ----------
const WAKE_N = 72, WAKE_AGE = 10, WAKE_STEP = 2, WAKE_W = 5;
let foamTex: THREE.Texture | null = null;
function makeFoamTex() {
  if (foamTex) return foamTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 230; i++) {
    const px = Math.random() * 128, py = Math.random() * 128, r = 2 + Math.random() * 7;
    for (const ox of [-128, 0, 128]) for (const oy of [-128, 0, 128]) {
      const gr = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.beginPath(); x.arc(px + ox, py + oy, r, 0, 7); x.fill();
    }
  }
  foamTex = new THREE.CanvasTexture(c);
  foamTex.wrapS = foamTex.wrapT = THREE.RepeatWrapping;
  foamTex.colorSpace = THREE.SRGBColorSpace;
  return foamTex;
}
// perfil de cada fileira (de bombordo a boreste): braços do V nas bordas, água revolta no meio
const W_U = [-1, -0.5, 0, 0.5, 1];

class Wake {
  xs = new Float32Array(WAKE_N); zs = new Float32Array(WAKE_N); ts = new Float32Array(WAKE_N);
  vs = new Float32Array(WAKE_N); ds = new Float32Array(WAKE_N);
  n = 0; head = 0; odo = 0; lastX = 0; lastZ = 0;
  pos = new Float32Array(WAKE_N * WAKE_W * 3); col = new Float32Array(WAKE_N * WAKE_W * 4); uv = new Float32Array(WAKE_N * WAKE_W * 2);
  geo = new THREE.BufferGeometry(); mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial;
  constructor(scene: THREE.Scene) {
    const idx: number[] = [];
    for (let i = 0; i < WAKE_N - 1; i++) for (let j = 0; j < WAKE_W - 1; j++) {
      const a = i * WAKE_W + j, b = a + 1, c = a + WAKE_W, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.MeshBasicMaterial({ map: makeFoamTex(), vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }
  reset(x: number, z: number) { this.n = 0; this.lastX = x; this.lastZ = z; }
  /** Marca um ponto novo quando o barco andou WAKE_STEP. */
  feed(x: number, z: number, v: number, t: number) {
    const d = Math.hypot(x - this.lastX, z - this.lastZ);
    this.odo += d; this.lastX = x; this.lastZ = z;
    if (v < 0.6) return;
    const last = this.n ? (this.head - 1 + WAKE_N) % WAKE_N : -1;
    if (last >= 0 && Math.hypot(x - this.xs[last], z - this.zs[last]) < WAKE_STEP) return;
    const i = this.head; this.head = (this.head + 1) % WAKE_N; this.n = Math.min(WAKE_N, this.n + 1);
    this.xs[i] = x; this.zs[i] = z; this.ts[i] = t; this.vs[i] = v; this.ds[i] = this.odo;
  }
  /** Refaz a faixa (a ponta nova fica colada na popa, se o barco ainda existe). */
  draw(hx: number, hz: number, alive: boolean, beam: number, WL: number, t: number, light: THREE.Color) {
    const P = this.pos, C = this.col, UV = this.uv;
    let k = 0;
    const pts: number[] = [];
    if (alive) pts.push(hx, hz, t, 0, this.odo);
    for (let j = 0; j < this.n; j++) {
      const i = (this.head - 1 - j + WAKE_N * 2) % WAKE_N;
      if (t - this.ts[i] > WAKE_AGE) break;
      pts.push(this.xs[i], this.zs[i], this.ts[i], this.vs[i], this.ds[i]);
    }
    const m = pts.length / 5;
    if (m < 2) { this.geo.setDrawRange(0, 0); return; }
    for (let p = 0; p < m; p++) {
      const x = pts[p * 5], z = pts[p * 5 + 1], age = t - pts[p * 5 + 2], v = Math.max(pts[p * 5 + 3], alive && p === 0 ? pts[8] : 0);
      // direção local da trilha
      const a = Math.max(0, p - 1), b = Math.min(m - 1, p + 1);
      let tx = pts[a * 5] - pts[b * 5], tz = pts[a * 5 + 1] - pts[b * 5 + 1];
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const hw = Math.min(11, beam * 0.55 + 0.2 * v * age);
      const life = 1 - age / WAKE_AGE;
      const edge = 0.42 * life * Math.min(1, age * 3 + 0.35), mid = 0.7 * Math.max(0, 1 - age / 2.4);
      for (let q = 0; q < WAKE_W; q++) {
        const u = W_U[q], au = Math.abs(u);
        const wx = x - tz * u * hw, wz = z + tx * u * hw;
        P[k * 3] = wx; P[k * 3 + 1] = WL + 1 - 0.1 + seaH(wx, wz, t); P[k * 3 + 2] = wz;
        const al = au > 0.9 ? edge : au > 0.4 ? edge * 0.35 + mid * 0.5 : mid;
        C[k * 4] = light.r; C[k * 4 + 1] = light.g; C[k * 4 + 2] = light.b; C[k * 4 + 3] = al;
        UV[k * 2] = (u * 0.5 + 0.5) * Math.max(1, hw / 6); UV[k * 2 + 1] = pts[p * 5 + 4] / 14;
        k++;
      }
    }
    this.geo.setDrawRange(0, (m - 1) * (WAKE_W - 1) * 6);
    for (const at of ['position', 'color', 'uv']) (this.geo.getAttribute(at) as THREE.BufferAttribute).needsUpdate = true;
  }
  dispose(scene: THREE.Scene) { scene.remove(this.mesh); this.geo.dispose(); this.mat.dispose(); }
}

interface Slice { o: THREE.Mesh; g: THREE.Mesh; dirty: boolean }

export class Boat {
  bm!: BoatModel;
  /** cópia do modelo fino deste barco (leva o dano) */
  m!: VModel;
  F = 4;
  /** comprimento, altura e boca (voxels do mundo) e a linha d'água */
  L = 1; H = 1; W = 1; wl = 1;
  /** voxels finos em cada voxel do mundo (encostar, destroço) */
  occ!: Uint16Array;
  wake!: Wake;
  total = 0; count = 0; leak = 0;
  group = new THREE.Group();
  /** malhas (escala e deslocamento do modelo fino) */
  inner = new THREE.Group();
  slices: Slice[] = [];
  pos = new THREE.Vector3();
  quat = new THREE.Quaternion();
  yaw = 0; pitch = 0; roll = 0; v = 0; s = 0;
  alive = false; doomT = -1; sinkT = -1; respawnT = 0; burnT = 0; scorchT = 0; hornT = 20 + Math.random() * 40; blockT = 0; wakeT = 0;
  ramT = 0; founded = false;
  pivot = new THREE.Vector3();
  radius = 1;
  def: { rank: number; speed: number; horn: number };
  constructor(public id: number, public kind: BoatKind, public path: Path, public speed: number) {
    this.def = MODELS[kind];
    this.group.add(this.inner);
  }
}

const _r = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();
const _matN = new Float32Array(256);

export class Boats {
  list: Boat[] = [];
  sunk = 0;
  onSink: ((b: Boat) => void) | null = null;
  constructor(public g: Game) {}

  setup(routes: BoatRoute[] | undefined) {
    this.clear();
    if (!routes) return;
    routes.forEach((r, i) => {
      const b = new Boat(i, r.kind, new Path(r.path), r.speed ?? MODELS[r.kind].speed);
      this.g.render.scene.add(b.group);
      b.wake = new Wake(this.g.render.scene);
      this.list.push(b);
      // largadas espalhadas pelo laço (barcos que dividem a mesma rota não nascem grudados)
      this.launch(b, ((i + 0.5) / routes.length + (Math.random() - 0.5) * 0.12) * b.path.len);
    });
  }

  clear() {
    for (const b of this.list) {
      this.g.render.scene.remove(b.group);
      const P = PROTOS.get(b.kind);
      for (const sl of b.slices) for (const mesh of [sl.o, sl.g]) if (!P || !P.geo.some((g) => g[0] === mesh.geometry || g[1] === mesh.geometry)) mesh.geometry.dispose();
      b.wake?.dispose(this.g.render.scene);
    }
    this.list.length = 0;
  }

  get any() { return this.list.length > 0; }

  /** Rebobinar: barco furado volta inteiro onde está; afundado volta já (longe da câmera). */
  renew() {
    for (const b of this.list) {
      if (!b.alive) { b.respawnT = Math.min(b.respawnT, 0.05); continue; }
      if (b.count < b.total || b.leak > 0 || b.doomT >= 0 || b.burnT > 0) this.launch(b, b.s);
    }
  }

  private launch(b: Boat, s: number) {
    const P = proto(b.kind), bm = P.bm;
    b.bm = bm; b.F = bm.F; b.L = bm.L; b.H = bm.H; b.W = bm.W; b.wl = bm.wl;
    b.m = { ...bm.m, vox: bm.m.vox.slice(), shade: bm.m.shade.slice() };
    b.occ = P.occ.slice();
    b.total = b.count = bm.m.count; b.leak = 0;
    b.pivot.set(b.L / 2, b.wl, b.W / 2);
    b.radius = Math.hypot(b.L, b.H, b.W) * 0.5;
    b.alive = true; b.founded = false; b.doomT = -1; b.sinkT = -1; b.burnT = 0; b.blockT = 0; b.pitch = 0; b.roll = 0;
    b.s = s; b.v = b.speed;
    b.group.visible = true;
    this.slicesFor(b, P);
    this.place(b, 0, true);
    const fx = Math.cos(b.yaw), fz = -Math.sin(b.yaw);
    b.wake.reset(b.pos.x - fx * b.L * 0.42, b.pos.z - fz * b.L * 0.42);
  }

  /** malhas do barco: começa com as do molde (compartilhadas) */
  private slicesFor(b: Boat, P: Proto) {
    if (!MAT_O) { MAT_O = makeVehMaterial(false); MAT_G = makeVehMaterial(true); }
    b.inner.scale.setScalar(8 / b.F);
    b.inner.position.copy(b.pivot).negate();
    while (b.slices.length < P.geo.length) {
      const o = new THREE.Mesh(P.geo[0][0], MAT_O);
      o.castShadow = true; o.receiveShadow = true;
      const g = new THREE.Mesh(P.geo[0][1], MAT_G!);
      g.renderOrder = 2;
      b.inner.add(o, g);
      b.slices.push({ o, g, dirty: false });
    }
    for (let i = 0; i < b.slices.length; i++) {
      const sl = b.slices[i];
      this.setGeo(sl.o, P.geo[i][0], P); this.setGeo(sl.g, P.geo[i][1], P);
      sl.dirty = false;
    }
  }

  /** troca a malha; a velha só é descartada se não for a do molde */
  private setGeo(mesh: THREE.Mesh, geo: THREE.BufferGeometry, P: Proto) {
    const old = mesh.geometry;
    if (old === geo) return;
    mesh.geometry = geo;
    if (!P.geo.some((g) => g[0] === old || g[1] === old)) old.dispose();
  }

  /** refaz até `budget` fatias sujas; devolve quantas refez */
  private remesh(b: Boat, budget: number) {
    const P = proto(b.kind);
    let n = 0;
    for (let i = 0; i < b.slices.length && n < budget; i++) {
      const sl = b.slices[i];
      if (!sl.dirty) continue;
      sl.dirty = false; n++;
      const [go, gg] = meshSlice(b.m, i);
      this.setGeo(sl.o, go, P); this.setGeo(sl.g, gg, P);
    }
    return n;
  }

  /** fatias que mudaram (voxels finos x0..x1 mexidos; os vizinhos até SP entram na normal e na oclusão) */
  private markDirty(b: Boat, x0: number, x1: number) {
    const a = Math.max(0, Math.floor((x0 - SP) / SW)), z = Math.min(b.slices.length - 1, Math.floor((x1 + SP) / SW));
    for (let i = a; i <= z; i++) b.slices[i].dirty = true;
  }

  /** Posição na rota + ondas (balanço) + adernar quando está afundando (e empinar no fim). */
  private place(b: Boat, dt: number, snap = false) {
    const t = U.uTime.value, WL = this.g.world.seaLevel;
    b.path.at(b.s, _v);
    const ahead = b.path.at(b.s + Math.max(3, b.L * 0.3), _w);
    const yaw = Math.atan2(-(ahead.z - _v.z), ahead.x - _v.x);
    let dy = yaw - b.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
    const turn = snap ? 0 : dy / Math.max(1e-3, dt);
    b.yaw = snap ? yaw : b.yaw + dy * Math.min(1, dt * 3);
    const h = seaH(_v.x, _v.z, t);
    seaSlope(_v.x, _v.z, t, _sl);
    const cx = Math.cos(b.yaw), sz = -Math.sin(b.yaw);
    const along = _sl.x * cx + _sl.z * sz, across = -_sl.x * sz + _sl.z * cx;
    const big = Math.min(1, 10 / b.L); // navio grande balança menos
    const doom = b.doomT >= 0 ? Math.min(1, b.doomT / 3.5) : 0;
    const sk = b.sinkT > 0 ? b.sinkT : 0;
    const tp = Math.atan(along) * 0.9 * big + doom * 0.12 + Math.min(0.5, sk * 0.07);
    const tr = -Math.atan(across) * 0.9 * big - Math.max(-0.2, Math.min(0.2, turn * b.v * 0.004)) + doom * 0.38 + Math.min(0.25, sk * 0.03);
    const k = snap ? 1 : Math.min(1, dt * 2.5);
    b.pitch += (tp - b.pitch) * k; b.roll += (tr - b.roll) * k;
    b.pos.set(_v.x, WL + 1 - 0.17 + h * 0.85 * (1 - doom * 0.5) - doom * (b.wl + 1.5) - (sk * 0.8 + sk * sk * 0.32), _v.z);
    // ordem: guinada, depois balanço (eixo da quilha) e arfagem (proa sobe/desce)
    b.quat.setFromAxisAngle(_yAxis, b.yaw);
    _q.setFromEuler(_e.set(b.roll, 0, b.pitch, 'XYZ'));
    b.quat.multiply(_q);
    b.group.position.copy(b.pos);
    b.group.quaternion.copy(b.quat);
  }

  update(dt: number) {
    if (!this.list.length) return;
    const g = this.g, cam = g.render.camera.position;
    const tNow = U.uTime.value, light = _lc.copy(g.fx.light).multiplyScalar(1.25);
    light.r = Math.min(1, light.r); light.g = Math.min(1, light.g); light.b = Math.min(1, light.b);
    if (MAT_O && MAT_G) { const env = g.render.matOpaque.envMapIntensity; MAT_O.envMapIntensity = env * 1.1; MAT_G.envMapIntensity = env * 1.6; }
    for (const b of this.list) {
      // esteira (continua sumindo mesmo depois do naufrágio)
      {
        const fx = Math.cos(b.yaw), fz = -Math.sin(b.yaw);
        const sx = b.pos.x - fx * b.L * 0.42, sz = b.pos.z - fz * b.L * 0.42;
        const on = b.alive && b.doomT < 0;
        if (on) b.wake.feed(sx, sz, b.v, tNow);
        b.wake.draw(sx, sz, on, b.W, g.world.seaLevel, tNow, light);
      }
      if (!b.alive) {
        b.respawnT -= dt;
        if (b.respawnT <= 0) {
          // volta longe da câmera
          let best = 0, bd = -1;
          for (let s = 0; s < b.path.len; s += 8) { b.path.at(s, _v); const d = _v.distanceTo(_w.set(cam.x, _v.y, cam.z)); if (d > bd) { bd = d; best = s; } }
          this.launch(b, best);
        }
        continue;
      }
      // velocidade: dá passagem para quem é maior; para diante de obstáculo
      let target = b.doomT >= 0 ? 0 : b.speed;
      const fx = Math.cos(b.yaw), fz = -Math.sin(b.yaw);
      for (const o of this.list) {
        if (o === b || !o.alive) continue;
        if (o.def.rank < b.def.rank || (o.def.rank === b.def.rank && o.id > b.id)) continue;
        const dx = o.pos.x - b.pos.x, dz = o.pos.z - b.pos.z;
        const fwd = dx * fx + dz * fz, side = Math.abs(-dx * fz + dz * fx);
        const reach = (b.L + o.L) * 0.5 + 12;
        if (fwd > 0 && fwd < reach && side < (b.W + o.L) * 0.5 + 4) target = Math.min(target, b.speed * Math.max(0, (fwd - reach * 0.55) / (reach * 0.45)));
      }
      // proa batendo em algo (destroços, construção)
      const w = g.world, WL = w.seaLevel;
      const bx = b.pos.x + fx * (b.L * 0.5 + 1.5), bz = b.pos.z + fz * (b.L * 0.5 + 1.5);
      const ix = Math.floor(bx), iz = Math.floor(bz);
      const blk = w.solid(ix, WL + 1, iz) ? WL + 1 : w.solid(ix, WL, iz) ? WL : -1;
      if (blk >= 0 && b.doomT < 0) {
        target = 0; b.blockT += dt;
        // entulho solto ou pedaço de ponte na frente: depois de buzinar um pouco, vai empurrando e abrindo caminho
        const m = w.get(ix, blk, iz);
        if (b.blockT > 5 && (KIND[m] === K_STRUCT || KIND[m] === K_GRANULAR) && (b.ramT -= dt) <= 0) {
          b.ramT = 0.35;
          const res = carve(g, bx + fx, blk + 0.5, bz + fz, Math.min(3.2, 1.2 + b.W * 0.22), {
            speed: 5, push: [fx * 5, 2, fz * 5], noise: 0.25, quiet: true, maxP: 120,
            filter: (mm) => KIND[mm] === K_STRUCT || KIND[mm] === K_GRANULAR,
          });
          if (res.count) { g.stats.destroyed += res.count; g.sfx.hit(2, 0.5, cam.distanceTo(b.pos)); b.v = Math.max(b.v, 0.8); }
        }
      } else b.blockT = 0;
      b.v += (target - b.v) * Math.min(1, dt * (target < b.v ? 1.6 : 0.5));
      b.s += b.v * dt;
      this.place(b, dt);
      // buzina de vez em quando (ou quando está travado)
      b.hornT -= dt;
      if (b.hornT <= 0) {
        b.hornT = 35 + Math.random() * 50;
        const d = cam.distanceTo(b.pos);
        if (b.def.horn > 0 && d < 220 && Math.random() < b.def.horn) g.sfx.horn(d, b.def.rank >= 3);
      }
      if (b.blockT > 3 && b.hornT > 6) { b.hornT = 6; g.sfx.horn(cam.distanceTo(b.pos), b.def.rank >= 3); }
      // proa abrindo a água (lancha levanta borrifo)
      b.wakeT -= dt;
      if (b.v > 6 && b.wakeT <= 0 && b.doomT < 0) {
        b.wakeT = 0.09;
        const px = b.pos.x + fx * b.L * 0.4, pz = b.pos.z + fz * b.L * 0.4;
        g.fx.splash(px, WL + 1 + seaH(px, pz, tNow) * 0.85, pz, b.v * 0.35);
      }
      // fogo a bordo: chamas e a pintura tostando aos poucos
      if (b.burnT > 0) {
        b.burnT -= dt;
        for (let i = 0; i < 3; i++) {
          const p = this.randomTop(b, _v);
          if (p) { g.fx.flame(p.x, p.y + 0.6, p.z, 1.3 + Math.random()); if (Math.random() < 0.25) g.fx.fireSmoke(p.x, p.y + 2, p.z, 2.6); }
        }
        if ((b.scorchT -= dt) <= 0) {
          b.scorchT = 0.3;
          const p = this.randomTop(b, _v);
          if (p) this.scorch(b, p.x, p.y - 0.4, p.z, 1 + Math.random() * 0.9);
        }
        if (b.burnT <= 0 && b.doomT < 0) b.doomT = 0;
      }
      // naufrágio: aderna, depois empina e desce; já embaixo d'água vira destroço que vai até o fundo
      if (b.doomT >= 0) {
        b.doomT += dt;
        // borbulha e espirra rente ao casco
        if (Math.random() < dt * (b.sinkT >= 0 ? 6 : 3)) {
          const a = (Math.random() - .5) * b.L * 0.8, side = Math.random() < 0.5 ? -1 : 1;
          const px = b.pos.x + fx * a - fz * side * b.W * 0.5, pz = b.pos.z + fz * a + fx * side * b.W * 0.5;
          g.fx.splash(px, WL + 1 + seaH(px, pz, tNow) * 0.85, pz, b.sinkT >= 0 ? 4.5 : 3);
        }
        if (b.doomT > 3.5 && b.sinkT < 0) { b.sinkT = 0; this.founder(b); }
        if (b.sinkT >= 0) {
          b.sinkT += dt;
          if (b.sinkT > 12 || this.submerged(b)) this.wreck(b);
        }
      }
    }
    // malhas das fatias atingidas: uma por quadro no mínimo, mais só enquanto couber em ~6 ms (fatia de navio ~15 ms)
    const t0 = performance.now();
    let done = 0;
    for (const b of this.list) {
      if (!b.alive) continue;
      while ((done === 0 || performance.now() - t0 < 6) && this.remesh(b, 1)) done++;
      if (done && performance.now() - t0 >= 6) break;
    }
    this.navLights();
  }

  /** Luzes de navegação brilhando na neblina à noite. */
  private navLights() {
    const k = U.uCarLights.value as number, vol = this.g.render.vol;
    if (k < 0.02 || !vol.enabled) return;
    const cam = this.g.render.camera.position;
    for (const b of this.list) {
      if (!b.alive || b.sinkT >= 0 || b.pos.distanceToSquared(cam) > 320 * 320) continue;
      for (const l of b.bm.lights) {
        this.toWorld(b, l.x / b.F, l.y / b.F, l.z / b.F, _r);
        vol.point(_r, l.c, 260 * l.k * k);
      }
    }
  }

  /** O topo do barco já foi para baixo d'água? */
  private submerged(b: Boat) {
    let top = -1e9;
    for (let i = 0; i < 8; i++) {
      this.toWorld(b, i & 1 ? b.L : 0, i & 2 ? b.H : 0, i & 4 ? b.W : 0, _r);
      top = Math.max(top, _r.y);
    }
    return top < this.g.world.seaLevel + 0.4;
  }

  /** Um ponto em cima do barco (para chamas). */
  private randomTop(b: Boat, out: THREE.Vector3) {
    const { nx, ny, nz, vox } = b.m, F = b.F;
    for (let tries = 0; tries < 12; tries++) {
      const x = (Math.random() * nx) | 0, z = (Math.random() * nz) | 0;
      for (let y = ny - 1; y >= 0; y--) if (vox[x + nx * (z + nz * y)]) return this.toWorld(b, (x + .5) / F, (y + 1) / F, (z + .5) / F, out);
    }
    return null;
  }

  toWorld(b: Boat, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    return out.set(lx - b.pivot.x, ly - b.pivot.y, lz - b.pivot.z).applyQuaternion(b.quat).add(b.pos);
  }
  toLocal(b: Boat, x: number, y: number, z: number, out: THREE.Vector3) {
    _qi.copy(b.quat).invert();
    return out.set(x - b.pos.x, y - b.pos.y, z - b.pos.z).applyQuaternion(_qi).add(b.pivot);
  }

  /** Começou a afundar de vez (conta o naufrágio). */
  private founder(b: Boat) {
    if (b.founded) return;
    b.founded = true;
    this.sunk++;
    addRipple(b.pos.x, b.pos.z, Math.min(1.2, 0.3 + b.L * 0.02), U.uTime.value);
    this.onSink?.(b);
  }

  /** Tornado, tsunami: quem `pred` escolher vira destroço na hora. Devolve quantos. */
  wreckIf(pred: (b: Boat) => boolean) {
    let n = 0;
    for (const b of this.list) if (b.alive && pred(b)) { this.wreck(b); n++; }
    return n;
  }

  /** Vira destroço (voxels do mundo, a cor que mais aparece em cada um) e desce até o fundo. */
  private wreck(b: Boat) {
    if (!b.alive) return;
    this.founder(b);
    b.alive = false;
    b.group.visible = false;
    b.respawnT = 28 + Math.random() * 15;
    const { L, H, W, F, m, bm } = b;
    const mat = new Uint8Array(L * H * W), tint = new Uint8Array(mat.length);
    const cnt = new Uint16Array(32);
    const thr = Math.max(1, Math.round(F * F * F * 0.04));
    for (let cy = 0; cy < H; cy++) for (let cz = 0; cz < W; cz++) for (let cx = 0; cx < L; cx++) {
      const ci = cx + L * (cz + W * cy);
      if (b.occ[ci] < thr) continue;
      cnt.fill(0);
      let burnt = 0, n = 0;
      for (let y = cy * F; y < cy * F + F; y++) for (let z = cz * F; z < cz * F + F; z++) {
        const o = m.nx * (z + m.nz * y);
        for (let x = cx * F; x < cx * F + F; x++) {
          const c = m.vox[o + x];
          if (!c) continue;
          cnt[c]++; n++;
          if (m.shade[o + x] >= 128) burnt++;
        }
      }
      let best = 0;
      for (let c = 1; c < 32; c++) if (cnt[c] > cnt[best]) best = c;
      if (!best) continue;
      mat[ci] = bm.wm[best];
      tint[ci] = burnt * 2 > n ? 170 : 0;
    }
    _v.copy(b.pos).sub(_w.copy(b.pivot).applyQuaternion(b.quat));
    const fwd = new THREE.Vector3(Math.cos(b.yaw), 0, -Math.sin(b.yaw));
    const sk = Math.max(0, b.sinkT);
    const vel = fwd.clone().multiplyScalar(b.v * 0.5).setY(-Math.min(6, 1 + 0.64 * sk));
    const body = this.g.bodies.fromVoxels(mat, tint, L, H, W, _v, b.quat, vel, 0.93);
    // continua adernando para o mesmo lado enquanto desce
    if (body) body.ang.copy(fwd).multiplyScalar(0.06).add(_w.set((Math.random() - .5) * 0.04, (Math.random() - .5) * 0.04, (Math.random() - .5) * 0.04));
    addRipple(b.pos.x, b.pos.z, Math.min(1.2, 0.3 + b.L * 0.02), U.uTime.value);
  }

  /** Fogo tostando a pintura em volta de um ponto (mundo). */
  private scorch(b: Boat, wx: number, wy: number, wz: number, r: number) {
    const F = b.F, { nx, ny, nz, vox, shade } = b.m;
    const lp = this.toLocal(b, wx, wy, wz, _w), fx = lp.x * F, fy = lp.y * F, fz = lp.z * F, R = r * F;
    const x0 = Math.max(0, Math.floor(fx - R)), x1 = Math.min(nx - 1, Math.floor(fx + R));
    const y0 = Math.max(0, Math.floor(fy - R)), y1 = Math.min(ny - 1, Math.floor(fy + R));
    const z0 = Math.max(0, Math.floor(fz - R)), z1 = Math.min(nz - 1, Math.floor(fz + R));
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = x + nx * (z + nz * y);
      if (!vox[i]) continue;
      const d = Math.hypot(x + .5 - fx, y + .5 - fy, z + .5 - fz) / R;
      if (d > 0.7 + hash3(x >> 1, y >> 1, z >> 1, 3) * 0.45) continue;
      const v = Math.min(255, 140 + Math.floor((1 - d) * 100 + hash3(x, y, z, 4) * 20));
      if (v > shade[i]) { shade[i] = v; n++; }
    }
    if (n) this.markDirty(b, x0, x1);
  }

  /** Caco de um voxel fino (cor da peça; queimado escurece). */
  private chip(b: Boat, x: number, y: number, z: number, c: number, sh: number, cx: number, cy: number, cz: number, speed: number) {
    const F = b.F, e = b.m.pal[c];
    const p = this.toWorld(b, (x + .5) / F, (y + .5) / F, (z + .5) / F, _r);
    const col = e.glass ? 0xc9d8d6 : e.c;
    let rr = ((col >> 16) & 255) / 255, gg = ((col >> 8) & 255) / 255, bb = (col & 255) / 255;
    if (sh >= 128) { const k = 0.5 + (sh - 128) / 254; rr *= 1 - k; gg *= 1 - k; bb *= 1 - k; }
    const dx = p.x - cx, dy = p.y - cy + 0.6, dz = p.z - cz, l = Math.hypot(dx, dy, dz) || 1;
    const f = speed * (0.4 + Math.random() * 0.8) / l;
    this.g.debris.spawnRGB(p.x, p.y, p.z, dx * f + (Math.random() - .5) * 3, dy * f + Math.random() * 3 + 1, dz * f + (Math.random() - .5) * 3,
      rr * rr, gg * gg, bb * bb, (1.1 + Math.random() * 0.9) / F, P_NOSETTLE, b.bm.wm[c] || M.METAL);
  }

  /** Estrago de um golpe/explosão em (cx,cy,cz) raio r (mundo). Devolve quanto saiu (em voxels do mundo). */
  hit(cx: number, cy: number, cz: number, r: number, speed: number, fire = false, res?: CarveResult) {
    let any = 0;
    for (const b of this.list) {
      if (!b.alive) continue;
      if (b.pos.distanceTo(_v.set(cx, cy, cz)) > r + b.radius + 1) continue;
      const F = b.F, inv = 1 / F, { nx, ny, nz, vox, shade } = b.m, hard = b.bm.hard, wm = b.bm.wm;
      const lp = this.toLocal(b, cx, cy, cz, _w);
      const fx = lp.x * F, fy = lp.y * F, fz = lp.z * F;
      const fireR = fire ? 1.6 : 0, R = (r + fireR) * F + 1;
      const x0 = Math.max(0, Math.floor(fx - R)), x1 = Math.min(nx - 1, Math.floor(fx + R));
      const y0 = Math.max(0, Math.floor(fy - R)), y1 = Math.min(ny - 1, Math.floor(fy + R));
      const z0 = Math.max(0, Math.floor(fz - R)), z1 = Math.min(nz - 1, Math.floor(fz + R));
      if (x0 > x1 || y0 > y1 || z0 > z1) continue;
      const WLf = b.wl * F;
      const pDeb = Math.min(1, 240 / Math.max(1, 4 * (r * F) ** 3));
      const chunkP = r >= 2 && this.g.debris.free > 500 ? 0.8 / (F * F * F) : 0;
      let removed = 0, below = 0, touched = 0, mx0 = 1e9, mx1 = -1, chunks = 0;
      if (res) _matN.fill(0);
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const row = nx * (z + nz * y);
        for (let x = x0; x <= x1; x++) {
          const i = row + x, c = vox[i];
          if (!c) continue;
          const d = Math.hypot(x + .5 - fx, y + .5 - fy, z + .5 - fz) * inv;
          const lim = r * (0.8 + hash3(x >> 1, y >> 1, z >> 1, b.id + 7) * 0.4) * (1 - hard[c] * 0.25);
          if (d > lim) {
            if (fire && d < lim + fireR) {
              const v = Math.min(255, 140 + Math.floor((1 - (d - lim) / fireR) * 105));
              if (v > shade[i]) { shade[i] = v; touched++; if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; }
            }
            continue;
          }
          vox[i] = 0; removed++;
          if (x < mx0) mx0 = x; if (x > mx1) mx1 = x;
          if (y < WLf) below++;
          const ci = ((x * inv) | 0) + b.L * (((z * inv) | 0) + b.W * ((y * inv) | 0));
          if (b.occ[ci]) b.occ[ci]--;
          const wmat = wm[c];
          if (res) { res.sounds[SOUND[wmat]] += inv * inv * inv; _matN[wmat] += inv * inv * inv; }
          if (Math.random() < pDeb && this.g.debris.free > 200) this.chip(b, x, y, z, c, shade[i], cx, cy, cz, speed);
          // lascas grandes (pedaço de chapa) em explosão
          if (chunkP && chunks < 40 && Math.random() < chunkP) {
            const p = this.toWorld(b, (x + .5) * inv, (y + .5) * inv, (z + .5) * inv, _r);
            const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, dd = Math.hypot(dx, dy, dz) + 0.3, f = speed * (0.5 + Math.random() * 0.8) / dd;
            this.g.debris.spawn(p.x, p.y, p.z, dx * f + (Math.random() - .5) * 4, dy * f + Math.random() * speed * 0.4 + 2, dz * f + (Math.random() - .5) * 4,
              wmat, shade[i] >= 128 ? 170 : 0, 0.45 + Math.random() * 0.4, 0, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
            chunks++;
          }
        }
      }
      if (!removed && !touched && !fire) continue;
      if (res) for (let k = 0; k < 256; k++) if (_matN[k] >= 1) res.mats.set(k, (res.mats.get(k) ?? 0) + Math.round(_matN[k]));
      any += removed * inv * inv * inv;
      b.count -= removed;
      b.leak += below / (F * F * 2);
      if (mx1 >= mx0) this.markDirty(b, mx0, mx1);
      if (fire && b.burnT <= 0 && b.doomT < 0) b.burnT = 7 + Math.random() * 6;
      // furou embaixo da linha d'água ou perdeu muito: vai afundar
      if (b.doomT < 0 && (b.leak >= Math.max(2.5, b.L * b.W * 0.05) || b.count < b.total * 0.65)) b.doomT = 0;
      if (b.count < b.total * 0.06) this.wreck(b);
    }
    return any > 0 ? Math.ceil(any * 3) : 0;
  }

  /** Há voxel fino do barco neste ponto local (voxels do mundo)? */
  solidLocal(b: Boat, lx: number, ly: number, lz: number) {
    const { nx, ny, nz, vox } = b.m, F = b.F;
    const x = Math.floor(lx * F), y = Math.floor(ly * F), z = Math.floor(lz * F);
    return x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && vox[x + nx * (z + nz * y)] !== 0;
  }

  /** Lança-chamas: pega fogo a bordo. */
  ignite(b: Boat) {
    if (!b.alive || b.doomT >= 0) return;
    if (b.burnT <= 0) b.burnT = 9 + Math.random() * 5;
  }

  /** Balde d'água: apaga o fogo a bordo (se ainda dá tempo). */
  douse(x: number, y: number, z: number, r: number) {
    let n = 0;
    for (const b of this.list) {
      if (!b.alive || b.burnT <= 0 || b.doomT >= 0 || b.pos.distanceTo(_v.set(x, y, z)) > b.radius + r) continue;
      b.burnT = 0; n++;
    }
    return n;
  }

  /** O ponto encosta em algum barco? (célula do mundo com chapa de verdade) */
  touch(p: THREE.Vector3, r: number): Boat | null {
    for (const b of this.list) {
      if (!b.alive || b.pos.distanceTo(p) > b.radius + r + 1) continue;
      const lp = this.toLocal(b, p.x, p.y, p.z, _w);
      const { L, H, W } = b, thr = Math.max(1, b.F * b.F * 0.5);
      for (const [dx, dy, dz] of [[0, 0, 0], [r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]]) {
        const x = Math.floor(lp.x + dx), y = Math.floor(lp.y + dy), z = Math.floor(lp.z + dz);
        if (x >= 0 && y >= 0 && z >= 0 && x < L && y < H && z < W && b.occ[x + L * (z + W * y)] >= thr) return b;
      }
    }
    return null;
  }

  /** Mira: raio contra os voxels finos dos barcos (no espaço de cada barco). */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): (Hit & { boat: Boat }) | null {
    let best: (Hit & { boat: Boat }) | null = null;
    const o = _o, d = _d;
    for (const b of this.list) {
      if (!b.alive) continue;
      // distância do raio ao centro
      _v.set(b.pos.x - ox, b.pos.y - oy, b.pos.z - oz);
      const tc = _v.x * dx + _v.y * dy + _v.z * dz;
      if (tc < -b.radius || tc > maxT + b.radius) continue;
      if (_v.lengthSq() - tc * tc > b.radius * b.radius) continue;
      const F = b.F;
      this.toLocal(b, ox, oy, oz, o).multiplyScalar(F);
      _qi.copy(b.quat).invert();
      d.set(dx, dy, dz).applyQuaternion(_qi);
      const { nx, ny, nz, vox } = b.m;
      // entra na caixa
      let t0 = 0, t1 = (best ? best.t : maxT) * F;
      for (const [a, n] of [[0, nx], [1, ny], [2, nz]] as const) {
        const oa = o.getComponent(a), da = d.getComponent(a);
        if (Math.abs(da) < 1e-9) { if (oa < 0 || oa > n) { t0 = 1; t1 = 0; } continue; }
        let ta = (0 - oa) / da, tb = (n - oa) / da;
        if (ta > tb) { const s = ta; ta = tb; tb = s; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      }
      if (t0 > t1) continue;
      let t = t0 + 1e-4;
      let x = Math.floor(o.x + d.x * t), y = Math.floor(o.y + d.y * t), z = Math.floor(o.z + d.z * t);
      const sx = d.x > 0 ? 1 : -1, sy = d.y > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      let tx = Math.abs(d.x) > 1e-9 ? ((sx > 0 ? x + 1 - px : px - x) / Math.abs(d.x)) + t : 1e9;
      let ty = Math.abs(d.y) > 1e-9 ? ((sy > 0 ? y + 1 - py : py - y) / Math.abs(d.y)) + t : 1e9;
      let tz = Math.abs(d.z) > 1e-9 ? ((sz > 0 ? z + 1 - pz : pz - z) / Math.abs(d.z)) + t : 1e9;
      let nAx = -1;
      for (let i = 0; i < 2400 && t <= t1 + 1e-3; i++) {
        if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && vox[x + nx * (z + nz * y)]) {
          const tw = t / F;
          if (!best || tw < best.t) {
            const n = nAx < 0 ? new THREE.Vector3(-dx, -dy, -dz) : new THREE.Vector3(nAx === 0 ? -sx : 0, nAx === 1 ? -sy : 0, nAx === 2 ? -sz : 0).applyQuaternion(b.quat);
            // normal do mundo: o eixo dominante (as ferramentas esperam ±1 em um eixo)
            const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
            const NX = ax >= ay && ax >= az ? Math.sign(n.x) : 0, NY = !NX && ay >= az ? Math.sign(n.y) : 0, NZ = !NX && !NY ? Math.sign(n.z) : 0;
            const hx = ox + dx * tw, hy = oy + dy * tw, hz = oz + dz * tw;
            best = { x: Math.floor(hx - n.x * 0.05), y: Math.floor(hy - n.y * 0.05), z: Math.floor(hz - n.z * 0.05), nx: NX, ny: NY, nz: NZ, t: tw, px: hx, py: hy, pz: hz, boat: b };
          }
          break;
        }
        if (tx < ty && tx < tz) { x += sx; t = tx; tx += 1 / Math.abs(d.x); nAx = 0; }
        else if (ty < tz) { y += sy; t = ty; ty += 1 / Math.abs(d.y); nAx = 1; }
        else { z += sz; t = tz; tz += 1 / Math.abs(d.z); nAx = 2; }
      }
    }
    return best;
  }

  /** Corpos caindo em cima dos barcos (pedaço da ponte, torre). */
  bodyHits(bodies: { pos: THREE.Vector3; vel: THREE.Vector3; radius: number; count: number }[]) {
    for (const bd of bodies) {
      const sp = bd.vel.length();
      if (sp < 4) continue;
      for (const b of this.list) {
        if (!b.alive || bd.pos.distanceTo(b.pos) > bd.radius + b.radius) continue;
        // ponto do barco mais perto do corpo
        const lp = this.toLocal(b, bd.pos.x, bd.pos.y, bd.pos.z, _w);
        lp.set(Math.max(0, Math.min(b.L, lp.x)), Math.max(0, Math.min(b.H, lp.y)), Math.max(0, Math.min(b.W, lp.z)));
        const c = this.toWorld(b, lp.x, lp.y, lp.z, _v);
        if (c.distanceTo(bd.pos) > bd.radius + 1.5) continue;
        const r = Math.min(7, 1.6 + Math.cbrt(bd.count) * 0.45);
        if (this.hit(c.x, c.y, c.z, r, sp * 0.6) > 0) {
          bd.vel.multiplyScalar(0.85);
          if (b.alive && b.doomT < 0) b.doomT = 0;
        }
      }
    }
  }
}
