// Prédios que o vigia da cidade acompanha (cidade grande, Londres...): lajes, pilares, núcleo, fachada por função.
// Cada prédio ganha um grupo só dele; no fim, `finish` mede os apoios de cada andar para o vigia (city.ts).
import { SX, SY, SZ } from './config';
import { M, KIND, K_STRUCT, GLASSY } from './materials';
import { GRP_SHIFT, type World } from './world';
import type { Kit } from './genkit';

/** Prédio que o vigia acompanha. */
export interface CityBuilding {
  name: string;
  g: number;                                       // grupo (só dele)
  x0: number; z0: number; x1: number; z1: number;  // caixa (inclusive, com folga para sacadas)
  ys: number[];                                    // y da laje de cada andar; o último é o telhado
  top: number;                                     // ponto mais alto (antena)
  sup: Int32Array[];                               // voxels que seguram cada andar (no meio da altura)
  dust: [number, number, number];                  // cor da poeira quando desaba
  /** quanto o apoio que sobrou só de um lado pesa contra (torre fina: tomba fácil quando perde uma perna) */
  lean?: number;
}
export interface CityInfo { buildings: CityBuilding[] }

/** Grupos reservados para os prédios (os objetos comuns usam 1..29). */
export const G_BUILD0 = 30, G_BUILD1 = 57;

/** Material da fachada: (x,y,z), altura dentro do andar, normal para fora (nx,nz), andar. -1 = vazio. */
export type Face = (x: number, y: number, z: number, rel: number, nx: number, nz: number, s: number) => number;

export interface BOpts {
  name: string;
  x0: number; z0: number; x1: number; z1: number;
  floors: number;
  /** altura de cada andar (laje + vão) e do térreo */
  fh?: number; lobby?: number;
  /** y da laje do térreo (padrão: chão do construtor + 1) */
  y0?: number;
  inside?: (x: number, z: number, s: number) => boolean;
  face: Face;
  roofM?: number; parapet?: number;
  slab?: number; col?: number; core?: number;
  colStep?: number; coreR?: number;
  lit?: number;
  dust?: [number, number, number];
  doors?: string;
  lean?: number;
}

export interface BRec { o: BOpts; g: number; ys: number[] }

export class Builder {
  blds: BRec[] = [];
  private gNext = G_BUILD0;

  constructor(public k: Kit, public GY: number) {}

  building(o: BOpts): BRec {
    const k = this.k, R = k.R;
    const g = Math.min(G_BUILD1, this.gNext++);
    const fh = o.fh ?? 4, lobby = o.lobby ?? 6;
    const ys: number[] = [];
    for (let s = 0, y = o.y0 ?? this.GY + 1; s <= o.floors; s++) { ys.push(y); y += s === 0 ? lobby : fh; }
    const ins = o.inside;
    const inside = (x: number, z: number, s: number) => x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1 && (!ins || ins(x, z, Math.min(s, o.floors - 1)));
    const edgeOf = (x: number, z: number, s: number) => !inside(x + 1, z, s) || !inside(x - 1, z, s) || !inside(x, z + 1, s) || !inside(x, z - 1, s);
    const slabM = o.slab ?? M.CONCRETE, colM = o.col ?? M.CONCRETE, coreM = o.core ?? M.CONCRETE_DARK;
    const step = o.colStep ?? 6, cr = o.coreR ?? 3;
    const mx = Math.round((o.x0 + o.x1) / 2), mz = Math.round((o.z0 + o.z1) / 2);
    k.grp = g;
    for (let s = 0; s < o.floors; s++) {
      const y0 = ys[s], y1 = ys[s + 1];
      const lit = R() < (o.lit ?? 0.35);
      for (let z = o.z0; z <= o.z1; z++) for (let x = o.x0; x <= o.x1; x++) {
        const inS = inside(x, z, s);
        if (!inS) {
          // terraço do recuo: a laje de baixo continua e ganha mureta
          if (s > 0 && inside(x, z, s - 1)) {
            k.set(x, y0, z, o.roofM ?? M.CONCRETE_DARK);
            if (edgeOf(x, z, s - 1)) k.set(x, y0 + 1, z, o.parapet ?? slabM);
          }
          continue;
        }
        if (edgeOf(x, z, s)) {
          let nx = 0, nz = 0;
          if (!inside(x + 1, z, s)) nx = 1; else if (!inside(x - 1, z, s)) nx = -1;
          if (!inside(x, z + 1, s)) nz = 1; else if (!inside(x, z - 1, s)) nz = -1;
          for (let y = y0; y < y1; y++) { const m = o.face(x, y, z, y - y0, nx, nz, s); if (m >= 0) k.set(x, y, z, m); }
          continue;
        }
        const dx = x - mx, dz = z - mz;
        if (Math.abs(dx) <= cr && Math.abs(dz) <= cr) {
          // núcleo: paredes do poço do elevador e da escada, com passagem
          const wall = Math.abs(dx) === cr || Math.abs(dz) === cr;
          if (wall) {
            k.set(x, y0, z, slabM);
            const door = dz === -cr && Math.abs(dx) <= 1;
            for (let y = y0 + 1; y < y1; y++) if (!(door && y <= y0 + 3)) k.set(x, y, z, coreM);
          }
          continue;
        }
        k.set(x, y0, z, slabM);
        if (((dx % step) + step) % step === 0 && ((dz % step) + step) % step === 0) {
          for (let y = y0 + 1; y < y1; y++) k.set(x, y, z, colM);
          continue;
        }
        if (lit && (x & 3) === 1 && (z & 3) === 1) k.set(x, y1 - 1, z, M.WINDOW_LIT);
      }
    }
    // telhado com mureta
    const top = ys[o.floors], sl = o.floors - 1;
    for (let z = o.z0; z <= o.z1; z++) for (let x = o.x0; x <= o.x1; x++) {
      if (!inside(x, z, sl)) continue;
      k.set(x, top, z, o.roofM ?? M.CONCRETE_DARK);
      if (o.parapet !== -1 && edgeOf(x, z, sl)) k.set(x, top + 1, z, o.parapet ?? slabM);
    }
    // portas no térreo, com marquise
    for (const side of o.doors ?? '') {
      const alongX = side === 'n' || side === 's';
      const sgn = side === 's' || side === 'e' ? 1 : -1;
      // primeira célula do prédio vindo de fora, no meio daquele lado
      let px = mx, pz = mz;
      if (alongX) { pz = sgn > 0 ? o.z1 : o.z0; while (!inside(px, pz, 0) && pz !== mz) pz -= sgn; }
      else { px = sgn > 0 ? o.x1 : o.x0; while (!inside(px, pz, 0) && px !== mx) px -= sgn; }
      for (let a = -1; a <= 1; a++) for (let y = ys[0] + 1; y <= ys[0] + 4; y++) {
        if (alongX) k.set(px + a, y, pz, 0); else k.set(px, y, pz + a, 0);
      }
      for (let a = -3; a <= 3; a++) for (let d = 1; d <= 3; d++) {
        if (alongX) k.set(px + a, ys[0] + 5, pz + sgn * d, M.METAL_DARK); else k.set(px + sgn * d, ys[0] + 5, pz + a, M.METAL_DARK);
      }
    }
    const rec = { o, g, ys };
    this.blds.push(rec);
    k.grp = 0;
    return rec;
  }

  /** Estrutura feita à mão (torre, igreja...): ganha um grupo só dela (já ativo em k.grp) e entra no vigia com os
   *  andares dados (y de cada laje; o último é o "telhado": o que estiver acima cai junto). */
  custom(name: string, x0: number, z0: number, x1: number, z1: number, ys: number[], dust?: [number, number, number], lean?: number): BRec {
    const g = Math.min(G_BUILD1, this.gNext++);
    const rec: BRec = { o: { name, x0, z0, x1, z1, floors: ys.length - 1, face: () => -1, dust, lean }, g, ys };
    this.blds.push(rec);
    this.k.grp = g;
    return rec;
  }

  /** Mede os apoios de cada andar (depois de tudo pronto: portas, enfeites e o que mais tiver sido escavado). */
  finish(w: World): CityBuilding[] {
    const I = (x: number, y: number, z: number) => x + SX * z + SX * SZ * y;
    return this.blds.map((b) => {
      const x0 = Math.max(0, b.o.x0 - 2), z0 = Math.max(0, b.o.z0 - 2), x1 = Math.min(SX - 1, b.o.x1 + 2), z1 = Math.min(SZ - 1, b.o.z1 + 2);
      const sup: Int32Array[] = [];
      for (let s = 0; s < b.o.floors; s++) {
        const ym = b.ys[s] + ((b.ys[s + 1] - b.ys[s]) >> 1);
        const list: number[] = [];
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          const i = I(x, ym, z), m = w.mat[i];
          if (m && KIND[m] === K_STRUCT && !GLASSY[m] && (w.flags[i] >> GRP_SHIFT) === b.g) list.push(i);
        }
        sup.push(Int32Array.from(list));
      }
      let top = b.ys[b.o.floors];
      for (let y = SY - 1; y > top; y--) {
        let any = false;
        for (let z = z0; z <= z1 && !any; z++) for (let x = x0; x <= x1; x++) {
          const i = I(x, y, z);
          if (w.mat[i] && (w.flags[i] >> GRP_SHIFT) === b.g) { any = true; break; }
        }
        if (any) { top = y; break; }
      }
      return { name: b.o.name, g: b.g, x0, z0, x1, z1, ys: b.ys, top, sup, dust: b.o.dust ?? [0.66, 0.65, 0.62], lean: b.o.lean };
    });
  }
}
