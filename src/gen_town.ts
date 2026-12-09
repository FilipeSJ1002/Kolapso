// Cidade em ruínas, de noite (modo combate). Tudo continua de voxels e destrutível.
// Escala: o soldado tem ~6 voxels de altura; porta 3×7; andar a cada 9 voxels.
import { SX, SY, SZ, DY, DZ } from './config';
import { M } from './materials';
import { noise2, rng } from './noise';
import { GRP_SHIFT, type World } from './world';
import type { GenResult } from './gen';
import type { VehSpawn } from './vehicles';
import type { VKind } from './vehmodel';

export type V3 = [number, number, number];
export const TOWN_GY = 23;      // topo do chão
export const FH = 9;            // altura de um andar (laje + 8 livres)

/** Ruas: faixas de 20 (calçada 3 + pista 14 + calçada 3). */
const CORR: [number, number][] = [[6, 25], [118, 137], [230, 249]];
/** Lotes entre ruas e becos. */
const LOT: [number, number][] = [[26, 67], [76, 117], [138, 179], [188, 229]];
const PLAZA = [104, 151];

export function generateTown(w: World, seed = 11): GenResult {
  const R = rng(seed * 7919 + 13);
  const mat = w.mat, flags = w.flags;
  const GY = TOWN_GY;
  let grp = 0, grpN = 0;
  const newGrp = () => { grp = (grpN++ % 62) + 1; };
  const inb = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < SX && y < SY && z < SZ;
  const set = (x: number, y: number, z: number, m: number) => {
    if (!inb(x, y, z)) return;
    const i = x + DZ * z + DY * y;
    mat[i] = m; flags[i] = m ? grp << GRP_SHIFT : 0;
  };
  const get = (x: number, y: number, z: number) => (inb(x, y, z) ? mat[x + DZ * z + DY * y] : 0);
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: number | ((x: number, y: number, z: number) => number)) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++)
      set(x, y, z, typeof m === 'number' ? m : m(x, y, z));
  };
  const lamps: V3[] = [], fires: V3[] = [];
  const spawnA: V3[] = [], spawnB: V3[] = [], spawnF: V3[] = [];
  const hash = (x: number, z: number, s = 0) => { let q = Math.imul(x + s * 131, 374761393) ^ Math.imul(z - s * 71, 668265263); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };

  const corr = (v: number) => { for (let k = 0; k < CORR.length; k++) if (v >= CORR[k][0] && v <= CORR[k][1]) return v - CORR[k][0]; return -1; };
  const inPlaza = (x: number, z: number) => x >= PLAZA[0] && x <= PLAZA[1] && z >= PLAZA[0] && z <= PLAZA[1];

  // ---------- chão ----------
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    let o = x + DZ * z;
    mat[o] = M.BEDROCK;
    for (let y = 1; y <= GY; y++) {
      o += DY;
      mat[o] = y < GY - 8 ? (y < 6 ? M.DEEPSTONE : M.STONE) : y < GY - 2 ? M.DIRT : M.TOPSOIL;
    }
    const cx = corr(x), cz = corr(z);
    const roadX = cx >= 3 && cx <= 16, roadZ = cz >= 3 && cz <= 16;
    let s: number;
    if (inPlaza(x, z)) {
      const d = Math.hypot(x - 127.5, z - 127.5);
      s = d < 20 && d > 17 ? M.STONEBRICK : M.COBBLE;
      if (hash(x, z, 3) < 0.04) s = M.GRAVEL;
    } else if (roadX || roadZ) {
      s = M.ASPHALT;
      // faixa tracejada no meio (não pinta nos cruzamentos)
      if (roadX && !roadZ && (cx === 9 || cx === 10) && ((z >> 2) & 1)) s = M.ROADLINE;
      if (roadZ && !roadX && (cz === 9 || cz === 10) && ((x >> 2) & 1)) s = M.ROADLINE;
      if (noise2(x * 0.09, z * 0.09, 41) > 0.72) s = M.GRAVEL; // remendo quebrado
    } else if (cx >= 0 || cz >= 0) {
      s = M.SIDEWALK;
    } else {
      // dentro dos quarteirões: lama, mato seco, cascalho
      const n = noise2(x * 0.05, z * 0.05, 17);
      s = n > 0.62 ? M.MUD : n < 0.3 ? M.GRAVEL : M.DEADGRASS;
    }
    mat[x + DZ * z + DY * GY] = s;
  }
  // becos entre os lotes
  for (const [a, b] of [[68, 75], [180, 187]]) {
    box(a, GY, 26, b, GY, 229, (x, y, z) => (hash(x, z, 9) < 0.5 ? M.GRAVEL : M.MUD));
    box(26, GY, a, 229, GY, b, (x, y, z) => (hash(x, z, 9) < 0.5 ? M.GRAVEL : M.MUD));
  }

  // ---------- muro em volta (segura a gente dentro; a neblina esconde) ----------
  newGrp();
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const e = Math.min(x, z, SX - 1 - x, SZ - 1 - z);
    if (e > 4) continue;
    const top = GY + 10 + Math.floor(noise2(x * 0.15, z * 0.15, 5) * 12) + (e < 2 ? 4 : 0);
    // concreto com remendos grandes de tijolo (nada de xadrez voxel a voxel)
    for (let y = GY + 1; y <= top; y++) set(x, y, z, noise2((x + z) * 0.08, y * 0.16, 3) < 0.58 ? M.CONCRETE_DARK : M.BRICK);
  }

  // ---------- peças ----------
  const pillarFill = (x: number, z: number, y0: number) => { for (let y = GY + 1; y < y0; y++) if (!get(x, y, z)) set(x, y, z, M.CONCRETE_DARK); };

  /** Janela: vidro, acesa ou só o buraco. */
  const windowMat = (lit: number, broken: number) => {
    const r = R();
    return r < broken ? 0 : r < broken + lit ? M.WINDOW_LIT : M.GLASS;
  };

  /** Prédio retangular com lajes, janelas, portas, escadas até o telhado. */
  function building(x0: number, z0: number, x1: number, z1: number, floors: number, wallM: number, o: {
    doors?: string; lit?: number; broken?: number; ruin?: number; roof?: boolean; trim?: number; inner?: boolean; stairs?: boolean;
  } = {}) {
    newGrp();
    const top = GY + floors * FH;
    const trim = o.trim ?? M.CONCRETE;
    // chão de dentro
    box(x0, GY, z0, x1, GY, z1, M.CONCRETE);
    // paredes
    for (let y = GY + 1; y <= top + 2; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || z === z0 || z === z1;
      if (!edge) continue;
      const rel = (y - GY) % FH;
      set(x, y, z, rel === 0 || y > top ? trim : wallM);
    }
    // lajes e telhado
    for (let f = 1; f <= floors; f++) box(x0 + 1, GY + f * FH, z0 + 1, x1 - 1, GY + f * FH, z1 - 1, M.CONCRETE);
    // janelas
    for (let f = 0; f < floors; f++) {
      const fy = GY + f * FH;
      const lit = o.lit ?? 0.08, broken = o.broken ?? 0.45;
      const win = (x: number, z: number, along: 'x' | 'z') => {
        const m = windowMat(lit, broken);
        for (let k = 0; k < 3; k++) for (let y = fy + 3; y <= fy + 5; y++) {
          if (along === 'x') set(x + k, y, z, m); else set(x, y, z + k, m);
        }
      };
      for (let x = x0 + 3; x + 2 <= x1 - 3; x += 6) { win(x, z0, 'x'); win(x, z1, 'x'); }
      for (let z = z0 + 3; z + 2 <= z1 - 3; z += 6) { win(x0, z, 'z'); win(x1, z, 'z'); }
    }
    // portas (térreo)
    const doors = o.doors ?? 'n';
    const door = (x: number, z: number, along: 'x' | 'z') => {
      for (let k = 0; k < 3; k++) for (let y = GY + 1; y <= GY + 7; y++) { if (along === 'x') set(x + k, y, z, 0); else set(x, y, z + k, 0); }
    };
    const mx = ((x0 + x1) >> 1) - 1, mz = ((z0 + z1) >> 1) - 1;
    if (doors.includes('n')) door(mx, z0, 'x');
    if (doors.includes('s')) door(mx, z1, 'x');
    if (doors.includes('w')) door(x0, mz, 'z');
    if (doors.includes('e')) door(x1, mz, 'z');
    // parede interna com passagem (prédios largos)
    if (o.inner !== false && x1 - x0 >= 22) {
      const wx = (x0 + x1) >> 1;
      for (let f = 0; f < floors; f++) {
        const fy = GY + f * FH;
        for (let y = fy + 1; y < fy + FH; y++) for (let z = z0 + 1; z < z1; z++) {
          const gap = Math.abs(z - mz - 1) <= 1 && y <= fy + 7;
          if (!gap) set(wx, y, z, wallM === M.BRICK ? M.MORTAR : wallM);
        }
      }
    }
    // escadas: um lance por andar, alternando o lado (a última sobe até o telhado)
    if (o.stairs !== false && z1 - z0 >= 14) {
      const flights = o.roof === false ? floors - 1 : floors;
      for (let f = 0; f < flights; f++) {
        const fy = GY + f * FH;
        const left = f % 2 === 0;
        const sx0 = left ? x0 + 1 : x1 - 3, sx1 = sx0 + 2;
        const zs = z0 + 2;
        for (let k = 0; k < FH; k++) {
          const ty = fy + 1 + k;
          for (let x = sx0; x <= sx1; x++) {
            for (let y = fy + 1; y <= ty; y++) set(x, y, zs + k, M.CONCRETE_DARK);
            // tira a laje de cima onde a cabeça passaria
            for (let y = ty + 1; y <= ty + 6 && y <= fy + FH; y++) if (y === fy + FH) set(x, y, zs + k, 0);
          }
        }
        // libera o patamar no alto da escada
        for (let x = sx0; x <= sx1; x++) set(x, fy + FH, zs + FH - 1, M.CONCRETE_DARK);
      }
    }
    // móveis e caixotes
    for (let f = 0; f < floors; f++) {
      const fy = GY + f * FH;
      const n = 1 + ((R() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const cx = x0 + 5 + ((R() * Math.max(1, x1 - x0 - 10)) | 0), cz = z0 + 12 + ((R() * Math.max(1, z1 - z0 - 15)) | 0);
        if (cz >= z1 - 2) continue;
        if (R() < 0.5) box(cx, fy + 1, cz, cx + 2, fy + 2, cz + 2, M.CRATE);
        else { box(cx, fy + 3, cz, cx + 4, fy + 3, cz + 2, M.PLANK); set(cx, fy + 1, cz, M.WOOD_DARK); set(cx, fy + 2, cz, M.WOOD_DARK); set(cx + 4, fy + 1, cz + 2, M.WOOD_DARK); set(cx + 4, fy + 2, cz + 2, M.WOOD_DARK); set(cx + 4, fy + 1, cz, M.WOOD_DARK); set(cx + 4, fy + 2, cz, M.WOOD_DARK); set(cx, fy + 1, cz + 2, M.WOOD_DARK); set(cx, fy + 2, cz + 2, M.WOOD_DARK); }
      }
    }
    // caixa d'água ou antena no telhado
    if (o.roof !== false && R() < 0.5) {
      const tx = x1 - 6, tz = z1 - 6;
      box(tx, top + 1, tz, tx + 3, top + 4, tz + 3, M.RUST);
    }
    // ruína: mordidas de cima para baixo (nada fica flutuando)
    for (let k = 0; k < (o.ruin ?? 0); k++) {
      const cx = R() < 0.5 ? x0 + ((R() * 4) | 0) : x1 - ((R() * 4) | 0);
      const cz = R() < 0.5 ? z0 + ((R() * (z1 - z0)) | 0) : z1 - ((R() * 4) | 0);
      const r = 4 + R() * 6, cy = top + 2;
      for (let y = Math.floor(cy - r * 1.6); y <= cy + 2; y++) for (let z = Math.floor(cz - r); z <= cz + r; z++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const dy = (y - cy) / 1.6;
        if ((x - cx) ** 2 + dy * dy + (z - cz) ** 2 < r * r && y > GY + 2) set(x, y, z, 0);
      }
      rubble(cx + (cx < (x0 + x1) / 2 ? -3 : 3), cz, 3 + R() * 3);
    }
    grp = 0;
    return { top };
  }

  /** Monte de entulho (cascalho solto + pedaços de concreto). */
  function rubble(cx: number, cz: number, r: number) {
    for (let z = Math.floor(cz - r); z <= cz + r; z++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const d = Math.hypot(x - cx, z - cz);
      const hgt = Math.floor((r - d) * 0.8 + noise2(x * 0.4, z * 0.4, 3) * 1.5);
      for (let y = GY + 1; y <= GY + hgt; y++) if (!get(x, y, z)) set(x, y, z, hash(x + y, z, 5) < 0.75 ? M.GRAVEL : M.CONCRETE_DARK);
    }
  }

  /** Carro abandonado (alguns queimados, alguns pegando fogo): voxel fino, desenhado à parte. */
  const vehicles: VehSpawn[] = [];
  const TOWN_PAINT: Record<number, number> = { [M.CAR_GREY]: 0x5b6068, [M.CAR_DARK]: 0x2c3431, [M.CAR_BLUE]: 0x2c4466, [M.CAR_RED]: 0x6e1f1c };
  const TOWN_KINDS: VKind[] = ['sedan', 'hatch', 'suv', 'sedan', 'van', 'pickup'];
  function car(x: number, z: number, alongZ: boolean, color: number, burnt = false, burning = false) {
    const L = 13, W = 6;
    const cx = alongZ ? x + W / 2 : x + L / 2, cz = alongZ ? z + L / 2 : z + W / 2;
    const kind = TOWN_KINDS[Math.floor(hash(x, z, 17) * TOWN_KINDS.length)];
    const yaw = (alongZ ? -Math.PI / 2 : 0) + (hash(z, x, 3) < 0.5 ? Math.PI : 0) + (hash(x, z, 9) - .5) * 0.5;
    vehicles.push({ kind, x: cx, z: cz, y: GY + 1, yaw, paint: TOWN_PAINT[color] ?? 0x5b6068, burnt, burning });
    if (burning) fires.push([cx, GY + 4, cz]);
  }

  function barrel(x: number, z: number, burning: boolean) {
    newGrp();
    for (let y = 1; y <= 4; y++) for (let dz = 0; dz < 3; dz++) for (let dx = 0; dx < 3; dx++) {
      if ((dx === 0 || dx === 2) && (dz === 0 || dz === 2) && y > 1 && y < 4) continue;
      if (burning && y === 4 && dx === 1 && dz === 1) continue;
      set(x + dx, GY + y, z + dz, y === 2 ? M.METAL_DARK : M.RUST);
    }
    if (burning) { set(x + 1, GY + 4, z + 1, M.WOOD_DARK); fires.push([x + 1.5, GY + 5, z + 1.5]); }
    grp = 0;
  }

  function lampPost(x: number, z: number, dx: number, dz: number, broken: boolean) {
    newGrp();
    for (let y = 1; y <= 13; y++) set(x, GY + y, z, M.METAL_DARK);
    for (let k = 1; k <= 3; k++) set(x + dx * k, GY + 13, z + dz * k, M.METAL_DARK);
    if (!broken) { set(x + dx * 3, GY + 12, z + dz * 3, M.LAMP); lamps.push([x + dx * 3 + 0.5, GY + 11.5, z + dz * 3 + 0.5]); }
    grp = 0;
  }

  function sandbags(x0: number, z0: number, x1: number, z1: number) {
    newGrp();
    const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
    for (let i = 0; i <= n; i++) {
      const x = Math.round(x0 + (x1 - x0) * i / n), z = Math.round(z0 + (z1 - z0) * i / n);
      for (let y = 1; y <= 3; y++) for (let k = 0; k < 2; k++) set(x + (x1 === x0 ? k : 0), GY + y, z + (z1 === z0 ? k : 0), M.SANDBAG);
    }
    grp = 0;
  }

  function barrier(x: number, z: number, alongZ: boolean) {
    newGrp();
    for (let l = 0; l < 6; l++) for (let y = 1; y <= 3; y++) for (let k = 0; k < 2; k++) {
      if (y === 3 && k === 1) continue;
      set(alongZ ? x + k : x + l, GY + y, alongZ ? z + l : z + k, M.CONCRETE);
    }
    grp = 0;
  }

  function deadTree(x: number, z: number, h: number) {
    newGrp();
    for (let y = 1; y <= h; y++) for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) if (y < h - 2 || (dx === 0 && dz === 0)) set(x + dx, GY + y, z + dz, M.LOG);
    for (let b = 0; b < 4; b++) {
      const a = R() * 6.28, by = GY + Math.floor(h * (0.45 + R() * 0.4)), len = 3 + R() * 4;
      for (let k = 1; k <= len; k++) set(Math.round(x + Math.cos(a) * k), by + Math.floor(k * 0.6), Math.round(z + Math.sin(a) * k), M.WOOD_DARK);
    }
    grp = 0;
  }

  function container(x: number, z: number, alongZ: boolean, color: number, y0 = GY + 1) {
    newGrp();
    const L = 14, W = 6, H = 6;
    for (let l = 0; l < L; l++) for (let wv = 0; wv < W; wv++) for (let y = 0; y < H; y++) {
      const shell = wv === 0 || wv === W - 1 || y === 0 || y === H - 1 || l === 0 || l === L - 1;
      if (!shell) continue;
      if (l === L - 1 && wv > 0 && wv < W - 1 && y > 0 && y < H - 1) continue; // porta aberta
      set(alongZ ? x + wv : x + l, y0 + y, alongZ ? z + l : z + wv, (l + y) % 3 === 0 && shell && y > 0 && y < H - 1 ? M.RUST : color);
    }
    grp = 0;
  }

  /** Igreja de pedra com torre (escada em caracol até o sino). */
  function church(x0: number, z0: number) {
    const x1 = x0 + 24, z1 = z0 + 38;
    newGrp();
    box(x0, GY, z0, x1, GY, z1, M.STONEBRICK);
    const H = 16;
    for (let y = GY + 1; y <= GY + H; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
      set(x, y, z, M.STONEBRICK);
    }
    // vitrais altos (quase todos quebrados)
    for (let z = z0 + 4; z <= z1 - 6; z += 6) for (let y = GY + 4; y <= GY + 12; y++) for (let k = 0; k < 2; k++) {
      const m = R() < 0.25 ? M.GLASS : 0;
      set(x0, y, z + k, m); set(x1, y, z + k, m);
    }
    // portão
    for (let x = ((x0 + x1) >> 1) - 2; x <= ((x0 + x1) >> 1) + 2; x++) for (let y = GY + 1; y <= GY + 9; y++) set(x, y, z1, 0);
    // telhado de duas águas (com buraco de bomba)
    for (let k = 0; k <= 13; k++) for (let z = z0 - 1; z <= z1 + 1; z++) {
      const y = GY + H + k;
      for (const x of [x0 - 1 + k, x1 + 1 - k]) {
        const hole = Math.hypot(x - (x0 + 6), z - (z0 + 20), (y - GY - H - 5) * 1.4) < 7;
        if (!hole) set(x, y, z, M.ROOF_RED2);
      }
      if (x0 - 1 + k >= x1 + 1 - k) break;
    }
    // bancos
    for (let z = z0 + 6; z <= z1 - 8; z += 4) { box(x0 + 3, GY + 1, z, x0 + 9, GY + 2, z, M.WOOD_DARK); box(x1 - 9, GY + 1, z, x1 - 3, GY + 2, z, M.WOOD_DARK); }
    rubble(x0 + 6, z0 + 20, 4);
    // torre
    const tx = x1 + 2, tz = z0 + 4, T = 10, TH = 52;
    for (let y = GY; y <= GY + TH; y++) for (let z = tz; z < tz + T; z++) for (let x = tx; x < tx + T; x++) {
      const edge = x === tx || x === tx + T - 1 || z === tz || z === tz + T - 1;
      if (y === GY) { set(x, y, z, M.STONEBRICK); continue; }
      if (edge) set(x, y, z, M.STONEBRICK);
    }
    // entrada da torre e janelas do sino
    for (let z = tz + 4; z <= tz + 5; z++) for (let y = GY + 1; y <= GY + 7; y++) { set(tx, y, z, 0); set(x1, y, z, 0); set(x1 + 1, y, z, 0); }
    for (let y = GY + TH - 8; y <= GY + TH - 3; y++) for (const [a, b] of [[3, 0], [3, 9], [0, 3], [9, 3]]) for (let k = 0; k < 4; k++) {
      set(a === 0 || a === 9 ? tx + a : tx + a + k, y, b === 0 || b === 9 ? tz + b : tz + b + k, 0);
    }
    // escada em caracol: anel de 8×8 por dentro, sobe 1 por degrau
    const ring: [number, number][] = [];
    for (let i = 1; i <= 7; i++) ring.push([i, 1]);
    for (let i = 2; i <= 7; i++) ring.push([8, i]);
    for (let i = 7; i >= 1; i--) ring.push([i, 8]);
    for (let i = 7; i >= 2; i--) ring.push([1, i]);
    // miolo maciço segura os degraus
    box(tx + 3, GY + 1, tz + 3, tx + 6, GY + TH - 9, tz + 6, M.STONEBRICK);
    let y = GY + 1, k = 0;
    const steps: [number, number, number, number, number][] = [];
    while (y <= GY + TH - 9) {
      const [a, b] = ring[k % ring.length];
      // degrau de 2 de largura (anel externo e o de dentro)
      set(tx + a, y, tz + b, M.PLANK);
      const ia = a === 1 ? 2 : a === 8 ? 7 : a, ib = b === 1 ? 2 : b === 8 ? 7 : b;
      set(tx + ia, y, tz + ib, M.PLANK);
      steps.push([a, b, ia, ib, y]);
      for (let yy = y + 1; yy <= y + 7; yy++) { if (get(tx + a, yy, tz + b) === M.PLANK) break; set(tx + a, yy, tz + b, 0); set(tx + ia, yy, tz + ib, 0); }
      y++; k++;
    }
    // piso do sino
    box(tx + 1, GY + TH - 9, tz + 1, tx + 8, GY + TH - 9, tz + 8, M.PLANK);
    // abre o piso em cima dos últimos degraus (para a cabeça passar)
    const floorY = GY + TH - 9;
    for (const [a, b, ia, ib, sy] of steps) if (sy < floorY && sy >= floorY - 7) { set(tx + a, floorY, tz + b, 0); set(tx + ia, floorY, tz + ib, 0); }
    box(tx + 3, GY + TH - 7, tz + 3, tx + 6, GY + TH - 4, tz + 6, M.RUST); // o sino
    // pináculo
    for (let s = 0; s < 5; s++) box(tx + s, GY + TH + 1 + s * 2, tz + s, tx + T - 1 - s, GY + TH + 2 + s * 2, tz + T - 1 - s, M.METAL_DARK);
    lamps.push([tx + 5, GY + TH - 6, tz + 5]);
    grp = 0;
  }

  /** Galpão de metal: portões grandes nas pontas, prateleiras com caixotes. */
  function warehouse(x0: number, z0: number, x1: number, z1: number) {
    newGrp();
    const H = 15;
    box(x0, GY, z0, x1, GY, z1, M.CONCRETE);
    for (let y = GY + 1; y <= GY + H; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
      set(x, y, z, y < GY + 4 ? M.CONCRETE_DARK : ((x + z) % 4 === 0 ? M.RUST : M.METAL_DARK));
    }
    // portões
    const mz = (z0 + z1) >> 1;
    for (let z = mz - 4; z <= mz + 4; z++) for (let y = GY + 1; y <= GY + 10; y++) { set(x0, y, z, 0); set(x1, y, z, 0); }
    const mx = (x0 + x1) >> 1;
    for (let x = mx - 1; x <= mx + 1; x++) for (let y = GY + 1; y <= GY + 7; y++) set(x, y, z0, 0);
    // telhado fino com claraboias quebradas
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const sky = (x - x0) % 10 >= 4 && (x - x0) % 10 <= 6 && (z - z0) % 12 >= 3 && (z - z0) % 12 <= 8;
      if (!sky || R() < 0.15) set(x, GY + H + 1, z, sky ? M.GLASS : M.METAL);
    }
    // prateleiras
    for (let z = z0 + 5; z <= z1 - 5; z += 8) {
      if (Math.abs(z - mz) < 6) continue;
      for (let x = x0 + 6; x <= x1 - 6; x++) {
        set(x, GY + 4, z, M.METAL); set(x, GY + 8, z, M.METAL); set(x, GY + 4, z + 1, M.METAL); set(x, GY + 8, z + 1, M.METAL);
        if ((x - x0) % 6 === 0) for (let y = GY + 1; y <= GY + 9; y++) { set(x, y, z, M.METAL_DARK); set(x, y, z + 1, M.METAL_DARK); }
        else if (R() < 0.55) { set(x, GY + 5, z, M.CRATE); set(x, GY + 5, z + 1, M.CRATE); if (R() < 0.5) { set(x, GY + 6, z, M.CRATE); set(x, GY + 6, z + 1, M.CRATE); } }
        if (R() < 0.3) { set(x, GY + 9, z, M.CRATE); set(x, GY + 1, z, M.CRATE); }
      }
    }
    grp = 0;
  }

  /** Obra: esqueleto de concreto (pilares + lajes) e andaime. */
  function construction(x0: number, z0: number, x1: number, z1: number, floors: number) {
    newGrp();
    box(x0, GY, z0, x1, GY, z1, M.CONCRETE);
    for (let f = 1; f <= floors; f++) {
      const y = GY + f * FH;
      box(x0, y, z0, x1, y, z1, (x, yy, z) => (f === floors && hash(x, z, f) < 0.25 ? 0 : M.CONCRETE));
    }
    for (let z = z0; z <= z1; z += 8) for (let x = x0; x <= x1; x += 8) box(x, GY + 1, z, x + 1, GY + floors * FH - 1, z + 1, M.CONCRETE_DARK);
    // escadas
    for (let f = 0; f < floors; f++) {
      const fy = GY + f * FH, left = f % 2 === 0;
      const sx0 = left ? x0 + 3 : x1 - 5;
      for (let k = 0; k < FH; k++) for (let x = sx0; x <= sx0 + 2; x++) {
        for (let y = fy + 1; y <= fy + 1 + k; y++) set(x, y, z0 + 3 + k, M.CONCRETE_DARK);
        if (k < FH - 1) set(x, fy + FH, z0 + 3 + k, 0);
      }
    }
    // andaime na frente
    for (let y = GY + 1; y <= GY + floors * FH; y++) for (let x = x0; x <= x1; x++) {
      if (x % 6 === 0) set(x, y, z1 + 3, M.METAL);
      if ((y - GY) % FH === 0) { set(x, y, z1 + 2, M.PLANK); set(x, y, z1 + 3, M.PLANK); }
    }
    // pilhas de blocos e sacos
    for (let i = 0; i < 4; i++) box(x0 + 4 + i * 6, GY + 1, z1 + 7, x0 + 7 + i * 6, GY + 1 + ((R() * 3) | 0), z1 + 9, M.CONCRETE);
    grp = 0;
  }

  /** Parque morto com trincheiras, sacos de areia e um bunker. */
  function park(x0: number, z0: number, x1: number, z1: number) {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, GY, z, noise2(x * 0.1, z * 0.1, 8) > 0.55 ? M.MUD : M.DEADGRASS);
    // trincheira em zigue-zague
    for (let x = x0 + 4; x <= x1 - 4; x++) {
      const zc = Math.round((z0 + z1) / 2 + Math.sin(x * 0.25) * 5);
      for (let dz = -1; dz <= 1; dz++) for (let y = GY - 3; y <= GY; y++) set(x, y, zc + dz, 0);
      set(x, GY - 4, zc, M.MUD); set(x, GY - 4, zc - 1, M.MUD); set(x, GY - 4, zc + 1, M.MUD);
      if (x % 3 !== 0) { newGrp(); set(x, GY + 1, zc - 2, M.SANDBAG); set(x, GY + 1, zc + 2, M.SANDBAG); grp = 0; }
    }
    for (let i = 0; i < 7; i++) deadTree(x0 + 3 + ((R() * (x1 - x0 - 6)) | 0), z0 + 3 + ((R() * 10) | 0) + (i % 2 ? z1 - z0 - 16 : 0), 10 + ((R() * 6) | 0));
    // bunker
    newGrp();
    const bx = x1 - 14, bz = z0 + 4;
    for (let y = GY + 1; y <= GY + 6; y++) for (let z = bz; z <= bz + 9; z++) for (let x = bx; x <= bx + 10; x++) {
      const edge = x === bx || x === bx + 10 || z === bz || z === bz + 9 || y === GY + 6;
      if (!edge) continue;
      const slit = y === GY + 4 && (z === bz + 9) && x > bx + 2 && x < bx + 8;
      const door = x === bx && z >= bz + 4 && z <= bz + 6 && y <= GY + 5;
      if (!slit && !door) set(x, y, z, M.CONCRETE_DARK);
    }
    grp = 0;
    sandbags(x0 + 6, z1 - 6, x0 + 18, z1 - 6);
  }

  function craters() {
    for (const [cx, cz, r] of [[128, 62, 6], [62, 128, 5], [190, 184, 5], [128, 200, 5], [200, 70, 5], [40, 196, 4]] as const) {
      for (let z = cz - r - 2; z <= cz + r + 2; z++) for (let x = cx - r - 2; x <= cx + r + 2; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d < r) {
          const depth = Math.round((1 - (d / r) ** 2) * 4);
          for (let y = GY - depth + 1; y <= GY; y++) set(x, y, z, 0);
          set(x, GY - depth, z, M.MUD);
        } else if (d < r + 2 && R() < 0.7) set(x, GY + 1, z, M.GRAVEL);
      }
    }
  }

  // ---------- montagem ----------
  const L = (i: number) => LOT[i];
  // fileira 0 (norte)
  warehouse(L(0)[0] + 2, L(0)[0] + 4, L(0)[1] - 2, L(0)[1] - 4);
  church(L(1)[0] + 2, 28);
  building(L(2)[0] + 3, L(0)[0] + 3, L(2)[1] - 3, L(0)[1] - 6, 3, M.BRICK, { doors: 'sw', lit: 0.12, ruin: 1 });
  building(L(3)[0] + 4, L(0)[0] + 4, L(3)[1] - 14, L(0)[1] - 14, 1, M.PLASTER_YELLOW, { doors: 'se', broken: 0.8, trim: M.CONCRETE_DARK });
  car(L(3)[1] - 10, L(0)[0] + 6, true, M.CAR_GREY, true, true);
  // fileira 1
  building(L(0)[0] + 3, L(1)[0] + 3, L(0)[1] - 3, L(1)[0] + 19, 2, M.PLASTER_PEACH, { doors: 'ne', lit: 0.1 });
  building(L(0)[0] + 3, L(1)[0] + 24, L(0)[1] - 3, L(1)[1] - 3, 2, M.PLASTER_W, { doors: 'se', broken: 0.6, ruin: 2 });
  building(L(1)[0] + 2, L(1)[0] + 2, PLAZA[0] - 4, PLAZA[0] - 4, 3, M.CONCRETE, { doors: 'nsw', ruin: 3, broken: 0.8 });
  building(L(2)[0] + 14, L(1)[0] + 2, L(2)[1] - 2, PLAZA[0] - 4, 2, M.BRICK, { doors: 'nse', lit: 0.15 });
  building(L(3)[0] + 3, L(1)[0] + 3, L(3)[1] - 3, L(1)[1] - 3, 3, M.PLASTER_BLUE, { doors: 'nw', lit: 0.1, ruin: 1 });
  // fileira 2
  construction(L(0)[0] + 4, L(2)[0] + 3, L(0)[1] - 4, L(2)[1] - 14, 3);
  building(L(1)[0] + 2, PLAZA[1] + 4, PLAZA[0] - 4, L(2)[1] - 2, 2, M.PLASTER_MINT, { doors: 'nw', ruin: 2, broken: 0.7 });
  // estacionamento com carros
  for (let i = 0; i < 6; i++) {
    const cols = [M.CAR_GREY, M.CAR_DARK, M.CAR_BLUE, M.CAR_RED, M.CAR_GREY, M.CAR_DARK];
    car(L(2)[0] + 2 + (i % 3) * 13, PLAZA[1] + 5 + ((i / 3) | 0) * 12, false, cols[i], i === 4, i === 1);
  }
  for (let z = PLAZA[1] + 4; z <= L(2)[1]; z += 6) for (let x = L(2)[0] + 16; x <= L(2)[1] - 2; x++) if (x % 9 === 0) set(x, GY, z, M.ROADLINE);
  building(L(3)[0] + 3, L(2)[0] + 3, L(3)[1] - 3, L(2)[1] - 3, 2, M.BRICK, { doors: 'nws', lit: 0.12 });
  // fileira 3 (sul)
  park(L(0)[0], L(3)[0], L(0)[1], L(3)[1]);
  building(L(1)[0] + 3, L(3)[0] + 3, L(1)[1] - 3, L(3)[1] - 3, 2, M.PLASTER_LAV, { doors: 'ne', lit: 0.12, ruin: 1 });
  // pátio de contêineres
  const cc = [M.RUST, M.CAR_BLUE, M.CAR_RED, M.CAR_GREY, M.CAR_MINT, M.RUST];
  for (let i = 0; i < 6; i++) {
    const x = L(2)[0] + 2 + (i % 2) * 22, z = L(3)[0] + 3 + ((i / 2) | 0) * 13;
    container(x, z, false, cc[i]);
    if (i === 1 || i === 4) container(x, z, false, cc[(i + 2) % 6], GY + 7);
  }
  building(L(3)[0] + 3, L(3)[0] + 3, L(3)[1] - 3, L(3)[1] - 3, 3, M.CONCRETE_DARK, { doors: 'nw', ruin: 4, broken: 0.9 });

  // praça: chafariz em ruínas
  newGrp();
  for (let z = 118; z <= 137; z++) for (let x = 118; x <= 137; x++) {
    const d = Math.hypot(x - 127.5, z - 127.5);
    if (d > 9.5) continue;
    if (d > 8) { set(x, GY + 1, z, M.STONEBRICK); set(x, GY + 2, z, M.STONEBRICK); }
    else set(x, GY, z, M.MUD);
    if (d < 2) for (let y = GY + 1; y <= GY + 9; y++) set(x, y, z, M.STONEBRICK);
  }
  grp = 0;
  rubble(124, 119, 3);

  // ruas: postes, barreiras, sacos de areia, barris com fogo, carros
  for (const c of CORR) {
    for (let t = 30; t < 230; t += 26) {
      if (t > PLAZA[0] - 6 && t < PLAZA[1] + 6) continue;
      lampPost(c[0] + 1, t, 1, 0, hash(c[0], t) < 0.35);
      lampPost(t, c[1] - 1, 0, -1, hash(t, c[1]) < 0.35);
    }
  }
  lampPost(PLAZA[0] + 2, PLAZA[0] + 2, 1, 1, false);
  lampPost(PLAZA[1] - 2, PLAZA[1] - 2, -1, -1, false);
  car(122, 60, true, M.CAR_RED, true, false);
  car(60, 123, false, M.CAR_BLUE, false, false);
  car(190, 129, false, M.CAR_DARK, true, true);
  car(131, 190, true, M.CAR_GREY, false, false);
  car(12, 70, true, M.CAR_DARK, true, false);
  car(240, 190, true, M.CAR_GREY, false, false);
  barrier(96, 120, true); barrier(96, 130, true); barrier(156, 120, true); barrier(156, 130, true);
  barrier(120, 96, false); barrier(130, 96, false); barrier(120, 156, false); barrier(130, 156, false);
  sandbags(20, 112, 20, 122); sandbags(236, 134, 236, 144);
  sandbags(110, 20, 118, 20); sandbags(140, 236, 148, 236);
  for (const [x, z] of [[20, 100], [234, 154], [100, 20], [154, 234], [112, 112], [142, 142], [60, 196], [196, 60]]) barrel(x, z, true);
  for (const [x, z] of [[33, 104], [220, 150], [150, 30], [110, 222]]) barrel(x, z, false);
  for (let i = 0; i < 10; i++) rubble(30 + R() * 196, 30 + R() * 196, 2 + R() * 2);
  craters();

  // nascimentos: time A a oeste, B a leste, todos-contra-todos pelas ruas
  for (let i = 0; i < 8; i++) {
    spawnA.push([10 + (i % 2) * 8, GY + 1, 108 + i * 5]);
    spawnB.push([238 + (i % 2) * 8, GY + 1, 108 + i * 5]);
  }
  for (const c of CORR) for (let t = 40; t < 220; t += 45) {
    spawnF.push([c[0] + 10, GY + 1, t]);
    spawnF.push([t, GY + 1, c[0] + 10]);
  }
  // nenhum nascimento dentro de parede
  const clearSpawn = (s: V3) => { for (let y = GY + 1; y <= GY + 7; y++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) set(s[0] + dx, y, s[2] + dz, 0); };
  [...spawnA, ...spawnB, ...spawnF].forEach(clearSpawn);

  return {
    lamps, spawn: [128, GY + 30, 128],
    marks: { castle: -1, dominoes: [], glass: [0, 0, 0, 0, 0, 0] },
    fires, spawns: { a: spawnA, b: spawnB, ffa: spawnF }, vehicles,
  };
}
