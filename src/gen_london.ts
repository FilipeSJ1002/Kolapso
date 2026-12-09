// Londres (Westminster): o Tâmisa correndo de norte a sul, a ponte de Westminster, o Palácio do Parlamento com o
// Big Ben (o relógio mostra a hora de verdade), a Torre Vitória e a torre central, o Westminster Hall, a praça do
// Parlamento com estátuas, Whitehall com o Cenotáfio, a Portcullis House e o prédio listrado do Norman Shaw, a Abadia
// de Westminster e, do outro lado do rio, a London Eye e o County Hall. Na rua: ônibus vermelhos de dois andares,
// táxis pretos, cabines telefônicas e caixas de correio. Embaixo da Bridge Street passa o metrô (o "tube").
// Tudo é quebrável; as torres e os prédios grandes vão para o vigia da cidade e desabam andar por andar.
import { SX, SY, SZ } from './config';
import { M } from './materials';
import { noise2, noise3 } from './noise';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit } from './genkit';
import { Builder, G_BUILD0, type Face, type BRec } from './citykit';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';
import type { BoatRoute } from './boats';

export const LON = {
  GY: 21,              // topo do asfalto (calçadas e pátios 1 acima)
  WL: 12,              // nível do Tâmisa
  RX0: 150, RX1: 206,  // água do rio (x, inclusive)
  BZ0: 107, BZ1: 128,  // ponte de Westminster (z, inclusive)
};

type Rect = [number, number, number, number]; // x0, x1, z0, z1 (inclusive)

export function generateLondon(w: World, seed = 7): GenResult {
  const k = new Kit(w, seed);
  k.grpLimit = G_BUILD0 - 1;
  const R = k.R, H = k.H;
  const { GY, WL, RX0, RX1, BZ0, BZ1 } = LON;
  const B0 = new Builder(k, GY);
  const pick = <T>(a: readonly T[]) => a[(R() * a.length) | 0];
  const mod = (a: number, n: number) => ((a % n) + n) % n;
  const set = (x: number, y: number, z: number, m: number) => k.set(x, y, z, m);
  const get = (x: number, y: number, z: number) => k.get(x, y, z);
  const inRect = (x: number, z: number, r: Rect, pad = 0) => x >= r[0] - pad && x <= r[1] + pad && z >= r[2] - pad && z <= r[3] + pad;
  /** linha de voxels (com espessura opcional) */
  const line = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: number, th = 0) => {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)) * 1.2));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = Math.round(x0 + (x1 - x0) * t), y = Math.round(y0 + (y1 - y0) * t), z = Math.round(z0 + (z1 - z0) * t);
      if (!th) { set(x, y, z, m); continue; }
      for (let a = -th; a <= th; a++) for (let b = -th; b <= th; b++) for (let c = -th; c <= th; c++) set(x + a, y + b, z + c, m);
    }
  };

  // ======================= chão: ruas, calçadas, gramados, rio =======================
  const ROADS: Rect[] = [
    [0, 147, 110, 125],    // Bridge Street (até o muro do rio; a ponte continua)
    [48, 63, 0, 109],      // Whitehall
    [127, 140, 0, 109],    // Victoria Embankment
    [6, 17, 126, 197],     // lado oeste da praça do Parlamento
    [6, 95, 198, 209],     // Broad Sanctuary (sul da praça)
    [84, 95, 126, 255],    // St Margaret Street / Abingdon Street
    [209, 255, 110, 125],  // Westminster Bridge Road (margem leste)
  ];
  const LAWNS: Rect[] = [
    [22, 79, 130, 193],    // praça do Parlamento
    [220, 255, 0, 105],    // Jubilee Gardens (em volta da London Eye)
    [118, 147, 249, 255],  // Victoria Tower Gardens
    [218, 255, 232, 255],  // gramado em Lambeth
  ];
  const BRIDGE: Rect = [RX0 - 2, RX1 + 2, BZ0, BZ1];
  const Z_PAVE = 0, Z_ROAD = 1, Z_WALK = 2, Z_LAWN = 3, Z_RIVER = 4, Z_WALL = 5;
  const ZONE = new Uint8Array(SX * SZ);
  const RIDX = new Int8Array(SX * SZ).fill(-1);   // qual rua (para as faixas); -2 = cruzamento
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    let zn = Z_PAVE;
    if (x >= RX0 && x <= RX1) zn = Z_RIVER;
    else if (x >= RX0 - 2 && x <= RX1 + 2) zn = Z_WALL;
    else {
      let hits = 0, ri = -1;
      ROADS.forEach((r, i) => { if (inRect(x, z, r)) { hits++; ri = i; } });
      if (hits) { zn = Z_ROAD; RIDX[x + SX * z] = hits > 1 ? -2 : ri; }
      else if (ROADS.some((r) => inRect(x, z, r, 4))) zn = Z_WALK;
      else if (LAWNS.some((r) => inRect(x, z, r))) zn = Z_LAWN;
    }
    ZONE[x + SX * z] = zn;
  }
  const zone = (x: number, z: number) => (x < 0 || z < 0 || x >= SX || z >= SZ ? Z_PAVE : ZONE[x + SX * z]);
  const isRoad = (x: number, z: number) => zone(x, z) === Z_ROAD;
  const bedY = (x: number) => 5 - Math.round(2 * Math.sin(Math.PI * (x - RX0 + 0.5) / (RX1 - RX0 + 1)));

  // faixas de travessia (zebra): [x0, x1, z0, z1] e se as listras correm ao longo de x
  const ZEBRAS: { r: Rect; alongX: boolean }[] = [
    { r: [38, 41, 110, 125], alongX: true },     // Bridge Street, da praça para o Tesouro
    { r: [48, 63, 92, 95], alongX: false },      // Whitehall
    { r: [84, 95, 150, 153], alongX: false },    // St Margaret Street, da praça para o Parlamento
    { r: [120, 123, 110, 125], alongX: true },   // Bridge Street, perto da ponte
  ];
  const roadM = (x: number, z: number, deck: boolean) => {
    const A = deck ? M.DECK : M.ASPHALT, W = deck ? M.DECK_LINE : M.ROAD_WHITE, Y = deck ? M.DECK_YELLOW : M.ROADLINE;
    for (const zb of ZEBRAS) if (inRect(x, z, zb.r)) return (zb.alongX ? z : x) % 2 === 0 ? W : A;
    const ri = deck ? 0 : RIDX[x + SX * z];
    if (ri < 0) return A;
    const r = deck ? ([0, 255, 110, 125] as Rect) : ROADS[ri];
    const alongX = r[1] - r[0] > r[3] - r[2];
    const lo = alongX ? r[2] : r[0], hi = alongX ? r[3] : r[1];
    const c = alongX ? z : x, along = alongX ? x : z;
    const wd = hi - lo + 1, off = c - lo;              // 0..largura-1
    if (off === 1 || off === wd - 2) return Y;          // linha amarela junto ao meio-fio (proibido parar)
    if (off === wd >> 1) return mod(along, 8) < 4 ? W : A;   // eixo tracejado
    return A;
  };
  const walkM = (x: number, z: number) => {
    if (isRoad(x + 1, z) || isRoad(x - 1, z) || isRoad(x, z + 1) || isRoad(x, z - 1)) return M.CURB;
    return mod(x, 3) === 0 || mod(z, 3) === 0 ? M.SIDEWALK : M.PAVE;   // lajotas grandes
  };
  const layer = (x: number, y: number, z: number) => {
    const yw = y + (noise2(x * 0.04, z * 0.04, 5) - 0.5) * 3 + (noise2(x * 0.13, z * 0.13, 6) - 0.5);
    if (y <= 2) return M.BEDROCK;
    if (yw < 6) return noise3(x * 0.1, y * 0.1, z * 0.1, 21) > 0.7 ? M.STRATA_CREAM : M.DEEPSTONE;   // giz
    if (yw < 13.5) return M.CLAY;                                                                      // argila de Londres
    if (yw < 15) return M.GRAVEL;                                                                       // cascalho do Tâmisa
    return M.DIRT;
  };
  k.grp = 0;
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const zn = ZONE[x + SX * z];
    if (zn === Z_RIVER) {
      const b = bedY(x);
      H[x + SX * z] = b;
      for (let y = 0; y <= b; y++) set(x, y, z, y <= 2 ? M.BEDROCK : y === b ? (noise2(x * 0.2, z * 0.2, 8) > 0.62 ? M.GRAVEL : M.MUD) : M.CLAY);
      continue;
    }
    for (let y = 0; y < GY - 1; y++) set(x, y, z, layer(x, y, z));
    if (zn === Z_WALL) {
      // muro do Embankment: granito do fundo do rio até a calçada; mureta do lado da água
      const riverSide = x === RX0 - 1 || x === RX1 + 1;
      for (let y = 3; y <= GY + 1; y++) set(x, y, z, M.GRANITE);
      H[x + SX * z] = GY + 1;
      if (riverSide && !inRect(x, z, BRIDGE)) {
        set(x, GY + 2, z, M.GRANITE);
        set(x, GY + 3, z, M.PORTLAND);
      }
      continue;
    }
    if (zn === Z_ROAD) { H[x + SX * z] = GY; set(x, GY - 1, z, M.STONE); set(x, GY, z, roadM(x, z, false)); continue; }
    H[x + SX * z] = GY + 1;
    set(x, GY - 1, z, M.DIRT);
    if (zn === Z_WALK) { set(x, GY, z, M.STONE); set(x, GY + 1, z, walkM(x, z)); }
    else if (zn === Z_LAWN) { set(x, GY, z, M.TOPSOIL); set(x, GY + 1, z, noise2(x * 0.12, z * 0.12, 3) > 0.55 ? M.GRASS2 : M.GRASS); }
    else { set(x, GY, z, M.STONE); set(x, GY + 1, z, (x * 7 + z * 3) % 11 === 0 ? M.SIDEWALK : M.PAVE); }
  }

  // ======================= metrô: túnel redondo sob a Bridge Street (aparece no corte) =======================
  {
    const tz = 117.5, ty = 9, rr = 4.6;
    for (let x = 0; x <= 138; x++) for (let z = 111; z <= 124; z++) for (let y = 3; y <= 15; y++) {
      const d = Math.hypot(z - tz, y - ty);
      if (d > rr + 1) continue;
      if (x === 138) { set(x, y, z, M.CONCRETE_DARK); continue; }       // fundo do túnel
      if (d > rr) set(x, y, z, x % 4 === 0 ? M.METAL_DARK : M.CONCRETE_DARK);   // anéis de ferro
      else set(x, y, z, 0);
    }
    for (let x = 0; x < 138; x++) {
      if (x % 2 === 0) for (let z = 115; z <= 120; z++) set(x, 5, z, M.WOOD_DARK);
      set(x, 6, 115, M.RAIL); set(x, 6, 120, M.RAIL);
      if (x % 10 === 5) set(x, 13, 117, M.LAMP);
    }
    // trem do metrô: prata, portas vermelhas, saia azul, perfil redondo do "tube"
    k.newGrp();
    for (let c = 0; c < 3; c++) {
      const x0 = 14 + c * 21, L = 19;
      for (let l = 0; l < L; l++) for (let z = 114; z <= 121; z++) for (let y = 7; y <= 13; y++) {
        const dz = Math.abs(z - 117.5), side = dz > 3, end = l === 0 || l === L - 1;
        if (Math.hypot(dz / 4, (y - 10) / 3.9) > 1.04) continue;
        const shell = side || y === 7 || y === 13 || end || Math.hypot(dz / 3, (y - 10) / 2.9) > 1;
        if (!shell) { if (y === 8 && dz > 2 && l % 3 !== 0) set(x0 + l, y, z, M.AWNING_B); continue; }   // bancos
        let m = M.METAL;
        if (y === 7) m = M.METAL_DARK;
        else if (y === 8) m = M.HULL_NAVY;
        else if (y >= 9 && y <= 11 && dz > 2.4) m = l % 6 === 2 || l % 6 === 3 ? M.CAR_RED : y >= 10 ? M.GLASS : M.METAL;
        if (end && y >= 9 && y <= 11 && dz < 2) m = c === 0 && l === 0 && y >= 10 ? M.GLASS : M.CAR_RED;
        set(x0 + l, y, z, m);
      }
      if (c === 0) { set(x0, 9, 115, M.LAMP); set(x0, 9, 120, M.LAMP); }
    }
    k.grp = 0;
  }

  // ======================= o Tâmisa: muros, píer, água =======================
  // (a água entra no fim, depois da ponte e dos píeres)

  // ======================= helpers de arquitetura =======================
  /** Telhado de duas águas sobre a caixa, a partir de y0: casca grossa o bastante para não vazar, empenas cheias. */
  const gable = (x0: number, z0: number, x1: number, z1: number, y0: number, slope: number, mat: number, wall: number, alongX?: boolean, crest = M.IRON_BLUE) => {
    const ax = alongX ?? x1 - x0 >= z1 - z0;
    const w2 = ax ? z1 - z0 : x1 - x0;
    const th = Math.ceil(slope) + 1;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const d = ax ? Math.min(z - z0, z1 - z) : Math.min(x - x0, x1 - x);
      const end = ax ? x === x0 || x === x1 : z === z0 || z === z1;
      const hh = y0 + Math.floor((d + 1) * slope) - 1;
      for (let y = y0; y <= hh; y++) {
        if (end) set(x, y, z, wall);
        else if (y > hh - th) set(x, y, z, mat);
      }
      const ridge = d * 2 >= w2 - 1;
      if (ridge && crest && mod(ax ? x : z, 2) === 0) set(x, hh + 1, z, crest);
    }
  };
  /** Telhado de quatro águas (pirâmide) com remate no topo. */
  const hip = (x0: number, z0: number, x1: number, z1: number, y0: number, slope: number, mat: number, finial = M.GILT, hips = 0) => {
    const th = Math.ceil(slope) + 1;
    let top = y0, tx = x0, tz = z0;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const dx = Math.min(x - x0, x1 - x), dz = Math.min(z - z0, z1 - z), d = Math.min(dx, dz);
      const hh = y0 + Math.floor((d + 1) * slope) - 1;
      for (let y = Math.max(y0, hh - th + 1); y <= hh; y++) set(x, y, z, hips && dx === dz ? hips : mat);
      if (hh > top) { top = hh; tx = x; tz = z; }
    }
    if (finial) { set(tx, top + 1, tz, finial); set(tx, top + 2, tz, finial); }
    return top;
  };
  /** Pináculo: coluninha com ponta. */
  const pinnacle = (x: number, y: number, z: number, h: number, mat = M.ANSTON, tip = M.ANSTON_D) => {
    for (let i = 0; i < h; i++) set(x, y + i, z, i === h - 1 ? tip : mat);
  };

  // ---------- fachadas ----------
  /** Gótico do Parlamento: pilastras a cada `per`, janelas altas e estreitas com a ponta escura, cordão entre andares. */
  const goth = (lob: number, fh: number, per = 5, wall = M.ANSTON, dark = M.ANSTON_D, glass = M.GLASS_DARK): Face => (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return wall;
    const u = mod(nx !== 0 ? z : x, per);
    const h = s === 0 ? lob : fh;
    if (rel === 0) return dark;
    if (u === 2 || u === 3) {
      if (rel >= 1 && rel <= h - 3) return glass;
      if (rel === h - 2) return dark;
    }
    return wall;
  };
  /** Pedra de Portland clássica: térreo rusticado com janelas em arco, janelas regulares em cima. */
  const portland = (lob: number, fh: number, per = 4): Face => (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.PORTLAND;
    const u = mod(nx !== 0 ? z : x, per);
    if (s === 0) {
      if (rel === 0) return M.GRANITE;
      if ((u === 1 || u === 2) && rel >= 1 && rel <= lob - 3) return M.GLASS_DARK;
      return rel % 2 === 0 ? M.LIMESTONE : M.PORTLAND;
    }
    if (rel === 0) return M.PORTLAND;
    if ((u === 1 || u === 2) && rel >= 1 && rel <= fh - 2) return M.GLASS_DARK;
    return u === 0 && rel === fh - 1 ? M.LIMESTONE : M.PORTLAND;
  };
  /** Tijolo vermelho com faixas de pedra branca (Norman Shaw). */
  const stripes = (lob: number, fh: number): Face => (x, y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.PORTLAND;
    const u = mod(nx !== 0 ? z : x, 4);
    const h = s === 0 ? lob : fh;
    if ((u === 1 || u === 2) && rel >= 1 && rel <= h - 2) return rel === h - 2 ? M.PORTLAND : M.GLASS_DARK;
    return mod(y, 3) === 0 ? M.PORTLAND : M.BRICK;
  };
  /** Portcullis House: arenito escuro com caixilhos de bronze. */
  const portcullis: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.ANSTON_D;
    const u = mod(nx !== 0 ? z : x, 3);
    if (rel === 0) return M.ANSTON_D;
    if (s === 0) return u === 0 ? M.ANSTON_D : rel <= 4 ? M.GLASS_DARK : M.BRONZE;
    return u === 0 ? M.ANSTON_D : rel === 1 ? M.BRONZE : M.GLASS_DARK;
  };

  /** Contrafortes saindo da fachada (a cada `per`), parapeito ameiado e pináculos — veste um prédio gótico. */
  const gothDress = (rec: BRec, sides: string, per = 5, pin = 4) => {
    const o = rec.o, top = rec.ys[o.floors];
    k.grp = rec.g;
    for (const sd of sides) {
      const alongX = sd === 'n' || sd === 's';
      const sg = sd === 's' || sd === 'e' ? 1 : -1;
      const a0 = alongX ? o.x0 : o.z0, a1 = alongX ? o.x1 : o.z1;
      const fixed = alongX ? (sg > 0 ? o.z1 : o.z0) : sg > 0 ? o.x1 : o.x0;
      for (let a = a0; a <= a1; a++) {
        const fx = alongX ? a : fixed, fz = alongX ? fixed : a;
        const ox = alongX ? fx : fx + sg, oz = alongX ? fz + sg : fz;
        if (mod(a, per) === 0) {
          for (let y = rec.ys[0]; y <= top + 1; y++) set(ox, y, oz, y === rec.ys[0] ? M.ANSTON_D : M.ANSTON);
          // degraus do contraforte (recua no alto)
          set(ox, top + 2, oz, M.ANSTON);
          pinnacle(fx, top + 2, fz, pin);
        } else if (mod(a, 2) === 1) set(fx, top + 2, fz, M.ANSTON);   // ameias
      }
    }
    k.grp = 0;
  };

  // ======================= Palácio de Westminster =======================
  const LOB = 7, FH = 6;
  const palace = (name: string, x0: number, z0: number, x1: number, z1: number, floors: number, sides: string, inside?: (x: number, z: number, s: number) => boolean) => {
    const rec = B0.building({
      name, x0, z0, x1, z1, floors, fh: FH, lobby: LOB, inside, face: goth(LOB, FH), parapet: M.ANSTON,
      slab: M.ANSTON_D, col: M.ANSTON, core: M.ANSTON_D, roofM: M.LEAD, lit: 0.55, coreR: Math.min(3, ((Math.min(x1 - x0, z1 - z0) / 2) | 0) - 3),
      dust: [0.82, 0.74, 0.6],
    });
    gothDress(rec, sides);
    return rec;
  };
  const roofOf = (rec: BRec, kind: 'gable' | 'hip', slope: number, mat = M.SLATE, alongX?: boolean) => {
    const o = rec.o, top = rec.ys[o.floors];
    k.grp = rec.g;
    const r = kind === 'gable'
      ? (gable(o.x0 + 1, o.z0 + 1, o.x1 - 1, o.z1 - 1, top + 1, slope, mat, M.ANSTON, alongX), 0)
      : hip(o.x0 + 1, o.z0 + 1, o.x1 - 1, o.z1 - 1, top + 1, slope, mat, M.GILT, M.IRON_BLUE);
    k.grp = 0;
    return r;
  };

  // frente do rio: pavilhões mais altos (telhado em pirâmide) e alas entre eles (telhado de duas águas)
  const pavN = palace('Parlamento: pavilhão norte', 130, 148, 147, 160, 5, 'e');
  roofOf(pavN, 'hip', 1.6, M.SLATE);
  const ranA = palace('Parlamento: ala do rio norte', 132, 161, 147, 185, 4, 'e');
  roofOf(ranA, 'gable', 1.2, M.SLATE, false);
  const pavC = palace('Parlamento: pavilhão central', 130, 186, 147, 197, 5, 'e');
  roofOf(pavC, 'hip', 1.6, M.SLATE);
  const ranB = palace('Parlamento: ala do rio sul', 132, 198, 147, 224, 4, 'e');
  roofOf(ranB, 'gable', 1.2, M.SLATE, false);
  const pavS = palace('Parlamento: pavilhão dos Lordes', 130, 225, 147, 238, 5, 'es');
  roofOf(pavS, 'hip', 1.6, M.SLATE);
  // alas de dentro, com dois pátios
  const court = (x: number, z: number) => x >= 117 && x <= 127 && ((z >= 166 && z <= 180) || (z >= 205 && z <= 219));
  const cen = palace('Parlamento: alas internas', 114, 161, 131, 224, 3, '', (x, z) => !court(x, z));
  {
    k.grp = cen.g;
    const top = cen.ys[3];
    // telhados de duas águas em volta dos pátios
    gable(114, 161, 116, 224, top + 1, 1.0, M.SLATE, M.ANSTON, false);
    gable(128, 161, 131, 224, top + 1, 1.0, M.SLATE, M.ANSTON, false);
    gable(117, 161, 127, 165, top + 1, 1.0, M.SLATE, M.ANSTON, true);
    gable(117, 181, 127, 204, top + 1, 1.0, M.SLATE, M.ANSTON, true);
    gable(117, 220, 127, 224, top + 1, 1.0, M.SLATE, M.ANSTON, true);
    k.grp = 0;
  }
  const spk = palace('Parlamento: casa do Presidente', 114, 150, 129, 160, 3, 'n');
  roofOf(spk, 'gable', 1.2, M.SLATE, true);
  const west = palace('Parlamento: ala oeste', 98, 191, 113, 226, 4, 'w');
  roofOf(west, 'gable', 1.3, M.SLATE, false);
  const royal = palace('Parlamento: galeria real', 118, 225, 129, 240, 4, 's');
  roofOf(royal, 'gable', 1.3, M.SLATE, false);

  // ---------- Westminster Hall: o salão medieval, paredes de pedra cinza e o telhadão de chumbo ----------
  {
    const x0 = 98, x1 = 113, z0 = 150, z1 = 189, y0 = GY + 1, top = y0 + 19;
    const hall = B0.custom('Westminster Hall', x0 - 1, z0 - 3, x1 + 1, z1, [y0, y0 + 10, top]);
    for (let y = y0; y <= top; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || z === z0 || z === z1;
      if (y === y0) { set(x, y, z, M.STONEBRICK); continue; }
      if (!edge) continue;
      const u = x === x0 || x === x1 ? z : x;
      let m = M.STONEBRICK;
      if (z === z0 || z === z1) {
        // empenas: janelão gótico na ponta norte
        const c = (x0 + x1) / 2, du = Math.abs(x - c);
        if (z === z0 && y >= y0 + 6 && du <= 4.5 - Math.max(0, (y - (top - 5)) * 0.9)) m = mod(x, 2) === 0 && y < top - 3 ? M.STONEBRICK : M.GLASS_STAIN;
        if (z === z0 && y <= y0 + 4 && du <= 1.5) m = 0;            // porta
      } else if (mod(u, 5) === 2 && y >= y0 + 8 && y <= top - 3) m = y === top - 3 ? M.ANSTON_D : M.GLASS_DARK;
      set(x, y, z, m);
    }
    // contrafortes dos lados compridos
    for (let z = z0 + 2; z < z1; z += 5) for (let y = y0; y <= top - 1; y++) {
      const d = y < top - 6 ? 2 : 1;
      for (let a = 1; a <= d; a++) { set(x0 - a, y, z, M.STONEBRICK); set(x1 + a, y, z, M.STONEBRICK); }
    }
    // telhadão de chumbo (cumeeira ao longo de z) e duas torrezinhas na fachada norte
    gable(x0, z0, x1, z1, top + 1, 1.15, M.LEAD, M.STONEBRICK, false, M.LEAD);
    for (const tx of [x0, x1 - 1]) {
      for (let y = y0; y <= top + 12; y++) for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) set(tx + a, y, z0 - 2 + b, M.STONEBRICK);
      for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) pinnacle(tx + a, top + 13, z0 - 2 + b, 3, M.STONEBRICK, M.LEAD);
    }
    k.grp = 0;
    void hall;
  }

  // ---------- Torre Vitória: a maior, com o portão real embaixo e a bandeira no alto ----------
  {
    const x0 = 97, x1 = 117, z0 = 227, z1 = 247, y0 = GY + 1;
    const ys = [y0, y0 + 14, y0 + 22, y0 + 30, y0 + 38, y0 + 46, y0 + 54, y0 + 62, y0 + 70, y0 + 78];
    const top = ys[ys.length - 1];               // 100
    B0.custom('Torre Vitória', x0, z0, x1, z1, ys, [0.82, 0.74, 0.6]);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (let y = y0; y <= top; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const ox = x === x0 || x === x1, oz = z === z0 || z === z1;
      const edge = ox || oz, inner = x === x0 + 1 || x === x1 - 1 || z === z0 + 1 || z === z1 - 1;
      if (ys.includes(y) && !edge) { set(x, y, z, M.ANSTON_D); continue; }
      if (!edge && !inner) continue;
      if (inner && !edge) { set(x, y, z, M.ANSTON); continue; }
      const u = ox ? z - z0 : x - x0;           // 0..20 ao longo da face
      const corner = (ox && oz) || u <= 1 || u >= 19;
      let m = M.ANSTON;
      if (!corner) {
        const band = u % 6;                     // painéis verticais com janelas estreitas
        if (band === 3 && y > ys[1] && (y - y0) % 8 >= 2 && (y - y0) % 8 <= 5) m = (y - y0) % 8 === 5 ? M.ANSTON_D : M.GLASS_DARK;
        else if (band === 0) m = M.ANSTON;
        else if ((y - y0) % 8 === 0) m = M.ANSTON_D;
        else if (band === 2 || band === 4) m = (y - y0) % 8 === 6 ? M.ANSTON : M.ANSTON_D;
      }
      set(x, y, z, m);
    }
    // portão do Soberano (arco ogival na face sul e na oeste)
    for (let y = y0 + 1; y <= y0 + 13; y++) for (let a = -4; a <= 4; a++) {
      const lim = y <= y0 + 9 ? 4 : 4 - (y - y0 - 9) * 1.1;
      if (Math.abs(a) > lim) continue;
      for (let d = 0; d <= 1; d++) { set(Math.round(cx) + a, y, z1 - d, 0); set(x0 + d, y, Math.round(cz) + a, 0); }
    }
    for (let a = -5; a <= 5; a++) { set(Math.round(cx) + a, y0 + 14, z1 + 1, M.GILT); set(x0 - 1, y0 + 14, Math.round(cz) + a, M.GILT); }
    // ameias e torres de canto octogonais
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || z === z0 || z === z1;
      if (!edge) continue;
      set(x, top + 1, z, M.ANSTON);
      if ((x + z) % 2 === 0) set(x, top + 2, z, M.ANSTON);
    }
    for (const [tx, tz] of [[x0 + 1, z0 + 1], [x1 - 1, z0 + 1], [x0 + 1, z1 - 1], [x1 - 1, z1 - 1]]) {
      for (let y = top - 14; y <= top + 6; y++) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
        if (Math.abs(a) + Math.abs(b) > 3) continue;
        set(tx + a, y, tz + b, (y - top) % 4 === 0 ? M.ANSTON_D : M.ANSTON);
      }
      for (let y = top + 7; y <= top + 12; y++) {
        const r = Math.max(0, 2 - ((y - top - 7) >> 1));
        for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (Math.abs(a) + Math.abs(b) <= r + 1) set(tx + a, y, tz + b, M.IRON_BLUE);
      }
      set(tx, top + 13, tz, M.GILT); set(tx, top + 14, tz, M.GILT);
    }
    // pináculos no meio das faces
    for (const [px, pz] of [[cx, z0], [cx, z1], [x0, cz], [x1, cz]]) pinnacle(Math.round(px), top + 1, Math.round(pz), 6, M.ANSTON, M.GILT);
    // mastro e a bandeira do Reino Unido
    const fx = Math.round(cx), fz = Math.round(cz);
    for (let y = top + 1; y <= top + 24 && y < SY; y++) set(fx, y, fz, M.METAL);
    const FW = 13, FHt = 7, fy0 = Math.min(SY - 2, top + 24) - FHt;
    for (let i = 1; i <= FW; i++) for (let j = 0; j < FHt; j++) {
      const u = i / FW, v = j / (FHt - 1);
      const cross = Math.abs(i - FW / 2) < 1.3 || Math.abs(j - (FHt - 1) / 2) < 0.8;
      const crossW = Math.abs(i - FW / 2) < 2.2 || Math.abs(j - (FHt - 1) / 2) < 1.6;
      const diag = Math.abs(u - v) < 0.12 || Math.abs(u - (1 - v)) < 0.12;
      const m = cross ? M.CAR_RED : crossW ? M.WHITE : diag ? (Math.abs(u - v) < 0.06 || Math.abs(u - (1 - v)) < 0.06 ? M.CAR_RED : M.WHITE) : M.HULL_NAVY;
      set(fx, fy0 + j, fz - i, m);
    }
    k.grp = 0;
  }

  // ---------- torre central: octógono com flecha ----------
  {
    const cx = 122, cz = 193, y0 = cen.ys[3], top = y0 + 30;
    B0.custom('Torre central', cx - 7, cz - 7, cx + 7, cz + 7, [y0, y0 + 10, y0 + 20, top], [0.82, 0.74, 0.6]);
    const oct = (dx: number, dz: number, r: number) => Math.max(Math.abs(dx), Math.abs(dz), (Math.abs(dx) + Math.abs(dz)) / 1.38) <= r;
    for (let y = y0; y <= top; y++) for (let dz = -7; dz <= 7; dz++) for (let dx = -7; dx <= 7; dx++) {
      const r = 6;
      if (!oct(dx, dz, r)) continue;
      const shell = !oct(dx, dz, r - 1.5);
      if (!shell) { if (y === y0 || y === y0 + 10 || y === y0 + 20) set(cx + dx, y, cz + dz, M.ANSTON_D); continue; }
      const a = Math.atan2(dz, dx), seg = mod(Math.round(a / (Math.PI / 4) * 2), 2) === 0;
      let m = M.ANSTON;
      if (!seg && (y - y0) % 10 >= 3 && (y - y0) % 10 <= 8) m = (y - y0) % 10 === 8 ? M.ANSTON_D : M.GLASS_DARK;
      if ((y - y0) % 10 === 0) m = M.ANSTON_D;
      set(cx + dx, y, cz + dz, m);
    }
    // coroa (parapeito com pináculos) e flecha fina
    for (let dz = -7; dz <= 7; dz++) for (let dx = -7; dx <= 7; dx++) if (oct(dx, dz, 6) && !oct(dx, dz, 5)) { set(cx + dx, top + 1, cz + dz, M.ANSTON); if ((dx + dz) % 2 === 0) set(cx + dx, top + 2, cz + dz, M.ANSTON); }
    for (let y = top + 1; y <= top + 22; y++) {
      const r = 3.6 * (1 - (y - top) / 23) + 0.4;
      for (let dz = -7; dz <= 7; dz++) for (let dx = -7; dx <= 7; dx++) {
        if (!oct(dx, dz, r) || oct(dx, dz, r - 1.4)) continue;
        set(cx + dx, y, cz + dz, (y - top) % 5 === 0 ? M.GILT : M.SLATE);
      }
    }
    set(cx, top + 23, cz, M.GILT); set(cx, top + 24, cz, M.GILT);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      pinnacle(cx + Math.round(Math.cos(a) * 6), top + 1, cz + Math.round(Math.sin(a) * 6), 6, M.ANSTON, M.GILT);
    }
    k.grp = 0;
  }

  // ======================= Big Ben (Torre Elizabeth) =======================
  // fuste 15x15 (132..146), estágio do relógio 17x17 (131..147); os quatro mostradores são objetos de voxel fino
  // (11x11) encaixados num nicho de 1 voxel em cada face; o centro de cada face fica em 139.5.
  const BBC = 139, BBY = [GY + 1, 30, 38, 46, 54, 62, 72, 91, 102];
  const clocks: VehSpawn[] = [];
  {
    B0.custom('Big Ben', 131, 131, 147, 147, BBY, [0.82, 0.74, 0.58]);
    /** anel quadrado de meio-lado h em volta do centro, na altura y */
    const ring = (y: number, h: number, f: (u: number, side: number) => number) => {
      for (let u = -h; u <= h; u++) {
        set(BBC + u, y, BBC - h, f(u + h, 0)); set(BBC + u, y, BBC + h, f(u + h, 1));
        if (Math.abs(u) < h) { set(BBC - h, y, BBC + u, f(u + h, 2)); set(BBC + h, y, BBC + u, f(u + h, 3)); }
      }
    };
    const fillSq = (y: number, h: number, m: number) => { for (let a = -h; a <= h; a++) for (let b = -h; b <= h; b++) set(BBC + a, y, BBC + b, m); };
    // base
    for (let y = GY + 1; y <= 24; y++) { ring(y, 8, () => M.ANSTON_D); ring(y, 7, () => M.ANSTON_D); }
    fillSq(GY + 1, 6, M.ANSTON_D);
    // fuste: painéis rebaixados, colunas de canto, cordões a cada 8
    for (let y = 25; y <= 71; y++) {
      const ry = (y - 25) % 8;
      ring(y, 7, (u) => {
        if (u <= 1 || u >= 13) return M.ANSTON;                      // quinas
        if (ry === 0) return M.ANSTON;                                // cordão
        if (u === 5 || u === 9) return M.ANSTON;                      // nervuras
        if (ry === 7 && (u === 3 || u === 7 || u === 11)) return M.ANSTON; // ponta do arco
        return 0;                                                     // painel rebaixado
      });
      ring(y, 6, (u) => {
        const uu = u + 1;                                             // mesma coluna do anel de fora
        if (uu === 7 && (ry === 4 || ry === 5) && y > 30) return M.GLASS_DARK;  // janelinhas
        return uu <= 1 || uu >= 13 || uu === 5 || uu === 9 || ry === 0 ? M.ANSTON : M.ANSTON_D;
      });
    }
    for (const y of BBY.slice(1, 7)) fillSq(y, 5, M.ANSTON_D);
    // estágio do relógio (17x17)
    ring(72, 8, () => M.ANSTON_D); fillSq(72, 7, M.ANSTON_D);
    for (let y = 73; y <= 90; y++) {
      ring(y, 8, (u) => {
        if (u <= 1 || u >= 15) return y % 3 === 0 ? M.ANSTON_D : M.ANSTON;     // torrinhas de canto
        if (u === 2 || u === 14) return M.ANSTON_D;
        if (y >= 77 && y <= 87 && u >= 3 && u <= 13) return 0;               // nicho do mostrador
        if (y === 75 || y === 76) return (u + y) % 2 === 0 ? M.GILT : M.IRON_BLUE;   // faixa da inscrição
        if (y === 88) return M.GILT;
        if (y >= 89) return u === 8 ? M.GILT : M.ANSTON;
        return M.ANSTON;
      });
      ring(y, 7, () => M.ANSTON);
    }
    // pináculos das quatro quinas do estágio
    for (const [a, b] of [[-8, -8], [7, -8], [-8, 7], [7, 7]]) {
      for (let y = 91; y <= 95; y++) for (let i = 0; i <= 1; i++) for (let j = 0; j <= 1; j++) set(BBC + a + i, y, BBC + b + j, M.ANSTON);
      const px = BBC + a + (a < 0 ? 0 : 1), pz = BBC + b + (b < 0 ? 0 : 1);
      pinnacle(px, 96, pz, 3, M.ANSTON, M.GILT);
    }
    // campanário: faixa dourada, três arcos por face com venezianas, e os sinos lá dentro
    ring(91, 8, () => M.GILT); fillSq(91, 7, M.ANSTON_D);
    for (let y = 92; y <= 100; y++) {
      ring(y, 7, (u) => {
        if (u <= 1 || u >= 13 || u === 5 || u === 9) return y === 100 ? M.GILT : M.ANSTON;
        if (y === 92) return M.GILT;
        const c = u <= 4 ? 3 : u <= 8 ? 7 : 11;
        if (y === 99 && u !== c) return M.ANSTON;                    // ponta do arco
        if (y === 100) return M.ANSTON;
        return y % 2 === 1 ? M.IRON_BLUE : 0;                         // venezianas
      });
    }
    // o sino grande e os quatro dos quartos de hora
    const bell = (bx: number, bz: number, yb: number, r: number, hgt: number) => {
      for (let y = yb; y <= yb + hgt; y++) {
        const t = (y - yb) / hgt, rr = r * (1 - t * 0.45) + (t < 0.15 ? 0.3 : 0);
        for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
          const d = Math.hypot(a, b);
          if (d <= rr && (d > rr - 1.2 || y === yb + hgt)) set(bx + a, y, bz + b, M.BRONZE);
        }
      }
      set(bx, yb + hgt + 1, bz, M.METAL_DARK);
    };
    bell(BBC, BBC, 93, 2.6, 4);
    bell(BBC - 4, BBC - 4, 95, 1.2, 2); bell(BBC + 4, BBC - 4, 95, 1.2, 2); bell(BBC - 4, BBC + 4, 95, 1.2, 2); bell(BBC + 4, BBC + 4, 95, 1.2, 2);
    for (let a = -6; a <= 6; a++) { set(BBC + a, 99, BBC, M.WOOD_DARK); set(BBC, 99, BBC + a, M.WOOD_DARK); }
    // cornija, parapeito dourado e o telhado em pirâmide de ferro azul com lucarnas
    ring(101, 7, () => M.ANSTON); fillSq(101, 6, M.ANSTON_D);
    ring(102, 7, (u) => (u % 2 === 0 ? M.GILT : M.IRON_BLUE));
    for (const [a, b] of [[-7, -7], [7, -7], [-7, 7], [7, 7], [0, -7], [0, 7], [-7, 0], [7, 0]]) pinnacle(BBC + a, 103, BBC + b, 2, M.GILT, M.GILT);
    let hPrev = 7;
    for (let y = 103; y <= 112; y++) {
      const h = Math.max(2, 6 - Math.floor((y - 103) * 0.45));
      for (let a = -hPrev; a <= hPrev; a++) for (let b = -hPrev; b <= hPrev; b++) {
        const c = Math.max(Math.abs(a), Math.abs(b));
        if (c > h || (c < h && y < 112 && c < hPrev - 1 && c < h - 1)) continue;
        const hipLine = Math.abs(a) === Math.abs(b);
        set(BBC + a, y, BBC + b, hipLine || y === 106 || y === 110 ? M.GILT : M.IRON_BLUE);
      }
      hPrev = h;
    }
    // lucarnas (uma por face) com bico dourado
    for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      for (let y = 104; y <= 107; y++) for (let a = -1; a <= 1; a++) {
        const px = BBC + dx * 6 + (dz !== 0 ? a : 0), pz = BBC + dz * 6 + (dx !== 0 ? a : 0);
        if (y === 107 && a !== 0) continue;
        set(px, y, pz, a === 0 && y <= 105 ? M.GLASS_DARK : M.GILT);
      }
    }
    // lanterna (luz Ayrton)
    for (let y = 113; y <= 115; y++) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const c = Math.max(Math.abs(a), Math.abs(b));
      if (c === 2) set(BBC + a, y, BBC + b, Math.abs(a) === 2 && Math.abs(b) === 2 ? M.IRON_BLUE : y === 115 ? M.GILT : M.GLASS);
      else if (c === 0 && y === 114) set(BBC, y, BBC, M.LAMP);
    }
    // flecha e remate
    for (let y = 116; y <= 124; y++) {
      const h = y <= 117 ? 2 : y <= 120 ? 1 : 0;
      for (let a = -h; a <= h; a++) for (let b = -h; b <= h; b++) set(BBC + a, y, BBC + b, y === 118 || y === 121 ? M.GILT : M.IRON_BLUE);
    }
    set(BBC, 125, BBC, M.GILT); set(BBC - 1, 126, BBC, M.GILT); set(BBC + 1, 126, BBC, M.GILT); set(BBC, 126, BBC - 1, M.GILT); set(BBC, 126, BBC + 1, M.GILT);
    set(BBC, 126, BBC, M.GILT); set(BBC, 127, BBC, M.GILT);
    k.grp = 0;
    // os quatro mostradores (relógio de voxel fino; a malha troca a cada minuto)
    const c = BBC + 0.5, yb = 77;
    clocks.push(
      { kind: 'clock', x: c, z: 132 - 0.375, y: yb, yaw: Math.PI / 2 },     // norte (para a ponte)
      { kind: 'clock', x: c, z: 147 + 0.375, y: yb, yaw: -Math.PI / 2 },    // sul
      { kind: 'clock', x: 132 - 0.375, z: c, y: yb, yaw: Math.PI },          // oeste (para a praça)
      { kind: 'clock', x: 147 + 0.375, z: c, y: yb, yaw: 0 },                // leste (para o rio)
    );
  }

  // ---------- New Palace Yard: pátio com grade e árvores ----------
  {
    k.grp = 0;
    for (let z = 130; z <= 149; z++) for (let x = 96; x <= 130; x++) if (!get(x, GY + 2, z)) set(x, GY + 1, z, (x + z) % 4 === 0 ? M.SIDEWALK : M.COBBLE);
    k.newGrp();
    for (let x = 96; x <= 130; x++) {
      set(x, GY + 2, 130, M.IRON_BLUE);
      if (x % 2 === 0) { set(x, GY + 3, 130, M.IRON_BLUE); set(x, GY + 4, 130, M.GILT); }
    }
    for (let z = 130; z <= 149; z++) {
      set(96, GY + 2, z, M.IRON_BLUE);
      if (z % 2 === 0) { set(96, GY + 3, z, M.IRON_BLUE); set(96, GY + 4, z, M.GILT); }
    }
    k.grp = 0;
    for (const [x, z] of [[104, 138], [112, 142], [120, 137]]) { H[x + SX * z] = GY + 1; k.oak(x, z, M.LEAF_B, M.LEAF_A, 0.42); }
  }

  // ======================= Whitehall e arredores =======================
  {
    // Tesouro (pedra de Portland, pátio grande, torrinha com cúpula na esquina da praça)
    const lob = 7, fh = 6;
    const tre = B0.building({
      name: 'Tesouro', x0: 2, z0: 2, x1: 43, z1: 103, floors: 4, fh, lobby: lob, face: portland(lob, fh), parapet: M.PORTLAND,
      inside: (x, z) => !(x >= 12 && x <= 33 && z >= 12 && z <= 93), lit: 0.5, colStep: 6, coreR: 2, roofM: M.LEAD, dust: [0.86, 0.84, 0.78],
    });
    k.grp = tre.g;
    const top = tre.ys[4];
    gable(2, 2, 11, 103, top + 1, 0.9, M.SLATE, M.PORTLAND, false);
    gable(34, 2, 43, 103, top + 1, 0.9, M.SLATE, M.PORTLAND, false);
    gable(12, 2, 33, 11, top + 1, 0.9, M.SLATE, M.PORTLAND, true);
    gable(12, 94, 33, 103, top + 1, 0.9, M.SLATE, M.PORTLAND, true);
    // torre de esquina com cúpula de chumbo
    for (let y = top + 1; y <= top + 10; y++) for (let z = 93; z <= 103; z++) for (let x = 33; x <= 43; x++) {
      const e = x === 33 || x === 43 || z === 93 || z === 103;
      if (e) set(x, y, z, (y - top) % 5 === 0 ? M.LIMESTONE : (mod(x + z, 3) === 0 && y % 5 >= 2 ? M.GLASS_DARK : M.PORTLAND));
      else if (y === top + 10) set(x, y, z, M.PORTLAND);
    }
    for (let y = top + 11; y <= top + 17; y++) for (let z = 93; z <= 103; z++) for (let x = 33; x <= 43; x++) {
      const d = Math.hypot(x - 38, (y - top - 11) * 1.15, z - 98);
      if (d <= 5.3 && d > 4) set(x, y, z, M.LEAD);
    }
    pinnacle(38, top + 18, 98, 3, M.LEAD, M.GILT);
    k.grp = 0;

    // Whitehall, lado leste: ministérios em pedra de Portland
    const mod1 = B0.building({ name: 'Ministério', x0: 68, z0: 4, x1: 94, z1: 102, floors: 5, fh: 5, lobby: lob, face: portland(lob, 5), parapet: M.PORTLAND, lit: 0.45, colStep: 6, coreR: 3, roofM: M.LEAD, dust: [0.86, 0.84, 0.78] });
    k.grp = mod1.g; gable(68, 4, 94, 102, mod1.ys[5] + 1, 0.8, M.SLATE, M.PORTLAND, false); k.grp = 0;

    // Norman Shaw: tijolo vermelho listrado de branco, torrinhas redondas nas quinas
    for (const [nm, z0, z1] of [['Norman Shaw Sul', 4, 36], ['Norman Shaw Norte', 42, 76]] as [string, number, number][]) {
      const ns = B0.building({ name: nm, x0: 100, z0, x1: 121, z1, floors: 4, fh: 6, lobby: 6, face: stripes(6, 6), parapet: M.PORTLAND, lit: 0.5, colStep: 5, coreR: 2, roofM: M.SLATE, dust: [0.74, 0.56, 0.46] });
      k.grp = ns.g;
      const t = ns.ys[4];
      gable(101, z0 + 1, 120, z1 - 1, t + 1, 1.4, M.SLATE, M.BRICK, false);
      for (const [cx, cz] of [[100, z0], [121, z0], [100, z1], [121, z1]]) {
        for (let y = GY + 8; y <= t + 3; y++) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
          const d = Math.hypot(a, b);
          if (d > 2.4) continue;
          set(cx + a, y, cz + b, d > 1.5 ? (mod(y, 3) === 0 ? M.PORTLAND : y % 6 === 2 && d > 2 ? M.GLASS_DARK : M.BRICK) : M.BRICK);
        }
        for (let y = t + 4; y <= t + 10; y++) {
          const r = 2.6 * (1 - (y - t - 4) / 7);
          for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (Math.hypot(a, b) <= r) set(cx + a, y, cz + b, M.SLATE);
        }
        set(cx, t + 11, cz, M.IRON_BLUE);
      }
      // chaminés
      for (let z = z0 + 6; z < z1 - 3; z += 9) for (let y = t + 1; y <= t + 13; y++) for (let a = 0; a <= 1; a++) set(110 + a, y, z, y >= t + 12 ? M.PORTLAND : M.BRICK);
      k.grp = 0;
    }

    // Portcullis House: arenito escuro, bronze e a fileira de chaminés de bronze
    const pc = B0.building({ name: 'Portcullis House', x0: 100, z0: 82, x1: 121, z1: 103, floors: 5, fh: 5, lobby: 7, face: portcullis, parapet: M.BRONZE, lit: 0.6, colStep: 5, coreR: 2, roofM: M.LEAD, dust: [0.66, 0.6, 0.52] });
    {
      k.grp = pc.g;
      const t = pc.ys[5];
      gable(101, 83, 120, 102, t + 1, 0.7, M.LEAD, M.ANSTON_D, true, 0);
      for (const z of [84, 101]) for (let x = 102; x <= 119; x += 3) for (let y = t + 1; y <= t + 13; y++) {
        set(x, y, z, M.BRONZE); set(x + 1, y, z, y > t + 11 ? M.BRONZE : M.ANSTON_D);
      }
      k.grp = 0;
    }
  }

  // ---------- Cenotáfio, no meio de Whitehall ----------
  {
    k.newGrp();
    const x0 = 54, z0 = 30;
    for (let y = GY; y <= GY + 15; y++) {
      const shrink = y <= GY + 1 ? -1 : y < GY + 12 ? 0 : y === GY + 12 ? -1 : 0;
      for (let a = shrink; a <= 3 - shrink; a++) for (let b = shrink; b <= 3 - shrink; b++) set(x0 + a, y, z0 + b, M.PORTLAND);
    }
    for (let a = 0; a <= 3; a++) { set(x0 + a, GY + 2, z0 - 1, a % 2 ? M.FLOWER_R : M.LEAF_B); set(x0 + a, GY + 2, z0 + 4, a % 2 ? M.LEAF_B : M.FLOWER_R); }
    // bandeiras dos lados (caídas, coladas na pedra)
    for (let y = GY + 6; y <= GY + 10; y++) for (let b = 0; b <= 3; b++) { set(x0 - 1, y, z0 + b, b === 1 || y === GY + 8 ? M.CAR_RED : M.HULL_NAVY); set(x0 + 4, y, z0 + b, b === 2 || y === GY + 8 ? M.CAR_RED : M.HULL_NAVY); }
    H[x0 + SX * z0] = GY;
    k.grp = 0;
  }

  // ======================= praça do Parlamento: gramado, caminho, estátuas =======================
  {
    k.grp = 0;
    for (let z = 130; z <= 193; z++) for (let x = 22; x <= 79; x++) {
      const path = x <= 24 || x >= 77 || z <= 132 || z >= 191;
      if (path) { set(x, GY + 1, z, M.PAVE); set(x, GY, z, M.STONE); }
    }
    /** estátua de bronze num pedestal de granito, olhando para (fx, fz) */
    const statue = (x: number, z: number, fx: number, fz: number, big = false) => {
      k.newGrp();
      const ph = big ? 5 : 4, px = fz !== 0 ? 1 : 0, pz = fx !== 0 ? 1 : 0;
      for (let y = GY + 2; y < GY + 2 + ph; y++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) set(x + a, y, z + b, y === GY + 1 + ph ? M.PORTLAND : M.GRANITE);
      const y0 = GY + 2 + ph;
      for (let y = y0; y <= y0 + 4; y++) {
        set(x, y, z, M.BRONZE);
        if (y >= y0 + 1) { set(x + px, y, z + pz, M.BRONZE); set(x - px, y, z - pz, M.BRONZE); }   // casaco e ombros
        if (big && y >= y0 + 2 && y <= y0 + 3) set(x - fx, y, z - fz, M.BRONZE);
      }
      set(x, y0 + 5, z, M.BRONZE);                                                            // cabeça
      if (big) { set(x + fx, y0, z + fz, M.BRONZE); set(x + fx, y0 + 1, z + fz, M.BRONZE); }  // a bengala do Churchill
      k.grp = 0;
    };
    statue(75, 136, 1, 0, true);           // Churchill, olhando o Parlamento
    statue(26, 150, 1, 0); statue(26, 172, 1, 0); statue(50, 189, 0, -1); statue(62, 189, 0, -1); statue(38, 189, 0, -1);
    for (const z of [140, 160, 180]) { H[23 + SX * z] = GY + 1; k.oak(23, z, M.LEAF_B, M.LEAF_A, 0.5); }
    k.critters.push({ sp: 2, n: 3, box: [30, 140, 70, 185], homeR: 14, scale: 0.5 });
  }

  // ======================= Abadia de Westminster =======================
  {
    const AB = M.LIMESTONE, ABD = M.STONEBRICK, y0 = GY + 1;
    // nave (x 14..62, z 228..242), naves laterais baixas, transepto, torres da fachada oeste
    const naveTop = y0 + 32, aisleTop = y0 + 16;
    const ab = B0.custom('Abadia de Westminster', 2, 210, 82, 255, [y0, y0 + 16, naveTop], [0.84, 0.8, 0.72]);
    const wallBox = (x0: number, z0: number, x1: number, z1: number, ya: number, yb: number, face: (x: number, y: number, z: number, u: number, side: number) => number) => {
      for (let y = ya; y <= yb; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const ex = x === x0 || x === x1, ez = z === z0 || z === z1;
        if (y === ya) { set(x, y, z, ABD); continue; }
        if (!ex && !ez) continue;
        const u = ez ? x : z, side = ez ? (z === z0 ? 0 : 1) : x === x0 ? 2 : 3;
        set(x, y, z, face(x, y, z, u, side));
      }
    };
    const lancet = (u: number, y: number, ya: number, yb: number, per = 6) => {
      const c = mod(u, per);
      if (c !== 2 && c !== 3) return 0;
      if (y >= ya && y <= yb) return M.GLASS_STAIN;
      if (y === yb + 1) return c === 2 ? AB : M.GLASS_STAIN;
      return 0;
    };
    // nave
    wallBox(3, 227, 62, 243, y0, naveTop, (x, y, z, u, side) => {
      if (side >= 2) return AB;
      if (y > aisleTop + 2) { const l = lancet(u, y, aisleTop + 4, naveTop - 4); if (l) return l; }
      return y % 8 === 0 ? ABD : AB;
    });
    gable(3, 227, 62, 243, naveTop + 1, 1.25, M.LEAD, AB, true, M.LEAD);
    // naves laterais com telhado de uma água
    for (const [z0, z1, zIn] of [[220, 226, 227], [244, 250, 243]] as [number, number, number][]) {
      wallBox(13, z0, 62, z1, y0, aisleTop, (x, y, z, u, side) => {
        if (side >= 2 || z === zIn) return AB;
        const l = lancet(u, y, y0 + 4, aisleTop - 3); if (l) return l;
        return AB;
      });
      for (let x = 13; x <= 62; x++) for (let z = z0; z <= z1; z++) {
        const d = zIn > z0 ? z - z0 : z1 - z;
        set(x, aisleTop + 1 + (d >> 1), z, M.LEAD);
      }
      // contrafortes e arcobotantes
      const zo = zIn > z0 ? z0 - 1 : z1 + 1, sg = zIn > z0 ? 1 : -1;
      for (let x = 15; x <= 61; x += 6) {
        for (let y = y0; y <= aisleTop + 8; y++) { set(x, y, zo, AB); set(x, y, zo + sg, AB); }
        pinnacle(x, aisleTop + 9, zo, 4, AB, ABD);
        // arco voando por cima da nave lateral até a parede da nave
        for (let t = 0; t <= 10; t++) {
          const zz = Math.round(zo + sg * (1 + t * (Math.abs(zIn - zo) - 1) / 10));
          const yy = Math.round(aisleTop + 7 + t * 0.9 - Math.sin((t / 10) * Math.PI) * 1.5);
          set(x, yy, zz, AB); set(x, yy + 1, zz, AB);
        }
      }
    }
    // transepto norte com a rosácea virada para a praça
    wallBox(48, 212, 62, 226, y0, naveTop, (x, y, z, u, side) => {
      if (side === 0) {
        const d = Math.hypot(x - 55, y - (naveTop - 10));
        if (d <= 5.5) return d > 4.6 ? ABD : (Math.round(Math.atan2(y - (naveTop - 10), x - 55) * 8 / Math.PI) % 2 === 0 || d < 1.2) ? AB : M.GLASS_STAIN;
        if (y <= y0 + 7 && Math.abs(x - 55) <= 1.5 - Math.max(0, y - y0 - 5) * 0.5) return 0;   // portal
        if (y <= y0 + 10 && (x === 51 || x === 59) && y > y0 + 2) return M.GLASS_STAIN;
      }
      if (side >= 2) { const l = lancet(u, y, y0 + 10, naveTop - 6); if (l) return l; }
      return y % 8 === 0 ? ABD : AB;
    });
    gable(48, 212, 62, 226, naveTop + 1, 1.25, M.LEAD, AB, false, M.LEAD);
    for (const tx of [47, 63]) for (const tz of [211]) { for (let y = y0; y <= naveTop + 8; y++) { set(tx, y, tz, AB); set(tx, y, tz + 1, AB); } pinnacle(tx, naveTop + 9, tz, 5, AB, ABD); }
    // cruzeiro (torre baixa) e a cabeceira a leste
    wallBox(48, 227, 62, 243, naveTop, naveTop + 9, (_x, y, _z, u) => (mod(u, 4) === 2 && y > naveTop + 2 && y < naveTop + 8 ? M.GLASS_DARK : AB));
    for (let z = 227; z <= 243; z++) for (let x = 48; x <= 62; x++) set(x, naveTop + 10, z, M.LEAD);
    for (const [px, pz] of [[48, 227], [62, 227], [48, 243], [62, 243]]) pinnacle(px, naveTop + 10, pz, 5, AB, ABD);
    wallBox(63, 229, 78, 241, y0, y0 + 26, (_x, y, _z, u, side) => {
      if (side === 3) { const l = lancet(u, y, y0 + 6, y0 + 22, 4); if (l) return l; }
      const l = lancet(u, y, y0 + 8, y0 + 22); return l || AB;
    });
    hip(63, 229, 78, 241, y0 + 27, 1.0, M.LEAD, AB, 0);
    // torres da fachada oeste
    for (const [z0, z1] of [[219, 228], [242, 251]]) {
      wallBox(2, z0, 12, z1, y0, y0 + 64, (x, y, z, u, side) => {
        const yy = y - y0;
        if (u === (side < 2 ? 2 : z0) || u === (side < 2 ? 12 : z1)) return AB;
        if ((side === 2 || side < 2) && yy > 34 && yy < 52 && mod(u, 3) === 1) return yy === 51 ? ABD : M.GLASS_DARK;  // campanário
        if (yy > 54 && yy < 60 && mod(u, 2) === 1) return M.GLASS_DARK;   // relógio/janelas
        return yy % 9 === 0 ? ABD : AB;
      });
      for (let x = 2; x <= 12; x++) for (let z = z0; z <= z1; z++) {
        const e = x === 2 || x === 12 || z === z0 || z === z1;
        if (e) { set(x, y0 + 65, z, AB); if ((x + z) % 2 === 0) set(x, y0 + 66, z, AB); }
        else set(x, y0 + 64, z, M.LEAD);
      }
      for (const [px, pz] of [[2, z0], [12, z0], [2, z1], [12, z1]]) {
        for (let y = y0 + 60; y <= y0 + 68; y++) for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) set(px + (px === 2 ? a : -a), y, pz + (pz === z0 ? b : -b), AB);
        pinnacle(px, y0 + 69, pz, 5, AB, ABD);
      }
    }
    // fachada oeste entre as torres: janelão e portal
    for (let y = y0; y <= naveTop; y++) for (let z = 229; z <= 241; z++) {
      const c = Math.abs(z - 235);
      let m = AB;
      if (y >= y0 + 12 && y <= naveTop - 4 && c <= 4 - Math.max(0, (y - (naveTop - 9)) * 0.8)) m = c % 2 === 1 || y % 6 === 0 ? ABD : M.GLASS_STAIN;
      if (y <= y0 + 8 && c <= 2 - Math.max(0, y - y0 - 6)) m = 0;
      set(3, y, z, m);
    }
    k.grp = 0;
    void ab;
    // gramado na frente da abadia
    for (let z = 210; z <= 255; z++) for (let x = 0; x <= 82; x++) {
      if (get(x, GY + 2, z) || zone(x, z) !== Z_PAVE) continue;
      if (z < 214 || x > 79) continue;
      const g0 = get(x, GY + 1, z);
      if (g0 !== M.PAVE && g0 !== M.SIDEWALK) continue;
      set(x, GY + 1, z, M.GRASS); set(x, GY, z, M.TOPSOIL);
    }
  }

  // ======================= a ponte de Westminster =======================
  {
    k.newGrp();
    const x0 = RX0 - 2, x1 = RX1 + 2;
    const piers = [[160, 161], [171, 172], [183, 184], [195, 196]];
    const springs = [RX0 - 1, ...piers.flat(), RX1 + 1];   // pontos de apoio dos arcos (pilares e muros)
    const spans: [number, number][] = [[RX0, 159], [162, 170], [173, 182], [185, 194], [197, RX1]];
    const deckB = GY - 2;
    // pilares de granito com quebra-mar pontudo
    for (const [pa, pb] of piers) for (let x = pa - 1; x <= pb + 1; x++) for (let z = BZ0 - 3; z <= BZ1 + 3; z++) {
      const tipA = BZ0 - 3 + Math.abs(x - (pa + pb) / 2) * 1.6, tipB = BZ1 + 3 - Math.abs(x - (pa + pb) / 2) * 1.6;
      if (z < tipA || z > tipB) continue;
      const wide = x < pa || x > pb;
      for (let y = 3; y <= (wide || z < BZ0 || z > BZ1 ? WL + 2 : deckB); y++) set(x, y, z, M.GRANITE);
      if (!wide && (z < BZ0 || z > BZ1)) set(x, WL + 3, z, M.PORTLAND);
    }
    // arcos de ferro verde (abatidos) e o tabuleiro
    for (const [sa, sb] of spans) {
      const cc = (sa + sb + 1) / 2, hw = (sb - sa + 1) / 2;
      for (let x = sa; x <= sb; x++) {
        const t = Math.min(1, Math.abs(x + 0.5 - cc) / hw);
        const soff = Math.round(WL + 2 + (deckB - 1 - (WL + 2)) * (1 - t * t));
        for (let z = BZ0; z <= BZ1; z++) for (let y = soff; y < deckB; y++) {
          const face = z === BZ0 || z === BZ1;
          set(x, y, z, face ? (y === soff ? M.GILT : M.BR_GREEN) : y === soff ? M.BR_GREEN : 0);
        }
      }
    }
    void springs;
    for (let x = x0; x <= x1; x++) for (let z = BZ0; z <= BZ1; z++) {
      set(x, deckB, z, M.BR_GREEN);
      set(x, deckB + 1, z, M.CONCRETE);
      const walk = z < 110 || z > 125;
      if (walk) { set(x, GY, z, M.CONCRETE); set(x, GY + 1, z, z === 109 || z === 126 ? M.LIMESTONE : M.PAINT_W); H[x + SX * z] = GY + 1; }
      else { set(x, GY, z, roadM(x, z, true)); set(x, GY + 1, z, 0); H[x + SX * z] = GY; }
      // lateral e guarda-corpo de ferro verde, com friso dourado na cornija
      if (z === BZ0 || z === BZ1) {
        set(x, deckB + 1, z, M.BR_GREEN); set(x, GY, z, M.GILT);
        set(x, GY + 1, z, M.BR_GREEN); set(x, GY + 2, z, M.BR_GREEN);
        if (x % 2 === 0) set(x, GY + 3, z, M.BR_GREEN);
      }
    }
    // postes ornamentados de três lanternas
    for (let x = x0 + 4; x <= x1 - 2; x += 12) for (const z of [BZ0, BZ1]) {
      for (let y = GY + 2; y <= GY + 9; y++) set(x, y, z, y === GY + 2 ? M.GRANITE : M.BR_GREEN);
      set(x, GY + 10, z, M.LAMP); set(x - 1, GY + 9, z, M.LAMP); set(x + 1, GY + 9, z, M.LAMP); set(x, GY + 11, z, M.GILT);
      k.lamps.push([x + 0.5, GY + 10.5, z + 0.5]);
    }
    k.grp = 0;
  }

  // ======================= margem leste: London Eye, County Hall, jardins =======================
  // ---------- London Eye ----------
  const WX = 204, HY = 70, ZE = 52, RAD = 41;
  {
    k.newGrp();
    const P = (r: number, a: number) => [HY + Math.sin(a) * r, ZE + Math.cos(a) * r];
    // aro em treliça: dois anéis de fora e um de dentro, com diagonais
    const N = 520;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const [yo, zo] = P(RAD, a), [yi, zi] = P(RAD - 3, a);
      set(WX - 1, Math.round(yo), Math.round(zo), M.PAINT_W);
      set(WX + 1, Math.round(yo), Math.round(zo), M.PAINT_W);
      set(WX, Math.round(yi), Math.round(zi), M.PAINT_W);
    }
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2, b = ((i + 0.5) / 96) * Math.PI * 2;
      const [yo, zo] = P(RAD, a), [yi, zi] = P(RAD - 3, b);
      line(WX + (i % 2 ? 1 : -1), yo, zo, WX, yi, zi, M.PAINT_W);
    }
    // cubo e eixo
    for (let x = WX - 5; x <= WX + 8; x++) for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
      const d = Math.hypot(a, b);
      if (d <= (x >= WX - 2 && x <= WX + 2 ? 3.2 : 2.2)) set(x, HY + a, ZE + b, Math.abs(x - WX) === 2 ? M.METAL_DARK : M.METAL);
    }
    // raios de cabo, como numa roda de bicicleta
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const [yr, zr] = P(RAD - 3, a), [yh, zh] = P(2.5, a);
      line(WX, yr, zr, WX + (i % 2 ? 4 : -4), yh, zh, M.METAL);
    }
    // cápsulas (32): ovos de vidro compridos, atravessados ao aro
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2 + 0.05;
      const [yc, zc] = P(RAD + 3.2, a);
      for (let dx = -5; dx <= 5; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
        const e = (dx / 5.4) ** 2 + (dy / 2.1) ** 2 + (dz / 2.1) ** 2;
        if (e > 1) continue;
        const x = WX + dx, y = Math.round(yc + dy), z = Math.round(zc + dz);
        const shell = (dx / 4.2) ** 2 + (dy / 1.2) ** 2 + (dz / 1.2) ** 2 > 1;
        if (!shell) continue;
        set(x, y, z, Math.abs(dx) >= 5 ? M.PAINT_W : dy === -2 ? M.METAL : dx === 0 ? M.PAINT_W : M.GLASS);
      }
      // braço que liga a cápsula ao aro
      const [ya, za] = P(RAD + 0.5, a);
      line(WX, ya, za, WX, yc, zc, M.METAL);
    }
    // cavalete em A (as pernas ficam na margem e se inclinam sobre o rio) e os cabos de trás
    for (const s of [-1, 1]) {
      line(228, GY + 1, ZE + s * 17, WX + 8, HY, ZE + s * 2, M.PAINT_W, 1);
      for (let y = GY + 1; y <= GY + 3; y++) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) set(228 + a, y, ZE + s * 17 + b, M.CONCRETE);
      line(WX + 8, HY - 1, ZE + s * 2, 244, GY + 1, ZE + s * 6, M.METAL);
      for (let y = GY + 1; y <= GY + 2; y++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) set(244 + a, y, ZE + s * 6 + b, M.CONCRETE);
    }
    line(222, GY + 18, ZE - 13, 222, GY + 18, ZE + 13, M.PAINT_W, 0);
    // píer de embarque sobre a água, embaixo da cápsula mais baixa
    for (let x = 198; x <= 210; x++) for (let z = ZE - 13; z <= ZE + 13; z++) {
      if (x <= RX1) {
        set(x, GY, z, M.PLANK);
        if ((x - 198) % 6 === 0 && (z - ZE) % 6 === 0) for (let y = bedY(x); y < GY; y++) set(x, y, z, M.METAL_DARK);
        if (z === ZE - 13 || z === ZE + 13 || x === 198) set(x, GY + 1, z, M.METAL);
      }
    }
    k.grp = 0;
  }

  // ---------- County Hall: pedra de Portland, telhado vermelho e a colunata em meia-lua de frente para o rio ----------
  {
    const lob = 7, fh = 5, x0 = 216, z0 = 133, x1 = 255, z1 = 229, zc = 181;
    const dent = (z: number) => Math.max(0, Math.sqrt(Math.max(0, 30 * 30 - (z - zc) * (z - zc))) - 17);
    const ch = B0.building({
      name: 'County Hall', x0, z0, x1, z1, floors: 5, fh, lobby: lob, face: portland(lob, fh), parapet: M.PORTLAND,
      inside: (x, z) => x >= x0 + dent(z) && !(x >= 228 && x <= 246 && z >= 145 && z <= 217), lit: 0.45, colStep: 6, coreR: 3, roofM: M.LEAD, dust: [0.86, 0.84, 0.78],
    });
    k.grp = ch.g;
    const top = ch.ys[5];
    // colunata na meia-lua (andares 1..3)
    for (let z = z0; z <= z1; z++) {
      const d = dent(z);
      if (d < 1) continue;
      const xc = Math.round(x0 + d) - 2;
      if (mod(z, 3) === 0) for (let y = ch.ys[1]; y <= ch.ys[4]; y++) set(xc, y, z, y === ch.ys[4] || y === ch.ys[1] ? M.LIMESTONE : M.PORTLAND);
      set(xc, ch.ys[4], z, M.PORTLAND); set(xc + 1, ch.ys[4], z, M.PORTLAND);
      set(xc, ch.ys[1] - 1, z, M.PORTLAND); set(xc + 1, ch.ys[1] - 1, z, M.PORTLAND);
    }
    // telhado vermelho de mansarda em volta do pátio (sobe 2 por passo; o miolo plano é de chumbo)
    const roofIn = (x: number, z: number) => x >= x0 + dent(z) + 1 && x <= x1 - 1 && z >= z0 + 1 && z <= z1 - 1 && !(x >= 227 && x <= 247 && z >= 144 && z <= 218);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (!roofIn(x, z)) continue;
      let d = 0;
      while (d < 3 && roofIn(x + d + 1, z) && roofIn(x - d - 1, z) && roofIn(x, z + d + 1) && roofIn(x, z - d - 1)) d++;
      const yr = top + 1 + d * 2;
      for (let y = Math.max(top + 1, yr - 2); y <= yr; y++) set(x, y, z, d >= 3 ? M.LEAD : M.ROOF_RED2);
    }
    k.grp = 0;
  }

  // ---------- margem leste: calçadão, árvores, jardins ----------
  {
    k.grp = 0;
    for (let z = 0; z < SZ; z++) for (let x = RX1 + 3; x <= 219; x++) {
      if (zone(x, z) !== Z_PAVE && zone(x, z) !== Z_LAWN) continue;
      if (get(x, GY + 2, z)) continue;
      set(x, GY + 1, z, mod(x + z, 5) === 0 ? M.SIDEWALK : M.PAVE);
    }
    for (let z = 6; z < SZ; z += 12) {
      if (inRect(214, z, [0, 255, 100, 131])) continue;
      if (z > 132 && z < 231 && get(214, GY + 3, z)) continue;
      H[214 + SX * z] = GY + 1;
      if (z % 24 === 6) k.oak(214, z, M.LEAF_B, M.LEAF_A, 0.45);
      else londonLamp(212, z);
    }
    for (const [x, z] of [[236, 14], [248, 30], [240, 86], [252, 70], [234, 96], [226, 240], [244, 246]]) {
      if (k.free(x, z, 3)) k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.5);
    }
    k.critters.push({ sp: 2, n: 4, box: [222, 4, 254, 100], homeR: 18, scale: 0.5 });
  }

  /** Poste de Londres (preto, com lanterna). */
  function londonLamp(x: number, z: number) {
    k.newGrp();
    const gy = k.h(x, z) + 1;
    for (let y = gy; y < gy + 8; y++) set(x, y, z, y === gy ? M.METAL_DARK : M.IRON_BLUE);
    set(x, gy + 8, z, M.LAMP); set(x, gy + 9, z, M.IRON_BLUE);
    k.lamps.push([x + 0.5, gy + 8.5, z + 0.5]);
    k.grp = 0;
  }

  // ======================= Embankment: árvores e postes ao longo do rio =======================
  {
    for (let z = 4; z < 106; z += 10) {
      if (z % 20 === 4) { H[145 + SX * z] = GY + 1; k.oak(145, z, M.LEAF_B, M.LEAF_A, 0.44); }
      else londonLamp(147, z);
    }
    for (let z = 4; z < 106; z += 16) londonLamp(124, z);
    // Westminster Pier: píer flutuante com a bilheteria
    k.newGrp();
    for (let x = RX0; x <= 158; x++) for (let z = 70; z <= 98; z++) {
      set(x, WL + 1, z, M.PLANK);
      if (x === 158 || z === 70 || z === 98) set(x, WL + 2, z, M.METAL_DARK);
    }
    for (let x = 151; x <= 156; x++) for (let z = 78; z <= 90; z++) for (let y = WL + 2; y <= WL + 6; y++) {
      const e = x === 151 || x === 156 || z === 78 || z === 90;
      if (y === WL + 6) set(x, y, z, M.HULL_NAVY);
      else if (e) set(x, y, z, y === WL + 4 && mod(z, 3) !== 0 ? M.GLASS : M.WHITE);
    }
    k.grp = 0;
  }

  // ======================= sinalização: placa do metrô, faróis Belisha, cabines e caixas de correio =======================
  {
    // placa do metrô (desenho nosso: quadro azul-marinho com um M branco) na esquina da Portcullis House
    k.newGrp();
    const rx = 125, rz = 106;
    for (let y = GY + 2; y <= GY + 6; y++) set(rx, y, rz, M.METAL_DARK);
    const ry = GY + 9;
    const MM = ['X...X', 'XX.XX', 'X.X.X', 'X...X', 'X...X'];
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
      const inner = Math.abs(a) <= 2 && Math.abs(b) <= 2 && MM[2 - b][a + 2] === 'X';
      set(rx + a, ry + b, rz, inner ? M.WHITE : M.HULL_NAVY);
    }
    k.grp = 0;
    // faróis Belisha nas pontas das zebras
    for (const zb of ZEBRAS) {
      const [x0, x1, z0, z1] = zb.r;
      const ends: [number, number][] = zb.alongX ? [[x0 - 1, z0 - 2], [x1 + 1, z1 + 2]] : [[x0 - 2, z0 - 1], [x1 + 2, z1 + 1]];
      for (const [bx, bz] of ends) {
        if (zone(bx, bz) === Z_ROAD || zone(bx, bz) === Z_WALL || get(bx, GY + 2, bz)) continue;
        k.newGrp();
        for (let y = GY + 2; y <= GY + 6; y++) set(bx, y, bz, y % 2 ? M.WHITE : M.METAL_DARK);
        set(bx, GY + 7, bz, M.LAMP_AMBER);
        k.grp = 0;
      }
    }
  }

  // ======================= veículos e objetos da rua =======================
  const vehicles: VehSpawn[] = [...clocks];
  const PAINTS = [0xf2f2ef, 0xe9eae6, 0xb9bec4, 0xa3a9b0, 0x2a2c30, 0x16171a, 0x5b6068, 0x3b4048, 0x1f2f52, 0x7a1d1d, 0x2f4a3a, 0xc8b89a, 0x31507e];
  const CARS: VKind[] = ['sedan', 'sedan', 'hatch', 'hatch', 'suv', 'van'];
  /** veículo no centro (x,z) andando no sentido (dx,dz) — mão inglesa: cada sentido fica do seu lado esquerdo */
  const veh = (kind: VKind | 'car', x: number, z: number, dx: number, dz: number) => {
    const kk: VKind = kind === 'car' ? pick(CARS) : kind;
    const yaw = dx > 0 ? 0 : dx < 0 ? Math.PI : dz > 0 ? -Math.PI / 2 : Math.PI / 2;
    vehicles.push({ kind: kk, x: x + (R() - 0.5) * 0.3, z: z + (R() - 0.5) * 0.3, y: GY + 1, yaw: yaw + (R() - 0.5) * 0.04, paint: kind === 'car' ? pick(PAINTS) : undefined });
  };
  // ponte e Bridge Street: para leste do lado norte (z 110..117), para oeste do lado sul (z 118..125)
  veh('dd', 163, 112.5, 1, 0); veh('cab', 186, 116, 1, 0); veh('car', 200, 112.5, 1, 0);
  veh('dd', 191, 123.5, -1, 0); veh('cab', 168, 120, -1, 0); veh('car', 154, 123.5, -1, 0);
  veh('cab', 104, 116, 1, 0); veh('car', 128, 112.5, 1, 0); veh('police', 30, 112.5, 1, 0);
  veh('dd', 72, 123.5, -1, 0); veh('cab', 98, 120, -1, 0);
  // Whitehall: para o norte do lado oeste, para o sul do lado leste
  veh('dd', 50, 70, 0, -1); veh('cab', 54, 86, 0, -1); veh('cab', 58, 18, 0, 1); veh('car', 61.5, 60, 0, 1);
  // Embankment
  veh('car', 130, 40, 0, -1); veh('cab', 133, 80, 0, -1); veh('car', 137.5, 24, 0, 1); veh('car', 137.5, 62, 0, 1);
  // Abingdon Street e Broad Sanctuary
  veh('cab', 86.5, 170, 0, -1); veh('car', 93.5, 214, 0, 1); veh('cab', 40, 200.5, 1, 0);
  // margem leste
  veh('car', 238, 123.5, -1, 0); veh('cab', 224, 116, 1, 0); veh('car', 250, 112.5, 1, 0);
  // cabines telefônicas e caixas de correio (objetos de voxel fino)
  vehicles.push(
    { kind: 'phonebox', x: 78, z: 128.2, yaw: Math.PI / 2 }, { kind: 'phonebox', x: 80.6, z: 128.2, yaw: Math.PI / 2 },
    { kind: 'phonebox', x: 66, z: 107.2, yaw: -Math.PI / 2 }, { kind: 'phonebox', x: 68.6, z: 107.2, yaw: -Math.PI / 2 },
    { kind: 'phonebox', x: 211.2, z: 104, yaw: Math.PI },
    { kind: 'postbox', x: 71.5, z: 107.5, yaw: -Math.PI / 2 }, { kind: 'postbox', x: 83, z: 132, yaw: Math.PI },
    { kind: 'postbox', x: 143.5, z: 106.5, yaw: -Math.PI / 2 },
  );

  // ======================= água do Tâmisa =======================
  for (let z = 0; z < SZ; z++) for (let x = RX0; x <= RX1; x++) for (let y = bedY(x) + 1; y <= WL; y++) if (!get(x, y, z)) k.water(x, y, z);
  // patos perto da escada do píer
  k.critters.push({ sp: 3, n: 3, box: [RX0 + 2, 100, RX0 + 14, 104], homeR: 8, water: true, scale: 0.5 });

  // ---------- barcos (laços fechados: um ao norte da ponte, dois ao sul) ----------
  const boats: BoatRoute[] = [
    { kind: 'ferry', path: [[174, 20], [186, 20], [191, 36], [191, 70], [184, 84], [172, 84], [167, 70], [167, 36]] },
    { kind: 'ferry', path: [[188, 150], [191, 168], [191, 216], [184, 236], [170, 236], [165, 216], [165, 168], [172, 150]], speed: 5.5 },
    { kind: 'speed', path: [[178, 160], [184, 190], [180, 225], [172, 190]] },
  ];

  // ---------- registro dos prédios para o vigia ----------
  const buildings = B0.finish(w);
  // as luzes de verdade (poucas) ficam com os postes mais perto do Big Ben
  k.lamps.sort((a, b) => Math.hypot(a[0] - 139, a[2] - 120) - Math.hypot(b[0] - 139, b[2] - 120));
  k.grp = 0;
  return k.result([250, 74, 250], {
    center: [150, 52, 140], city: { buildings }, vehicles, sea: WL, swell: 0.12, waterCol: 0x56634d, boats,
  });
}
