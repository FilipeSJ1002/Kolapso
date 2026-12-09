// Navegação dos bots: grade de células de 2×2 voxels, calculada na hora a partir do mundo
// (parede derrubada vira caminho; buraco no chão vira desvio). A* com orçamento por quadro.
import type { World } from '../world';
import { SX, SY, SZ } from '../config';

const GW = SX >> 1, GD = SZ >> 1;
/** altura livre para ficar em pé (pés + 5 voxels acima) */
const H = 6;
const HW = 0.68;

export interface NavPt { x: number; y: number; z: number }

/** Fila de prioridade mínima (f, chave). */
class Heap {
  f: number[] = []; k: number[] = [];
  get size() { return this.f.length; }
  clear() { this.f.length = 0; this.k.length = 0; }
  push(f: number, k: number) {
    const F = this.f, K = this.k;
    let i = F.length;
    F.push(f); K.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= f) break;
      F[i] = F[p]; K[i] = K[p]; i = p;
    }
    F[i] = f; K[i] = k;
  }
  pop(): number {
    const F = this.f, K = this.k;
    const top = K[0];
    const lf = F.pop()!, lk = K.pop()!;
    const n = F.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && F[c + 1] < F[c]) c++;
        if (F[c] >= lf) break;
        F[i] = F[c]; K[i] = K[c]; i = c;
      }
      F[i] = lf; K[i] = lk;
    }
    return top;
  }
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export class Nav {
  /** nós expandidos neste quadro (todos os bots dividem) */
  used = 0;
  private frame = -1;
  budgetPerFrame = 2600;
  private heap = new Heap();
  private gScore = new Map<number, number>();
  private parent = new Map<number, number>();

  constructor(public w: World) {}

  private free(x0: number, z0: number, y: number) {
    const w = this.w;
    for (let yy = y; yy < y + H; yy++)
      if (w.solid(x0, yy, z0) || w.solid(x0 + 1, yy, z0) || w.solid(x0, yy, z0 + 1) || w.solid(x0 + 1, yy, z0 + 1)) return false;
    return true;
  }
  private support(x0: number, z0: number, y: number) {
    const w = this.w;
    return w.solid(x0, y - 1, z0) || w.solid(x0 + 1, y - 1, z0) || w.solid(x0, y - 1, z0 + 1) || w.solid(x0 + 1, y - 1, z0 + 1);
  }

  /** Altura dos pés na célula (i,j) perto de y (sobe até `up`, desce até `down`); -1 se não cabe. */
  stand(i: number, j: number, y: number, up = 2, down = 7): number {
    if (i < 1 || j < 1 || i >= GW - 1 || j >= GD - 1) return -1;
    const x0 = i * 2, z0 = j * 2;
    for (let yy = y + up; yy >= y - down; yy--) {
      if (yy < 1 || yy + H >= SY) continue;
      if (this.support(x0, z0, yy) && this.free(x0, z0, yy)) return yy;
    }
    return -1;
  }

  /** Como stand, mas para uma posição qualquer (caixa do soldado). */
  standAt(x: number, z: number, y: number, up = 1, down = 3): number {
    const w = this.w;
    const x0 = Math.floor(x - HW), x1 = Math.floor(x + HW - 1e-4), z0 = Math.floor(z - HW), z1 = Math.floor(z + HW - 1e-4);
    for (let yy = y + up; yy >= y - down; yy--) {
      let sup = false, ok = true;
      for (let xx = x0; xx <= x1 && ok; xx++) for (let zz = z0; zz <= z1 && ok; zz++) {
        if (w.solid(xx, yy - 1, zz)) sup = true;
        for (let h = 0; h < H; h++) if (w.solid(xx, yy + h, zz)) { ok = false; break; }
      }
      if (ok && sup) return yy;
    }
    return -1;
  }

  /** Dá para andar em linha reta de a até b (sem degrau maior que 1 nem queda maior que 3)? */
  walkable(a: NavPt, b: NavPt): boolean {
    const dx = b.x - a.x, dz = b.z - a.z;
    const L = Math.hypot(dx, dz);
    if (L > 28) return false;
    const n = Math.max(1, Math.ceil(L / 0.7));
    let y = Math.round(a.y);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const ny = this.standAt(a.x + dx * t, a.z + dz * t, y);
      if (ny < 0) return false;
      y = ny;
    }
    return Math.abs(y - b.y) <= 1;
  }

  /** Sobe de a (ya) para a vizinha b (yb)? Degrau de 2 só se a fileira do meio for degrau. */
  private climb(ia: number, ja: number, ya: number, ib: number, jb: number, yb: number) {
    if (yb <= ya + 1) return true;
    if (yb > ya + 2) return false;
    const di = ib - ia, dj = jb - ja;
    const w = this.w;
    const xa = di > 0 ? ib * 2 : di < 0 ? ib * 2 + 1 : -1;
    const za = dj > 0 ? jb * 2 : dj < 0 ? jb * 2 + 1 : -1;
    for (let k = 0; k < 2; k++) {
      const x = xa >= 0 ? xa : ib * 2 + k, z = za >= 0 ? za : jb * 2 + k;
      if (w.solid(x, ya, z) && !w.solid(x, ya + 1, z)) return true;
    }
    return false;
  }

  /** Célula em pé mais perto de (x,y,z) (procura em volta). */
  nearest(x: number, y: number, z: number, r = 4): [number, number, number] | null {
    const ci = Math.floor(x / 2), cj = Math.floor(z / 2), cy = Math.round(y);
    for (let rr = 0; rr <= r; rr++) {
      let best: [number, number, number] | null = null, bd = 1e9;
      for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== rr) continue;
        const sy = this.stand(ci + di, cj + dj, cy, 2, 7);
        if (sy < 0) continue;
        const d = di * di + dj * dj + Math.abs(sy - cy) * 0.5;
        if (d < bd) { bd = d; best = [ci + di, cj + dj, sy]; }
      }
      if (best) return best;
    }
    return null;
  }

  /**
   * Caminho de (sx,sy,sz) até (gx,gy,gz). undefined = sem orçamento neste quadro (tente depois);
   * null = não achou; senão a lista de pontos (centro das células, altura dos pés).
   * Se o orçamento acabar no meio, devolve o caminho até o nó mais perto do objetivo.
   */
  findPath(sx: number, sy: number, sz: number, gx: number, gy: number, gz: number, time: number, budget = 1800): NavPt[] | null | undefined {
    if (time !== this.frame) { this.frame = time; this.used = 0; }
    if (this.used > this.budgetPerFrame) return undefined;
    const st = this.nearest(sx, sy, sz, 2);
    const gl = this.nearest(gx, gy, gz, 4);
    if (!st || !gl) return null;
    const key = (i: number, j: number, y: number) => (j * GW + i) * 128 + y;
    const kI = (k: number) => ((k >> 7) % GW), kJ = (k: number) => Math.floor((k >> 7) / GW), kY = (k: number) => k & 127;
    const [gi, gj, gyy] = gl;
    const hf = (i: number, j: number, y: number) => {
      const dx = Math.abs(i - gi), dz = Math.abs(j - gj);
      return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) + Math.abs(y - gyy) * 0.25;
    };
    const heap = this.heap, G = this.gScore, Pa = this.parent;
    heap.clear(); G.clear(); Pa.clear();
    const s0 = key(st[0], st[1], st[2]);
    G.set(s0, 0); Pa.set(s0, -1);
    heap.push(hf(st[0], st[1], st[2]), s0);
    let bestK = s0, bestH = hf(st[0], st[1], st[2]);
    let found = -1, n = 0;
    while (heap.size) {
      const k = heap.pop();
      const i = kI(k), j = kJ(k), y = kY(k);
      if (i === gi && j === gj && Math.abs(y - gyy) <= 2) { found = k; break; }
      if (++n > budget) break;
      const g0 = G.get(k)!;
      for (let d = 0; d < 8; d++) {
        const di = DIRS[d][0], dj = DIRS[d][1];
        const ni = i + di, nj = j + dj;
        const ny = this.stand(ni, nj, y);
        if (ny < 0 || !this.climb(i, j, y, ni, nj, ny)) continue;
        if (d >= 4) {
          // diagonal: os dois vizinhos retos também precisam ser andáveis (não corta quina)
          const ya = this.stand(i + di, j, y, 1, 2), yb = this.stand(i, j + dj, y, 1, 2);
          if (ya < 0 || yb < 0 || Math.abs(ya - y) > 1 || Math.abs(yb - y) > 1 || Math.abs(ny - y) > 1) continue;
        }
        const nk = key(ni, nj, ny);
        const dy = ny - y;
        const cost = (d >= 4 ? 1.414 : 1) + (dy > 0 ? dy * 0.35 : -dy * 0.12) + (dy < -3 ? 1.5 : 0);
        const ng = g0 + cost;
        const old = G.get(nk);
        if (old !== undefined && old <= ng) continue;
        G.set(nk, ng); Pa.set(nk, k);
        const h = hf(ni, nj, ny);
        if (h < bestH) { bestH = h; bestK = nk; }
        heap.push(ng + h * 1.15, nk);
      }
    }
    this.used += n;
    const end = found >= 0 ? found : bestK;
    if (end === s0 && found < 0) return null;
    const out: NavPt[] = [];
    for (let k = end; k >= 0; k = Pa.get(k) ?? -1) out.push({ x: kI(k) * 2 + 1, y: kY(k), z: kJ(k) * 2 + 1 });
    out.reverse();
    return out;
  }
}
