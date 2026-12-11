// Pista: oval de corrida estilo stock car ocupando o mapa inteiro. Retas compridas, curvas largas e bem
// inclinadas, faixa de aproximação (apron) por dentro, muro de concreto com alambrado por fora,
// arquibancada enorme na reta principal, boxes no meio e um pátio de manobras (rampa de salto,
// rampa de capotar, muro de batida) para quem só quer amassar carro.
import { SX, SZ } from './config';
import { M } from './materials';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit, sstep } from './genkit';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';

/** Linha do meio da pista: retângulo de cantos redondos (centro CX,CZ; meia-largura A,B; raio do canto RC). */
export const TRACK = {
  GY: 10,
  CX: 128, CZ: 118, A: 106, B: 80, RC: 56,
  HW: 15,        // meia-largura do asfalto (30 de largura: cabem 4 carros lado a lado)
  BANK: 5,       // quanto a borda de fora sobe no meio da curva
};
const BX = TRACK.A - TRACK.RC, BZ = TRACK.B - TRACK.RC;
/** comprimento da volta (linha do meio) */
export const LAP = 4 * BX + 4 * BZ + 2 * Math.PI * TRACK.RC;

/** distância (com sinal) até a linha do meio: + para fora do oval */
export function trackS(x: number, z: number) {
  const qx = Math.abs(x - TRACK.CX) - BX, qz = Math.abs(z - TRACK.CZ) - BZ;
  const ox = Math.max(qx, 0), oz = Math.max(qz, 0);
  return Math.hypot(ox, oz) + Math.min(Math.max(qx, qz), 0) - TRACK.RC;
}

/** quanto de curva (0 na reta, 1 no meio da curva): a inclinação entra e sai devagar */
export function turnK(x: number, z: number) {
  const qx = Math.abs(x - TRACK.CX) - BX, qz = Math.abs(z - TRACK.CZ) - BZ;
  const kx = sstep(-26, 18, qx), kz = sstep(-26, 18, qz);
  return Math.min(kx, kz) > 0 ? kx * kz : 0;
}

/** posição ao longo da volta (0..LAP), no sentido da corrida: reta de baixo (z alto) andando para +x, curvas à esquerda */
export function trackParam(x: number, z: number) {
  const qx = x - TRACK.CX, qz = z - TRACK.CZ, R = TRACK.RC;
  const nx = Math.max(-BX, Math.min(BX, qx)), nz = Math.max(-BZ, Math.min(BZ, qz));
  let dx = qx - nx, dz = qz - nz;
  if (dx === 0 && dz === 0) {
    // dentro do retângulo de dentro: o lado mais perto
    const t = [BZ - qz, qx + BX, qz + BZ, BX - qx];
    const m = Math.min(...t);
    if (m === t[0]) dz = 1; else if (m === t[1]) dx = -1; else if (m === t[2]) dz = -1; else dx = 1;
  }
  const Q = Math.PI / 2;
  const S1 = 2 * BX, S2 = S1 + R * Q, S3 = S2 + 2 * BZ, S4 = S3 + R * Q, S5 = S4 + 2 * BX, S6 = S5 + R * Q, S7 = S6 + 2 * BZ;
  if (dz > 0 && dx === 0) return nx + BX;                                  // reta de baixo (+x)
  if (dx > 0 && dz === 0) return S2 + (BZ - nz);                           // reta da direita (-z)
  if (dz < 0 && dx === 0) return S5 - (nx + BX) + 0;                       // reta de cima (-x)
  if (dx < 0 && dz === 0) return S6 + (nz + BZ);                           // reta da esquerda (+z)
  const a = Math.atan2(dz, dx);
  if (dx > 0 && dz > 0) return S1 + R * (Q - a);                           // canto de baixo à direita
  if (dx > 0 && dz < 0) return S3 + R * (-a);                              // canto de cima à direita
  if (dx < 0 && dz < 0) return S5 + R * (-Q - a);                          // canto de cima à esquerda
  return S7 + R * (Math.PI - a);                                           // canto de baixo à esquerda
}

/** ponto da pista na posição s, deslocado l para fora; devolve [x, z, direção x, direção z] */
export function trackPoint(s: number, l: number, out: number[] = [0, 0, 0, 0]) {
  const R = TRACK.RC + l, Q = Math.PI / 2;
  s = ((s % LAP) + LAP) % LAP;
  const S1 = 2 * BX, S2 = S1 + TRACK.RC * Q, S3 = S2 + 2 * BZ, S4 = S3 + TRACK.RC * Q, S5 = S4 + 2 * BX, S6 = S5 + TRACK.RC * Q, S7 = S6 + 2 * BZ;
  const C = (cx: number, cz: number, a: number, da: number) => { out[0] = TRACK.CX + cx + Math.cos(a) * R; out[1] = TRACK.CZ + cz + Math.sin(a) * R; out[2] = -Math.sin(a) * da; out[3] = Math.cos(a) * da; return out; };
  const L = (x: number, z: number, fx: number, fz: number) => { out[0] = TRACK.CX + x; out[1] = TRACK.CZ + z; out[2] = fx; out[3] = fz; return out; };
  if (s < S1) return L(-BX + s, BZ + TRACK.RC + l, 1, 0);
  if (s < S2) return C(BX, BZ, Q - (s - S1) / TRACK.RC, -1);
  if (s < S3) return L(BX + TRACK.RC + l, BZ - (s - S2), 0, -1);
  if (s < S4) return C(BX, -BZ, -(s - S3) / TRACK.RC, -1);
  if (s < S5) return L(BX - (s - S4), -BZ - TRACK.RC - l, -1, 0);
  if (s < S6) return C(-BX, -BZ, -Q - (s - S5) / TRACK.RC, -1);
  if (s < S7) return L(-BX - TRACK.RC - l, -BZ + (s - S6), 0, 1);
  return C(-BX, BZ, Math.PI - (s - S7) / TRACK.RC, -1);
}

/** largada: na reta de baixo, em frente à arquibancada */
export const START_S = BX + 10;

export function generateTrack(w: World, seed = 7): GenResult { return buildTrack(w, seed, false); }
export function generateRace(w: World, seed = 7): GenResult { return buildTrack(w, seed, true); }

function buildTrack(w: World, seed: number, race: boolean): GenResult {
  const k = new Kit(w, seed);
  const R = k.R, H = k.H;
  const { GY, HW, BANK } = TRACK;
  const I = (x: number, z: number) => x + SX * z;

  // ---------- pátio de manobras (no meio) ----------
  const JZ0 = 132, JZ1 = 150, JX0 = 64, JX1 = 84, JG = 102, JL = 128, JH = 6;
  const RX0 = 146, RX1 = 162, RZM = 108, RZ1 = 118, RH = 8;
  const ramp = (x: number, z: number) => {
    let h = 0;
    if (z >= JZ0 && z <= JZ1) {
      if (x >= JX0 && x <= JX1) h = Math.round(JH * ((x - JX0) / (JX1 - JX0)) ** 1.6);
      else if (x >= JG && x <= JL) h = Math.round(JH * (1 - (x - JG) / (JL - JG)));
    }
    if (z >= RZM && z <= RZ1 && x >= RX0 && x <= RX1) h = Math.max(h, Math.round(RH * (x - RX0) / (RX1 - RX0)));
    return h;
  };
  const yard = (x: number, z: number) => (z >= 100 && z <= 122 && x >= 96 && x <= 168) || ramp(x, z) > 0 || (z >= 128 && z <= 154 && x >= 58 && x <= 134);

  // ---------- relevo ----------
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z), tk = turnK(x, z);
    let h = GY;
    // curva inclinada: sobe de dentro para fora (só no asfalto; o apron fica plano)
    if (tk > 0) {
      if (s >= -HW && s <= HW) h += Math.round(((s + HW) / (2 * HW)) * BANK * tk);
      else if (s > HW) h += Math.round(BANK * tk);
    }
    if (s < -HW - 6) h += ramp(x, z);
    H[I(x, z)] = h;
  }

  const surf = (x: number, z: number) => {
    const s = trackS(x, z), a = trackParam(x, z);
    if (s >= -HW && s <= HW) {
      // linha de chegada: xadrez atravessando a reta
      if (Math.abs(a - START_S) <= 1.5) return ((x + z) & 1) ? M.WHITE : M.METAL_DARK;
      if (s >= HW - 1) return M.ROAD_WHITE;                       // faixa branca junto do muro
      if (Math.abs(s - (-HW + 1)) < 0.5) return M.CAR_YELLOW;     // linha amarela do apron
      return M.ASPHALT;
    }
    if (s < -HW && s >= -HW - 6) return M.CONCRETE_DARK;          // apron
    if (s > HW) return M.CONCRETE;
    if (yard(x, z)) return M.ASPHALT;
    if (z >= 64 && z <= 84 && x >= 84 && x <= 172) return M.CONCRETE;   // boxes
    return (k.hash(x >> 2, z >> 2, 3) < 0.5) ? M.GRASS : M.GRASS2;
  };
  k.fillTerrain((x, y, z, d) => (d === 0 ? surf(x, z) : d < 3 ? M.DIRT : M.STONE));

  // ---------- muro de fora (concreto com faixa) + alambrado ----------
  k.newGrp();
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z);
    if (s < HW + 1 || s >= HW + 3) continue;
    const gy = H[I(x, z)] + 1, a = trackParam(x, z);
    for (let y = gy; y < gy + 4; y++) k.set(x, y, z, y === gy + 3 ? M.WHITE : y === gy ? ((Math.floor(a / 6) & 1) ? M.CAR_BLUE : M.CONCRETE) : M.CONCRETE);
    // alambrado: postes e cabos por cima do muro (no lado de fora)
    if (s >= HW + 2) {
      const post = (Math.floor(a) % 5) === 0;
      for (let y = gy + 4; y < gy + 10; y++) if (post || y === gy + 6 || y === gy + 9) k.set(x, y, z, post ? M.METAL_DARK : M.CABLE);
    }
  }
  // muro de dentro: baixo, separa o apron da grama (com passagem para os boxes)
  k.newGrp();
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z);
    if (s > -HW - 7 || s <= -HW - 9) continue;
    if (z < 100 && x >= 120 && x <= 136) continue;            // entrada dos boxes
    if (z > 130 && x >= 120 && x <= 136) continue;            // saída para o pátio
    const gy = H[I(x, z)] + 1;
    k.set(x, gy, z, M.CONCRETE); k.set(x, gy + 1, z, (Math.floor(trackParam(x, z) / 3) & 1) ? M.CAR_RED : M.WHITE);
  }

  // ---------- arquibancada enorme na reta de baixo ----------
  const seatC = [M.CAR_BLUE, M.CAR_RED, M.CAR_YELLOW, M.CAR_MINT, M.WHITE];
  const z0 = TRACK.CZ + TRACK.B + HW + 5;
  for (let x = 40; x <= 216; x++) {
    k.newGrp();
    for (let row = 0; row < 14; row++) {
      const z = z0 + row * 2;
      if (z + 1 >= SZ - 1) break;
      const base = H[I(x, z)], top = base + 1 + row;
      for (let y = base + 1; y <= top; y++) { k.set(x, y, z, M.CONCRETE); k.set(x, y, z + 1, M.CONCRETE); }
      if (x % 3 !== 0) k.set(x, top + 1, z, seatC[(Math.floor(x / 18) + row) % seatC.length]);
    }
  }
  // torre de controle na ponta da arquibancada
  k.newGrp();
  for (let y = GY + 1; y < GY + 24; y++) for (let x = 218; x <= 226; x++) for (let z = z0; z <= z0 + 8; z++) {
    const edge = x === 218 || x === 226 || z === z0 || z === z0 + 8;
    if (!edge) continue;
    k.set(x, y, z, y > GY + 17 && y < GY + 22 ? M.GLASS_DARK : y === GY + 23 ? M.CAR_RED : M.CONCRETE_DARK);
  }

  // ---------- boxes: garagens abertas viradas para a pista ----------
  for (let b = 0; b < 8; b++) {
    k.newGrp();
    const x0 = 88 + b * 10, gy = GY + 1;
    for (let y = gy; y < gy + 7; y++) for (let z = 64; z <= 80; z++) k.set(x0, y, z, z === 80 ? M.CAR_RED : M.CONCRETE_DARK);
    for (let x = x0; x <= x0 + 10; x++) for (let z = 63; z <= 80; z++) k.set(x, gy + 7, z, z === 63 ? M.CAR_RED : M.METAL_DARK);
    for (let x = x0; x <= x0 + 10; x++) for (let y = gy; y < gy + 7; y++) k.set(x, y, 63, M.CONCRETE_DARK);
  }

  // ---------- muro de batida (pátio) ----------
  k.newGrp();
  for (let z = 128; z <= 152; z++) for (let x = 196; x <= 198; x++) for (let y = 1; y <= 6; y++) k.set(x, H[I(x, z)] + y, z, y === 6 ? M.CAR_YELLOW : M.BRICK);

  // ---------- postes (fora do muro) ----------
  for (let a = 0; a < 14; a++) {
    const p = trackPoint(a / 14 * LAP + 20, HW + 6);
    const x = Math.round(p[0]), z = Math.round(p[1]);
    if (x < 2 || z < 2 || x > SX - 3 || z > SZ - 3) continue;
    if (z > z0 - 2 && x > 36 && x < 230) continue;
    k.lampPost(x, z, 16);
  }
  // postes no meio
  for (const [x, z] of [[90, 96], [168, 96], [90, 160], [168, 160]]) k.lampPost(x, z, 12);
  // árvores nos cantos de fora
  for (let i = 0; i < 80; i++) {
    const x = (R() * SX) | 0, z = (R() * SZ) | 0;
    if (trackS(x, z) < HW + 8 || (z > z0 - 4 && x > 36 && x < 230)) continue;
    if (k.get(x, H[I(x, z)] + 1, z)) continue;
    R() < 0.5 ? k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.7 + R() * 0.3) : k.pine(x, z, 0.7 + R() * 0.4);
  }
  // árvores do meio (longe do pátio)
  for (let i = 0; i < 14; i++) {
    const x = 60 + ((R() * 136) | 0), z = 88 + ((R() * 64) | 0);
    if (trackS(x, z) > -HW - 14 || yard(x, z) || (x > 186 && x < 204 && z > 124 && z < 156)) continue;
    k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.6 + R() * 0.3);
  }

  // ---------- carros ----------
  const vehicles: VehSpawn[] = [];
  const box: VKind[] = ['sedan', 'hatch', 'suv', 'pickup', 'taxi', 'police', 'van', 'cab'];
  const paints = [0xc2272d, 0x1f5fbf, 0xf2f2f2, 0x16181c, 0xe0b020, 0x2f8f4f, 0x8a8f98, 0xe2672a];
  box.forEach((kind, i) => vehicles.push({ kind, x: 93 + i * 10, z: 72, y: GY + 1, yaw: -Math.PI / 2, paint: kind === 'taxi' || kind === 'police' || kind === 'cab' ? undefined : paints[i] }));
  // fila de carros velhos perto do muro de batida
  for (let i = 0; i < 4; i++) vehicles.push({ kind: (['sedan', 'hatch', 'suv', 'van'] as VKind[])[i], x: 184, z: 130 + i * 6, y: H[I(184, 130 + i * 6)] + 1, yaw: 0, paint: paints[(i * 3 + 1) % paints.length] });
  vehicles.push({ kind: 'bus', x: 150, z: 160, y: H[I(150, 160)] + 1, yaw: 0 });
  if (!race) {
    // dois na pista, parados na largada
    const p = trackPoint(START_S - 14, -5), q = trackPoint(START_S - 26, 5);
    vehicles.push({ kind: 'sedan', x: Math.round(p[0]), z: Math.round(p[1]), y: GY + 1, yaw: 0, paint: 0xe2672a });
    vehicles.push({ kind: 'hatch', x: Math.round(q[0]), z: Math.round(q[1]), y: GY + 1, yaw: 0, paint: 0x1f5fbf });
  }
  // chão liso para as rodas: o relevo em degraus de 1 m vira rampa contínua (borrão largo, separável)
  const gh = new Int16Array(SX * SZ), gf = new Float32Array(SX * SZ), tmp = new Float32Array(SX * SZ);
  for (let i = 0; i < SX * SZ; i++) { gh[i] = H[i] + 1; gf[i] = H[i] + 1; }
  const RB = 4;
  for (let pass = 0; pass < 2; pass++) {
    for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
      let a = 0, n = 0;
      for (let d = -RB; d <= RB; d++) { const xx = x + d; if (xx < 0 || xx >= SX) continue; a += gf[xx + SX * z]; n++; }
      tmp[x + SX * z] = a / n;
    }
    for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
      let a = 0, n = 0;
      for (let d = -RB; d <= RB; d++) { const zz = z + d; if (zz < 0 || zz >= SZ) continue; a += tmp[x + SX * zz]; n++; }
      gf[x + SX * z] = a / n;
    }
  }
  // fora do asfalto e nas rampas do pátio vale o chão de verdade (borda de rampa tem que ser borda)
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const s = trackS(x, z);
    if (s < -HW - 7 || s > HW + 1) gf[x + SX * z] = gh[x + SX * z];
  }
  const st = trackPoint(START_S - 30, 0);
  return k.result([st[0], GY + 9, st[1] - 4], { center: [128, GY + 4, 128], vehicles, ground: { h: gh, f: gf } });
}
