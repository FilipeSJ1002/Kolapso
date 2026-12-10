// Corpo de voxels dos soldados. Cada parte (cabeça, tronco, braços, pernas…) é uma gradinha de
// subvoxels de 3 cm com camadas de verdade: roupa/pele → carne → osso → órgãos. Tiro arranca
// subvoxels e espirra sangue e carne (que mancham o mundo), membros podem cair, e a cura repõe
// os quadradinhos um por um, de dentro para fora.
import * as THREE from 'three';
import { P_BLOOD, P_NOSETTLE } from '../debris';
import type { Game } from '../game';

/** Tamanho de um subvoxel do corpo (em voxels do mundo). */
export const S = 0.1;

export const B = {
  SKIN: 1, FLESH: 2, BONE: 3, BRAIN: 4, HEART: 5, LUNG: 6, GUT: 7, CLOTH: 8, PANTS: 9, VEST: 10,
  HELMET: 11, CAP: 12, BOOT: 13, SOLE: 14, GLOVE: 15, STRAP: 16, POUCH: 17, MAG: 18, EYE: 19,
  HAIR: 20, MASK: 21, BAND: 22, LIP: 23, EMBLEM: 24,
} as const;
const NB = 25;

/** Energia que a bala gasta para atravessar um subvoxel. */
export const HARD = new Float32Array(NB).fill(1);
/** Quanto sangra quando falta. */
export const BLEED = new Float32Array(NB);
/** Ordem da cura: 0 osso, 1 órgão, 2 carne, 3 pele/roupa/equipamento. */
export const LAYER = new Uint8Array(NB).fill(3);
/** Brilho molhado (carne, olho, sangue). */
const WET = new Float32Array(NB);
function def(m: number, hard: number, bleed: number, layer: number, wet: number) { HARD[m] = hard; BLEED[m] = bleed; LAYER[m] = layer; WET[m] = wet; }
def(B.SKIN, 1, 0.25, 3, 0.08); def(B.FLESH, 1, 1, 2, 0.75); def(B.BONE, 3.5, 0.4, 0, 0.3); def(B.BRAIN, 0.9, 1, 1, 0.8);
def(B.HEART, 1.2, 5, 1, 0.9); def(B.LUNG, 0.8, 1.6, 1, 0.8); def(B.GUT, 0.9, 1.2, 1, 0.8);
def(B.CLOTH, 0.6, 0, 3, 0); def(B.PANTS, 0.6, 0, 3, 0); def(B.VEST, 6, 0, 3, 0); def(B.HELMET, 7, 0, 3, 0.15);
def(B.CAP, 0.5, 0, 3, 0); def(B.BOOT, 1.2, 0, 3, 0.12); def(B.SOLE, 1.5, 0, 3, 0); def(B.GLOVE, 0.8, 0, 3, 0);
def(B.STRAP, 1.2, 0, 3, 0); def(B.POUCH, 1.5, 0, 3, 0); def(B.MAG, 3, 0, 3, 0.3); def(B.EYE, 0.5, 0.4, 3, 0.95);
def(B.HAIR, 0.4, 0, 3, 0); def(B.MASK, 0.6, 0, 3, 0); def(B.BAND, 0.6, 0, 3, 0); def(B.LIP, 1, 0.3, 3, 0.4); def(B.EMBLEM, 0.7, 0, 3, 0.25);

export interface Look {
  skin: number; hair: number; top: number; pants: number;
  /** 0 liso, 1 floresta, 2 digital, 3 urbano, 4 deserto */
  camo: number;
  vest: number; armor: number; gear: number;
  /** 0 nada, 1 capacete, 2 gorro */
  helmet: number; helmetCol: number;
  /** 0 rosto, 1 balaclava */
  mask: number; maskCol: number;
  /** traje de herói (modo Titãs): luvas, botas, emblema no peito, faixa lateral e olhos que brilham */
  suit?: number; glove?: number; boot?: number; emblem?: number; trim?: number; eyes?: number;
  /** músculos desenhados no traje (ou na pele, sem camisa) */
  muscle?: number;
  /** calça rasgada nas canelas (pés descalços) */
  torn?: number;
  /** 0 curto, 1 comprido */
  hairStyle?: number;
  /** físico: 0 normal, 1 atlético, 2 brutamontes, 3 esguio */
  build?: number;
  /** símbolo do peito: 0 losango, 1 raio, 2 chama, 3 escudo, 4 estrela */
  sigil?: number;
  /** tiara na testa (cor do emblema) */
  tiara?: number;
}
export const DEFAULT_LOOK: Look = {
  skin: 0xc68a64, hair: 0x2a1d14, top: 0x55603f, pants: 0x47513a, camo: 1, vest: 0x3a3f2c, armor: 1, gear: 0x2d3224,
  helmet: 1, helmetCol: 0x3c4430, mask: 0, maskCol: 0x16171a,
};
/** Braçadeira e adesivo do capacete: brilham de leve para achar o time no escuro. */
export const TEAM_COL = [0xffa21f, 0x35b9ff, 0xff4d6d];

// ---------- esqueleto ----------
export const P = { ROOT: 0, WAIST: 1, NECK: 2, HEAD: 3, SHL: 4, SHR: 5, ELL: 6, ELR: 7, HANDL: 8, HANDR: 9, HIPL: 10, HIPR: 11, KNL: 12, KNR: 13, ANKL: 14, ANKR: 15 } as const;
export const NP = 16;
/** Pontos na pose de descanso (subvoxels, pés na origem, frente = -Z, direita = +X). */
export const REST = new Float32Array([
  0, 32, 0, 0, 35, 0, 0, 50, 0, 0, 55, 0,
  -7.5, 48, 0, 7.5, 48, 0, -7.5, 36, 0, 7.5, 36, 0, -7.5, 25, 0, 7.5, 25, 0,
  -3, 30, 0, 3, 30, 0, -3, 16, 0, 3, 16, 0, -3, 3, 0, 3, 3, 0,
]);
export const PT = { PELVIS: 0, TORSO: 1, HEAD: 2, UARML: 3, UARMR: 4, FARML: 5, FARMR: 6, THIGHL: 7, THIGHR: 8, SHINL: 9, SHINR: 10 } as const;
export const NPART = 11;

type Rule = (x: number, y: number, z: number, lk: Look) => number;
export interface PartDef {
  name: string; label: string; parent: number; joint: number; min: [number, number, number]; dim: [number, number, number];
  rule: Rule; region: 'pelvis' | 'torso' | 'head' | 'arm' | 'leg'; side: number;
}

const pelvisRule: Rule = (x, y, z) => {
  const ax = Math.abs(x), az = Math.abs(z);
  if (ax === 5 && az === 3) return 0;
  if (ax === 5 || az === 3 || y < 31) return y > 34 ? B.STRAP : B.PANTS;
  if (x === 0 && z === 2) return B.BONE;
  if (ax >= 2 && ax <= 4 && y < 33 && az <= 1) return B.BONE;
  if (z < 0 && y > 32) return B.GUT;
  return B.FLESH;
};

/** Desenho do símbolo do peito (x de -4,5 a 4,5; y em torno de 44,5). */
function sigilAt(kind: number, x: number, y: number) {
  const ax = Math.abs(x), v = y - 44.5;
  switch (kind) {
    case 1: { // raio em zigue-zague
      if (v > 3 || v < -3) return false;
      const c = v > 0 ? 0.5 + (v - 0.5) * 0.6 : -0.5 + (v + 0.5) * 0.6; // linha inclinada, com dente no meio
      return Math.abs(x - c - (v > -0.6 && v < 0.6 ? 0 : v > 0 ? -1 : 1)) <= 1;
    }
    case 2: // chama: larga em baixo, ponta em cima
      return v >= -2.5 && v <= 3 && ax <= 2.5 - (v + 2.5) * 0.42 + (v < -1 ? 0 : 0.4) && !(v > 1.5 && ax < 0.6 && x > 0);
    case 3: // escudo
      return v >= -3 && v <= 2.5 && ax <= (v > 0.5 ? 3 : 3 + (v - 0.5) * 0.9);
    case 4: // estrela
      return (ax <= 0.5 && Math.abs(v) <= 3) || (Math.abs(v) <= 0.5 && ax <= 3) || (ax <= 1.5 && Math.abs(v) <= 1.5) || (Math.abs(ax - Math.abs(v)) < 0.6 && ax <= 2.5);
    default: return ax + Math.abs(v) * 0.85 <= 2.6; // losango
  }
}

const torsoRule: Rule = (x, y, z, lk) => {
  const ax = Math.abs(x);
  if (z < -4) { // bolsos de pente
    if (lk.armor && y > 39 && y < 43 && (x === -4 || x === -3 || x === -1 || x === 0 || x === 2 || x === 3)) return y > 42 ? B.MAG : B.POUCH;
    return 0;
  }
  if (z < -3 || z > 3) { // colete
    if (!lk.armor) return 0;
    if (y > 38 && y < 48 && ax <= 4 && !(ax === 4 && (y < 39 || y > 47))) return B.VEST;
    if (y > 48 && (ax === 2 || ax === 3)) return B.STRAP;
    return 0;
  }
  const az = Math.abs(z);
  if (ax === 5 && az === 2.5) return 0;
  if (y > 49 && ax >= 4) return 0;
  const d = Math.min(5.5 - ax, 3 - az, y > 49 ? 0.5 : 9);
  if (x === 0 && z === 1.5) return d <= 0.5 ? B.CLOTH : B.BONE; // coluna
  if (d <= 0.5) return lk.suit && z === -2.5 && sigilAt(lk.sigil ?? 0, x, y) ? B.EMBLEM : B.CLOTH;
  if (d <= 1.5) {
    if (y > 48 && y < 49) return B.BONE; // clavícula
    if (y > 41 && y < 48 && ((y - 41.5) % 2) === 0) return B.BONE; // costelas
    return B.FLESH;
  }
  if ((x === -2 || x === -1) && (y === 44.5 || y === 45.5)) return B.HEART;
  return y > 42 ? B.LUNG : B.GUT;
};

const headRule: Rule = (x, y, z, lk) => {
  const ax = Math.abs(x), az = Math.abs(z);
  const mask = lk.mask === 1;
  if (y < 52) { // pescoço
    if (lk.hairStyle === 1 && !lk.helmet && z >= 2 && z <= 3.5 && ax <= 2.5 && !(ax === 2.5 && z === 3.5)) return B.HAIR; // cabelo comprido caindo atrás
    if (ax > 1.5 || z < -1 || z > 2) return 0;
    if (ax === 1.5 || z === -1 || z === 2) return mask ? B.MASK : B.SKIN;
    return z === 1 ? B.BONE : B.FLESH;
  }
  if (lk.helmet === 1) {
    if (y > 59) return ax <= 2.5 && az <= 3 && !(ax === 2.5 && az === 3) ? B.HELMET : 0;
    if (y > 56) {
      if (ax === 3.5 && az <= 3) return B.HELMET;
      if (z === 4 && ax <= 2.5) return y === 57.5 && ax === 0.5 ? B.BAND : B.HELMET;
      if (z === -4 && ax <= 2.5 && y > 57) return B.HELMET;
    }
    if (y > 53 && y < 56 && ax === 3.5 && z === 0) return B.STRAP;
  } else if (lk.helmet === 2) {
    if (y > 59) return ax <= 2.5 && az <= 3 && !(ax === 2.5 && az === 3) ? B.CAP : 0;
    if (y > 57 && ((ax === 3.5 && az <= 3) || (z === 4 && ax <= 2.5) || (z === -4 && ax <= 2.5 && y > 58))) return B.CAP;
  }
  if (y > 59) return 0;
  if (z === -4) return y === 54.5 && ax === 0.5 ? (mask ? B.MASK : B.SKIN) : 0; // nariz
  if (ax > 2.5 || az > 3) return 0;
  if (ax === 2.5 && az === 3) return 0;
  if (y > 58 && (ax === 2.5 || az === 3)) return 0;
  const d = Math.min(3 - ax, 3.5 - az, 59 - y, y - 52);
  if (d <= 0.5) {
    if (lk.mask === 2 && (y === 55.5 || y === 56.5) && !(z === -3 && y === 55.5 && ax === 1.5)) return B.MASK; // máscara de faixa
    if (lk.tiara && y === 57.5 && (z === -3 || ax === 2.5)) return B.EMBLEM;
    if (z === -3) {
      if (y === 55.5 && ax === 1.5) return B.EYE;
      if (mask) return y === 55.5 ? B.SKIN : B.MASK;
      if (y === 56.5 && ax === 1.5) return B.HAIR; // sobrancelha
      if (y === 53.5 && ax === 0.5) return B.LIP;
      return B.SKIN;
    }
    if (mask) return B.MASK;
    if (y > 55 && (z > -2 || y > 58)) return B.HAIR;
    if (lk.hairStyle === 1 && (z > 0 || (ax === 2.5 && z > -2 && y > 53))) return B.HAIR;
    return B.SKIN;
  }
  if (d <= 1.5) return y > 54 || z > 0 ? B.BONE : B.FLESH;
  return y > 54 ? B.BRAIN : B.FLESH;
};

const uarmRule = (side: number): Rule => (x, y, z) => {
  const lx = x - side * 7.5, ax = Math.abs(lx), az = Math.abs(z);
  if (ax === 1.5 && az === 1.5) return 0;
  if (ax === 1.5 || az === 1.5) return y === 43.5 || y === 44.5 ? B.BAND : B.CLOTH;
  return lx === -z ? B.BONE : B.FLESH;
};

const farmRule = (side: number): Rule => (x, y, z, lk) => {
  const lx = x - side * 7.5, ax = Math.abs(lx), az = Math.abs(z);
  if (ax === 1.5 && az === 1.5) return 0;
  const outer = ax === 1.5 || az === 1.5;
  if (y < 24) return outer ? 0 : B.GLOVE; // pontinha dos dedos
  if (y < 27) return outer ? B.GLOVE : (lx === -z ? B.BONE : B.FLESH);
  if (outer) return y < 29 ? (lk.suit ? B.GLOVE : B.SKIN) : y < 31 && lk.suit ? B.GLOVE : B.CLOTH;
  return lx === -z ? B.BONE : B.FLESH;
};

const thighRule = (side: number): Rule => (x, y, z, lk) => {
  const lx = x - side * 3, ax = Math.abs(lx), az = Math.abs(z);
  if (ax === 2 && az === 2) return 0;
  if (ax === 2 || az === 2) return z === -2 && y < 19 && ax <= 1 && !lk.torn && !lk.suit ? B.STRAP : B.PANTS; // joelheira (só soldado)
  if (ax === 1 || az === 1) return B.FLESH;
  return B.BONE;
};

const shinRule = (side: number): Rule => (x, y, z, lk) => {
  const lx = x - side * 3, ax = Math.abs(lx);
  if (y < 3) { // pé, dentro da bota
    if (z < -5 && (ax === 1.5 || y > 2)) return 0;
    if (z > 2 && y > 2 && ax === 1.5) return 0;
    if (y < 1) return lk.torn ? B.BOOT : B.SOLE;
    if (y < 2 && ax <= 0.5 && z > -5 && z < 2) return B.FLESH;
    return B.BOOT;
  }
  if (z < -2 || z > 2) return 0;
  const az = Math.abs(z);
  if (ax === 1.5 && az === 1.5) return 0;
  if (ax === 1.5 || az === 1.5) {
    if (lk.torn) return y < 8 + Math.floor(h3(x * 2, 0, z * 2, 5) * 3) ? B.SKIN : B.PANTS; // barra rasgada, canela de fora
    return y < (lk.suit ? 9 : 6) ? B.BOOT : B.PANTS;
  }
  return z < 0 ? B.BONE : B.FLESH;
};

export const PARTS: PartDef[] = [
  { name: 'pelvis', label: 'quadril', parent: -1, joint: P.ROOT, min: [-5.5, 30, -3.5], dim: [11, 5, 7], rule: pelvisRule, region: 'pelvis', side: 0 },
  { name: 'torso', label: 'tronco', parent: 0, joint: P.WAIST, min: [-5.5, 35, -5], dim: [11, 15, 9], rule: torsoRule, region: 'torso', side: 0 },
  { name: 'head', label: 'cabeça', parent: 1, joint: P.NECK, min: [-4, 50, -4.5], dim: [8, 10, 9], rule: headRule, region: 'head', side: 0 },
  { name: 'uarmL', label: 'braço esquerdo', parent: 1, joint: P.SHL, min: [-9.5, 36, -2], dim: [4, 12, 4], rule: uarmRule(-1), region: 'arm', side: -1 },
  { name: 'uarmR', label: 'braço direito', parent: 1, joint: P.SHR, min: [5.5, 36, -2], dim: [4, 12, 4], rule: uarmRule(1), region: 'arm', side: 1 },
  { name: 'farmL', label: 'antebraço esquerdo', parent: 3, joint: P.ELL, min: [-9.5, 23, -2], dim: [4, 13, 4], rule: farmRule(-1), region: 'arm', side: -1 },
  { name: 'farmR', label: 'antebraço direito', parent: 4, joint: P.ELR, min: [5.5, 23, -2], dim: [4, 13, 4], rule: farmRule(1), region: 'arm', side: 1 },
  { name: 'thighL', label: 'coxa esquerda', parent: 0, joint: P.HIPL, min: [-5.5, 16, -2.5], dim: [5, 14, 5], rule: thighRule(-1), region: 'leg', side: -1 },
  { name: 'thighR', label: 'coxa direita', parent: 0, joint: P.HIPR, min: [0.5, 16, -2.5], dim: [5, 14, 5], rule: thighRule(1), region: 'leg', side: 1 },
  { name: 'shinL', label: 'canela esquerda', parent: 7, joint: P.KNL, min: [-5, 0, -6], dim: [4, 16, 9], rule: shinRule(-1), region: 'leg', side: -1 },
  { name: 'shinR', label: 'canela direita', parent: 8, joint: P.KNR, min: [1, 0, -6], dim: [4, 16, 9], rule: shinRule(1), region: 'leg', side: 1 },
];
const CHILDREN: number[][] = PARTS.map((_, i) => PARTS.map((p, j) => (p.parent === i ? j : -1)).filter((j) => j >= 0));

// ---------- cores ----------
const _c = new THREE.Color();
function lin(hex: number, out: Float32Array, o: number, k = 1) {
  _c.setHex(hex);
  out[o] = _c.r * k; out[o + 1] = _c.g * k; out[o + 2] = _c.b * k;
}
function h3(x: number, y: number, z: number, s: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1440662683) + Math.imul(s, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, z: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => h3(xi + dx, yi + dy, zi + dz, s);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), fx), l(c(0, 1, 0), c(1, 1, 0), fx), fy), l(l(c(0, 0, 1), c(1, 0, 1), fx), l(c(0, 1, 1), c(1, 1, 1), fx), fy), fz);
}
const FIXED: Record<number, number> = {
  [B.FLESH]: 0x9c1a1a, [B.BONE]: 0xe8dfc8, [B.BRAIN]: 0xd59aa0, [B.HEART]: 0x5a0610, [B.LUNG]: 0xcf7d86, [B.GUT]: 0xb07262,
  [B.BOOT]: 0x1d1a17, [B.SOLE]: 0x0f0f10, [B.GLOVE]: 0x5a4c3a, [B.MAG]: 0x1e1f22, [B.EYE]: 0x120e0c, [B.LIP]: 0x8c5048,
};

/** Volume de músculo pintado no traje: peito, abdome, ombros e bíceps mais claros, vincos mais escuros. */
function muscleShade(m: number, x: number, y: number, z: number) {
  const ax = Math.abs(x);
  if (m === B.PANTS) return ax >= 4.5 ? 0.86 : z < 0 && y > 20 ? 1.06 : 1;
  if (ax >= 6) { // braços
    if (y > 45) return 1.12; // ombro
    if (y > 38 && z < 0) return 1.1; // bíceps
    if (y > 38 && z > 0) return 0.92;
    return 1;
  }
  if (ax >= 4.5) return 0.8; // lados do tronco
  if (z < -2) { // frente
    if (y > 48) return 1.05;
    if (y > 43.5) return ax >= 0.5 && ax <= 3.5 ? (y > 46 ? 1.2 : 1.12) : 0.95; // peitoral
    if (y > 42.5) return 0.78; // vinco debaixo do peito
    if (y > 35) return ax < 0.6 ? 0.8 : (Math.floor(y) % 2 === 0 ? 0.88 : 1.1) * (ax > 2.5 ? 0.92 : 1); // abdome em gomos
    return 1;
  }
  if (z > 2) return y > 44 && ax >= 1 && ax <= 4 ? 1.1 : y < 41 ? 0.92 : 1; // costas
  return 1;
}

/** Grossura de cada parte (largura, profundidade) por físico; a altura não muda. Ordem de PT. */
const BUILDS: [number, number, number?][][] = [
  [],
  [[1.04, 1], [1.16, 1.06], [1, 1], [1.16, 1.16], [1.16, 1.16], [1.1, 1.1], [1.1, 1.1], [1.08, 1.08], [1.08, 1.08], [1.05, 1.05], [1.05, 1.05]],
  [[1.25, 1.15], [1.6, 1.4], [0.96, 1], [1.7, 1.6, 1.2], [1.7, 1.6, 1.2], [1.75, 1.65, 1.2], [1.75, 1.65, 1.2], [1.4, 1.35], [1.4, 1.35], [1.38, 1.2], [1.38, 1.2]],
  [[1.02, 1], [0.94, 0.94], [0.96, 0.96], [0.9, 0.9], [0.9, 0.9], [0.88, 0.88], [0.88, 0.88], [1, 1], [1, 1], [0.94, 0.94], [0.94, 0.94]],
];

export interface Frame { sh: number; shY: number; neck: number; arm: number; hip: number; b: number }
const NORMAL: Frame = { sh: 0.78, shY: 1.3, neck: 1.5, arm: 1, hip: 0.3, b: 0 };
const BRUTE: Frame = { sh: 1.08, shY: 1.2, neck: 1.33, arm: 1.2, hip: 0.42, b: 1 };

/** Cor (linear) do subvoxel na posição (x,y,z) do corpo. */
export function cellColor(m: number, lk: Look, team: number, x: number, y: number, z: number, out: Float32Array, o: number) {
  const j = 0.94 + h3(x * 2, y * 2, z * 2, 7) * 0.12;
  switch (m) {
    case B.SKIN: lin(lk.skin, out, o, j); return;
    case B.HAIR: lin(lk.hair, out, o, j); return;
    case B.CLOTH: case B.PANTS: {
      const base = m === B.CLOTH ? lk.top : lk.pants;
      const ax = Math.abs(x), az = Math.abs(z);
      // faixa do traje: lateral do tronco, listra fina por fora dos braços e das pernas
      const trim = lk.suit && lk.trim != null && (m === B.CLOTH
        ? (ax >= 6 ? ax >= 8.5 && az <= 0.5 : ax >= 5)
        : ax >= 4.5 && az <= 0.5);
      lin(trim ? lk.trim! : base, out, o, j * (lk.suit || lk.muscle ? muscleShade(m, x, y, z) : 1));
      if (lk.camo === 0) return;
      let v: number;
      if (lk.camo === 2) v = h3(Math.floor(x / 2), Math.floor(y / 2), Math.floor(z / 2), 3);
      else v = vnoise(x * 0.3, y * 0.22, z * 0.3, lk.camo) * 0.65 + vnoise(x * 0.7, y * 0.7, z * 0.7, 9) * 0.35;
      const k = v < 0.36 ? 0.5 : v > 0.64 ? 1.35 : 1;
      out[o] *= k; out[o + 1] *= k; out[o + 2] *= k;
      if (lk.camo === 1 && v > 0.64) { out[o] *= 1.15; out[o + 2] *= 0.8; }
      if (lk.camo === 3) { const g = (out[o] + out[o + 1] + out[o + 2]) / 3; out[o] = out[o + 1] = out[o + 2] = g; }
      if (lk.camo === 4 && v < 0.36) { out[o] *= 1.4; out[o + 1] *= 1.2; }
      return;
    }
    case B.VEST: lin(lk.vest, out, o, j); return;
    case B.STRAP: case B.POUCH: lin(lk.gear, out, o, j * (m === B.POUCH ? 1.1 : 1)); return;
    case B.HELMET: lin(lk.helmetCol, out, o, j); return;
    case B.CAP: lin(lk.maskCol, out, o, j * 1.4); return;
    case B.MASK: lin(lk.maskCol, out, o, j); return;
    case B.BAND: lin(lk.suit && lk.trim != null ? lk.trim : TEAM_COL[team] ?? TEAM_COL[2], out, o, 1); return;
    case B.EMBLEM: lin(lk.emblem ?? 0xffd24a, out, o, 1); return;
    // punho da luva e cano da bota com a cor de destaque do traje
    case B.GLOVE: lin(lk.suit && lk.trim != null && y > 29.5 ? lk.trim : lk.glove ?? FIXED[B.GLOVE], out, o, j); return;
    case B.BOOT: lin(lk.suit && lk.trim != null && y > 7.5 ? lk.trim : lk.boot ?? FIXED[B.BOOT], out, o, j * (lk.suit && y < 7.5 && z < -2 ? 1.12 : 1)); return;
    case B.EYE: lin(lk.eyes ?? FIXED[B.EYE], out, o, 1); return;
    default: lin(FIXED[m] ?? 0xff00ff, out, o, j);
  }
}

// ---------- malha ----------
const FACES: [number, number, number, number[][]][] = [
  [1, 0, 0, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
  [-1, 0, 0, [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]],
  [0, 1, 0, [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]],
  [0, -1, 0, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [0, 0, 1, [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]]],
  [0, 0, -1, [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
];
const MAXF = 9000;
const sPos = new Float32Array(MAXF * 12), sNor = new Float32Array(MAXF * 12), sCol = new Float32Array(MAXF * 12), sEW = new Float32Array(MAXF * 8);
let sharedIndex: THREE.BufferAttribute | null = null;
function indexAttr() {
  if (sharedIndex) return sharedIndex;
  const ix = new Uint16Array(MAXF * 6);
  for (let f = 0; f < MAXF; f++) { const b = f * 4, o = f * 6; ix[o] = b; ix[o + 1] = b + 1; ix[o + 2] = b + 2; ix[o + 3] = b; ix[o + 4] = b + 2; ix[o + 5] = b + 3; }
  sharedIndex = new THREE.BufferAttribute(ix, 1);
  return sharedIndex;
}
const BLOOD_LIN = new Float32Array(3); lin(0x4a0408, BLOOD_LIN, 0);

/** Material do corpo: cor por vértice + brilho próprio (time, cura) + molhado (sangue brilha na lanterna). */
export const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0 });
bodyMat.onBeforeCompile = (sh) => {
  sh.vertexShader = 'attribute vec2 ew; varying vec2 vEW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEW = ew;');
  sh.fragmentShader = 'varying vec2 vEW;\n' + sh.fragmentShader
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.16, vEW.y);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vEW.x;');
};

const _o = [0, 0, 0], _n = [0, 0, 0];
const AOK = [0.55, 0.72, 0.87, 1];
function occ(mat: Uint8Array, nx: number, ny: number, nz: number, x: number, y: number, z: number) {
  return x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && mat[x + nx * z + nx * nz * y] ? 1 : 0;
}

/** Monta a geometria de uma gradinha (só faces à mostra). Devolve o número de faces. */
function buildGeo(geo: THREE.BufferGeometry, nx: number, ny: number, nz: number, mat: Uint8Array, col: Float32Array,
  soak: Uint8Array | null, glow: Uint8Array | null, ox: number, oy: number, oz: number, bandGlow: number, eyeGlow = 0) {
  let f = 0;
  const sy = nx * nz;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = x + nx * z + sy * y;
    const m = mat[i];
    if (!m) continue;
    const sk = soak ? soak[i] / 255 : 0;
    const bl = Math.min(0.88, sk * 0.95);
    let r = col[i * 3], g = col[i * 3 + 1], b = col[i * 3 + 2];
    r += (BLOOD_LIN[0] - r) * bl; g += (BLOOD_LIN[1] - g) * bl; b += (BLOOD_LIN[2] - b) * bl;
    const gl = glow ? glow[i] / 255 : 0;
    const emi = (m === B.BAND ? bandGlow : m === B.EYE ? eyeGlow : m === B.EMBLEM ? 0.35 : 0) + gl * 1.6;
    const wet = Math.max(WET[m], sk * 0.9);
    for (const [dx, dy, dz, cs] of FACES) {
      const xx = x + dx, yy = y + dy, zz = z + dz;
      if (xx >= 0 && yy >= 0 && zz >= 0 && xx < nx && yy < ny && zz < nz && mat[xx + nx * zz + sy * yy]) continue;
      if (f >= MAXF) break;
      const p = f * 12;
      const na = dx ? 0 : dy ? 1 : 2, ua = (na + 1) % 3, va = (na + 2) % 3;
      for (let k = 0; k < 4; k++) {
        const q = cs[k];
        sPos[p + k * 3] = (x + q[0] + ox) * S; sPos[p + k * 3 + 1] = (y + q[1] + oy) * S; sPos[p + k * 3 + 2] = (z + q[2] + oz) * S;
        // normal arredondada: inclina para as quinas expostas (o voxel parece lapidado, não um cubo seco)
        _o[0] = x; _o[1] = y; _o[2] = z;
        const su = q[ua] ? 1 : -1, sv = q[va] ? 1 : -1;
        _o[ua] += su; const eu = occ(mat, nx, ny, nz, _o[0], _o[1], _o[2]); _o[ua] -= su;
        _o[va] += sv; const ev = occ(mat, nx, ny, nz, _o[0], _o[1], _o[2]); _o[va] -= sv;
        _n[0] = dx; _n[1] = dy; _n[2] = dz;
        if (!eu) _n[ua] += su * 0.6;
        if (!ev) _n[va] += sv * 0.6;
        const nl = Math.hypot(_n[0], _n[1], _n[2]);
        sNor[p + k * 3] = _n[0] / nl; sNor[p + k * 3 + 1] = _n[1] / nl; sNor[p + k * 3 + 2] = _n[2] / nl;
        // oclusão nos cantos de dentro (dobras da roupa, axilas, entre os dedos)
        _o[0] = x + dx; _o[1] = y + dy; _o[2] = z + dz;
        _o[ua] += su; const s1 = occ(mat, nx, ny, nz, _o[0], _o[1], _o[2]);
        _o[va] += sv; const c1 = occ(mat, nx, ny, nz, _o[0], _o[1], _o[2]);
        _o[ua] -= su; const s2 = occ(mat, nx, ny, nz, _o[0], _o[1], _o[2]);
        const ao = AOK[s1 && s2 ? 0 : 3 - s1 - s2 - c1];
        sCol[p + k * 3] = r * ao; sCol[p + k * 3 + 1] = g * ao; sCol[p + k * 3 + 2] = b * ao;
        sEW[f * 8 + k * 2] = emi; sEW[f * 8 + k * 2 + 1] = wet;
      }
      f++;
    }
  }
  const nv = f * 4;
  const need = (name: string, size: number) => {
    const a = geo.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (a && a.count >= nv) return a;
    const cap = Math.max(64, Math.ceil(nv * 1.3));
    const na = new THREE.BufferAttribute(new Float32Array(cap * size), size);
    na.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, na);
    return na;
  };
  const ap = need('position', 3), an = need('normal', 3), ac = need('color', 3), ae = need('ew', 2);
  (ap.array as Float32Array).set(sPos.subarray(0, nv * 3)); (an.array as Float32Array).set(sNor.subarray(0, nv * 3));
  (ac.array as Float32Array).set(sCol.subarray(0, nv * 3)); (ae.array as Float32Array).set(sEW.subarray(0, nv * 2));
  for (const a of [ap, an, ac, ae]) { a.clearUpdateRanges(); a.addUpdateRange(0, nv * a.itemSize); a.needsUpdate = true; }
  if (!geo.index) geo.setIndex(indexAttr());
  geo.setDrawRange(0, f * 6);
  geo.boundingSphere = null; geo.boundingBox = null;
  geo.computeBoundingSphere();
  return f;
}

export class Part {
  def: PartDef;
  nx: number; ny: number; nz: number; n: number;
  mat: Uint8Array; orig: Uint8Array; soak: Uint8Array; glow: Uint8Array; col: Float32Array;
  geo = new THREE.BufferGeometry();
  mesh: THREE.Mesh;
  dirty = true;
  attached = true;
  total = 0; count = 0;
  boneTotal = 0; boneCount = 0;
  /** soma do sangramento das células que faltam */
  missBleed = 0;
  /** Junta (ponto do esqueleto) em subvoxels do corpo. */
  jx: number; jy: number; jz: number;
  inv = new THREE.Matrix4();
  invOk = false;
  glowing = false;

  constructor(public id: number, look: Look, team: number) {
    const d = PARTS[id];
    this.def = d;
    [this.nx, this.ny, this.nz] = d.dim;
    this.n = this.nx * this.ny * this.nz;
    this.mat = new Uint8Array(this.n); this.orig = new Uint8Array(this.n);
    this.soak = new Uint8Array(this.n); this.glow = new Uint8Array(this.n);
    this.col = new Float32Array(this.n * 3);
    this.jx = REST[d.joint * 3]; this.jy = REST[d.joint * 3 + 1]; this.jz = REST[d.joint * 3 + 2];
    this.fill(look, team);
    this.mesh = new THREE.Mesh(this.geo, bodyMat);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  fill(look: Look, team: number) {
    const d = this.def;
    this.total = 0; this.boneTotal = 0;
    for (let y = 0; y < this.ny; y++) for (let z = 0; z < this.nz; z++) for (let x = 0; x < this.nx; x++) {
      const i = x + this.nx * z + this.nx * this.nz * y;
      const bx = d.min[0] + x + 0.5, by = d.min[1] + y + 0.5, bz = d.min[2] + z + 0.5;
      const m = d.rule(bx, by, bz, look);
      this.orig[i] = m;
      if (m) { this.total++; if (m === B.BONE) this.boneTotal++; cellColor(m, look, team, bx, by, bz, this.col, i * 3); }
    }
    this.mat.set(this.orig);
    this.soak.fill(0); this.glow.fill(0);
    this.count = this.total; this.boneCount = this.boneTotal; this.missBleed = 0;
    this.dirty = true;
  }

  recount() {
    let c = 0, b = 0, mb = 0;
    for (let i = 0; i < this.n; i++) {
      const m = this.mat[i];
      if (m) { c++; if (m === B.BONE) b++; } else if (this.orig[i]) mb += BLEED[this.orig[i]];
    }
    this.count = c; this.boneCount = b; this.missBleed = mb;
  }

  /** Malha relativa à junta: vértice = (célula + min - junta) * S. */
  rebuild(bandGlow: number, eyeGlow = 0) {
    const d = this.def;
    buildGeo(this.geo, this.nx, this.ny, this.nz, this.mat, this.col, this.soak, this.glowing ? this.glow : null,
      d.min[0] - this.jx, d.min[1] - this.jy, d.min[2] - this.jz, bandGlow, eyeGlow);
    this.dirty = false;
  }

  idx(x: number, y: number, z: number) { return x + this.nx * z + this.nx * this.nz * y; }
  /** Célula (inteira) → coordenadas do corpo do centro. */
  centerBody(i: number, out: number[]) {
    const x = i % this.nx, z = ((i / this.nx) | 0) % this.nz, y = (i / (this.nx * this.nz)) | 0;
    out[0] = this.def.min[0] + x + 0.5; out[1] = this.def.min[1] + y + 0.5; out[2] = this.def.min[2] + z + 0.5;
    return out;
  }
  /** Centro da célula no mundo (usa a matriz atual da parte). */
  centerWorld(i: number, out: THREE.Vector3) {
    const x = i % this.nx, z = ((i / this.nx) | 0) % this.nz, y = (i / (this.nx * this.nz)) | 0;
    out.set((this.def.min[0] + x + 0.5 - this.jx) * S, (this.def.min[1] + y + 0.5 - this.jy) * S, (this.def.min[2] + z + 0.5 - this.jz) * S);
    return out.applyMatrix4(this.mesh.matrix);
  }
  getInv() { if (!this.invOk) { this.inv.copy(this.mesh.matrix).invert(); this.invOk = true; } return this.inv; }
}

export interface BodyHit {
  part: number; t: number; cell: number;
  /** raio no espaço de células da parte */
  ox: number; oy: number; oz: number; dx: number; dy: number; dz: number;
}

export interface ShotResult {
  energy: number; exitT: number; cells: number; flesh: number; stopped: boolean;
  killed: boolean; armor: boolean; bone: boolean;
}

export interface GibPiece { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }
export interface GibSpec { pieces: GibPiece[]; vx: number; vy: number; vz: number; bleed: number; cells: number; parts: number[] }

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();
const _arr = [0, 0, 0];
const _m3 = new THREE.Matrix3();

/** Um soldado inteiro: 11 partes, sangue, sangramento, sinais vitais. */
export class Body {
  parts: Part[];
  group = new THREE.Group();
  look: Look;
  team: number;
  /** pontos do esqueleto no mundo (pose atual) */
  pts = new Float32Array(NP * 3);
  blood = 1;
  bleedRate = 0;
  dead = false;
  /** corpo de herói: aguenta ferida em órgão (só o vigor derruba) */
  tough = false;
  cause = '';
  /** contagem de destruição vital */
  brainHit = 0; heartHit = 0; spineHit = 0; neckHit = 0;
  bandGlow = 0.55;
  /** olhos acesos (herói com raio nos olhos) */
  eyeGlow = 0;
  /** tamanho do corpo (gigante = 4) */
  scale = 1;
  /** caixa (mundo) para descartar raios rápido */
  bmin = new THREE.Vector3(); bmax = new THREE.Vector3();
  onGib: ((g: GibSpec) => void) | null = null;
  /** últimos ferimentos (para a animação de cura saber onde pôr a mão) */
  lastWoundPart = -1;
  woundAt = new Float32Array(NPART * 3);
  woundN = new Float32Array(NPART);
  /** tempo da última pancada por parte (para tremidas e reação) */
  hitT = new Float32Array(NPART).fill(-99);
  healing = false;
  healPart = -1;
  private healAcc = 0;
  private glowT = 0;
  remeshBudget = 3;

  constructor(look: Look = DEFAULT_LOOK, team = 0) {
    this.look = { ...look };
    this.team = team;
    this.parts = PARTS.map((_, i) => new Part(i, this.look, team));
    for (const p of this.parts) this.group.add(p.mesh);
    this.group.matrixAutoUpdate = false;
    this.restPose(0, 0, 0, 0);
  }

  /** grossura da parte pelo físico do visual */
  girth(k: number): [number, number, number?] | undefined { return BUILDS[this.look.build ?? 0]?.[k]; }
  /** Proporções do esqueleto (unidades da pose): o bruto tem ombros largos, braços longos e cabeça enterrada. */
  get frame(): Frame { return this.look.build === 2 ? BRUTE : NORMAL; }

  setLook(look: Look, team: number) {
    this.look = { ...look };
    this.team = team;
    for (const p of this.parts) { p.fill(this.look, team); p.attached = true; p.mesh.visible = true; }
    this.revive();
  }

  /** Volta inteiro (novo nascimento). */
  revive() {
    for (const p of this.parts) { p.mat.set(p.orig); p.soak.fill(0); p.glow.fill(0); p.glowing = false; p.recount(); p.attached = true; p.dirty = true; }
    this.blood = 1; this.bleedRate = 0; this.dead = false; this.cause = '';
    this.brainHit = this.heartHit = this.spineHit = this.neckHit = 0;
    this.woundN.fill(0); this.hitT.fill(-99); this.lastWoundPart = -1;
    this.healing = false; this.healPart = -1;
  }

  /** Pose de descanso em pé na posição (x,y,z) virado para yaw. */
  restPose(x: number, y: number, z: number, yaw: number) {
    const c = Math.cos(yaw), s = Math.sin(yaw), R = restFor(this.frame);
    for (let k = 0; k < NP; k++) {
      const sc = S * this.scale, bx = R[k * 3] * sc, by = R[k * 3 + 1] * sc, bz = R[k * 3 + 2] * sc;
      this.pts[k * 3] = x + bx * c + bz * s; this.pts[k * 3 + 1] = y + by; this.pts[k * 3 + 2] = z - bx * s + bz * c;
    }
    this.applyPose();
  }

  /** Calcula a matriz de cada parte a partir dos pontos do esqueleto. */
  applyPose(headX: THREE.Vector3 | null = null) {
    const p = this.pts;
    const pt = (k: number, out: THREE.Vector3) => out.set(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
    const A = this.parts;
    const pelX = vsub(P.HIPR, P.HIPL, p, new THREE.Vector3()), pelY = vsub(P.WAIST, P.ROOT, p, new THREE.Vector3());
    const torX = vsub(P.SHR, P.SHL, p, new THREE.Vector3()), torY = vsub(P.NECK, P.WAIST, p, new THREE.Vector3());
    const fwdHint = new THREE.Vector3().crossVectors(torX, torY); // aponta para +Z do corpo (costas)
    const bPel = basis(pelY, pelX, fwdHint), bTor = basis(torY, torX, fwdHint);
    setPart(A[PT.PELVIS], bPel, pt(P.ROOT, _v), this.scale, this.girth(PT.PELVIS));
    setPart(A[PT.TORSO], bTor, pt(P.WAIST, _v), this.scale, this.girth(PT.TORSO));
    const hY = vsub(P.HEAD, P.NECK, p, new THREE.Vector3());
    setPart(A[PT.HEAD], basis(hY, headX ?? bTor.x, bTor.z), pt(P.NECK, _v), this.scale, this.girth(PT.HEAD));
    for (const sd of [0, 1]) {
      const SH = sd ? P.SHR : P.SHL, EL = sd ? P.ELR : P.ELL, HA = sd ? P.HANDR : P.HANDL;
      const ua = basis(vsub(SH, EL, p, new THREE.Vector3()), bTor.x, bTor.z);
      setPart(A[sd ? PT.UARMR : PT.UARML], ua, pt(SH, _v), this.scale, this.girth(sd ? PT.UARMR : PT.UARML));
      const fa = basis(vsub(EL, HA, p, new THREE.Vector3()), ua.x, ua.z);
      setPart(A[sd ? PT.FARMR : PT.FARML], fa, pt(EL, _v), this.scale, this.girth(sd ? PT.FARMR : PT.FARML));
      const HI = sd ? P.HIPR : P.HIPL, KN = sd ? P.KNR : P.KNL, AN = sd ? P.ANKR : P.ANKL;
      const th = basis(vsub(HI, KN, p, new THREE.Vector3()), bPel.x, bPel.z);
      setPart(A[sd ? PT.THIGHR : PT.THIGHL], th, pt(HI, _v), this.scale, this.girth(sd ? PT.THIGHR : PT.THIGHL));
      const sh = basis(vsub(KN, AN, p, new THREE.Vector3()), th.x, th.z);
      setPart(A[sd ? PT.SHINR : PT.SHINL], sh, pt(KN, _v), this.scale, this.girth(sd ? PT.SHINR : PT.SHINL));
    }
    // caixa para os raios
    this.bmin.set(1e9, 1e9, 1e9); this.bmax.set(-1e9, -1e9, -1e9);
    for (let k = 0; k < NP; k++) {
      this.bmin.x = Math.min(this.bmin.x, p[k * 3]); this.bmax.x = Math.max(this.bmax.x, p[k * 3]);
      this.bmin.y = Math.min(this.bmin.y, p[k * 3 + 1]); this.bmax.y = Math.max(this.bmax.y, p[k * 3 + 1]);
      this.bmin.z = Math.min(this.bmin.z, p[k * 3 + 2]); this.bmax.z = Math.max(this.bmax.z, p[k * 3 + 2]);
    }
    this.bmin.subScalar(1.1 * this.scale); this.bmax.addScalar(1.1 * this.scale);
  }

  /** Atualiza malhas sujas, brilho da cura e sangramento. */
  update(dt: number, g: Game | null) {
    // sangramento
    if (!this.dead) {
      let rate = 0;
      for (const p of this.parts) if (p.missBleed > 0) rate += Math.min(0.075, p.missBleed * 0.0019);
      this.bleedRate = rate;
      this.blood -= rate * dt;
      if (rate < 0.002 && this.blood < 1) this.blood = Math.min(1, this.blood + dt * 0.012);
      if (this.blood <= 0 && !this.tough) this.kill('sangue');
    }
    // gotejando das feridas
    if (g && this.bleedRate > 0.003) this.drip(dt, g);
    // brilho das células recém-curadas
    this.glowT -= dt;
    if (this.glowT <= 0) {
      this.glowT = 0.07;
      for (const p of this.parts) {
        if (!p.glowing) continue;
        let any = false;
        for (let i = 0; i < p.n; i++) if (p.glow[i]) { p.glow[i] = Math.max(0, p.glow[i] - 26); if (p.glow[i]) any = true; }
        p.glowing = any; p.dirty = true;
      }
    }
    let budget = this.remeshBudget;
    for (const p of this.parts) {
      if (!p.dirty) continue;
      if (budget-- <= 0) break;
      p.rebuild(this.bandGlow, this.eyeGlow);
    }
  }

  private dripAcc = 0;
  private drip(dt: number, g: Game) {
    this.dripAcc += dt * Math.min(40, this.bleedRate * 380);
    while (this.dripAcc > 1) {
      this.dripAcc--;
      // escolhe uma parte ferida ao acaso
      let tries = 6;
      while (tries--) {
        const k = (Math.random() * NPART) | 0;
        const p = this.parts[k];
        if (!this.woundN[k] || !p.attached) continue;
        const n = this.woundN[k];
        _arr[0] = this.woundAt[k * 3] / n; _arr[1] = this.woundAt[k * 3 + 1] / n; _arr[2] = this.woundAt[k * 3 + 2] / n;
        _v.set((_arr[0] - p.jx) * S, (_arr[1] - p.jy) * S, (_arr[2] - p.jz) * S).applyMatrix4(p.mesh.matrix);
        g.debris.spawnRGB(_v.x + (Math.random() - .5) * 0.2, _v.y, _v.z + (Math.random() - .5) * 0.2,
          (Math.random() - .5) * 0.6, -0.5 - Math.random(), (Math.random() - .5) * 0.6, 0.3, 0.01, 0.015, 0.07 + Math.random() * 0.06, P_BLOOD);
        // escorre pela roupa
        this.soakAround(p, _arr[0], _arr[1] - 1 - Math.random() * 3, _arr[2], 1.6, 40);
        break;
      }
    }
  }

  kill(cause: string) {
    if (this.dead) return;
    this.dead = true; this.cause = cause;
    this.healing = false;
  }

  // ---------- tiros ----------
  /** Primeiro subvoxel que o raio (mundo) acerta, ou null. */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): BodyHit | null {
    // caixa do corpo inteiro
    let t0 = 0, t1 = maxT;
    for (let a = 0; a < 3; a++) {
      const o = a === 0 ? ox : a === 1 ? oy : oz, d = a === 0 ? dx : a === 1 ? dy : dz;
      const lo = a === 0 ? this.bmin.x : a === 1 ? this.bmin.y : this.bmin.z, hi = a === 0 ? this.bmax.x : a === 1 ? this.bmax.y : this.bmax.z;
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
      let ta = (lo - o) / d, tb = (hi - o) / d;
      if (ta > tb) { const q = ta; ta = tb; tb = q; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) return null;
    }
    let best: BodyHit | null = null;
    for (const p of this.parts) {
      if (!p.attached || !p.count) continue;
      const h = this.partRay(p, ox, oy, oz, dx, dy, dz, best ? best.t : maxT);
      if (h && (!best || h.t < best.t)) best = h;
    }
    return best;
  }

  partRay(p: Part, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): BodyHit | null {
    const inv = p.getInv();
    _v.set(ox, oy, oz).applyMatrix4(inv);
    _d.set(dx, dy, dz).applyMatrix3(_m3.setFromMatrix4(inv));
    const d = p.def;
    // espaço de células
    const cx = _v.x / S + p.jx - d.min[0], cy = _v.y / S + p.jy - d.min[1], cz = _v.z / S + p.jz - d.min[2];
    const vx = _d.x / S, vy = _d.y / S, vz = _d.z / S;
    const t = gridRay(p.nx, p.ny, p.nz, p.mat, cx, cy, cz, vx, vy, vz, maxT);
    if (!t) return null;
    return { part: p.id, t: t[0], cell: t[1], ox: cx, oy: cy, oz: cz, dx: vx, dy: vy, dz: vz };
  }

  /**
   * Bala entra no subvoxel acertado e cava um túnel enquanto tiver energia.
   * r0: raio do ferimento na entrada (cresce lá dentro: a saída é maior).
   */
  shoot(h: BodyHit, wdx: number, wdy: number, wdz: number, energy: number, r0: number, g: Game | null, rGrow = 0.12, rMax = 0.8, fxk = 1): ShotResult {
    const p = this.parts[h.part];
    const res: ShotResult = { energy, exitT: h.t, cells: 0, flesh: 0, stopped: false, killed: false, armor: false, bone: false };
    const nx = p.nx, ny = p.ny, nz = p.nz, sy = nx * nz, mat = p.mat;
    // DDA dentro da gradinha a partir do ponto de entrada
    let px = h.ox + h.dx * h.t, py = h.oy + h.dy * h.t, pz = h.oz + h.dz * h.t;
    const len = Math.hypot(h.dx, h.dy, h.dz) || 1;
    const ux = h.dx / len, uy = h.dy / len, uz = h.dz / len; // passo em células
    const kill: number[] = [];
    let E = energy, depth = 0, steps = 0;
    let x = Math.floor(px + ux * 0.01), y = Math.floor(py + uy * 0.01), z = Math.floor(pz + uz * 0.01);
    const removedSet = new Set<number>();
    const removeCell = (i: number) => { if (!mat[i] || removedSet.has(i)) return; removedSet.add(i); kill.push(i); };
    while (steps++ < 80) {
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) break;
      const i = x + nx * z + sy * y;
      const m = mat[i];
      if (m) {
        const hard = HARD[m];
        if (m === B.VEST || m === B.HELMET) res.armor = true;
        if (m === B.BONE) res.bone = true;
        if (E < hard * 0.55 && (m === B.HELMET || m === B.VEST)) { E = 0; res.stopped = true; if (m === B.HELMET) { removeCell(i); } break; }
        E -= hard;
        removeCell(i);
        // ferida: tecidos moles em volta do caminho
        const r = r0 + Math.min(rMax, depth * rGrow);
        if (r > 0.95) {
          const R = Math.ceil(r);
          for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) for (let c = -R; c <= R; c++) {
            const xx = x + a, yy = y + b, zz = z + c;
            if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
            // distância até a linha do tiro
            const qx = a, qy = b, qz = c;
            const along = qx * ux + qy * uy + qz * uz;
            const d2 = qx * qx + qy * qy + qz * qz - along * along;
            if (d2 > r * r) continue;
            const j = xx + nx * zz + sy * yy, mm = mat[j];
            if (!mm) continue;
            if (HARD[mm] > 1.6 && !(mm === B.BONE && m === B.BONE && Math.random() < 0.35)) continue;
            removeCell(j);
          }
        }
        depth++;
        if (E <= 0) { res.stopped = true; break; }
      }
      // próxima célula (DDA simples em passos pequenos)
      const tx = ux > 0 ? (x + 1 - px) / ux : ux < 0 ? (x - px) / ux : 1e9;
      const ty = uy > 0 ? (y + 1 - py) / uy : uy < 0 ? (y - py) / uy : 1e9;
      const tz = uz > 0 ? (z + 1 - pz) / uz : uz < 0 ? (z - pz) / uz : 1e9;
      const tt = Math.min(tx, ty, tz) + 1e-4;
      px += ux * tt; py += uy * tt; pz += uz * tt;
      x = Math.floor(px); y = Math.floor(py); z = Math.floor(pz);
    }
    // t de saída no mundo (células → mundo: dividir pelo comprimento do vetor de direção em células)
    const travelled = Math.hypot(px - (h.ox + h.dx * h.t), py - (h.oy + h.dy * h.t), pz - (h.oz + h.dz * h.t));
    res.exitT = h.t + travelled / len;
    res.energy = Math.max(0, E);
    res.cells = kill.length;
    if (kill.length) this.applyDamage(p, kill, wdx, wdy, wdz, Math.max(energy * 0.6, 6), g, res, fxk);
    this.hitT[p.id] = performance.now() / 1000;
    return res;
  }

  /** Explosão: estilhaços (balas pequenas) para todos os lados + carne arrancada bem perto. */
  blast(cx: number, cy: number, cz: number, r: number, g: Game | null) {
    // perto do corpo?
    const mx = (this.bmin.x + this.bmax.x) / 2, my = (this.bmin.y + this.bmax.y) / 2, mz = (this.bmin.z + this.bmax.z) / 2;
    const dist = Math.hypot(mx - cx, my - cy, mz - cz);
    if (dist > r * 2.6 + 3) return 0;
    let hits = 0;
    const n = Math.round(Math.min(70, 26 + r * 8) * Math.max(0.25, 1 - dist / (r * 2.6 + 3)));
    for (let k = 0; k < n; k++) {
      // estilhaço mirando o corpo com espalhamento
      const tx = this.bmin.x + Math.random() * (this.bmax.x - this.bmin.x);
      const ty = this.bmin.y + Math.random() * (this.bmax.y - this.bmin.y);
      const tz = this.bmin.z + Math.random() * (this.bmax.z - this.bmin.z);
      let dx = tx - cx, dy = ty - cy, dz = tz - cz;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const h = this.rayHit(cx, cy, cz, dx, dy, dz, r * 3 + 6);
      if (!h) continue;
      const near = 1 - Math.min(1, h.t / (r * 2.6 + 3));
      this.shoot(h, dx, dy, dz, 3 + near * 14 * (0.5 + Math.random()), 0.7 + near * 1.2, g, 0.25, 1.4, 0.3);
      hits++;
      if (this.dead && Math.random() < 0.3) break;
    }
    return hits;
  }

  /** Remove as células, espirra sangue/carne, mancha em volta, checa membros e sinais vitais. */
  applyDamage(p: Part, kill: number[], wdx: number, wdy: number, wdz: number, speed: number, g: Game | null, res: ShotResult | null, fxk = 1) {
    let flesh = 0, wx = 0, wy = 0, wz = 0, wn = 0;
    let drops = 0, chunks = 0;
    const maxDrops = Math.round(46 * fxk), maxChunks = Math.round(26 * fxk);
    for (const i of kill) {
      const m = p.mat[i];
      p.mat[i] = 0;
      if (BLEED[m] > 0.5) flesh++;
      if (m === B.BRAIN) this.brainHit++;
      if (m === B.HEART) this.heartHit++;
      if (m === B.BONE) {
        p.centerBody(i, _arr);
        if (p.id === PT.TORSO && _arr[0] === 0 && _arr[2] === 1.5) this.spineHit++;
        if (p.id === PT.HEAD && _arr[1] < 52) this.neckHit++;
      }
      p.centerBody(i, _arr);
      if (BLEED[m] > 0) { wx += _arr[0]; wy += _arr[1]; wz += _arr[2]; wn++; }
      if (!g) continue;
      p.centerWorld(i, _w);
      // pedaço (carne, osso, pano)
      if (chunks < maxChunks && Math.random() < (BLEED[m] > 0.5 ? 0.34 : 0.45)) {
        chunks++;
        const sp = speed * (0.25 + Math.random() * 0.7);
        const o = i * 3;
        const bl = Math.min(0.85, p.soak[i] / 255 * 0.9 + (BLEED[m] > 0.5 ? 0.2 : 0));
        g.debris.spawnRGB(_w.x, _w.y, _w.z, wdx * sp + (Math.random() - .5) * 5, wdy * sp + Math.random() * 4 + 1.5, wdz * sp + (Math.random() - .5) * 5,
          p.col[o] + (BLOOD_LIN[0] - p.col[o]) * bl, p.col[o + 1] + (BLOOD_LIN[1] - p.col[o + 1]) * bl, p.col[o + 2] + (BLOOD_LIN[2] - p.col[o + 2]) * bl,
          S * this.scale * (1 + Math.random() * 1.2), P_NOSETTLE);
      }
      // gotas de sangue: espirram para a frente (saída) e um pouco para trás (entrada)
      if (BLEED[m] > 0.2) {
        const nd = m === B.HEART ? 4 : BLEED[m] > 0.5 ? 2 : 1;
        for (let k = 0; k < nd && drops < maxDrops; k++) {
          drops++;
          const back = Math.random() < 0.16 ? -0.35 : 1;
          const sp = speed * back * (0.35 + Math.random() * 0.9);
          g.debris.spawnRGB(_w.x, _w.y, _w.z, wdx * sp + (Math.random() - .5) * 6, wdy * sp + Math.random() * 4 + 1, wdz * sp + (Math.random() - .5) * 6,
            0.32 + Math.random() * 0.1, 0.008, 0.014, (0.08 + Math.random() * 0.16) * (0.6 + 0.4 * this.scale), P_BLOOD);
        }
      }
    }
    if (wn) {
      // marca onde está a ferida (média ponderada; usado para gotejar e para a mão na cura)
      const k = p.id;
      this.woundAt[k * 3] += wx; this.woundAt[k * 3 + 1] += wy; this.woundAt[k * 3 + 2] += wz; this.woundN[k] += wn;
      this.lastWoundPart = k;
      this.soakAround(p, wx / wn, wy / wn, wz / wn, 2.6, 130);
    }
    p.recount();
    p.dirty = true;
    if (res) { res.flesh += flesh; }
    this.checkAttach(p, wdx * speed * 0.4, wdy * speed * 0.4 + 2, wdz * speed * 0.4);
    this.vitals();
    if (res && this.dead) res.killed = true;
  }

  /** Mancha de sangue em volta de um ponto (coordenadas do corpo). */
  soakAround(p: Part, bx: number, by: number, bz: number, r: number, amt: number) {
    const d = p.def;
    const cx = bx - d.min[0], cy = by - d.min[1], cz = bz - d.min[2];
    const R = Math.ceil(r);
    let changed = false;
    for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(p.ny - 1, Math.floor(cy + R)); y++)
      for (let z = Math.max(0, Math.floor(cz - R)); z <= Math.min(p.nz - 1, Math.floor(cz + R)); z++)
        for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(p.nx - 1, Math.floor(cx + R)); x++) {
          const i = p.idx(x, y, z);
          if (!p.mat[i]) continue;
          const dd = Math.hypot(x + .5 - cx, y + .5 - cy, z + .5 - cz);
          if (dd > r) continue;
          const v = Math.min(255, p.soak[i] + amt * (1 - dd / (r + 0.5)));
          if (v - p.soak[i] >= 4) { p.soak[i] = v; changed = true; }
        }
    if (changed) p.dirty = true;
  }

  private vitals() {
    if (this.dead) return;
    const A = this.parts;
    // herói: órgão atingido não mata, só perder a cabeça ou o tronco (o vigor cuida do resto)
    if (this.tough) { if (!A[PT.HEAD].attached) this.kill('cabeça'); else if (!A[PT.TORSO].attached) this.kill('tronco'); return; }
    if (this.brainHit >= 1) this.kill('cabeça');
    else if (this.heartHit >= 3) this.kill('coração');
    else if (this.neckHit >= 1 || this.spineHit >= 2) this.kill('coluna');
    else if (!A[PT.HEAD].attached) this.kill('cabeça');
    else if (!A[PT.TORSO].attached) this.kill('tronco');
  }

  // ---------- membros que caem ----------
  /** Depois de um dano: o que não está mais ligado à junta vira pedaço solto (com os filhos). */
  checkAttach(p: Part, vx: number, vy: number, vz: number) {
    if (!p.attached) return;
    const reach = this.reachable(p);
    const pieces: GibPiece[] = [];
    const parts: number[] = [];
    let cells = 0, bleed = 0;
    // células soltas desta parte
    let loose = 0;
    for (let i = 0; i < p.n; i++) if (p.mat[i] && !reach[i]) loose++;
    if (loose) {
      const m2 = new Uint8Array(p.n);
      for (let i = 0; i < p.n; i++) if (p.mat[i] && !reach[i]) { m2[i] = p.mat[i]; p.mat[i] = 0; }
      const geo = new THREE.BufferGeometry();
      const d = p.def;
      buildGeo(geo, p.nx, p.ny, p.nz, m2, p.col, p.soak, null, d.min[0] - p.jx, d.min[1] - p.jy, d.min[2] - p.jz, this.bandGlow, this.eyeGlow);
      pieces.push({ geo, matrix: p.mesh.matrix.clone() });
      cells += loose; bleed += loose;
      p.recount(); p.dirty = true;
      if (p.id === PT.HEAD && loose > 40 && !this.tough) this.kill('cabeça');
    }
    // filhos sem apoio
    for (const c of CHILDREN[p.id]) {
      const ch = this.parts[c];
      if (!ch.attached) continue;
      if (this.attachedAt(p, ch, reach)) continue;
      this.detachTree(c, pieces, parts);
    }
    if (!pieces.length) return;
    for (const k of parts) cells += this.parts[k].total;
    bleed = Math.min(1, cells / 300);
    this.onGib?.({ pieces, vx, vy, vz, bleed, cells, parts });
    this.vitals();
  }

  /** Arranca a parte inteira (e o que vem pendurado nela): golpe final dos heróis. */
  rip(k: number, vx: number, vy: number, vz: number) {
    if (k === PT.PELVIS || !this.parts[k].attached) return false;
    const pieces: GibPiece[] = [], parts: number[] = [];
    this.detachTree(k, pieces, parts);
    if (!pieces.length) return false;
    let cells = 0;
    for (const j of parts) cells += this.parts[j].total;
    this.onGib?.({ pieces, vx, vy, vz, bleed: Math.min(1, cells / 300), cells, parts });
    this.vitals();
    return true;
  }

  /** Solta a parte e todos os filhos (viram pedaços; a parte fica vazia esperando a cura). */
  private detachTree(k: number, pieces: GibPiece[], parts: number[]) {
    const p = this.parts[k];
    if (!p.attached) return;
    if (p.dirty) p.rebuild(this.bandGlow, this.eyeGlow);
    if (p.count) { const geo = p.geo.clone(); geo.setIndex(indexAttr()); pieces.push({ geo, matrix: p.mesh.matrix.clone() }); }
    p.mat.fill(0); p.recount(); p.attached = false; p.dirty = true;
    parts.push(k);
    // a ferida fica no toco do pai
    const par = p.def.parent;
    if (par >= 0) {
      const pp = this.parts[par];
      this.woundAt[par * 3] += p.jx * 6; this.woundAt[par * 3 + 1] += p.jy * 6; this.woundAt[par * 3 + 2] += p.jz * 6; this.woundN[par] += 6;
      this.soakAround(pp, Math.max(pp.def.min[0] + 0.5, Math.min(pp.def.min[0] + pp.nx - 0.5, p.jx)), Math.max(pp.def.min[1] + 0.5, Math.min(pp.def.min[1] + pp.ny - 0.5, p.jy)), p.jz, 2.5, 200);
    }
    for (const c of CHILDREN[k]) this.detachTree(c, pieces, parts);
  }

  /** Busca em largura a partir das células perto da junta da parte. */
  private reachable(p: Part) {
    const reach = new Uint8Array(p.n);
    const q: number[] = [];
    const d = p.def, sy = p.nx * p.nz;
    if (p.id === PT.PELVIS) { for (let i = 0; i < p.n; i++) if (p.mat[i]) reach[i] = 1; return reach; }
    const jx = clamp(p.jx - d.min[0], 0.5, p.nx - 0.5), jy = clamp(p.jy - d.min[1], 0.5, p.ny - 0.5), jz = clamp(p.jz - d.min[2], 0.5, p.nz - 0.5);
    for (let y = 0; y < p.ny; y++) for (let z = 0; z < p.nz; z++) for (let x = 0; x < p.nx; x++) {
      const i = x + p.nx * z + sy * y;
      if (!p.mat[i]) continue;
      if (Math.hypot(x + .5 - jx, y + .5 - jy, z + .5 - jz) <= 2.6) { reach[i] = 1; q.push(i); }
    }
    while (q.length) {
      const i = q.pop()!;
      const x = i % p.nx, z = ((i / p.nx) | 0) % p.nz, y = (i / sy) | 0;
      if (x > 0 && p.mat[i - 1] && !reach[i - 1]) { reach[i - 1] = 1; q.push(i - 1); }
      if (x < p.nx - 1 && p.mat[i + 1] && !reach[i + 1]) { reach[i + 1] = 1; q.push(i + 1); }
      if (z > 0 && p.mat[i - p.nx] && !reach[i - p.nx]) { reach[i - p.nx] = 1; q.push(i - p.nx); }
      if (z < p.nz - 1 && p.mat[i + p.nx] && !reach[i + p.nx]) { reach[i + p.nx] = 1; q.push(i + p.nx); }
      if (y > 0 && p.mat[i - sy] && !reach[i - sy]) { reach[i - sy] = 1; q.push(i - sy); }
      if (y < p.ny - 1 && p.mat[i + sy] && !reach[i + sy]) { reach[i + sy] = 1; q.push(i + sy); }
    }
    return reach;
  }

  /** O filho ainda tem onde se segurar no pai? */
  private attachedAt(par: Part, ch: Part, reach: Uint8Array) {
    const d = par.def;
    const ax = clamp(ch.jx - d.min[0], 0.5, par.nx - 0.5), ay = clamp(ch.jy - d.min[1], 0.5, par.ny - 0.5), az = clamp(ch.jz - d.min[2], 0.5, par.nz - 0.5);
    let n = 0;
    for (let y = Math.max(0, Math.floor(ay - 3)); y <= Math.min(par.ny - 1, Math.floor(ay + 3)); y++)
      for (let z = Math.max(0, Math.floor(az - 3)); z <= Math.min(par.nz - 1, Math.floor(az + 3)); z++)
        for (let x = Math.max(0, Math.floor(ax - 3)); x <= Math.min(par.nx - 1, Math.floor(ax + 3)); x++) {
          const i = par.idx(x, y, z);
          if (reach[i] && Math.hypot(x + .5 - ax, y + .5 - ay, z + .5 - az) <= 2.6) n++;
        }
    if (n < 2) return false;
    // e a própria base do filho existe?
    const cd = ch.def;
    const bx = clamp(ch.jx - cd.min[0], 0.5, ch.nx - 0.5), by = clamp(ch.jy - cd.min[1], 0.5, ch.ny - 0.5), bz = clamp(ch.jz - cd.min[2], 0.5, ch.nz - 0.5);
    let m = 0;
    for (let y = Math.max(0, Math.floor(by - 2)); y <= Math.min(ch.ny - 1, Math.floor(by + 2)); y++)
      for (let z = 0; z < ch.nz; z++) for (let x = 0; x < ch.nx; x++) {
        if (ch.mat[ch.idx(x, y, z)] && Math.hypot(x + .5 - bx, y + .5 - by, z + .5 - bz) <= 2.6) m++;
      }
    return m >= 2;
  }

  // ---------- estado para o jogo ----------
  /** 0..1: quanto o membro funciona (osso inteiro pesa mais). */
  limb(k: number) {
    const p = this.parts[k];
    if (!p.attached || !p.count) return 0;
    const bone = p.boneTotal ? p.boneCount / p.boneTotal : 1;
    const flesh = p.count / p.total;
    return (bone > 0.7 ? 1 : 0.35) * (0.35 + 0.65 * flesh);
  }
  leg(side: number) { return Math.min(this.limb(side ? PT.THIGHR : PT.THIGHL), this.limb(side ? PT.SHINR : PT.SHINL)); }
  arm(side: number) { return Math.min(this.limb(side ? PT.UARMR : PT.UARML), this.limb(side ? PT.FARMR : PT.FARML)); }
  /** Parte mais estragada (para curar primeiro). Prefere partes presas; membros perdidos depois do pai. */
  worstPart() {
    let best = -1, bs = 0;
    for (const p of this.parts) {
      if (p.count === p.total) continue;
      const par = p.def.parent;
      if (par >= 0 && (!this.parts[par].attached || this.parts[par].count < this.parts[par].total * 0.85)) continue;
      const missing = 1 - p.count / p.total;
      const sc = missing * (p.attached ? 1 : 0.8) + (p.def.region === 'leg' || p.def.region === 'head' ? 0.05 : 0);
      if (sc > bs) { bs = sc; best = p.id; }
    }
    return best;
  }
  get hurt() { let m = 0; for (const p of this.parts) m += p.total - p.count; return m; }

  // ---------- cura ----------
  /** Repõe subvoxels (osso → órgãos → carne → pele/roupa), crescendo a partir da junta. Devolve quantos. */
  heal(dt: number, rate: number) {
    if (this.dead) return 0;
    if (this.healPart < 0 || this.parts[this.healPart].count >= this.parts[this.healPart].total) this.healPart = this.worstPart();
    const k = this.healPart;
    if (k < 0) return 0;
    const p = this.parts[k];
    if (!p.attached) { p.attached = true; this.hitT[k] = -99; }
    this.healAcc += dt * rate;
    let n = 0;
    this.blood = Math.min(1, this.blood + dt * 0.05);
    while (this.healAcc >= 1) {
      this.healAcc -= 1;
      const i = this.nextHealCell(p);
      if (i < 0) break;
      p.mat[i] = p.orig[i];
      p.glow[i] = 255; p.glowing = true;
      p.soak[i] = Math.min(p.soak[i], 40);
      n++;
    }
    if (n) {
      p.recount(); p.dirty = true;
      if (p.count >= p.total) { this.woundAt[k * 3] = this.woundAt[k * 3 + 1] = this.woundAt[k * 3 + 2] = 0; this.woundN[k] = 0; }
    }
    return n;
  }

  /** Próxima célula a crescer: camada mais funda primeiro, perto do que já existe. */
  private nextHealCell(p: Part) {
    const sy = p.nx * p.nz;
    const d = p.def;
    const jx = clamp(p.jx - d.min[0], 0.5, p.nx - 0.5), jy = clamp(p.jy - d.min[1], 0.5, p.ny - 0.5), jz = clamp(p.jz - d.min[2], 0.5, p.nz - 0.5);
    let best = -1, bs = 1e9;
    for (let i = 0; i < p.n; i++) {
      const o = p.orig[i];
      if (!o || p.mat[i]) continue;
      const x = i % p.nx, z = ((i / p.nx) | 0) % p.nz, y = (i / sy) | 0;
      const dj = Math.hypot(x + .5 - jx, y + .5 - jy, z + .5 - jz);
      // precisa encostar em algo (ou estar na junta) para parecer que cresce
      const touch = dj <= 2.6 ||
        (x > 0 && p.mat[i - 1]) || (x < p.nx - 1 && p.mat[i + 1]) ||
        (z > 0 && p.mat[i - p.nx]) || (z < p.nz - 1 && p.mat[i + p.nx]) ||
        (y > 0 && p.mat[i - sy]) || (y < p.ny - 1 && p.mat[i + sy]);
      if (!touch) continue;
      const sc = LAYER[o] * 1000 + dj + Math.random() * 1.5;
      if (sc < bs) { bs = sc; best = i; }
    }
    return best;
  }

  setVisible(k: number, v: boolean) { this.parts[k].mesh.visible = v; }

  dispose() {
    for (const p of this.parts) p.geo.dispose();
    this.group.removeFromParent();
  }
}

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
function vsub(a: number, b: number, p: Float32Array, out: THREE.Vector3) { return out.set(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]); }

/** Base ortonormal com Y na direção dada e X o mais perto possível da dica. */
export function basis(y: THREE.Vector3, xh: THREE.Vector3, zh: THREE.Vector3) {
  const Y = y.clone().normalize();
  if (Y.lengthSq() < 0.5) Y.set(0, 1, 0);
  let X = xh.clone().addScaledVector(Y, -xh.dot(Y));
  let Z: THREE.Vector3;
  if (X.lengthSq() < 0.04) {
    Z = zh.clone().addScaledVector(Y, -zh.dot(Y));
    if (Z.lengthSq() < 0.04) Z = new THREE.Vector3(0, 0, 1).addScaledVector(Y, -Y.z);
    Z.normalize();
    X = new THREE.Vector3().crossVectors(Y, Z).normalize();
  } else {
    X.normalize();
    Z = new THREE.Vector3().crossVectors(X, Y).normalize();
  }
  return { x: X, y: Y, z: Z };
}

const _sc = new THREE.Vector3();
/** Esqueleto de descanso com as proporções do físico. */
function restFor(f: Frame) {
  if (!f.b) return REST;
  const R = REST.slice(), set = (k: number, x: number, y: number) => { R[k * 3] = x; R[k * 3 + 1] = y; };
  const W = REST[P.WAIST * 3 + 1], shY = W + f.shY * 10, elY = shY - 12 * f.arm;
  for (const sd of [-1, 1]) {
    const r = sd > 0;
    set(r ? P.SHR : P.SHL, sd * f.sh * 10, shY);
    set(r ? P.ELR : P.ELL, sd * (f.sh * 10 + 0.6), elY);
    set(r ? P.HANDR : P.HANDL, sd * (f.sh * 10 + 1.2), elY - 11 * f.arm);
    set(r ? P.HIPR : P.HIPL, sd * f.hip * 10, REST[P.HIPL * 3 + 1]);
    set(r ? P.KNR : P.KNL, sd * (f.hip * 10 + 0.3), REST[P.KNL * 3 + 1]);
    set(r ? P.ANKR : P.ANKL, sd * (f.hip * 10 + 0.6), REST[P.ANKL * 3 + 1]);
  }
  R[P.NECK * 3 + 1] = W + f.neck * 10; R[P.HEAD * 3 + 1] = W + f.neck * 10 + 5;
  return R;
}

function setPart(p: Part, b: { x: THREE.Vector3; y: THREE.Vector3; z: THREE.Vector3 }, pos: THREE.Vector3, sc = 1, g?: [number, number, number?]) {
  p.mesh.matrix.makeBasis(b.x, b.y, b.z);
  if (g) p.mesh.matrix.scale(_sc.set(sc * g[0], sc * (g[2] ?? 1), sc * g[1]));
  else if (sc !== 1) p.mesh.matrix.scale(_sc.set(sc, sc, sc));
  p.mesh.matrix.setPosition(pos);
  p.mesh.matrixWorldNeedsUpdate = true;
  p.invOk = false;
}

/** DDA numa gradinha: devolve [t, célula] do primeiro sólido (t em unidades do raio). */
function gridRay(nx: number, ny: number, nz: number, mat: Uint8Array, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): [number, number] | null {
  // entra na caixa
  let t0 = 0, t1 = maxT;
  const o = [ox, oy, oz], d = [dx, dy, dz], n = [nx, ny, nz];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) { if (o[a] < 0 || o[a] > n[a]) return null; continue; }
    let ta = (0 - o[a]) / d[a], tb = (n[a] - o[a]) / d[a];
    if (ta > tb) { const q = ta; ta = tb; tb = q; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  let t = t0 + 1e-5;
  let x = Math.floor(ox + dx * t), y = Math.floor(oy + dy * t), z = Math.floor(oz + dz * t);
  x = Math.min(nx - 1, Math.max(0, x)); y = Math.min(ny - 1, Math.max(0, y)); z = Math.min(nz - 1, Math.max(0, z));
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const adx = Math.abs(dx) || 1e-9, ady = Math.abs(dy) || 1e-9, adz = Math.abs(dz) || 1e-9;
  const px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
  let tMaxX = t + (sx > 0 ? x + 1 - px : px - x) / adx;
  let tMaxY = t + (sy > 0 ? y + 1 - py : py - y) / ady;
  let tMaxZ = t + (sz > 0 ? z + 1 - pz : pz - z) / adz;
  const tdx = 1 / adx, tdy = 1 / ady, tdz = 1 / adz;
  const sY = nx * nz;
  for (let i = 0; i < 200; i++) {
    const c = x + nx * z + sY * y;
    if (mat[c]) return [t, c];
    if (tMaxX < tMaxY && tMaxX < tMaxZ) { x += sx; t = tMaxX; tMaxX += tdx; }
    else if (tMaxY < tMaxZ) { y += sy; t = tMaxY; tMaxY += tdy; }
    else { z += sz; t = tMaxZ; tMaxZ += tdz; }
    if (t > t1 || x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return null;
  }
  return null;
}
