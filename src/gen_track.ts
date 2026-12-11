// Pista: um circuito oval com curvas inclinadas, zebras, caixa de brita e muro de pneus; arquibancadas;
// boxes com carros para dirigir; e no meio uma área de manobras para capotar e amassar:
// rampa de salto, rampa de capotar (só um lado sobe), morrinhos, muro de batida e uma fila de carros.
import { SX, SZ } from './config';
import { M } from './materials';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit, sstep } from './genkit';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';

export const TRACK = {
  GY: 10,
  C1: [78, 128] as const, C2: [178, 128] as const, R: 66,
  HW: 12,
};

/** distância (com sinal) até a linha do meio da pista: + para fora do oval */
export function trackS(x: number, z: number) {
  const { C1, C2, R } = TRACK;
  if (x >= C1[0] && x <= C2[0]) return Math.abs(z - 128) - R;
  const c = x < C1[0] ? C1 : C2;
  return Math.hypot(x - c[0], z - c[1]) - R;
}
/** quanto de curva (0 na reta, 1 no meio da curva) */
function turnK(x: number) {
  const { C1, C2 } = TRACK;
  // a inclinação entra devagar, começando ainda na reta (senão vira rampa)
  if (x < C1[0] + 24) return sstep(-24, 30, C1[0] - x);
  if (x > C2[0] - 24) return sstep(-24, 30, x - C2[0]);
  return 0;
}
/** posição ao longo da pista (para pintar a zebra e a largada) */
function along(x: number, z: number) {
  const { C1, C2 } = TRACK;
  if (x >= C1[0] && x <= C2[0]) return x;
  const c = x < C1[0] ? C1 : C2;
  return Math.atan2(z - c[1], x - c[0]) * 66;
}

export function generateTrack(w: World, seed = 7): GenResult {
  const k = new Kit(w, seed);
  const R = k.R, H = k.H;
  const { GY, HW } = TRACK;
  const I = (x: number, z: number) => x + SX * z;

  // ---------- relevo ----------
  // jump: rampa de subida, vão e rampa de descida (eixo x)
  const JZ0 = 138, JZ1 = 156, JX0 = 66, JX1 = 86, JG = 104, JL = 130, JH = 6;
  // rampa de capotar: só a metade de cima (z alto) sobe
  const RX0 = 150, RX1 = 166, RZ0 = 104, RZM = 112, RZ1 = 122, RH = 8;
  // morrinhos
  const hill = (x: number, z: number) => {
    if (x < 140 || x > 180 || z < 132 || z > 174) return 0;
    const e = sstep(140, 146, x) * sstep(180, 174, x) * sstep(132, 138, z) * sstep(174, 168, z);
    return Math.max(0, Math.round((Math.sin(x * 0.33) * Math.sin(z * 0.29 + 1) * 2.6 + 0.6) * e));
  };
  const ramp = (x: number, z: number) => {
    let h = 0;
    if (z >= JZ0 && z <= JZ1) {
      if (x >= JX0 && x <= JX1) h = Math.round(JH * ((x - JX0) / (JX1 - JX0)) ** 1.6);
      else if (x >= JG && x <= JL) h = Math.round(JH * (1 - (x - JG) / (JL - JG)));
    }
    if (z >= RZM && z <= RZ1 && x >= RX0 && x <= RX1) h = Math.max(h, Math.round(RH * (x - RX0) / (RX1 - RX0)));
    return h;
  };
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z), tk = turnK(x);
    let h = GY;
    // curva inclinada: a borda de fora sobe (até 3)
    if (Math.abs(s) <= HW + 4 && tk > 0) h += Math.round(Math.max(0, (s + HW) / (2 * HW)) * 3 * tk);
    else if (s > HW + 4 && tk > 0) h += Math.round(3 * tk);
    if (s < -HW - 2) h += hill(x, z) + ramp(x, z);
    // terreno fora do muro sobe de leve (arquibancada fica num barranco)
    if (s > 30) h += Math.min(4, Math.floor((s - 30) / 6));
    H[I(x, z)] = h;
  }

  const surf = (x: number, z: number) => {
    const s = trackS(x, z), tk = turnK(x), a = along(x, z);
    if (Math.abs(s) <= HW) {
      // largada: xadrez na reta de cima
      if (Math.abs(x - 128) <= 1 && z < 128) return ((x + z) & 1) ? M.WHITE : M.METAL_DARK;
      if (Math.abs(s) >= HW - 1) return (Math.floor(a / 3) & 1) ? M.CAR_RED : M.WHITE;   // zebra
      if (Math.abs(s) === HW - 2) return M.ROAD_WHITE;
      return M.ASPHALT;
    }
    if (s > HW && s <= HW + 4) return tk > 0.2 ? M.GRAVEL : M.GRASS;  // caixa de brita nas curvas
    if (s < -HW - 2) {
      // pátio de manobras: asfalto velho nas rampas e no meio
      const x0 = x, z0 = z;
      if ((z0 >= 100 && z0 <= 124 && x0 >= 100 && x0 <= 172) || ramp(x0, z0) > 0 || (z0 >= 134 && z0 <= 160 && x0 >= 60 && x0 <= 136)) return M.ASPHALT;
      if (z0 >= 80 && z0 <= 98 && x0 >= 86 && x0 <= 170) return M.CONCRETE;   // boxes
      if (hill(x0, z0) > 0) return M.DIRT;
    }
    return (k.hash(x >> 2, z >> 2, 3) < 0.5) ? M.GRASS : M.GRASS2;
  };
  k.fillTerrain((x, y, z, d) => (d === 0 ? surf(x, z) : d < 3 ? M.DIRT : M.STONE));

  // ---------- muro de pneus (curvas) e muro de concreto (retas) ----------
  k.newGrp();
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z);
    if (s < HW + 5 || s >= HW + 7) continue;
    const gy = H[I(x, z)] + 1, tk = turnK(x);
    if (tk > 0.05) {
      // pilhas de pneus (3 de altura), com faixa branca
      for (let y = gy; y < gy + 3; y++) k.set(x, y, z, y === gy + 1 && (Math.floor(along(x, z) / 4) & 1) ? M.WHITE : M.RUBBER);
    } else {
      for (let y = gy; y < gy + 3; y++) k.set(x, y, z, y === gy + 2 ? M.CAR_RED : M.CONCRETE);
    }
  }
  // muro interno baixo nas retas (separa a pista do pátio), com aberturas
  for (let x = 92; x <= 164; x++) for (const zz of [128 - 66 + HW + 3, 128 + 66 - HW - 3]) {
    if (Math.abs(x - 128) < 8) continue;   // passagem
    const gy = H[I(x, zz)] + 1;
    k.set(x, gy, zz, M.CONCRETE); k.set(x, gy + 1, zz, (x & 3) < 2 ? M.WHITE : M.CAR_RED);
  }

  // ---------- arquibancadas (fora da reta de baixo) ----------
  const seatC = [M.CAR_BLUE, M.CAR_RED, M.CAR_YELLOW, M.CAR_MINT];
  for (let x = 84; x <= 172; x++) {
    k.newGrp();
    for (let row = 0; row < 9; row++) {
      const z = 128 + 66 + HW + 12 + row * 2, base = H[I(x, z)];
      const top = base + 1 + row;
      for (let y = base + 1; y <= top; y++) { k.set(x, y, z, M.CONCRETE); k.set(x, y, z + 1, M.CONCRETE); }
      if (x % 3 !== 0) k.set(x, top + 1, z, seatC[(Math.floor(x / 22) + row) % 4]);
    }
  }
  // cobertura da arquibancada
  k.newGrp();
  for (let x = 84; x <= 172; x += 8) for (let y = 0; y < 16; y++) k.set(x, H[I(x, 228)] + 1 + y, 229, M.METAL_DARK);
  for (let x = 82; x <= 174; x++) for (let z = 206; z <= 230; z++) k.set(x, H[I(x, 228)] + 17, z, z === 206 ? M.CAR_RED : M.METAL);

  // ---------- boxes: garagens abertas ----------
  for (let b = 0; b < 8; b++) {
    k.newGrp();
    const x0 = 88 + b * 10, gy = GY + 1;
    for (let y = gy; y < gy + 7; y++) for (let z = 82; z <= 98; z++) { k.set(x0, y, z, z === 82 ? M.CAR_RED : M.CONCRETE_DARK); }
    for (let x = x0; x <= x0 + 10; x++) for (let z = 82; z <= 99; z++) k.set(x, gy + 7, z, z === 99 ? M.CAR_RED : M.METAL_DARK);
    for (let x = x0; x <= x0 + 10; x++) for (let y = gy; y < gy + 7; y++) k.set(x, y, 81, M.CONCRETE_DARK);
  }
  k.newGrp();
  for (let x = 88; x <= 168; x++) for (let y = GY + 1; y < GY + 8; y++) k.set(x, y, 81, y === GY + 6 ? M.WHITE : M.CONCRETE_DARK);

  // ---------- muro de batida (no fim do pátio) e blocos ----------
  k.newGrp();
  for (let z = 146; z <= 172; z++) for (let x = 204; x <= 206; x++) for (let y = 1; y <= 6; y++) k.set(x, H[I(x, z)] + y, z, y === 6 ? M.CAR_YELLOW : M.BRICK);
  // ---------- postes ----------
  for (let a = 0; a < 16; a++) {
    const t = a / 16 * Math.PI * 2;
    let x = Math.round(128 + Math.cos(t) * 122), z = Math.round(128 + Math.sin(t) * 108);
    x = Math.max(3, Math.min(SX - 4, x)); z = Math.max(3, Math.min(SZ - 4, z));
    if (trackS(x, z) < HW + 9) continue;
    if (z > 200 && x > 80 && x < 176) continue;
    k.lampPost(x, z, 14);
  }
  // árvores fora da pista
  for (let i = 0; i < 70; i++) {
    const x = (R() * SX) | 0, z = (R() * SZ) | 0;
    if (trackS(x, z) < HW + 12 || (z > 200 && x > 78 && x < 178)) continue;
    if (k.get(x, H[I(x, z)] + 1, z)) continue;
    R() < 0.5 ? k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.8 + R() * 0.4) : k.pine(x, z, 0.8 + R() * 0.4);
  }

  // ---------- carros ----------
  const vehicles: VehSpawn[] = [];
  const box: VKind[] = ['sedan', 'hatch', 'suv', 'pickup', 'taxi', 'police', 'van', 'cab'];
  const paints = [0xc2272d, 0x1f5fbf, 0xf2f2f2, 0x16181c, 0xe0b020, 0x2f8f4f, 0x8a8f98, 0xe2672a];
  box.forEach((kind, i) => vehicles.push({ kind, x: 93 + i * 10, z: 90, y: GY + 1, yaw: -Math.PI / 2, paint: kind === 'taxi' || kind === 'police' || kind === 'cab' ? undefined : paints[i] }));
  // fila de carros velhos para atropelar, perto do muro de batida
  for (let i = 0; i < 4; i++) vehicles.push({ kind: (['sedan', 'hatch', 'suv', 'van'] as VKind[])[i], x: 193, z: 150 + i * 6, y: H[I(193, 150 + i * 6)] + 1, yaw: 0, paint: paints[(i * 3 + 1) % paints.length] });
  vehicles.push({ kind: 'bus', x: 112, z: 170, y: H[I(112, 170)] + 1, yaw: 0 });
  // na pista, parados na largada
  vehicles.push({ kind: 'sedan', x: 120, z: 66, y: GY + 1, yaw: 0, paint: 0xe2672a });
  vehicles.push({ kind: 'hatch', x: 136, z: 58, y: GY + 1, yaw: 0, paint: 0x1f5fbf });

  return k.result([128, GY + 9, 112], { center: [128, GY + 4, 128], vehicles });
}
