import * as THREE from 'three';
import { SX, SY, SZ, DY, DZ, GRAVITY } from './config';
import { KIND, K_STRUCT, K_TERRAIN, K_BEDROCK, K_VEH, SOUND, LEAFY, HARD, GLASSY, M, hash3 } from './materials';
import { meshPadded, MeshBuf } from './mesher';
import type { World } from './world';
import { P_NOSETTLE, type Debris } from './debris';
import type { Detached, HomeInfo } from './rewind';
import type { Flow } from './nature';

export interface Blast { x: number; y: number; z: number; r: number; p: number; t: number }

interface Body {
  nx: number; ny: number; nz: number;
  mat: Uint8Array; tint: Uint8Array;
  ox: number; oy: number; oz: number;     // origem no mundo (para as cores)
  count: number;
  com: THREE.Vector3;                    // centro de massa em coords locais
  surf: Float32Array;                    // voxels da casca, relativos ao com
  pos: THREE.Vector3; quat: THREE.Quaternion;
  vel: THREE.Vector3; ang: THREE.Vector3;
  mode: number;                          // 0 livre, 1 tombando num pivô
  pivot: THREE.Vector3; axis: THREE.Vector3; omega: number; tilt: number;
  group: THREE.Group; mesh: THREE.Mesh | null; glass: THREE.Mesh | null;
  gen: number; age: number; radius: number; crushes: number;
  wet: boolean;                          // já entrou na água (respingo só uma vez)
  buoy: number;                          // fração do peso que a água segura (casco de barco boia mais)
  keep: boolean;                         // assenta mantendo a forma (casco afundado)
}

const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _m4 = new THREE.Matrix4(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix3();

/** Pedaço que assentou inteiro: onde cada voxel dele foi parar e a pose em que parou (o Rebobinar levanta ele
 *  dali e leva de volta para casa). cells[k] recebeu o voxel local li[k]. */
export interface Baked {
  cells: Int32Array; li: Int32Array;
  mat: Uint8Array; tint: Uint8Array; nx: number; ny: number; nz: number;
  ox: number; oy: number; oz: number; com: THREE.Vector3; count: number;
  pos: THREE.Vector3; quat: THREE.Quaternion; r: number;
}
const BAKED_MAX = 400;

export interface BodyHooks {
  crush(x: number, y: number, z: number, r: number, vx: number, vy: number, vz: number): number;
  impact(x: number, y: number, z: number, speed: number, mass: number, soundClass: number): void;
  /** Pode esmagar o voxel (x,y,z)? (ex.: torres da ponte não se esfarelam com o que cai nelas) */
  canCrush?(x: number, y: number, z: number): boolean;
  /** Empurra um objeto pequeno inteiro (dominó, poste, caixote) para tombar. Devolve quantos voxels saíram. */
  topple?(x: number, y: number, z: number, dx: number, dz: number, speed: number): number;
}

export class Bodies {
  list: Body[] = [];
  /** pedaços que assentaram inteiros (mais novos no fim) */
  baked: Baked[] = [];
  buf = new MeshBuf(8192); bufG = new MeshBuf(512);
  blasts: Blast[] = [];
  lastDir = new THREE.Vector3(1, 0, 0);
  lastDirT = -10;
  time = 0;
  hooks: BodyHooks | null = null;
  onBody: ((mat: Uint8Array, count: number) => void) | null = null;
  /** Velocidade inicial de tombo do próximo corpo criado (0 = padrão). */
  nextOmega = 0;
  /** Direção forçada de tombo do próximo corpo criado (casa rachada: cada metade cai para o seu lado). */
  nextDir: THREE.Vector3 | null = null;
  /** Algo grande caiu na água: (x, superfície, z, velocidade, voxels). */
  onSplash: ((x: number, y: number, z: number, speed: number, count: number) => void) | null = null;

  constructor(public world: World, public debris: Debris, public scene: THREE.Scene,
    public matOpaque: THREE.Material, public matGlass: THREE.Material) {}

  get active() { return this.list.length > 0; }

  /** Cria um corpo a partir de células do mundo (que são removidas). Com kick: sai voando livre com essa velocidade. */
  fromWorld(cells: Int32Array | number[], n: number, kick?: { vx: number; vy: number; vz: number; spin: number; soft?: boolean }) {
    const w = this.world;
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1, y1 = -1, z1 = -1;
    for (let k = 0; k < n; k++) {
      const i = cells[k];
      const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    // ilhas minúsculas viram cacos direto
    if (n < 6) {
      for (let k = 0; k < n; k++) {
        const i = cells[k];
        const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
        const m = w.mat[i], t = w.tint[i];
        w.set(x, y, z, 0);
        this.debris.spawn(x + .5, y + .5, z + .5, (Math.random() - .5) * 2, 0, (Math.random() - .5) * 2, m, t, .9, 0, x, y, z);
      }
      return;
    }
    const nx = x1 - x0 + 1, ny = y1 - y0 + 1, nz = z1 - z0 + 1;
    const mat = new Uint8Array(nx * ny * nz), tint = new Uint8Array(nx * ny * nz);
    for (let k = 0; k < n; k++) {
      const i = cells[k];
      const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      const li = (x - x0) + nx * ((z - z0) + nz * (y - y0));
      mat[li] = w.mat[i]; tint[li] = w.tint[i];
    }
    for (let k = 0; k < n; k++) {
      const i = cells[k];
      w.set(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ, 0);
    }
    const b = this.make(mat, tint, nx, ny, nz, x0, y0, z0, 0);
    if (!b) return;
    this.onBody?.(mat, n);
    b.pos.set(x0, y0, z0).add(b.com);
    if (kick) {
      b.vel.set(kick.vx, kick.vy, kick.vz);
      if (kick.soft) b.crushes = 40; // chicoteia mas não tritura o que acerta
      b.ang.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(kick.spin);
      b.group.position.copy(b.pos);
      return;
    }
    this.initMotion(b);
  }

  /** Corpo a partir de voxels soltos (casco de barco afundando): origin = canto (0,0,0) local no mundo.
   *  Mantém a forma ao assentar (vira destroço inteiro no fundo, não entulho). */
  fromVoxels(mat: Uint8Array, tint: Uint8Array, nx: number, ny: number, nz: number, origin: THREE.Vector3,
    quat: THREE.Quaternion, vel: THREE.Vector3, buoy = 0.7) {
    const b = this.make(mat, tint, nx, ny, nz, 0, 0, 0, 0);
    if (!b) return null;
    b.quat.copy(quat);
    b.pos.copy(b.com).applyQuaternion(quat).add(origin);
    b.vel.copy(vel);
    b.wet = true; b.buoy = buoy; b.keep = true;
    b.group.position.copy(b.pos); b.group.quaternion.copy(b.quat);
    return b;
  }

  /** Bloco enorme (prédio tombando) que acabou de bater: racha em `k` pedaços ao longo da altura e cada um
   *  segue com a velocidade do giro em volta de `pivot` (ω = omega·axis), já freada pelo impacto (`keep`).
   *  origin: onde está agora o canto (0,0,0) local do bloco; ox/oy/oz: onde ele estava (para as cores). */
  breakBlock(mat: Uint8Array, tint: Uint8Array, nx: number, ny: number, nz: number, ox: number, oy: number, oz: number,
    origin: THREE.Vector3, quat: THREE.Quaternion, pivot: THREE.Vector3, axis: THREE.Vector3, omega: number, k: number, keep = 0.35) {
    const filled: number[] = [];
    for (let i = 0; i < mat.length; i++) if (mat[i]) filled.push(i);
    if (!filled.length) return 0;
    const L = nx * nz;
    // sementes espalhadas pela altura (o eixo comprido de um prédio): os pedaços são "fatias" grossas e tortas
    const seeds: number[] = [];
    for (let s = 0; s < k; s++) {
      const yb = ((s + 0.25 + Math.random() * 0.5) / k) * ny;
      let best = filled[0], bd = 1e9;
      for (let t = 0; t < 48; t++) {
        const i = filled[(Math.random() * filled.length) | 0];
        const d = Math.abs(((i / L) | 0) - yb);
        if (d < bd) { bd = d; best = i; }
      }
      seeds.push(best % nx, (best / L) | 0, ((best / nx) | 0) % nz);
    }
    const owner = new Int8Array(mat.length).fill(-1);
    for (const i of filled) {
      const x = i % nx, y = (i / L) | 0, z = ((i / nx) | 0) % nz;
      let bd = 1e9, bs = 0;
      for (let s = 0; s < k; s++) {
        const dx = x - seeds[s * 3], dy = y - seeds[s * 3 + 1], dz = z - seeds[s * 3 + 2];
        const d = dx * dx * 0.3 + dy * dy + dz * dz * 0.3 + hash3(x >> 2, y >> 2, z >> 2, s) * 40;
        if (d < bd) { bd = d; bs = s; }
      }
      owner[i] = bs;
    }
    const w = _v2.copy(axis).multiplyScalar(omega);
    let made = 0;
    for (let s = 0; s < k; s++) {
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1, y1 = -1, z1 = -1, n = 0;
      for (const i of filled) {
        if (owner[i] !== s) continue;
        const x = i % nx, y = (i / L) | 0, z = ((i / nx) | 0) % nz;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        n++;
      }
      if (!n) continue;
      const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
      const pm = new Uint8Array(sx * sy * sz), pt = new Uint8Array(pm.length);
      for (const i of filled) {
        if (owner[i] !== s) continue;
        const x = i % nx, y = (i / L) | 0, z = ((i / nx) | 0) % nz;
        const li = (x - x0) + sx * ((z - z0) + sz * (y - y0));
        pm[li] = mat[i]; pt[li] = tint[i];
      }
      const b = this.make(pm, pt, sx, sy, sz, ox + x0, oy + y0, oz + z0, 1);
      if (!b) continue;
      b.quat.copy(quat);
      b.pos.set(x0, y0, z0).add(b.com).applyQuaternion(quat).add(origin);
      b.vel.crossVectors(w, _v.copy(b.pos).sub(pivot)).multiplyScalar(keep);
      if (b.vel.length() > 40) b.vel.setLength(40);
      b.ang.copy(w).multiplyScalar(0.45).add(_v.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(0.35));
      b.crushes = 28; // ainda amassa o que acertar, mas não cava a rua para sempre
      b.group.position.copy(b.pos); b.group.quaternion.copy(b.quat);
      made++;
    }
    this.onBody?.(mat, filled.length);
    return made;
  }

  private make(mat: Uint8Array, tint: Uint8Array, nx: number, ny: number, nz: number, ox: number, oy: number, oz: number, gen: number): Body | null {
    let cx = 0, cy = 0, cz = 0, count = 0;
    const surf: number[] = [];
    const at = (x: number, y: number, z: number) =>
      x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz ? 0 : mat[x + nx * (z + nz * y)];
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (!mat[x + nx * (z + nz * y)]) continue;
      count++; cx += x + .5; cy += y + .5; cz += z + .5;
      if (!at(x + 1, y, z) || !at(x - 1, y, z) || !at(x, y + 1, z) || !at(x, y - 1, z) || !at(x, y, z + 1) || !at(x, y, z - 1))
        surf.push(x + .5, y + .5, z + .5);
    }
    if (!count) return null;
    const com = new THREE.Vector3(cx / count, cy / count, cz / count);
    let rad = 0;
    for (let k = 0; k < surf.length; k += 3) {
      surf[k] -= com.x; surf[k + 1] -= com.y; surf[k + 2] -= com.z;
      rad = Math.max(rad, Math.hypot(surf[k], surf[k + 1], surf[k + 2]));
    }
    // malha
    const P = [nx + 2, ny + 2, nz + 2];
    const pm = new Uint8Array(P[0] * P[1] * P[2]), pt = new Uint8Array(pm.length);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const li = x + nx * (z + nz * y), pi = (x + 1) + P[0] * ((z + 1) + P[2] * (y + 1));
      pm[pi] = mat[li]; pt[pi] = tint[li];
    }
    meshPadded(pm, pt, P[0], P[1], P[2], ox, oy, oz, this.buf, this.bufG);
    const group = new THREE.Group();
    let mesh: THREE.Mesh | null = null, glass: THREE.Mesh | null = null;
    const geo = this.buf.toGeometry();
    if (geo) {
      mesh = new THREE.Mesh(geo, this.matOpaque);
      mesh.position.copy(com).negate();
      mesh.castShadow = true; mesh.receiveShadow = true;
      group.add(mesh);
    }
    const geoG = this.bufG.toGeometry();
    if (geoG) {
      glass = new THREE.Mesh(geoG, this.matGlass);
      glass.position.copy(com).negate(); glass.renderOrder = 2;
      group.add(glass);
    }
    this.scene.add(group);
    const b: Body = {
      nx, ny, nz, mat, tint, ox, oy, oz, count, com, surf: new Float32Array(surf),
      pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), ang: new THREE.Vector3(),
      mode: 0, pivot: new THREE.Vector3(), axis: new THREE.Vector3(), omega: 0, tilt: 0,
      group, mesh, glass, gen, age: 0, radius: rad, crushes: 0, wet: false, buoy: 0.7, keep: false,
    };
    this.list.push(b);
    return b;
  }

  /** Decide se o corpo tomba num pivô (árvore cortada) ou cai livre; aplica explosões recentes. */
  private initMotion(b: Body) {
    const w = this.world;
    const sup: number[] = [];
    const force = this.nextDir;
    this.nextDir = null;
    const { nx, ny, nz, mat } = b;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      for (let y = 0; y < ny; y++) {
        if (!mat[x + nx * (z + nz * y)]) continue;
        // primeiro voxel de baixo desta coluna
        const wx = b.ox + x, wy = b.oy + y, wz = b.oz + z;
        for (let k = 1; k <= 4; k++) if (w.solid(wx, wy - k, wz)) { sup.push(wx + .5, wy - k + 1, wz + .5); break; }
        break;
      }
    }
    let blasted = false;
    for (const bl of this.blasts) {
      _v.copy(b.pos).sub(_v2.set(bl.x, bl.y, bl.z));
      const d = _v.length();
      if (d > bl.r * 2.6) continue;
      const f = bl.p * (1 - d / (bl.r * 2.6)) / Math.sqrt(Math.max(1, b.count / 150));
      _v.normalize();
      b.vel.addScaledVector(_v, f).y += f * 0.35;
      b.ang.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(f * 0.08 + 0.5);
      blasted = true;
    }
    if (blasted || !sup.length) {
      if (!blasted) b.ang.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(0.3);
      return;
    }
    // tomba: escolhe direção (desequilíbrio do centro de massa, ou o empurrão do jogador)
    let sx = 0, sz = 0;
    const ns = sup.length / 3;
    for (let k = 0; k < sup.length; k += 3) { sx += sup[k]; sz += sup[k + 2]; }
    sx /= ns; sz /= ns;
    const dir = new THREE.Vector3(b.pos.x - sx, 0, b.pos.z - sz);
    if (force) dir.copy(force);
    else if (dir.length() < 1.5) {
      if (this.time - this.lastDirT < 2) dir.copy(this.lastDir);
      else dir.set(Math.random() - .5, 0, Math.random() - .5);
    }
    dir.y = 0; dir.normalize();
    let best = -1e9, bi = 0;
    for (let k = 0; k < sup.length; k += 3) {
      const d = sup[k] * dir.x + sup[k + 2] * dir.z;
      if (d > best) { best = d; bi = k; }
    }
    b.mode = 1;
    b.pivot.set(sup[bi] + dir.x * .5, sup[bi + 1], sup[bi + 2] + dir.z * .5);
    b.axis.set(dir.z, 0, -dir.x);
    b.omega = this.nextOmega || 0.25;
    this.nextOmega = 0;
    b.tilt = 0;
  }

  update(dt: number) {
    this.time += dt;
    this.blasts = this.blasts.filter((bl) => this.time - bl.t < 0.35);
    for (let k = 0; k < this.list.length; k++) {
      const b = this.list[k];
      b.age += dt;
      const sp = b.vel.length() + b.ang.length() * b.radius + Math.abs(b.omega) * 20;
      const steps = Math.min(6, Math.max(1, Math.ceil(sp * dt / 0.4)));
      let alive = true;
      for (let s = 0; s < steps && alive; s++) alive = this.step(b, dt / steps);
      if (!alive) { this.list.splice(k, 1); k--; continue; }
      if (b.pos.y < -100 || b.age > 25) { this.remove(b); this.list.splice(k, 1); k--; continue; }
      b.group.position.copy(b.pos);
      b.group.quaternion.copy(b.quat);
      if (b.group.scale.x < 1) b.group.scale.setScalar(Math.min(1, b.group.scale.x + dt * 0.8));
    }
  }

  private step(b: Body, h: number): boolean {
    const p0 = b.pos.clone(), q0 = b.quat.clone();
    if (b.mode === 1) {
      _v.copy(b.pos).sub(b.pivot);
      const L = Math.max(2, _v.length());
      const sinT = Math.sqrt(_v.x * _v.x + _v.z * _v.z) / L;
      const alpha = (GRAVITY * 1.5 / L) * (sinT + 0.12);
      b.omega += alpha * h;
      const da = b.omega * h;
      _q.setFromAxisAngle(b.axis, da);
      _v.applyQuaternion(_q);
      b.pos.copy(b.pivot).add(_v);
      b.quat.premultiply(_q);
      b.tilt += da;
      b.vel.crossVectors(b.axis, _v).multiplyScalar(b.omega);
      b.ang.copy(b.axis).multiplyScalar(b.omega);
      if (b.tilt > 1.15) b.mode = 0; // solta do pivô
    } else {
      const w = this.world;
      const wx = Math.floor(b.pos.x), wy = Math.floor(b.pos.y), wz = Math.floor(b.pos.z);
      if (w.get(wx, wy, wz) === M.WATER) {
        // na água: empuxo segura quase todo o peso, o arrasto freia forte e o giro amansa
        if (!b.wet) {
          b.wet = true;
          let sy = wy; while (sy < SY - 1 && w.get(wx, sy + 1, wz) === M.WATER) sy++;
          this.onSplash?.(b.pos.x, sy + 1, b.pos.z, b.vel.length(), b.count);
        }
        b.vel.y -= GRAVITY * h * (1 - b.buoy);
        b.vel.multiplyScalar(Math.max(0, 1 - h * (1.4 + b.vel.length() * 0.05)));
        b.ang.multiplyScalar(Math.max(0, 1 - h * 1.5));
      } else b.vel.y -= GRAVITY * h;
      b.vel.multiplyScalar(1 - 0.05 * h);
      b.pos.addScaledVector(b.vel, h);
      const a = b.ang.length();
      if (a > 1e-5) {
        _q.setFromAxisAngle(_v.copy(b.ang).divideScalar(a), a * h);
        b.quat.premultiply(_q).normalize();
      }
    }
    // colisão: centros dos voxels da casca contra o mundo
    _m.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(b.quat));
    const e = _m.elements;
    const s = b.surf, w = this.world;
    const px = b.pos.x, py = b.pos.y, pz = b.pos.z;
    const contacts: number[] = [];
    let hitTerrain = false;
    for (let k = 0; k < s.length; k += 3) {
      const lx = s[k], ly = s[k + 1], lz = s[k + 2];
      const wx = px + e[0] * lx + e[3] * ly + e[6] * lz;
      const wy = py + e[1] * lx + e[4] * ly + e[7] * lz;
      const wz = pz + e[2] * lx + e[5] * ly + e[8] * lz;
      const cx = Math.floor(wx), cy = Math.floor(wy), cz = Math.floor(wz);
      if (!w.solid(cx, cy, cz)) continue;
      // alga no fundo do mar não segura nada: some quando o casco passa
      if (b.wet && cy <= w.seaLevel && LEAFY[w.get(cx, cy, cz)]) { w.set(cx, cy, cz, 0); continue; }
      if (b.mode === 1) {
        const dx = wx - b.pivot.x, dy = wy - b.pivot.y, dz = wz - b.pivot.z;
        if (dx * dx + dy * dy + dz * dz < 9) continue;
      }
      if (contacts.length < 120) contacts.push(cx, cy, cz);
      const m = w.get(cx, cy, cz);
      if (cy < 0 || KIND[m] === K_TERRAIN || KIND[m] === K_BEDROCK) hitTerrain = true;
    }
    if (!contacts.length) return true;

    // volta para antes do contato
    b.pos.copy(p0); b.quat.copy(q0);
    // velocidade do ponto de contato (inclui a rotação)
    let ax = 0, ay = 0, az = 0;
    const nc = contacts.length / 3;
    for (let k = 0; k < contacts.length; k += 3) { ax += contacts[k]; ay += contacts[k + 1]; az += contacts[k + 2]; }
    ax = ax / nc + .5; ay = ay / nc + .5; az = az / nc + .5;
    _v.set(ax - b.pos.x, ay - b.pos.y, az - b.pos.z);
    _v2.crossVectors(b.ang, _v).add(b.vel);
    const speed = Math.max(b.vel.length(), _v2.length());
    this.hooks?.impact(ax, ay, az, speed, b.count, this.dominantSound(b));

    // objetos pequenos e inteiros são empurrados (efeito dominó) em vez de esmagados
    if (speed > 2.5 && this.hooks?.topple && b.age > 0.05) {
      const cvx = _v2.x, cvz = _v2.z;
      let tp = 0;
      for (let k = 0; k < contacts.length && k < 90; k += 3) tp += this.hooks.topple(contacts[k], contacts[k + 1], contacts[k + 2], cvx, cvz, speed);
      if (tp > 0) {
        b.vel.multiplyScalar(0.8);
        if (b.mode === 1) b.omega *= 0.75;
        return true;
      }
    }

    // esmaga o que é mais fraco que ele
    if (speed > 8 && b.crushes < 40 && b.count > 20) {
      const r = Math.min(3.4, 1.1 + speed * 0.035 + Math.log10(b.count) * 0.35);
      let removed = 0;
      for (let k = 0; k < contacts.length && k < 60; k += 3) {
        const m = w.get(contacts[k], contacts[k + 1], contacts[k + 2]);
        if (!m || (KIND[m] !== K_STRUCT && KIND[m] !== K_VEH && !(hitTerrain && speed > 22 && KIND[m] === K_TERRAIN))) continue;
        if (this.hooks?.canCrush && !this.hooks.canCrush(contacts[k], contacts[k + 1], contacts[k + 2])) continue;
        removed += this.hooks?.crush(contacts[k] + .5, contacts[k + 1] + .5, contacts[k + 2] + .5, r, b.vel.x, b.vel.y, b.vel.z) ?? 0;
      }
      if (removed > 0) {
        b.crushes++;
        b.vel.multiplyScalar(Math.max(0.6, 1 - removed / (b.count * 2 + 30)));
        b.ang.multiplyScalar(0.92);
        return true;
      }
    }
    if (b.mode === 1) b.mode = 0;
    if (b.count < 30) { this.shatter(b, speed); return false; }
    if (speed > 13) {
      // pancada muito forte: racha em vários pedaços
      if (speed > 46 && b.count > 380 && b.gen < 2) { this.fracture(b, speed); return false; }
      // pancada normal: quebra só onde bateu (folhas estouram), o resto segue inteiro
      if (b.gen < 6) { if (this.damage(b, contacts, speed)) return false; }
      else { this.shatter(b, speed); return false; }
    }
    // quicou devagar? assenta
    if (speed > 6 && b.gen < 6) {
      b.vel.y = Math.abs(b.vel.y) * 0.22; b.vel.x *= 0.5; b.vel.z *= 0.5; b.ang.multiplyScalar(0.5);
      b.gen++;
      return true;
    }
    this.settle(b);
    return false;
  }

  /** Quebra o corpo perto dos pontos de contato; o que sobra se divide em partes conectadas. */
  private damage(b: Body, contacts: number[], speed: number): boolean {
    const { nx, ny, nz, mat } = b;
    const qi = b.quat.clone().invert();
    const pts: number[] = [];
    for (let k = 0; k < contacts.length; k += 3) {
      _v.set(contacts[k] + .5, contacts[k + 1] + .5, contacts[k + 2] + .5).sub(b.pos).applyQuaternion(qi).add(b.com);
      pts.push(_v.x, _v.y, _v.z);
    }
    const rS = 0.9 + speed * 0.045, rL = rS * 2 + 1.5;
    const R = Math.ceil(rL) + 1;
    const gone = new Uint8Array(mat.length);
    const removed: number[] = [];
    for (let k = 0; k < pts.length; k += 3) {
      const px = pts[k], py = pts[k + 1], pz = pts[k + 2];
      const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(nx - 1, Math.floor(px + R));
      const y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(ny - 1, Math.floor(py + R));
      const z0 = Math.max(0, Math.floor(pz - R)), z1 = Math.min(nz - 1, Math.floor(pz + R));
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const li = x + nx * (z + nz * y);
        const m = mat[li];
        if (!m || gone[li]) continue;
        const d = Math.hypot(x + .5 - px, y + .5 - py, z + .5 - pz);
        const lim = (LEAFY[m] || GLASSY[m] ? rL : rS * (1 - HARD[m] * 0.6)) * (0.75 + hash3(x, y, z, 5) * 0.5);
        if (d < lim) { gone[li] = 1; removed.push(li); }
      }
    }
    if (!removed.length) return false;
    // cacos
    const p = new THREE.Vector3();
    const spread = 2 + Math.min(7, speed * 0.16);
    for (const li of removed) {
      const x = li % nx, y = (li / (nx * nz)) | 0, z = ((li / nx) | 0) % nz;
      this.worldOf(b, x, y, z, p);
      _v.set(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z);
      _v2.crossVectors(b.ang, _v).add(b.vel);
      const m = mat[li];
      this.debris.spawn(p.x, p.y, p.z,
        _v2.x * 0.35 + (Math.random() - .5) * spread, Math.abs(_v2.y) * 0.15 + Math.random() * spread, _v2.z * 0.35 + (Math.random() - .5) * spread,
        m, b.tint[li], (LEAFY[m] ? 0.7 : 0.85) + Math.random() * 0.15, GLASSY[m] ? P_NOSETTLE : 0, b.ox + x, b.oy + y, b.oz + z);
      mat[li] = 0;
    }
    // separa em partes conectadas
    const lab = new Int32Array(mat.length).fill(-1);
    const stack: number[] = [];
    const parts: number[][] = [];
    for (let i = 0; i < mat.length; i++) {
      if (!mat[i] || lab[i] >= 0) continue;
      const id = parts.length, cells: number[] = [];
      lab[i] = id; stack.push(i);
      while (stack.length) {
        const c = stack.pop()!;
        cells.push(c);
        const x = c % nx, y = (c / (nx * nz)) | 0, z = ((c / nx) | 0) % nz;
        const nb = [x > 0 ? c - 1 : -1, x < nx - 1 ? c + 1 : -1, z > 0 ? c - nx : -1, z < nz - 1 ? c + nx : -1, y > 0 ? c - nx * nz : -1, y < ny - 1 ? c + nx * nz : -1];
        for (const j of nb) if (j >= 0 && mat[j] && lab[j] < 0) { lab[j] = id; stack.push(j); }
      }
      parts.push(cells);
    }
    this.remove(b);
    for (const cells of parts) {
      if (cells.length < 6) {
        for (const li of cells) {
          const x = li % nx, y = (li / (nx * nz)) | 0, z = ((li / nx) | 0) % nz;
          this.worldOf(b, x, y, z, p);
          this.debris.spawn(p.x, p.y, p.z, b.vel.x * 0.3 + (Math.random() - .5) * 2, Math.random() * 3, b.vel.z * 0.3 + (Math.random() - .5) * 2, mat[li], b.tint[li], .85, 0, b.ox + x, b.oy + y, b.oz + z);
        }
        continue;
      }
      const piece = this.piece(b, cells, b.gen + 1);
      if (!piece) continue;
      _v.copy(piece.pos).sub(b.pos);
      _v2.crossVectors(b.ang, _v).add(b.vel);
      piece.vel.set(_v2.x * 0.55, Math.abs(_v2.y) * 0.18 + 0.5, _v2.z * 0.55);
      piece.ang.copy(b.ang).multiplyScalar(0.5).add(_v.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(0.3));
    }
    return true;
  }

  /** Cria um corpo novo com um subconjunto de voxels de b, na mesma pose. */
  private piece(b: Body, cells: number[], gen: number): Body | null {
    const { nx, nz, mat } = b;
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1, y1 = -1, z1 = -1;
    for (const i of cells) {
      const x = i % nx, y = (i / (nx * nz)) | 0, z = ((i / nx) | 0) % nz;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
    const pm = new Uint8Array(sx * sy * sz), pt = new Uint8Array(sx * sy * sz);
    for (const i of cells) {
      const x = i % nx, y = (i / (nx * nz)) | 0, z = ((i / nx) | 0) % nz;
      const li = (x - x0) + sx * ((z - z0) + sz * (y - y0));
      pm[li] = mat[i]; pt[li] = b.tint[i];
    }
    const piece = this.make(pm, pt, sx, sy, sz, b.ox + x0, b.oy + y0, b.oz + z0, gen);
    if (!piece) return null;
    _v.set(x0 + piece.com.x - b.com.x, y0 + piece.com.y - b.com.y, z0 + piece.com.z - b.com.z).applyQuaternion(b.quat);
    piece.pos.copy(b.pos).add(_v);
    piece.quat.copy(b.quat);
    piece.group.position.copy(piece.pos); piece.group.quaternion.copy(piece.quat);
    return piece;
  }

  private dominantSound(b: Body) {
    const c = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < b.mat.length; i += 7) if (b.mat[i]) c[SOUND[b.mat[i]]]++;
    let best = 0; for (let i = 1; i < 7; i++) if (c[i] > c[best]) best = i;
    return best;
  }

  /** Posição no mundo de um voxel local. */
  private worldOf(b: Body, x: number, y: number, z: number, out: THREE.Vector3) {
    return out.set(x + .5 - b.com.x, y + .5 - b.com.y, z + .5 - b.com.z).applyQuaternion(b.quat).add(b.pos);
  }

  private fracture(b: Body, speed: number) {
    const k = Math.max(2, Math.min(9, Math.round(b.count / 650)));
    const { nx, ny, nz, mat } = b;
    const seeds: number[] = [];
    const filled: number[] = [];
    for (let i = 0; i < mat.length; i++) if (mat[i]) filled.push(i);
    for (let s = 0; s < k; s++) {
      const i = filled[(Math.random() * filled.length) | 0];
      seeds.push(i % nx, (i / (nx * nz)) | 0, ((i / nx) | 0) % nz);
    }
    const owner = new Int8Array(mat.length).fill(-1);
    for (const i of filled) {
      const x = i % nx, y = (i / (nx * nz)) | 0, z = ((i / nx) | 0) % nz;
      let bd = 1e9, bs = 0;
      for (let s = 0; s < k; s++) {
        const dx = x - seeds[s * 3], dy = y - seeds[s * 3 + 1], dz = z - seeds[s * 3 + 2];
        const d = dx * dx + dy * dy * 1.4 + dz * dz + Math.random() * 6;
        if (d < bd) { bd = d; bs = s; }
      }
      owner[i] = bs;
    }
    this.remove(b);
    for (let s = 0; s < k; s++) {
      const cells: number[] = [];
      for (const i of filled) if (owner[i] === s) cells.push(i);
      if (!cells.length) continue;
      const piece = this.piece(b, cells, b.gen + 1);
      if (!piece) continue;
      _v.copy(piece.pos).sub(b.pos);
      const out = _v.clone().setY(0).normalize().multiplyScalar(speed * (0.08 + Math.random() * 0.1));
      piece.vel.set(b.vel.x * 0.45, Math.abs(b.vel.y) * 0.12 + 1 + Math.random() * 3, b.vel.z * 0.45).add(out);
      piece.ang.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(1.2 + speed * 0.04).add(b.ang.clone().multiplyScalar(0.5));
    }
  }

  private shatter(b: Body, speed: number) {
    const { nx, ny, nz, mat } = b;
    const p = new THREE.Vector3();
    const w = this.world;
    const spread = 2 + Math.min(6, speed * 0.15);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const li = x + nx * (z + nz * y);
      const m = mat[li];
      if (!m) continue;
      this.worldOf(b, x, y, z, p);
      _v2.set(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z);
      const rx = _v2.x, ry = _v2.y, rz = _v2.z;
      const ok = this.debris.spawn(p.x, p.y, p.z,
        b.vel.x * 0.3 + (b.ang.y * rz - b.ang.z * ry) * 0.5 + (Math.random() - .5) * spread,
        Math.abs(b.vel.y) * 0.08 + Math.random() * spread * 0.9,
        b.vel.z * 0.3 + (b.ang.x * ry - b.ang.y * rx) * 0.5 + (Math.random() - .5) * spread,
        m, b.tint[li], 0.8 + Math.random() * 0.2, 0, b.ox + x, b.oy + y, b.oz + z);
      if (!ok) {
        const cx = Math.floor(p.x), cy = Math.floor(p.y), cz = Math.floor(p.z);
        if (!w.solid(cx, cy, cz)) w.place(cx, cy, cz, m, true, b.tint[li]);
      }
    }
    this.remove(b);
  }

  /** Coloca de volta no mundo. Quase alinhado: vira estrutura de novo; torto: vira entulho solto. */
  private settle(b: Body) {
    const w = this.world;
    const rec: number[] = [];
    const pose = b.pos.clone(), poseQ = b.quat.clone();
    const R = new THREE.Matrix4().makeRotationFromQuaternion(b.quat).elements;
    // tenta alinhar aos eixos
    const cols = [[R[0], R[1], R[2]], [R[4], R[5], R[6]], [R[8], R[9], R[10]]];
    const snapped: number[][] = [];
    let minDot = 1;
    const used = new Set<number>();
    for (const c of cols) {
      let ai = 0; for (let a = 1; a < 3; a++) if (Math.abs(c[a]) > Math.abs(c[ai])) ai = a;
      minDot = Math.min(minDot, Math.abs(c[ai]));
      used.add(ai);
      const v = [0, 0, 0]; v[ai] = Math.sign(c[ai]); snapped.push(v);
    }
    const aligned = (minDot > 0.96 || (b.keep && minDot > 0.6)) && used.size === 3;
    const { nx, ny, nz, mat } = b;
    const p = new THREE.Vector3();
    if (aligned) {
      // desce na grade até encostar
      const place: number[] = [];
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const li = x + nx * (z + nz * y);
        if (!mat[li]) continue;
        const rx = x + .5 - b.com.x, ry = y + .5 - b.com.y, rz = z + .5 - b.com.z;
        const wx = b.pos.x + snapped[0][0] * rx + snapped[1][0] * ry + snapped[2][0] * rz;
        const wy = b.pos.y + snapped[0][1] * rx + snapped[1][1] * ry + snapped[2][1] * rz;
        const wz = b.pos.z + snapped[0][2] * rx + snapped[1][2] * ry + snapped[2][2] * rz;
        place.push(Math.floor(wx), Math.floor(wy), Math.floor(wz), li);
      }
      const blocks = (x: number, y: number, z: number) => w.solid(x, y, z) && !(b.wet && y <= w.seaLevel && LEAFY[w.get(x, y, z)]);
      let drop = 0;
      for (; drop < 3; drop++) {
        let blocked = false;
        for (let k = 0; k < place.length; k += 4) if (blocks(place[k], place[k + 1] - drop - 1, place[k + 2])) { blocked = true; break; }
        if (blocked) break;
      }
      for (let k = 0; k < place.length; k += 4) {
        const x = place[k], z = place[k + 2];
        let y = place[k + 1] - drop;
        while (y < SY && blocks(x, y, z)) y++;
        if (x < 0 || z < 0 || x >= SX || z >= SZ || y < 0 || y >= SY) continue;
        w.place(x, y, z, mat[place[k + 3]], false, b.tint[place[k + 3]]);
        rec.push(x + DZ * z + DY * y, place[k + 3]);
      }
      // pose em que ficou: giro alinhado aos eixos e o centro deslocado para cair certinho na grade
      if (place.length) {
        const li0 = place[3], x0 = li0 % nx, y0 = (li0 / (nx * nz)) | 0, z0 = ((li0 / nx) | 0) % nz;
        const rx = x0 + .5 - b.com.x, ry = y0 + .5 - b.com.y, rz = z0 + .5 - b.com.z;
        const wx = b.pos.x + snapped[0][0] * rx + snapped[1][0] * ry + snapped[2][0] * rz;
        const wy = b.pos.y + snapped[0][1] * rx + snapped[1][1] * ry + snapped[2][1] * rz;
        const wz = b.pos.z + snapped[0][2] * rx + snapped[1][2] * ry + snapped[2][2] * rz;
        pose.set(b.pos.x + place[0] + .5 - wx, b.pos.y + place[1] - drop + .5 - wy, b.pos.z + place[2] + .5 - wz);
        _m4.makeBasis(_a.fromArray(snapped[0]), _b.fromArray(snapped[1]), _c.fromArray(snapped[2]));
        poseQ.setFromRotationMatrix(_m4);
      }
    } else {
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const li = x + nx * (z + nz * y);
        const m = mat[li];
        if (!m) continue;
        this.worldOf(b, x, y, z, p);
        const cx = Math.floor(p.x), cz = Math.floor(p.z);
        let cy = Math.floor(p.y);
        let tries = 0;
        while (cy < SY && w.solid(cx, cy, cz) && tries++ < 3) cy++;
        if (cx < 0 || cz < 0 || cx >= SX || cz >= SZ || cy < 0 || cy >= SY || w.solid(cx, cy, cz)) {
          this.debris.spawn(p.x, p.y, p.z, 0, 1, 0, m, b.tint[li], .9, 0, b.ox + x, b.oy + y, b.oz + z);
          continue;
        }
        w.place(cx, cy, cz, m, true, b.tint[li]);
        rec.push(cx + DZ * cz + DY * cy, li);
      }
    }
    if (!b.keep && rec.length) {
      const n = rec.length >> 1, cells = new Int32Array(n), lis = new Int32Array(n);
      for (let k = 0; k < n; k++) { cells[k] = rec[k * 2]; lis[k] = rec[k * 2 + 1]; }
      this.baked.push({ cells, li: lis, mat, tint: b.tint, nx, ny, nz, ox: b.ox, oy: b.oy, oz: b.oz, com: b.com, count: b.count, pos: pose, quat: poseQ, r: b.radius });
      if (this.baked.length > BAKED_MAX) this.baked.shift();
    }
    this.remove(b);
  }

  /** Rebobinar: malha de um pedaço que já tinha assentado, na pose em que parou (escondida: quem pediu mostra
   *  quando ele levantar voo). done tira da cena. */
  ghost(e: Baked) {
    const { nx, ny, nz, mat, tint } = e;
    const P = [nx + 2, ny + 2, nz + 2];
    const pm = new Uint8Array(P[0] * P[1] * P[2]), pt = new Uint8Array(pm.length);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const li = x + nx * (z + nz * y), pi = (x + 1) + P[0] * ((z + 1) + P[2] * (y + 1));
      pm[pi] = mat[li]; pt[pi] = tint[li];
    }
    meshPadded(pm, pt, P[0], P[1], P[2], e.ox, e.oy, e.oz, this.buf, this.bufG);
    const group = new THREE.Group();
    const geo = this.buf.toGeometry(), geoG = this.bufG.toGeometry();
    if (geo) {
      const mesh = new THREE.Mesh(geo, this.matOpaque);
      mesh.position.copy(e.com).negate(); mesh.castShadow = true; mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (geoG) {
      const glass = new THREE.Mesh(geoG, this.matGlass);
      glass.position.copy(e.com).negate(); glass.renderOrder = 2;
      group.add(glass);
    }
    group.position.copy(e.pos); group.quaternion.copy(e.quat);
    group.visible = false;
    this.scene.add(group);
    return { obj: group, done: () => { this.scene.remove(group); geo?.dispose(); geoG?.dispose(); } };
  }

  private remove(b: Body) {
    this.scene.remove(b.group);
    b.mesh?.geometry.dispose();
    b.glass?.geometry.dispose();
  }

  /** Buraco negro: puxa os corpos soltos girando; os que chegam no meio encolhem e somem. Devolve quantos voxels sumiram. */
  pull(x: number, y: number, z: number, r: number, power: number, dt: number, eatR: number) {
    let eaten = 0;
    for (let k = 0; k < this.list.length; k++) {
      const b = this.list[k];
      _v.set(x - b.pos.x, y - b.pos.y, z - b.pos.z);
      const d = _v.length();
      if (d > r + b.radius) continue;
      const shrink = Math.max(0, Math.min(1, (d - eatR) / (eatR * 2.5 + b.radius * 0.5)));
      if (shrink <= 0.02) { eaten += b.count; this.remove(b); this.list.splice(k, 1); k--; continue; }
      b.group.scale.setScalar(0.12 + 0.88 * shrink);
      b.mode = 0;
      const near = 1 - Math.min(1, d / r);
      const f = power * (0.3 + 0.7 * near) / Math.sqrt(Math.max(1, b.count / 120));
      _v.divideScalar(Math.max(0.5, d));
      b.vel.x += (_v.x * f - _v.z * f * 0.7) * dt;
      b.vel.y += (_v.y * f + GRAVITY * 0.9 * near) * dt;
      b.vel.z += (_v.z * f + _v.x * f * 0.7) * dt;
      b.vel.multiplyScalar(Math.max(0, 1 - dt * 1.2));
      b.ang.x += (Math.random() - .5) * f * 0.03 * dt; b.ang.y += f * 0.02 * dt; b.ang.z += (Math.random() - .5) * f * 0.03 * dt;
      b.age = Math.min(b.age, 20);
    }
    return eaten;
  }

  /** Vento/água: pedaço leve vai junto com o fluxo (e rodando); pedaço grande quase não sai do lugar. */
  /** Terremoto: pedaços parados no chão levam trancos (k(x, z) = quanto treme ali, 0..1). */
  jolt(k: (x: number, z: number) => number, dt: number) {
    for (const b of this.list) {
      const I = k(b.pos.x, b.pos.z);
      if (I < 0.1 || Math.random() > dt * (1 + 5 * I)) continue;
      const f = (0.6 + Math.random() * 1.6) * I / Math.sqrt(Math.max(1, b.count / 150));
      b.mode = 0;
      b.vel.x += (Math.random() - .5) * f * 2.5; b.vel.z += (Math.random() - .5) * f * 2.5; b.vel.y += f * 2.2;
      b.ang.x += (Math.random() - .5) * f * 0.4; b.ang.z += (Math.random() - .5) * f * 0.4;
    }
  }

  flow(f: Flow, dt: number) {
    for (const b of this.list) {
      const rate = f(b.pos.x, b.pos.y, b.pos.z, _v);
      if (rate <= 0) continue;
      const k = rate / Math.sqrt(Math.max(1, b.count / 80));
      const a = 1 - Math.exp(-k * dt);
      if (a < 0.002) continue;
      b.mode = 0;
      b.vel.x += (_v.x - b.vel.x) * a; b.vel.y += (_v.y - b.vel.y) * a; b.vel.z += (_v.z - b.vel.z) * a;
      const spin = Math.min(4, k * 0.5) * dt;
      b.ang.x += (Math.random() - .5) * spin * 2; b.ang.y += spin; b.ang.z += (Math.random() - .5) * spin * 2;
      b.age = Math.min(b.age, 18);
    }
  }

  blast(x: number, y: number, z: number, r: number, p: number) {
    this.blasts.push({ x, y, z, r, p, t: this.time });
    for (const b of this.list) {
      _v.copy(b.pos).sub(_v2.set(x, y, z));
      const d = _v.length();
      if (d > r * 2.6) continue;
      const f = p * (1 - d / (r * 2.6)) / Math.sqrt(Math.max(1, b.count / 150));
      b.mode = 0;
      b.vel.addScaledVector(_v.normalize(), f).y += f * 0.3;
      b.ang.x += (Math.random() - .5) * f * 0.1; b.ang.z += (Math.random() - .5) * f * 0.1;
    }
  }

  clear() {
    for (const b of this.list) this.remove(b);
    this.list.length = 0;
    this.baked.length = 0;
  }

  /** Rebobinar: tira da física os corpos que `pick` escolher, sem pôr de volta no mundo. Eles continuam na cena;
   *  quem pediu faz voltar para casa (ou sumir) e chama done. pts: amostra da casca no mundo (de onde saem os
   *  farelos); home: de onde o corpo saiu (casco de barco não tem casa no mapa). */
  detach(pick: (p: THREE.Vector3, r: number) => boolean): Detached[] {
    const out: Detached[] = [];
    for (let k = 0; k < this.list.length; k++) {
      const b = this.list[k];
      if (!pick(b.pos, b.radius)) continue;
      this.list.splice(k, 1); k--;
      const s = b.surf, n = s.length / 3, step = Math.max(1, Math.ceil(n / 240));
      const pts = new Float32Array(Math.ceil(n / step) * 3);
      let j = 0;
      for (let q = 0; q < n; q += step) {
        _v.set(s[q * 3], s[q * 3 + 1], s[q * 3 + 2]).applyQuaternion(b.quat).add(b.pos);
        pts[j++] = _v.x; pts[j++] = _v.y; pts[j++] = _v.z;
      }
      let home: HomeInfo | undefined;
      if (!b.keep) {
        const cells = new Int32Array(b.count), mats = new Uint8Array(b.count);
        let c = 0;
        for (let y = 0; y < b.ny; y++) for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
          const m = b.mat[x + b.nx * (z + b.nz * y)];
          if (!m) continue;
          const wx = b.ox + x, wy = b.oy + y, wz = b.oz + z;
          if (wx < 0 || wy < 0 || wz < 0 || wx >= SX || wy >= SY || wz >= SZ || c >= cells.length) continue;
          cells[c] = wx + DZ * wz + DY * wy; mats[c] = m; c++;
        }
        home = { p: new THREE.Vector3(b.ox, b.oy, b.oz).add(b.com), q: new THREE.Quaternion(), lc: new THREE.Vector3(), cells: cells.subarray(0, c), mats: mats.subarray(0, c) };
      }
      out.push({ obj: b.group, c: b.pos.clone(), count: b.count, pts: pts.subarray(0, j), done: () => this.remove(b), home });
    }
    return out;
  }
}

void SZ; void DZ; void SY;
