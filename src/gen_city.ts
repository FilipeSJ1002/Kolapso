// Cidade grande: avenidas em grade, arranha-céus de vidro, aço e pedra, prédios de tijolo, praça com chafariz,
// canteiro de obras com guindaste e o metrô passando por baixo (aparece no corte do diorama).
// Cada prédio de vários andares ganha um grupo só dele e vai para o vigia da cidade: quando os apoios
// de um andar cedem, a parte de cima desaba andar por andar (ou tomba, se só um lado cedeu).
import { SX, SY, SZ } from './config';
import { M } from './materials';
import { noise2, noise3 } from './noise';
import { GRP_SHIFT, type World } from './world';
import type { GenResult } from './gen';
import { Kit } from './genkit';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';
import { Builder, G_BUILD0, type Face, type CityBuilding } from './citykit';
export { G_BUILD0, G_BUILD1, type CityBuilding, type CityInfo } from './citykit';

export const CITY = {
  GY: 14,                    // topo do asfalto (a calçada e os quarteirões ficam 1 acima)
  RC: [8, 88, 168, 248],     // eixos das ruas, iguais em x e em z
  ASPH: 10,                  // meia largura do asfalto
  WALK: 15,                  // meia largura até o fim da calçada
  BX: [24, 104, 184],        // começo de cada quarteirão (49 de lado)
  BW: 49,
};

export function generateCity(w: World, seed = 7): GenResult {
  const k = new Kit(w, seed);
  k.grpLimit = G_BUILD0 - 1;
  const R = k.R, H = k.H;
  const { GY, RC, ASPH, WALK, BX } = CITY;
  const I = (x: number, y: number, z: number) => x + SX * z + SX * SZ * y;
  const pick = <T>(a: T[]) => a[(R() * a.length) | 0];

  // distância até o eixo de rua mais perto (vale para x e para z: o mapa é quadrado)
  const AD = new Int16Array(SX), OD = new Int16Array(SX);
  for (let v = 0; v < SX; v++) {
    let b = 999, o = 0;
    for (const c of RC) { const d = Math.abs(v - c); if (d < b) { b = d; o = v - c; } }
    AD[v] = b; OD[v] = o;
  }
  const isAsph = (x: number, z: number) => x >= 0 && z >= 0 && x < SX && z < SZ && (AD[x] <= ASPH || AD[z] <= ASPH);

  // ---------- chão ----------
  const roadM = (x: number, z: number) => {
    const ax = AD[x], az = AD[z], ox = OD[x], oz = OD[z];
    const hz = az <= ASPH, vx = ax <= ASPH;
    if (hz && vx) return M.ASPHALT;
    // tampas de bueiro aqui e ali
    if ((x & 15) === 3 && (z & 15) === 3 && k.hash(x >> 4, z >> 4, 9) < 0.3) return M.METAL_DARK;
    if (hz) {
      if (ax <= WALK) return ax >= 12 && ax <= 14 && az <= ASPH - 1 && (oz & 1) === 0 ? M.ROAD_WHITE : M.ASPHALT; // zebra
      if (oz === 0) return M.ROADLINE;
      if (ax === WALK + 1 && ((oz > 0 && ox < 0) || (oz < 0 && ox > 0))) return M.ROAD_WHITE; // retenção
      if (Math.abs(oz) === 5 && x % 6 < 3) return M.ROAD_WHITE;
      return M.ASPHALT;
    }
    if (az <= WALK) return az >= 12 && az <= 14 && ax <= ASPH - 1 && (ox & 1) === 0 ? M.ROAD_WHITE : M.ASPHALT;
    if (ox === 0) return M.ROADLINE;
    if (az === WALK + 1 && ((ox < 0 && oz < 0) || (ox > 0 && oz > 0))) return M.ROAD_WHITE;
    if (Math.abs(ox) === 5 && z % 6 < 3) return M.ROAD_WHITE;
    return M.ASPHALT;
  };
  const walkM = (x: number, z: number) => {
    if (isAsph(x + 1, z) || isAsph(x - 1, z) || isAsph(x, z + 1) || isAsph(x, z - 1)) return M.CURB;
    return x % 4 === 0 || z % 4 === 0 ? M.SIDEWALK : M.PAVE;
  };
  const layer = (x: number, y: number, z: number) => {
    const yw = y + (noise2(x * 0.045, z * 0.045, 5) - 0.5) * 3.2 + (noise2(x * 0.13, z * 0.13, 6) - 0.5);
    if (y <= 2) return M.BEDROCK;
    if (yw < 5.5) return noise3(x * 0.1, y * 0.1, z * 0.1, 21) > 0.72 ? M.STRATA_PINK : M.DEEPSTONE;
    if (yw < 8.4) return M.STONE;
    if (yw < 9.6) return M.STRATA_CREAM;
    if (yw < 11.4) return M.CLAY;
    return M.DIRT;
  };
  k.grp = 0;
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const corr = AD[x] <= WALK || AD[z] <= WALK, asph = AD[x] <= ASPH || AD[z] <= ASPH;
    H[x + SX * z] = asph ? GY : GY + 1;
    for (let y = 0; y < GY - 1; y++) k.set(x, y, z, layer(x, y, z));
    k.set(x, GY - 1, z, corr ? M.STONE : M.DIRT);
    if (asph) k.set(x, GY, z, roadM(x, z));
    else if (corr) { k.set(x, GY, z, M.STONE); k.set(x, GY + 1, z, walkM(x, z)); }
    else { k.set(x, GY, z, M.DIRT); k.set(x, GY + 1, z, M.PAVE); }
  }

  // ---------- metrô: túnel sob a avenida z = 88, de ponta a ponta (aparece no corte) ----------
  const TZ = RC[1];
  for (let x = 0; x < SX; x++) for (let dz = -7; dz <= 7; dz++) for (let y = 4; y <= 11; y++) {
    const wall = Math.abs(dz) === 7 || y === 4 || y === 11;
    k.set(x, y, TZ + dz, wall ? M.CONCRETE : 0);
  }
  for (const tz of [TZ - 3, TZ + 3]) for (let x = 0; x < SX; x++) {
    if (x % 2 === 0) for (let dz = -2; dz <= 2; dz++) k.set(x, 5, tz + dz, M.WOOD_DARK);
    k.set(x, 6, tz - 2, M.RAIL); k.set(x, 6, tz + 2, M.RAIL);
  }
  for (let x = 6; x < SX; x += 12) { k.set(x, 9, TZ - 6, M.LAMP); k.set(x, 9, TZ + 6, M.LAMP); }
  const train = (x0: number, tz: number, cars: number) => {
    k.newGrp();
    const L = 22;
    for (let c = 0; c < cars; c++) {
      const cx0 = x0 + c * (L + 1);
      for (let l = 0; l < L; l++) for (let dz = -2; dz <= 2; dz++) for (let y = 7; y <= 10; y++) {
        const side = Math.abs(dz) === 2, end = l === 0 || l === L - 1;
        let m = 0;
        if (y === 7) m = side && (l < 4 || l > L - 5) ? M.METAL_DARK : M.METAL;
        else if (y === 8) m = side || end ? M.CAR_RED : 0;
        else if (y === 9) m = side ? (l % 4 === 0 ? M.METAL : M.GLASS) : end ? (Math.abs(dz) <= 1 ? M.GLASS : M.METAL) : 0;
        else m = M.METAL;
        if (m) k.set(cx0 + l, y, tz + dz, m);
      }
      if (c < cars - 1) k.set(cx0 + L, 8, tz, M.METAL_DARK);
    }
    k.set(x0, 8, tz - 1, M.LAMP); k.set(x0, 8, tz + 1, M.LAMP);
  };
  train(3, TZ - 3, 2);

  // ---------- prédios ----------
  const B0 = new Builder(k, GY);
  const building = B0.building.bind(B0);

  // ---------- fachadas ----------
  const uOf = (x: number, z: number, nx: number) => (nx !== 0 ? z : x);
  const glassFace = (glass: number, frame: number, band: number, step = 3): Face => (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return frame;
    if (rel === 0) return band;
    const u = uOf(x, z, nx);
    if (s === 0) return rel === 5 ? band : u % 5 === 0 ? frame : glass;
    return u % step === 0 ? frame : glass;
  };
  const decoFace: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.LIMESTONE;
    const u = uOf(x, z, nx);
    if (s === 0) return rel === 5 ? M.BRONZE : u % 4 === 0 ? M.LIMESTONE : M.GLASS_DARK;
    if (rel === 0) return u % 3 === 0 ? M.LIMESTONE : M.BRONZE;
    return u % 3 === 0 ? M.LIMESTONE : M.GLASS_DARK;
  };
  const frameFace: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.CONCRETE;
    if (rel === 0) return M.CONCRETE;
    const u = ((uOf(x, z, nx) % 6) + 6) % 6;
    if (u <= 1) return M.CONCRETE;
    return s === 0 ? M.GLASS : M.GLASS_DARK;
  };
  const roundFace = (cx: number, cz: number): Face => (x, _y, z, rel, _nx, _nz, s) => {
    if (rel === 0) return s === 0 ? M.METAL : M.PAINT_W;
    const t = ((Math.atan2(z - cz, x - cx) + Math.PI) / (Math.PI * 2)) * 28;
    const mull = t - Math.floor(t) < 0.3;
    if (s === 0) return rel === 5 ? M.PAINT_W : mull ? M.METAL : M.GLASS;
    return mull ? M.METAL : M.GLASS_TEAL;
  };
  const brickFace = (wall: number, trim: number): Face => (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return trim;
    if (rel === 0) return trim;
    const u = ((uOf(x, z, nx) % 4) + 4) % 4;
    if (s === 0) return rel === 5 ? trim : rel <= 4 && u !== 0 ? M.GLASS : wall;
    return (u === 1 || u === 2) && (rel === 1 || rel === 2) ? M.GLASS : wall;
  };
  const officeFace: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.PAINT_W;
    const u = uOf(x, z, nx);
    if (s === 0) return rel === 0 || rel === 5 ? M.PAINT_W : u % 6 === 0 ? M.METAL : M.GLASS;
    if (rel === 0 || rel === 3) return M.PAINT_W;
    return u % 5 === 0 ? M.METAL : M.GLASS;
  };
  const hotelFace: Face = (x, _y, z, rel, nx, nz, s) => {
    if (nx !== 0 && nz !== 0) return M.MORTAR;
    if (rel === 0) return M.MORTAR;
    const u = ((uOf(x, z, nx) % 3) + 3) % 3;
    if (s === 0) return rel === 5 ? M.MORTAR : rel <= 4 && u !== 0 ? M.GLASS : M.MORTAR;
    return u === 1 && (rel === 1 || rel === 2) ? M.GLASS : M.PLASTER_PEACH;
  };
  const skelFace = (x0: number): Face => (x, _y, z, rel, nx, nz) => {
    if (rel === 0) return M.CONCRETE;
    if (nx !== 0 && nz !== 0) return M.CONCRETE;
    return ((uOf(x, z, nx) - x0) % 6 + 6) % 6 === 0 ? M.CONCRETE : -1;
  };

  // ---------- peças de telhado ----------
  const antenna = (x: number, z: number, y0: number, hgt: number) => {
    for (let y = y0; y < y0 + hgt && y < SY - 1; y++) k.set(x, y, z, M.METAL);
    k.set(x, Math.min(SY - 1, y0 + hgt), z, M.LAMP_RED);
  };
  const acUnit = (x: number, z: number, y: number) => {
    k.box(x, y, z, x + 2, y + 1, z + 1, M.METAL);
    k.set(x + 1, y + 2, z, M.METAL_DARK); k.set(x + 1, y + 2, z + 1, M.METAL_DARK);
  };
  const waterTank = (x: number, z: number, y: number) => {
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(x + dx, y, z + dz, x + dx, y + 1, z + dz, M.METAL_DARK);
    for (let yy = y + 2; yy <= y + 6; yy++) for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      if (Math.hypot(dx, dz) > 2.4) continue;
      k.set(x + dx, yy, z + dz, yy === y + 6 ? M.WOOD_DARK : M.PLANK);
    }
    k.set(x, y + 7, z, M.WOOD_DARK);
  };

  // ======================= quarteirões =======================
  const B = (bx: number, bz: number) => ({ x0: BX[bx], z0: BX[bz], x1: BX[bx] + 48, z1: BX[bz] + 48 });

  // ---- (0,0) Torre Azul: vidro espelhado, heliponto e antena ----
  {
    const b = B(0, 0);
    const o = { x0: b.x0 + 11, z0: b.z0 + 11, x1: b.x0 + 36, z1: b.z0 + 36 };
    const rec = building({ name: 'Torre Azul', ...o, floors: 25, face: glassFace(M.GLASS_SKY, M.METAL, M.METAL_DARK), lit: 0.45, doors: 'se', dust: [0.66, 0.65, 0.63] });
    const top = rec.ys[25];
    k.grp = rec.g;
    const hx = (o.x0 + o.x1) >> 1, hz = (o.z0 + o.z1) >> 1;
    for (let dz = -8; dz <= 8; dz++) for (let dx = -8; dx <= 8; dx++) {
      const d = Math.hypot(dx, dz);
      const hLetter = (Math.abs(dx) === 3 && Math.abs(dz) <= 4) || (dz === 0 && Math.abs(dx) <= 3);
      if ((d > 6.5 && d < 7.6) || hLetter) k.set(hx + dx, top, hz + dz, M.PAINT_W);
    }
    for (const [dx, dz] of [[-9, -9], [9, -9], [-9, 9], [9, 9]]) k.set(hx + dx, top + 1, hz + dz, M.LAMP_RED);
    antenna(o.x1 - 2, o.z0 + 2, top + 2, 7);
    k.grp = 0;
  }

  // ---- (2,0) Edifício Aurora: art déco em pedra clara, com recuos e agulha ----
  {
    const b = B(2, 0);
    const x0 = b.x0 + 10, z0 = b.z0 + 10, x1 = b.x0 + 37, z1 = b.z0 + 37;
    const rec = building({
      name: 'Edifício Aurora', x0, z0, x1, z1, floors: 23, face: decoFace, roofM: M.CONCRETE_DARK, parapet: M.LIMESTONE,
      inside: (x, z, s) => { const sh = s >= 19 ? 7 : s >= 13 ? 3 : 0; return x >= x0 + sh && x <= x1 - sh && z >= z0 + sh && z <= z1 - sh; },
      lit: 0.5, doors: 'sw', dust: [0.8, 0.74, 0.62],
    });
    const top = rec.ys[23];
    k.grp = rec.g;
    // coroa escalonada e agulha
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (let lv = 0; lv < 3; lv++) {
      const hw = 6 - lv * 2;
      for (let y = top + 1 + lv * 3; y <= top + 3 + lv * 3; y++) for (let dz = -hw; dz <= hw; dz++) for (let dx = -hw; dx <= hw; dx++) {
        const edge = Math.abs(dx) === hw || Math.abs(dz) === hw;
        if (!edge && y < top + 3 + lv * 3) continue;
        const fin = edge && (dx + dz) % 2 === 0;
        k.set(Math.round(cx + dx - 0.5), y, Math.round(cz + dz - 0.5), fin ? M.BRONZE : M.LIMESTONE);
      }
    }
    const sx = Math.round(cx - 0.5), sz = Math.round(cz - 0.5);
    for (let y = top + 10; y < SY - 1; y++) {
      const r = y < top + 13 ? 1 : 0;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) k.set(sx + dx, y, sz + dz, M.METAL);
    }
    k.set(sx, SY - 1, sz, M.LAMP_RED);
    k.grp = 0;
  }

  // ---- (2,1) Torre Redonda: cilindro de vidro verde ----
  {
    const b = B(2, 1);
    const cx = b.x0 + 24, cz = b.z0 + 24;
    const rec = building({
      name: 'Torre Redonda', x0: cx - 14, z0: cz - 14, x1: cx + 14, z1: cz + 14, floors: 21,
      inside: (x, z) => Math.hypot(x - cx, z - cz) <= 13.6, face: roundFace(cx, cz), parapet: M.METAL,
      lit: 0.4, doors: 'wn', dust: [0.66, 0.68, 0.66],
    });
    const top = rec.ys[21];
    k.grp = rec.g;
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > 5.2 && d < 6.4) k.box(cx + dx, top + 1, cz + dz, cx + dx, top + 3, cz + dz, M.METAL);
    }
    antenna(cx, cz, top + 1, 9);
    k.grp = 0;
  }

  // ---- (2,2) Torre de Concreto: estrutura aparente e vidro fumê ----
  {
    const b = B(2, 2);
    const o = { x0: b.x0 + 12, z0: b.z0 + 12, x1: b.x0 + 35, z1: b.z0 + 35 };
    const rec = building({ name: 'Torre de Concreto', ...o, floors: 19, face: frameFace, lit: 0.35, doors: 'nw', dust: [0.6, 0.6, 0.6] });
    const top = rec.ys[19];
    k.grp = rec.g;
    acUnit(o.x0 + 3, o.z0 + 3, top + 1); acUnit(o.x0 + 3, o.z0 + 7, top + 1); acUnit(o.x0 + 8, o.z0 + 3, top + 1);
    waterTank(o.x1 - 5, o.z1 - 5, top + 1);
    k.grp = 0;
  }

  // ---- (1,0) Hotel com letreiro de neon + lojinhas ----
  {
    const b = B(1, 0);
    const o = { x0: b.x0 + 4, z0: b.z0 + 14, x1: b.x0 + 23, z1: b.z0 + 44 };
    const rec = building({ name: 'Hotel', ...o, floors: 12, face: hotelFace, parapet: M.MORTAR, lit: 0.55, doors: 's', dust: [0.78, 0.66, 0.58], colStep: 5, coreR: 2 });
    const top = rec.ys[12];
    k.grp = rec.g;
    const FONT: Record<string, string[]> = {
      H: ['101', '101', '111', '101', '101'], O: ['111', '101', '101', '101', '111'], T: ['111', '010', '010', '010', '010'],
      E: ['111', '100', '110', '100', '111'], L: ['100', '100', '100', '100', '111'],
    };
    const word = 'HOTEL', sx = o.x0 + 1, sz = o.z1 - 1;
    for (let i = 0; i < word.length * 4 - 1; i++) k.set(sx + i, top + 2, sz, M.METAL_DARK);
    for (let i = 0; i < word.length * 4 - 1; i += 3) k.set(sx + i, top + 1, sz, M.METAL_DARK);
    [...word].forEach((ch, li) => {
      FONT[ch].forEach((row, r) => [...row].forEach((c, cI) => { if (c === '1') k.set(sx + li * 4 + cI, top + 7 - r, sz, M.NEON_PINK); }));
    });
    waterTank(o.x0 + 6, o.z0 + 6, top + 1);
    k.grp = 0;
  }

  /** Lojinha de 2 andares com toldo para a calçada (lado `side`). */
  const shop = (x0: number, z0: number, x1: number, z1: number, wall: number, awning: number, side: 'n' | 's' | 'w' | 'e') => {
    k.newGrp();
    const y0 = GY + 1, y1 = GY + 6, y2 = GY + 10;
    for (let y = y0; y <= y2 + 1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || z === z0 || z === z1;
      if (y === y0 || y === y1 || y === y2) { k.set(x, y, z, edge ? M.MORTAR : M.CONCRETE); continue; }
      if (y === y2 + 1) { if (edge) k.set(x, y, z, M.MORTAR); continue; }
      if (!edge) continue;
      const front = (side === 'n' && z === z0) || (side === 's' && z === z1) || (side === 'w' && x === x0) || (side === 'e' && x === x1);
      const onX = z === z0 || z === z1;  // parede que corre ao longo de x
      const u = onX ? x - x0 : z - z0, len = onX ? x1 - x0 : z1 - z0;
      let m = wall;
      if (front && y < y1) m = u === 0 || u === len ? wall : Math.abs(u - (len >> 1)) <= 1 && y <= y0 + 3 ? 0 : M.GLASS;
      else if (u > 0 && u < len && u % 3 === 1 && y >= y1 + 2 && y <= y1 + 3) m = M.GLASS;
      k.set(x, y, z, m);
    }
    // toldo listrado inclinado
    for (let d = 1; d <= 3; d++) {
      const y = y1 - Math.ceil(d / 2);
      const n = side === 'n' || side === 's' ? x1 - x0 : z1 - z0;
      for (let u = 1; u < n; u++) {
        const m = u % 2 ? awning : M.PAINT_W;
        if (side === 'n') k.set(x0 + u, y, z0 - d, m);
        else if (side === 's') k.set(x0 + u, y, z1 + d, m);
        else if (side === 'w') k.set(x0 - d, y, z0 + u, m);
        else k.set(x1 + d, y, z0 + u, m);
      }
    }
    k.grp = 0;
  };
  {
    const b = B(1, 0);
    shop(b.x0 + 30, b.z0 + 2, b.x0 + 46, b.z0 + 14, M.PLASTER_YELLOW, M.AWNING_R, 'e');
    shop(b.x0 + 30, b.z0 + 17, b.x0 + 46, b.z0 + 29, M.PLASTER_BLUE, M.AWNING_G, 'e');
    shop(b.x0 + 30, b.z0 + 32, b.x0 + 46, b.z0 + 46, M.BRICK, M.AWNING_B, 'e');
  }

  // ---- (0,2) Prédios de apartamentos: tijolo e reboco verde, com sacadas ----
  {
    const b = B(0, 2);
    const a = building({ name: 'Edifício Tijolo', x0: b.x0 + 4, z0: b.z0 + 4, x1: b.x0 + 23, z1: b.z0 + 27, floors: 9, face: brickFace(M.BRICK, M.CONCRETE), parapet: M.CONCRETE, lit: 0.5, doors: 'e', dust: [0.74, 0.56, 0.46], colStep: 5, coreR: 2 });
    const c = building({ name: 'Edifício Hortelã', x0: b.x0 + 28, z0: b.z0 + 8, x1: b.x0 + 45, z1: b.z0 + 43, floors: 7, face: brickFace(M.PLASTER_MINT, M.PAINT_W), parapet: M.PAINT_W, lit: 0.5, doors: 'w', dust: [0.78, 0.8, 0.76], colStep: 5, coreR: 2 });
    // sacadas (andares alternados, nas faces norte e sul do primeiro; leste do segundo)
    const balcony = (rec: typeof a, faces: string) => {
      k.grp = rec.g;
      const o = rec.o;
      for (let s = 1; s < o.floors; s += 1) {
        if (s % 2 === 0) continue;
        const y = rec.ys[s];
        for (const f of faces) {
          const n = f === 'n' || f === 's' ? o.x1 - o.x0 : o.z1 - o.z0;
          for (let u = 2; u <= n - 2; u++) {
            if ((u % 8) > 4) continue;
            const rail = (u % 8) === 0 || (u % 8) === 4;
            const put = (d: number, yy: number, m: number) => {
              if (f === 'n') k.set(o.x0 + u, yy, o.z0 - d, m); else if (f === 's') k.set(o.x0 + u, yy, o.z1 + d, m);
              else if (f === 'w') k.set(o.x0 - d, yy, o.z0 + u, m); else k.set(o.x1 + d, yy, o.z0 + u, m);
            };
            put(1, y, M.CONCRETE);
            put(1, y + 1, M.METAL_DARK);
            if (rail) put(1, y + 2, M.METAL_DARK);
          }
        }
      }
      k.grp = 0;
    };
    balcony(a, 'ns');
    balcony(c, 'e');
    k.grp = a.g; waterTank(a.o.x0 + 6, a.o.z0 + 6, a.ys[9] + 1); acUnit(a.o.x1 - 6, a.o.z1 - 5, a.ys[9] + 1); k.grp = 0;
    k.grp = c.g; acUnit(c.o.x0 + 4, c.o.z0 + 5, c.ys[7] + 1); acUnit(c.o.x0 + 4, c.o.z1 - 8, c.ys[7] + 1); k.grp = 0;
  }

  // ---- (1,2) Prédio de escritórios (faixas brancas) + estacionamento ----
  {
    const b = B(1, 2);
    const of = building({ name: 'Escritórios', x0: b.x0 + 5, z0: b.z0 + 4, x1: b.x0 + 40, z1: b.z0 + 25, floors: 10, face: officeFace, parapet: M.PAINT_W, lit: 0.4, doors: 'n', dust: [0.8, 0.8, 0.78] });
    k.grp = of.g;
    for (let i = 0; i < 4; i++) acUnit(of.o.x0 + 4 + i * 7, of.o.z0 + 8, of.ys[10] + 1);
    k.grp = 0;
    // estacionamento: vagas pintadas
    for (let z = b.z0 + 30; z <= b.z0 + 46; z++) for (let x = b.x0 + 2; x <= b.x0 + 46; x++) {
      const lane = z >= b.z0 + 36 && z <= b.z0 + 40;
      k.set(x, GY + 1, z, !lane && (x - b.x0) % 6 === 2 ? M.ROAD_WHITE : M.ASPHALT);
    }
  }

  // ---- (0,1) Canteiro de obras: esqueleto de concreto, andaime, guindaste ----
  {
    const b = B(0, 1);
    const o = { x0: b.x0 + 10, z0: b.z0 + 6, x1: b.x0 + 33, z1: b.z0 + 29 };
    const sk = building({ name: 'Obra', ...o, floors: 12, face: skelFace(o.x0), lit: 0, dust: [0.66, 0.65, 0.62] });
    // metade leste ainda não subiu: tira tudo acima do 9º andar desse lado e deixa ferros para cima
    const mx = (o.x0 + o.x1) >> 1;
    for (let y = sk.ys[9] + 1; y < SY; y++) for (let z = o.z0; z <= o.z1; z++) for (let x = mx; x <= o.x1; x++) {
      const i = I(x, y, z);
      if ((w.flags[i] >> GRP_SHIFT) === sk.g) { w.mat[i] = 0; w.flags[i] = 0; }
    }
    k.grp = sk.g;
    for (let z = o.z0; z <= o.z1; z += 6) for (let x = mx + ((o.x0 - mx) % 6 + 6) % 6; x <= o.x1; x += 6) {
      for (let y = sk.ys[9] + 1; y <= sk.ys[9] + 2; y++) k.set(x, y, z, M.METAL_DARK);
    }
    // fôrmas de madeira na borda da última laje
    for (let x = o.x0; x < mx; x++) { k.set(x, sk.ys[12] + 1, o.z0, M.PLANK); k.set(x, sk.ys[12] + 1, o.z1, M.PLANK); }
    k.grp = 0;
    // andaime na face sul (grupo próprio, de pé no chão)
    k.newGrp();
    for (let x = o.x0; x <= mx; x++) for (let y = GY + 2; y <= sk.ys[11]; y++) {
      const pole = (x - o.x0) % 4 === 0;
      if (pole) { k.set(x, y, o.z1 + 1, M.METAL); k.set(x, y, o.z1 + 3, M.METAL); }
      if ((y - GY - 1) % 4 === 0) { k.set(x, y, o.z1 + 2, M.PLANK); if (pole) k.set(x, y, o.z1 + 1, M.METAL); }
      if (pole && (y - GY) % 8 === 0) k.set(x, y, o.z1 + 2, M.METAL);
    }
    k.grp = 0;
    // tapume em volta do canteiro, com portão na rua de cima
    k.newGrp();
    for (let x = b.x0 + 1; x <= b.x0 + 47; x++) for (const z of [b.z0 + 1, b.z0 + 47]) {
      if (z === b.z0 + 1 && x > b.x0 + 18 && x < b.x0 + 28) continue;
      for (let y = GY + 2; y <= GY + 4; y++) k.set(x, y, z, x % 4 === 0 ? M.METAL_DARK : M.PLANK);
    }
    for (let z = b.z0 + 1; z <= b.z0 + 47; z++) for (const x of [b.x0 + 1, b.x0 + 47]) for (let y = GY + 2; y <= GY + 4; y++) k.set(x, y, z, z % 4 === 0 ? M.METAL_DARK : M.PLANK);
    k.grp = 0;
    // montes de areia e brita, pilhas de tijolo e de tábua, contêiner-escritório
    const pile = (cx: number, cz: number, r: number, m: number) => {
      k.grp = 0;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const hgt = Math.floor((r - Math.hypot(dx, dz)) * 0.7);
        for (let y = GY + 2; y < GY + 2 + hgt; y++) k.set(cx + dx, y, cz + dz, m);
      }
    };
    pile(b.x0 + 41, b.z0 + 8, 5, M.SAND);
    pile(b.x0 + 41, b.z0 + 20, 4, M.GRAVEL);
    k.newGrp(); k.box(b.x0 + 4, GY + 2, b.z0 + 36, b.x0 + 7, GY + 4, b.z0 + 38, M.BRICK); k.box(b.x0 + 4, GY + 2, b.z0 + 40, b.x0 + 7, GY + 3, b.z0 + 42, M.BRICK);
    k.newGrp(); for (let y = GY + 2; y <= GY + 4; y++) k.box(b.x0 + 10, y, b.z0 + 38, b.x0 + 19, y, b.z0 + 40, y % 2 ? M.PLANK : M.WOOD_DARK);
    k.newGrp();
    k.box(b.x0 + 24, GY + 2, b.z0 + 37, b.x0 + 36, GY + 5, b.z0 + 42, M.BOX_BLUE);
    k.box(b.x0 + 26, GY + 3, b.z0 + 37, b.x0 + 27, GY + 4, b.z0 + 37, M.GLASS);
    k.box(b.x0 + 32, GY + 2, b.z0 + 37, b.x0 + 33, GY + 4, b.z0 + 37, M.WOOD_DARK);
    k.box(b.x0 + 24, GY + 6, b.z0 + 37, b.x0 + 36, GY + 9, b.z0 + 42, M.BOX_ORANGE);
    k.box(b.x0 + 28, GY + 7, b.z0 + 37, b.x0 + 30, GY + 8, b.z0 + 37, M.GLASS);
    k.grp = 0;

    // guindaste de torre
    crane(b.x0 + 40, b.z0 + 32, 112, -1, 46, 15, sk.ys[12] + 8);
  }

  /** Guindaste: mastro treliçado 4x4, lança para o lado `dir` (em x), contralança com contrapeso, gancho com carga. */
  function crane(mx: number, mz: number, top: number, dir: number, jib: number, cj: number, hookY: number) {
    k.newGrp();
    k.box(mx - 1, GY + 2, mz - 1, mx + 4, GY + 2, mz + 4, M.CONCRETE);
    for (let y = GY + 3; y <= top; y++) {
      for (const [dx, dz] of [[0, 0], [3, 0], [0, 3], [3, 3]]) k.set(mx + dx, y, mz + dz, M.CRANE);
      const t = (y - GY - 3) % 4;
      k.set(mx + t, y, mz, M.CRANE); k.set(mx + 3 - t, y, mz + 3, M.CRANE);
      k.set(mx, y, mz + t, M.CRANE); k.set(mx + 3, y, mz + 3 - t, M.CRANE);
    }
    // giro e cabine
    k.box(mx - 1, top + 1, mz - 1, mx + 4, top + 2, mz + 4, M.METAL_DARK);
    const cabX = dir > 0 ? mx + 4 : mx - 2;
    k.box(cabX, top + 1, mz + 4, cabX + 1, top + 3, mz + 5, M.CRANE);
    k.set(cabX + (dir > 0 ? 1 : 0), top + 2, mz + 5, M.GLASS);
    // torre do topo
    for (let y = top + 3; y <= top + 9; y++) { k.set(mx + 1, y, mz + 1, M.CRANE); k.set(mx + 2, y, mz + 2, M.CRANE); }
    // lança (triângulo: dois banzos embaixo, um em cima) e contralança
    const jy = top + 3;
    const arm = (len: number, d: number, x0: number) => {
      for (let a = 0; a <= len; a++) {
        const x = x0 + d * a;
        k.set(x, jy, mz, M.CRANE); k.set(x, jy, mz + 3, M.CRANE);
        k.set(x, jy + 2, mz + 1, M.CRANE); k.set(x, jy + 2, mz + 2, M.CRANE);
        if (a % 3 === 0) { k.set(x, jy + 1, mz, M.CRANE); k.set(x, jy + 1, mz + 3, M.CRANE); k.set(x, jy, mz + 1, M.CRANE); k.set(x, jy, mz + 2, M.CRANE); }
        else if (a % 3 === 1) { k.set(x, jy + 1, mz + 1, M.CRANE); k.set(x, jy + 1, mz + 2, M.CRANE); }
      }
    };
    const jx0 = dir > 0 ? mx + 4 : mx - 1;
    arm(jib, dir, jx0);
    const cx0 = dir > 0 ? mx - 1 : mx + 4;
    arm(cj, -dir, cx0);
    // contrapesos
    for (let a = cj - 5; a <= cj - 1; a++) k.box(cx0 - dir * a, jy - 4, mz, cx0 - dir * a, jy - 1, mz + 3, M.CONCRETE_DARK);
    // tirantes até a ponta da lança e da contralança
    const tie = (len: number, d: number, x0: number) => {
      for (let a = 0; a <= len; a++) {
        const y = Math.round(top + 9 - (6 * a) / len);
        k.set(x0 + d * a, y, mz + 1, M.METAL_DARK);
      }
    };
    tie(jib, dir, mx + 1);
    tie(cj, -dir, mx + 2);
    // carrinho, cabo e gancho com um feixe de vigas
    const tx = jx0 + dir * Math.round(jib * 0.62);
    k.box(tx - 1, jy - 1, mz + 1, tx + 1, jy - 1, mz + 2, M.METAL_DARK);
    for (let y = hookY + 3; y < jy - 1; y++) k.set(tx, y, mz + 1, M.METAL_DARK);
    k.box(tx - 1, hookY + 2, mz, tx + 1, hookY + 2, mz + 2, M.CRANE);
    k.box(tx - 5, hookY, mz, tx + 5, hookY + 1, mz + 2, M.RUST);
    k.grp = 0;
  }

  // ---- (1,1) Praça central: gramados, caminhos, chafariz, árvores ----
  {
    const b = B(1, 1);
    const cx = b.x0 + 24, cz = b.z0 + 24;
    for (let z = b.z0; z <= b.z1; z++) for (let x = b.x0; x <= b.x1; x++) {
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      const path = Math.abs(dx) <= 2 || Math.abs(dz) <= 2 || Math.abs(Math.abs(dx) - Math.abs(dz)) <= 1.5 || (d >= 13 && d <= 17) ||
        x <= b.x0 + 2 || x >= b.x1 - 2 || z <= b.z0 + 2 || z >= b.z1 - 2;
      k.grp = 0;
      if (path) k.set(x, GY + 1, z, (x + z) % 5 === 0 ? M.SIDEWALK : M.COBBLE);
      else { k.set(x, GY + 1, z, noise2(x * 0.15, z * 0.15, 3) > 0.55 ? M.GRASS2 : M.GRASS); k.set(x, GY, z, M.TOPSOIL); }
      // canteiros de flores em volta do chafariz
      if (!path && d > 17 && d < 20 && k.hash(x, z, 4) < 0.5) {
        k.looseGrp(); k.set(x, GY + 2, z, [M.FLOWER_R, M.FLOWER_Y, M.FLOWER_W, M.FLOWER_B][(k.hash(x >> 2, z >> 2, 5) * 4) | 0]); k.grp = 0;
      }
    }
    // chafariz
    k.grp = 0;
    for (let dz = -11; dz <= 11; dz++) for (let dx = -11; dx <= 11; dx++) {
      const d = Math.hypot(dx, dz), x = cx + dx, z = cz + dz;
      if (d > 11) continue;
      if (d > 9.6) { k.set(x, GY + 2, z, M.STONEBRICK); k.set(x, GY + 3, z, d > 10.4 ? M.STONEBRICK : M.LIMESTONE); continue; }
      k.set(x, GY + 1, z, M.CONCRETE_DARK);
      if (d <= 1.5) { for (let y = GY + 2; y <= GY + 6; y++) k.set(x, y, z, M.STONEBRICK); continue; }
      k.water(x, GY + 2, z);
    }
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > 3.3) continue;
      k.set(cx + dx, GY + 7, cz + dz, M.STONEBRICK);
      if (d > 2.2) k.set(cx + dx, GY + 8, cz + dz, M.STONEBRICK);
      else k.water(cx + dx, GY + 8, cz + dz);
    }
    k.newGrp();
    k.box(cx, GY + 8, cz, cx, GY + 11, cz, M.BRONZE); k.set(cx, GY + 12, cz, M.BRONZE);
    k.set(cx - 1, GY + 10, cz, M.BRONZE); k.set(cx + 1, GY + 10, cz, M.BRONZE);
    k.grp = 0;
    // árvores nos gramados
    for (const [dx, dz] of [[-12, -21], [12, -21], [-12, 21], [12, 21], [-21, -12], [21, -12], [-21, 12], [21, 12]]) {
      k.oak(cx + dx, cz + dz, M.LEAF_A, R() < 0.5 ? M.LEAF_B : M.LEAF_AUTUMN, 0.62);
    }
    for (const [dx, dz] of [[-19, -10], [19, 10]]) k.birch(cx + dx, cz + dz, 0.7);
    // bancos em volta do anel
    const bench = (x: number, z: number, alongX: boolean, back: number) => {
      k.newGrp();
      for (let a = -1; a <= 1; a++) {
        const px = alongX ? x + a : x, pz = alongX ? z : z + a;
        k.set(px, GY + 2, pz, a === 0 ? M.PLANK : M.METAL_DARK);
        k.set(px, GY + 3, pz, M.PLANK);
        k.set(alongX ? px : px + back, GY + 4, alongX ? pz + back : pz, M.PLANK);
        if (a !== 0) k.set(alongX ? px : px + back, GY + 3, alongX ? pz + back : pz, M.METAL_DARK);
      }
      k.grp = 0;
    };
    bench(cx + 4, cz - 21, false, 1); bench(cx - 4, cz + 21, false, -1); bench(cx - 21, cz + 4, true, 1); bench(cx + 21, cz - 4, true, -1);
    // postes clássicos no anel (são os que ganham luz de verdade à noite)
    for (const [dx, dz] of [[-11, -11], [11, -11], [-11, 11], [11, 11], [0, -22], [0, 22]]) {
      const x = cx + dx, z = cz + dz;
      k.newGrp();
      for (let y = GY + 2; y < GY + 10; y++) k.set(x, y, z, M.METAL_DARK);
      k.box(x - 1, GY + 10, z - 1, x + 1, GY + 11, z + 1, M.LAMP);
      k.box(x - 1, GY + 12, z - 1, x + 1, GY + 12, z + 1, M.METAL_DARK);
      k.lamps.push([x + .5, GY + 10.5, z + .5]);
    }
    // banca de jornal
    k.newGrp();
    const kx = b.x0 + 12, kz = b.z0 + 4;
    k.box(kx, GY + 2, kz, kx + 4, GY + 5, kz + 3, M.CAR_DARK);
    k.box(kx + 1, GY + 3, kz + 3, kx + 3, GY + 4, kz + 3, M.GLASS);
    k.box(kx - 1, GY + 6, kz - 1, kx + 5, GY + 6, kz + 5, M.AWNING_G);
    k.grp = 0;
    k.critters.push(
      { sp: 3, n: 2, box: [cx - 7, cz - 7, cx + 7, cz + 7], homeR: 8, water: true, scale: 0.5 },
      { sp: 2, n: 3, box: [b.x0 + 4, b.z0 + 4, b.x1 - 4, b.z1 - 4], homeR: 16, scale: 0.5 },
    );
  }

  // ---- praças em volta das torres (piso, árvores em vasos, escultura) ----
  const planterTree = (x: number, z: number, s = 0.5) => {
    k.grp = 0;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const edge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
      k.set(x + dx, GY + 2, z + dz, edge ? M.CONCRETE : M.TOPSOIL);
    }
    H[x + SX * z] = GY + 2;
    k.oak(x, z, M.LEAF_A, M.LEAF_B, s);
  };
  {
    const b = B(0, 0);
    for (const [x, z] of [[b.x0 + 4, b.z0 + 4], [b.x0 + 44, b.z0 + 4], [b.x0 + 4, b.z0 + 44], [b.x0 + 44, b.z0 + 44]]) planterTree(x, z, 0.48);
    // escultura vermelha (argolas)
    k.newGrp();
    const sx = b.x0 + 24, sz = b.z0 + 4;
    for (let a = 0; a < 40; a++) {
      const t = (a / 40) * Math.PI * 2;
      k.set(sx + Math.round(Math.cos(t) * 3), GY + 6 + Math.round(Math.sin(t) * 3.5), sz, M.CAR_RED);
    }
    k.box(sx - 1, GY + 2, sz - 1, sx + 1, GY + 2, sz + 1, M.STONEBRICK);
    k.set(sx, GY + 3, sz, M.CAR_RED);
    k.grp = 0;
  }
  {
    const b = B(2, 0);
    for (const [x, z] of [[b.x0 + 4, b.z0 + 4], [b.x0 + 4, b.z0 + 44], [b.x0 + 44, b.z0 + 44]]) planterTree(x, z, 0.48);
  }
  {
    const b = B(2, 1);
    for (const [x, z] of [[b.x0 + 4, b.z0 + 4], [b.x0 + 44, b.z0 + 4], [b.x0 + 4, b.z0 + 44], [b.x0 + 44, b.z0 + 44]]) planterTree(x, z, 0.5);
  }
  {
    const b = B(2, 2);
    for (const [x, z] of [[b.x0 + 4, b.z0 + 44], [b.x0 + 44, b.z0 + 4], [b.x0 + 44, b.z0 + 44]]) planterTree(x, z, 0.5);
  }

  // ======================= rua: postes, árvores, semáforos, carros =======================
  const streetLight = (x: number, z: number, ax: number, az: number) => {
    k.newGrp();
    const gy = GY + 2, hgt = 11;
    for (let y = gy; y < gy + hgt; y++) k.set(x, y, z, M.METAL_DARK);
    for (let a = 1; a <= 4; a++) k.set(x + ax * a, gy + hgt - 1, z + az * a, M.METAL_DARK);
    k.set(x + ax * 3, gy + hgt - 2, z + az * 3, M.LAMP);
    k.set(x + ax * 4, gy + hgt - 2, z + az * 4, M.LAMP);
    k.lamps.push([x + ax * 3.5 + .5, gy + hgt - 2.5, z + az * 3.5 + .5]);
    k.grp = 0;
  };
  const trafficLight = (x: number, z: number, sx: number, sz: number, greenX: boolean) => {
    k.newGrp();
    const gy = GY + 2;
    for (let y = gy; y < gy + 9; y++) k.set(x, y, z, M.METAL_DARK);
    // cabeça virada para a rua em x (lado sx) e outra para a rua em z (lado sz)
    const head = (hx: number, hz: number, green: boolean) => {
      k.set(hx, gy + 8, hz, green ? M.METAL_DARK : M.LAMP_RED);
      k.set(hx, gy + 7, hz, M.METAL_DARK);
      k.set(hx, gy + 6, hz, green ? M.LAMP_GREEN : M.METAL_DARK);
      k.set(hx, gy + 9, hz, M.METAL_DARK);
    };
    head(x - sx, z, !greenX);
    head(x, z - sz, greenX);
    k.grp = 0;
  };
  // carros de voxel fino (desenhados à parte; no mundo só deixam o fantasma de colisão)
  const vehicles: VehSpawn[] = [];
  /** cores de carro de verdade: muito branco, prata, preto e cinza; de vez em quando uma cor */
  const PAINTS = [0xf2f2ef, 0xe9eae6, 0xb9bec4, 0xa3a9b0, 0x2a2c30, 0x16171a, 0x5b6068, 0x3b4048, 0x1f2f52, 0x7a1d1d, 0xa82a22, 0x2f4a3a, 0xc8b89a, 0x31507e, 0x6d1f2e];
  const KINDS: VKind[] = ['sedan', 'sedan', 'sedan', 'hatch', 'hatch', 'suv', 'suv', 'van', 'pickup'];
  /** Carro parado: (x0,z0) canto de menor x/z da vaga de 9x4; fwd = sentido para onde aponta. */
  const car = (x0: number, z0: number, alongX: boolean, fwd: number, taxi = false) => {
    const kind: VKind = taxi ? 'taxi' : R() < 0.04 ? 'police' : pick(KINDS);
    const cx = alongX ? x0 + 4.5 : x0 + 2, cz = alongX ? z0 + 2 : z0 + 4.5;
    const yaw = alongX ? (fwd > 0 ? 0 : Math.PI) : (fwd > 0 ? -Math.PI / 2 : Math.PI / 2);
    const paint = pick(PAINTS);
    vehicles.push({ kind, x: cx + (R() - .5) * 0.3, z: cz + (R() - .5) * 0.3, y: GY + 1, yaw: yaw + (R() - .5) * 0.06, paint: kind === 'taxi' || kind === 'police' ? undefined : paint });
  };
  const bus = (x0: number, z0: number, fwd: number) => {
    vehicles.push({ kind: 'bus', x: x0 + 11, z: z0 + 2.5, y: GY + 1, yaw: fwd > 0 ? 0 : Math.PI });
  };

  // postes e árvores ao longo das calçadas
  for (const c of RC) for (const sg of [-1, 1]) {
    const o = c + sg * 13;
    if (o < 1 || o > SX - 2) continue;
    for (let a = 4; a < SX - 4; a++) {
      if (AD[a] <= WALK + 3) continue;
      if (a % 24 === 12) { streetLight(a, o, 0, -sg); streetLight(o, a, -sg, 0); }
      else if (a % 24 === 0) {
        // horizontal (calçada em z = o) e vertical (calçada em x = o)
        if (k.get(a, GY + 2, o) === 0) { H[a + SX * o] = GY + 1; k.oak(a, o, M.LEAF_A, M.LEAF_B, 0.4); }
        if (k.get(o, GY + 2, a) === 0) { H[o + SX * a] = GY + 1; k.oak(o, a, M.LEAF_B, M.LEAF_A, 0.4); }
      }
    }
  }
  // semáforos nas esquinas
  for (const cx of RC) for (const cz of RC) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = cx + sx * 12, z = cz + sz * 12;
    if (x < 1 || z < 1 || x > SX - 2 || z > SZ - 2) continue;
    trafficLight(x, z, sx, sz, ((cx + cz) / 80 + (sx > 0 ? 1 : 0)) % 2 === 0);
  }
  // ponto de ônibus (lado da praça) e o ônibus parado
  {
    const z0 = RC[1] + 11 + 1;
    k.newGrp();
    for (let x = 123; x <= 129; x++) { k.set(x, GY + 6, z0, M.GLASS); k.set(x, GY + 6, z0 + 1, M.GLASS); k.set(x, GY + 6, z0 + 2, M.GLASS); }
    for (const x of [123, 129]) for (let y = GY + 2; y <= GY + 5; y++) k.set(x, y, z0 + 2, M.METAL_DARK);
    for (let x = 124; x <= 128; x++) { k.set(x, GY + 3, z0 + 2, M.METAL); k.set(x, GY + 5, z0 + 2, M.GLASS); }
    k.box(124, GY + 3, z0 + 1, 128, GY + 3, z0 + 1, M.PLANK);
    k.grp = 0;
    bus(110, RC[1] + 6, 1);
  }
  // carros estacionados nas faixas de fora (sem tapar o ônibus)
  // mão direita: na rua em z = c quem vai para +x fica do lado +z; na rua em x = c quem vai para +z fica do lado -x
  const okLane = (l: number) => l >= 0 && l + 3 < SX;
  for (const c of RC) for (const sg of [-1, 1]) {
    const hl = sg > 0 ? c + 6 : c - 9, vl = sg > 0 ? c - 9 : c + 6;  // faixas de 4: c+6..c+9 ou c-9..c-6
    for (let a = 2; a < SX - 11; a += 12) {
      if (AD[a] <= WALK + 2 || AD[a + 9] <= WALK + 2) continue;
      if (okLane(hl) && R() < 0.34 && !(c === RC[1] && sg > 0 && a > 98 && a < 136)) {
        car(a, hl, true, sg, R() < 0.15);
      }
      if (okLane(vl) && R() < 0.22) {
        car(vl, a, false, sg, R() < 0.15);
      }
    }
  }

  // ---------- registro dos prédios para o vigia ----------
  const buildings: CityBuilding[] = B0.finish(w);

  // as luzes de verdade (poucas) vão para os postes mais perto do centro
  k.lamps.sort((a, b) => Math.hypot(a[0] - 128, a[2] - 128) - Math.hypot(b[0] - 128, b[2] - 128));
  k.grp = 0;
  return k.result([128, 92, 300], { center: [128, 52, 128], city: { buildings }, vehicles });
}
