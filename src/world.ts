import { SX, SY, SZ, N, DY, DZ, CS, CX, CY, CZ, NCHUNKS, inBounds } from './config';
import { M, KIND, K_STRUCT, K_GRANULAR, SOLID, WATERY, INVIS } from './materials';

export const F_LOOSE = 1;
export const F_QUEUED = 2;
/** bits 2..7: grupo do objeto gerado (0 = nenhum). Grupos diferentes não se apoiam. */
export const GRP_SHIFT = 2;

export interface ChangeListener {
  removed(x: number, y: number, z: number): void;
  added(x: number, y: number, z: number): void;
}

export class World {
  mat = new Uint8Array(N);
  tint = new Uint8Array(N);
  /** Manchas de sangue (0 = limpo). */
  stain = new Uint8Array(N);
  flags = new Uint8Array(N);
  dirty = new Uint8Array(NCHUNKS);
  dirtyOpq = new Uint8Array(NCHUNKS); // mudou algo sólido (precisa refazer sombra)
  dirtyList: number[] = [];
  listener: ChangeListener | null = null;
  changed = false; // algo mudou neste frame (para refazer sombras)
  /** Mar aberto (ponte): água até este y é infinita; o que afunda nela não empurra água para cima. -1 = sem mar. */
  seaLevel = -1;

  get(x: number, y: number, z: number): number {
    if (y < 0) return M.BEDROCK;
    if (x < 0 || z < 0 || x >= SX || z >= SZ || y >= SY) return 0;
    return this.mat[x + DZ * z + DY * y];
  }

  // Para física: abaixo do mundo é sólido; fora pelos lados é vazio (cai da ilha!)
  solid(x: number, y: number, z: number): boolean {
    if (y < 0) return x >= 0 && z >= 0 && x < SX && z < SZ;
    if (x < 0 || z < 0 || x >= SX || z >= SZ || y >= SY) return false;
    return SOLID[this.mat[x + DZ * z + DY * y]] === 1;
  }

  /** Coloca um voxel; se ali houver água, empurra a água para cima (deslocamento). */
  place(x: number, y: number, z: number, m: number, loose = false, tint = 0) {
    if (!inBounds(x, y, z)) return;
    const i = x + DZ * z + DY * y;
    if (this.mat[i] === M.WATER && m !== M.WATER && y > this.seaLevel) {
      const wt = this.tint[i];
      let yy = y + 1;
      while (yy < SY && yy < y + 48 && this.mat[i + (yy - y) * DY] === M.WATER) yy++;
      if (yy < SY && this.mat[i + (yy - y) * DY] === 0) this.set(x, yy, z, M.WATER, false, wt);
    }
    this.set(x, y, z, m, loose, tint);
  }

  isWater(i: number): boolean { return this.mat[i] === M.WATER; }

  isGranular(i: number): boolean {
    const m = this.mat[i];
    return m !== 0 && (KIND[m] === K_GRANULAR || (this.flags[i] & F_LOOSE) !== 0);
  }

  isStruct(i: number): boolean {
    const m = this.mat[i];
    return m !== 0 && KIND[m] === K_STRUCT && (this.flags[i] & F_LOOSE) === 0;
  }

  markDirty(x: number, y: number, z: number, opq = true) {
    const cx = (x / CS) | 0, cy = (y / CS) | 0, cz = (z / CS) | 0;
    this.markChunk(cx, cy, cz, opq);
    const lx = x - cx * CS, ly = y - cy * CS, lz = z - cz * CS;
    if (lx === 0) this.markChunk(cx - 1, cy, cz, opq); else if (lx === CS - 1) this.markChunk(cx + 1, cy, cz, opq);
    if (ly === 0) this.markChunk(cx, cy - 1, cz, opq); else if (ly === CS - 1) this.markChunk(cx, cy + 1, cz, opq);
    if (lz === 0) this.markChunk(cx, cy, cz - 1, opq); else if (lz === CS - 1) this.markChunk(cx, cy, cz + 1, opq);
    if (opq) this.changed = true;
  }

  markChunk(cx: number, cy: number, cz: number, opq = true) {
    if (cx < 0 || cy < 0 || cz < 0 || cx >= CX || cy >= CY || cz >= CZ) return;
    const c = cx + CX * (cz + CZ * cy);
    if (opq) this.dirtyOpq[c] = 1;
    if (!this.dirty[c]) { this.dirty[c] = 1; this.dirtyList.push(c); }
  }

  /** Coloca um voxel (m=0 remove). Avisa vizinhos (areia acorda, estruturas checam apoio). */
  set(x: number, y: number, z: number, m: number, loose = false, tint = 0) {
    if (!inBounds(x, y, z)) return;
    const i = x + DZ * z + DY * y;
    const old = this.mat[i];
    if (old === m && !loose) return;
    this.mat[i] = m;
    this.tint[i] = m ? tint : 0;
    this.stain[i] = 0;
    this.flags[i] = (this.flags[i] & F_QUEUED) | (loose && m ? F_LOOSE : 0);
    // fantasma de veículo entrando/saindo do ar: a malha do mundo não muda
    if (!((old === 0 && INVIS[m]) || (m === 0 && INVIS[old]))) this.markDirty(x, y, z, SOLID[old] === 1 || SOLID[m] === 1);
    if (this.listener) {
      if (m === 0) this.listener.removed(x, y, z);
      else this.listener.added(x, y, z);
    }
  }

  setTint(x: number, y: number, z: number, t: number) {
    if (!inBounds(x, y, z)) return;
    const i = x + DZ * z + DY * y;
    if (this.mat[i] === 0 || WATERY[this.mat[i]] || INVIS[this.mat[i]] || this.tint[i] >= t) return;
    this.tint[i] = t;
    this.markDirty(x, y, z);
  }

  /** Mancha um voxel sólido de sangue (acumula). */
  addStain(x: number, y: number, z: number, amt: number) {
    if (!inBounds(x, y, z)) return false;
    const i = x + DZ * z + DY * y;
    const m = this.mat[i];
    if (m === 0 || WATERY[m]) return false;
    const old = this.stain[i];
    const v = Math.min(255, old + amt);
    if (v - old < 6 && old) return true;
    this.stain[i] = v;
    this.markDirty(x, y, z);
    return true;
  }

  /** Altura do primeiro sólido de cima para baixo (ou -1). */
  topY(x: number, z: number): number {
    if (x < 0 || z < 0 || x >= SX || z >= SZ) return -1;
    for (let y = SY - 1; y >= 0; y--) if (this.mat[x + DZ * z + DY * y]) return y;
    return -1;
  }

  clearAll() {
    this.mat.fill(0); this.tint.fill(0); this.stain.fill(0); this.flags.fill(0); this.dirtyOpq.fill(0);
  }
}

export const isStructMat = (m: number) => KIND[m] === K_STRUCT;
