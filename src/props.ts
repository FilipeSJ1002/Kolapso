// Objetos de voxel fino (1/8 do voxel do mundo) que ficam parados nos mapas: cabine telefônica vermelha,
// caixa de correio redonda e o mostrador da torre do relógio (com os ponteiros na hora de verdade).
// Usam o mesmo sistema dos carros (furam, amassam, voam na explosão e caem quando o apoio some),
// mas não pegam fogo. O mostrador fica preso na parede (mount 'back'): sem a parede atrás, ele despenca.
import { S_METAL, S_GLASS, S_STONE } from './materials';
import type { VModel, PalE, VKind } from './vehmodel';

const pe = (c: number, r: number, m = 0, e = 0, glass = false, s = S_METAL): PalE => ({ c, r, m, e, glass, s });

function blank(kind: VKind, nx: number, ny: number, nz: number, pal: PalE[]): VModel {
  const N = nx * ny * nz;
  return { kind, nx, ny, nz, vox: new Uint8Array(N), shade: new Uint8Array(N), pal, count: 0, wheels: [], floorY: 0, prop: true };
}
function count(m: VModel) {
  let n = 0;
  for (let i = 0; i < m.vox.length; i++) if (m.vox[i]) n++;
  m.count = n;
  return m;
}

// ---------------------------------------------------------------- cabine telefônica
const PB_RED = 1, PB_GLASS = 2, PB_SIGN = 3, PB_INK = 4, PB_DARK = 5, PB_FLOOR = 6;

/** Cabine telefônica vermelha (desenho nosso): 15 × 15 de base (~0,95 m), 2,5 m de altura, vidraças grandes,
 *  teto reto com tampa baixa e a plaquinha com um fone no alto de cada face. */
/** Fone desenhado na plaquinha de cima (X = tinta), de cima para baixo, 11 colunas (u de 2 a 12). */
const PHONE_ICON = ['...XXXXX...', '..XX...XX..', '..X.....X..'];

export function buildPhonebox(): VModel {
  const pal: PalE[] = [];
  pal[0] = pe(0, 1);
  pal[PB_RED] = { ...pe(0xb3121b, 0.38, 0.25), pw: 1 };
  pal[PB_GLASS] = pe(0x24343b, 0.04, 0, 0, true, S_GLASS);
  pal[PB_SIGN] = pe(0xf3efe2, 0.35, 0, 0.7, false, S_GLASS);   // plaquinha com o fone, acesa à noite
  pal[PB_INK] = pe(0x18191b, 0.5);
  pal[PB_DARK] = pe(0x141416, 0.6, 0.3);
  pal[PB_FLOOR] = pe(0x5c5a55, 0.9, 0, 0, false, S_STONE);
  const nx = 17, nz = 17, ny = 40;
  const m = blank('phonebox', nx, ny, nz, pal);
  const set = (x: number, y: number, z: number, c: number) => { if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) m.vox[x + nx * (z + nz * y)] = c; };
  const B0 = 1, B1 = 15;                       // caixa de 15 (x e z de 1 a 15)
  // base
  for (let y = 0; y <= 1; y++) for (let z = B0; z <= B1; z++) for (let x = B0; x <= B1; x++) set(x, y, z, y === 0 ? PB_FLOOR : PB_RED);
  // paredes: y de 2 a 33 (v = y - 2)
  for (let y = 2; y <= 33; y++) {
    const v = y - 2;
    for (let a = B0; a <= B1; a++) for (const side of [0, 1, 2, 3]) {
      // cada face: u vai de 0 a 14 ao longo dela
      const u = a - B0;
      const post = u <= 1 || u >= 13;
      let c = PB_RED, deep = false;
      if (!post) {
        if (v <= 1 || v === 26 || v >= 30) c = PB_RED;                                // trilhos e cornija
        else if (v >= 27 && v <= 29) c = PHONE_ICON[29 - v].charCodeAt(u - 2) === 88 ? PB_INK : PB_SIGN;   // plaquinha com o fone
        else if (u === 7 || v === 9 || v === 18) c = PB_RED;                         // caixilho: vidraças grandes
        else { c = PB_GLASS; deep = true; }                                           // vidro um pouquinho para dentro
      }
      let x = 0, z = 0, ix = 0, iz = 0;
      if (side === 0) { x = B0; z = a; ix = 1; }
      else if (side === 1) { x = B1; z = a; ix = -1; }
      else if (side === 2) { z = B0; x = a; iz = 1; }
      else { z = B1; x = a; iz = -1; }
      if (deep) set(x + ix, y, z + iz, c);
      else set(x, y, z, c);
    }
  }
  // maçaneta da porta (face x = B0)
  for (let y = 15; y <= 16; y++) set(B0 - 1, y, B1 - 3, PB_DARK);
  // cornija saliente e teto reto com uma tampa baixa de quatro águas
  for (let y = 34; y <= 35; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const e = Math.max(Math.abs(x - 8), Math.abs(z - 8));
    if (e <= (y === 34 ? 8 : 7.5)) set(x, y, z, PB_RED);
  }
  for (let y = 36; y <= 38; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const e = Math.max(Math.abs(x - 8), Math.abs(z - 8));
    if (e <= 6.5 - (y - 36) * 2.4) set(x, y, z, y === 36 ? PB_DARK : PB_RED);
  }
  // dentro: chão e o telefone preto na parede do fundo (+x)
  for (let z = B0 + 1; z < B1; z++) for (let x = B0 + 1; x < B1; x++) set(x, 2, z, PB_FLOOR);
  for (let y = 17; y <= 21; y++) for (let z = 7; z <= 9; z++) for (let x = B1 - 3; x <= B1 - 2; x++) set(x, y, z, PB_DARK);
  for (let z = 4; z <= 12; z++) for (let x = B1 - 4; x <= B1 - 2; x++) set(x, 14, z, PB_DARK);   // prateleira
  return count(m);
}

// ---------------------------------------------------------------- caixa de correio (pillar box)
const PX_RED = 1, PX_BASE = 2, PX_SLOT = 3, PX_PLATE = 4;

/** Caixa de correio redonda: vermelha, base preta, tampa de aba larga, boca de cartas e plaquinha. */
export function buildPostbox(): VModel {
  const pal: PalE[] = [];
  pal[0] = pe(0, 1);
  pal[PX_RED] = { ...pe(0xb3121b, 0.36, 0.3), pw: 1 };
  pal[PX_BASE] = pe(0x161718, 0.7, 0.4);
  pal[PX_SLOT] = pe(0x0c0c0d, 0.9);
  pal[PX_PLATE] = pe(0xe9e6dc, 0.4);
  const nx = 15, nz = 15, ny = 27;
  const m = blank('postbox', nx, ny, nz, pal);
  const c0 = 7.5;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const dx = x + .5 - c0, dz = z + .5 - c0, r = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
    let R = 0, c = PX_RED;
    if (y <= 2) { R = 6.3; c = PX_BASE; }
    else if (y <= 20) R = 5.6;
    else if (y <= 22) R = 6.6;
    else R = 5.8 * Math.sqrt(Math.max(0, 1 - ((y - 21.5) / 5) ** 2));
    if (r > R) continue;
    const front = Math.abs(a) < 0.5 && r > R - 1.2;          // lado +x
    if (front && (y === 17 || y === 18) && Math.abs(a) < 0.42) c = PX_SLOT;
    else if (front && y >= 11 && y <= 13 && Math.abs(a) < 0.3) c = PX_PLATE;
    m.vox[x + nx * (z + nz * y)] = c;
  }
  return count(m);
}

// ---------------------------------------------------------------- mostrador do Big Ben
const CK_BACK = 1, CK_GOLD = 2, CK_OPAL = 3, CK_IRON = 4, CK_INK = 5, CK_HAND = 6, CK_DEEP = 7, CK_STONE = 8;
/** lado do quadro em voxels finos (11 voxels do mundo) e raio do mostrador */
export const CLOCK_SIZE = 88, CLOCK_R = 32;

/**
 * Mostrador: quadro dourado rendado, vidro opalino (aceso à noite), trama de ferro, anel dos minutos,
 * marcas das horas e os ponteiros na hora (h, min). Olha para +x; o fundo (x = 0) encosta na torre.
 */
export function buildClock(h: number, min: number): VModel {
  const pal: PalE[] = [];
  pal[0] = pe(0, 1);
  pal[CK_BACK] = { ...pe(0x2b2f36, 0.7, 0.2), pw: 1 };          // ferro escuro do fundo (a "pintura")
  pal[CK_GOLD] = pe(0xd2a94c, 0.26, 0.85);
  pal[CK_OPAL] = pe(0xf0ead4, 0.45, 0, 0.42, false, S_GLASS);    // vidro opalino aceso (sem estourar: os ponteiros aparecem)
  pal[CK_IRON] = pe(0xb9b3a0, 0.5, 0.2, 0.35, false, S_GLASS);   // caixilho fino do vidro (quase da cor do vidro)
  pal[CK_INK] = pe(0x141414, 0.6, 0.2);
  pal[CK_HAND] = pe(0x15161a, 0.4, 0.6);
  pal[CK_DEEP] = pe(0x10151f, 0.8, 0.1);                         // fundo azul-escuro da renda
  pal[CK_STONE] = pe(0xcab48a, 0.85, 0, 0, false, S_STONE);
  const S = CLOCK_SIZE, nx = 6, ny = S, nz = S;
  const m = blank('clock', nx, ny, nz, pal);
  m.mount = 'back';
  const set = (x: number, y: number, z: number, c: number) => { if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) m.vox[x + nx * (z + nz * y)] = c; };
  const c0 = S / 2;
  const TAU = Math.PI * 2;
  for (let y = 0; y < S; y++) for (let z = 0; z < S; z++) {
    const dy = y + .5 - c0, dz = z + .5 - c0, r = Math.hypot(dy, dz);
    // ângulo de relógio: 0 no 12, crescendo no sentido horário (visto de +x: z cresce para a direita?)
    // olhando de +x para -x, o +z fica à esquerda; então o horário vai de +y para -z.
    const ang = (Math.atan2(-dz, dy) + TAU) % TAU;
    const edge = Math.min(y, z, S - 1 - y, S - 1 - z);
    // placa de trás inteira (prende na parede)
    set(0, y, z, CK_BACK);
    set(1, y, z, CK_BACK);
    if (r > CLOCK_R + 1.5) {
      // quadro: moldura de pedra por fora, depois ouro com renda (furinhos escuros em losango)
      if (edge < 2) { set(2, y, z, CK_STONE); set(3, y, z, CK_STONE); continue; }
      if (edge < 4 || r < CLOCK_R + 3.2) { set(2, y, z, CK_GOLD); set(3, y, z, CK_GOLD); continue; }
      const u = (y + z) % 6, v = (y - z + 600) % 6;
      const hole = (u === 0 || v === 0) ? false : (u === 3 && v === 3) || (Math.abs(u - 3) + Math.abs(v - 3) <= 1);
      set(2, y, z, hole ? CK_DEEP : CK_GOLD);
      if (!hole) set(3, y, z, CK_GOLD);
      continue;
    }
    if (r > CLOCK_R) { set(2, y, z, CK_GOLD); set(3, y, z, CK_INK); continue; }        // aro
    // vidro
    set(2, y, z, CK_OPAL);
    // anel dos minutos: risquinhos pretos
    const minuteT = (ang / TAU) * 60, hourT = (ang / TAU) * 12;
    const dMin = Math.abs(minuteT - Math.round(minuteT)) * (TAU / 60) * r;     // distância (voxels) até a marca
    const dHour = Math.abs(hourT - Math.round(hourT)) * (TAU / 12) * r;
    if (r > CLOCK_R - 1.2) set(3, y, z, CK_INK);
    else if (r > CLOCK_R - 3.2 && dMin < 0.55) set(3, y, z, CK_INK);
    else if (r > CLOCK_R - 3.6 && r <= CLOCK_R - 3.0) set(3, y, z, CK_INK);
    // marcas das horas (algarismos romanos estilizados: um, dois ou três traços)
    else if (r > CLOCK_R - 9.5 && r <= CLOCK_R - 4.2) {
      const hi = Math.round(hourT) % 12;
      const strokes = hi === 0 ? 3 : hi % 3 === 0 ? 2 : 1;
      const off = (hourT - Math.round(hourT)) * (TAU / 12) * r;   // assinado
      let hit = false;
      for (let s = 0; s < strokes; s++) {
        const o = (s - (strokes - 1) / 2) * 1.8;
        if (Math.abs(off - o) < 0.6) hit = true;
      }
      if (hit) set(3, y, z, CK_INK);
    }
    // trama de ferro no miolo, bem clarinha (os ponteiros pretos é que mandam): 12 raios e dois anéis
    else if (r <= CLOCK_R - 10) {
      const spoke = Math.abs(((ang / TAU) * 12) - Math.round((ang / TAU) * 12)) * (TAU / 12) * r < 0.4 && r > 12 && r < CLOCK_R - 11;
      if (spoke || Math.abs(r - (CLOCK_R - 10.5)) < 0.45 || Math.abs(r - 11.5) < 0.4) set(2, y, z, CK_IRON);
    }
    void dHour;
  }
  // ponteiros (em x = 4 e 5, por cima de tudo)
  const hand = (frac: number, len: number, w0: number, w1: number, x: number, tip: boolean) => {
    const a = frac * TAU;
    const ux = Math.sin(a), uy = Math.cos(a);   // direção no plano (z para a "direita" do relógio = -z do modelo)
    for (let y = 0; y < S; y++) for (let z = 0; z < S; z++) {
      const py = y + .5 - c0, pz = -(z + .5 - c0);
      const along = py * uy + pz * ux, across = Math.abs(-py * ux + pz * uy);
      if (along < -4 || along > len) continue;
      const w = along < 0 ? w0 * 1.3 : w0 + (w1 - w0) * (along / len);
      if (across <= w / 2) set(x, y, z, CK_HAND);
      if (tip && along > len - 6 && along < len - 1 && across <= 2.2 - Math.abs(along - (len - 3.5)) * 0.8) set(x, y, z, CK_GOLD);
    }
  };
  hand(((h % 12) + min / 60) / 12, 18, 3.0, 1.6, 4, true);
  hand(min / 60, 28, 2.0, 0.9, 5, false);
  for (let y = 0; y < S; y++) for (let z = 0; z < S; z++) if (Math.hypot(y + .5 - c0, z + .5 - c0) < 2.4) set(5, y, z, CK_GOLD);
  return count(m);
}
