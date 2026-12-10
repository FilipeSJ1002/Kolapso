import * as THREE from 'three';
import { liteK } from './perf';
import { GRAVITY, MAX_DEBRIS, SX, SY, SZ, DY, DZ } from './config';
import { KEEP, LEAFY, SOUND, SOLID, voxelColorLinear, M, S_WATER } from './materials';
import { WATER_SPREAD } from './water';
import type { World } from './world';
import type { Flow } from './nature';

const _fv = new THREE.Vector3();

export const P_NOSETTLE = 1;  // some depois de assentar (pá, vidro)
export const P_KEEP = 2;      // sempre vira voxel de novo (areia caindo)
export const P_GROUNDED = 4;
export const P_WET = 8;        // já está dentro d'água
export const P_BLOOD = 16;     // gota de sangue: mancha o que tocar e some

/** Cacos: cubinhos instanciados com física simples contra a grade de voxels. */
export class Debris {
  n = 0;
  px = new Float32Array(MAX_DEBRIS); py = new Float32Array(MAX_DEBRIS); pz = new Float32Array(MAX_DEBRIS);
  vx = new Float32Array(MAX_DEBRIS); vy = new Float32Array(MAX_DEBRIS); vz = new Float32Array(MAX_DEBRIS);
  ax = new Float32Array(MAX_DEBRIS); ay = new Float32Array(MAX_DEBRIS); az = new Float32Array(MAX_DEBRIS);
  ang = new Float32Array(MAX_DEBRIS); spin = new Float32Array(MAX_DEBRIS);
  size = new Float32Array(MAX_DEBRIS); life = new Float32Array(MAX_DEBRIS); maxLife = new Float32Array(MAX_DEBRIS);
  rest = new Float32Array(MAX_DEBRIS);
  mat = new Uint8Array(MAX_DEBRIS); tint = new Uint8Array(MAX_DEBRIS); fl = new Uint8Array(MAX_DEBRIS);
  col: Float32Array;
  mesh: THREE.InstancedMesh;
  landed = new Float32Array(8); // pancadas por classe de som neste frame
  splashes: number[] = [];       // x,y,z,força de cacos que caíram na água
  settledThisFrame = 0;
  /** Gota de sangue encostou num voxel sólido. */
  onStain: ((x: number, y: number, z: number, amt: number) => void) | null = null;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_DEBRIS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.col = new Float32Array(MAX_DEBRIS * 3);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(this.col, 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  get free() { return Math.max(0, ((MAX_DEBRIS * liteK()) | 0) - this.n); }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, m: number, tint: number, size: number, flags = 0, cx = x, cy = y, cz = z): boolean {
    if (this.n >= MAX_DEBRIS * liteK()) return false;
    const i = this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    let a = Math.random() - .5, b = Math.random() - .5, c = Math.random() - .5;
    const l = Math.hypot(a, b, c) || 1;
    this.ax[i] = a / l; this.ay[i] = b / l; this.az[i] = c / l;
    this.ang[i] = Math.random() * 6.28;
    this.spin[i] = (flags & P_KEEP) ? 0 : (Math.random() * 2 - 1) * 14;
    this.size[i] = size;
    this.life[i] = 0;
    this.maxLife[i] = (flags & P_NOSETTLE ? 2.5 : 9) + Math.random() * 3;
    this.rest[i] = 0;
    this.mat[i] = m; this.tint[i] = tint; this.fl[i] = flags;
    voxelColorLinear(m, Math.floor(cx), Math.floor(cy), Math.floor(cz), tint, this.col, i * 3);
    return true;
  }

  /** Caco com cor própria (linear 0..1): sangue, carne, osso, cápsulas. */
  spawnRGB(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, g: number, b: number, size: number, flags = 0, m = M.BLOOD): boolean {
    if (!this.spawn(x, y, z, vx, vy, vz, m, 0, size, flags)) return false;
    const o = (this.n - 1) * 3;
    this.col[o] = r; this.col[o + 1] = g; this.col[o + 2] = b;
    if (flags & P_BLOOD) this.maxLife[this.n - 1] = 3;
    return true;
  }

  kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.pz[i] = this.pz[j];
    this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j]; this.vz[i] = this.vz[j];
    this.ax[i] = this.ax[j]; this.ay[i] = this.ay[j]; this.az[i] = this.az[j];
    this.ang[i] = this.ang[j]; this.spin[i] = this.spin[j]; this.size[i] = this.size[j];
    this.life[i] = this.life[j]; this.maxLife[i] = this.maxLife[j]; this.rest[i] = this.rest[j];
    this.mat[i] = this.mat[j]; this.tint[i] = this.tint[j]; this.fl[i] = this.fl[j];
    this.col[i * 3] = this.col[j * 3]; this.col[i * 3 + 1] = this.col[j * 3 + 1]; this.col[i * 3 + 2] = this.col[j * 3 + 2];
  }

  impulse(cx: number, cy: number, cz: number, r: number, power: number) {
    const r2 = r * r;
    for (let i = 0; i < this.n; i++) {
      const dx = this.px[i] - cx, dy = this.py[i] - cy, dz = this.pz[i] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2) + 0.01, f = power * (1 - d / r) / d;
      this.vx[i] += dx * f; this.vy[i] += dy * f + power * 0.15 * (1 - d / r); this.vz[i] += dz * f;
      this.rest[i] = 0;
    }
  }

  /** Buraco negro: puxa os cacos girando em volta do eixo (ax, ay, az); quem chega no meio some. Devolve quantos sumiram. */
  attract(cx: number, cy: number, cz: number, r: number, power: number, dt: number, eatR: number, ax = 0, ay = 1, az = 0): number {
    const r2 = r * r;
    let eaten = 0;
    const damp = Math.max(0, 1 - dt * 1.6);
    for (let i = 0; i < this.n; i++) {
      const dx = cx - this.px[i], dy = cy - this.py[i], dz = cz - this.pz[i];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2) + 1e-4;
      if (d < eatR) { this.kill(i); i--; eaten++; continue; }
      const ux = dx / d, uy = dy / d, uz = dz / d;
      const f = power * (0.25 + 0.75 * (1 - d / r)) * Math.min(3, 6 / (d + 1));
      // giro: perpendicular ao eixo e à direção do centro
      let tx = ay * uz - az * uy, ty = az * ux - ax * uz, tz = ax * uy - ay * ux;
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const sw = f * 0.9;
      this.vx[i] = (this.vx[i] + (ux * f + tx * sw) * dt) * damp;
      this.vy[i] = (this.vy[i] + (uy * f + ty * sw + GRAVITY * 0.92) * dt) * damp;
      this.vz[i] = (this.vz[i] + (uz * f + tz * sw) * dt) * damp;
      this.rest[i] = 0;
      if (d < eatR * 3) this.size[i] *= Math.max(0, 1 - dt * 2.5); // espaguetifica
      this.maxLife[i] = Math.max(this.maxLife[i], this.life[i] + 1.5); // não some sozinho no meio do redemoinho
    }
    return eaten;
  }

  /** Terremoto: cacos no chão pulam (k(x, z) = quanto treme ali, 0..1). */
  jolt(k: (x: number, z: number) => number, dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (!(this.fl[i] & P_GROUNDED)) continue;
      const I = k(this.px[i], this.pz[i]);
      if (I < 0.15 || Math.random() > dt * 7 * I) continue;
      this.vy[i] += 1.5 + Math.random() * 3.5 * I;
      this.vx[i] += (Math.random() - .5) * 2.5 * I; this.vz[i] += (Math.random() - .5) * 2.5 * I;
      this.rest[i] = 0;
    }
  }

  /** Vento/água (tornado, tsunami): a velocidade de cada caco no alcance vai indo para a do fluxo. */
  flow(f: Flow, dt: number) {
    const v = _fv;
    for (let i = 0; i < this.n; i++) {
      const rate = f(this.px[i], this.py[i], this.pz[i], v);
      if (rate <= 0) continue;
      const m = this.mat[i];
      // folha e caco pequeno vão com o vento; pedaço grande resiste mais
      const a = 1 - Math.exp(-rate * dt * (LEAFY[m] ? 1.5 : 1) / Math.max(0.55, this.size[i]));
      this.vx[i] += (v.x - this.vx[i]) * a; this.vy[i] += (v.y - this.vy[i]) * a; this.vz[i] += (v.z - this.vz[i]) * a;
      this.rest[i] = 0;
      if (Math.abs(this.spin[i]) < 9 && !(this.fl[i] & P_KEEP)) this.spin[i] = (Math.random() < 0.5 ? -1 : 1) * (9 + Math.random() * 8);
      this.maxLife[i] = Math.max(this.maxLife[i], this.life[i] + 2); // não some no meio do redemoinho
    }
  }

  update(dt: number, world: World): boolean {
    this.landed.fill(0);
    this.settledThisFrame = 0;
    if (this.n === 0) { this.mesh.count = 0; return false; }
    const mat = world.mat;
    const solid = (x: number, y: number, z: number) => {
      if (y < 0) return x >= 0 && z >= 0 && x < SX && z < SZ;
      if (x < 0 || z < 0 || x >= SX || z >= SZ || y >= SY) return false;
      return SOLID[mat[x + DZ * z + DY * y]] === 1;
    };
    const W = M.WATER;
    const inWater = (x: number, y: number, z: number) =>
      x >= 0 && z >= 0 && x < SX && z < SZ && y >= 0 && y < SY && mat[x + DZ * z + DY * y] === W;
    this.splashes.length = 0;
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      let x = this.px[i], y = this.py[i], z = this.pz[i];
      let vx = this.vx[i], vy = this.vy[i], vz = this.vz[i];
      const m = this.mat[i];
      const leafy = LEAFY[m];
      const h = this.size[i] * 0.5;
      // dentro d'água: freia e afunda devagar; gotinhas voltam a ser água
      const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
      if (inWater(fx, fy, fz)) {
        if (m === W) {
          // junta com a água: sobe até a superfície da coluna
          let yy = fy;
          while (yy < SY - 1 && inWater(fx, yy, fz)) yy++;
          if (yy > world.seaLevel + 1 && !solid(fx, yy, fz) && mat[fx + DZ * fz + DY * yy] === 0) world.set(fx, yy, fz, W, false, WATER_SPREAD);
          this.kill(i); i--; continue;
        }
        if (!(this.fl[i] & P_WET)) {
          this.fl[i] |= P_WET;
          if (vy < -6 && this.splashes.length < 60) { this.splashes.push(x, fy + 1, z, -vy); this.landed[S_WATER] += Math.min(1, -vy / 40); }
        }
        const k = Math.max(0, 1 - 5 * dt);
        vx *= k; vz *= k; vy = vy * k - GRAVITY * 0.12 * dt;
        this.spin[i] *= k;
      } else this.fl[i] &= ~P_WET;
      if (this.fl[i] & P_WET) {
        // já tratado acima
      } else if (leafy) {
        vy -= GRAVITY * 0.28 * dt;
        const k = Math.max(0, 1 - 2.6 * dt);
        vx *= k; vy *= k; vz *= k;
        vx += Math.sin(this.life[i] * 3 + i) * 6 * dt;
        vz += Math.cos(this.life[i] * 2.3 + i * 1.7) * 6 * dt;
      } else {
        vy -= GRAVITY * dt;
        const k = 1 - 0.12 * dt;
        vx *= k; vy *= k; vz *= k;
      }
      const sp = Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
      const steps = Math.min(4, Math.max(1, Math.ceil(sp * dt / 0.45)));
      const sdt = dt / steps;
      let grounded = false;
      const blood = this.fl[i] & P_BLOOD;
      let bx = -1, by = 0, bz = 0;
      for (let s = 0; s < steps; s++) {
        // X
        let nx = x + vx * sdt;
        if (solid(Math.floor(nx + (vx > 0 ? h : -h)), Math.floor(y), Math.floor(z))) { if (blood) { bx = Math.floor(nx + (vx > 0 ? h : -h)); by = Math.floor(y); bz = Math.floor(z); break; } vx = -vx * 0.25; nx = x; }
        x = nx;
        // Z
        let nz = z + vz * sdt;
        if (solid(Math.floor(x), Math.floor(y), Math.floor(nz + (vz > 0 ? h : -h)))) { if (blood) { bx = Math.floor(x); by = Math.floor(y); bz = Math.floor(nz + (vz > 0 ? h : -h)); break; } vz = -vz * 0.25; nz = z; }
        z = nz;
        // Y
        let ny = y + vy * sdt;
        if (vy < 0) {
          const fy = Math.floor(ny - h);
          if (blood && solid(Math.floor(x), fy, Math.floor(z))) { bx = Math.floor(x); by = fy; bz = Math.floor(z); break; }
          if (solid(Math.floor(x), fy, Math.floor(z))) {
            const impact = -vy;
            if (impact > 5 && !(this.fl[i] & P_GROUNDED)) this.landed[SOUND[m]] += Math.min(1, impact / 30);
            ny = fy + 1 + h;
            vy = impact > 4 ? impact * (0.18 + Math.random() * 0.14) : 0;
            vx *= 0.62; vz *= 0.62;
            this.spin[i] *= 0.6;
            grounded = true;
          }
        } else if (solid(Math.floor(x), Math.floor(ny + h), Math.floor(z))) { vy = 0; ny = y; }
        y = ny;
      }
      if (bx >= 0) {
        // gota bateu: mancha o voxel (e um vizinho, às vezes) e some
        this.onStain?.(bx, by, bz, 70 + this.size[i] * 260);
        this.kill(i); i--; continue;
      }
      if (grounded) this.fl[i] |= P_GROUNDED; else this.fl[i] &= ~P_GROUNDED;
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
      this.ang[i] += this.spin[i] * dt;

      // assentar
      if (grounded && vx * vx + vy * vy + vz * vz < 1.4) this.rest[i] += dt; else this.rest[i] = 0;
      let dead = false;
      if (this.rest[i] > 0.18) {
        const f = this.fl[i];
        if (!(f & P_NOSETTLE)) {
          const keep = (f & P_KEEP) ? 1 : KEEP[m];
          if (Math.random() < keep) {
            const cx = Math.floor(x), cz = Math.floor(z);
            let cy = Math.floor(y);
            while (cy < SY && solid(cx, cy, cz)) cy++;
            if (cx >= 0 && cz >= 0 && cx < SX && cz < SZ && cy < SY) {
              if (m === W) world.set(cx, cy, cz, W, false, WATER_SPREAD);
              else world.place(cx, cy, cz, m, m !== M.SAND && m !== M.GRAVEL, this.tint[i]);
              this.settledThisFrame++;
            }
          }
        }
        dead = true;
      }
      if (y < -80 || this.life[i] > this.maxLife[i]) dead = true;
      if (dead) { this.kill(i); i--; }
    }
    this.writeInstances();
    return true;
  }

  writeInstances() {
    const te = this.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const half = this.ang[i] * 0.5, s = Math.sin(half);
      const qx = this.ax[i] * s, qy = this.ay[i] * s, qz = this.az[i] * s, qw = Math.cos(half);
      const lifeLeft = this.maxLife[i] - this.life[i];
      const sc = this.size[i] * (lifeLeft < 0.6 ? Math.max(0, lifeLeft / 0.6) : 1);
      const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
      const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
      const wx = qw * x2, wy = qw * y2, wz = qw * z2;
      const o = i * 16;
      te[o] = (1 - (yy + zz)) * sc; te[o + 1] = (xy + wz) * sc; te[o + 2] = (xz - wy) * sc; te[o + 3] = 0;
      te[o + 4] = (xy - wz) * sc; te[o + 5] = (1 - (xx + zz)) * sc; te[o + 6] = (yz + wx) * sc; te[o + 7] = 0;
      te[o + 8] = (xz + wy) * sc; te[o + 9] = (yz - wx) * sc; te[o + 10] = (1 - (xx + yy)) * sc; te[o + 11] = 0;
      te[o + 12] = this.px[i]; te[o + 13] = this.py[i]; te[o + 14] = this.pz[i]; te[o + 15] = 1;
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.n * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    const ic = this.mesh.instanceColor!;
    ic.clearUpdateRanges();
    ic.addUpdateRange(0, this.n * 3);
    ic.needsUpdate = true;
  }

  clear() { this.n = 0; this.mesh.count = 0; }
}
