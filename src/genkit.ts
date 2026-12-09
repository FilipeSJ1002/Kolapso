// Caixa de ferramentas dos geradores de mapa novos (floresta, cidade, ponte, pista, gigante):
// escrever voxels com grupo, terreno em camadas, árvores, pedras, postes de luz.
import { SX, SY, SZ, DY, DZ } from './config';
import { M } from './materials';
import { noise2, noise3, rng } from './noise';
import { GRP_SHIFT, type World } from './world';
import { WATER_SPREAD } from './water';
import type { GenResult, CritterArea } from './gen';

export type V3 = [number, number, number];
export type MatFn = number | ((x: number, y: number, z: number) => number);

export const sstep = (a: number, b: number, t: number) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };

export class Kit {
  R: () => number;
  /** altura do chão (topo sólido) por coluna */
  H = new Int16Array(SX * SZ);
  grp = 0;
  private grpN = 0;
  /** grupos comuns vão de 1 até aqui (a cidade reserva os de cima para os prédios que o vigia acompanha) */
  grpLimit = 62;
  lamps: V3[] = [];
  fires: V3[] = [];
  critters: CritterArea[] = [];
  mat: Uint8Array;
  flags: Uint8Array;

  constructor(public w: World, public seed: number) {
    this.R = rng(seed);
    this.mat = w.mat;
    this.flags = w.flags;
  }

  /** cada objeto ganha um grupo: objetos diferentes não se seguram entre si */
  newGrp() { this.grp = (this.grpN++ % this.grpLimit) + 1; }
  /** grupo "solto" de plantinhas (não segura nada) */
  looseGrp() { this.grp = 63; }

  set(x: number, y: number, z: number, m: number) {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    this.mat[i] = m;
    this.flags[i] = m ? this.grp << GRP_SHIFT : 0;
  }
  water(x: number, y: number, z: number) {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    this.mat[i] = M.WATER; this.flags[i] = 0; this.w.tint[i] = WATER_SPREAD;
  }
  get(x: number, y: number, z: number) {
    return x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ ? 0 : this.mat[x + DZ * z + DY * y];
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: MatFn) {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++)
      this.set(x, y, z, typeof m === 'number' ? m : m(x, y, z));
  }
  h(x: number, z: number) { return this.H[Math.max(0, Math.min(SX - 1, x)) + SX * Math.max(0, Math.min(SZ - 1, z))]; }
  /** folhas e galhos não encostam no chão (senão a árvore cortada fica presa) */
  nearGround(x: number, y: number, z: number) {
    const h = (a: number, b: number) => this.h(a, b);
    return y <= Math.max(h(x, z), h(x + 1, z), h(x - 1, z), h(x, z + 1), h(x, z - 1)) + 2;
  }
  hash(x: number, z: number, s = 0) {
    let q = Math.imul(x + s * 131, 374761393) ^ Math.imul(z - s * 71, 668265263);
    q = Math.imul(q ^ (q >>> 13), 1274126177);
    return ((q ^ (q >>> 16)) >>> 0) / 4294967296;
  }

  /** Enche o terreno a partir de H, coluna por coluna; `layer` decide o material por profundidade. */
  fillTerrain(layer: (x: number, y: number, z: number, d: number) => number) {
    this.grp = 0;
    for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
      const top = this.H[x + SX * z];
      for (let y = 0; y <= top; y++) this.set(x, y, z, y <= 2 ? M.BEDROCK : layer(x, y, z, top - y));
    }
  }

  // ---------- árvores ----------
  oak(x: number, z: number, leafA: number, leafB: number, scale = 1, fruit = 0, trunk = M.LOG) {
    this.newGrp();
    const R = this.R, gy = this.h(x, z) + 1;
    const th = Math.round((14 + R() * 6) * scale);
    for (let y = gy; y < gy + th; y++) {
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) this.set(x + dx, y, z + dz, trunk);
      if (y < gy + 3) for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (y < gy + 2 - (Math.abs(dx) + Math.abs(dz) > 2 ? 1 : 0)) this.set(x + dx, y, z + dz, trunk);
    }
    const blobs: number[][] = [[x, gy + th + 2, z, 8.5 * scale]];
    for (let b = 0; b < 3; b++) {
      const a = R() * 6.28, dist = (5 + R() * 4) * scale;
      const bx = x + Math.cos(a) * dist, bz = z + Math.sin(a) * dist, by = gy + th - 2 + R() * 5;
      blobs.push([bx, by, bz, (5.5 + R() * 2.5) * scale]);
      const n = Math.ceil(dist);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const px = Math.round(x + (bx - x) * t), py = Math.round(gy + th - 4 + (by - gy - th + 4) * t), pz = Math.round(z + (bz - z) * t);
        if (!this.nearGround(px, py, pz)) this.set(px, py, pz, trunk);
      }
    }
    this.canopy(blobs, leafA, leafB, fruit);
  }

  private canopy(blobs: number[][], leafA: number, leafB: number, fruit = 0, squash = 1.25) {
    for (const [bx, by, bz, r] of blobs) {
      for (let y = Math.floor(by - r); y <= by + r; y++) for (let zz = Math.floor(bz - r); zz <= bz + r; zz++) for (let xx = Math.floor(bx - r); xx <= bx + r; xx++) {
        const dd = Math.hypot(xx - bx, (y - by) * squash, zz - bz) / r;
        const nn = noise3(xx * 0.3, y * 0.3, zz * 0.3, 33) * 0.45;
        if (dd + nn > 1.05 || this.nearGround(xx, y, zz)) continue;
        const cur = this.get(xx, y, zz);
        if (cur && cur !== leafA && cur !== leafB) continue;
        let m = noise3(xx * 0.15, y * 0.15, zz * 0.15, 44) > 0.5 ? leafA : leafB;
        if (fruit && dd > 0.75 && this.R() < 0.045) m = fruit;
        this.set(xx, y, zz, m);
      }
    }
  }

  pine(x: number, z: number, scale = 1) {
    this.newGrp();
    const R = this.R, gy = this.h(x, z) + 1;
    const th = Math.round((30 + R() * 10) * scale);
    for (let y = gy; y < gy + th; y++) this.box(x, y, z, x + 1, y, z + 1, M.LOG);
    let r = 9 * scale;
    for (let y = gy + 7; y < gy + th + 4; y++) {
      const tier = (y - gy - 7) % 7;
      const rr = r * (1 - tier / 9);
      for (let zz = Math.floor(z - rr); zz <= z + rr + 1; zz++) for (let xx = Math.floor(x - rr); xx <= x + rr + 1; xx++) {
        const dd = Math.hypot(xx - x - 0.5, zz - z - 0.5);
        if (dd > rr + (noise2(xx * 0.5, zz * 0.5 + y, 77) - 0.5) * 2) continue;
        if (this.get(xx, y, zz) === M.LOG || this.nearGround(xx, y, zz)) continue;
        this.set(xx, y, zz, M.LEAF_PINE);
      }
      if (tier === 6) r *= 0.8;
    }
  }

  /** Bétula: tronco fino e branco, copa alta e leve. */
  birch(x: number, z: number, scale = 1) {
    this.newGrp();
    const R = this.R, gy = this.h(x, z) + 1;
    const th = Math.round((20 + R() * 8) * scale);
    for (let y = gy; y < gy + th; y++) this.set(x, y, z, M.BIRCH);
    this.set(x + 1, gy, z, M.BIRCH); this.set(x, gy, z + 1, M.BIRCH);
    const blobs: number[][] = [];
    for (let b = 0; b < 4; b++) blobs.push([x + (R() - 0.5) * 5 * scale, gy + th - 3 - b * 3.2 * scale, z + (R() - 0.5) * 5 * scale, (4.2 - b * 0.4) * scale]);
    blobs.push([x, gy + th + 1, z, 3.6 * scale]);
    this.canopy(blobs, M.LEAF_A, M.LEAF_AUTUMN, 0, 1.1);
  }

  /** Sequoia gigante: tronco largo e avermelhado, raízes, galhos grossos e copa lá em cima. */
  giant(x: number, z: number, scale = 1) {
    this.newGrp();
    const R = this.R, gy = this.h(x, z) - 1;
    const th = Math.min(SY - 14 - gy, Math.round((62 + R() * 18) * scale));
    const r0 = 4.2 * scale;
    for (let y = gy; y < gy + th; y++) {
      const t = (y - gy) / th;
      const flare = y < gy + 6 ? (6 - (y - gy)) * 0.55 : 0; // pé alargado
      const r = r0 * (1 - t * 0.55) + flare;
      const ri = Math.ceil(r + 1);
      for (let dz = -ri; dz <= ri; dz++) for (let dx = -ri; dx <= ri; dx++) {
        const a = Math.atan2(dz, dx);
        const rr = r + Math.sin(a * 5 + y * 0.07) * 0.45 * (1 - t); // tronco canelado
        if (Math.hypot(dx, dz) <= rr) this.set(x + dx, y, z + dz, M.REDWOOD);
      }
    }
    // raízes que abraçam o chão
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * 6.283 + R() * 0.5, len = (7 + R() * 5) * scale;
      for (let i = 0; i < len; i++) {
        const px = Math.round(x + Math.cos(a) * (r0 + i)), pz = Math.round(z + Math.sin(a) * (r0 + i));
        const gyy = this.h(px, pz);
        const hh = Math.max(0, 3 - i * 0.35);
        for (let y = gyy - 1; y <= gyy + hh; y++) this.set(px, y, pz, M.REDWOOD);
      }
    }
    // galhos grossos com tufos
    const blobs: number[][] = [];
    const nb = 7 + ((R() * 4) | 0);
    for (let b = 0; b < nb; b++) {
      const by = gy + th * (0.52 + 0.42 * (b / nb)) + R() * 3;
      const a = R() * 6.283, len = (9 + R() * 9) * scale * (1 - (by - gy) / th * 0.5);
      const ex = x + Math.cos(a) * len, ez = z + Math.sin(a) * len, ey = by + len * 0.35;
      const n = Math.ceil(len * 1.2);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const px = x + (ex - x) * t, py = by + (ey - by) * t, pz = z + (ez - z) * t;
        const w = t < 0.6 ? 1 : 0;
        for (let dy = 0; dy <= w; dy++) for (let dd = 0; dd <= w; dd++) this.set(Math.round(px) + dd, Math.round(py) + dy, Math.round(pz), M.REDWOOD);
      }
      blobs.push([ex, ey + 1, ez, (5 + R() * 2.5) * scale]);
      blobs.push([(x + ex) / 2, ey - 1, (z + ez) / 2, (4 + R() * 2) * scale]);
    }
    blobs.push([x, gy + th + 2, z, 7 * scale]);
    blobs.push([x, gy + th - 6, z, 8.5 * scale]);
    this.canopy(blobs, M.LEAF_PINE, M.LEAF_B, 0, 1.5);
  }

  /** Pedra redonda (com musgo por cima, se pedir). */
  rock(x: number, z: number, r: number, moss = false) {
    this.grp = 0;
    const gy = this.h(x, z);
    for (let y = -2; y <= r; y++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, y * 1.3, dz) + (noise3((x + dx) * 0.4, y * 0.4, (z + dz) * 0.4, 55) - .5) * 2.5;
      if (d >= r) continue;
      let m = noise3((x + dx) * .3, y * .3, (z + dz) * .3, 9) > 0.55 ? M.DEEPSTONE : M.STONE;
      if (moss && y > r * 0.35 && noise3((x + dx) * .25, y * .25, (z + dz) * .25, 12) > 0.42) m = M.MOSS;
      this.set(x + dx, gy + y, z + dz, m);
    }
  }

  /** Poste com lâmpada (acende de noite). */
  lampPost(x: number, z: number, hgt = 16) {
    this.newGrp();
    const gy = this.h(x, z) + 1;
    for (let y = gy; y < gy + hgt; y++) this.set(x, y, z, M.METAL_DARK);
    this.box(x - 1, gy, z - 1, x + 1, gy, z + 1, M.METAL_DARK);
    this.box(x - 1, gy + hgt, z - 1, x + 1, gy + hgt + 2, z + 1, M.LAMP);
    this.box(x - 2, gy + hgt + 3, z - 2, x + 2, gy + hgt + 3, z + 2, M.METAL_DARK);
    this.lamps.push([x + .5, gy + hgt + 1.5, z + .5]);
  }

  /** O chão (grama) está livre num raio? */
  free(x: number, z: number, r: number, ok: (m: number) => boolean = (m) => m === M.GRASS || m === M.GRASS2) {
    for (let dz = -r; dz <= r; dz += 3) for (let dx = -r; dx <= r; dx += 3) {
      const xx = x + dx, zz = z + dz;
      if (xx < 6 || zz < 6 || xx >= SX - 6 || zz >= SZ - 6) return false;
      const t = this.h(xx, zz);
      if (this.get(xx, t + 1, zz) || this.get(xx, t + 3, zz)) return false;
      if (!ok(this.get(xx, t, zz))) return false;
    }
    return true;
  }

  /** Flores, capim e samambaias soltinhos por cima da grama. */
  plants(fern = 0) {
    this.looseGrp();
    const R = this.R;
    for (let z = 1; z < SZ - 1; z++) for (let x = 1; x < SX - 1; x++) {
      const t = this.h(x, z);
      const m = this.get(x, t, z);
      if ((m !== M.GRASS && m !== M.GRASS2 && m !== M.MOSS) || this.get(x, t + 1, z)) continue;
      const r = R();
      const fl = noise2(x * 0.06, z * 0.06, 88);
      if (r < 0.01 + (fl > 0.64 ? 0.06 : 0)) {
        this.set(x, t + 1, z, [M.FLOWER_R, M.FLOWER_Y, M.FLOWER_W, M.FLOWER_B][(noise2(x * 0.02, z * 0.02, 5) * 4) | 0]);
      } else if (r < 0.1 + fern) {
        const f = fern > 0 && R() < 0.55 ? M.FERN : M.TUFT;
        this.set(x, t + 1, z, f);
        if (R() < 0.35) this.set(x, t + 2, z, f);
      }
    }
    this.grp = 0;
  }

  result(spawn: V3, extra: Partial<GenResult> = {}): GenResult {
    this.grp = 0;
    return {
      lamps: this.lamps, spawn,
      marks: { castle: -1, dominoes: [], glass: [0, 0, 0, 0, 0, 0] },
      fires: this.fires.length ? this.fires : undefined,
      critters: this.critters.length ? this.critters : undefined,
      ...extra,
    };
  }
}
