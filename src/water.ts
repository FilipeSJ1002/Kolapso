import { SX, SY, SZ, N, DY, DZ } from './config';
import { M } from './materials';
import type { World } from './world';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** Quantos passos de lado uma gotinha pode andar antes de parar (guardado no tint). */
export const WATER_SPREAD = 40;

/** Água em autômato celular: cai, escorre pelas quinas e se espalha até achar o nível. */
export class Water {
  queued = new Uint8Array(N);
  cur = new Int32Array(1 << 20); nCur = 0;
  acc = 0;
  moved = 0;        // células que andaram no último tique (para som)
  fallSplash: number[] = []; // quedas que caíram em água (x,y,z)
  constructor(public world: World) {}

  wake(x: number, y: number, z: number) {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    if (this.queued[i] || this.world.mat[i] !== M.WATER) return;
    if (this.nCur >= this.cur.length) return;
    this.queued[i] = 1;
    this.cur[this.nCur++] = i;
  }

  wakeAround(x: number, y: number, z: number) {
    this.wake(x, y + 1, z);
    this.wake(x + 1, y, z); this.wake(x - 1, y, z);
    this.wake(x, y, z + 1); this.wake(x, y, z - 1);
    this.wake(x + 1, y + 1, z); this.wake(x - 1, y + 1, z);
    this.wake(x, y + 1, z + 1); this.wake(x, y + 1, z - 1);
  }

  update(dt: number) {
    this.acc += dt;
    if (this.acc < 1 / 30) return;
    this.acc = Math.min(this.acc - 1 / 30, 1 / 30);
    this.moved = 0;
    if (!this.nCur) return;
    const w = this.world, mat = w.mat, tint = w.tint;
    const n = this.nCur;
    const list = this.cur.slice(0, n);
    this.nCur = 0;
    list.sort(); // de baixo pra cima
    const budget = 26000;
    const free = (x: number, y: number, z: number) =>
      x >= 0 && z >= 0 && x < SX && z < SZ && y >= 0 && y < SY && mat[x + DZ * z + DY * y] === 0;
    const W = M.WATER;
    const sea = w.seaLevel;
    // mar aberto: a água que sai de uma célula do mar (ligada a mais água) é reposta na hora
    const refill = (x: number, y: number, z: number, i: number) => {
      if (y > sea) return;
      let nb = mat[i + DY] === W ? 2 : 0;
      if (x + 1 < SX && mat[i + 1] === W) nb++;
      if (x > 0 && mat[i - 1] === W) nb++;
      if (z + 1 < SZ && mat[i + DZ] === W) nb++;
      if (z > 0 && mat[i - DZ] === W) nb++;
      if (nb >= 2) w.set(x, y, z, W, false, WATER_SPREAD);
    };
    for (let k = 0; k < n; k++) {
      const i = list[k];
      this.queued[i] = 0;
      if (k >= budget) { this.wake(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ); continue; }
      if (mat[i] !== W) continue;
      const y = (i / DY) | 0;
      if (y === 0) continue;
      const x = i % SX, z = ((i / SX) | 0) % SZ;
      // cai (até 2 células por tique)
      if (free(x, y - 1, z)) {
        let ty = y - 1;
        if (ty > 0 && free(x, ty - 1, z)) ty--;
        w.set(x, ty, z, W, false, WATER_SPREAD);
        w.set(x, y, z, 0);
        refill(x, y, z, i);
        this.moved++;
        continue;
      }
      const r = (Math.random() * 4) | 0;
      let done = false;
      // escorre pela quina
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[(d + r) & 3];
        const nx = x + dx, nz = z + dz;
        if (free(nx, y, nz) && free(nx, y - 1, nz)) {
          w.set(nx, y - 1, nz, W, false, WATER_SPREAD);
          w.set(x, y, z, 0);
          refill(x, y, z, i);
          this.moved++;
          done = true;
          break;
        }
      }
      if (done) continue;
      // espalha para o lado enquanto tiver fôlego
      const b = tint[i];
      if (b === 0) {
        // gotinha solta (sem vizinhas): seca ou some na superfície do lago
        const iso = mat[i + DY] !== W && (x + 1 >= SX || mat[i + 1] !== W) && (x === 0 || mat[i - 1] !== W) &&
          (z + 1 >= SZ || mat[i + DZ] !== W) && (z === 0 || mat[i - DZ] !== W);
        if (iso) {
          const onWater = mat[i - DY] === W;
          if (Math.random() < (onWater ? 0.2 : 0.025)) w.set(x, y, z, 0);
          else this.wake(x, y, z);
        }
        continue;
      }
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[(d + r) & 3];
        const nx = x + dx, nz = z + dz;
        if (!free(nx, y, nz)) continue;
        // só se espalha se tem água em cima ou do lado oposto empurrando, ou é a camada de cima
        w.set(nx, y, nz, W, false, b - 1);
        w.set(x, y, z, 0);
        refill(x, y, z, i);
        this.moved++;
        break;
      }
    }
  }

  clear() {
    for (let k = 0; k < this.nCur; k++) this.queued[this.cur[k]] = 0;
    this.nCur = 0;
  }
}
