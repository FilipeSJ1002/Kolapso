// Ponte vermelha: uma ponte pênsil enorme ligando dois promontórios por cima de um estreito de mar fundo.
// Torres com pórticos escalonados, cabos principais em parábola, pendurais, treliça de rigidez, pista
// com carros e postes; ilhota com farolzinho, enseada com praia, marina com barquinhos e uma vila no morro.
//
// Escala deste mapa: 1 voxel ≈ 1 metro (carros de 5 voxels). Os pedaços do tabuleiro ficam em grupos
// alternados que só se seguram pelos pendurais: quando um cabo principal arrebenta (vigia em bridge.ts),
// o tabuleiro cai de verdade.
import { SX, SZ } from './config';
import { M } from './materials';
import { fbm2, noise2, noise3 } from './noise';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit, sstep } from './genkit';
import type { BoatRoute } from './boats';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';

/** Medidas da ponte (o vigia da ponte e os barcos usam também). */
export const BR = {
  WL: 24,                 // topo da água
  ZC: 128,                // eixo da ponte (ela corre ao longo de x)
  DECK: 55,               // y da laje (asfalto); carros em cima
  TW: 72, TE: 184,        // centro das torres
  TOP: 110,               // topo das pernas das torres
  SADDLE: 115,            // o cabo passa por cima da sela
  XW: 40, XE: 216,        // o tabuleiro vai de XW a XE
  AW: 22, AE: 234,        // os cabos entram nas ancoragens
  YA: 66,                 // altura onde o cabo entra na ancoragem
  MID: 60,                // base do cabo no meio do vão central
};

/** Um trecho de cabo principal: colunas (por x) com os voxels do cabo e dos pendurais pendurados nele. */
export interface CableRun { side: number; span: number; x0: number; x1: number; cols: number[][]; hang: number[][] }
/** Torre: para cada perna, os voxels de cada nível (de baixo para cima), para saber quando foi cortada. */
export interface TowerInfo { x: number; y0: number; legs: number[][][] }
export interface BridgeInfo { runs: CableRun[]; towers: TowerInfo[] }

/** Grupos reservados (os objetos comuns também usam 1..62, mas nenhum encosta na ponte). */
export const G_TOWER = [58, 59], G_SEG = [60, 61];

export function generateBridge(w: World, seed = 7): GenResult {
  const k = new Kit(w, seed);
  const R = k.R, H = k.H;
  const { WL, ZC, DECK, TW, TE, TOP, SADDLE, XW, XE, AW, AE, YA, MID } = BR;
  const so = seed === 7 ? 0 : (seed % 89) * 2.3;
  const idx = (x: number, y: number, z: number) => x + SX * z + SX * SZ * y;
  const gs = (z: number, c: number, s: number) => Math.exp(-((z - c) / s) * ((z - c) / s));

  // ---------- litoral ----------
  // oeste: promontório na ponte, enseada com praia ao norte; leste: marina ao sul, morro com vila ao norte
  const coastW = (z: number) => {
    let c = 41 + 7 * gs(z, ZC, 30) - 18 * gs(z, 44, 22) - 10 * gs(z, 214, 20) + (fbm2(z * 0.035 + so, 3.1, 3, 41) - 0.5) * 12;
    if (Math.abs(z - ZC) < 24) c = Math.max(c, XW + 5);
    return c;
  };
  const coastE = (z: number) => {
    let c = 209 - 7 * gs(z, ZC, 30) + 24 * gs(z, 203, 20) + 6 * gs(z, 38, 18) + (fbm2(z * 0.035 - so, 7.7, 3, 43) - 0.5) * 12;
    if (Math.abs(z - ZC) < 24) c = Math.min(c, XE - 5);
    return c;
  };
  const CW = new Float32Array(SZ), CE = new Float32Array(SZ);
  for (let z = 0; z < SZ; z++) { CW[z] = coastW(z); CE[z] = coastE(z); }
  /** quanto (x,z) está para dentro da terra (negativo: mar) */
  const inland = (x: number, z: number) => Math.max(CW[z] - x, x - CE[z]);
  const beach = (x: number, z: number) => (x < 128 ? gs(z, 44, 16) : 0);
  const marina = (x: number, z: number) => (x > 128 ? gs(z, 203, 17) * (1 - sstep(236, 248, x)) : 0);

  // ---------- altura ----------
  const ISLE = { x: 66, z: 34, r: 8 };
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const L = inland(x, z);
    let y: number;
    if (L >= 0) {
      const back = x < 128 ? CW[z] - x : x - CE[z];
      let top = 57 + (fbm2(x * 0.02 + so, z * 0.02 - so, 4, 47) - 0.5) * 18 + Math.min(12, back * 0.3);
      // corredor da estrada no nível do tabuleiro
      top += (DECK - top) * (1 - sstep(13, 30, Math.abs(z - ZC)));
      const mf = marina(x, z);
      top += (WL + 3 - top) * sstep(0.25, 0.6, mf);
      const bf = beach(x, z);
      // falésia íngreme; na enseada vira praia em rampa; na marina, cais reto
      let cw = 3 + noise2(x * 0.05, z * 0.05, 52) * 5;
      cw += (36 - cw) * bf;
      if (mf > 0.4) cw = 1;
      y = WL + 1 + (top - WL - 1) * sstep(0, cw, L);
      if (bf > 0.3 && L < 30) y = Math.min(y, WL + 1 + L * 0.5);
    } else {
      const d = -L;
      y = WL - 2 - Math.min(15, 1.5 + d * 0.42) + (fbm2(x * 0.04, z * 0.04, 3, 49) - 0.5) * 5;
    }
    // ilhota
    const di = Math.hypot(x - ISLE.x, z - ISLE.z) + (noise2(x * 0.15, z * 0.15, 61) - 0.5) * 4;
    if (di < ISLE.r + 9) y = Math.max(y, WL - 3 + (WL + 6 - (WL - 3)) * (1 - sstep(ISLE.r - 3, ISLE.r + 9, di)));
    H[x + SX * z] = Math.max(4, Math.round(y));
  }

  // ---------- camadas (diorama: estratos coloridos nas falésias) ----------
  k.grp = 0;
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const top = H[x + SX * z];
    const land = top > WL;
    const warp = (noise2(x * 0.03, z * 0.03, 5) - 0.5) * 6 + (noise2(x * 0.11, z * 0.11, 6) - 0.5) * 2;
    const bf = beach(x, z), sandy = !land || (bf > 0.25 && top <= WL + 5) || (top <= WL + 2);
    const meadow = fbm2(x * 0.04, z * 0.04, 3, 9);
    for (let y = 0; y <= top; y++) {
      const d = top - y, yw = y + warp;
      let m: number;
      if (y <= 2) m = M.BEDROCK;
      else if (!land && d < 2) m = noise2(x * 0.09, z * 0.09, 71) > 0.62 ? M.GRAVEL : M.SAND;
      else if (sandy && d < 4) m = M.SAND;
      else if (d === 0) m = meadow > 0.52 ? M.GRASS2 : M.GRASS;
      else if (d < 3 && land) m = M.TOPSOIL;
      else if (yw > 50) m = M.DIRT;
      else if (yw > 43) m = M.STRATA_RUST;
      else if (yw > 36) m = M.STONE;
      else if (yw > 31) m = M.STRATA_CREAM;
      else if (yw > 24) m = M.STONE;
      else if (yw > 14) m = M.DEEPSTONE;
      else m = M.STONE;
      if ((m === M.STONE || m === M.DEEPSTONE) && noise3(x * 0.08, y * 0.08, z * 0.08, 21) > 0.74) m = M.STRATA_PINK;
      k.set(x, y, z, m);
    }
    for (let y = top + 1; y <= WL; y++) k.water(x, y, z);
  }

  // ---------- pedras no mar (pilares de rocha perto da falésia oeste) ----------
  const stack = (cx: number, cz: number, r: number, hgt: number) => {
    k.grp = 0;
    const base = k.h(cx, cz);
    for (let y = base - 1; y <= WL + hgt; y++) {
      const t = (y - base) / (WL + hgt - base);
      const rr = r * (1 - t * 0.45);
      for (let dz = -r - 1; dz <= r + 1; dz++) for (let dx = -r - 1; dx <= r + 1; dx++) {
        const d = Math.hypot(dx, dz) + (noise3((cx + dx) * 0.3, y * 0.2, (cz + dz) * 0.3, 77) - 0.5) * 2.2;
        if (d > rr) continue;
        const m = y > WL + hgt - 2 ? M.GRASS2 : noise3((cx + dx) * 0.2, y * 0.25, (cz + dz) * 0.2, 78) > 0.6 ? M.STRATA_RUST : M.STONE;
        k.set(cx + dx, y, cz + dz, m);
      }
    }
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const i = cx + dx + SX * (cz + dz);
      if (cx + dx >= 0 && cz + dz >= 0 && cx + dx < SX && cz + dz < SZ) for (let y = WL + hgt; y > 0; y--) if (k.get(cx + dx, y, cz + dz) && k.get(cx + dx, y, cz + dz) !== M.WATER) { H[i] = Math.max(H[i], y); break; }
    }
  };
  stack(Math.round(CW[78] + 13), 78, 5, 16);
  stack(Math.round(CW[92] + 9), 92, 3, 9);
  stack(Math.round(CW[176] + 11), 176, 4, 12);

  // ---------- estrada em terra ----------
  const road = (x0: number, x1: number) => {
    k.grp = 0;
    for (let x = x0; x <= x1; x++) for (let dz = -13; dz <= 13; dz++) {
      const z = ZC + dz, a = Math.abs(dz);
      const top = DECK;
      // aterro/corte até o nível da estrada
      for (let y = Math.min(H[x + SX * z], top) - 6; y <= Math.max(H[x + SX * z], top + 8); y++) {
        if (y > top) { if (k.get(x, y, z) !== M.WATER) k.set(x, y, z, 0); continue; }
        if (y < 3) continue;
        if (y === top) {
          let m = a <= 9 ? M.ASPHALT : a <= 11 ? M.SIDEWALK : M.GRAVEL;
          if (a === 5 && x % 6 < 3) m = M.ROADLINE;
          if (dz === 0) m = M.ROADLINE;
          k.set(x, y, z, m);
        } else if (k.get(x, y, z) === 0 || k.get(x, y, z) === M.WATER) k.set(x, y, z, y > top - 3 ? M.GRAVEL : M.STONE);
      }
      H[x + SX * z] = top;
    }
  };
  road(0, XW);
  road(XE, SX - 1);

  // ---------- ancoragens (blocos de pedra onde os cabos entram; a estrada passa por baixo num arco) ----------
  const anchorage = (x0: number, x1: number) => {
    k.grp = 0;
    for (let x = x0; x <= x1; x++) for (let dz = -20; dz <= 20; dz++) {
      const z = ZC + dz, a = Math.abs(dz);
      const edge = x === x0 || x === x1 || a === 20;
      const step = Math.min(x - x0, x1 - x, 20 - a);
      const topY = YA + Math.min(2, step >> 1);
      for (let y = Math.min(k.h(x, z), DECK) - 4; y <= topY; y++) {
        // arco da estrada
        const archTop = DECK + 6 + Math.round(2.5 * Math.sqrt(Math.max(0, 1 - (dz / 11) * (dz / 11))));
        if (a <= 10 && y > DECK && y <= archTop) continue;
        if (y <= DECK && a <= 11) continue; // a estrada continua por baixo
        const band = (y - YA) % 4 === 0;
        k.set(x, y, z, edge ? (band ? M.CONCRETE_DARK : M.STONEBRICK) : M.CONCRETE);
      }
      H[x + SX * z] = Math.max(H[x + SX * z], a <= 11 ? DECK : topY);
    }
  };
  anchorage(10, 26);
  anchorage(230, 246);

  // ---------- tabuleiro: pedaços em grupos alternados ----------
  const B = [XW, 52, 64, 81, 97, 113, 129, 144, 160, 176, 193, 205, XE + 1];
  const segOf = (x: number) => { for (let i = 0; i < B.length - 1; i++) if (x < B[i + 1]) return i; return B.length - 2; };
  const segGrp = (x: number) => G_SEG[segOf(x) & 1];
  const pz = (dz: number) => ZC + dz;
  for (let x = XW; x <= XE; x++) {
    k.grp = segGrp(x);
    const u = ((x % 8) + 8) % 8, panel = Math.floor(x / 8);
    for (let dz = -12; dz <= 12; dz++) {
      const a = Math.abs(dz), z = pz(dz);
      // laje
      let m = a <= 9 ? M.DECK : a <= 11 ? M.CONCRETE : M.BRIDGE;
      if (a === 5 && x % 6 < 3) m = M.DECK_LINE;
      if (dz === 0) m = M.DECK_YELLOW;
      k.set(x, DECK, z, m);
      if (a === 10 || a === 11) k.set(x, DECK + 1, z, M.CONCRETE); // calçada elevada
      // vigas de piso e longarinas por baixo da laje
      if (u === 0 && a <= 11) k.box(x, DECK - 2, z, x, DECK - 1, z, M.BRIDGE_DARK);
      if (a === 4 || a === 8) k.set(x, DECK - 1, z, M.BRIDGE_DARK);
    }
    // guarda-corpo
    for (const s of [-1, 1]) {
      const z = pz(12 * s);
      if (x % 2 === 0) k.box(x, DECK + 1, z, x, DECK + 2, z, M.BRIDGE);
      k.set(x, DECK + 3, z, M.BRIDGE);
      // treliça lateral (Warren): banzos, montantes e diagonais em zigue-zague
      k.set(x, DECK - 1, z, M.BRIDGE);
      k.set(x, DECK - 7, z, M.BRIDGE);
      if (u === 0) k.box(x, DECK - 7, z, x, DECK - 1, z, M.BRIDGE);
      const t = panel % 2 ? u / 8 : 1 - u / 8, t2 = panel % 2 ? (u + 1) / 8 : 1 - (u + 1) / 8;
      const ya = DECK - 7 + Math.round(6 * t), yb = DECK - 7 + Math.round(6 * t2);
      k.box(x, Math.min(ya, yb), z, x, Math.max(ya, yb), z, M.BRIDGE);
    }
    // contraventamento em X por baixo
    for (const sg of [-1, 1]) {
      const za = Math.round(-12 + 24 * (u / 8)) * sg, zb = Math.round(-12 + 24 * ((u + 1) / 8)) * sg;
      for (let dz = Math.min(za, zb); dz <= Math.max(za, zb); dz++) if (Math.abs(dz) <= 12) k.set(x, DECK - 7, pz(dz), M.BRIDGE_DARK);
    }
  }

  // ---------- torres ----------
  const towers: { x: number; y0: number; legs: number[][][] }[] = [];
  const hxOf = (y: number) => (y < 66 ? 4 : y < 88 ? 3 : 2);
  const zoOf = (y: number) => (y < 66 ? 18 : y < 88 ? 17 : 16);
  const portal = (Tx: number, y0: number, y1: number, arch: number) => {
    for (let y = y0; y <= y1; y++) {
      const hx = hxOf(y);
      for (let dz = -12; dz <= 12; dz++) {
        const under = y0 + Math.round(arch * (1 - (dz / 12) * (dz / 12)));
        if (y < under) continue;
        for (let x = Tx - hx; x <= Tx + hx; x++) k.set(x, y, pz(dz), (y === y1 || y === under) ? M.BRIDGE_DARK : M.BRIDGE);
      }
    }
  };
  [TW, TE].forEach((Tx, ti) => {
    // base de concreto (pilar com proa arredondada), do fundo até um pouco acima da água
    k.grp = 0;
    for (let dz = -26; dz <= 26; dz++) for (let dx = -10; dx <= 10; dx++) {
      const qx = Math.max(0, Math.abs(dx) - 1), qz = Math.max(0, Math.abs(dz) - 17);
      if (Math.hypot(qx, qz) > 9) continue;
      const x = Tx + dx, z = pz(dz);
      for (let y = Math.max(3, k.h(x, z) - 2); y <= WL + 3; y++) k.set(x, y, z, y >= WL - 1 && y <= WL + 1 ? M.CONCRETE_DARK : M.CONCRETE);
    }
    k.grp = G_TOWER[ti];
    const y0 = WL + 4;
    const legs: number[][][] = [[], []];
    for (let y = y0; y <= TOP; y++) {
      const hx = hxOf(y), zo = zoOf(y);
      const ledge = y === 65 || y === 87;
      [-1, 1].forEach((s, li) => {
        const lv: number[] = [];
        for (let a = 13; a <= zo + (ledge ? 1 : 0); a++) for (let x = Tx - hx - (ledge ? 1 : 0); x <= Tx + hx + (ledge ? 1 : 0); x++) {
          const z = pz(a * s);
          // caneluras: sulcos verticais nas faces de fora (dão o ar art déco)
          const faceX = x === Tx - hx || x === Tx + hx, faceZ = a === zo;
          if (!ledge && ((faceX && (a - 13) % 2 === 1 && a < zo) || (faceZ && (x - Tx) % 2 !== 0 && Math.abs(x - Tx) < hx))) continue;
          k.set(x, y, z, ledge ? M.BRIDGE_DARK : M.BRIDGE);
          lv.push(idx(x, y, z));
        }
        legs[li].push(lv);
      });
    }
    // pórticos: um abaixo da laje (segura a treliça), três em cima, o de cima junto da sela
    portal(Tx, 33, 36, 1.5);
    portal(Tx, DECK - 11, DECK - 8, 1);
    portal(Tx, 74, 78, 2.5);
    portal(Tx, 94, 98, 2.5);
    portal(Tx, TOP - 5, TOP, 2);
    // sela do cabo
    for (let y = TOP + 1; y <= TOP + 4; y++) for (const s of [-1, 1]) for (let a = 11; a <= 17; a++) for (let x = Tx - 3; x <= Tx + 3; x++)
      k.set(x, y, pz(a * s), y === TOP + 4 || a === 11 || a === 17 || Math.abs(x - Tx) === 3 ? M.BRIDGE_DARK : M.BRIDGE);
    // luzes de aviso para aviões
    for (const s of [-1, 1]) { k.set(Tx - 3, TOP + 5, pz(17 * s), M.LAMP_RED); k.set(Tx + 3, TOP + 5, pz(17 * s), M.LAMP_RED); }
    towers.push({ x: Tx, y0, legs });
  });

  // ---------- cabos principais (grupo 0: seguram tudo o que encosta) ----------
  const XC = (TW + TE) / 2, HALF = (TE - TW) / 2 - 3;
  const cableY = (x: number) => {
    x = Math.max(AW, Math.min(AE, x));
    if (x >= TW + 3 && x <= TE - 3) { const t = (x - XC) / HALF; return MID + (SADDLE - MID) * t * t; }
    if (x <= TW - 3) { const t = (x - AW) / (TW - 3 - AW); return YA + (SADDLE - YA) * t - 12 * t * (1 - t); }
    if (x >= TE + 3) { const t = (AE - x) / (AE - TE - 3); return YA + (SADDLE - YA) * t - 12 * t * (1 - t); }
    return SADDLE; // em cima da sela
  };
  const runs: CableRun[] = [];
  const spans: [number, number][] = [[AW, TW - 1], [TW, TE], [TE + 1, AE]];
  for (const [side, s] of [[0, -1], [1, 1]] as const) {
    let pLo = -1, pHi = -1;
    spans.forEach(([x0, x1], span) => {
      const run: CableRun = { side, span, x0, x1, cols: [], hang: [] };
      k.grp = 0;
      for (let x = x0; x <= x1; x++) {
        const ya = cableY(x - 0.5), yb = cableY(x + 0.5);
        let lo = Math.floor(Math.min(ya, yb)), hi = Math.floor(Math.max(ya, yb)) + 1;
        // coluna encosta na anterior (o cabo é contínuo, mesmo onde desce íngreme da sela)
        if (pHi >= 0) { if (lo > pHi) lo = pHi; if (hi < pLo) hi = pLo; }
        pLo = lo; pHi = hi;
        const col: number[] = [];
        for (let y = lo; y <= hi; y++) for (const a of [12, 13]) {
          const z = pz(a * s);
          k.set(x, y, z, M.CABLE);
          col.push(idx(x, y, z));
        }
        run.cols.push(col);
        run.hang.push([]);
      }
      runs.push(run);
    });
  }
  // pendurais: do guarda-corpo até o cabo, a cada 4 voxels (no grupo do pedaço de tabuleiro)
  for (let x = XW + 2; x <= XE - 2; x++) {
    if (x % 4 !== 0 || Math.abs(x - TW) <= 5 || Math.abs(x - TE) <= 5) continue;
    k.grp = segGrp(x);
    for (const run of runs) {
      if (x < run.x0 || x > run.x1) continue;
      const z = pz(12 * (run.side ? 1 : -1));
      const col = run.cols[x - run.x0];
      let low = 1e9; for (const i of col) low = Math.min(low, Math.floor(i / (SX * SZ)));
      const hang: number[] = [];
      for (let y = DECK + 1; y < low; y++) { k.set(x, y, z, M.CABLE); hang.push(idx(x, y, z)); }
      run.hang[x - run.x0] = hang;
    }
  }

  // ---------- postes na ponte ----------
  const bridgeLamps: [number, number, number][] = [];
  for (let x = XW + 8; x <= XE - 4; x += 16) {
    if (Math.abs(x - TW) <= 6 || Math.abs(x - TE) <= 6) continue;
    k.grp = segGrp(x);
    for (const s of [-1, 1]) {
      const z = pz(11 * s);
      k.box(x, DECK + 2, z, x, DECK + 6, z, M.METAL_DARK);
      k.set(x, DECK + 7, z, M.LAMP);
      k.set(x, DECK + 8, z, M.METAL_DARK);
      bridgeLamps.push([x + .5, DECK + 7.5, z + .5]);
    }
  }
  bridgeLamps.sort((a, b) => Math.abs(a[0] - XC) - Math.abs(b[0] - XC));
  k.lamps.push(...bridgeLamps);

  // ---------- carros na ponte (cada um dentro de um pedaço do tabuleiro) ----------
  const LANES = [-8, -3, 3, 8];
  const vehicles: VehSpawn[] = [];
  const PAINTS = [0xf2f2ef, 0xb9bec4, 0x2a2c30, 0x5b6068, 0x1f2f52, 0xa82a22, 0x2f4a3a, 0xc8b89a, 0x31507e, 0xe9eae6];
  const KINDS: VKind[] = ['sedan', 'sedan', 'hatch', 'suv', 'suv', 'van', 'pickup', 'taxi'];
  /** veículo parado numa pista (x0 = começo, ocupa len) — pista sul vai para +x, norte para -x */
  const veh = (x0: number, dzc: number, kind: VKind, len: number) => {
    const dirF = dzc > 0 ? 1 : -1;
    vehicles.push({ kind, x: x0 + len / 2, z: pz(dzc) + .5, y: DECK + 1, yaw: (dirF > 0 ? 0 : Math.PI) + (R() - .5) * 0.04, paint: kind === 'taxi' ? undefined : PAINTS[(R() * PAINTS.length) | 0] });
  };
  {
    const fits = (x0: number, len: number) => segOf(x0) === segOf(x0 + len - 1) && x0 > XW + 2 && x0 + len < XE - 2;
    const spots: [number, number][] = [];
    for (let x = XW + 6; x < XE - 10; x += 7) for (const dz of LANES) if (R() < 0.17) spots.push([x + ((R() * 3) | 0), dz]);
    const free = new Map<number, number>();   // onde cada pista fica livre de novo
    let bus1 = false, van1 = false;
    for (const [x, dz] of spots) {
      if (x < (free.get(dz) ?? -1e9)) continue;
      let kind: VKind = KINDS[(R() * KINDS.length) | 0], len = 10;
      if (!bus1 && x > 100 && x < 150 && fits(x, 23)) { kind = 'bus'; len = 23; bus1 = true; }
      else if (!van1 && x > 150) { kind = 'van'; van1 = true; }
      if (!fits(x, len)) continue;
      veh(x, dz, kind, len);
      free.set(dz, x + len + 2);
    }
  }

  // ---------- ilhota com farolzinho ----------
  {
    k.newGrp();
    const gy = k.h(ISLE.x, ISLE.z);
    for (let y = gy + 1; y <= gy + 17; y++) {
      const r = y > gy + 14 ? 2.2 : 3.2 - (y - gy) * 0.04;
      const m = y > gy + 14 ? M.GLASS : Math.floor((y - gy - 1) / 4) % 2 ? M.ROOF_RED : M.WHITE;
      for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) if (Math.hypot(dx, dz) <= r) k.set(ISLE.x + dx, y, ISLE.z + dz, m);
    }
    k.box(ISLE.x - 4, gy + 14, ISLE.z - 4, ISLE.x + 4, gy + 14, ISLE.z + 4, (x, y, z) => Math.hypot(x - ISLE.x, z - ISLE.z) <= 4.2 ? M.METAL_DARK : 0);
    k.box(ISLE.x, gy + 15, ISLE.z, ISLE.x, gy + 16, ISLE.z, M.LAMP);
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (Math.hypot(dx, dz) <= 3) k.set(ISLE.x + dx, gy + 18, ISLE.z + dz, M.ROOF_RED);
    k.set(ISLE.x, gy + 19, ISLE.z, M.ROOF_RED);
    k.lamps.push([ISLE.x + .5, gy + 15.5, ISLE.z + .5]);
  }

  // ---------- casinhas ----------
  const house = (x0: number, z0: number, wdt: number, dep: number, wall: number, roof: number, roof2: number) => {
    k.newGrp();
    let gy = 999; for (let z = z0; z < z0 + dep; z++) for (let x = x0; x < x0 + wdt; x++) gy = Math.min(gy, k.h(x, z));
    let gmax = 0; for (let z = z0; z < z0 + dep; z++) for (let x = x0; x < x0 + wdt; x++) gmax = Math.max(gmax, k.h(x, z));
    if (gmax - gy > 4) return false;
    const hgt = 5;
    for (let z = z0; z < z0 + dep; z++) for (let x = x0; x < x0 + wdt; x++) {
      for (let y = gy - 3; y <= gy; y++) k.set(x, y, z, M.STONEBRICK);
      for (let y = gy + 1; y < k.h(x, z) + 2; y++) k.set(x, y, z, 0);
      const edge = x === x0 || x === x0 + wdt - 1 || z === z0 || z === z0 + dep - 1;
      for (let y = gy + 1; y <= gy + hgt; y++) {
        if (!edge) { k.set(x, y, z, 0); continue; }
        const corner = (x === x0 || x === x0 + wdt - 1) && (z === z0 || z === z0 + dep - 1);
        const win = !corner && y >= gy + 2 && y <= gy + 3 && ((x - x0) % 3 === 1 || (z - z0) % 3 === 1);
        k.set(x, y, z, corner ? M.WOOD_DARK : win ? M.GLASS : wall);
      }
    }
    // porta
    k.box(x0 + (wdt >> 1), gy + 1, z0, x0 + (wdt >> 1), gy + 2, z0, M.WOOD_DARK);
    // telhado de duas águas ao longo de x
    const rise = (dep >> 1) + 1;
    for (let r = 0; r <= rise; r++) for (let x = x0 - 1; x <= x0 + wdt; x++) {
      const y = gy + hgt + 1 + r;
      for (const z of [z0 - 1 + r, z0 + dep - r]) if (z >= z0 - 1 && z <= z0 + dep) k.set(x, y, z, (x + r) % 2 ? roof : roof2);
      if (x === x0 || x === x0 + wdt - 1) for (let z = z0 + r; z < z0 + dep - r; z++) k.set(x, y, z, wall);
    }
    k.box(x0 + wdt - 2, gy + hgt + 2, z0 + 1, x0 + wdt - 2, gy + hgt + rise + 2, z0 + 1, M.BRICK);
    return true;
  };
  // vila no morro leste (norte da estrada)
  {
    const walls = [M.PLASTER_W, M.PLASTER_PEACH, M.PLASTER_YELLOW, M.PLASTER_MINT, M.PLASTER_BLUE, M.PLASTER_LAV];
    const roofs: [number, number][] = [[M.ROOF_RED, M.ROOF_RED2], [M.ROOF_TEAL, M.ROOF_TEAL2], [M.ROOF_BLUE, M.ROOF_BLUE2]];
    let n = 0;
    for (let t = 0; t < 60 && n < 7; t++) {
      const x = 216 + ((R() * 30) | 0), z = 44 + ((R() * 50) | 0);
      if (inland(x, z) < 6 || inland(x + 9, z + 8) < 6) continue;
      if (!k.free(x + 4, z + 4, 6)) continue;
      const rf = roofs[(R() * roofs.length) | 0];
      if (house(x, z, 9, 7, walls[(R() * walls.length) | 0], rf[0], rf[1])) n++;
    }
  }
  // café do mirante (oeste, norte da estrada) com estacionamento
  {
    const lot = (x0: number, z0: number, x1: number, z1: number) => {
      k.grp = 0;
      let gy = 0, cnt = 0; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { gy += k.h(x, z); cnt++; }
      gy = Math.round(gy / cnt);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        for (let y = gy - 4; y <= gy + 10; y++) k.set(x, y, z, y < gy ? M.GRAVEL : y === gy ? ((z - z0) % 6 === 0 && x % 2 ? M.ROADLINE : M.ASPHALT) : 0);
        k.H[x + SX * z] = gy;
      }
      return gy;
    };
    const gy = lot(12, 84, 34, 102);
    k.grp = 0;
    const parked: [number, number][] = [[14, 86], [22, 86], [30, 95]];
    for (const [x, z] of parked) {
      const kind = KINDS[(R() * KINDS.length) | 0];
      vehicles.push({ kind, x: x + 1.5, z: z + 4.5, y: gy + 1, yaw: (R() < 0.5 ? -1 : 1) * Math.PI / 2, paint: kind === 'taxi' ? undefined : PAINTS[(R() * PAINTS.length) | 0] });
    }
    house(3, 68, 10, 8, M.PLASTER_W, M.ROOF_TEAL, M.ROOF_TEAL2);
    k.lampPost(33, 103, 6);
  }

  // ---------- marina (leste, ao sul da ponte) ----------
  {
    k.grp = 0;
    // cais de pedra e trapiches de madeira entrando na água
    for (let z = 186; z <= 222; z++) {
      const cx = Math.round(CE[z]);
      for (let x = cx - 1; x <= cx + 1; x++) if (k.h(x, z) >= WL + 1 && k.h(x, z) <= WL + 4) k.box(x, WL - 3, z, x, k.h(x, z), z, M.STONEBRICK);
    }
    for (const zd of [192, 204, 216]) {
      k.newGrp();
      const xs = Math.round(CE[zd]) - 1;
      for (let x = xs - 18; x <= xs; x++) {
        k.box(x, WL + 2, zd - 1, x, WL + 2, zd + 1, M.PLANK);
        if (x % 4 === 0) for (const zz of [zd - 1, zd + 1]) for (let y = k.h(x, zz) + 1; y <= WL + 1; y++) k.set(x, y, zz, M.LOG);
      }
      // barquinhos amarrados (fazem parte do cenário: dá para afundar na marreta)
      for (const [bx, bz, paint] of [[xs - 8, zd + 4, M.HULL_RED], [xs - 15, zd - 5, M.WHITE]] as [number, number, number][]) {
        k.newGrp();
        for (let a = 0; a < 8; a++) for (let b = -1; b <= 1; b++) {
          const x = bx + a, z = bz + b;
          const narrow = (a === 0 || a === 7) && b !== 0;
          if (narrow) continue;
          k.set(x, WL, z, M.WOOD_DARK);
          k.set(x, WL + 1, z, b === 0 && a > 0 && a < 7 ? 0 : paint);
        }
        k.set(bx + 4, WL + 1, bz, M.PLANK);
        if (paint === M.WHITE) { for (let y = WL + 2; y <= WL + 10; y++) k.set(bx + 4, y, bz, M.WOOD_DARK); for (let y = WL + 3; y <= WL + 9; y++) for (let a = 1; a <= Math.min(3, (WL + 10 - y) >> 1); a++) k.set(bx + 4 - a, y, bz, M.SAIL); }
      }
    }
    house(238, 194, 10, 8, M.BRICK, M.ROOF_RED, M.ROOF_RED2);
    house(240, 210, 8, 7, M.PLASTER_YELLOW, M.ROOF_BLUE, M.ROOF_BLUE2);
    k.lampPost(232, 186, 6);
    k.lampPost(232, 220, 6);
  }

  // ---------- árvores e plantas ----------
  const nearRoad = (x: number, z: number) => Math.abs(z - ZC) < 17 || (x < 36 && z > 80 && z < 106);
  for (let t = 0; t < 900; t++) {
    const x = 4 + ((R() * (SX - 8)) | 0), z = 4 + ((R() * (SZ - 8)) | 0);
    const L = inland(x, z);
    if (L < 4 || nearRoad(x, z) || (x > 228 && x < 248 && Math.abs(z - ZC) < 24)) continue;
    if (marina(x, z) > 0.2) continue;
    if (!k.free(x, z, 2)) continue;
    const f = fbm2(x * 0.03, z * 0.03, 3, 91);
    if (f < 0.44 && R() < 0.75) continue;
    const r = R();
    if (r < 0.5) k.pine(x, z, 0.32 + R() * 0.14);
    else if (r < 0.8) k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.3 + R() * 0.1);
    else k.oak(x, z, M.LEAF_B, M.LEAF_AUTUMN, 0.28 + R() * 0.08);
  }
  k.plants(0.02);

  // ---------- algas no fundo ----------
  k.looseGrp();
  for (let t = 0; t < 1600; t++) {
    const x = (R() * SX) | 0, z = (R() * SZ) | 0;
    const gy = k.h(x, z);
    if (gy > WL - 4 || k.get(x, gy + 1, z) !== M.WATER) continue;
    if (noise2(x * 0.05, z * 0.05, 93) < 0.55) continue;
    const hgt = 2 + ((R() * Math.min(8, WL - gy - 2)) | 0);
    for (let y = gy + 1; y <= gy + hgt; y++) k.set(x, y, z, M.LEAF_B);
  }
  // (as algas ficam soltas: a água continua por cima; tirar a alga devolve água)
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) for (let y = H[x + SX * z] + 1; y <= WL; y++) if (!k.get(x, y, z)) k.water(x, y, z);

  // ---------- bichinhos ----------
  k.critters.push(
    { sp: 3, n: 3, box: [196, 184, 228, 224], homeR: 14, water: true, scale: 0.55 },
    { sp: 2, n: 4, box: [4, 60, 36, 92], homeR: 18, scale: 0.55 },
    { sp: 1, n: 4, box: [214, 18, 252, 46], homeR: 18, scale: 0.5 },
  );

  // ---------- rotas dos barcos (laços fechados; o cargueiro passa por baixo do vão central) ----------
  const ring = (cx: number, cz: number, rx: number, rz: number, n: number, rev = false): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) { const a = (rev ? -1 : 1) * (i / n) * Math.PI * 2; out.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); }
    return out;
  };
  const boats: BoatRoute[] = [
    { kind: 'cargo', path: [[150, 64], [153, 104], [151, 152], [143, 180], [126, 188], [109, 178], [105, 150], [106, 104], [109, 64], [117, 50], [130, 46], [143, 50]] },
    { kind: 'ferry', path: [[56, 207], [86, 199], [128, 197], [166, 200], [190, 208], [166, 217], [128, 220], [86, 217]] },
    { kind: 'sail', path: ring(ISLE.x, ISLE.z + 1, 25, 22, 10) },
    { kind: 'sail', path: ring(184, 62, 14, 21, 10, true), speed: 3.8 },
    { kind: 'fish', path: ring(78, 176, 15, 12, 9, true) },
    { kind: 'speed', path: ring(178, 174, 14, 13, 9) },
  ];

  const info: BridgeInfo = { runs, towers };
  return k.result([128, 92, 236], { center: [128, 62, 128], bridge: info, sea: WL, boats, vehicles });
}
