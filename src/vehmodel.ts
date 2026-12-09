// Veículos de voxel fino (1/8 do voxel do mundo): carroceria com curvas de verdade (capô, para-brisa inclinado,
// teto arqueado, cantos arredondados), vidros escuros, faróis, grade, frisos, maçanetas, retrovisores,
// rodas com pneu de banda e aro de raios, e o interior (bancos, painel, volante) que aparece pelos vidros
// e pelos buracos. Cada voxel guarda um índice da paleta do veículo e um "sombreado" (sujeira ou queimado).
import { S_METAL, S_GLASS, S_DIRT } from './materials';
import { buildPhonebox, buildPostbox, buildClock } from './props';

export const VS = 1 / 8;

// índices da paleta
export const PAINT = 1, PAINT2 = 2, SEAM = 3, TRIM = 4, CHROME = 5, GLASS = 6, HEAD = 7, TAIL = 8, TURN = 9,
  GRILLE = 10, TIRE = 11, TREAD = 12, RIM = 13, RIMD = 14, SEAT = 15, DASH = 16, PLATE = 17, PLATET = 18,
  UNDER = 19, ENGINE = 20, SIGN = 21, BEAC_R = 22, BEAC_B = 23, MIRROR = 24, CRACK = 25, WELL = 26, NPAL = 27;

/** pw: quanto da cor vem da pintura do carro (uniforme do material: a mesma malha serve para qualquer cor) */
export interface PalE { c: number; r: number; m: number; e: number; glass: boolean; s: number; pw?: number }

export type VKind = 'sedan' | 'hatch' | 'suv' | 'taxi' | 'police' | 'van' | 'pickup' | 'bus' | 'cab' | 'dd'
  | 'phonebox' | 'postbox' | 'clock' | 'monster' | 'boat';
/** raw: devolve sem a sujeira/contagem do fim (quem chamou ainda vai acrescentar peças e chamar finish) */
export interface VOpts { paint?: number; paint2?: number; seed?: number; burnt?: boolean; seats?: number; h?: number; min?: number; raw?: boolean }

export interface VModel {
  kind: VKind; nx: number; ny: number; nz: number;
  vox: Uint8Array; shade: Uint8Array; pal: PalE[];
  count: number;
  /** rodas (centro em voxels do modelo; z do lado de fora) — pontos de apoio da física */
  wheels: { x: number; y: number; z: number; r: number }[];
  /** chão do modelo (y do fundo dos pneus) e altura total */
  floorY: number;
  /** objeto parado (cabine, caixa de correio, relógio): não pega fogo nem tem tanque */
  prop?: boolean;
  /** 'back': preso na parede pelo fundo (x = 0 do modelo); sem a parede atrás, cai */
  mount?: 'back';
}

export const pe = (c: number, r: number, m = 0, e = 0, glass = false, s = S_METAL): PalE => ({ c, r, m, e, glass, s });

export function basePalette(paint: number, paint2: number, seat: number): PalE[] {
  const p: PalE[] = [];
  p[0] = pe(0, 1);
  p[PAINT] = { ...pe(paint, 0.3, 0.22), pw: 1 };
  p[PAINT2] = pe(paint2, 0.32, 0.2);
  p[SEAM] = { ...pe(mulHex(paint, 0.45), 0.5, 0.1), pw: 0.45 };
  p[TRIM] = pe(0x1c1d20, 0.72, 0.0, 0, false, S_DIRT);
  p[CHROME] = pe(0xd6dbe1, 0.14, 1.0);
  p[GLASS] = pe(0x1a2730, 0.03, 0.0, 0, true, S_GLASS);
  p[HEAD] = pe(0xfff3dc, 0.08, 0.0, 0.05, false, S_GLASS);   // carros estacionados: farol apagado
  p[TAIL] = pe(0xc8141b, 0.18, 0.0, 0.06, false, S_GLASS);
  p[TURN] = pe(0xe89a3c, 0.2, 0.0, 0.04, false, S_GLASS);
  p[GRILLE] = pe(0x121315, 0.45, 0.5);
  p[TIRE] = pe(0x202022, 0.9, 0, 0, false, S_DIRT);
  p[TREAD] = pe(0x141415, 0.97, 0, 0, false, S_DIRT);
  p[RIM] = pe(0xb9bec5, 0.24, 0.92);
  p[RIMD] = pe(0x5b6067, 0.42, 0.75);
  p[SEAT] = pe(seat, 0.95, 0, 0, false, S_DIRT);
  p[DASH] = pe(0x232427, 0.82, 0, 0, false, S_DIRT);
  p[PLATE] = pe(0xe6e9ec, 0.45, 0.1);
  p[PLATET] = pe(0x1f2329, 0.5, 0.1);
  p[UNDER] = pe(0x252629, 0.9, 0.2);
  p[ENGINE] = pe(0x3c3f45, 0.55, 0.6);
  p[SIGN] = pe(0xfff1c0, 0.3, 0, 0.75, false, S_GLASS);
  p[BEAC_R] = pe(0xff2626, 0.2, 0, 1.0, false, S_GLASS);
  p[BEAC_B] = pe(0x2f5dff, 0.2, 0, 1.0, false, S_GLASS);
  p[MIRROR] = pe(0xa9bccb, 0.04, 1.0, 0, false, S_GLASS);
  p[CRACK] = pe(0x7f8d92, 0.5, 0.0, 0, true, S_GLASS);   // vidro laminado trincado (teia esbranquiçada)
  p[WELL] = pe(0x0c0d0e, 0.96, 0.0, 0, false, S_DIRT);    // forro da caixa de roda (buraco escuro em volta do pneu)
  return p;
}

export function mulHex(c: number, k: number) {
  const r = Math.min(255, ((c >> 16) & 255) * k), g = Math.min(255, ((c >> 8) & 255) * k), b = Math.min(255, (c & 255) * k);
  return (r << 16) | (g << 8) | b;
}

export function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

interface Spec {
  L: number; W: number; clear: number; belt: number; roof: number; hoodF: number; trunkH: number;
  wsBase: number; wsTop: number; rwTop: number; rwBase: number; noseR: number; tailR: number;
  R: number; axF: number; axR: number; tumble: number; tireW: number;
  bed?: number;            // picape: caçamba de x = 1 até bed
  doors: number[];         // x das emendas das portas
  handles: number[];       // x das maçanetas
  noWheels?: boolean;      // rodas de fora (caminhão-monstro: giram e esterçam em malhas próprias)
}

const SPECS: Partial<Record<VKind, Spec>> = {
  sedan: { L: 70, W: 28, clear: 3, belt: 13, roof: 21, hoodF: 11.4, trunkH: 13.6, wsBase: 48, wsTop: 37, rwTop: 22, rwBase: 12, noseR: 7, tailR: 5, R: 5.4, axF: 55, axR: 14, tumble: 3, tireW: 5, doors: [47, 33, 21], handles: [36, 23] },
  hatch: { L: 60, W: 27, clear: 3, belt: 13, roof: 21.5, hoodF: 11.6, trunkH: 14, wsBase: 42, wsTop: 31, rwTop: 13, rwBase: 3, noseR: 7, tailR: 4, R: 5.2, axF: 48, axR: 11, tumble: 2.6, tireW: 5, doors: [41, 27], handles: [30] },
  taxi: { L: 70, W: 28, clear: 3, belt: 13, roof: 21, hoodF: 11.4, trunkH: 13.6, wsBase: 48, wsTop: 37, rwTop: 22, rwBase: 12, noseR: 7, tailR: 5, R: 5.4, axF: 55, axR: 14, tumble: 3, tireW: 5, doors: [47, 33, 21], handles: [36, 23] },
  police: { L: 70, W: 28, clear: 3, belt: 13, roof: 21, hoodF: 11.4, trunkH: 13.6, wsBase: 48, wsTop: 37, rwTop: 22, rwBase: 12, noseR: 7, tailR: 5, R: 5.4, axF: 55, axR: 14, tumble: 3, tireW: 5, doors: [47, 33, 21], handles: [36, 23] },
  suv: { L: 74, W: 30, clear: 4, belt: 16, roof: 27, hoodF: 15, trunkH: 16, wsBase: 52, wsTop: 42, rwTop: 7, rwBase: 2, noseR: 6, tailR: 4, R: 6.4, axF: 59, axR: 15, tumble: 2, tireW: 6, doors: [51, 36, 20], handles: [39, 23] },
  van: { L: 76, W: 30, clear: 4, belt: 15, roof: 32, hoodF: 14, trunkH: 15, wsBase: 63, wsTop: 53, rwTop: 2, rwBase: 1, noseR: 6, tailR: 3, R: 6, axF: 63, axR: 14, tumble: 1.2, tireW: 6, doors: [62, 48, 30], handles: [50] },
  pickup: { L: 82, W: 30, clear: 5, belt: 17, roof: 28, hoodF: 16, trunkH: 19, wsBase: 59, wsTop: 49, rwTop: 37, rwBase: 36, noseR: 5, tailR: 3, R: 6.4, axF: 66, axR: 17, tumble: 1.8, tireW: 6, bed: 34, doors: [58, 37], handles: [47] },
  // táxi preto de Londres: alto, de cabine reta (para-brisa e vidro de trás quase em pé) e capô comprido
  cab: { L: 73, W: 28, clear: 3, belt: 13.5, roof: 29, hoodF: 11.6, trunkH: 14.2, wsBase: 49, wsTop: 45, rwTop: 15, rwBase: 11, noseR: 6, tailR: 6, R: 5.6, axF: 60, axR: 13, tumble: 0.9, tireW: 5, doors: [47, 31, 16], handles: [33, 18] },
  // caminhão-monstro: carroceria de picape lá no alto (o chassi, as rodas e o resto vêm de truckmodel)
  monster: { L: 72, W: 38, clear: 26, belt: 38, roof: 49, hoodF: 36.6, trunkH: 40, wsBase: 52, wsTop: 43, rwTop: 32, rwBase: 31, noseR: 5, tailR: 3, R: 13.6, axF: 57.76, axR: 14.24, tumble: 1.8, tireW: 11, bed: 30, doors: [51, 33], handles: [42], noWheels: true },
};

/** Monta um veículo. */
export function buildVehicle(kind: VKind, o: VOpts = {}): VModel {
  if (kind === 'bus') return buildBus(o);
  if (kind === 'dd') return buildDD(o);
  if (kind === 'phonebox') return buildPhonebox();
  if (kind === 'postbox') return buildPostbox();
  if (kind === 'clock') return buildClock(o.h ?? 10, o.min ?? 9);
  const sp = SPECS[kind]!;
  const R = rng(o.seed ?? 7);
  let paint = o.paint ?? 0x9aa3ad, paint2 = o.paint2 ?? 0x1c1d20;
  if (kind === 'taxi') { paint = o.paint ?? 0xf0bf17; paint2 = 0x1a1a1a; }
  if (kind === 'cab') { paint = o.paint ?? 0x141518; paint2 = 0x1a1a1a; }
  if (kind === 'police') { paint = 0xf2f3f5; paint2 = o.paint2 ?? 0x1d3f8f; }
  const pal = basePalette(paint, paint2, o.seats ?? (R() < 0.3 ? 0x6e6455 : 0x2b2a2e));
  if (kind === 'cab') pal[SIGN] = pe(0xffb02e, 0.3, 0, 0.8, false, S_GLASS);

  const { L, W, clear, belt, roof } = sp;
  const MX = 1, MZ = 3;                          // margens (retrovisor, para-choque)
  const nx = L + MX * 2, nz = W + MZ * 2, ny = Math.ceil(roof) + 6;
  const N = nx * ny * nz;
  const vox = new Uint8Array(N), shade = new Uint8Array(N);
  const idx = (x: number, y: number, z: number) => x + nx * (z + nz * y);
  const zc = nz / 2;

  // ---------- perfil lateral (altura do topo em cada x) ----------
  const top = new Float32Array(L), bot = new Float32Array(L), hwP = new Float32Array(L);
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let x = 0; x < L; x++) {
    const xc = x + .5;
    let t: number;
    if (sp.bed !== undefined && xc < sp.bed + 1) t = belt + 2.5;                   // caçamba (paredes)
    else if (xc < sp.rwBase) t = sp.trunkH - (xc < 2 ? (2 - xc) * 0.9 : 0);
    else if (xc < sp.rwTop) t = sp.trunkH + (roof - sp.trunkH) * sm((xc - sp.rwBase) / (sp.rwTop - sp.rwBase));
    else if (xc <= sp.wsTop) { const m = (sp.rwTop + sp.wsTop) / 2, h = (sp.wsTop - sp.rwTop) / 2; t = roof + 0.6 * (1 - ((xc - m) / h) ** 2); }
    else if (xc <= sp.wsBase) { const u = (xc - sp.wsTop) / (sp.wsBase - sp.wsTop); t = roof - (roof - belt - 1) * Math.pow(u, 1.18); }
    else { const u = (xc - sp.wsBase) / (L - sp.wsBase); t = belt + 1 - (belt + 1 - sp.hoodF) * u; if (xc > L - 2.5) t -= (xc - (L - 2.5)) * 1.1; }
    top[x] = t;
    let b = clear;
    if (xc > L - 4) b += (xc - (L - 4)) * 0.8;
    if (xc < 3) b += (3 - xc) * 0.7;
    bot[x] = b;
    let hw = W / 2;
    const fx = L - sp.noseR;
    if (xc > fx) { const d = xc - fx; hw -= sp.noseR - Math.sqrt(Math.max(0, sp.noseR * sp.noseR - d * d)); }
    if (xc < sp.tailR) { const d = sp.tailR - xc; hw -= sp.tailR - Math.sqrt(Math.max(0, sp.tailR * sp.tailR - d * d)); }
    hw -= 0.7 * Math.pow((xc - L / 2) / (L / 2), 4);
    hwP[x] = hw;
  }
  const cabin = (x: number) => x + .5 >= sp.rwBase - 0.5 && x + .5 <= sp.wsBase + 0.5 && !(sp.bed !== undefined && x + .5 < sp.bed + 1);
  const hwAt = (x: number, yc: number) => {
    let hw = hwP[x];
    if (yc < clear + 2) hw -= (clear + 2 - yc) * 0.55;
    if (cabin(x) && yc > belt + 0.5) {
      const u = Math.min(1, (yc - belt) / (roof - belt));
      hw -= 1.1 + sp.tumble * u;
      if (yc > top[x] - 1.1) hw -= 1.3;
    } else if (yc > top[x] - 1.05) hw -= 1.0;
    return hw;
  };

  // ---------- volume ----------
  const inside = new Uint8Array(N);
  for (let y = 0; y < ny; y++) for (let x = 0; x < L; x++) {
    const yc = y + .5;
    if (yc < bot[x] || yc > top[x]) continue;
    const hw = hwAt(x, yc);
    for (let z = 0; z < nz; z++) if (Math.abs(z + .5 - zc) <= hw) inside[idx(x + MX, y, z)] = 1;
  }
  // caixas de roda
  const wy = sp.R + 0.0;
  const hwMid = hwP[Math.floor(L / 2)];
  const wheels: VModel['wheels'] = [];
  const well = new Uint8Array(N);
  if (!sp.noWheels) for (const ax of [sp.axR, sp.axF]) for (const s of [-1, 1]) {
    const zOut = s < 0 ? Math.floor(zc - hwMid + 1) : Math.ceil(zc + hwMid - 1) - 1;
    wheels.push({ x: ax + MX, y: wy, z: zOut, r: sp.R });
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const d = Math.hypot(x + .5 - (ax + MX), y + .5 - wy);
      const px = Math.max(0, Math.min(L - 1, x - MX));
      // a caixa nunca sobe até a pele de cima (capô/para-lama ficam inteiros)
      if (d > sp.R + 1.6 || y + .5 > Math.min(wy + sp.R + 1.8, top[px] - 1.6)) continue;
      for (let z = 0; z < nz; z++) {
        const inWell = s < 0 ? z <= zOut + sp.tireW + 2 : z >= zOut - sp.tireW - 2;
        if (inWell) { inside[idx(x, y, z)] = 0; well[idx(x, y, z)] = 1; }
      }
    }
  }
  // picape: caçamba aberta por dentro, com as caixas das rodas de trás aparecendo como "corcovas"
  const bedFloor = clear + 6;
  const hump = (x: number, y: number, z: number) => {
    for (const wh of wheels) {
      if (wh.x - MX > (sp.bed ?? 0)) continue;
      if (Math.hypot(x + .5 - wh.x, y + .5 - wh.y) > sp.R + 2.9 || y + .5 > wh.y + sp.R + 3.1) continue;
      if (wh.z < zc ? z <= wh.z + sp.tireW + 3.5 : z >= wh.z - sp.tireW - 3.5) return true;
    }
    return false;
  };
  if (sp.bed !== undefined) {
    for (let y = bedFloor; y < ny; y++) for (let x = 2 + MX; x <= sp.bed - 1 + MX; x++) for (let z = 0; z < nz; z++) {
      if (Math.abs(z + .5 - zc) < hwP[x - MX] - 1.5 && !hump(x, y, z)) inside[idx(x, y, z)] = 0;
    }
  }

  // ---------- casca (o que encosta no lado de fora) ----------
  const outside = (x: number, y: number, z: number) => x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !inside[idx(x, y, z)];
  const shell = new Uint8Array(N);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = idx(x, y, z);
    if (!inside[i]) continue;
    let o2 = false;
    for (let dy = -1; dy <= 1 && !o2; dy++) for (let dz = -1; dz <= 1 && !o2; dz++) for (let dx = -1; dx <= 1 && !o2; dx++) {
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 2) continue;
      if (outside(x + dx, y + dy, z + dz)) o2 = true;
    }
    if (o2) shell[i] = 1;
  }

  // ---------- cores da casca ----------
  const X = (x: number) => x - MX;  // x do perfil
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = idx(x, y, z);
    if (!shell[i]) continue;
    const px = X(x), yc = y + .5, dz = Math.abs(z + .5 - zc), hw = hwAt(Math.max(0, Math.min(L - 1, px)), yc);
    const oxp = outside(x + 1, y, z), oxm = outside(x - 1, y, z), oyp = outside(x, y + 1, z), oym = outside(x, y - 1, z);
    const ozs = outside(x, y, z + 1) || outside(x, y, z - 1);
    let c = PAINT;
    if (oym && y <= clear + 1) c = UNDER;
    // vidros: acima da linha de cintura, dentro da cabine
    if (cabin(px) && yc > belt + 1 && !(sp.bed !== undefined && px < sp.bed + 2)) {
      const roofZone = px + .5 >= sp.rwTop && px + .5 <= sp.wsTop;
      const isRoof = yc > top[px] - 1.6 && roofZone;
      const ws = px + .5 > sp.wsTop, rw = px + .5 < sp.rwTop;
      c = GLASS;
      if (isRoof) c = PAINT;
      else if (ws) {
        if (yc < belt + 2) c = TRIM;                                                        // borracha de baixo
        else if (dz > hw - 1.6 && yc > top[px] - 2.4) c = TRIM;                             // coluna A (fina, junto do para-brisa)
      }
      else if (rw) { if (dz > hw - 2.4 || yc < belt + 2) c = PAINT; }                      // coluna C
      else {
        // janelas laterais: colunas B (portas) e a borda de cima
        if (yc > top[px] - 2.2 && !ozs) c = PAINT;
        else if (yc > top[px] - 1.4) c = PAINT;
        else if (yc < belt + 2) c = TRIM;
        else for (const d of sp.doors.slice(1)) if (Math.abs(px + .5 - d) < 1.6) c = TRIM;
      }
      vox[i] = c;
      continue;
    }
    // frente do táxi preto: faróis redondos, grade de barras cromadas e para-choque cromado
    if (kind === 'cab' && oxp && px > L - 9 && yc <= belt + 1) {
      const e = W / 2 - dz;
      if (Math.hypot(e - 3.8, yc - (belt - 2.3)) < 2.2) c = HEAD;
      else if (e >= 7.5 && yc > clear + 3.5 && yc <= belt - 0.5) c = (z & 1) ? CHROME : GRILLE;
      else if (e >= 6.8 && e < 7.5 && yc > clear + 3.5 && yc <= belt - 0.5) c = CHROME;
      else if (yc > clear + 2.5 && yc <= clear + 3.5 && dz < 4.6) c = PLATE;
      else if (yc <= clear + 2.5) c = CHROME;
      else if (e < 1.6 && yc > belt - 3 && yc <= belt - 1.5) c = TURN;
    } else
    // frente (o desenho usa a largura nominal, assim a grade sai um retângulo limpo e não um "V")
    if (oxp && px > L - 9 && yc <= belt + 1) {
      const e = W / 2 - dz, big = kind === 'suv' || kind === 'pickup' || kind === 'van' || kind === 'monster';
      if (yc > belt - 3.2 && yc <= belt) c = e < 2.4 ? (yc > belt - 2.2 && yc <= belt - 1.2 ? TURN : HEAD) : e < 7 ? HEAD : (yc > belt - 1 ? CHROME : GRILLE);
      else if (big && yc > clear + 4.5 && e >= 7) c = (y & 1) ? GRILLE : TRIM;                    // grade alta de utilitário
      else if (!big && yc > clear + 4.5 && yc <= clear + 6.5 && e >= 4.5) c = (y & 1) ? GRILLE : TRIM;   // tomada de ar baixa
      else if (yc > clear + 2.5 && yc <= clear + 4.5 && dz < 4.6) c = PLATE;
      else if (yc <= clear + 2.5) c = TRIM;
      if (e >= 7 && e < 8 && yc <= belt && yc > (big ? clear + 4.5 : belt - 3.2)) c = CHROME;      // moldura da grade
    } else if (oxm && px < 7 && yc <= belt + 2 && sp.bed === undefined) {
      // traseira
      const e = W / 2 - dz;
      if (yc > belt - 3.2 && yc <= belt + 0.5) c = e < 2.4 && yc > belt - 2.2 && yc <= belt - 1.2 ? TURN : e < 6.5 ? TAIL : c;
      else if (yc > clear + 3.5 && yc <= clear + 5.5 && dz < 4.6) c = PLATE;
      else if (yc <= clear + 2.5) c = TRIM;
      if (yc > clear && yc < clear + 1.5 && Math.abs(z + .5 - (zc + 7)) < 1.2) c = CHROME; // escapamento
    } else if (oxm && sp.bed !== undefined && px < 3) {
      // tampa da caçamba
      const e = W / 2 - dz;
      if (yc > belt - 2.5 && yc <= belt + 1 && e < 3.5) c = TAIL;
      else if (yc <= clear + 2.5) c = CHROME;
      else if (yc > clear + 4 && yc <= clear + 6 && dz < 4.6) c = PLATE;
    } else if (ozs && !oyp) {
      // laterais: saia preta, emendas de porta, maçanetas
      if (yc <= clear + 1.5) c = TRIM;
      else {
        for (const d of sp.doors) if (Math.abs(px + .5 - d) < 0.55 && yc <= belt + 0.5) c = SEAM;
        for (const hx of sp.handles) if (px + .5 > hx - 1.5 && px + .5 < hx + 1.5 && Math.abs(yc - (belt - 1.5)) < 0.6) c = CHROME;
      }
    }
    // para-lamas: borda preta em volta das rodas
    for (const wh of wheels) {
      const d = Math.hypot(x + .5 - wh.x, yc - wh.y);
      if (d < sp.R + 2.7 && yc < wh.y + sp.R + 2.7 && dz > hw - sp.tireW - 3) {
        if (c === SEAM) c = PAINT;
        if ((kind === 'suv' || kind === 'pickup') && c === PAINT && !oyp) c = TRIM;   // para-lama de plástico
      }
      // borda da caixa de roda (só nas faces de lado/baixo: o capô em cima continua pintado)
      if (d < sp.R + 2.3 && dz > hw - sp.tireW - 3 && !oyp && (oym || d < sp.R + 1.8)) c = TRIM;
    }
    // dentro da caixa de roda (virado para o vão, não para fora do carro): preto fosco
    {
      const so = z + .5 > zc ? 1 : -1;
      const isW = (a: number, b: number, c: number) => a >= 0 && b >= 0 && c >= 0 && a < nx && b < ny && c < nz && well[idx(a, b, c)] === 1;
      const facesWell = isW(x + 1, y, z) || isW(x - 1, y, z) || isW(x, y - 1, z) || isW(x, y + 1, z) || isW(x, y, z + so) || isW(x, y, z - so);
      const facesOut = outside(x, y, z + so) && !isW(x, y, z + so);
      if (facesWell && !facesOut && !oyp) c = WELL;
    }
    // forro da caçamba (plástico escuro no fundo, nas paredes de dentro e nas caixas de roda)
    if (sp.bed !== undefined && px >= 2 && px <= sp.bed - 1 && y >= bedFloor - 1 && yc < belt + 1.6 && !outside(x, y, z + (z + .5 > zc ? 1 : -1))) c = TRIM;
    // faixa quadriculada do táxi / porta da viatura
    if (kind === 'taxi' && ozs && Math.abs(yc - (belt - 4)) < 1 && px > 14 && px < 56) c = ((px >> 1) + y) & 1 ? PAINT2 : PLATE;
    if (kind === 'police' && ozs && c === PAINT && yc > clear + 2 && yc < belt - 0.5 && px > sp.doors[2] && px < sp.doors[0]) c = PAINT2;
    if (kind === 'suv' && ozs && yc <= clear + 3.5 && c === PAINT) c = TRIM;
    vox[i] = c;
  }

  // ---------- interior ----------
  const inr = (x: number, y: number, z: number) => inside[idx(x, y, z)] && !shell[idx(x, y, z)];
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = idx(x, y, z);
    if (!inr(x, y, z)) continue;
    const px = X(x);
    if (px + .5 > sp.wsBase + 2) { if (y < belt - 1 && Math.abs(z + .5 - zc) < hwP[px] - 3.5 && px < L - 6) vox[i] = ENGINE; continue; }
    if (y <= clear + 1) vox[i] = DASH;   // assoalho
  }
  const put = (x: number, y: number, z: number, c: number) => { if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && inr(x, y, z)) vox[idx(x, y, z)] = c; };
  const seatBlock = (x0: number, x1: number, z0: number, z1: number, back: number) => {
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = clear + 2; y <= clear + 4; y++) put(x + MX, y, z, SEAT);
    for (let x = x0 - 2; x <= x0 - 1; x++) for (let z = z0; z <= z1; z++) for (let y = clear + 2; y <= back; y++) put(x + MX, y, z, SEAT);
  };
  {
    const fx0 = sp.wsBase - 15, rz = Math.floor(zc);
    seatBlock(fx0, fx0 + 6, rz - 11, rz - 3, belt + 5);
    seatBlock(fx0, fx0 + 6, rz + 2, rz + 10, belt + 5);
    for (let x = fx0; x <= sp.wsBase - 5; x++) for (let z = rz - 2; z <= rz + 1; z++) for (let y = clear + 2; y <= clear + 4; y++) put(x + MX, y, z, DASH);
    if (sp.bed === undefined && kind !== 'van') {
      const rx0 = Math.max(sp.rwBase + 4, fx0 - 14);
      if (rx0 + 6 < fx0 - 2) seatBlock(rx0, rx0 + 6, rz - 11, rz + 10, belt + 4);
    }
    // painel e volante
    for (let x = sp.wsBase - 4; x <= sp.wsBase; x++) for (let z = 0; z < nz; z++) for (let y = belt - 3; y <= belt + 1; y++) put(x + MX, y, z, DASH);
    const sx = sp.wsBase - 6 + MX, sy = belt + 1, sz = rz - 7;
    for (let y = sy - 3; y <= sy + 3; y++) for (let z = sz - 3; z <= sz + 3; z++) {
      const r = Math.hypot(y - sy, z - sz);
      if (Math.abs(r - 2.4) < 0.6 || (r < 1 && y <= sy)) put(sx, y, z, TRIM);
    }
  }

  // ---------- retrovisores ----------
  for (const s of [-1, 1]) {
    const xm = sp.wsBase - 2 + MX, ym = belt + 1;
    for (let k = 0; k < 3; k++) {
      const zz = s < 0 ? Math.floor(zc - hwAt(sp.wsBase - 2, ym + .5) - 1 - k + 1) : Math.ceil(zc + hwAt(sp.wsBase - 2, ym + .5) + k - 1);
      for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 2; dy++) {
        const x = xm + dx - 1, y = ym + dy;
        if (zz < 0 || zz >= nz) continue;
        const i = idx(x, y, zz);
        if (vox[i]) continue;
        vox[i] = dx === 0 && k > 0 ? MIRROR : k === 0 ? TRIM : PAINT;
      }
    }
  }

  // ---------- rodas ----------
  for (const wh of wheels) {
    const s = wh.z < zc ? -1 : 1;
    for (let k = 0; k < sp.tireW; k++) {
      const z = wh.z - s * k;   // de fora para dentro
      if (z < 0 || z >= nz) continue;
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const dx = x + .5 - wh.x, dy = y + .5 - wh.y, r = Math.hypot(dx, dy);
        if (r > sp.R) continue;
        const a = Math.atan2(dy, dx);
        let c = 0;
        if (r > sp.R - 1.7) c = r > sp.R - 0.7 && (Math.floor((a + Math.PI) * sp.R / 1.45) & 1) && k > 0 && k < sp.tireW - 1 ? TREAD : TIRE;
        else if (k === 0) c = 0;                                        // aro fica para dentro do pneu
        else if (k === 1) {
          // aro: borda clara e o miolo liso mais escuro (anel fininho em raio pequeno vira "pontinhos" = rostinho)
          if (r > sp.R - 2.6) c = RIM;
          else if (r < 1.1) c = CHROME;
          else c = RIMD;
        } else if (k === 2) c = r < sp.R - 1.7 ? RIMD : c;              // disco de freio / fundo
        else if (r < 1.5) c = RIMD;                                     // eixo
        if (c) { const i = idx(x, y, z); vox[i] = c; }
      }
    }
  }

  // ---------- variações ----------
  const roofMidX = Math.round((sp.rwTop + sp.wsTop) / 2) + MX;
  const roofY = Math.floor(roof) + 1;
  if (kind === 'cab') {
    const sx = sp.wsTop + MX - 2;
    for (let x = sx - 2; x <= sx; x++) for (let z = Math.floor(zc) - 4; z <= Math.floor(zc) + 3; z++) for (let y = roofY; y <= roofY + 1; y++)
      vox[idx(x, y, z)] = y === roofY ? TRIM : SIGN;
  }
  if (kind === 'taxi') {
    for (let x = roofMidX - 3; x <= roofMidX + 2; x++) for (let z = Math.floor(zc) - 6; z <= Math.floor(zc) + 5; z++) for (let y = roofY; y <= roofY + 2; y++) {
      vox[idx(x, y, z)] = y === roofY ? TRIM : (y === roofY + 1 && (x === roofMidX - 3 || x === roofMidX + 2) && ((z & 1) === 0)) ? PAINT2 : SIGN;
    }
  }
  if (kind === 'police') {
    for (let x = roofMidX - 2; x <= roofMidX + 1; x++) for (let z = Math.floor(zc) - 10; z <= Math.floor(zc) + 9; z++) for (let y = roofY; y <= roofY + 1; y++) {
      const dz = z + .5 - zc;
      vox[idx(x, y, z)] = y === roofY ? TRIM : Math.abs(dz) < 1.5 ? TRIM : dz < 0 ? BEAC_R : BEAC_B;
    }
  }
  if (kind === 'suv') {
    // bagageiro no teto
    for (let x = sp.rwTop + MX; x <= sp.wsTop + MX - 1; x++) for (const s of [-1, 1]) {
      const z = s < 0 ? Math.floor(zc - hwAt(Math.floor(L / 2), roof - 1) + 1) : Math.ceil(zc + hwAt(Math.floor(L / 2), roof - 1) - 2);
      if ((x - sp.rwTop) % 12 === 0 || true) vox[idx(x, roofY, z)] = TRIM;
    }
  }

  const m: VModel = { kind, nx, ny, nz, vox, shade, pal, count: 0, wheels, floorY: 0 };
  if (o.raw) return m;
  finish(m, R, !!o.burnt);
  return m;
}

/** Ônibus urbano: caixa comprida, muitas janelas, portas de vidro, letreiro aceso e rodas grandes. */
function buildBus(o: VOpts): VModel {
  const R = rng(o.seed ?? 11);
  const paint = o.paint ?? 0x3fae8c, paint2 = o.paint2 ?? 0xf1f1ee;
  const pal = basePalette(paint, paint2, 0x3c4f73);
  pal[SIGN] = pe(0xffb32a, 0.3, 0, 0.9, false, S_GLASS);
  const L = 176, W = 40, clear = 4, belt = 19, roof = 46, Rw = 7.4, tireW = 6;
  const MX = 1, MZ = 3, nx = L + 2 * MX, nz = W + 2 * MZ, ny = roof + 4;
  const N = nx * ny * nz, vox = new Uint8Array(N), shade = new Uint8Array(N);
  const idx = (x: number, y: number, z: number) => x + nx * (z + nz * y);
  const zc = nz / 2;
  const inside = new Uint8Array(N);
  const hwAt = (x: number, yc: number) => {
    let hw = W / 2;
    const e = Math.min(x + .5, L - x - .5);
    if (e < 3) hw -= (3 - e) * 0.9;
    if (yc > roof - 2) hw -= (yc - (roof - 2)) * 1.1;
    if (yc < clear + 2) hw -= (clear + 2 - yc) * 0.5;
    return hw;
  };
  for (let y = clear; y < roof; y++) for (let x = 0; x < L; x++) {
    const yc = y + .5;
    // frente levemente inclinada no para-brisa
    if (x + .5 > L - 2 && yc > belt + 2) { if (x + .5 > L - 2 + (yc - belt) * 0.04) continue; }
    const hw = hwAt(x, yc);
    for (let z = 0; z < nz; z++) if (Math.abs(z + .5 - zc) <= hw) inside[idx(x + MX, y, z)] = 1;
  }
  const wheels: VModel['wheels'] = [];
  for (const ax of [30, 150]) for (const s of [-1, 1]) {
    const zOut = s < 0 ? Math.floor(zc - W / 2 + 1) : Math.ceil(zc + W / 2 - 1) - 1;
    wheels.push({ x: ax + MX, y: Rw, z: zOut, r: Rw });
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const d = Math.hypot(x + .5 - (ax + MX), y + .5 - Rw);
      if (d > Rw + 1.6) continue;
      for (let z = 0; z < nz; z++) if (s < 0 ? z <= zOut + tireW + 2 : z >= zOut - tireW - 2) inside[idx(x, y, z)] = 0;
    }
  }
  const outside = (x: number, y: number, z: number) => x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !inside[idx(x, y, z)];
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = idx(x, y, z);
    if (!inside[i]) continue;
    let sh = false;
    for (let dy = -1; dy <= 1 && !sh; dy++) for (let dz = -1; dz <= 1 && !sh; dz++) for (let dx = -1; dx <= 1 && !sh; dx++) {
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 2) continue;
      if (outside(x + dx, y + dy, z + dz)) sh = true;
    }
    if (!sh) {
      // interior: assoalho e bancos em fileira
      const px = x - MX;
      if (y <= clear + 1) vox[i] = DASH;
      else if (y <= clear + 5 && px > 14 && px < L - 22 && (px % 16) < 7 && Math.abs(z + .5 - zc) > 4) vox[i] = SEAT;
      else if (y <= belt + 2 && px > 14 && px < L - 22 && (px % 16) < 2 && Math.abs(z + .5 - zc) > 4) vox[i] = SEAT;
      continue;
    }
    const px = x - MX, yc = y + .5, dz = Math.abs(z + .5 - zc), hw = hwAt(px, yc);
    const oxp = outside(x + 1, y, z), oxm = outside(x - 1, y, z), oyp = outside(x, y + 1, z), oym = outside(x, y - 1, z);
    let c = PAINT;
    if (oym && y <= clear + 1) c = UNDER;
    else if (oyp) c = PAINT2;
    else if (oxp && px > L - 4) {
      // frente: para-brisa grande, letreiro em cima, faróis embaixo
      if (yc > roof - 6) c = yc > roof - 5.5 && yc < roof - 1.5 && dz < hw - 2 ? ((((z >> 1) + (y >> 1)) & 3) === 0 ? PLATET : SIGN) : PAINT2;
      else if (yc > belt) c = dz > hw - 1.5 ? TRIM : GLASS;
      else if (yc > belt - 4 && dz > hw - 6) c = HEAD;
      else if (yc <= clear + 3) c = TRIM;
      else if (yc > clear + 4 && yc < clear + 7 && dz < 5) c = PLATE;
    } else if (oxm && px < 3) {
      if (yc > belt + 4 && yc < roof - 4 && dz < hw - 3) c = GLASS;
      else if (yc > belt - 3 && yc < belt + 2 && dz > hw - 5) c = TAIL;
      else if (yc <= clear + 3) c = TRIM;
      else if (yc > roof - 4) c = PAINT2;
    } else {
      // laterais: janelas com colunas, faixa branca, portas
      const door = (px > L - 22 && px < L - 6) || (px > 84 && px < 100);
      if (yc > belt + 1 && yc < roof - 4) c = (px % 16 < 2) && !door ? PAINT2 : GLASS;
      else if (yc >= roof - 4) c = PAINT2;
      else if (yc <= clear + 1.5) c = TRIM;
      if (door && yc > clear + 1.5 && yc < roof - 4) c = (Math.abs(px + .5 - (px > 100 ? L - 14 : 92)) < 0.6 || yc < clear + 3 || (yc > belt - 1 && yc < belt + 1)) ? TRIM : GLASS;
      if (Math.abs(yc - (belt - 1)) < 1 && !door && c === PAINT) c = PAINT2;
    }
    for (const wh of wheels) {
      const d = Math.hypot(x + .5 - wh.x, yc - wh.y);
      if (d < Rw + 2.3 && dz > hw - tireW - 3 && (oym || d < Rw + 1.8)) c = TRIM;
    }
    vox[i] = c;
  }
  for (const wh of wheels) {
    const s = wh.z < zc ? -1 : 1;
    for (let k = 0; k < tireW; k++) {
      const z = wh.z - s * k;
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const dx = x + .5 - wh.x, dy = y + .5 - wh.y, r = Math.hypot(dx, dy);
        if (r > Rw) continue;
        const a = Math.atan2(dy, dx);
        let c = 0;
        if (r > Rw - 2) c = r > Rw - 0.7 && (Math.floor((a + Math.PI) * Rw / 1.5) & 1) && k > 0 && k < tireW - 1 ? TREAD : TIRE;
        else if (k === 0) c = 0;
        else if (k === 1) c = r > Rw - 3 ? RIM : r > Rw - 3.8 ? RIMD : r < 1.6 ? CHROME : RIM;   // anéis concêntricos
        else c = r < Rw - 2 ? RIMD : 0;
        if (c) vox[idx(x, y, z)] = c;
      }
    }
  }
  const m: VModel = { kind: 'bus', nx, ny, nz, vox, shade, pal, count: 0, wheels, floorY: 0 };
  finish(m, R, !!o.burnt);
  return m;
}

/**
 * Ônibus de dois andares de Londres: vermelho, faixa de janelas escuras em cada andar, letreiro de destino
 * entre os andares na frente, teto arredondado, escada (janela comprida) e portas do lado da calçada.
 */
function buildDD(o: VOpts): VModel {
  const R = rng(o.seed ?? 13);
  const paint = o.paint ?? 0xb3141b, paint2 = o.paint2 ?? 0xe4d9bf;
  const pal = basePalette(paint, paint2, 0x7a2a33);
  pal[SIGN] = pe(0xffb02e, 0.3, 0, 0.9, false, S_GLASS);
  const L = 176, W = 40, clear = 4, roof = 70, Rw = 7.4, tireW = 6;
  const b1 = 18, w1 = 34, b2 = 43, w2 = 60;            // janelas: andar de baixo b1..w1, de cima b2..w2
  const MX = 1, MZ = 3, nx = L + 2 * MX, nz = W + 2 * MZ, ny = roof + 3;
  const N = nx * ny * nz, vox = new Uint8Array(N), shade = new Uint8Array(N);
  const idx = (x: number, y: number, z: number) => x + nx * (z + nz * y);
  const zc = nz / 2;
  const inside = new Uint8Array(N);
  const hwAt = (x: number, yc: number) => {
    let hw = W / 2;
    const e = Math.min(x + .5, L - x - .5);
    if (e < 3) hw -= (3 - e) * 0.9;
    if (yc > roof - 4) hw -= ((yc - (roof - 4)) / 4) ** 2 * 4;          // teto arredondado
    if (yc < clear + 2) hw -= (clear + 2 - yc) * 0.5;
    return hw;
  };
  for (let y = clear; y < roof; y++) for (let x = 0; x < L; x++) {
    const yc = y + .5;
    // quinas de cima arredondadas na frente e atrás
    const ex = Math.min(x + .5, L - x - .5);
    if (yc > roof - 5 && ex < 5 && Math.hypot(5 - ex, yc - (roof - 5)) > 5) continue;
    const hw = hwAt(x, yc);
    for (let z = 0; z < nz; z++) if (Math.abs(z + .5 - zc) <= hw) inside[idx(x + MX, y, z)] = 1;
  }
  const wheels: VModel['wheels'] = [];
  for (const ax of [30, 136]) for (const s of [-1, 1]) {
    const zOut = s < 0 ? Math.floor(zc - W / 2 + 1) : Math.ceil(zc + W / 2 - 1) - 1;
    wheels.push({ x: ax + MX, y: Rw, z: zOut, r: Rw });
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const d = Math.hypot(x + .5 - (ax + MX), y + .5 - Rw);
      if (d > Rw + 1.6) continue;
      for (let z = 0; z < nz; z++) if (s < 0 ? z <= zOut + tireW + 2 : z >= zOut - tireW - 2) inside[idx(x, y, z)] = 0;
    }
  }
  const outside = (x: number, y: number, z: number) => x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !inside[idx(x, y, z)];
  // portas do lado da calçada (+z): na frente e no meio
  const doorF = (px: number) => px > L - 24 && px < L - 8, doorM = (px: number) => px > 78 && px < 96;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = idx(x, y, z);
    if (!inside[i]) continue;
    let sh = false;
    for (let dy = -1; dy <= 1 && !sh; dy++) for (let dz = -1; dz <= 1 && !sh; dz++) for (let dx = -1; dx <= 1 && !sh; dx++) {
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 2) continue;
      if (outside(x + dx, y + dy, z + dz)) sh = true;
    }
    const px = x - MX, yc = y + .5, dz = Math.abs(z + .5 - zc), hw = hwAt(px, yc);
    if (!sh) {
      // dentro: dois pisos e fileiras de bancos
      if (y <= clear + 1 || (y >= 38 && y <= 39)) vox[i] = DASH;
      else if (((y > clear + 1 && y <= clear + 5) || (y > 39 && y <= 44)) && px > 12 && px < L - 26 && (px % 14) < 6 && dz > 4) vox[i] = SEAT;
      else if (((y > clear + 5 && y <= b1 + 2) || (y > 44 && y <= b2 + 3)) && px > 12 && px < L - 26 && (px % 14) < 2 && dz > 4) vox[i] = SEAT;
      continue;
    }
    const oxp = outside(x + 1, y, z), oxm = outside(x - 1, y, z), oyp = outside(x, y + 1, z), oym = outside(x, y - 1, z);
    const kerb = z + .5 > zc;
    let c = PAINT;
    if (oym && y <= clear + 1) c = UNDER;
    else if (oyp && yc > roof - 2) c = PAINT;
    else if (oxp && px > L - 4) {
      // frente: para-brisa de baixo, letreiro, as duas janelas de cima
      if (yc > b1 && yc <= w1 + 1) c = dz > hw - 1.5 ? TRIM : GLASS;
      else if (yc > w1 + 2 && yc <= b2 - 1) c = dz < hw - 4 ? (yc > w1 + 3 && yc < b2 - 2 && ((((z >> 1) + y) & 3) !== 0) && dz < hw - 6 ? SIGN : PLATET) : PAINT;
      else if (yc > b2 && yc <= w2) c = dz > hw - 1.5 || dz < 1 ? TRIM : GLASS;
      else if (yc > b1 - 5 && yc <= b1 - 1 && dz > hw - 6) c = HEAD;
      else if (yc > clear + 5 && yc <= b1 - 1 && dz < hw - 8) c = (y & 1) ? GRILLE : TRIM;
      else if (yc > clear + 2.5 && yc <= clear + 5 && dz < 5) c = PLATE;
      else if (yc <= clear + 2.5) c = TRIM;
    } else if (oxm && px < 3) {
      // traseira: janela de cima, grade do motor, lanternas
      if (yc > b2 + 2 && yc <= w2 - 2 && dz < hw - 4) c = GLASS;
      else if (yc > b1 + 4 && yc <= w1 - 2 && dz < hw - 6) c = GRILLE;
      else if (yc > b1 - 4 && yc <= b1 + 2 && dz > hw - 5) c = TAIL;
      else if (yc > clear + 3 && yc <= clear + 5.5 && dz < 5) c = PLATE;
      else if (yc <= clear + 2.5) c = TRIM;
    } else if (!oyp) {
      // laterais: faixa de vidro escuro em cada andar, colunas finas, filete creme entre os andares
      const door = kerb && (doorF(px) || doorM(px));
      if ((yc > b1 && yc <= w1) || (yc > b2 && yc <= w2)) c = (px % 18 < 1.5) && !door ? TRIM : GLASS;
      else if (Math.abs(yc - 38.5) < 0.6) c = PAINT2;
      else if (yc <= clear + 1.5) c = TRIM;
      // janela comprida da escada, perto da porta do meio (lado de fora)
      if (!kerb && px > 70 && px < 100 && yc > w1 && yc <= b2) c = GLASS;
      if (door && yc > clear + 1.5 && yc <= w1) c = (Math.abs(px + .5 - (doorF(px) ? L - 16 : 87)) < 0.6 || yc < clear + 3) ? TRIM : GLASS;
    }
    for (const wh of wheels) {
      const d = Math.hypot(x + .5 - wh.x, yc - wh.y);
      if (d < Rw + 2.3 && dz > hw - tireW - 3 && (oym || d < Rw + 1.8)) c = TRIM;
    }
    vox[i] = c;
  }
  for (const wh of wheels) {
    const s = wh.z < zc ? -1 : 1;
    for (let k = 0; k < tireW; k++) {
      const z = wh.z - s * k;
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const dx = x + .5 - wh.x, dy = y + .5 - wh.y, r = Math.hypot(dx, dy);
        if (r > Rw) continue;
        const a = Math.atan2(dy, dx);
        let c = 0;
        if (r > Rw - 2) c = r > Rw - 0.7 && (Math.floor((a + Math.PI) * Rw / 1.5) & 1) && k > 0 && k < tireW - 1 ? TREAD : TIRE;
        else if (k === 0) c = 0;
        else if (k === 1) c = r > Rw - 3 ? RIM : r < 1.6 ? CHROME : RIMD;
        else c = r < Rw - 2 ? RIMD : 0;
        if (c) vox[idx(x, y, z)] = c;
      }
    }
  }
  const m: VModel = { kind: 'dd', nx, ny, nz, vox, shade, pal, count: 0, wheels, floorY: 0 };
  finish(m, R, !!o.burnt);
  return m;
}

/** Sujeira embaixo, conta os voxels e, se for o caso, queima (lataria preta, sem vidro, pneu derretido). */
export function finish(m: VModel, R: () => number, burnt: boolean) {
  const { nx, ny, nz, vox, shade } = m;
  let n = 0;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = x + nx * (z + nz * y), c = vox[i];
    if (!c) continue;
    if (burnt) {
      if (c === GLASS || c === HEAD || c === TAIL || c === TURN || c === MIRROR || c === SIGN || c === BEAC_B || c === BEAC_R) { vox[i] = R() < 0.12 ? TRIM : 0; if (!vox[i]) continue; }
      else if ((c === TIRE || c === TREAD) && R() < 0.55) { vox[i] = 0; continue; }
      else if (c === SEAT && R() < 0.5) { vox[i] = 0; continue; }
      shade[i] = 150 + Math.floor(R() * 105);
      if (c === PAINT || c === PAINT2 || c === SEAM) shade[i] = R() < 0.2 ? 130 + Math.floor(R() * 20) : 185 + Math.floor(R() * 70);
    } else {
      // poeira da rua embaixo, mais forte perto do chão
      const k = Math.max(0, 1 - y / 9);
      if (k > 0 && c !== GLASS) shade[i] = Math.min(110, Math.floor(k * 70 + R() * 30));
    }
    n++;
  }
  m.count = n;
}
