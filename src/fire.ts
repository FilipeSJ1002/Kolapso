import * as THREE from 'three';
import { SX, SY, SZ, N, DY, DZ } from './config';
import { M } from './materials';
import type { World } from './world';
import { steadyLight } from './render';

/** Quanto cada material pega fogo (chance relativa) e quanto tempo queima (s). */
export const FLAM = new Float32Array(256);
const BURN = new Float32Array(256);
function fl(keys: string[], f: number, t: number) { for (const k of keys) { FLAM[M[k]] = f; BURN[M[k]] = t; } }
fl(['LEAF_A', 'LEAF_B', 'LEAF_AUTUMN', 'LEAF_PINK', 'LEAF_PINE'], 0.55, 1.4);
fl(['FLOWER_R', 'FLOWER_Y', 'FLOWER_W', 'FLOWER_B', 'TUFT'], 0.5, 0.7);
fl(['HAY'], 0.9, 2.6);
fl(['LOG', 'BIRCH'], 0.16, 7);
fl(['REDWOOD'], 0.12, 9);
fl(['FERN'], 0.5, 0.8);
fl(['MUSHROOM', 'STEM'], 0.06, 2);
fl(['PLANK'], 0.3, 4.5);
fl(['WOOD_DARK'], 0.24, 5.5);
fl(['TOY_A', 'TOY_B', 'TOY_C', 'TOY_D', 'TOY_E', 'TOY_F'], 0.14, 5);
fl(['PUMPKIN'], 0.07, 4);
fl(['APPLE'], 0.3, 1.5);
fl(['RUBBER'], 0.08, 6);
fl(['CRATE'], 0.22, 5);

const MAX = 6000;
const NB = [1, -1, DZ, -DZ, DY, -DY];

/**
 * Fogo em autômato celular: só queima o que encosta no ar, espalha mais para cima,
 * água apaga, e o que queima até o fim some (e o que estava apoiado cai).
 */
export class Fire {
  on = new Uint8Array(N);
  list = new Int32Array(MAX); age = new Float32Array(MAX); n = 0;
  acc = 0;
  burnt = 0;           // voxels consumidos (para estatística)
  light: THREE.PointLight;
  cx = 0; cy = 0; cz = 0;
  onSteam: ((x: number, y: number, z: number) => void) | null = null;
  onBurnOut: ((x: number, y: number, z: number, m: number) => void) | null = null;

  constructor(public world: World, scene: THREE.Scene) {
    this.light = steadyLight(new THREE.PointLight(0xff8a3a, 0, 90, 1.5));
    this.light.castShadow = false;
    scene.add(this.light);
  }

  private airAround(i: number) {
    const mat = this.world.mat;
    const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
    return (x + 1 < SX && mat[i + 1] === 0) || (x > 0 && mat[i - 1] === 0) || (z + 1 < SZ && mat[i + DZ] === 0) ||
      (z > 0 && mat[i - DZ] === 0) || y + 1 >= SY || mat[i + DY] === 0 || (y > 0 && mat[i - DY] === 0);
  }

  /** Põe fogo num voxel (se ele queima e encosta no ar). */
  ignite(x: number, y: number, z: number): boolean {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return false;
    const i = x + DZ * z + DY * y;
    if (this.on[i] || this.n >= MAX) return false;
    if (FLAM[this.world.mat[i]] <= 0 || !this.airAround(i)) return false;
    this.on[i] = 1;
    this.list[this.n] = i; this.age[this.n] = 0; this.n++;
    return true;
  }

  /** Acende tudo que queima numa esfera (ferramenta, explosões). Devolve quantos pegaram. */
  igniteSphere(cx: number, cy: number, cz: number, r: number, chance = 1, maxN = 400) {
    let c = 0;
    const r2 = r * r;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let z = Math.floor(cz - r); z <= cz + r; z++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const dx = x + .5 - cx, dy = y + .5 - cy, dz = z + .5 - cz;
      if (dx * dx + dy * dy + dz * dz > r2 || Math.random() > chance) continue;
      if (this.ignite(x, y, z) && ++c >= maxN) return c;
    }
    return c;
  }

  /** Apaga numa esfera; devolve quantos apagou. */
  douse(cx: number, cy: number, cz: number, r: number) {
    let c = 0;
    const r2 = r * r;
    for (let k = 0; k < this.n; k++) {
      const i = this.list[k];
      const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      const dx = x + .5 - cx, dy = y + .5 - cy, dz = z + .5 - cz;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      this.age[k] = -1; // marcado para apagar no próximo passo
      c++;
    }
    return c;
  }

  update(dt: number) {
    this.acc += dt;
    const TICK = 1 / 12;
    if (this.acc < TICK) return;
    this.acc = Math.min(this.acc - TICK, TICK);
    const w = this.world, mat = w.mat, on = this.on;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    const n0 = this.n;
    // incêndio enorme espalha mais devagar (não engole a ilha inteira de uma vez)
    const damp = Math.min(1, 1200 / Math.max(1, n0));
    for (let k = 0; k < this.n; k++) {
      const i = this.list[k];
      const m = mat[i];
      const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      let out = this.age[k] < 0 || FLAM[m] <= 0;
      // água em volta apaga
      if (!out) for (let d = 0; d < 6; d++) {
        const j = i + NB[d];
        if (j >= 0 && j < N && mat[j] === M.WATER) { out = true; this.onSteam?.(x + .5, y + .5, z + .5); break; }
      }
      if (out) {
        on[i] = 0;
        this.n--; this.list[k] = this.list[this.n]; this.age[k] = this.age[this.n]; k--;
        continue;
      }
      const a = (this.age[k] += TICK);
      const bt = BURN[m] * (0.75 + ((i * 2654435761) >>> 0) / 4294967296 * 0.5);
      // escurece enquanto queima (dois estágios para não refazer a malha toda hora)
      // (com incêndio grande, só o estágio final: menos malhas refeitas por segundo)
      const t0 = w.tint[i];
      if (a > bt * 0.15 && t0 < 150 && this.n < 900) w.setTint(x, y, z, 150);
      else if (a > bt * 0.6 && t0 < 205) w.setTint(x, y, z, 205);
      // espalha: para cima é mais fácil
      if (k < n0) {
        for (let d = 0; d < 6; d++) {
          const j = i + NB[d];
          if (j < 0 || j >= N || on[j]) continue;
          const f = FLAM[mat[j]];
          if (f <= 0) continue;
          const bias = d === 4 ? 2.2 : d === 5 ? 0.45 : 1;
          if (Math.random() < f * bias * 0.55 * damp) {
            const jy = (j / DY) | 0, jx = j % SX, jz = ((j / SX) | 0) % SZ;
            if (Math.abs(jx - x) > 1 || Math.abs(jz - z) > 1) continue; // não atravessa a borda do mundo
            this.ignite(jx, jy, jz);
          }
        }
        // faíscas pulam um pouquinho mais longe (copas vizinhas)
        if (Math.random() < 0.04 * damp && FLAM[m] > 0.3) {
          const jx = x + ((Math.random() * 5) | 0) - 2, jy = y + 1 + ((Math.random() * 3) | 0), jz = z + ((Math.random() * 5) | 0) - 2;
          this.ignite(jx, jy, jz);
        }
      }
      if (a >= bt) {
        on[i] = 0;
        this.n--; this.list[k] = this.list[this.n]; this.age[k] = this.age[this.n]; k--;
        this.burnt++;
        this.onBurnOut?.(x, y, z, m);
        w.set(x, y, z, 0);
        continue;
      }
      if (cnt < 400 || Math.random() < 0.1) { sx += x; sy += y; sz += z; cnt++; }
    }
    if (cnt) { this.cx = sx / cnt + .5; this.cy = sy / cnt + 1.5; this.cz = sz / cnt + .5; }
  }

  /** Luz do fogo tremendo no meio das chamas. */
  updateLight(t: number) {
    const L = this.light;
    if (!this.n) { L.intensity = 0; return; }
    L.position.set(this.cx, this.cy + 2, this.cz);
    const base = Math.min(900, 80 + Math.sqrt(this.n) * 36);
    L.intensity = base * (0.8 + 0.2 * Math.sin(t * 23) * Math.sin(t * 7.3) + Math.random() * 0.12);
    L.distance = Math.min(160, 50 + Math.sqrt(this.n) * 4);
  }

  /** Sorteia um voxel em chamas (para partículas). */
  sample(out: number[]) {
    if (!this.n) return false;
    const i = this.list[(Math.random() * this.n) | 0];
    out[0] = i % SX; out[1] = (i / DY) | 0; out[2] = ((i / SX) | 0) % SZ;
    return true;
  }

  clear() {
    for (let k = 0; k < this.n; k++) this.on[this.list[k]] = 0;
    this.n = 0;
    this.light.intensity = 0;
  }
}
