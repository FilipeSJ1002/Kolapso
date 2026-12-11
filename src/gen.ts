import { SX, SY, SZ, DY, DZ } from './config';
import { M } from './materials';
import { fbm2, noise2, noise3, rng } from './noise';
import { GRP_SHIFT, type World } from './world';
import { WATER_SPREAD } from './water';

// Gera a ilha-diorama: terreno em camadas, vila, árvores, farol e brinquedos.
export interface GenResult {
  /** chão liso para as rodas (pista): altura do topo original por coluna e a versão suavizada */
  ground?: { h: Int16Array; f: Float32Array };
  /** pista de corrida (linha do meio, piso liso, voltas) */
  circuit?: import('./circuit').Circuit;
  lamps: [number, number, number][]; spawn: [number, number, number];
  /** Pontos para conquistas: topo do castelo, topo de cada dominó e a caixa da estufa. */
  marks: { castle: number; dominoes: number[]; glass: [number, number, number, number, number, number] };
  /** Fogueiras permanentes (barris, carros queimando): só visual + luz. */
  fires?: [number, number, number][];
  /** Nascimentos do modo combate (time A, time B, todos contra todos). */
  spawns?: { a: [number, number, number][]; b: [number, number, number][]; ffa: [number, number, number][] };
  /** Onde nascem os bichinhos (mapas novos; a ilha usa os lugares de sempre). */
  critters?: CritterArea[];
  /** Ponte vermelha: cabos e torres que o vigia da ponte acompanha. */
  bridge?: import('./gen_bridge').BridgeInfo;
  /** Nível do mar aberto (ondas de verdade, água que não acaba); sem isso: lagos/poças. */
  sea?: number;
  /** Altura da ondulação no mar aberto (padrão 0.55; rio: bem menos). */
  swell?: number;
  /** Cor própria da água (sRGB hex), p. ex. rio barrento. */
  waterCol?: number;
  /** Rotas dos barcos (mapas de mar). */
  boats?: import('./boats').BoatRoute[];
  /** carros de voxel fino estacionados */
  vehicles?: import('./vehicles').VehSpawn[];
  /** Centro da órbita da câmera do menu e para onde ela desliza ao começar. */
  center?: [number, number, number];
  /** Cidade grande: prédios que o vigia da cidade acompanha (desabam andar por andar). */
  city?: import('./citykit').CityInfo;
  /** Faróis de navegação: centro da lanterna (dois fachos girando na neblina à noite). */
  beacons?: [number, number, number][];
}
/** sp: 0 galinha, 1 ovelha, 2 coelho, 3 pato (com patinhos). */
export interface CritterArea { sp: number; n: number; box: [number, number, number, number]; homeR: number; water?: boolean; tint?: number; scale?: number }

export function generate(w: World, seed = 7): GenResult {
  const R = rng(seed);
  const mat = w.mat;
  const H = new Int16Array(SX * SZ);
  const lamps: [number, number, number][] = [];
  const beacons: [number, number, number][] = [];
  const marks: GenResult['marks'] = { castle: -1, dominoes: [], glass: [0, 0, 0, 0, 0, 0] };

  // cada objeto (casa, árvore, carro...) ganha um grupo: objetos diferentes não se seguram entre si
  const flags = w.flags;
  let grp = 0, grpN = 0;
  const newGrp = () => { grp = (grpN++ % 62) + 1; };
  const set = (x: number, y: number, z: number, m: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    mat[i] = m;
    flags[i] = grp << GRP_SHIFT;
  };
  const water = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return;
    const i = x + DZ * z + DY * y;
    mat[i] = M.WATER; flags[i] = 0; w.tint[i] = WATER_SPREAD;
  };
  const get = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ ? 0 : mat[x + DZ * z + DY * y];
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: number | ((x: number, y: number, z: number) => number)) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++)
      set(x, y, z, typeof m === 'number' ? m : m(x, y, z));
  };
  const h = (x: number, z: number) => H[Math.max(0, Math.min(SX - 1, x)) + SX * Math.max(0, Math.min(SZ - 1, z))];
  // folhas e galhos não encostam no chão (senão a árvore cortada fica presa)
  const nearGround = (x: number, y: number, z: number) =>
    y <= Math.max(h(x, z), h(x + 1, z), h(x - 1, z), h(x, z + 1), h(x, z - 1)) + 2;

  // ---------- altura ----------
  const hash01 = (x: number, z: number) => { let q = Math.imul(x, 374761393) ^ Math.imul(z, 668265263); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
  const sstep = (a: number, b: number, t: number) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
  const HILL = { x: 200, z: 62, r: 62 };
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const so = seed === 7 ? 0 : (seed % 97) * 3.17;
    let y = 33 + (fbm2(x * 0.018 + so, z * 0.018 - so * 0.7, 4, 11) - 0.5) * 16;
    // praça plana no meio
    const dc = Math.hypot(x - 125, z - 152);
    y = y + (35 - y) * (1 - sstep(60, 100, dc));
    // colina com terraços
    const dh = Math.hypot((x - HILL.x) * 0.95, z - HILL.z);
    let hill = (1 - sstep(10, HILL.r, dh)) * 34;
    hill = Math.floor(hill / 5) * 5 + sstep(0, 1, (hill % 5) / 5) * 0.8;
    y += hill;
    // praia baixa a oeste
    const beach = 1 - sstep(18, 60, x + (noise2(z * 0.05, 3, 4) - .5) * 18);
    y -= beach * 9;
    H[x + SX * z] = Math.max(8, Math.round(y));
  }

  // ---------- lagoa perto da praia ----------
  const LAKE = { x: 31, z: 203, rx: 19, rz: 25 };
  const lakeMask = new Uint8Array(SX * SZ);
  const rim: number[] = [];
  for (let a = 0; a < 6.283; a += 0.05) {
    const x = Math.round(LAKE.x + Math.cos(a) * LAKE.rx * 1.1), z = Math.round(LAKE.z + Math.sin(a) * LAKE.rz * 1.1);
    rim.push(H[x + SX * z]);
  }
  rim.sort((a, b) => a - b);
  const lakeLevel = Math.max(20, rim[(rim.length * 0.3) | 0] - 1);
  for (let z = LAKE.z - LAKE.rz * 2; z <= LAKE.z + LAKE.rz * 2; z++) for (let x = Math.max(2, LAKE.x - LAKE.rx * 2); x <= LAKE.x + LAKE.rx * 2; x++) {
    if (z < 0 || z >= SZ || x >= SX) continue;
    const wob = (noise2(x * 0.08, z * 0.08, 61) - 0.5) * 0.35;
    const d = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) + wob;
    const k = x + SX * z;
    if (d < 1) {
      const bed = lakeLevel - Math.max(1, Math.round(8 * Math.pow(1 - d * d, 0.7)));
      H[k] = Math.min(H[k], bed);
      lakeMask[k] = 1;
    } else if (d < 1.9) {
      // margem em rampa suave até o terreno em volta
      const target = lakeLevel + 1 + Math.floor((d - 1) * 14);
      H[k] = Math.max(lakeLevel + 1, Math.min(H[k], target));
    }
  }

  // ---------- camadas ----------
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const top = H[x + SX * z];
    const warp = (noise2(x * 0.03, z * 0.03, 5) - 0.5) * 7 + (noise2(x * 0.11, z * 0.11, 6) - 0.5) * 2;
    const beachy = x + (noise2(z * 0.05, 3, 4) - .5) * 18 < 34;
    const meadow = fbm2(x * 0.04, z * 0.04, 3, 9);
    for (let y = 0; y <= top; y++) {
      const d = top - y;
      const yw = y + warp;
      let m: number;
      if (y <= 2) m = M.BEDROCK;
      else if (lakeMask[x + SX * z] && d < 3) m = d === 0 && hash01(x, z) < 0.18 ? M.STONE : M.CLAY;
      else if (beachy && d < 6) m = M.SAND;
      else if (d === 0) m = meadow > 0.52 ? M.GRASS2 : M.GRASS;
      else if (d < 3) m = M.TOPSOIL;
      else if (d < 7) m = M.DIRT;
      else if (yw > 31) m = M.CLAY;
      else if (yw > 27) m = M.STRATA_CREAM;
      else if (yw > 23) m = M.SAND;
      else if (yw > 19) m = M.STRATA_RUST;
      else if (yw > 15) m = M.STRATA_PINK;
      else if (yw > 12) m = M.GRAVEL;
      else if (yw > 6) m = M.STONE;
      else m = M.DEEPSTONE;
      // veios de pedra dentro da argila
      if (m === M.CLAY && noise3(x * 0.09, y * 0.09, z * 0.09, 21) > 0.72) m = M.STONE;
      set(x, y, z, m);
    }
  }
  // areia e cascalho subterrâneos ficam "presos" (só escorrem quando expostos), ótimo pra cavar.
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    if (!lakeMask[x + SX * z]) continue;
    for (let y = H[x + SX * z] + 1; y <= lakeLevel; y++) water(x, y, z);
  }

  // ---------- caminhos de pedra ----------
  const path = (ax: number, az: number, bx: number, bz: number, wdt: number) => {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const cx = ax + (bx - ax) * t + Math.sin(t * 6.2) * 3, cz = az + (bz - az) * t + Math.cos(t * 5.1) * 3;
      for (let dz = -wdt; dz <= wdt; dz++) for (let dx = -wdt; dx <= wdt; dx++) {
        if (dx * dx + dz * dz > wdt * wdt + 1) continue;
        const x = Math.round(cx + dx), z = Math.round(cz + dz);
        if (x < 0 || z < 0 || x >= SX || z >= SZ) continue;
        const y = h(x, z);
        const m = get(x, y, z);
        if (m === M.GRASS || m === M.GRASS2 || m === M.TOPSOIL) set(x, y, z, M.COBBLE);
      }
    }
  };

  // ---------- construtores ----------
  const flatten = (x0: number, z0: number, x1: number, z1: number, y: number) => {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const top = h(x, z);
      for (let yy = y + 1; yy <= top; yy++) set(x, yy, z, 0);
      for (let yy = top; yy <= y; yy++) set(x, yy, z, yy === y ? M.GRASS : M.DIRT);
      H[x + SX * z] = y;
    }
  };
  const brick = (x: number, y: number, z: number) => {
    const row = Math.floor(y / 3);
    if (y % 3 === 0) return M.MORTAR;
    return ((x + z + (row % 2) * 3) % 6 === 0) ? M.MORTAR : M.BRICK;
  };

  function house(x0: number, z0: number, w: number, d: number, wall: number, roofA: number, roofB: number, alongX: boolean, opts: { brickBase?: boolean; chimney?: boolean; door?: string } = {}) {
    newGrp();
    let gy = 0;
    for (let z = z0; z < z0 + d; z++) for (let x = x0; x < x0 + w; x++) gy += h(x, z);
    gy = Math.round(gy / (w * d));
    flatten(x0 - 3, z0 - 3, x0 + w + 2, z0 + d + 2, gy);
    const x1 = x0 + w - 1, z1 = z0 + d - 1;
    const base = gy + 1;
    const WH = 22;
    // fundação
    box(x0, gy - 3, z0, x1, gy, z1, M.STONEBRICK);
    // piso
    box(x0 + 1, base, z0 + 1, x1 - 1, base, z1 - 1, M.PLANK);
    // paredes (2 de espessura)
    for (let y = base; y < base + WH; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edge = x <= x0 + 1 || x >= x1 - 1 || z <= z0 + 1 || z >= z1 - 1;
      if (!edge) continue;
      const corner = (x <= x0 + 2 || x >= x1 - 2) && (z <= z0 + 2 || z >= z1 - 2);
      let m = wall;
      if (opts.brickBase && y < base + 6) m = brick(x, y, z);
      if (corner) m = M.LOG;
      if (y === base + WH - 1 || y === base) m = M.WOOD_DARK;
      set(x, y, z, m);
    }
    // janelas
    const win = (cx: number, cz: number, ax: boolean) => {
      const wy0 = base + 8, wy1 = base + 15;
      for (let y = wy0 - 1; y <= wy1 + 1; y++) for (let k = -4; k <= 4; k++) {
        const x = ax ? cx + k : cx, z = ax ? cz : cz + k;
        const frame = y === wy0 - 1 || y === wy1 + 1 || Math.abs(k) === 4;
        if (ax) { set(x, y, cz, frame ? M.WHITE : 0); set(x, y, cz + (cz === z0 ? 1 : -1), frame ? M.WHITE : M.GLASS); }
        else { set(cx, y, z, frame ? M.WHITE : 0); set(cx + (cx === x0 ? 1 : -1), y, z, frame ? M.WHITE : M.GLASS); }
      }
      // floreira
      for (let k = -4; k <= 4; k++) {
        const x = ax ? cx + k : cx + (cx === x0 ? -1 : 1), z = ax ? cz + (cz === z0 ? -1 : 1) : cz + k;
        set(x, wy0 - 2, z, M.PLANK);
        if (R() < 0.7) set(x, wy0 - 1, z, [M.FLOWER_R, M.FLOWER_Y, M.FLOWER_W, M.FLOWER_B][(R() * 4) | 0]);
      }
    };
    for (let cx = x0 + 9; cx <= x1 - 9; cx += 13) { win(cx, z0, true); win(cx, z1, true); }
    for (let cz = z0 + 9; cz <= z1 - 9; cz += 13) { win(x0, cz, false); win(x1, cz, false); }
    // porta
    const door = opts.door ?? (alongX ? 'z1' : 'x1');
    const onX = door === 'x0' || door === 'x1';
    const wx = door === 'x0' ? x0 : x1, wz = door === 'z0' ? z0 : z1;
    const inward = door === 'x0' || door === 'z0' ? 1 : -1;
    const dc = onX ? (z0 + z1) >> 1 : (x0 + x1) >> 1;
    for (let y = base + 1; y <= base + 12; y++) for (let k = -3; k <= 3; k++) {
      const m = Math.abs(k) === 3 || y === base + 12 ? M.WHITE : M.WOOD_DARK;
      if (onX) { set(wx, y, dc + k, m); set(wx + inward, y, dc + k, 0); }
      else { set(dc + k, y, wz, m); set(dc + k, y, wz + inward, 0); }
    }
    if (onX) set(wx - inward, base + 6, dc + 2, M.METAL); else set(dc + 2, base + 6, wz - inward, M.METAL);
    // degrau
    for (let k = -3; k <= 3; k++) { if (onX) set(wx - inward, base, dc + k, M.STONEBRICK); else set(dc + k, base, wz - inward, M.STONEBRICK); }
    const doorOut: [number, number] = onX ? [wx - inward * 5, dc] : [dc, wz - inward * 5];
    // laje do teto + lâmpada
    const ty = base + WH;
    box(x0, ty, z0, x1, ty, z1, M.PLANK);
    box(((x0 + x1) >> 1) - 1, ty - 2, ((z0 + z1) >> 1) - 1, ((x0 + x1) >> 1) + 1, ty - 1, ((z0 + z1) >> 1) + 1, M.LAMP);
    // telhado de duas águas
    const span = alongX ? d : w;
    const half = Math.ceil(span / 2) + 3;
    for (let k = 0; k <= half; k++) {
      const y = ty + 1 + k;
      for (let t = -1; t <= 0; t++) {
        const a0 = (alongX ? z0 : x0) - 3 + k, a1 = (alongX ? z1 : x1) + 3 - k;
        if (a0 > a1) continue;
        for (const a of a1 - a0 <= 1 ? [a0, a1] : [a0, a1, a0 + 1, a1 - 1]) {
          for (let l = (alongX ? x0 : z0) - 3; l <= (alongX ? x1 : z1) + 3; l++) {
            const m = (Math.floor(k / 2) % 2 === 0) ? roofA : roofB;
            if (alongX) set(l, y + t, a, m); else set(a, y + t, l, m);
          }
        }
        // empena
        if (t === 0) for (let a = a0 + 2; a <= a1 - 2; a++) {
          if (alongX) { set(x0, y, a, wall); set(x1, y, a, wall); set(x0 + 1, y, a, wall); set(x1 - 1, y, a, wall); }
          else { set(a, y, z0, wall); set(a, y, z1, wall); set(a, y, z0 + 1, wall); set(a, y, z1 - 1, wall); }
        }
      }
    }
    // janelinha redonda na empena
    const gy2 = ty + 6;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      if (a * a + b * b > 5) continue;
      if (alongX) { set(x0, gy2 + b, ((z0 + z1) >> 1) + a, a * a + b * b > 2 ? M.WHITE : M.GLASS); }
      else { set(((x0 + x1) >> 1) + a, gy2 + b, z0, a * a + b * b > 2 ? M.WHITE : M.GLASS); }
    }
    if (opts.chimney) {
      const cx = alongX ? x0 + 7 : x1 - 9, cz = alongX ? z0 + 6 : z0 + 7;
      for (let y = ty - 2; y < ty + half + 6; y++) for (let z = cz; z < cz + 4; z++) for (let x = cx; x < cx + 4; x++) set(x, y, z, brick(x, y, z));
    }
    return { gy, base, doorOut };
  }

  function oak(x: number, z: number, leafA: number, leafB: number, scale = 1, fruit = 0) {
    newGrp();
    const gy = h(x, z) + 1;
    const th = Math.round((14 + R() * 6) * scale);
    for (let y = gy; y < gy + th; y++) {
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) set(x + dx, y, z + dz, M.LOG);
      if (y < gy + 3) for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (y < gy + 2 - (Math.abs(dx) + Math.abs(dz) > 2 ? 1 : 0)) set(x + dx, y, z + dz, M.LOG);
    }
    const blobs: number[][] = [[x, gy + th + 2, z, 8.5 * scale]];
    for (let b = 0; b < 3; b++) {
      const a = R() * 6.28, dist = (5 + R() * 4) * scale;
      const bx = x + Math.cos(a) * dist, bz = z + Math.sin(a) * dist, by = gy + th - 2 + R() * 5;
      blobs.push([bx, by, bz, (5.5 + R() * 2.5) * scale]);
      // galho
      const n = Math.ceil(dist);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const px = Math.round(x + (bx - x) * t), py = Math.round(gy + th - 4 + (by - gy - th + 4) * t), pz = Math.round(z + (bz - z) * t);
        if (!nearGround(px, py, pz)) set(px, py, pz, M.LOG);
      }
    }
    for (const [bx, by, bz, r] of blobs) {
      for (let y = Math.floor(by - r); y <= by + r; y++) for (let zz = Math.floor(bz - r); zz <= bz + r; zz++) for (let xx = Math.floor(bx - r); xx <= bx + r; xx++) {
        const dd = Math.hypot((xx - bx), (y - by) * 1.25, (zz - bz)) / r;
        const nn = noise3(xx * 0.3, y * 0.3, zz * 0.3, 33) * 0.45;
        if (dd + nn > 1.05 || nearGround(xx, y, zz)) continue;
        if (get(xx, y, zz) && get(xx, y, zz) !== leafA && get(xx, y, zz) !== leafB) continue;
        let m = noise3(xx * 0.15, y * 0.15, zz * 0.15, 44) > 0.5 ? leafA : leafB;
        if (fruit && dd > 0.75 && R() < 0.045) m = fruit;
        set(xx, y, zz, m);
      }
    }
  }

  function pine(x: number, z: number, scale = 1) {
    newGrp();
    const gy = h(x, z) + 1;
    const th = Math.round((30 + R() * 10) * scale);
    for (let y = gy; y < gy + th; y++) box(x, y, z, x + 1, y, z + 1, M.LOG);
    let r = 9 * scale;
    for (let y = gy + 7; y < gy + th + 4; y++) {
      const tier = (y - gy - 7) % 7;
      const rr = r * (1 - tier / 9);
      for (let zz = Math.floor(z - rr); zz <= z + rr + 1; zz++) for (let xx = Math.floor(x - rr); xx <= x + rr + 1; xx++) {
        const dd = Math.hypot(xx - x - 0.5, zz - z - 0.5);
        if (dd > rr + (noise2(xx * 0.5, zz * 0.5 + y, 77) - 0.5) * 2) continue;
        if (get(xx, y, zz) === M.LOG || nearGround(xx, y, zz)) continue;
        set(xx, y, zz, M.LEAF_PINE);
      }
      if (tier === 6) r *= 0.8;
    }
  }

  function lampPost(x: number, z: number) {
    newGrp();
    const gy = h(x, z) + 1;
    for (let y = gy; y < gy + 16; y++) set(x, y, z, M.METAL_DARK);
    box(x - 1, gy, z - 1, x + 1, gy, z + 1, M.METAL_DARK);
    box(x - 1, gy + 16, z - 1, x + 1, gy + 18, z + 1, M.LAMP);
    box(x - 2, gy + 19, z - 2, x + 2, gy + 19, z + 2, M.METAL_DARK);
    lamps.push([x + .5, gy + 17.5, z + .5]);
  }

  // carros de voxel fino (desenhados à parte; no mundo só o fantasma de colisão)
  const vehicles: import('./vehicles').VehSpawn[] = [];
  function car(x0: number, z0: number, kind: import('./vehmodel').VKind, paint: number, alongX: boolean) {
    const L = 24, W = 12;
    vehicles.push({ kind, x: alongX ? x0 + L / 2 : x0 + W / 2, z: alongX ? z0 + W / 2 : z0 + L / 2, yaw: alongX ? 0 : -Math.PI / 2, paint });
  }

  function lighthouse(cx: number, cz: number) {
    newGrp();
    let gy = 999;
    for (let z = cz - 12; z <= cz + 12; z++) for (let x = cx - 12; x <= cx + 12; x++) gy = Math.min(gy, h(x, z));
    flatten(cx - 13, cz - 13, cx + 13, cz + 13, gy);
    const top = gy + 58;
    box(cx - 12, gy - 4, cz - 12, cx + 12, gy, cz + 12, (x, y, z) => Math.hypot(x - cx, z - cz) < 12.5 ? M.STONEBRICK : get(x, y, z));
    for (let y = gy + 1; y <= top; y++) {
      const r = 9.5 - (y - gy) * 0.045;
      const stripe = Math.floor((y - gy - 1) / 9) % 2 === 0 ? M.WHITE : M.ROOF_RED;
      for (let z = cz - 11; z <= cz + 11; z++) for (let x = cx - 11; x <= cx + 11; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d <= r && d > r - 2.2) set(x, y, z, stripe);
      }
    }
    // janelinhas
    for (const yy of [gy + 16, gy + 34]) for (let y = yy; y < yy + 5; y++) for (let k = -1; k <= 1; k++) { set(cx + k, y, cz + 9, M.GLASS); set(cx + k, y, cz + 8, 0); }
    // varanda
    for (let z = cz - 10; z <= cz + 10; z++) for (let x = cx - 10; x <= cx + 10; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d <= 10.5) set(x, top + 1, z, M.METAL_DARK);
      if (d <= 10.5 && d > 9.5) { set(x, top + 2, z, M.METAL); set(x, top + 4, z, M.METAL); if ((x + z) % 3 === 0) set(x, top + 3, z, M.METAL); }
    }
    // lanterna
    for (let y = top + 2; y <= top + 10; y++) for (let z = cz - 6; z <= cz + 6; z++) for (let x = cx - 6; x <= cx + 6; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d <= 5.5 && d > 4.5) set(x, y, z, (x === cx || z === cz) ? M.METAL_DARK : M.GLASS);
      if (d <= 2.2 && y >= top + 4 && y <= top + 8) set(x, y, z, M.LAMP);
    }
    // cúpula
    for (let y = 0; y <= 6; y++) for (let z = cz - 7; z <= cz + 7; z++) for (let x = cx - 7; x <= cx + 7; x++) {
      const d = Math.hypot(x - cx, (y) * 1.1, z - cz);
      if (d <= 6.8 && d > 5.2) set(x, top + 11 + y, z, M.ROOF_RED);
    }
    set(cx, top + 18, cz, M.METAL); set(cx, top + 19, cz, M.METAL);
    lamps.push([cx + .5, top + 6, cz + .5]);
    beacons.push([cx + .5, top + 6, cz + .5]);
  }

  function waterTower(cx: number, cz: number) {
    newGrp();
    const gy = h(cx, cz) + 1;
    const legH = 30;
    for (const [dx, dz] of [[-8, -8], [8, -8], [-8, 8], [8, 8]]) {
      for (let y = gy - 2; y < gy + legH; y++) box(cx + dx, y, cz + dz, cx + dx + 1, y, cz + dz + 1, M.METAL_DARK);
    }
    // travessas
    for (const yy of [gy + 10, gy + 20]) {
      for (let k = -8; k <= 9; k++) { set(cx + k, yy, cz - 8, M.METAL_DARK); set(cx + k, yy, cz + 9, M.METAL_DARK); set(cx - 8, yy, cz + k, M.METAL_DARK); set(cx + 9, yy, cz + k, M.METAL_DARK); }
    }
    const ty = gy + legH;
    box(cx - 10, ty, cz - 10, cx + 11, ty, cz + 11, M.PLANK);
    for (let y = ty + 1; y <= ty + 14; y++) for (let z = cz - 11; z <= cz + 12; z++) for (let x = cx - 11; x <= cx + 12; x++) {
      const d = Math.hypot(x - cx - .5, z - cz - .5);
      if (d <= 10 && d > 8.2) set(x, y, z, (y - ty) % 5 === 0 ? M.METAL : M.PLANK);
      else if (d <= 8.2 && y <= ty + 12) water(x, y, z);
    }
    for (let y = 0; y <= 8; y++) for (let z = cz - 12; z <= cz + 12; z++) for (let x = cx - 12; x <= cx + 12; x++) {
      const d = Math.hypot(x - cx - .5, z - cz - .5);
      if (d <= 11 - y * 1.3 && d > 9 - y * 1.3) set(x, ty + 15 + y, z, M.ROOF_TEAL);
    }
  }

  function toyTower(cx: number, cz: number) {
    newGrp();
    const gy = h(cx, cz) + 1;
    const toys = [M.TOY_A, M.TOY_B, M.TOY_C, M.TOY_D, M.TOY_E, M.TOY_F];
    let y = gy, k = 0;
    for (let level = 0; level < 9; level++) {
      const s = 9 - (level >> 1);
      const ox = Math.round((R() - .5) * 3), oz = Math.round((R() - .5) * 3);
      const hh = 5 + (R() * 3 | 0);
      const m = toys[k++ % toys.length];
      box(cx - s + ox, y, cz - s + oz, cx + s + ox, y + hh - 1, cz + s + oz, m);
      y += hh;
    }
  }

  function fence(ax: number, az: number, bx: number, bz: number) {
    newGrp();
    const n = Math.max(Math.abs(bx - ax), Math.abs(bz - az));
    for (let i = 0; i <= n; i++) {
      const x = Math.round(ax + (bx - ax) * i / n), z = Math.round(az + (bz - az) * i / n);
      const gy = h(x, z) + 1;
      if (i % 6 === 0) for (let y = 0; y < 7; y++) set(x, gy + y, z, M.PLANK);
      set(x, gy + 2, z, M.PLANK); set(x, gy + 5, z, M.PLANK);
    }
  }

  function crates(x0: number, z0: number) {
    newGrp();
    const gy = h(x0, z0) + 1;
    const one = (x: number, y: number, z: number) => box(x, y, z, x + 5, y + 5, z + 5, (xx, yy, zz) => {
      const e = (xx === x || xx === x + 5 ? 1 : 0) + (yy === y || yy === y + 5 ? 1 : 0) + (zz === z || zz === z + 5 ? 1 : 0);
      return e >= 2 ? M.WOOD_DARK : M.PLANK;
    });
    for (let a = 0; a < 3; a++) one(x0 + a * 6, gy, z0);
    for (let a = 0; a < 2; a++) one(x0 + 3 + a * 6, gy + 6, z0);
    one(x0 + 6, gy + 12, z0);
  }

  function hay(x: number, z: number) {
    newGrp();
    const gy = h(x, z) + 1;
    box(x, gy, z, x + 6, gy + 4, z + 4, M.HAY);
  }

  function pumpkin(x: number, z: number) {
    newGrp();
    const gy = h(x, z) + 1;
    for (let y = 0; y < 4; y++) for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++)
      if (dx * dx + dz * dz + (y - 1.5) * (y - 1.5) * 1.5 < 6.5) set(x + dx, gy + y, z + dz, M.PUMPKIN);
    set(x, gy + 4, z, M.LEAF_A);
  }

  function rock(x: number, z: number, r: number) {
    const gy = h(x, z);
    for (let y = -2; y <= r; y++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, y * 1.3, dz) + (noise3((x + dx) * 0.4, y * 0.4, (z + dz) * 0.4, 55) - .5) * 2.5;
      if (d < r) set(x + dx, gy + y, z + dz, noise3((x + dx) * .3, y * .3, (z + dz) * .3, 9) > 0.55 ? M.DEEPSTONE : M.STONE);
    }
  }

  function well(cx: number, cz: number) {
    newGrp();
    const gy = h(cx, cz) + 1;
    for (let y = gy; y < gy + 5; y++) for (let z = cz - 5; z <= cz + 5; z++) for (let x = cx - 5; x <= cx + 5; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d <= 5.2 && d > 3.6) set(x, y, z, M.STONEBRICK);
    }
    // poço de verdade: cano de pedra com água lá embaixo
    for (let y = gy - 12; y < gy; y++) for (let z = cz - 5; z <= cz + 5; z++) for (let x = cx - 5; x <= cx + 5; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d <= 5.2 && d > 3.6) set(x, y, z, M.STONEBRICK);
      else if (d <= 3.6) { if (y < gy - 3) water(x, y, z); else set(x, y, z, 0); }
    }
    for (const dx of [-4, 4]) for (let y = gy + 5; y < gy + 13; y++) set(cx + dx, y, cz, M.WOOD_DARK);
    for (let k = 0; k < 5; k++) for (let x = cx - 6; x <= cx + 6; x++) {
      set(x, gy + 13 + k, cz - 5 + k, M.ROOF_RED); set(x, gy + 13 + k, cz + 5 - k, M.ROOF_RED);
    }
  }

  /** Castelo de areia: só areia solta, desmorona inteirinho quando você encosta. */
  function sandCastle(cx: number, cz: number) {
    newGrp();
    let gy = 0, n = 0;
    for (let dz = -9; dz <= 9; dz += 3) for (let dx = -9; dx <= 9; dx += 3) { gy += h(cx + dx, cz + dz); n++; }
    gy = Math.round(gy / n);
    // chão alisado e um fosso com água em volta
    for (let dz = -16; dz <= 16; dz++) for (let dx = -16; dx <= 16; dx++) {
      const x = cx + dx, z = cz + dz;
      const d = Math.hypot(dx, dz);
      if (d > 15.6) continue;
      const top = h(x, z);
      for (let y = gy + 1; y <= top; y++) set(x, y, z, 0);
      for (let y = top + 1; y <= gy; y++) set(x, y, z, M.SAND);
      H[x + SX * z] = gy;
      if (d > 11.6 && d < 14.2) { set(x, gy, z, 0); set(x, gy - 1, z, 0); water(x, gy - 1, z); if (d > 12.1 && d < 13.7) water(x, gy, z); }
    }
    const S = M.SAND, b = gy + 1;
    // muralha com ameias e portão virado para a vila (+x)
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) < 5) continue;
      for (let y = 0; y < 6; y++) {
        if (dx >= 5 && Math.abs(dz) <= 1 && y < 4) continue; // portão
        set(cx + dx, b + y, cz + dz, S);
      }
      if (Math.max(Math.abs(dx), Math.abs(dz)) === 6 && (dx + dz) % 2 === 0) set(cx + dx, b + 6, cz + dz, S);
    }
    // torres nos cantos
    for (const [tx, tz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
      for (let y = 0; y < 12; y++) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const d = Math.hypot(dx, dz);
        if (d > 2.7) continue;
        if (y === 11 && (d < 1.7 || (dx + dz) % 2 !== 0)) continue;
        if (y === 10 && d < 1.7) continue;
        set(cx + tx + dx, b + y, cz + tz + dz, S);
      }
    }
    // torre do meio com telhado em cone e bandeirinha
    for (let y = 0; y < 18; y++) for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) {
      const r = y < 12 ? 3.4 : 3.6 - (y - 12) * 0.62;
      if (Math.hypot(dx, dz) > r) continue;
      if (y < 12 && Math.max(Math.abs(dx), Math.abs(dz)) > 3) continue;
      set(cx + dx, b + y, cz + dz, S);
    }
    marks.castle = cx + DZ * cz + DY * (b + 14);
    newGrp();
    for (let y = 18; y < 23; y++) set(cx, b + y, cz, M.PLANK);
    for (let y = 20; y < 23; y++) for (let k = 1; k <= 3; k++) set(cx, b + y, cz + k, M.TOY_A);
  }

  /** Estufa de vidro: armação branca, telhado de duas águas e canteiros dentro. */
  function greenhouse(x0: number, z0: number, W: number, D: number) {
    newGrp();
    const gGlass = grp;
    let gy = 0;
    for (let z = z0; z < z0 + D; z++) for (let x = x0; x < x0 + W; x++) gy += h(x, z);
    gy = Math.round(gy / (W * D));
    flatten(x0 - 2, z0 - 2, x0 + W + 1, z0 + D + 1, gy);
    const x1 = x0 + W - 1, z1 = z0 + D - 1, b = gy + 1, WH = 9;
    marks.glass = [x0, b, z0, x1, b + WH + Math.ceil((D - 1) / 2), z1];
    box(x0, gy, z0, x1, gy, z1, M.STONEBRICK);
    const midZ = (z0 + z1) / 2, half = (D - 1) / 2;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edgeX = x === x0 || x === x1, edgeZ = z === z0 || z === z1;
      if (!edgeX && !edgeZ) continue;
      for (let y = 0; y < WH; y++) {
        let m: number = M.GLASS;
        if (y < 2) m = M.STONEBRICK;
        else if ((edgeX && edgeZ) || (edgeZ && (x - x0) % 5 === 0) || (edgeX && (z - z0) % 5 === 0) || y === WH - 1 || y === 5) m = M.WHITE;
        // porta na frente (z1)
        if (z === z1 && Math.abs(x - (x0 + x1) / 2) <= 1.5 && y < 7 && !edgeX) m = y < 1 ? M.STONEBRICK : 0;
        if (m) set(x, b + y, z, m); else set(x, b + y, z, 0);
      }
      // empena de vidro nas pontas
    }
    // telhado de duas águas (inclinação 1:1)
    const rise = Math.ceil(half);
    for (let z = z0; z <= z1; z++) {
      const dzc = Math.abs(z - midZ);
      const yy = b + WH + Math.floor(half - dzc);
      for (let x = x0; x <= x1; x++) {
        const frame = (x - x0) % 5 === 0 || x === x1 || dzc < 0.6;
        set(x, yy, z, frame ? M.WHITE : M.GLASS);
        if (x === x0 || x === x1) for (let y = b + WH; y < yy; y++) set(x, y, z, (z - z0) % 5 === 0 ? M.WHITE : M.GLASS);
      }
    }
    void rise;
    // canteiros e plantinhas
    for (const bz of [z0 + 2, z1 - 3]) {
      newGrp();
      for (let x = x0 + 2; x <= x1 - 2; x++) for (let z = bz; z <= bz + 1; z++) {
        set(x, b, z, M.PLANK); set(x, b + 1, z, M.TOPSOIL);
      }
      grp = 63;
      for (let x = x0 + 3; x <= x1 - 3; x += 2) {
        const k = (x * 7 + bz) % 5;
        if (k === 0) { set(x, b + 2, bz, M.LEAF_A); set(x, b + 3, bz, M.LEAF_B); set(x, b + 3, bz + 1, M.APPLE); }
        else if (k === 1) set(x, b + 2, bz + 1, M.FLOWER_R);
        else if (k === 2) { set(x, b + 2, bz, M.LEAF_A); set(x, b + 2, bz + 1, M.FLOWER_Y); }
        else if (k === 3) set(x, b + 2, bz, M.FLOWER_B);
        else { set(x, b + 2, bz + 1, M.LEAF_B); set(x, b + 3, bz + 1, M.FLOWER_W); }
      }
    }
    // vasos pendurados no cume
    grp = gGlass;
    const ridge = b + WH + Math.floor(half), mz = Math.round(midZ);
    for (let x = x0 + 4; x <= x1 - 4; x += 6) {
      set(x, ridge - 1, mz, M.METAL_DARK); set(x, ridge - 2, mz, M.CLAY);
      set(x, ridge - 3, mz, M.LEAF_PINK); set(x + 1, ridge - 3, mz, M.LEAF_PINK); set(x, ridge - 3, mz + 1, M.LEAF_PINK);
    }
  }

  /** Fileira de dominós: derrube o primeiro e veja a fila toda ir. */
  function dominoes(x0: number, z: number, n: number, gap: number) {
    const toys = [M.TOY_A, M.TOY_F, M.TOY_C, M.TOY_D, M.TOY_B, M.TOY_E];
    for (let i = 0; i < n; i++) {
      newGrp();
      const x = x0 + i * gap;
      let gy = -1;
      for (let dz = -3; dz <= 3; dz++) for (let dx = 0; dx <= 1; dx++) gy = Math.max(gy, h(x + dx, z + dz));
      const m = toys[i % toys.length];
      marks.dominoes.push(x + DZ * z + DY * (gy + 12));
      for (let y = 1; y <= 13; y++) for (let dz = -3; dz <= 3; dz++) for (let dx = 0; dx <= 1; dx++) {
        const dot = (y === 4 || y === 10) && Math.abs(dz) === 1 ? M.WHITE : (y === 7 && dz === 0 ? M.WHITE : m);
        set(x + dx, gy + y, z + dz, dx === 1 ? m : dot);
      }
      // apoio no chão para não flutuar em desnível
      for (let dz = -3; dz <= 3; dz++) for (let dx = 0; dx <= 1; dx++) for (let y = h(x + dx, z + dz) + 1; y <= gy; y++) set(x + dx, y, z + dz, M.DIRT);
    }
  }

  // ---------- montagem da vila ----------
  lighthouse(HILL.x + 2, HILL.z - 4);
  const P: [number, number] = [122, 150];
  const houses: [number, number, number, number, number, number, number, boolean, string, boolean, boolean][] = [
    [62, 96, 46, 36, M.PLASTER_PEACH, M.ROOF_RED, M.ROOF_RED2, true, 'z1', false, true],
    [146, 94, 40, 34, M.PLASTER_MINT, M.ROOF_BLUE, M.ROOF_BLUE2, true, 'z1', true, false],
    [58, 168, 36, 44, M.PLASTER_YELLOW, M.ROOF_TEAL, M.ROOF_TEAL2, false, 'x1', false, true],
    [140, 176, 48, 34, M.PLASTER_LAV, M.ROOF_RED, M.ROOF_RED2, true, 'z0', true, true],
    [200, 134, 36, 40, M.PLASTER_W, M.ROOF_BLUE, M.ROOF_BLUE2, false, 'x0', true, false],
  ];
  const doors: [number, number][] = [];
  for (const [x, z, ww, dd, wall, ra, rb, ax, door, bb, ch] of houses)
    doors.push(house(x, z, ww, dd, wall, ra, rb, ax, { brickBase: bb, chimney: ch, door }).doorOut);

  // caminhos
  for (const d of doors) path(P[0], P[1], d[0], d[1], 3);
  path(P[0], P[1], 20, 146, 2);
  path(P[0], P[1], 128, 245, 2);
  path(doors[4][0], doors[4][1], 196, 96, 2);

  waterTower(222, 214);
  toyTower(P[0], P[1]);
  well(98, 148);
  for (const [x, z] of [[110, 137], [135, 137], [110, 163], [135, 163], [40, 150], [192, 110]] as const) lampPost(x, z);
  car(112, 176, 'hatch', 0xc4372e, true);
  car(180, 138, 'van', 0xeec23a, false);
  car(28, 116, 'suv', 0x2f63b8, true);
  crates(110, 230);
  for (let i = 0; i < 4; i++) hay(134 + i * 9, 226 + (i % 2) * 7);
  for (let i = 0; i < 6; i++) pumpkin(172 + (i % 3) * 7, 228 + ((i / 3) | 0) * 8);
  fence(104, 220, 196, 220);
  fence(104, 220, 104, 250);
  fence(196, 220, 196, 250);
  fence(104, 250, 196, 250);
  dominoes(112, 244, 12, 7);
  sandCastle(17, 102);
  greenhouse(206, 231, 26, 17);

  // árvores
  const treeSpots: [number, number, number][] = [];
  const free = (x: number, z: number, r: number) => {
    for (let dz = -r; dz <= r; dz += 3) for (let dx = -r; dx <= r; dx += 3) {
      const xx = x + dx, zz = z + dz;
      if (xx < 6 || zz < 6 || xx >= SX - 6 || zz >= SZ - 6) return false;
      const t = h(xx, zz);
      if (get(xx, t + 1, zz) || get(xx, t + 3, zz)) return false;
      const m = get(xx, t, zz);
      if (m !== M.GRASS && m !== M.GRASS2) return false;
    }
    return true;
  };
  let tries = 0;
  while (treeSpots.length < 46 && tries++ < 4000) {
    const x = 8 + (R() * (SX - 16)) | 0, z = 8 + (R() * (SZ - 16)) | 0;
    const forest = (x < 98 && z > 214) || (x > 150 && z < 88 && Math.hypot(x - 200, z - 60) > 30) || (x < 50 && z < 90);
    if (!forest && R() < 0.7) continue;
    if (Math.hypot(x - P[0], z - P[1]) < 26) continue;
    if (x > 100 && x < 200 && z > 216) continue;
    if (!free(x, z, 9)) continue;
    treeSpots.push([x, z, forest ? 1 : 0]);
    const kind = R();
    if (z < 70 || (x < 98 && z > 214 && kind < 0.5)) pine(x, z, 0.85 + R() * 0.3);
    else if (kind < 0.18) oak(x, z, M.LEAF_PINK, M.LEAF_PINK, 0.9 + R() * 0.2);
    else if (kind < 0.32) oak(x, z, M.LEAF_AUTUMN, M.LEAF_A, 0.9 + R() * 0.25);
    else oak(x, z, M.LEAF_A, M.LEAF_B, 0.85 + R() * 0.35, kind > 0.8 ? M.APPLE : 0);
  }
  for (let i = 0; i < 22; i++) {
    const x = 10 + (R() * (SX - 20)) | 0, z = 10 + (R() * (SZ - 20)) | 0;
    const t = h(x, z);
    const m = get(x, t, z);
    if ((m === M.GRASS || m === M.GRASS2 || m === M.SAND) && !get(x, t + 1, z)) rock(x, z, 3 + (R() * 3 | 0));
  }

  // flores e capim (grupo próprio: não seguram folhas nem paredes)
  grp = 63;
  for (let z = 1; z < SZ - 1; z++) for (let x = 1; x < SX - 1; x++) {
    const t = h(x, z);
    const m = get(x, t, z);
    if ((m !== M.GRASS && m !== M.GRASS2) || get(x, t + 1, z)) continue;
    const r = R();
    const fl = noise2(x * 0.06, z * 0.06, 88);
    if (r < 0.012 + (fl > 0.62 ? 0.07 : 0)) {
      const f = fl > 0.62 ? [M.FLOWER_R, M.FLOWER_Y, M.FLOWER_W, M.FLOWER_B][(noise2(x * 0.02, z * 0.02, 5) * 4) | 0] : [M.FLOWER_Y, M.FLOWER_R, M.FLOWER_W][(R() * 3) | 0];
      set(x, t + 1, z, f);
    } else if (r < 0.12) {
      set(x, t + 1, z, M.TUFT);
      if (R() < 0.3) set(x, t + 2, z, M.TUFT);
    }
  }

  grp = 0;
  return { lamps, spawn: [SX / 2 - 20, 95, SZ + 70], marks, vehicles, beacons };
}
