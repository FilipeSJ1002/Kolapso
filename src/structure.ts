import { SX, SY, SZ, N, DY, DZ } from './config';
import { KIND, K_STRUCT, K_LIQUID, K_VEH } from './materials';
import { F_LOOSE, GRP_SHIFT, type World } from './world';

const LIMIT = 260000;

/** Verifica se pedaços de construção perderam apoio (ilhas soltas viram corpos que caem). */
export class Structure {
  stamp = new Uint32Array(N);
  comp = 0;
  seeds: number[] = [];
  stack = new Int32Array(LIMIT * 2 + 16);
  vis = new Int32Array(LIMIT + 16);
  onIsland: ((cells: Int32Array, n: number) => void) | null = null;

  constructor(public world: World) {}

  seedAround(x: number, y: number, z: number) {
    const w = this.world;
    const tryAdd = (xx: number, yy: number, zz: number) => {
      if (xx < 0 || yy < 0 || zz < 0 || xx >= SX || yy >= SY || zz >= SZ) return;
      const i = xx + DZ * zz + DY * yy;
      if (w.isStruct(i)) this.seeds.push(i);
    };
    tryAdd(x + 1, y, z); tryAdd(x - 1, y, z);
    tryAdd(x, y + 1, z); tryAdd(x, y - 1, z);
    tryAdd(x, y, z + 1); tryAdd(x, y, z - 1);
  }

  seed(i: number) { this.seeds.push(i); }

  /** Junta o objeto inteiro (mesmo grupo, conectado) a partir de i. Devolve 0 se passar do limite. */
  collectGroup(s: number, g: number, limit: number): number {
    const mat = this.world.mat, flags = this.world.flags, stamp = this.stamp;
    const stack = this.stack, vis = this.vis;
    const id = ++this.comp;
    let sp = 0, nv = 0;
    stamp[s] = id; stack[sp++] = s; vis[nv++] = s;
    while (sp > 0) {
      const i = stack[--sp];
      const y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      for (let d = 0; d < 6; d++) {
        let j: number;
        if (d === 0) { if (x + 1 >= SX) continue; j = i + 1; }
        else if (d === 1) { if (x === 0) continue; j = i - 1; }
        else if (d === 2) { if (z + 1 >= SZ) continue; j = i + DZ; }
        else if (d === 3) { if (z === 0) continue; j = i - DZ; }
        else if (d === 4) { if (y + 1 >= SY) continue; j = i + DY; }
        else { if (y === 0) continue; j = i - DY; }
        if (stamp[j] === id) continue;
        const m = mat[j];
        if (KIND[m] !== K_STRUCT || (flags[j] >> GRP_SHIFT) !== g || (flags[j] & F_LOOSE)) continue;
        stamp[j] = id;
        if (nv >= limit) return 0;
        vis[nv++] = j; stack[sp++] = j;
      }
    }
    return nv;
  }

  process(budgetMs: number) {
    if (!this.seeds.length) return;
    const t0 = performance.now();
    const base = this.comp + 1;
    const w = this.world;
    while (this.seeds.length) {
      const s = this.seeds.pop()!;
      if (!w.isStruct(s) || this.stamp[s] >= base) continue;
      const id = ++this.comp;
      const n = this.dfs(s, id, base);
      if (n > 0) this.onIsland?.(this.vis, n);
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  /** Retorna 0 se ancorado, ou o nº de voxels da ilha solta (em this.vis). */
  dfs(s: number, id: number, base: number): number {
    const mat = this.world.mat, flags = this.world.flags, stamp = this.stamp;
    const stack = this.stack, vis = this.vis;
    let sp = 0, nv = 0;
    stamp[s] = id; stack[sp++] = s; vis[nv++] = s;
    while (sp > 0) {
      const i = stack[--sp];
      const y = (i / DY) | 0;
      if (y === 0) return 0;
      const x = i % SX, z = ((i / SX) | 0) % SZ;
      const gi = flags[i] >> GRP_SHIFT;
      // ordem: o "para baixo" é empilhado por último (sai primeiro)
      for (let d = 0; d < 6; d++) {
        let j: number;
        switch (d) {
          case 0: if (y + 1 >= SY) continue; j = i + DY; break;
          case 1: if (x + 1 >= SX) continue; j = i + 1; break;
          case 2: if (x === 0) continue; j = i - 1; break;
          case 3: if (z + 1 >= SZ) continue; j = i + DZ; break;
          case 4: if (z === 0) continue; j = i - DZ; break;
          default: j = i - DY;
        }
        const m = mat[j];
        if (m === 0 || KIND[m] === K_LIQUID || KIND[m] === K_VEH) continue; // carro não segura prédio
        if (KIND[m] !== K_STRUCT || (flags[j] & F_LOOSE)) return 0; // terra, rocha, areia: apoio
        const gj = flags[j] >> GRP_SHIFT;
        if (gi && gj && gi !== gj) continue; // objetos diferentes só se encostam
        const st = stamp[j];
        if (st >= base) { if (st !== id) return 0; continue; }
        stamp[j] = id;
        stack[sp++] = j;
        vis[nv++] = j;
        if (nv >= LIMIT) return 0;
      }
    }
    return nv;
  }

  clear() { this.seeds.length = 0; }
}
