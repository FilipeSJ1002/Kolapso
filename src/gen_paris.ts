// Paris (Champ de Mars): o Sena correndo de leste a oeste entre cais altos de pedra (com o porto baixo do lado sul),
// a ponte de pedra de três arcos, a torre de ferro de 1889 em treliça de verdade (quatro pernas, os arcos entre
// elas, os dois andares e o topo; à noite as lâmpadas de quermesse acendem nas quinas e uma onda de luz sobe pela
// torre), os jardins com o laguinho e o carrossel, o Champ de Mars com gramados e aleias, a Escola Militar no fundo
// e os quarteirões de pedra creme com sacadas de ferro, mansardas de zinco, chaminés e cafés de toldo vermelho.
// Barcos de passeio com teto de vidro e uma péniche carregada de areia passam por baixo da ponte.
// A torre entra no vigia da cidade: perdeu uma perna, ela tomba para aquele lado.
import { SX, SZ } from './config';
import { M } from './materials';
import { noise2, noise3 } from './noise';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit } from './genkit';
import { Builder, G_BUILD0, type Face, type BRec } from './citykit';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';
import type { BoatRoute } from './boats';

export const PAR = {
  GY: 20,              // topo do asfalto (calçadas e jardins 1 acima)
  WL: 9,               // nível do Sena
  RZ0: 30, RZ1: 67,    // água do rio (z, inclusive)
  TX: 128, TZ: 118,    // centro da torre (entre células)
};

type Rect = [number, number, number, number]; // x0, x1, z0, z1 (inclusive)

export function generateParis(w: World, seed = 11): GenResult {
  const k = new Kit(w, seed);
  k.grpLimit = G_BUILD0 - 1;
  const R = k.R, H = k.H;
  const { GY, WL, RZ0, RZ1, TX, TZ } = PAR;
  const B0 = new Builder(k, GY);
  const pick = <T>(a: readonly T[]) => a[(R() * a.length) | 0];
  const mod = (a: number, n: number) => ((a % n) + n) % n;
  const set = (x: number, y: number, z: number, m: number) => k.set(x, y, z, m);
  const get = (x: number, y: number, z: number) => k.get(x, y, z);
  const inRect = (x: number, z: number, r: Rect, pad = 0) => x >= r[0] - pad && x <= r[1] + pad && z >= r[2] - pad && z <= r[3] + pad;
  /** viga de seção redonda entre dois pontos (coordenadas contínuas), raio r */
  const beam = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, m: number | ((x: number, y: number, z: number) => number)) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dy * dy + dz * dz || 1;
    for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.ceil(Math.max(ay, by) + r); y++)
      for (let z = Math.floor(Math.min(az, bz) - r); z <= Math.ceil(Math.max(az, bz) + r); z++)
        for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.ceil(Math.max(ax, bx) + r); x++) {
          const px = x + .5 - ax, py = y + .5 - ay, pz = z + .5 - az;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / L2));
          const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t;
          if (qx * qx + qy * qy + qz * qz <= r * r) set(x, y, z, typeof m === 'number' ? m : m(x, y, z));
        }
  };

  // ======================= chão: ruas, calçadas, jardins, cais e o rio =======================
  const ROADS: Rect[] = [
    [0, 255, 17, 24],      // cais norte (avenida à beira-rio)
    [0, 255, 76, 83],      // cais sul, do lado da torre
    [121, 134, 0, 16],     // continuação da ponte para o norte
    [121, 134, 25, 27],    // e o pedacinho entre o cais e a ponte
    [56, 63, 0, 16],       // ruas entre os prédios da margem norte
    [192, 199, 0, 16],
    [56, 63, 84, 255],     // avenida oeste
    [192, 199, 84, 255],   // avenida leste
    [0, 55, 148, 155],     // transversais
    [200, 255, 148, 155],
    [0, 255, 226, 231],    // praça na frente da Escola Militar
  ];
  const PLAZA: Rect = [96, 160, 88, 147];          // esplanada da torre
  const GARDENS: Rect[] = [[68, 95, 88, 147], [161, 187, 88, 147]];
  const CDM: Rect = [68, 187, 148, 225];           // Champ de Mars
  const BRIDGE: Rect = [117, 138, 28, 75];
  const Z_PAVE = 0, Z_ROAD = 1, Z_WALK = 2, Z_LAWN = 3, Z_RIVER = 4, Z_WALL = 5, Z_PATH = 6, Z_LOWQ = 7, Z_PLAZA = 8;
  const ZONE = new Uint8Array(SX * SZ);
  const RIDX = new Int8Array(SX * SZ).fill(-1);
  // Champ de Mars: aleias de árvores nas bordas, caminhos de saibro cruzando, quatro gramados grandes
  const cdmPath = (x: number, z: number) =>
    x <= 79 || x >= 176 || (x >= 124 && x <= 131) || z <= 155 || (z >= 186 && z <= 191) || z >= 218;
  // jardins dos lados da torre: gramado com um caminho em anel
  const gardenPath = (x: number, z: number, g: Rect) => {
    const d = Math.min(x - g[0], g[1] - x, z - g[2], g[3] - z);
    return d === 3 || d === 4;
  };
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    let zn = Z_PAVE;
    if (z >= RZ0 && z <= RZ1) zn = Z_RIVER;
    else if (z === 28 || z === 29 || z === 74 || z === 75) zn = Z_WALL;
    else if (z >= 68 && z <= 73) zn = Z_LOWQ;
    else {
      let hits = 0, ri = -1;
      ROADS.forEach((r, i) => { if (inRect(x, z, r)) { hits++; ri = i; } });
      if (hits) { zn = Z_ROAD; RIDX[x + SX * z] = hits > 1 ? -2 : ri; }
      else if (ROADS.some((r) => inRect(x, z, r, z < 28 ? 3 : 4))) zn = Z_WALK;
      else if (inRect(x, z, PLAZA)) zn = Z_PLAZA;
      else if (inRect(x, z, CDM)) zn = cdmPath(x, z) ? Z_PATH : Z_LAWN;
      else if (GARDENS.some((g) => inRect(x, z, g))) zn = GARDENS.some((g) => inRect(x, z, g) && gardenPath(x, z, g)) ? Z_PATH : Z_LAWN;
    }
    ZONE[x + SX * z] = zn;
  }
  const zone = (x: number, z: number) => (x < 0 || z < 0 || x >= SX || z >= SZ ? Z_PAVE : ZONE[x + SX * z]);
  const isRoad = (x: number, z: number) => zone(x, z) === Z_ROAD;
  const bedY = (z: number) => 5 - Math.round(3 * Math.sin(Math.PI * (z - RZ0 + 0.5) / (RZ1 - RZ0 + 1)));

  const ZEBRAS: { r: Rect; alongX: boolean }[] = [
    { r: [141, 144, 17, 24], alongX: true },
    { r: [141, 144, 76, 83], alongX: true },
    { r: [111, 114, 76, 83], alongX: true },
    { r: [56, 63, 88, 91], alongX: false },
    { r: [192, 199, 88, 91], alongX: false },
    { r: [124, 131, 226, 231], alongX: true },
  ];
  const roadM = (x: number, z: number, deck: boolean) => {
    const A = deck ? M.DECK : M.ASPHALT, W = deck ? M.DECK_LINE : M.ROAD_WHITE;
    for (const zb of ZEBRAS) if (inRect(x, z, zb.r)) return (zb.alongX ? z : x) % 2 === 0 ? W : A;
    const ri = deck ? 2 : RIDX[x + SX * z];
    if (ri < 0) return A;
    const r = ROADS[ri];
    const alongX = r[1] - r[0] > r[3] - r[2];
    const lo = alongX ? r[2] : r[0], hi = alongX ? r[3] : r[1];
    const c = alongX ? z : x, along = alongX ? x : z;
    const wd = hi - lo + 1, off = c - lo;
    if (off === 1 || off === wd - 2) return mod(along, 6) < 4 ? W : A;     // linha de borda (tracejada, como lá)
    if (off === wd >> 1) return mod(along, 10) < 3 ? W : A;                // eixo
    return A;
  };
  const walkM = (x: number, z: number) => {
    if (isRoad(x + 1, z) || isRoad(x - 1, z) || isRoad(x, z + 1) || isRoad(x, z - 1)) return M.CURB;
    return (x * 5 + z * 3) % 13 === 0 ? M.SIDEWALK : M.ASPHALT;   // calçada de asfalto, remendada
  };
  const layer = (x: number, y: number, z: number) => {
    const yw = y + (noise2(x * 0.04, z * 0.04, 15) - 0.5) * 3 + (noise2(x * 0.13, z * 0.13, 16) - 0.5);
    if (y <= 2) return M.BEDROCK;
    if (yw < 8) return noise3(x * 0.1, y * 0.1, z * 0.1, 31) > 0.68 ? M.DEEPSTONE : M.STRATA_CREAM;   // calcário
    if (yw < 13) return M.CLAY;
    if (yw < 16.5) return M.GRAVEL;                                                                     // aluvião do Sena
    return M.DIRT;
  };
  k.grp = 0;
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const zn = ZONE[x + SX * z];
    if (zn === Z_RIVER) {
      const b = bedY(z);
      H[x + SX * z] = b;
      for (let y = 0; y <= b; y++) set(x, y, z, y <= 2 ? M.BEDROCK : y === b ? (noise2(x * 0.2, z * 0.2, 18) > 0.6 ? M.GRAVEL : M.MUD) : M.CLAY);
      continue;
    }
    for (let y = 0; y < GY - 1; y++) set(x, y, z, layer(x, y, z));
    if (zn === Z_WALL) {
      // muro do cais: pedra do fundo até a calçada, em fiadas; a de cima é a capa
      for (let y = 3; y <= GY + 1; y++) set(x, y, z, y === GY + 1 ? M.PARIS_STONE_D : mod(y, 3) === 0 ? M.LIMESTONE : M.PARIS_STONE);
      H[x + SX * z] = GY + 1;
      continue;
    }
    if (zn === Z_LOWQ) {
      // porto baixo: calçada de pedra larga pouco acima da água
      const yq = WL + 2;
      for (let y = 3; y < yq; y++) set(x, y, z, z === 68 ? (mod(y, 3) === 0 ? M.LIMESTONE : M.PARIS_STONE) : M.GRAVEL);
      set(x, yq, z, z === 68 ? M.PARIS_STONE_D : M.COBBLE);
      for (let y = yq + 1; y < GY - 1; y++) set(x, y, z, 0);
      H[x + SX * z] = yq;
      continue;
    }
    if (zn === Z_ROAD) { H[x + SX * z] = GY; set(x, GY - 1, z, M.STONE); set(x, GY, z, roadM(x, z, false)); continue; }
    H[x + SX * z] = GY + 1;
    set(x, GY - 1, z, M.DIRT);
    if (zn === Z_WALK) { set(x, GY, z, M.STONE); set(x, GY + 1, z, walkM(x, z)); }
    else if (zn === Z_LAWN) { set(x, GY, z, M.TOPSOIL); set(x, GY + 1, z, noise2(x * 0.1, z * 0.1, 13) > 0.56 ? M.GRASS2 : M.GRASS); }
    else if (zn === Z_PATH) { set(x, GY, z, M.DIRT); set(x, GY + 1, z, M.SAND_PATH); }
    else if (zn === Z_PLAZA) {
      set(x, GY, z, M.STONE);
      const near = Math.max(Math.abs(x + 0.5 - TX), Math.abs(z + 0.5 - TZ)) <= 29;
      set(x, GY + 1, z, near ? (mod(x, 4) === 0 || mod(z, 4) === 0 ? M.SIDEWALK : M.PAVE) : M.SAND_PATH);
    } else { set(x, GY, z, M.STONE); set(x, GY + 1, z, M.PAVE); }
  }
  // parapeitos dos cais (a ponte tem o dela)
  for (let x = 0; x < SX; x++) {
    if (x >= 115 && x <= 140) continue;
    set(x, GY + 2, 29, M.PARIS_STONE); set(x, GY + 3, 29, M.PARIS_STONE_D);
    set(x, GY + 2, 74, M.PARIS_STONE); set(x, GY + 3, 74, M.PARIS_STONE_D);
  }
  // porto baixo: argolas e cabeços de amarração na beira, escada subindo encostada no muro
  for (let x = 4; x < SX; x += 14) {
    if (x >= 112 && x <= 143) continue;
    set(x, WL + 3, 68, M.METAL_DARK); set(x, WL + 4, 68, M.METAL_DARK);
  }
  for (const [sx0, dir] of [[78, 1], [182, -1]] as const) {
    // degraus: um por coluna, de WL+3 até a calçada de cima
    for (let i = 0; i <= GY + 1 - (WL + 2); i++) {
      const x = sx0 + dir * i, yTop = WL + 2 + i;
      for (const z of [72, 73]) {
        for (let y = WL + 3; y <= yTop; y++) set(x, y, z, y === yTop ? M.PARIS_STONE_D : M.PARIS_STONE);
        H[x + SX * z] = yTop;
      }
      // abre o parapeito em cima da escada
      if (yTop >= GY) { set(x, GY + 2, 74, 0); set(x, GY + 3, 74, 0); }
    }
  }

  // ======================= ponte de pedra de três arcos =======================
  const SPANS: [number, number][] = [[30, 40], [44, 53], [57, 67]];
  const PIERS: [number, number][] = [[41, 43], [54, 56]];
  const SPRING = WL + 3, CROWN = GY - 2;
  {
    const [BX0, BX1] = [BRIDGE[0], BRIDGE[1]];
    k.newGrp();
    // arcos: intradorso elíptico em cada vão; aduelas de granito em volta, tímpanos de pedra creme até o tabuleiro
    for (let z = BRIDGE[2]; z <= BRIDGE[3]; z++) {
      let yu = -1, ring = false;
      for (const [s0, s1] of SPANS) {
        if (z < s0 || z > s1) continue;
        const c = (s0 + s1 + 1) / 2, hw = (s1 - s0 + 1) / 2;
        const q = (z + 0.5 - c) / hw;
        yu = Math.round(SPRING + (CROWN - SPRING) * Math.sqrt(Math.max(0, 1 - q * q)));
        ring = true;
      }
      if (z >= 68 && z <= 73) yu = WL + 8;                 // passagem do porto baixo por baixo da ponte
      for (let x = BX0; x <= BX1; x++) {
        const y0 = yu >= 0 ? yu : (z <= 29 || z >= 74 ? GY - 3 : 3);
        for (let y = y0; y <= GY; y++) {
          let m = mod(y + (x >> 1), 4) === 0 ? M.LIMESTONE : M.PARIS_STONE;
          if (ring && y <= yu + 1) m = M.GRANITE;            // aduelas
          if (y === GY - 1) m = M.PARIS_STONE_D;             // cornija
          set(x, y, z, m);
        }
      }
    }
    // pilares com talha-mar pontudo nas duas pontas (a correnteza vem de leste)
    for (const [p0, p1] of PIERS) {
      const pc = (p0 + p1 + 1) / 2;
      for (let x = BX0 - 3; x <= BX1 + 3; x++) {
        const tip = Math.max(0, BX0 - x, x - BX1);
        for (let z = p0 - 1; z <= p1 + 1; z++) {
          if (Math.abs(z + 0.5 - pc) > 2.5 - tip * 0.8) continue;
          for (let y = 3; y <= (tip ? SPRING + 2 - tip : GY); y++) set(x, y, z, y <= SPRING && tip === 0 ? M.GRANITE : M.PARIS_STONE);
          if (tip) set(x, SPRING + 3 - tip, z, M.PARIS_STONE_D);
        }
      }
      // pedestais em cima dos pilares, nos dois lados (sem as estátuas)
      for (const x0 of [BX0 - 2, BX1]) for (let x = x0; x <= x0 + 2; x++) for (let z = p0; z <= p1; z++) for (let y = GY - 2; y <= GY + 4; y++)
        set(x, y, z, y === GY + 4 ? M.PARIS_STONE_D : M.PARIS_STONE);
    }
    // tabuleiro: pista no meio, calçadas de pedra, balaustrada
    for (let z = BRIDGE[2]; z <= BRIDGE[3]; z++) for (let x = BX0; x <= BX1; x++) {
      const side = x <= BX0 + 3 || x >= BX1 - 3;
      if (!side) { set(x, GY, z, roadM(x, z, true)); for (let y = GY + 1; y <= GY + 3; y++) set(x, y, z, 0); continue; }
      set(x, GY + 1, z, M.LIMESTONE);
      if (x === BX0 || x === BX1) {
        set(x, GY + 2, z, mod(z, 2) === 0 ? M.PARIS_STONE : 0);   // balaústres
        set(x, GY + 3, z, M.PARIS_STONE_D);
      }
    }
    for (let z = BRIDGE[2]; z <= BRIDGE[3]; z++) for (let x = BX0; x <= BX1; x++) H[x + SX * z] = x <= BX0 + 3 || x >= BX1 - 3 ? GY + 1 : GY;
    k.grp = 0;
  }

  // ======================= a torre de ferro =======================
  const TY0 = GY + 2;                                // pé das pernas (em cima da esplanada)
  const PROF: [number, number][] = [[0, 24], [18, 13.5], [36, 7.6], [60, 4.6], [86, 2.6], [96, 1.6]];
  const tw = (h: number) => {
    if (h <= 0) return PROF[0][1];
    for (let i = 1; i < PROF.length; i++) {
      const [h1, w1] = PROF[i], [h0, w0] = PROF[i - 1];
      if (h <= h1) return Math.exp(Math.log(w0) + (Math.log(w1) - Math.log(w0)) * ((h - h0) / (h1 - h0)));
    }
    return PROF[PROF.length - 1][1];
  };
  const lw = (h: number) => 8.5 - 4.5 * Math.min(1, h / 36);
  const tyc = (h: number) => TY0 + h + 0.5;          // y contínuo do nó na altura h
  const spark = (x: number, y: number, z: number) => (mod(y, 3) === 0 ? M.EIFFEL_SPARK : M.EIFFEL);
  B0.custom('Torre de ferro', TX - 26, TZ - 26, TX + 25, TZ + 25,
    [TY0, TY0 + 5, TY0 + 10, TY0 + 34, TY0 + 44, TY0 + 56, TY0 + 70, TY0 + 86], [0.5, 0.38, 0.28], 2);
  {
    // sapatas de granito embaixo de cada perna
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const w0 = tw(0), l0 = lw(0);
      for (let dz = Math.floor(w0 - l0 - 1); dz <= Math.ceil(w0 + 0.5); dz++) for (let dx = Math.floor(w0 - l0 - 1); dx <= Math.ceil(w0 + 0.5); dx++) {
        const x = sx > 0 ? TX + dx : TX - 1 - dx, z = sz > 0 ? TZ + dz : TZ - 1 - dz;
        for (let y = GY - 1; y <= TY0; y++) set(x, y, z, y === TY0 ? M.GRANITE : M.LIMESTONE);
      }
    }
    // pernas: quatro quinas grossas, travessas em cada nível e X nas quatro faces
    const LV = [0, 6, 12, 18, 24, 30, 36];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const node = (h: number, a: number, b: number): [number, number, number] => {
        const w = tw(h) - 0.9, l = lw(h) - 1.6;
        const dx = a ? w - l : w, dz = b ? w - l : w;
        return [TX + sx * dx, tyc(h), TZ + sz * dz];
      };
      for (let i = 0; i + 1 < LV.length; i++) {
        const h0 = LV[i], h1 = LV[i + 1];
        for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
          const p = node(h0, a, b), q = node(h1, a, b);
          beam(p[0], p[1], p[2], q[0], q[1], q[2], 1.15, a === 0 && b === 0 ? spark : M.EIFFEL);
        }
        // X nas faces: (0,0)-(0,1) fora em x; (0,0)-(1,0) fora em z; (1,0)-(1,1) e (0,1)-(1,1) as de dentro
        for (const [a0, b0, a1, b1] of [[0, 0, 0, 1], [0, 0, 1, 0], [1, 0, 1, 1], [0, 1, 1, 1]]) {
          const p0 = node(h0, a0, b0), p1 = node(h1, a1, b1), q0 = node(h0, a1, b1), q1 = node(h1, a0, b0);
          beam(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.72, M.EIFFEL);
          beam(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], 0.72, M.EIFFEL);
        }
        // travessas em volta da perna no nível de cima
        for (const [a0, b0, a1, b1] of [[0, 0, 0, 1], [0, 0, 1, 0], [1, 0, 1, 1], [0, 1, 1, 1]]) {
          const p = node(h1, a0, b0), q = node(h1, a1, b1);
          beam(p[0], p[1], p[2], q[0], q[1], q[2], 0.75, M.EIFFEL);
        }
      }
    }
    // os quatro arcos entre as pernas, embaixo do primeiro andar (viga dupla com raios), com lâmpadas por baixo
    for (const ax of [0, 1]) for (const sg of [-1, 1]) {
      const hs = 3, Ru = tw(hs) - lw(hs) + 0.8, Rh = 11.6;
      const pt = (th: number, ins: number): [number, number, number] => {
        const u = (Ru - ins) * Math.cos(th), h = hs + (Rh - ins) * Math.sin(th);
        const d = sg * (tw(h) - 1.3);
        return ax === 0 ? [TX + u, tyc(h), TZ + d] : [TX + d, tyc(h), TZ + u];
      };
      const N = 28;
      for (let i = 0; i < N; i++) {
        const t0 = (i / N) * Math.PI, t1 = ((i + 1) / N) * Math.PI;
        const a = pt(t0, 0), b = pt(t1, 0), c = pt(t0, 1.7), d = pt(t1, 1.7);
        beam(a[0], a[1], a[2], b[0], b[1], b[2], 0.8, M.EIFFEL);
        beam(c[0], c[1], c[2], d[0], d[1], d[2], 0.75, (x, y, z) => (mod(x + z, 2) === 0 && mod(y, 2) === 0 ? M.EIFFEL_SPARK : M.EIFFEL));
        if (i % 2 === 0) beam(a[0], a[1], a[2], d[0], d[1], d[2], 0.6, M.EIFFEL);
      }
    }
    // tronco de cima: quatro quinas que vão afinando, X nas faces, travessas
    const SV = [36, 42, 48, 54, 60, 66, 72, 78, 84, 86];
    const cn = (h: number, sx: number, sz: number): [number, number, number] => {
      const w = tw(h) - 0.8;
      return [TX + sx * w, tyc(h), TZ + sz * w];
    };
    for (let i = 0; i + 1 < SV.length; i++) {
      const h0 = SV[i], h1 = SV[i + 1];
      const rr = 1.15 - 0.35 * (h0 - 36) / 50;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const p = cn(h0, sx, sz), q = cn(h1, sx, sz);
        beam(p[0], p[1], p[2], q[0], q[1], q[2], rr, spark);
      }
      const faces: [number, number, number, number][] = [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]];
      for (const [ax0, az0, ax1, az1] of faces) {
        const p0 = cn(h0, ax0, az0), p1 = cn(h1, ax1, az1), q0 = cn(h0, ax1, az1), q1 = cn(h1, ax0, az0);
        if (h1 - h0 >= 4) {
          beam(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], 0.66, M.EIFFEL);
          beam(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], 0.66, M.EIFFEL);
        }
        const t = cn(h1, ax0, az0), u = cn(h1, ax1, az1);
        beam(t[0], t[1], t[2], u[0], u[1], u[2], 0.7, M.EIFFEL);
      }
    }
    // guia do elevador no meio do tronco
    for (let y = TY0 + 36; y <= TY0 + 86; y++) for (const x of [TX - 1, TX]) for (const z of [TZ - 1, TZ]) set(x, y, z, M.METAL_DARK);

    /** andar: laje em anel (vazio no meio), friso rendado embaixo da beirada, guarda-corpo em cima */
    const deck = (h: number, ro: number, ri: number, frieze: number) => {
      const y = TY0 + h;
      const R0 = Math.ceil(ro);
      for (let dz = -R0; dz < R0; dz++) for (let dx = -R0; dx < R0; dx++) {
        const ax = Math.abs(dx + 0.5), az = Math.abs(dz + 0.5), am = Math.max(ax, az);
        if (am > ro || (ax < ri && az < ri)) continue;
        const x = TX + dx, z = TZ + dz;
        set(x, y, z, M.EIFFEL);
        const outer = am > ro - 1, inner = Math.max(ax, az) < ri + 1 && ax < ri + 1 && az < ri + 1;
        if (outer) {
          const u = ax > az ? dz : dx;
          for (let f = 1; f <= frieze; f++) {
            const yy = y - f;
            if (f === 1 || (f === 2 && mod(u, 3) !== 1) || (f === 3 && mod(u, 3) === 0)) set(x, yy, z, f === frieze && mod(u, 3) === 0 ? M.EIFFEL_SPARK : M.EIFFEL);
          }
          if (mod(u, 2) === 0) set(x, y + 1, z, M.EIFFEL);
          set(x, y + 2, z, M.EIFFEL);
        } else if (inner) {
          if (mod(dx + dz, 2) === 0) set(x, y + 1, z, M.EIFFEL);
          set(x, y + 2, z, M.EIFFEL);
        }
      }
    };
    deck(18, tw(18) + 2.2, 5.5, 3);
    deck(36, tw(36) + 1.6, 2.6, 2);
    // pavilhões de vidro no primeiro andar (lados norte e sul)
    for (const sz of [-1, 1]) {
      const d0 = 8, d1 = 13;
      for (let dx = -6; dx <= 5; dx++) for (let d = d0; d <= d1; d++) for (let hh = 19; hh <= 23; hh++) {
        const z = sz > 0 ? TZ + d : TZ - 1 - d, x = TX + dx;
        const edge = dx === -6 || dx === 5 || d === d0 || d === d1;
        if (hh === 23) { set(x, TY0 + hh, z, M.EIFFEL); continue; }
        if (!edge) continue;
        const post = (dx === -6 || dx === 5) && (d === d0 || d === d1) || (d === d0 || d === d1) && mod(dx, 3) === 0;
        set(x, TY0 + hh, z, post || hh === 19 ? M.EIFFEL : M.GLASS);
      }
    }
    // topo: plataforma, galeria envidraçada, terraço, lanterna e o mastro das antenas
    const top = TY0 + 86;
    for (let dz = -5; dz < 5; dz++) for (let dx = -5; dx < 5; dx++) {
      const ax = Math.abs(dx + 0.5), az = Math.abs(dz + 0.5), am = Math.max(ax, az);
      const x = TX + dx, z = TZ + dz;
      set(x, top, z, M.EIFFEL);
      if (am > 4) { if (mod(dx + dz, 2) === 0) set(x, top + 1, z, M.EIFFEL); set(x, top + 2, z, M.EIFFEL_SPARK); continue; }
      if (am > 3) {
        for (let y = top + 1; y <= top + 3; y++) set(x, y, z, ax > 3 && az > 3 || mod(dx + dz, 3) === 0 ? M.EIFFEL : M.GLASS);
        set(x, top + 4, z, M.EIFFEL);
      } else set(x, top + 4, z, M.EIFFEL);
      if (am <= 2) for (let y = top + 5; y <= top + 7; y++) set(x, y, z, am > 1 ? (mod(y, 2) === 0 || (ax > 1 && az > 1) ? M.EIFFEL : 0) : M.EIFFEL);
    }
    for (let y = top + 8; y <= top + 9; y++) for (const x of [TX - 1, TX]) for (const z of [TZ - 1, TZ]) set(x, y, z, M.GILT);
    for (let y = top + 10; y <= top + 17; y++) set(TX, y, TZ, y >= top + 15 ? M.WHITE : M.METAL);
    set(TX, top + 18, TZ, M.LAMP_RED);
  }
  k.grp = 0;

  // ======================= helpers de arquitetura =======================
  /** distância (Chebyshev) de cada célula da planta até fora dela; 0 = fora */
  const distMap = (x0: number, z0: number, x1: number, z1: number, inside: (x: number, z: number) => boolean) => {
    const nx = x1 - x0 + 1, nz = z1 - z0 + 1, d = new Int16Array(nx * nz);
    const q: number[] = [];
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (!inside(x0 + x, z0 + z)) continue;
      let edge = false;
      for (let a = -1; a <= 1 && !edge; a++) for (let b = -1; b <= 1; b++) {
        const xx = x + a, zz = z + b;
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz || !inside(x0 + xx, z0 + zz)) { edge = true; break; }
      }
      d[x + nx * z] = edge ? 1 : 0;
      if (edge) q.push(x + nx * z); else d[x + nx * z] = 32767;
    }
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi], cx = c % nx, cz = (c / nx) | 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const xx = cx + a, zz = cz + b;
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
        const j = xx + nx * zz;
        if (d[j] > d[c] + 1) { d[j] = d[c] + 1; q.push(j); }
      }
    }
    return (x: number, z: number) => (x < x0 || z < z0 || x > x1 || z > z1 ? 0 : d[(x - x0) + nx * (z - z0)] === 32767 ? 0 : d[(x - x0) + nx * (z - z0)]);
  };
  const ROOF_H = [0, 0, 2, 4, 5, 6];
  /** Mansarda: quebra íngreme na beirada, depois a parte quase plana; casca de zinco (oca por dentro). */
  const mansard = (rec: BRec, mat = M.ZINC, inside?: (x: number, z: number) => boolean) => {
    const o = rec.o, top = rec.ys[o.floors];
    const ins = inside ?? ((x: number, z: number) => x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1 && (!o.inside || o.inside(x, z, o.floors - 1)));
    const dist = distMap(o.x0, o.z0, o.x1, o.z1, ins);
    k.grp = rec.g;
    for (let z = o.z0; z <= o.z1; z++) for (let x = o.x0; x <= o.x1; x++) {
      const d = dist(x, z);
      if (d < 2) continue;
      // cada degrau começa na altura de cima do anterior: a casca fica ligada pelas faces (senão vira ilha solta)
      const a = ROOF_H[Math.min(d - 1, 5)], b = ROOF_H[Math.min(d, 5)];
      for (let y = top + Math.max(1, a); y <= top + b; y++) set(x, y, z, mat);
    }
    k.grp = 0;
    return dist;
  };

  // ---------- prédios de pedra creme (o "haussmanniano") ----------
  const HL = 5, HF = 4, HN = 5;     // térreo, andares, quantos (a mansarda vem por cima)
  const hFace = (shop: boolean): Face => (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.PARIS_STONE_D;      // cunhais
    const u = mod(nx !== 0 ? z : x, 4);
    const win = u === 1 || u === 2;
    if (s === 0) {
      if (rel === 0 || rel === HL - 1) return M.PARIS_STONE_D;
      if (shop ? u !== 0 : win) return M.GLASS_DARK;
      return rel & 1 ? M.PARIS_STONE : M.PARIS_STONE_D;    // térreo rusticado
    }
    if (rel === 0) return s === 1 || s === HN - 1 ? M.PARIS_STONE_D : M.PARIS_STONE;
    return win ? M.GLASS_DARK : M.PARIS_STONE;
  };
  interface HB { rec: BRec; sides: string; awn: number; cafe: string }
  const HBS: HB[] = [];
  const hauss = (name: string, x0: number, z0: number, x1: number, z1: number, sides: string, o: { court?: Rect; shop?: boolean; awn?: number; cafe?: string } = {}) => {
    const c = o.court;
    const inside = c ? (x: number, z: number) => !(x >= c[0] && x <= c[1] && z >= c[2] && z <= c[3]) : undefined;
    const rec = B0.building({
      name, x0, z0, x1, z1, floors: HN, fh: HF, lobby: HL, inside, face: hFace(o.shop ?? true),
      roofM: M.ZINC, parapet: -1, slab: M.PARIS_STONE_D, col: M.PARIS_STONE, core: M.PARIS_STONE_D, colStep: 7, coreR: 2, lit: 0.5,
      dust: [0.88, 0.84, 0.74],
    });
    HBS.push({ rec, sides, awn: o.awn ?? 0, cafe: o.cafe ?? '' });
    return rec;
  };
  // margem norte: uma fileira de frente para o rio
  hauss('Margem norte A', 0, 0, 52, 13, 'se', { awn: 0.5, cafe: 's' });
  hauss('Margem norte B', 67, 0, 117, 13, 'swe', { awn: 0.4 });
  hauss('Margem norte C', 138, 0, 188, 13, 'swe', { awn: 0.4, cafe: 'w' });
  hauss('Margem norte D', 203, 0, 255, 13, 'sw', { awn: 0.5 });
  // quarteirões dos lados do Champ de Mars (com pátio no meio)
  hauss('Quarteirão oeste 1', 0, 88, 51, 115, 'ne', { court: [12, 39, 100, 143], awn: 0.5, cafe: 'n' });
  hauss('Quarteirão oeste 2', 0, 116, 51, 143, 'es', { court: [12, 39, 0, 131], awn: 0.3 });
  hauss('Quarteirão oeste 3', 0, 160, 51, 190, 'ne', { court: [12, 39, 172, 255], awn: 0.4, cafe: 'e' });
  hauss('Quarteirão oeste 4', 0, 191, 51, 221, 'es', { court: [12, 39, 0, 209], awn: 0.3 });
  hauss('Quarteirão oeste 5', 0, 236, 51, 255, 'ne', { awn: 0.4 });
  hauss('Quarteirão leste 1', 204, 88, 255, 115, 'nw', { court: [216, 243, 100, 143], awn: 0.5, cafe: 'w' });
  hauss('Quarteirão leste 2', 204, 116, 255, 143, 'ws', { court: [216, 243, 0, 131], awn: 0.3 });
  hauss('Quarteirão leste 3', 204, 160, 255, 190, 'nw', { court: [216, 243, 172, 255], awn: 0.4 });
  hauss('Quarteirão leste 4', 204, 191, 255, 221, 'ws', { court: [216, 243, 0, 209], awn: 0.3, cafe: 'w' });
  hauss('Quarteirão leste 5', 204, 236, 255, 255, 'nw', { awn: 0.4 });

  // ---------- Escola Militar: alas clássicas com telhado de ardósia e o pavilhão do meio com cúpula de quatro águas ----------
  const EL = 6, EF = 5;
  const classic: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.PARIS_STONE_D;
    const u = mod(nx !== 0 ? z : x, 5);
    if (s === 0) {
      if (rel === 0 || rel === EL - 1) return M.PARIS_STONE_D;
      if ((u === 2) && rel >= 1 && rel <= 4) return rel === 4 ? M.PARIS_STONE_D : M.GLASS_DARK;   // janelas em arco
      return rel & 1 ? M.PARIS_STONE : M.PARIS_STONE_D;
    }
    if (rel === 0) return M.PARIS_STONE_D;
    if (u === 2 && rel >= 1 && rel <= 3) return M.GLASS_DARK;
    return u === 0 ? M.PARIS_STONE_D : M.PARIS_STONE;      // pilastras
  };
  const PAV: Rect = [116, 139, 234, 252];
  const ecole = B0.building({
    name: 'Escola Militar', x0: 80, z0: 238, x1: 175, z1: 255, floors: 3, fh: EF, lobby: EL,
    inside: (x) => x < PAV[0] || x > PAV[1], face: classic, roofM: M.SLATE, parapet: -1,
    slab: M.PARIS_STONE_D, col: M.PARIS_STONE, core: M.PARIS_STONE_D, colStep: 7, coreR: 0, lit: 0.4, dust: [0.88, 0.84, 0.74],
  });
  mansard(ecole, M.SLATE);
  {
    // pavilhão central (estrutura própria): colunata de dois andares, frontão triangular e a cúpula quadrada
    const [x0, x1, z0, z1] = PAV, y0 = GY + 1;
    const yTop = y0 + EL + EF * 2, cx = (x0 + x1 + 1) / 2;
    const pav = B0.custom('Escola Militar: pavilhão', x0, z0, x1, z1, [y0, y0 + EL, y0 + EL + EF, yTop], [0.88, 0.84, 0.74]);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const front = z < z0 + 3;
      for (let y = y0; y <= yTop; y++) {
        const edge = x === x0 || x === x1 || z === z1 || z === z0 + 3;
        const slab = y === y0 || y === y0 + EL || y === y0 + EL + EF || y === yTop;
        if (front) {
          // pórtico: 8 colunas na frente, de 2×2
          if (y === y0 || y >= yTop - 1 || y === y0 + EL) { set(x, y, z, M.PARIS_STONE_D); continue; }
          if (y > y0 + EL && z === z0 && mod(x - x0 - 1, 3) === 0 && x > x0 && x < x1) { set(x, y, z, M.PARIS_STONE); continue; }
          if (y < y0 + EL && z === z0 && (mod(x - x0, 3) === 0 || y >= y0 + EL - 1 || x === x0 || x === x1)) { set(x, y, z, M.PARIS_STONE_D); continue; }
          continue;
        }
        if (slab) { set(x, y, z, M.PARIS_STONE_D); continue; }
        if (edge) {
          const u = mod(x - x0, 4);
          set(x, y, z, z === z0 + 3 && u === 2 && (y - y0) % EF !== 0 ? M.GLASS_DARK : M.PARIS_STONE);
        } else if (mod(x, 6) === 0 && mod(z, 6) === 0) set(x, y, z, M.PARIS_STONE);
      }
    }
    // frontão triangular sobre o pórtico
    for (let x = x0; x <= x1; x++) {
      const hh = Math.floor((Math.min(x - x0, x1 - x) + 1) * 0.45);
      for (let y = yTop + 1; y <= yTop + hh; y++) for (let z = z0; z <= z0 + 2; z++) set(x, y, z, y === yTop + hh || z === z0 ? M.PARIS_STONE_D : M.PARIS_STONE);
    }
    // cúpula de quatro águas (curva) com lanterna e o relógio na frente
    const dc = (x: number, z: number) => Math.max(Math.abs(x + 0.5 - cx), Math.abs(z + 0.5 - (z0 + 11)));
    const domeH = (r: number) => Math.round(13 * Math.sqrt(Math.max(0, 1 - (r / 8.2) ** 2)));
    for (let z = z0 + 3; z <= z0 + 18; z++) for (let x = x0 + 4; x <= x1 - 4; x++) {
      const r = dc(x, z);
      if (r > 8) continue;
      const hh = domeH(r), lo = r > 6.5 ? 1 : Math.min(hh - 1, domeH(r + 1));
      for (let y = yTop + lo; y <= yTop + hh; y++) set(x, y, z, mod(x + z, 5) === 0 && r > 7 ? M.GILT : M.LEAD);
    }
    for (let y = yTop + 14; y <= yTop + 17; y++) for (let z = z0 + 10; z <= z0 + 11; z++) for (let x = Math.floor(cx) - 1; x <= Math.floor(cx); x++) set(x, y, z, y === yTop + 17 ? M.GILT : M.LEAD);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const rr = Math.hypot(a, b);
      if (rr > 2.4) continue;
      set(Math.floor(cx) + a, yTop + 6 + b, z0 + 3, rr < 1.2 ? M.WHITE : M.GILT);
    }
    k.grp = 0;
  }

  // ---------- roupa dos prédios: janelas recuadas, sacadas de ferro, cornija, mansarda com lucarnas, chaminés, toldos ----------
  const AWN = [M.AWNING_R, M.AWNING_G, M.AWNING_B, M.AWNING_R];
  const cafes: [number, number, number, number][] = [];   // x, z da mesa, dx, dz (para fora)
  for (const hb of HBS) {
    const { rec } = hb, o = rec.o, ys = rec.ys, top = ys[o.floors];
    const dist = mansard(rec);
    k.grp = rec.g;
    for (const sd of hb.sides) {
      const alongX = sd === 'n' || sd === 's';
      const sg = sd === 's' || sd === 'e' ? 1 : -1;
      const a0 = alongX ? o.x0 : o.z0, a1 = alongX ? o.x1 : o.z1;
      const fixed = alongX ? (sg > 0 ? o.z1 : o.z0) : sg > 0 ? o.x1 : o.x0;
      const mid = (a0 + a1) >> 1;
      let awnC = pick(AWN), awnOn = R() < hb.awn;
      for (let a = a0; a <= a1; a++) {
        const fx = alongX ? a : fixed, fz = alongX ? fixed : a;
        const nx = alongX ? 0 : sg, nz = alongX ? sg : 0;
        const ox = fx + nx, oz = fz + nz;
        if (get(ox, ys[1] + 2, oz)) continue;                     // parede-meia com outro prédio
        const u = mod(a, 4), win = u === 1 || u === 2, corner = a === a0 || a === a1;
        if (mod(a, 8) === 0) { awnC = pick(AWN); awnOn = R() < hb.awn; }
        // janelas recuadas e balcões
        for (let s = 1; s < o.floors; s++) {
          for (let rel = 1; rel < HF; rel++) {
            const y = ys[s] + rel;
            if (get(fx, y, fz) === M.GLASS_DARK && !get(fx - nx, y, fz - nz)) { set(fx, y, fz, 0); set(fx - nx, y, fz - nz, M.GLASS_DARK); }
          }
          if (s === 1 || s === o.floors - 1) {
            if (!corner) { set(ox, ys[s], oz, M.PARIS_STONE_D); set(ox, ys[s] + 1, oz, M.METAL_DARK); }
            if (u === 0 && !corner) set(ox, ys[s] - 1, oz, M.PARIS_STONE_D);   // mísulas
          } else if (win && !get(fx, ys[s] + 1, fz)) set(fx, ys[s] + 1, fz, M.METAL_DARK);   // grade da janela
        }
        // cornija
        set(ox, top, oz, M.PARIS_STONE_D);
        if (mod(a, 2) === 0) set(ox, top - 1, oz, M.PARIS_STONE_D);
        // lucarnas na mansarda, em cima das janelas
        const ix = fx - nx, iz = fz - nz;
        if (win && dist(ix, iz) === 2 && !corner) { set(ix, top + 1, iz, M.GLASS_DARK); set(ix, top + 2, iz, M.PARIS_STONE); set(fx, top + 1, fz, M.PARIS_STONE_D); }
        // porta-cocheira no meio da fachada
        if (Math.abs(a - mid) <= 1) {
          for (let y = ys[0] + 1; y <= ys[0] + 3; y++) set(fx, y, fz, M.WOOD_DARK);
          set(fx, ys[0] + 4, fz, M.PARIS_STONE_D);
          continue;
        }
        // toldos das lojas (descendo para fora)
        if (awnOn && u !== 0 && !corner) {
          set(ox, ys[0] + HL - 1, oz, awnC);
          set(ox + nx, ys[0] + HL - 2, oz + nz, awnC);
        }
        // café: mesinhas na calçada
        if (hb.cafe.includes(sd) && u === 2 && !corner && Math.abs(a - mid) > 6 && R() < 0.8) cafes.push([ox + nx * 2, oz + nz * 2, nx, nz]);
      }
      if (hb.cafe.includes(sd)) {
        // toldo vermelho contínuo na frente do café
        for (let a = a0 + 1; a < a1; a++) {
          if (Math.abs(a - mid) <= 6) continue;
          const fx = alongX ? a : fixed, fz = alongX ? fixed : a;
          const nx = alongX ? 0 : sg, nz = alongX ? sg : 0;
          if (get(fx + nx, ys[1] + 2, fz + nz)) continue;
          for (let d = 1; d <= 3; d++) set(fx + nx * d, ys[0] + HL - Math.ceil(d / 2), fz + nz * d, mod(a, 2) ? M.AWNING_R : M.WHITE);
        }
      }
    }
    // chaminés: pilhas curtas de pedra no alto do telhado, com os potes de barro em cima
    for (let z = o.z0; z <= o.z1; z++) for (let x = o.x0; x <= o.x1; x++) {
      if (mod(x * 7 + z * 3, 11) !== 0 || dist(x, z) < 4) continue;
      if (mod(x, 9) > 1 && mod(z, 9) > 1) continue;
      const y0 = top + ROOF_H[Math.min(dist(x, z), 5)] + 1;
      for (const [dx, dz] of [[0, 0], [1, 0]]) {
        if (dist(x + dx, z + dz) < 4) continue;
        set(x + dx, y0, z + dz, M.PARIS_STONE_D); set(x + dx, y0 + 1, z + dz, M.PARIS_STONE_D);
        set(x + dx, y0 + 2, z + dz, M.ROOF_RED);
      }
    }
    k.grp = 0;
  }
  // mesinhas e cadeiras dos cafés (cada uma é um objeto)
  for (const [x, z, nx, nz] of cafes) {
    if (zone(x, z) !== Z_WALK || get(x, GY + 2, z)) continue;
    k.newGrp();
    set(x, GY + 2, z, M.METAL_DARK); set(x, GY + 3, z, M.WHITE);
    const px = nz !== 0 ? 1 : 0, pz = nx !== 0 ? 1 : 0;
    for (const s of [-1, 1]) if (!get(x + px * s, GY + 2, z + pz * s)) set(x + px * s, GY + 2, z + pz * s, M.PLANK);
    k.grp = 0;
  }

  // ======================= jardins: árvores, laguinho, carrossel =======================
  // laguinho do jardim oeste
  {
    const cx = 81.5, cz = 117.5;
    k.grp = 0;
    for (let z = cz - 11; z <= cz + 11; z++) for (let x = cx - 9; x <= cx + 9; x++) {
      const xi = Math.floor(x), zi = Math.floor(z);
      const r = Math.hypot((xi + 0.5 - cx) / 8, (zi + 0.5 - cz) / 10);
      if (r > 1.12) continue;
      if (r > 1) { set(xi, GY + 1, zi, M.PARIS_STONE_D); set(xi, GY + 2, zi, M.PARIS_STONE_D); H[xi + SX * zi] = GY + 2; continue; }
      set(xi, GY - 2, zi, M.STONE);
      for (let y = GY - 1; y <= GY + 2; y++) set(xi, y, zi, 0);
      H[xi + SX * zi] = GY - 2;
    }
    for (let z = Math.floor(cz - 11); z <= cz + 11; z++) for (let x = Math.floor(cx - 9); x <= cx + 9; x++) {
      const r = Math.hypot((x + 0.5 - cx) / 8, (z + 0.5 - cz) / 10);
      if (r <= 1) for (let y = GY - 1; y <= GY; y++) k.water(x, y, z);
    }
    k.critters.push({ sp: 3, n: 3, box: [76, 110, 87, 125], homeR: 7, water: true, scale: 0.45 });
  }
  // carrossel do jardim leste
  {
    const cx = 174.5, cz = 117.5, gy = GY + 2;
    const ycOf = (r: number) => gy + 9 + Math.round((7.4 - r) * 0.5);
    k.newGrp();
    for (let z = Math.floor(cz - 8); z <= cz + 8; z++) for (let x = Math.floor(cx - 8); x <= cx + 8; x++) {
      const r = Math.hypot(x + 0.5 - cx, z + 0.5 - cz), ang = Math.atan2(z + 0.5 - cz, x + 0.5 - cx);
      if (r <= 6.5) set(x, gy, z, r > 5.6 ? M.GILT : mod(Math.floor(ang * 8 / Math.PI), 2) ? M.PLANK : M.WOOD_DARK);
      if (r <= 1.3) for (let y = gy + 1; y < ycOf(r); y++) set(x, y, z, mod(y, 2) ? M.WHITE : M.GILT);
      // toldo cônico listrado
      if (r <= 7.4) {
        const yc = ycOf(r), c = mod(Math.floor((ang + Math.PI) * 12 / Math.PI), 2) ? M.AWNING_R : M.WHITE;
        set(x, yc, z, c); set(x, yc - 1, z, c);
        if (r > 6.6) { set(x, yc - 2, z, mod(Math.floor((ang + Math.PI) * 24 / Math.PI), 2) ? M.GILT : M.LAMP); }
      }
    }
    set(Math.floor(cx), gy + 14, Math.floor(cz), M.GILT); set(Math.floor(cx), gy + 15, Math.floor(cz), M.GILT);
    // cavalinhos nos varões
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, px = Math.floor(cx + Math.cos(a) * 4), pz = Math.floor(cz + Math.sin(a) * 4);
      for (let y = gy + 1; y < ycOf(Math.hypot(px + 0.5 - cx, pz + 0.5 - cz)) - 1; y++) set(px, y, pz, M.GILT);
      const tx = -Math.sin(a), tz = Math.cos(a);
      const body = i % 2 ? M.WHITE : M.TOY_C;
      for (let t = -1; t <= 1; t++) { set(Math.floor(px + tx * t + 0.5), gy + 3 + (i % 2), Math.floor(pz + tz * t + 0.5), body); }
      set(Math.floor(px + tx * 1.6 + 0.5), gy + 4 + (i % 2), Math.floor(pz + tz * 1.6 + 0.5), body);
    }
    k.lamps.push([cx, gy + 8.5, cz]);
    k.grp = 0;
  }
  // árvores: plátanos nos cais e nas avenidas, castanheiras nas aleias do Champ de Mars
  const tree = (x: number, z: number, sc = 0.48) => {
    if (get(x, k.h(x, z) + 1, z) || get(x, k.h(x, z) + 3, z)) return;
    k.oak(x, z, M.LEAF_B, M.LEAF_A, sc);
  };
  for (let x = 6; x < SX - 4; x += 12) {
    if (x > 100 && x < 156) continue;
    tree(x, 26, 0.42);
    if (!(x > 46 && x < 74) && !(x > 182 && x < 210)) tree(x + 6, 86, 0.46);
  }
  for (let z = 94; z < 224; z += 11) for (const x of [53, 66, 189, 202]) if (zone(x, z) === Z_WALK) tree(x, z, 0.44);
  for (let z = 160; z < 218; z += 8) for (const x of [70, 77, 178, 185]) tree(x, z, 0.5);
  for (let i = 0; i < 26; i++) {
    const g = GARDENS[i % 2];
    const x = g[0] + 6 + ((R() * (g[1] - g[0] - 12)) | 0), z = g[2] + 6 + ((R() * (g[3] - g[2] - 12)) | 0);
    if (Math.hypot(x - 81.5, z - 117.5) < 14 || Math.hypot(x - 174.5, z - 117.5) < 12) continue;
    if (k.free(x, z, 4)) tree(x, z, 0.5);
  }
  // canteiros de flores nas pontas dos gramados do Champ de Mars, sebes baixas
  k.looseGrp();
  for (let z = 156; z <= 217; z++) for (let x = 80; x <= 175; x++) {
    if (zone(x, z) !== Z_LAWN) continue;
    const nearPath = zone(x + 1, z) === Z_PATH || zone(x - 1, z) === Z_PATH || zone(x, z + 1) === Z_PATH || zone(x, z - 1) === Z_PATH;
    if (nearPath && mod(x + z, 2) === 0) set(x, GY + 2, z, M.METAL_DARK);           // arquinhos de ferro na beira
    else if (!nearPath && (Math.abs(z - 156) < 3 || Math.abs(z - 217) < 3) && R() < 0.5) set(x, GY + 2, z, pick([M.FLOWER_R, M.FLOWER_Y, M.FLOWER_W]));
  }
  k.grp = 0;

  // ======================= mobiliário: postes, colunas de anúncio, bancos =======================
  /** Poste parisiense (ferro escuro, lanterna). */
  function lamp(x: number, z: number, tall = 7) {
    if (get(x, k.h(x, z) + 1, z)) return;
    k.newGrp();
    const gy = k.h(x, z) + 1;
    for (let y = gy; y < gy + tall; y++) set(x, y, z, M.METAL_DARK);
    set(x, gy + tall, z, M.LAMP); set(x, gy + tall + 1, z, M.IRON_BLUE);
    k.lamps.push([x + 0.5, gy + tall + 0.5, z + 0.5]);
    k.grp = 0;
  }
  for (let x = 0; x < SX; x += 12) { if (x < 112 || x > 143) lamp(x, 27); if (x < 110 || x > 146) lamp(x, 85); }
  for (let z = 32; z <= 72; z += 10) { lamp(BRIDGE[0] + 1, z, 6); lamp(BRIDGE[1] - 1, z, 6); }
  for (let z = 92; z < 224; z += 11) for (const x of [54, 65, 190, 201]) if (zone(x, z + 5) === Z_WALK) lamp(x, z + 5);
  for (const [x, z] of [[96, 150], [159, 150], [96, 222], [159, 222], [123, 189], [132, 189]]) lamp(x, z);
  /** Coluna de anúncios: verde, cartazes coloridos, cúpula. */
  const morris = (x: number, z: number) => {
    k.newGrp();
    const gy = k.h(x, z) + 1;
    const posters = [M.PLASTER_PEACH, M.AWNING_R, M.PAINT_W, M.TOY_C];
    for (let y = gy; y <= gy + 6; y++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const band = y >= gy + 2 && y <= gy + 4 && (dx !== 0 || dz !== 0);
      const side = dx === 0 ? (dz > 0 ? 0 : 2) : dz === 0 ? (dx > 0 ? 1 : 3) : -1;
      set(x + dx, y, z + dz, band && side >= 0 ? posters[mod(side + x + z, posters.length)] : M.BR_GREEN);
    }
    set(x, gy + 7, z, M.BR_GREEN); set(x, gy + 8, z, M.GILT);
    k.grp = 0;
  };
  morris(66, 86); morris(189, 86); morris(53, 160); morris(202, 160); morris(53, 234); morris(202, 234);
  // bancos ao longo das aleias
  for (let z = 164; z < 216; z += 8) for (const x of [74, 181]) {
    k.newGrp();
    for (let dz = 0; dz < 3; dz++) { set(x, GY + 2, z + dz, M.PLANK); set(x + (x < 128 ? -1 : 1), GY + 3, z + dz, M.PLANK); }
    k.grp = 0;
  }

  // ======================= veículos =======================
  const vehicles: VehSpawn[] = [];
  const PAINTS = [0xf2f2ef, 0xe9eae6, 0xb9bec4, 0xa3a9b0, 0x2a2c30, 0x16171a, 0x5b6068, 0x3b4048, 0x1f2f52, 0x8a1d1d, 0x2f4a3a, 0xd8cfb8, 0x4a6fa0];
  const CARS: VKind[] = ['hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'van', 'suv'];
  /** veículo no centro (x,z) andando no sentido (dx,dz) — mão francesa: pela direita */
  const veh = (kind: VKind | 'car', x: number, z: number, dx: number, dz: number) => {
    const kk: VKind = kind === 'car' ? pick(CARS) : kind;
    const yaw = dx > 0 ? 0 : dx < 0 ? Math.PI : dz > 0 ? -Math.PI / 2 : Math.PI / 2;
    vehicles.push({ kind: kk, x: x + (R() - 0.5) * 0.3, z: z + (R() - 0.5) * 0.3, y: GY + 1, yaw: yaw + (R() - 0.5) * 0.04, paint: kind === 'car' ? pick(PAINTS) : undefined });
  };
  // cais norte: para leste do lado sul (z 21..24), para oeste do lado norte (z 17..20)
  veh('car', 30, 22.5, 1, 0); veh('bus', 84, 22.5, 1, 0); veh('car', 160, 22.5, 1, 0); veh('taxi', 222, 22.5, 1, 0);
  veh('car', 46, 18.5, -1, 0); veh('car', 104, 18.5, -1, 0); veh('van', 176, 18.5, -1, 0); veh('car', 240, 18.5, -1, 0);
  // cais sul
  veh('car', 20, 81.5, 1, 0); veh('taxi', 92, 81.5, 1, 0); veh('car', 170, 81.5, 1, 0); veh('police', 236, 81.5, 1, 0);
  veh('car', 60, 77.5, -1, 0); veh('bus', 150, 77.5, -1, 0); veh('car', 212, 77.5, -1, 0);
  // ponte
  veh('car', 125, 40, 0, 1); veh('taxi', 125, 62, 0, 1); veh('car', 130.5, 34, 0, -1);
  // avenidas
  veh('car', 57.5, 110, 0, 1); veh('car', 57.5, 176, 0, 1); veh('van', 61.5, 140, 0, -1); veh('car', 61.5, 206, 0, -1);
  veh('car', 193.5, 120, 0, 1); veh('taxi', 193.5, 200, 0, 1); veh('car', 197.5, 98, 0, -1); veh('car', 197.5, 166, 0, -1);
  veh('car', 30, 230.5, 1, 0); veh('bus', 170, 230.5, 1, 0); veh('car', 100, 227.5, -1, 0); veh('car', 236, 227.5, -1, 0);
  // carros estacionados junto ao meio-fio nas transversais
  for (const x of [10, 22, 34]) veh('car', x, 154, 1, 0);
  for (const x of [214, 228, 242]) veh('car', x, 149.5, -1, 0);

  // ======================= o Sena =======================
  for (let z = RZ0; z <= RZ1; z++) for (let x = 0; x < SX; x++) for (let y = bedY(z) + 1; y <= WL; y++) if (!get(x, y, z)) k.water(x, y, z);
  // patos perto do porto baixo
  k.critters.push({ sp: 3, n: 3, box: [70, 46, 110, 51], homeR: 9, water: true, scale: 0.5 });
  k.critters.push({ sp: 2, n: 4, box: [84, 160, 170, 215], homeR: 18, scale: 0.5 });

  // ---------- barcos: um laço comprido (para oeste pelo vão norte, para leste pelo vão sul) ----------
  const loop = (off: number): [number, number][] => [
    [236 - off, 35], [190, 35], [128, 35], [66, 35], [22 + off, 37], [12 + off, 48], [22 + off, 60],
    [66, 62], [128, 62], [190, 62], [236 - off, 60], [246 - off, 48],
  ];
  const boats: BoatRoute[] = [
    { kind: 'tour', path: loop(0), speed: 4.6 },
    { kind: 'barge', path: loop(4), speed: 4.6 },
    { kind: 'tour', path: loop(2), speed: 4.6 },
  ];

  // ---------- registro dos prédios para o vigia ----------
  const buildings = B0.finish(w);
  k.lamps.sort((a, b) => Math.hypot(a[0] - TX, a[2] - (TZ - 40)) - Math.hypot(b[0] - TX, b[2] - (TZ - 40)));
  k.grp = 0;
  return k.result([22, 78, 250], {
    center: [128, 56, 100], city: { buildings }, vehicles, sea: WL, swell: 0.1, waterCol: 0x4d5a4a, boats,
  });
}
