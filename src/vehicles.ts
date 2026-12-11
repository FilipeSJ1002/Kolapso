// Veículos de voxel fino espalhados pelos mapas: parados na rua, mas quebráveis de verdade.
// - No mundo, cada carro deixa "voxels-fantasma" (M.VEH) onde está: invisíveis, mas sólidos para tudo que já
//   sabe bater no mundo (jogador, bots, tiros, cacos, ferramentas, pedaços caindo).
// - Golpe de marreta amassa a lataria; tiro e laser furam; explosão abre rombo, queima a pintura, estoura os
//   vidros e joga o carro longe: ele gira, quica e capota (corpo rígido com pontos de contato). Quando para,
//   os fantasmas são refeitos onde ele parou. Se o chão some embaixo, ele cai.
// - Fogo: a lataria escurece, os vidros estouram, os pneus derretem e, um tempo depois, o tanque explode.
import * as THREE from 'three';
import { SX, SY, SZ, DY, GRAVITY } from './config';
import { M, S_METAL, S_GLASS, S_DIRT, LEAFY } from './materials';
import { buildVehicle, mulHex, VS, PAINT, TIRE, TREAD, SEAT, DASH, ENGINE, CRACK, HEAD, TAIL, TURN, BEAC_R, BEAC_B, type VKind, type VModel } from './vehmodel';
import { U, steadyLight } from './render';
import { meshVehicle, makeVehMaterial } from './vmesh';
import { P_NOSETTLE } from './debris';
import type { Game } from './game';
import type { Hit } from './raycast';
import { explode, type CarveResult } from './destroy';
import type { Flow } from './nature';

export interface VehSpawn {
  kind: VKind; x: number; z: number; y?: number; yaw: number;
  paint?: number; paint2?: number; burnt?: boolean; burning?: boolean;
}

export interface Car {
  id: number; m: VModel; shared: boolean; key: string; paint: number;
  root: THREE.Group; inner: THREE.Group; mesh: THREE.Mesh; glass: THREE.Mesh;
  com: THREE.Vector3;
  pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3; ang: THREE.Vector3;
  mass: number; invI: THREE.Vector3; radius: number; half: THREE.Vector3;
  pts: Float32Array;
  awake: boolean; still: number; air: number; wet: boolean; impactT: number;
  proxies: number[];
  dirty: boolean; check: boolean;
  burn: number; fuel: number; forever: boolean; charT: number;
  count0: number; dead: boolean;
  /** tiros levados (muitos no motor/tanque e ele pega fogo) */
  holes: number;
  /** faróis (pontos do modelo, em unidades do mundo a partir do canto da grade), frente (+1/-1 em x) e giroflex */
  lamps?: { heads: THREE.Vector3[]; fwd: number; beacon: THREE.Vector3 | null };
  /** alguém dirigindo: forças das rodas a cada passo da física (e nunca dorme) */
  drive?: DriveHook;
}

export interface DriveHook {
  step(h: number): void;
  /** pontos de contato do corpo (sem os das rodas e da parte de baixo: quem segura o carro é a suspensão) */
  keep(x: number, y: number, z: number): boolean;
  /** pancada forte em (X,Y,Z) com velocidade v contra a normal n */
  crash(v: number, X: number, Y: number, Z: number, n: THREE.Vector3): void;
  /** raspando no chão/parede (velocidade tangencial) */
  scrape(vt: number, X: number, Y: number, Z: number): void;
}

const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _r = new THREE.Vector3();
const _n = new THREE.Vector3(), _t = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
const _m3 = new THREE.Matrix3(), _m4 = new THREE.Matrix4();
const DIRS: number[][] = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) { const l = Math.hypot(x, y, z); DIRS.push([x / l, y / l, z / l]); }

const MAT_G = makeVehMaterial(true);
/** um material por cor de pintura (o shader é o mesmo) */
const MATS = new Map<number, THREE.MeshStandardMaterial>();
function matFor(paint: number) {
  let m = MATS.get(paint);
  if (!m) { m = makeVehMaterial(false, paint); MATS.set(paint, m); }
  return m;
}
/** modelo e malha por tipo (a cor não entra: é uniforme do material) */
const cache = new Map<string, { m: VModel; geo: [THREE.BufferGeometry, THREE.BufferGeometry] }>();

function cloneModel(m: VModel): VModel {
  return { ...m, vox: m.vox.slice(), shade: m.shade.slice(), wheels: m.wheels.map((w) => ({ ...w })) };
}

export class Vehicles {
  list: Car[] = [];
  private owner = new Map<number, Car>();
  private ids = 0;
  /** o próprio vigia mexendo nos fantasmas (não conta como golpe) */
  private self = false;
  /** carve em andamento: o estrago fino vem por hit() */
  carving = false;
  onWreck?: (n: number) => void;
  /** carros pegando fogo neste quadro (somado ao som do fogo do mundo) */
  fireLevel = 0;
  fireDist = 1e9;

  /** luz de verdade dos faróis dos dois carros mais perto e do giroflex da viatura mais perto */
  private headL: THREE.SpotLight[] = [];
  private beacL: THREE.PointLight;

  constructor(public g: Game) {
    for (let i = 0; i < 2; i++) {
      const l = steadyLight(new THREE.SpotLight(0xfff0d8, 0, 46, 0.62, 0.65, 1.5));
      l.castShadow = false; l.visible = false;
      g.render.scene.add(l, l.target);
      this.headL.push(l);
    }
    this.beacL = steadyLight(new THREE.PointLight(0xff2020, 0, 40, 1.6));
    this.beacL.visible = false;
    g.render.scene.add(this.beacL);
  }

  /** Onde ficam os faróis e o giroflex no modelo (refeito quando a malha muda: farol quebrado apaga). */
  lampsOf(car: Car) {
    if (car.lamps) return car.lamps;
    const m = car.m, { nx, ny, nz, vox } = m;
    const acc = [new THREE.Vector3(), new THREE.Vector3()], n = [0, 0];
    const bc = new THREE.Vector3(); let bn = 0;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const c = vox[x + nx * (z + nz * y)];
      if (c === HEAD) { const sd = z < nz / 2 ? 0 : 1; acc[sd].x += x + .5; acc[sd].y += y + .5; acc[sd].z += z + .5; n[sd]++; }
      else if (c === BEAC_R || c === BEAC_B) { bc.x += x + .5; bc.y += y + .5; bc.z += z + .5; bn++; }
    }
    const heads: THREE.Vector3[] = [];
    let fx = 0;
    for (let i = 0; i < 2; i++) if (n[i] >= 2) { const h = acc[i].divideScalar(n[i]); fx += h.x; heads.push(h.multiplyScalar(VS)); }
    const fwd = heads.length ? (fx / heads.length > nx / 2 ? 1 : -1) : 1;
    // o facho sai da frente da lente
    for (const h of heads) h.x += fwd * VS * 1.5;
    car.lamps = { heads, fwd, beacon: bn >= 2 ? bc.divideScalar(bn).multiplyScalar(VS).add(new THREE.Vector3(0, VS * 2, 0)) : null };
    return car.lamps;
  }

  /** Faróis acesos à noite: brilho no modelo (shader), facho na neblina e luz de verdade no chão para os mais perto. */
  private carLights() {
    const k = U.uCarLights.value as number;
    const r = this.g.render, cam = r.camera.position, vol = r.vol;
    const t = performance.now() / 1000, ph = (t * 1.1) % 1;
    const redOn = ph < 0.1 || (ph >= 0.2 && ph < 0.3), blueOn = (ph >= 0.5 && ph < 0.6) || (ph >= 0.7 && ph < 0.8);
    const near: { c: Car; d: number }[] = [];
    for (const c of this.list) {
      if (c.dead || c.m.prop || c.burn > 0) continue;
      const d = c.pos.distanceToSquared(cam);
      if (d < 170 * 170) near.push({ c, d });
    }
    near.sort((a, b) => a.d - b.d);
    let nh = 0, nb = 0, beaconDone = false;
    for (const { c } of near) {
      const L = this.lampsOf(c);
      // giroflex: pisca vermelho/azul (de dia também, mais fraco)
      if (L.beacon && nb < 2 && (redOn || blueOn)) {
        this.toWorld(c, L.beacon.x, L.beacon.y, L.beacon.z, _a);
        const col = redOn ? 0xff1a14 : 0x2a52ff, I = 60 + k * 160;
        if (vol.enabled) vol.point(_a, col, I);
        if (!beaconDone) { beaconDone = true; this.beacL.position.copy(_a); this.beacL.color.set(col); this.beacL.intensity = 25 + k * 70; this.beacL.visible = true; }
        nb++;
      }
      if (k < 0.02 || !L.heads.length) continue;
      _d.set(L.fwd, -0.09, 0).normalize().applyQuaternion(c.quat);
      if (nh < 3 && vol.enabled) for (const h of L.heads) { this.toWorld(c, h.x, h.y, h.z, _a); vol.spot(_a, _d, 0xfff0d8, 820 * k, 64, 0.4, 0.55); }
      if (nh < this.headL.length) {
        const l = this.headL[nh];
        _b.set(0, 0, 0);
        for (const h of L.heads) _b.add(this.toWorld(c, h.x, h.y, h.z, _a));
        l.position.copy(_b.divideScalar(L.heads.length));
        l.target.position.copy(l.position).addScaledVector(_d, 12);
        l.target.updateMatrixWorld();
        l.intensity = 210 * k * L.heads.length / 2; l.visible = true;
      }
      nh++;
    }
    for (let i = Math.min(nh, this.headL.length); i < this.headL.length; i++) { this.headL[i].intensity = 0; this.headL[i].visible = false; }
    if (!beaconDone) { this.beacL.intensity = 0; this.beacL.visible = false; }
  }

  get any() { return this.list.length > 0; }

  setup(list: VehSpawn[] | undefined) {
    this.clear();
    if (!list) return;
    for (const sp of list) this.spawn(sp);
  }

  /** modelo e malha compartilhados (o relógio tem um por minuto: os ponteiros mudam) */
  private shared(kind: VKind, paint2: number | undefined, burnt: boolean | undefined) {
    const now = new Date();
    const key = kind === 'clock' ? `clock|${now.getHours()}:${now.getMinutes()}` : `${kind}|${paint2 ?? ''}|${burnt ? 1 : 0}`;
    let c = cache.get(key);
    if (!c) {
      const m = buildVehicle(kind, { paint2, burnt, seed: 7, h: now.getHours(), min: now.getMinutes() });
      const [go, gg] = meshVehicle(m);
      c = { m, geo: [go, gg] };
      cache.set(key, c);
    }
    return { key, c };
  }

  spawn(sp: VehSpawn): Car | null {
    const { key, c } = this.shared(sp.kind, sp.paint2, sp.burnt);
    const m = c.m;
    const paint = sp.paint ?? m.pal[PAINT].c;
    const root = new THREE.Group(), inner = new THREE.Group();
    const mesh = new THREE.Mesh(c.geo[0], matFor(paint)), glass = new THREE.Mesh(c.geo[1], MAT_G);
    mesh.castShadow = true; mesh.receiveShadow = true;
    glass.renderOrder = 2;
    inner.add(mesh, glass); root.add(inner);
    this.g.render.scene.add(root);
    const car: Car = {
      id: ++this.ids, m, shared: true, key, paint, root, inner, mesh, glass,
      com: new THREE.Vector3(), pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), ang: new THREE.Vector3(),
      mass: 1, invI: new THREE.Vector3(1, 1, 1), radius: 1, half: new THREE.Vector3(), pts: new Float32Array(0),
      awake: false, still: 0, air: 0, wet: false, impactT: 0, proxies: [], dirty: false, check: false,
      burn: 0, fuel: -1, forever: false, charT: 0, count0: m.count, dead: false, holes: 0,
    };
    this.measure(car);
    // assenta no chão: canto da grade em (x - largura/2, chão, z - fundo/2), virado por yaw
    let gy = sp.y, settle = false;
    if (gy === undefined) {
      // chão embaixo de cada roda: fica no mais alto (nunca entra no chão); desnível grande assenta com a física
      let lo = 1e9, hi = -1e9;
      // pés: as rodas (carro) ou os quatro cantos da base (objeto)
      const feet = m.wheels.length ? m.wheels.map((wh) => [wh.x, wh.z + .5]) : [[1, 1], [m.nx - 1, 1], [1, m.nz - 1], [m.nx - 1, m.nz - 1]];
      for (const [fx, fz] of feet) {
        _v.set(fx * VS - m.nx * VS / 2, 0, fz * VS - m.nz * VS / 2).applyAxisAngle(_Y, sp.yaw);
        const g0 = this.groundAt(sp.x + _v.x, sp.z + _v.z);
        lo = Math.min(lo, g0); hi = Math.max(hi, g0);
      }
      gy = hi; settle = hi - lo > 0.6;
    }
    car.quat.setFromAxisAngle(_Y, sp.yaw);
    _v.set(car.com.x - m.nx * VS / 2, car.com.y, car.com.z - m.nz * VS / 2).applyQuaternion(car.quat);
    car.pos.set(sp.x + _v.x, gy + _v.y + 0.001, sp.z + _v.z);
    inner.position.copy(car.com).multiplyScalar(-1);
    root.position.copy(car.pos); root.quaternion.copy(car.quat);
    this.list.push(car);
    this.placeProxies(car);
    if (settle) this.wake(car);
    if (sp.burning) { car.burn = 1e9; car.forever = true; }
    return car;
  }

  /** Altura do chão em (x,z): o primeiro sólido de cima para baixo (folha de árvore não conta). */
  private groundAt(x: number, z: number) {
    const w = this.g.world, xi = Math.floor(x), zi = Math.floor(z);
    for (let y = SY - 1; y >= 0; y--) {
      const m = w.get(xi, y, zi);
      if (m && m !== M.VEH && w.solid(xi, y, zi) && !LEAFY[m]) return y + 1;
    }
    return 0;
  }

  /** Centro de massa, inércia e pontos de contato (os voxels mais de fora em 26 direções + o pé de cada roda). */
  private measure(car: Car) {
    const { nx, ny, nz, vox } = car.m;
    let n = 0, sx = 0, sy = 0, sz = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, z0 = 1e9, z1 = -1;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      let i = nx * (z + nz * y);
      for (let x = 0; x < nx; x++, i++) {
        if (!vox[i]) continue;
        n++; sx += x; sy += y; sz += z;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    car.m.count = n;
    if (!n) return;
    const cx = sx / n + .5, cy = sy / n + .5, cz = sz / n + .5;
    car.com.set(cx * VS, cy * VS, cz * VS);
    car.mass = Math.max(0.5, n / 1000);
    const a = (x1 - x0 + 1) * VS, b = (y1 - y0 + 1) * VS, c = (z1 - z0 + 1) * VS;
    const k = car.mass / 12;
    car.invI.set(1 / (k * (b * b + c * c)), 1 / (k * (a * a + c * c)), 1 / (k * (a * a + b * b)));
    car.half.set(a / 2, b / 2, c / 2);
    car.radius = Math.hypot(a, b, c) / 2 + 0.3;
    // pontos extremos
    const best = new Float32Array(DIRS.length).fill(-1e9), bp = new Int32Array(DIRS.length * 3);
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (!vox[x + nx * (z + nz * y)]) continue;
      const px = x + .5 - cx, py = y + .5 - cy, pz = z + .5 - cz;
      for (let d = 0; d < DIRS.length; d++) {
        const D = DIRS[d], s = px * D[0] + py * D[1] + pz * D[2];
        if (s > best[d]) { best[d] = s; bp[d * 3] = x; bp[d * 3 + 1] = y; bp[d * 3 + 2] = z; }
      }
    }
    const pts: number[] = [];
    const seen = new Set<number>();
    for (let d = 0; d < DIRS.length; d++) {
      const x = bp[d * 3], y = bp[d * 3 + 1], z = bp[d * 3 + 2], key = x + nx * (z + nz * y);
      if (seen.has(key)) continue;
      seen.add(key);
      // no canto de fora do voxel (na direção da busca)
      const D = DIRS[d];
      pts.push((x + .5 + D[0] * 0.5 - cx) * VS, (y + .5 + D[1] * 0.5 - cy) * VS, (z + .5 + D[2] * 0.5 - cz) * VS);
    }
    for (const wh of car.m.wheels) {
      const zi = wh.z + (wh.z < nz / 2 ? 2 : -2);
      if (zi < 0 || zi >= nz) continue;
      // a roda ainda existe?
      const yb = 0;
      if (!vox[Math.floor(wh.x) + nx * (zi + nz * yb)] && !vox[Math.floor(wh.x) + nx * (zi + nz * (yb + 1))]) continue;
      pts.push((wh.x - cx) * VS, (0 - cy) * VS, (zi + .5 - cz) * VS);
    }
    if (car.drive) {
      const keep: number[] = [];
      for (let k = 0; k < pts.length; k += 3) if (car.drive.keep(pts[k] / VS + cx, pts[k + 1] / VS + cy, pts[k + 2] / VS + cz)) keep.push(pts[k], pts[k + 1], pts[k + 2]);
      car.pts = Float32Array.from(keep);
    } else car.pts = Float32Array.from(pts);
  }

  // ------------------------------------------------------------------ fantasmas no mundo
  private placeProxies(car: Car) {
    const w = this.g.world, { nx, ny, nz, vox } = car.m;
    const counts = new Map<number, number>();
    _m4.makeRotationFromQuaternion(car.quat);
    const e = _m4.elements;
    const px = car.pos.x, py = car.pos.y, pz = car.pos.z, cx = car.com.x, cy = car.com.y, cz = car.com.z;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      let i = nx * (z + nz * y);
      for (let x = 0; x < nx; x++, i++) {
        if (!vox[i]) continue;
        const lx = (x + .5) * VS - cx, ly = (y + .5) * VS - cy, lz = (z + .5) * VS - cz;
        const wx = Math.floor(px + e[0] * lx + e[4] * ly + e[8] * lz);
        const wy = Math.floor(py + e[1] * lx + e[5] * ly + e[9] * lz);
        const wz = Math.floor(pz + e[2] * lx + e[6] * ly + e[10] * lz);
        if (wx < 0 || wy < 0 || wz < 0 || wx >= SX || wy >= SY || wz >= SZ) continue;
        const ci = wx + SX * wz + DY * wy;
        counts.set(ci, (counts.get(ci) ?? 0) + 1);
      }
    }
    this.self = true;
    for (const [ci, c] of counts) {
      if (c < 18 || w.mat[ci] !== 0) continue;
      w.set(ci % SX, (ci / DY) | 0, ((ci / SX) | 0) % SZ, M.VEH);
      car.proxies.push(ci);
      this.owner.set(ci, car);
    }
    this.self = false;
  }

  private removeProxies(car: Car) {
    const w = this.g.world;
    this.self = true;
    for (const ci of car.proxies) {
      if (this.owner.get(ci) === car) this.owner.delete(ci);
      if (w.mat[ci] === M.VEH) w.set(ci % SX, (ci / DY) | 0, ((ci / SX) | 0) % SZ, 0);
    }
    this.self = false;
    car.proxies.length = 0;
  }

  /** Algo sumiu do mundo em (x,y,z). Se era fantasma de um carro: estrago naquele pedaço; se era o chão
   *  embaixo de um carro parado: confere se ele ainda está apoiado. */
  removed(x: number, y: number, z: number) {
    if (this.self || !this.list.length) return;
    const ci = x + SX * z + DY * y;
    const car = this.owner.get(ci);
    if (car) {
      this.owner.delete(ci);
      if (!this.carving) this.cellDamage(car, x, y, z);
    }
    for (const c of this.list) {
      if (c.awake || c.dead) continue;
      if (Math.abs(x + .5 - c.pos.x) >= c.radius + 1 || Math.abs(z + .5 - c.pos.z) >= c.radius + 1) continue;
      // preso na parede: qualquer coisa em volta; no chão: só o que está embaixo
      if (c.m.mount ? Math.abs(y + .5 - c.pos.y) < c.radius + 1 : y < c.pos.y + 0.5 && y > c.pos.y - c.radius - 2) c.check = true;
    }
  }

  /** Estrago "cúbico" (algo comeu o fantasma inteiro: caminhão, bola, buraco negro). */
  private cellDamage(car: Car, x: number, y: number, z: number) {
    this.own(car);
    const { nx, ny, nz, vox } = car.m;
    this.toModel(car, x + .5, y + .5, z + .5, _v);
    const R = 0.5 / VS + 1;
    let n = 0;
    _qi.copy(car.quat).invert();
    for (let vy = Math.max(0, Math.floor(_v.y - R)); vy <= Math.min(ny - 1, Math.ceil(_v.y + R)); vy++)
      for (let vz = Math.max(0, Math.floor(_v.z - R)); vz <= Math.min(nz - 1, Math.ceil(_v.z + R)); vz++)
        for (let vx = Math.max(0, Math.floor(_v.x - R)); vx <= Math.min(nx - 1, Math.ceil(_v.x + R)); vx++) {
          const i = vx + nx * (vz + nz * vy);
          if (!vox[i]) continue;
          // dentro da célula do mundo?
          this.toWorld(car, (vx + .5) * VS, (vy + .5) * VS, (vz + .5) * VS, _w);
          if (Math.floor(_w.x) !== x || Math.floor(_w.y) !== y || Math.floor(_w.z) !== z) continue;
          if (Math.random() < 0.25) this.debrisOf(car, vx, vy, vz, _w, 0, 4, 0, 6);
          vox[i] = 0; n++;
        }
    if (n) { car.dirty = true; car.check = true; }
  }

  // ------------------------------------------------------------------ coordenadas
  /** ponto do mundo -> voxel do modelo (contínuo) */
  toModel(car: Car, x: number, y: number, z: number, out: THREE.Vector3) {
    _qi.copy(car.quat).invert();
    return out.set(x - car.pos.x, y - car.pos.y, z - car.pos.z).applyQuaternion(_qi).add(car.com).divideScalar(VS);
  }
  /** ponto local (unidades do mundo, a partir do canto da grade) -> mundo */
  toWorld(car: Car, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    return out.set(lx - car.com.x, ly - car.com.y, lz - car.com.z).applyQuaternion(car.quat).add(car.pos);
  }

  own(car: Car) {
    if (!car.shared) return;
    car.m = cloneModel(car.m);
    car.shared = false;
  }

  // ------------------------------------------------------------------ golpes
  /** Estrago de um golpe/explosão em (cx,cy,cz) raio r (chamado pelo carve). Devolve voxels do mundo "equivalentes" tirados. */
  hit(cx: number, cy: number, cz: number, r: number, speed: number, scorch: boolean, res?: CarveResult, push?: [number, number, number], small = false) {
    let tot = 0;
    const blast = scorch && speed >= 20;
    for (const car of this.list) {
      if (car.dead) continue;
      const d = car.pos.distanceTo(_v.set(cx, cy, cz));
      const reach = blast ? r * 2.3 + car.radius : r + car.radius + 0.5;
      if (d > reach) continue;
      let removed = 0, glassN = 0;
      const lp = this.toModel(car, cx, cy, cz, new THREE.Vector3());
      // tiro/pá: furinho limpo; marreta, bola e pancada: amassa; o resto abre rombo
      const dent = !scorch && !(small && r < 1.6) && r <= 3.2 && speed <= 20;
      if (d < r + car.radius) {
        this.own(car);
        if (dent) {
          const k = this.dent(car, lp, r / VS * 1.05 + 3, Math.min(5, 1.5 + speed * 0.18));
          removed = k[0]; glassN = k[1];
        } else {
          const rv = blast ? r / VS * 0.5 : small && r < 1.6 ? 1.2 + r / VS * 0.25 : r < 1.5 ? r / VS * 0.5 : r / VS * 0.8;
          const k = this.cut(car, lp, rv, blast ? rv + 1.6 / VS : scorch ? rv + 0.4 / VS : 0, blast ? r / VS * 1.4 + 10 : rv + 3, speed, cx, cy, cz);
          removed = k[0]; glassN = k[1];
        }
        if (removed || glassN) car.dirty = true;
        if (res) { res.sounds[S_METAL] += removed / 60; res.sounds[S_GLASS] += glassN / 30; }
      }
      // empurrão
      if (blast) {
        const f = Math.max(0, 1 - d / reach);
        const dv = Math.min(42, speed * 1.25 * f / Math.sqrt(car.mass / 12));
        if (dv > 1.5) {
          _a.copy(car.pos).sub(_b.set(cx, cy, cz)); _a.y = Math.max(0, _a.y) + _a.length() * 0.55 + 0.5; _a.normalize();
          // ponto do carro mais perto da explosão (gira)
          const pt = this.nearestOnBox(car, cx, cy, cz, _b);
          this.impulse(car, pt, _a.multiplyScalar(dv * car.mass));
          this.wake(car);
          if (Math.random() < 0.45 + f * 0.5) this.ignite(car, f > 0.55);
        }
      } else if (push && (removed > 30 || speed > 14)) {
        _a.set(push[0], push[1], push[2]);
        const dv = Math.min(30, _a.length() * 0.22 * Math.sqrt(Math.max(1, r)) / Math.sqrt(car.mass / 12));
        if (dv > 2.2) {
          const pt = this.nearestOnBox(car, cx, cy, cz, _b);
          this.impulse(car, pt, _a.normalize().multiplyScalar(dv * car.mass));
          this.wake(car);
        }
      } else if (scorch && removed) {
        if (Math.random() < 0.08) this.ignite(car, false);
      }
      if (removed || glassN) {
        const dist = this.g.render.camera.position.distanceTo(car.pos);
        if (!blast) this.g.sfx.hit(glassN > removed ? S_GLASS : S_METAL, Math.min(1, 0.3 + (removed + glassN) / 400), dist * 0.4);
        else if (glassN) this.g.sfx.hit(S_GLASS, 0.8, dist * 0.5);
        tot += Math.ceil((removed + glassN) * VS * VS * VS * 3);
        if (!car.awake) car.check = true;
        if (!car.awake && (removed > 40 || glassN > 40)) { this.removeProxies(car); this.placeProxies(car); }
        this.g.stats.destroyed += Math.ceil((removed + glassN) / 40);
      }
    }
    return tot;
  }

  /** Amassado: a lataria em volta do golpe afunda para dentro do carro; vidro ali estoura. */
  dent(car: Car, c: THREE.Vector3, R: number, depth: number): [number, number] {
    const { nx, ny, nz, vox, shade, pal } = car.m;
    // para dentro: na direção do centro de massa
    const inx = car.com.x / VS - c.x, iny = car.com.y / VS - c.y, inz = car.com.z / VS - c.z;
    const il = Math.hypot(inx, iny, inz) || 1;
    const ux = inx / il, uy = iny / il, uz = inz / il;
    const moved: number[] = [];
    let glassN = 0;
    const x0 = Math.max(0, Math.floor(c.x - R)), x1 = Math.min(nx - 1, Math.ceil(c.x + R));
    const y0 = Math.max(0, Math.floor(c.y - R)), y1 = Math.min(ny - 1, Math.ceil(c.y + R));
    const z0 = Math.max(0, Math.floor(c.z - R)), z1 = Math.min(nz - 1, Math.ceil(c.z + R));
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = x + nx * (z + nz * y), p = vox[i];
      if (!p) continue;
      const d = Math.hypot(x + .5 - c.x, y + .5 - c.y, z + .5 - c.z);
      if (d > R) continue;
      if (pal[p].glass) {
        // o vidro estoura só perto do ponto do golpe (o resto da janela fica)
        if (d > R * 0.5) continue;
        vox[i] = 0; glassN++;
        if (Math.random() < 0.5) { this.toWorld(car, (x + .5) * VS, (y + .5) * VS, (z + .5) * VS, _w); this.debrisOf(car, x, y, z, _w, -ux * 3, 2, -uz * 3, 5, p); }
        continue;
      }
      const k = Math.round(depth * (1 - (d / R) ** 2));
      if (k <= 0) continue;
      moved.push(x + Math.round(ux * k), y + Math.round(uy * k), z + Math.round(uz * k), p, Math.max(shade[i], 40));
      vox[i] = 0;
    }
    for (let k = 0; k < moved.length; k += 5) {
      const x = moved[k], y = moved[k + 1], z = moved[k + 2];
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
      const i = x + nx * (z + nz * y);
      if (vox[i]) continue;
      vox[i] = moved[k + 3]; shade[i] = moved[k + 4];
    }
    return [moved.length / 5, glassN];
  }

  /** Rombo: tira os voxels até rv; queima até rc; vidro estoura até rg. */
  cut(car: Car, c: THREE.Vector3, rv: number, rc: number, rg: number, speed: number, cx: number, cy: number, cz: number, pd = 1, size = 0): [number, number] {
    const { nx, ny, nz, vox, shade, pal } = car.m;
    const R = Math.max(rv, rc, rg) + 1;
    const x0 = Math.max(0, Math.floor(c.x - R)), x1 = Math.min(nx - 1, Math.ceil(c.x + R));
    const y0 = Math.max(0, Math.floor(c.y - R)), y1 = Math.min(ny - 1, Math.ceil(c.y + R));
    const z0 = Math.max(0, Math.floor(c.z - R)), z1 = Math.min(nz - 1, Math.ceil(c.z + R));
    let removed = 0, glassN = 0;
    const vol = Math.max(1, 4 * rv * rv);
    const pDeb = Math.min(1, 260 / vol) * pd;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = x + nx * (z + nz * y), p = vox[i];
      if (!p) continue;
      const d = Math.hypot(x + .5 - c.x, y + .5 - c.y, z + .5 - c.z);
      const h = ((x * 73 + y * 151 + z * 37) % 17) / 17;
      if (pal[p].glass) {
        if (d < rg * (0.8 + h * 0.4)) {
          vox[i] = 0; glassN++;
          if (Math.random() < 0.35 * pd) { this.toWorld(car, (x + .5) * VS, (y + .5) * VS, (z + .5) * VS, _w); this.debrisOf(car, x, y, z, _w, _w.x - cx, _w.y - cy + 1, _w.z - cz, speed * 0.5, p); }
        }
        continue;
      }
      if (d < rv * (0.82 + h * 0.36)) {
        if (Math.random() < pDeb) { this.toWorld(car, (x + .5) * VS, (y + .5) * VS, (z + .5) * VS, _w); this.debrisOf(car, x, y, z, _w, _w.x - cx, _w.y - cy + 1, _w.z - cz, speed, p, size); }
        vox[i] = 0; removed++;
      } else if (rc > 0 && d < rc) {
        const k = 1 - (d - rv) / Math.max(1, rc - rv);
        shade[i] = Math.max(shade[i], Math.min(255, 135 + Math.floor(k * 120 * (0.7 + h * 0.6))));
      }
    }
    return [removed, glassN];
  }

  /** Caco de um voxel do carro (cor da paleta, com sujeira/queimado). */
  private debrisOf(car: Car, x: number, y: number, z: number, p: THREE.Vector3, dx: number, dy: number, dz: number, speed: number, pi = 0, size = 0) {
    const { nx, nz, vox, shade, pal } = car.m;
    const c = pi || vox[x + nx * (z + nz * y)];
    if (!c) return;
    const e = pal[c];
    const sh = shade[x + nx * (z + nz * y)];
    // caco de vidro temperado é clarinho; pintura usa a cor do carro
    const col = e.glass ? 0xc9d8d6 : e.pw ? mulHex(car.paint, e.pw) : e.c;
    let r = ((col >> 16) & 255) / 255, g = ((col >> 8) & 255) / 255, b = (col & 255) / 255;
    if (sh >= 128) { const k = 0.5 + (sh - 128) / 254; r *= 1 - k; g *= 1 - k; b *= 1 - k; }
    const l = Math.hypot(dx, dy, dz) || 1, f = speed * (0.4 + Math.random() * 0.8) / l;
    // pedaço maior de lataria só em explosão (e mesmo assim poucos)
    const big = !e.glass && speed > 20 && Math.random() < 0.08;
    const sz = size || (e.glass ? 0.06 + Math.random() * 0.06 : big ? 0.22 + Math.random() * 0.14 : 0.1 + Math.random() * 0.08);
    this.g.debris.spawnRGB(p.x, p.y, p.z, dx * f + (Math.random() - .5) * 3, dy * f + Math.random() * 3 + 1, dz * f + (Math.random() - .5) * 3,
      r * r, g * g, b * b, sz, P_NOSETTLE, e.glass ? M.GLASS : M.METAL);
  }

  private nearestOnBox(car: Car, x: number, y: number, z: number, out: THREE.Vector3) {
    _qi.copy(car.quat).invert();
    out.set(x - car.pos.x, y - car.pos.y, z - car.pos.z).applyQuaternion(_qi);
    out.set(Math.max(-car.half.x, Math.min(car.half.x, out.x)), Math.max(-car.half.y, Math.min(car.half.y, out.y)), Math.max(-car.half.z, Math.min(car.half.z, out.z)));
    return out.applyQuaternion(car.quat);  // relativo ao centro, no mundo
  }

  /** Impulso J (mundo) aplicado no ponto r (relativo ao centro de massa, no mundo). */
  impulse(car: Car, r: THREE.Vector3, J: THREE.Vector3) {
    car.vel.addScaledVector(J, 1 / car.mass);
    _t.crossVectors(r, J);
    this.invI(car, _t, _t);
    car.ang.add(_t);
    const l = car.ang.length();
    if (l > 14) car.ang.multiplyScalar(14 / l);
  }

  /** I⁻¹ no mundo aplicado a v. */
  invI(car: Car, v: THREE.Vector3, out: THREE.Vector3) {
    _qi.copy(car.quat).invert();
    out.copy(v).applyQuaternion(_qi);
    out.set(out.x * car.invI.x, out.y * car.invI.y, out.z * car.invI.z);
    return out.applyQuaternion(car.quat);
  }

  /** Herói levantou o carro: acorda e sai da grade. */
  grab(car: Car) { this.wake(car); }

  wake(car: Car) {
    if (car.awake || car.dead) return;
    car.awake = true; car.still = 0; car.air = 0;
    this.removeProxies(car);
  }

  private sleep(car: Car) {
    car.awake = false; car.vel.set(0, 0, 0); car.ang.set(0, 0, 0); car.still = 0;
    this.placeProxies(car);
  }

  /** Pega fogo (explosão perto, lança-chamas, raio). */
  ignite(car: Car, soon = false) {
    if (car.dead || car.burn > 0 || car.m.prop) return;
    car.burn = 26 + Math.random() * 14;
    car.fuel = soon ? 2.5 + Math.random() * 3 : 9 + Math.random() * 9;
  }

  /** Água: apaga o fogo do carro. */
  douse(x: number, y: number, z: number, r: number) {
    let n = 0;
    for (const c of this.list) {
      if (c.burn <= 0 || c.forever || c.pos.distanceTo(_v.set(x, y, z)) > c.radius + r) continue;
      c.burn = 0; c.fuel = -1; n++;
    }
    return n;
  }

  /** Mira: o raio acerta a lataria de algum carro? (no espaço de cada carro, voxel fino) */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): (Hit & { car: Car }) | null {
    let best: (Hit & { car: Car }) | null = null;
    const o = new THREE.Vector3(), d = new THREE.Vector3();
    for (const car of this.list) {
      if (car.dead) continue;
      _v.set(car.pos.x - ox, car.pos.y - oy, car.pos.z - oz);
      const tc = _v.x * dx + _v.y * dy + _v.z * dz;
      if (tc < -car.radius || tc > maxT + car.radius) continue;
      if (_v.lengthSq() - tc * tc > car.radius * car.radius) continue;
      this.toModel(car, ox, oy, oz, o);
      _qi.copy(car.quat).invert();
      d.set(dx, dy, dz).applyQuaternion(_qi);
      const { nx, ny, nz, vox } = car.m;
      let t0 = 0, t1 = maxT / VS;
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
      for (let i = 0; i < 900 && t <= t1 + 1e-3; i++) {
        if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && vox[x + nx * (z + nz * y)]) {
          const tw = t * VS;
          if (!best || tw < best.t) {
            const n = nAx < 0 ? new THREE.Vector3(-dx, -dy, -dz) : new THREE.Vector3(nAx === 0 ? -sx : 0, nAx === 1 ? -sy : 0, nAx === 2 ? -sz : 0).applyQuaternion(car.quat);
            // normal do mundo: o eixo dominante (as ferramentas esperam ±1 em um eixo)
            const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
            const NX = ax >= ay && ax >= az ? Math.sign(n.x) : 0, NY = !NX && ay >= az ? Math.sign(n.y) : 0, NZ = !NX && !NY ? Math.sign(n.z) : 0;
            const hx = ox + dx * tw, hy = oy + dy * tw, hz = oz + dz * tw;
            best = { x: Math.floor(hx - n.x * 0.05), y: Math.floor(hy - n.y * 0.05), z: Math.floor(hz - n.z * 0.05), nx: NX, ny: NY, nz: NZ, t: tw, px: hx, py: hy, pz: hz, car };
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

  /**
   * Bala acertou o carro (h veio de raycast): furinho na lataria, vidro temperado da lateral estoura a
   * janela inteira, para-brisa (laminado) só fura e trinca em teia. Devolve a energia que a bala gastou.
   */
  shot(h: Hit & { car: Car }, dx: number, dy: number, dz: number, E: number, dist: number): number {
    const car = h.car, m = car.m;
    if (car.dead) return 0;
    const { nx, ny, nz, pal } = m;
    // ponto um tiquinho para dentro da superfície, no espaço do modelo
    const lp = this.toModel(car, h.px + dx * VS * 0.35, h.py + dy * VS * 0.35, h.pz + dz * VS * 0.35, new THREE.Vector3());
    const x = Math.floor(lp.x), y = Math.floor(lp.y), z = Math.floor(lp.z);
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return 0.5;
    this.own(car);
    const vox = m.vox;
    const p = vox[x + nx * (z + nz * y)];
    if (!p) return 0.3;
    const e = pal[p];
    let cost = 3, removed = 0, glassN = 0;
    // direção da bala no modelo (para os cacos)
    _qi.copy(car.quat).invert();
    const ld = _n.set(dx, dy, dz).applyQuaternion(_qi);
    if (e.glass) {
      cost = 1;
      // a janela é uma placa: de lado (espalha em x/y) ou de frente (espalha em z/y)?
      let side = 0, front = 0;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        const yy = y + b;
        if (yy < 0 || yy >= ny) continue;
        const xa = x + a, za = z + a;
        if (xa >= 0 && xa < nx && pal[vox[xa + nx * (z + nz * yy)]]?.glass) side++;
        if (za >= 0 && za < nz && pal[vox[x + nx * (za + nz * yy)]]?.glass) front++;
      }
      if (side > front * 1.25 && p !== CRACK) glassN = this.shatter(car, x, y, z, ld);
      else glassN = this.crack(car, x, y, z, side >= front);
      this.g.sfx.hit(S_GLASS, 0.75, dist * 0.6);
    } else {
      // metal fino fura fácil; motor, roda e pneu seguram mais
      cost = p === ENGINE ? 16 : p === TIRE || p === TREAD ? 5 : p === SEAT || p === DASH ? 2 : p === HEAD || p === TAIL || p === TURN ? 1.5 : 3;
      const k = this.cut(car, lp, p === ENGINE ? 1.2 : 1.35, 2.1, 1.6, 6, h.px, h.py, h.pz, 0.15, 0.05);
      removed = k[0]; glassN = k[1];
      // lasquinhas de tinta voltando na direção de quem atirou
      for (let i = 0; i < 2; i++) this.debrisOf(car, x, y, z, _w.set(h.px - dx * 0.05, h.py - dy * 0.05, h.pz - dz * 0.05), -dx + (Math.random() - .5), -dy + 0.8, -dz + (Math.random() - .5), 3 + Math.random() * 3, p, 0.045 + Math.random() * 0.03);
      if (e.s === S_METAL) this.g.fx.sparks(h.px, h.py, h.pz, 3, -dx, -dy, -dz, 9, 0.6);
      this.g.sfx.hit(p === SEAT || p === TIRE || p === TREAD ? S_DIRT : S_METAL, Math.min(0.7, 0.2 + E / 50), dist * 0.6);
      // tiro demais no motor/tanque: começa a pegar fogo (e o tanque explode depois)
      // (o tanque fica embaixo, na traseira)
      const tank = lp.y < ny * 0.4 && lp.x < nx * 0.32;
      car.holes += p === ENGINE ? 2.5 : tank ? 1.5 : 0.12;
      if (car.holes > 30 && Math.random() < 0.05 + (p === ENGINE || tank ? 0.07 : 0)) this.ignite(car, false);
    }
    if (removed || glassN) {
      car.dirty = true;
      this.g.stats.destroyed += 1;
      if (!car.awake) { car.check = true; if (removed + glassN > 60) { this.removeProxies(car); this.placeProxies(car); } }
    }
    return cost;
  }

  /** Vidro temperado: a placa inteira vira caquinhos (até ~1 m em volta, mesma lateral). */
  private shatter(car: Car, x0: number, y0: number, z0: number, ld: THREE.Vector3) {
    const { nx, ny, nz, vox, pal } = car.m;
    const seen = new Set<number>();
    const stack = [x0, y0, z0];
    let n = 0;
    while (stack.length && n < 2600) {
      const z = stack.pop()!, y = stack.pop()!, x = stack.pop()!;
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
      if (Math.abs(z - z0) > 3 || Math.hypot(x - x0, y - y0) > 18) continue;
      const i = x + nx * (z + nz * y);
      if (seen.has(i)) continue;
      seen.add(i);
      const p = vox[i];
      if (!p || !pal[p].glass) continue;
      vox[i] = 0; n++;
      if (Math.random() < 0.3) {
        this.toWorld(car, (x + .5) * VS, (y + .5) * VS, (z + .5) * VS, _w);
        // caquinhos caem quase retos (um pouco para dentro, na direção da bala)
        _a.set(ld.x * 1.5 + (Math.random() - .5) * 1.2, -0.5 + Math.random() * 1.2, ld.z * 1.5 + (Math.random() - .5) * 1.2).applyQuaternion(car.quat);
        const l = _a.length() || 1;
        this.debrisOf(car, x, y, z, _w, _a.x / l, _a.y / l, _a.z / l, l, p);
      }
      for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) stack.push(x + dx, y + dy, z + dz);
    }
    return n;
  }

  /** Vidro laminado: furinho no meio e uma teia de trincas esbranquiçadas em volta (no plano inclinado da placa). */
  private crack(car: Car, x0: number, y0: number, z0: number, alongX: boolean) {
    const { nx, ny, nz, vox, pal } = car.m;
    const R = 7, rays = 5 + Math.floor(Math.random() * 3), rot = Math.random() * 6.283, ringR = 2.8 + Math.random() * 1.3;
    let n = 0;
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) for (let c = -R; c <= R; c++) {
      const x = x0 + a, y = y0 + b, z = z0 + c;
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
      const i = x + nx * (z + nz * y), p = vox[i];
      if (!p || !pal[p].glass) continue;
      // coordenadas na placa: u na largura; v ao longo da inclinação (subindo o vidro)
      const u = alongX ? a : c, w = alongX ? c : a;
      const v = (b >= 0 ? 1 : -1) * Math.hypot(b, w);
      const r = Math.hypot(u, v);
      if (r > R) continue;
      if (r < 0.9) { vox[i] = 0; n++; continue; }                               // o furo
      const seg = 6.283 / rays, ang = Math.atan2(v, u) - rot;
      const off = Math.abs((((ang % seg) + seg) % seg) - seg / 2);
      const toRay = (seg / 2 - off) * r;                                          // distância até o raio da teia mais perto
      const ring = Math.abs(r - ringR) < 0.45 && ((Math.floor(ang * 3) & 1) === 0);
      if (r < 1.7 || (toRay < 0.5 && r < R * (0.6 + 0.4 * Math.random())) || ring) { if (p !== CRACK) { vox[i] = CRACK; n++; } }
    }
    return n;
  }

  /** Empurrão de algo grande passando (caminhão, bola de demolição): acorda e joga o carro. */
  ram(px: number, py: number, pz: number, vx: number, vy: number, vz: number, r: number, mass: number) {
    let n = 0;
    for (const car of this.list) {
      if (car.dead) continue;
      const d = car.pos.distanceTo(_v.set(px, py, pz));
      if (d > car.radius + r) continue;
      const pt = this.nearestOnBox(car, px, py, pz, _b);
      if (pt.distanceTo(_w.set(px - car.pos.x, py - car.pos.y, pz - car.pos.z)) > r + 0.4) continue;
      // velocidade relativa no ponto
      _r.crossVectors(car.ang, pt).add(car.vel);
      _a.set(vx - _r.x, vy - _r.y, vz - _r.z);
      const rel = _a.length();
      if (rel < 1.5) continue;
      const k = Math.min(1.6, mass / (mass + car.mass)) * 1.4;
      _a.y += rel * 0.12;
      this.impulse(car, pt, _a.multiplyScalar(car.mass * k));
      this.wake(car);
      // amassa onde bateu
      const lp = this.toModel(car, px, py, pz, new THREE.Vector3());
      this.own(car);
      const [rm, gl] = this.dent(car, lp, Math.min(3, r) / VS * 0.7 + 3, Math.min(6, 1 + rel * 0.12));
      if (rm || gl) car.dirty = true;
      const dist = this.g.render.camera.position.distanceTo(car.pos);
      this.g.sfx.hit(S_METAL, Math.min(1.2, 0.4 + rel / 30), dist * 0.4);
      if (gl) this.g.sfx.hit(S_GLASS, 0.6, dist * 0.5);
      n++;
    }
    return n;
  }

  /** Vento/água: carro que o fluxo pega acorda e vai junto (rodando); carro pesado resiste mais. */
  /** Terremoto: o chão sacode e os carros pulam no lugar (k(x, z) = quanto treme ali, 0..1). */
  jolt(k: (x: number, z: number) => number, dt: number) {
    for (const car of this.list) {
      if (car.dead || car.m.mount) continue;
      const I = k(car.pos.x, car.pos.z);
      if (I < 0.12 || Math.random() > dt * (1.5 + 6 * I)) continue;
      this.wake(car);
      const a = Math.random() * 6.2832, h = (0.4 + Math.random()) * (0.8 + 2.6 * I);
      car.vel.x += Math.cos(a) * h; car.vel.z += Math.sin(a) * h;
      car.vel.y += (1 + Math.random() * 2.2) * (0.4 + 2.2 * I);
      car.ang.x += (Math.random() - .5) * 1.4 * I; car.ang.z += (Math.random() - .5) * 1.4 * I; car.ang.y += (Math.random() - .5) * 0.7 * I;
    }
  }

  flow(f: Flow, dt: number) {
    for (const car of this.list) {
      if (car.dead || car.m.mount) continue;
      const rate = f(car.pos.x, car.pos.y, car.pos.z, _v);
      if (rate <= 0) continue;
      const k = rate * 0.75 / Math.sqrt(Math.max(1, car.mass / 12));
      _w.copy(_v).sub(car.vel);
      // parado: só sai do lugar se o fluxo for forte de verdade
      if (!car.awake && (k < 1.1 || _w.length() < 11)) continue;
      this.wake(car);
      const a = 1 - Math.exp(-k * dt);
      car.vel.addScaledVector(_w, a);
      const tw = Math.min(3, k * 0.6) * dt;
      car.ang.x += (Math.random() - .5) * tw * 2; car.ang.y += tw; car.ang.z += (Math.random() - .5) * tw * 2;
      car.air = Math.min(car.air, 4);
    }
  }

  /** Buraco negro: puxa os carros; perto demais, some. */
  pull(x: number, y: number, z: number, r: number, power: number, dt: number, eatR: number) {
    for (const car of this.list) {
      if (car.dead) continue;
      _v.set(x - car.pos.x, y - car.pos.y, z - car.pos.z);
      const d = _v.length();
      if (d > r) continue;
      if (d < eatR + car.radius * 0.5) { this.kill(car); continue; }
      this.wake(car);
      car.vel.addScaledVector(_v.normalize(), power * dt * (1 - d / r) * 1.4 / Math.sqrt(car.mass / 12));
      car.ang.x += (Math.random() - .5) * dt * 3; car.ang.z += (Math.random() - .5) * dt * 3;
    }
  }

  kill(car: Car) {
    if (car.dead) return;
    this.removeProxies(car);
    car.dead = true;
    this.g.render.scene.remove(car.root);
    if (!car.shared) { car.mesh.geometry.dispose(); car.glass.geometry.dispose(); }
  }

  // ------------------------------------------------------------------ simulação
  private clockT = 0;
  private clockKey = '';
  /** Relógios inteiros (ainda compartilhados) ganham a malha do minuto atual. */
  private tickClocks() {
    const now = new Date(), want = `clock|${now.getHours()}:${now.getMinutes()}`;
    if (want === this.clockKey) return;
    this.clockKey = want;
    let any = false;
    for (const car of this.list) {
      if (car.dead || car.m.kind !== 'clock' || !car.shared || car.key === want) continue;
      const { key, c } = this.shared('clock', undefined, false);
      car.m = c.m; car.key = key; car.mesh.geometry = c.geo[0]; car.glass.geometry = c.geo[1];
      any = true;
    }
    // malhas de minutos que ninguém usa mais
    if (any) for (const [k, c] of cache) {
      if (!k.startsWith('clock|') || k === want || this.list.some((car) => car.key === k)) continue;
      c.geo[0].dispose(); c.geo[1].dispose(); cache.delete(k);
    }
  }

  update(dt: number) {
    if (!this.list.length) return;
    this.clockT -= dt;
    if (this.clockT <= 0) { this.clockT = 4; this.tickClocks(); }
    const env = this.g.render.matOpaque.envMapIntensity;
    for (const m of MATS.values()) m.envMapIntensity = env * 1.1;
    MAT_G.envMapIntensity = env * 1.6;
    this.fireLevel = 0; this.fireDist = 1e9;
    // refazer malha custa ~10 ms por carro: um por quadro garantido, mais só se sobrar tempo
    const t0 = performance.now();
    let done = 0;
    for (const car of this.list) {
      if (car.dead) continue;
      if (car.awake) this.simulate(car, dt);
      else if (car.check) { car.check = false; if (!this.supported(car)) this.wake(car); }
      if (car.burn > 0) this.burnStep(car, dt);
      if (car.dirty && (done === 0 || performance.now() - t0 < 5)) { done++; this.remesh(car); }
      car.root.position.copy(car.pos); car.root.quaternion.copy(car.quat);
    }
    if (this.list.length > 8 && this.list.some((c) => c.dead)) this.list = this.list.filter((c) => !c.dead);
    this.carLights();
  }

  private remesh(car: Car) {
    car.dirty = false;
    this.own(car);
    const [go, gg] = meshVehicle(car.m);
    const oldO = car.mesh.geometry, oldG = car.glass.geometry;
    car.mesh.geometry = go; car.glass.geometry = gg;
    car.lamps = undefined;   // farol pode ter sido estourado
    // a geometria antiga só é descartada se não for a compartilhada do cache
    const c = cache.get(car.key);
    if (!c || c.geo[0] !== oldO) oldO.dispose();
    if (!c || c.geo[1] !== oldG) oldG.dispose();
    const before = car.m.count;
    // recalcula massa/pontos (o centro de massa muda: compensa a posição)
    _w.copy(car.com);
    this.measure(car);
    _v.copy(car.com).sub(_w).applyQuaternion(car.quat);
    car.pos.add(_v);
    car.inner.position.copy(car.com).multiplyScalar(-1);
    if (car.m.count < car.count0 * 0.06 || car.m.count < 60) {
      // sobrou quase nada: vira cacos
      this.kill(car);
      this.onWreck?.(before);
    }
  }

  /** Ainda tem chão embaixo dos pontos mais baixos? */
  private supported(car: Car) {
    if (car.m.mount === 'back') {
      // preso pelo fundo: a parede logo atrás ainda existe em pelo menos 30% dos pontos?
      const { ny, nz } = car.m, w = this.g.world;
      let n = 0, ok = 0;
      for (let y = 3; y < ny; y += 7) for (let z = 3; z < nz; z += 7) {
        this.toWorld(car, -0.3, (y + .5) * VS, (z + .5) * VS, _w);
        const xi = Math.floor(_w.x), yi = Math.floor(_w.y), zi = Math.floor(_w.z);
        n++;
        if (w.solid(xi, yi, zi) && w.get(xi, yi, zi) !== M.VEH) ok++;
      }
      return ok >= n * 0.3;
    }
    _m4.makeRotationFromQuaternion(car.quat);
    const e = _m4.elements, p = car.pts, w = this.g.world;
    let minY = 1e9;
    const ys: number[] = [];
    for (let k = 0; k < p.length; k += 3) { const y = car.pos.y + e[1] * p[k] + e[5] * p[k + 1] + e[9] * p[k + 2]; ys.push(y); if (y < minY) minY = y; }
    let low = 0, sup = 0;
    for (let k = 0, j = 0; k < p.length; k += 3, j++) {
      if (ys[j] > minY + 0.35) continue;
      low++;
      const x = car.pos.x + e[0] * p[k] + e[4] * p[k + 1] + e[8] * p[k + 2];
      const z = car.pos.z + e[2] * p[k] + e[6] * p[k + 1] + e[10] * p[k + 2];
      if (w.solid(Math.floor(x), Math.floor(ys[j] - 0.2), Math.floor(z))) sup++;
    }
    return low > 0 && sup >= Math.min(3, low);
  }

  private simulate(car: Car, dt: number) {
    const sp = car.vel.length() + car.ang.length() * car.radius;
    const steps = Math.min(8, Math.max(2, Math.ceil(sp * dt / 0.12)));
    const h = dt / steps;
    let touched = false;
    for (let s = 0; s < steps; s++) {
      const w = this.g.world;
      const ci = Math.floor(car.pos.x), cj = Math.floor(car.pos.y), ck = Math.floor(car.pos.z);
      const water = w.get(ci, cj, ck) === M.WATER || (w.seaLevel >= 0 && car.pos.y < w.seaLevel + 0.6);
      if (water) {
        if (!car.wet) {
          car.wet = true;
          this.g.fx.bigSplash(car.pos.x, car.pos.y + 1, car.pos.z, Math.min(2.5, 0.6 + car.vel.length() / 14), 3);
          this.g.sfx.splash(Math.min(1.5, 0.5 + car.vel.length() / 20), this.g.render.camera.position.distanceTo(car.pos));
          if (car.burn > 0 && !car.forever) { car.burn = 0; car.fuel = -1; }
        }
        car.vel.y -= GRAVITY * h * 0.18;
        car.vel.multiplyScalar(Math.max(0, 1 - h * 2.6));
        car.ang.multiplyScalar(Math.max(0, 1 - h * 2.2));
        if (Math.random() < h * 6) this.g.fx.splash(car.pos.x + (Math.random() - .5) * 2, car.pos.y + 1, car.pos.z + (Math.random() - .5) * 2, 0.3);
      } else {
        car.vel.y -= GRAVITY * h;
        car.vel.multiplyScalar(1 - 0.02 * h);
      }
      car.drive?.step(h);
      car.pos.addScaledVector(car.vel, h);
      const a = car.ang.length();
      if (a > 1e-6) { _q.setFromAxisAngle(_v.copy(car.ang).divideScalar(a), a * h); car.quat.premultiply(_q).normalize(); }
      if (this.contacts(car, h)) touched = true;
    }
    if (touched) {
      car.air = 0;
      if (car.vel.lengthSq() < 0.5 && car.ang.lengthSq() < 0.25) car.still += dt; else car.still = 0;
      if (car.still > 0.45 && !car.drive) this.sleep(car);
    } else car.air += dt;
    if (car.pos.y < -30 || (car.air > 12 && !car.drive)) this.kill(car);
  }

  /** Pontos de contato contra o mundo: impulso normal com atrito, e empurra para fora. */
  private contacts(car: Car, h: number): boolean {
    const w = this.g.world;
    _m4.makeRotationFromQuaternion(car.quat);
    const e = _m4.elements, p = car.pts;
    let any = false;
    for (let k = 0; k < p.length; k += 3) {
      _r.set(e[0] * p[k] + e[4] * p[k + 1] + e[8] * p[k + 2], e[1] * p[k] + e[5] * p[k + 1] + e[9] * p[k + 2], e[2] * p[k] + e[6] * p[k + 1] + e[10] * p[k + 2]);
      const X = car.pos.x + _r.x, Y = car.pos.y + _r.y, Z = car.pos.z + _r.z;
      const cx = Math.floor(X), cy = Math.floor(Y), cz = Math.floor(Z);
      if (!w.solid(cx, cy, cz)) continue;
      // normal: a face livre mais perto
      let depth = 1e9;
      _n.set(0, 1, 0);
      const test = (fx: number, fy: number, fz: number, dd: number) => { if (dd < depth && !w.solid(cx + fx, cy + fy, cz + fz)) { depth = dd; _n.set(fx, fy, fz); } };
      test(0, 1, 0, cy + 1 - Y);
      test(1, 0, 0, cx + 1 - X); test(-1, 0, 0, X - cx);
      test(0, 0, 1, cz + 1 - Z); test(0, 0, -1, Z - cz);
      test(0, -1, 0, Y - cy);
      if (depth > 1e8) { let u = 1; while (u < 4 && w.solid(cx, cy + u, cz)) u++; depth = cy + u - Y; _n.set(0, 1, 0); }
      // carro dirigido: degrau baixo (só esta camada, com ar em cima) é subida, não parede
      else if (car.drive && _n.y === 0 && cy + 1 - Y < 1.05 && !w.solid(cx, cy + 1, cz)) { depth = cy + 1 - Y; _n.set(0, 1, 0); }
      any = true;
      // velocidade no ponto
      _v.crossVectors(car.ang, _r).add(car.vel);
      const vn = _v.dot(_n);
      if (vn < 0) {
        _t.crossVectors(_r, _n); this.invI(car, _t, _a);
        const kN = 1 / car.mass + _n.dot(_b.crossVectors(_a, _r));
        const e2 = -vn > 9 ? 0.22 : 0.04;
        const j = -(1 + e2) * vn / kN;
        car.vel.addScaledVector(_n, j / car.mass);
        car.ang.addScaledVector(_a, j);
        // atrito
        _v.crossVectors(car.ang, _r).add(car.vel);
        _t.copy(_n).multiplyScalar(_v.dot(_n));
        _v.sub(_t);
        const vt = _v.length();
        if (vt > 1e-4) {
          _v.divideScalar(vt);
          _t.crossVectors(_r, _v); this.invI(car, _t, _a);
          const kT = 1 / car.mass + _v.dot(_b.crossVectors(_a, _r));
          const jt = Math.min(vt / kT, 0.7 * j);
          car.vel.addScaledVector(_v, -jt / car.mass);
          car.ang.addScaledVector(_a, -jt);
          if (car.drive && vt > 5) car.drive.scrape(vt, X, Y, Z);
        }
        // pancada forte: amassa e faz barulho
        if (-vn > 7 && car.impactT <= 0) {
          car.impactT = 0.12;
          const dist = this.g.render.camera.position.distanceTo(car.pos);
          this.g.sfx.hit(S_METAL, Math.min(1.3, -vn / 22), dist * 0.4);
          if (-vn > 9) this.g.sfx.thud(Math.min(1, -vn / 40), dist);
          if (car.drive && -vn > 7) car.drive.crash(-vn, X, Y, Z, _n);
          if (-vn > (car.drive ? 8 : 12)) {
            const lp = this.toModel(car, X, Y, Z, new THREE.Vector3());
            this.own(car);
            const [rm, gl] = this.dent(car, lp, 6 + Math.min(car.drive ? 14 : 10, -vn * 0.35), Math.min(car.drive ? 6 : 4, -vn * (car.drive ? 0.16 : 0.12)));
            if (rm || gl) car.dirty = true;
            if (gl) this.g.sfx.hit(S_GLASS, 0.7, dist * 0.5);
            this.g.fx.dust(X, Y + 0.3, Z, 0.7, 0.66, 0.6, 3, 1.5, 2.2);
          }
          // bateu noutro carro parado: ele acorda e leva o tranco
          if (w.get(cx, cy, cz) === M.VEH) {
            const o = this.owner.get(cx + SX * cz + DY * cy);
            if (o && o !== car && !o.dead) {
              const pt = this.nearestOnBox(o, X, Y, Z, _b);
              this.impulse(o, pt, _t.copy(_n).multiplyScalar(-j * 0.6));
              this.wake(o);
            }
          }
        }
      }
      // tira de dentro
      const corr = Math.min(0.5, Math.max(0, depth - 0.005)) * 0.55;
      car.pos.addScaledVector(_n, corr);
    }
    if (car.impactT > 0) car.impactT -= h;
    if (any) { car.ang.multiplyScalar(Math.max(0, 1 - h * 0.6)); }
    return any;
  }

  // ------------------------------------------------------------------ fogo
  private burnStep(car: Car, dt: number) {
    const g = this.g, { nx, ny, nz, vox, pal } = car.m;
    if (!car.forever) car.burn -= dt;
    const dist = g.render.camera.position.distanceTo(car.pos);
    // labaredas saindo de dentro e de cima
    const rate = car.forever ? 18 : 30;
    for (let k = dt * rate; k > 0; k--) {
      if (Math.random() > k) continue;
      for (let t = 0; t < 12; t++) {
        const x = (Math.random() * nx) | 0, y = (ny * (0.25 + Math.random() * 0.75)) | 0, z = (Math.random() * nz) | 0;
        const i = x + nx * (z + nz * y);
        if (!vox[i]) continue;
        this.toWorld(car, (x + .5) * VS, (y + .5) * VS, (z + .5) * VS, _w);
        g.fx.flame(_w.x, _w.y + 0.2, _w.z, 0.9 + Math.random() * 0.7);
        if (Math.random() < 0.3) g.fx.fireSmoke(_w.x, _w.y + 0.5, _w.z, 2.2);
        break;
      }
    }
    this.fireLevel += car.forever ? 60 : 160;
    if (dist < this.fireDist) this.fireDist = dist;
    // a lataria vai queimando, vidros estouram, pneus derretem
    car.charT -= dt;
    if (car.charT <= 0 && !car.forever) {
      car.charT = 0.35;
      this.own(car);
      const v2 = car.m.vox, s2 = car.m.shade;
      let changed = 0;
      for (let t = 0; t < 900; t++) {
        const x = (Math.random() * nx) | 0, y = (Math.random() * ny) | 0, z = (Math.random() * nz) | 0;
        const i = x + nx * (z + nz * y), c = v2[i];
        if (!c) continue;
        if (pal[c].glass) { if (Math.random() < 0.08) { v2[i] = 0; changed++; } continue; }
        if ((c === TIRE || c === TREAD || c === SEAT) && Math.random() < 0.05) { v2[i] = 0; changed++; continue; }
        if (s2[i] < 200) { s2[i] = Math.max(s2[i], 140) + Math.floor(Math.random() * 30); changed++; }
      }
      if (changed) car.dirty = true;
      if (Math.random() < 0.3) g.fire.igniteSphere(car.pos.x, car.pos.y, car.pos.z, car.radius + 1.5, 0.15, 6);
    }
    if (car.fuel > 0) {
      car.fuel -= dt;
      if (car.fuel <= 0) {
        car.fuel = -1;
        // o tanque explode
        explode(this.g, car.pos.x, car.pos.y - 0.3, car.pos.z, 3.6);
      }
    }
    if (car.burn <= 0 && !car.forever) { car.burn = 0; g.fx.steam(car.pos.x, car.pos.y + 1, car.pos.z); }
  }

  clear() {
    for (const c of this.list) {
      this.g.render.scene.remove(c.root);
      if (!c.shared) { c.mesh.geometry.dispose(); c.glass.geometry.dispose(); }
    }
    this.list = [];
    this.owner.clear();
    for (const l of this.headL) { l.intensity = 0; l.visible = false; }
    this.beacL.intensity = 0; this.beacL.visible = false;
  }
}
