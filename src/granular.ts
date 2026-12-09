import { SX, SY, SZ, DY, DZ } from './config';
import { M } from './materials';
import { F_QUEUED, type World } from './world';
import type { Debris } from './debris';
import { P_KEEP } from './debris';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Areia, cascalho e entulho solto escorrem como grãos (autômato celular). */
export class Granular {
  cur = new Int32Array(1 << 21); nCur = 0;
  acc = 0;
  constructor(public world: World, public debris: Debris) {}

  wake(x: number, y: number, z: number) {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    const w = this.world;
    if (w.flags[i] & F_QUEUED) return;
    if (!w.isGranular(i)) return;
    if (this.nCur >= this.cur.length) return;
    w.flags[i] |= F_QUEUED;
    this.cur[this.nCur++] = i;
  }

  wakeAround(x: number, y: number, z: number) {
    this.wake(x, y + 1, z);
    this.wake(x + 1, y + 1, z); this.wake(x - 1, y + 1, z);
    this.wake(x, y + 1, z + 1); this.wake(x, y + 1, z - 1);
    this.wake(x + 1, y, z); this.wake(x - 1, y, z);
    this.wake(x, y, z + 1); this.wake(x, y, z - 1);
  }

  update(dt: number) {
    this.acc += dt;
    if (this.acc < 1 / 40) return;
    this.acc = 0;
    if (!this.nCur) return;
    const w = this.world, mat = w.mat;
    const n = this.nCur;
    // processa de baixo pra cima para as colunas caírem juntas
    const list = this.cur.slice(0, n);
    this.nCur = 0;
    list.sort();
    const budget = 24000;
    const W = M.WATER;
    // água conta como vazio: grãos afundam e a água sobe no lugar
    const empty = (x: number, y: number, z: number) => {
      if (x < 0 || z < 0 || x >= SX || z >= SZ || y < 0 || y >= SY) return false;
      const v = mat[x + DZ * z + DY * y];
      return v === 0 || v === W;
    };
    const move = (x: number, y: number, z: number, nx: number, ny: number, nz: number, m: number, loose: boolean, t: number) => {
      const j = nx + DZ * nz + DY * ny;
      const wasWater = mat[j] === W;
      const wt = wasWater ? w.tint[j] : 0;
      w.set(nx, ny, nz, m, loose, t);
      if (wasWater) w.set(x, y, z, W, false, wt); else w.set(x, y, z, 0);
    };
    for (let k = 0; k < n; k++) {
      const i = list[k];
      if (k >= budget) { // devolve o resto para o próximo tique
        w.flags[i] &= ~F_QUEUED; this.wake(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ);
        continue;
      }
      w.flags[i] &= ~F_QUEUED;
      if (!w.isGranular(i)) continue;
      const y = (i / DY) | 0;
      if (y === 0) continue;
      const x = i % SX, z = ((i / SX) | 0) % SZ;
      const m = mat[i], t = w.tint[i];
      const loose = m !== M.SAND && m !== M.GRAVEL;
      if (empty(x, y - 1, z)) {
        // queda livre longa vira caco (acelera com a gravidade)
        const below = mat[i - DY];
        if (below === 0 && y > 1 && mat[i - 2 * DY] === 0 && this.debris.free > 200) {
          w.set(x, y, z, 0);
          this.debris.spawn(x + .5, y + .5, z + .5, (Math.random() - .5) * .6, -3, (Math.random() - .5) * .6, m, t, 1, P_KEEP);
        } else {
          move(x, y, z, x, y - 1, z, m, loose, t);
        }
        continue;
      }
      const r = (Math.random() * 4) | 0;
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[(d + r) & 3];
        const nx = x + dx, nz = z + dz;
        if (!empty(nx, y, nz) || !empty(nx, y - 1, nz)) continue;
        if (loose && y > 1 && !empty(nx, y - 2, nz)) continue; // entulho forma pilhas mais íngremes
        move(x, y, z, nx, y - 1, nz, m, loose, t);
        break;
      }
    }
  }

  clear() {
    for (let k = 0; k < this.nCur; k++) this.world.flags[this.cur[k]] &= ~F_QUEUED;
    this.nCur = 0;
  }
}
