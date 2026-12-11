// Mais pistas de corrida, todas feitas com o mesmo construtor de circuito:
// - Oval curto: curvas fechadas e muito inclinadas, 10 voltas de pancadaria (bate-e-volta).
// - Terra: pista de chão batido cheia de curvas para os dois lados, buracos, poças de lama que
//   escorregam e barreiras de pneu e fardos de feno (que pegam fogo).
// - Oito: os carros se cruzam no meio a cada volta. Pura destruição.
import { SX, SZ } from './config';
import { M } from './materials';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit } from './genkit';
import { noise2 } from './noise';
import { Circuit, spline, type CircuitOpts } from './circuit';

const GY = 10;

/** retângulo de cantos redondos, no sentido da corrida (reta de baixo para +x, curvas à esquerda) */
function roundedRect(CX: number, CZ: number, A: number, B: number, RC: number): [number, number][] {
  const BX = A - RC, BZ = B - RC, pts: [number, number][] = [];
  const line = (x0: number, z0: number, x1: number, z1: number) => { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0))); for (let i = 0; i < n; i++) pts.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]); };
  const arc = (cx: number, cz: number, a0: number, a1: number) => { const n = Math.max(2, Math.round(Math.abs(a1 - a0) * RC)); for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + Math.cos(a) * RC, cz + Math.sin(a) * RC]); } };
  const Q = Math.PI / 2;
  line(CX - BX, CZ + B, CX + BX, CZ + B); arc(CX + BX, CZ + BZ, Q, 0);
  line(CX + A, CZ + BZ, CX + A, CZ - BZ); arc(CX + BX, CZ - BZ, 0, -Q);
  line(CX + BX, CZ - B, CX - BX, CZ - B); arc(CX - BX, CZ - BZ, -Q, -Math.PI);
  line(CX - A, CZ - BZ, CX - A, CZ + BZ); arc(CX - BX, CZ + BZ, Math.PI, Q);
  return pts;
}

interface Theme {
  /** muro: concreto (com alambrado do lado de fora das curvas) ou pneus e fardos de feno */
  wall: 'concrete' | 'tires';
  /** muro alto (com alambrado) no lado de fora; o de dentro é baixo */
  outerTall: boolean;
  dirt: boolean;
  /** trechos com arquibancada: [s de, s até, lado (+1 direita / -1 esquerda), fileiras] */
  stands: [number, number, number, number][];
  trees: number;
}

function build(w: World, seed: number, C: Circuit, T: Theme): GenResult {
  const k = new Kit(w, seed), R = k.R, H = k.H, hw = C.hw;
  const I = (x: number, z: number) => x + SX * z;
  const L = new Float32Array(SX * SZ), S = new Float32Array(SX * SZ), D = new Float32Array(SX * SZ);
  // ---------- relevo: piso liso por cima, blocos logo abaixo; fora da pista, morrinhos (na terra) ----------
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const r = C.locate(x + 0.5, z + 0.5), i = I(x, z);
    L[i] = r.lat; S[i] = r.s; D[i] = Math.sqrt(r.d2);
    let h = GY;
    if (Math.abs(r.lat) <= hw + 1 && r.d2 < (hw + 2) ** 2) h = Math.floor(C.surfH(x + 0.5, z + 0.5, r.s)) - 1;
    else if (D[i] <= hw + 8) {
      const p = C.point(r.s, Math.sign(r.lat) * hw);
      h = Math.round(C.surfH(p[0], p[1], r.s)) - 1;
    } else if (T.dirt) h += Math.round(Math.max(0, noise2(x * 0.035, z * 0.035, seed) - 0.45) * 14 * Math.min(1, (D[i] - hw - 8) / 14));
    H[i] = h;
  }
  const mudAt = (x: number, z: number) => (C.mud ? C.mud(x + 0.5, z + 0.5) : 0);
  k.fillTerrain((x, y, z, d) => {
    const i = I(x, z), lat = Math.abs(L[i]);
    if (d === 0) {
      if (lat <= hw + 1 && D[i] < hw + 2) return T.dirt ? (mudAt(x, z) > 0.15 ? M.MUD : M.DIRT) : M.ASPHALT;
      if (lat <= hw + 6 && D[i] < hw + 7) return T.dirt ? M.DIRT : M.CONCRETE;
      return (k.hash(x >> 2, z >> 2, 3) < 0.5) ? M.GRASS : M.GRASS2;
    }
    return d < 3 ? M.DIRT : M.STONE;
  });

  // ---------- muros ----------
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const i = I(x, z), lat = L[i], al = Math.abs(lat);
    if (al < hw + 1 || al >= hw + 3 || D[i] >= hw + 3.5) continue;
    // não fecha o cruzamento: só tem muro se nenhum trecho de pista passa perto
    const gy = H[i] + 1, a = S[i];
    const outer = (C.curvAt(a) >= 0 ? lat > 0 : lat < 0) || C.turnAt(a) < 0.1 && lat > 0;
    k.newGrp();
    if (T.wall === 'concrete') {
      const tall = T.outerTall && outer ? 4 : 2;
      for (let y = gy; y < gy + tall; y++) k.set(x, y, z, y === gy + tall - 1 ? M.WHITE : y === gy ? ((Math.floor(a / 6) & 1) ? M.CAR_BLUE : M.CONCRETE) : M.CONCRETE);
      if (tall === 4 && al >= hw + 2) {
        const post = (Math.floor(a) % 5) === 0;
        for (let y = gy + 4; y < gy + 10; y++) if (post || y === gy + 6 || y === gy + 9) k.set(x, y, z, post ? M.METAL_DARK : M.CABLE);
      }
    } else {
      // pilhas de pneus e, de vez em quando, fardos de feno
      const hay = (Math.floor(a / 9) % 4) === 0;
      for (let y = gy; y < gy + 2; y++) k.set(x, y, z, hay ? M.HAY : ((x + z + y) % 3 === 0 ? M.CAR_RED : M.RUBBER));
    }
  }

  // ---------- arquibancadas ----------
  const seatC = [M.CAR_BLUE, M.CAR_RED, M.CAR_YELLOW, M.CAR_MINT, M.WHITE];
  for (const [s0, s1, side, rows] of T.stands) {
    for (let s = s0; s <= s1; s += 0.5) {
      k.newGrp();
      for (let row = 0; row < rows; row++) for (const dd of [0, 0.5, 1, 1.5]) {
        const p = C.point(s, side * (hw + 6 + row * 2 + dd));
        const x = Math.floor(p[0]), z = Math.floor(p[1]);
        if (x < 1 || z < 1 || x >= SX - 1 || z >= SZ - 1) continue;
        if (D[I(x, z)] < hw + 5) continue;   // não invade outro trecho
        const base = H[I(x, z)], top = GY + 1 + row;
        for (let y = base + 1; y <= top; y++) k.set(x, y, z, M.CONCRETE);
        if (dd === 0 && (Math.floor(s) % 3)) k.set(x, top + 1, z, seatC[(Math.floor(s / 18) + row) % seatC.length]);
      }
    }
  }
  // ---------- postes e árvores ----------
  for (let s = 10; s < C.lap; s += 52) {
    for (const side of [1, -1]) {
      const p = C.point(s, side * (hw + 5));
      const x = Math.round(p[0]), z = Math.round(p[1]);
      if (x < 3 || z < 3 || x > SX - 4 || z > SZ - 4 || D[I(x, z)] < hw + 4) continue;
      if (k.get(x, H[I(x, z)] + 1, z)) continue;
      k.lampPost(x, z, 14);
      break;
    }
  }
  for (let i = 0; i < T.trees; i++) {
    const x = 4 + ((R() * (SX - 8)) | 0), z = 4 + ((R() * (SZ - 8)) | 0);
    if (D[I(x, z)] < hw + 9 || k.get(x, H[I(x, z)] + 1, z)) continue;
    R() < 0.5 ? k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.6 + R() * 0.35) : k.pine(x, z, 0.6 + R() * 0.45);
  }
  // fardos soltos e pneus no meio da terra (para atropelar)
  if (T.dirt) for (let i = 0; i < 26; i++) {
    const x = 6 + ((R() * (SX - 12)) | 0), z = 6 + ((R() * (SZ - 12)) | 0);
    if (D[I(x, z)] < hw + 6 || D[I(x, z)] > hw + 20) continue;
    k.newGrp();
    const gy = H[I(x, z)] + 1;
    k.box(x, gy, z, x + 1, gy + 1, z + 2, M.HAY);
  }
  // ---------- piso liso para as rodas ----------
  const gh = new Int16Array(SX * SZ), gf = new Float32Array(SX * SZ);
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const i = I(x, z);
    gh[i] = H[i] + 1;
    const sh = Math.abs(L[i]) <= hw + 1 && D[i] < hw + 2 ? C.surfH(x + 0.5, z + 0.5, S[i]) : NaN;
    gf[i] = isNaN(sh) ? H[i] + 1 : sh;
  }
  const st = C.point(C.start - 40, 0);
  return k.result([st[0], GY + 9, st[1]], { center: [128, GY + 4, 128], vehicles: [], ground: { h: gh, f: gf }, circuit: C });
}

const opt = (o: Partial<CircuitOpts> & { hw: number; bank: number }): CircuitOpts => ({ gy: GY, start: 0, ...o });

// ---------- oval curto ----------
let CURTO: Circuit | null = null;
function curto() {
  if (!CURTO) {
    const A = 84, B = 56, RC = 46, BX = A - RC;
    CURTO = new Circuit(roundedRect(128, 128, A, B, RC), opt({ hw: 11, bank: 7, start: BX + 6, look: 'oval', laps: 10 }));
  }
  return CURTO;
}
export function generateShort(w: World, seed = 11): GenResult {
  const C = curto(), BX = 84 - 46, BZ = 56 - 46;
  return build(w, seed, C, {
    wall: 'concrete', outerTall: true, dirt: false, trees: 60,
    stands: [[2, 2 * BX - 2, 1, 12], [2 * BX + 46 * Math.PI / 2 + 2 * BZ + 46 * Math.PI / 2 + 2, 4 * BX + 2 * BZ + 46 * Math.PI - 2, 1, 10]],
  });
}

// ---------- terra ----------
let TERRA: Circuit | null = null;
function terra() {
  if (!TERRA) {
    const ctrl: [number, number][] = [[46, 206], [96, 218], [140, 196], [186, 216], [222, 182], [204, 132], [226, 82], [190, 38], [140, 62], [96, 32], [44, 48], [66, 100], [32, 150]];
    TERRA = new Circuit(spline(ctrl, 30), opt({
      hw: 9, bank: 2.5, look: 'dirt', grip: 0.72, laps: 5,
      bump: (x, z) => (noise2(x * 0.09, z * 0.09, 4) - 0.5) * 0.9 + (noise2(x * 0.3, z * 0.3, 8) - 0.5) * 0.25,
      mud: (x, z) => Math.max(0, noise2(x * 0.045, z * 0.045, 21) - 0.62) * 4,
    }));
    TERRA.start = TERRA.param(70, 212);
  }
  return TERRA;
}
export function generateDirt(w: World, seed = 13): GenResult {
  const C = terra();
  return build(w, seed, C, { wall: 'tires', outerTall: false, dirt: true, trees: 140, stands: [[C.start - 50, C.start + 10, 1, 6]] });
}

// ---------- oito ----------
let OITO: Circuit | null = null;
function oito() {
  if (!OITO) {
    const pts: [number, number][] = [], a = 106, n = 900;
    for (let i = 0; i < n; i++) {
      const t = i / n * Math.PI * 2, d = 1 + Math.sin(t) ** 2;
      pts.push([128 + 1.5 * a * Math.sin(t) * Math.cos(t) / d, 128 + a * Math.cos(t) / d]);
    }
    OITO = new Circuit(pts, opt({ hw: 10, bank: 3, look: 'asphalt', laps: 8 }));
    const t = 2.15, d = 1 + Math.sin(t) ** 2;
    OITO.start = OITO.param(128 + 1.5 * a * Math.sin(t) * Math.cos(t) / d, 128 + a * Math.cos(t) / d);
  }
  return OITO;
}
export function generateEight(w: World, seed = 17): GenResult {
  const C = oito();
  return build(w, seed, C, { wall: 'concrete', outerTall: true, dirt: false, trees: 90, stands: [[C.start - 30, C.start + 20, -1, 8], [C.start + C.lap / 2 - 30, C.start + C.lap / 2 + 20, -1, 8]] });
}
