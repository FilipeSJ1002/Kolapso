// Floresta: morros, um rio comprido e manso, sequoias gigantes, bétulas, pinheiros e carvalhos,
// cabanas de tronco, ponte, deque, serraria, troncos caídos com musgo e cogumelos.
import { SX, SZ, SY } from './config';
import { M } from './materials';
import { fbm2, noise2, noise3 } from './noise';
import type { World } from './world';
import type { GenResult } from './gen';
import { Kit, sstep } from './genkit';

export function generateForest(w: World, seed = 7): GenResult {
  const k = new Kit(w, seed);
  const R = k.R, H = k.H;
  const so = seed === 7 ? 0 : (seed % 89) * 2.3;
  const WL = 30;                    // nível da água do rio
  const RZ0 = 16, RZ1 = 240;        // o rio começa e termina dentro do mapa (água parada não escorre)
  const riverX = (z: number) => 126 + Math.sin(z * 0.021 + 0.6 + so) * 34 + Math.sin(z * 0.053 + 2 + so) * 8;
  const halfW = (z: number) => 6 + (noise2(z * 0.04, 1, 71) - 0.5) * 3;
  /** distância até o rio (0 no meio) e meia-largura ali */
  const riverD = (x: number, z: number) => {
    const zc = Math.max(RZ0, Math.min(RZ1, z));
    let best = 1e9;
    for (let dz = -6; dz <= 6; dz += 2) {
      const zz = Math.max(RZ0, Math.min(RZ1, zc + dz));
      best = Math.min(best, Math.hypot(x - riverX(zz), z - zz));
    }
    return best;
  };

  // ---------- lugares planos (cabanas, serraria) ----------
  const sites: { x: number; z: number; r: number; y: number; face: number }[] = [];
  const addSite = (z: number, side: number, off: number, r: number) => {
    const x = Math.round(riverX(z) + side * off);
    sites.push({ x, z, r, y: 0, face: -side });
  };
  addSite(66, 1, 30, 17);    // cabana 1 (leste)
  addSite(146, -1, 32, 22);  // serraria (oeste)
  addSite(196, 1, 28, 17);   // cabana 2
  addSite(214, -1, 31, 15);  // cabana 3

  // ---------- altura ----------
  const D = new Float32Array(SX * SZ);
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const d = riverD(x, z);
    D[x + SX * z] = d;
    let base = 45 + (fbm2(x * 0.011 + so, z * 0.011 - so, 4, 3) - 0.5) * 40;
    base += Math.max(0, fbm2(x * 0.028, z * 0.028, 3, 8) - 0.56) * 34;
    // bordas do mapa sobem um pouco (moldura de morros)
    const e = Math.min(x, z, SX - 1 - x, SZ - 1 - z);
    base += (1 - sstep(0, 26, e)) * 10;
    const wr = halfW(z);
    let y = WL + 2 + (base - WL - 2) * sstep(wr + 3, wr + 42, d);
    y = Math.max(y, WL + 1);
    if (d < wr + 3) y = WL + 1 + Math.max(0, d - wr) * 0.4;
    if (d < wr) y = WL - Math.round(4.2 * (1 - (d / wr) * (d / wr))) - 0.2;
    H[x + SX * z] = Math.round(y);
  }
  // aplaina os lugares das construções
  for (const s of sites) {
    let sum = 0, n = 0;
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) { sum += k.h(s.x + dx, s.z + dz); n++; }
    s.y = Math.max(WL + 3, Math.round(sum / n));
    for (let z = s.z - s.r - 14; z <= s.z + s.r + 14; z++) for (let x = s.x - s.r - 14; x <= s.x + s.r + 14; x++) {
      if (x < 0 || z < 0 || x >= SX || z >= SZ) continue;
      const dd = Math.hypot(x - s.x, z - s.z);
      const t = 1 - sstep(s.r, s.r + 14, dd);
      const i = x + SX * z;
      if (D[i] < halfW(z) + 2) continue;
      H[i] = Math.round(H[i] + (s.y - H[i]) * t);
    }
  }

  // ---------- camadas ----------
  k.fillTerrain((x, y, z, d) => {
    const top = H[x + SX * z], dr = D[x + SX * z], wr = halfW(z);
    if (top <= WL && dr < wr + 0.5) {
      // leito do rio
      if (d === 0) { const r = k.hash(x, z, 3); return r < 0.25 ? M.STONE : r < 0.6 ? M.GRAVEL : M.SAND; }
      return d < 3 ? M.CLAY : M.STONE;
    }
    if (dr < wr + 3.5) return d < 2 ? (k.hash(x, z, 4) < 0.5 ? M.GRAVEL : M.SAND) : d < 5 ? M.DIRT : M.STONE;
    if (d === 0) {
      const damp = noise2(x * 0.05, z * 0.05, 19);
      if (damp > 0.64) return M.MOSS;
      return noise2(x * 0.04, z * 0.04, 9) > 0.52 ? M.GRASS2 : M.GRASS;
    }
    if (d < 3) return M.TOPSOIL;
    if (d < 7) return M.DIRT;
    if (noise3(x * 0.08, y * 0.08, z * 0.08, 21) > 0.7) return M.DEEPSTONE;
    return y > 40 ? M.CLAY : M.STONE;
  });
  // água do rio
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const top = H[x + SX * z];
    if (top < WL && D[x + SX * z] < halfW(z) + 0.5) for (let y = top + 1; y <= WL; y++) k.water(x, y, z);
  }

  // ---------- construções ----------
  const lantern = (x: number, y: number, z: number) => {
    k.set(x, y + 1, z, M.METAL_DARK);
    k.set(x, y, z, M.LAMP);
    k.lamps.push([x + 0.5, y + 0.5, z + 0.5]);
  };

  /** Cabana de troncos com cruzamento nas quinas, telhado de duas águas, chaminé e varanda. */
  const cabin = (s: { x: number; z: number; y: number; face: number }, roofA: number, roofB: number) => {
    k.newGrp();
    const Wd = 13, Dp = 11, WH = 7;
    const x0 = s.x - (Wd >> 1), z0 = s.z - (Dp >> 1), x1 = x0 + Wd - 1, z1 = z0 + Dp - 1;
    const gy = s.y + 1;
    // fundação de pedra até o chão
    for (let z = z0 - 1; z <= z1 + 1; z++) for (let x = x0 - 1; x <= x1 + 1; x++) for (let y = k.h(x, z) + 1; y < gy; y++) k.set(x, y, z, M.STONE);
    k.box(x0, gy, z0, x1, gy, z1, M.PLANK);
    for (let y = gy + 1; y <= gy + WH; y++) {
      const odd = (y - gy) % 2;
      for (let x = x0 - (odd ? 1 : 0); x <= x1 + (odd ? 1 : 0); x++) { k.set(x, y, z0, M.LOG); k.set(x, y, z1, M.LOG); }
      for (let z = z0 - (odd ? 0 : 1); z <= z1 + (odd ? 0 : 1); z++) { k.set(x0, y, z, M.LOG); k.set(x1, y, z, M.LOG); }
    }
    const doorX = s.face < 0 ? x0 : x1, mz = (z0 + z1) >> 1;
    k.box(doorX, gy + 1, mz - 1, doorX, gy + 4, mz, 0);
    for (const wx of [x0 + 3, x1 - 4]) for (const wz of [z0, z1]) k.box(wx, gy + 3, wz, wx + 1, gy + 4, wz, M.GLASS);
    k.box(s.face < 0 ? x1 : x0, gy + 3, mz - 3, s.face < 0 ? x1 : x0, gy + 4, mz - 2, M.GLASS);
    // telhado: cumeeira ao longo de x
    for (let i = 0; ; i++) {
      const y = gy + WH + 1 + i, za = z0 - 2 + i, zb = z1 + 2 - i;
      if (za > zb) break;
      for (let x = x0 - 2; x <= x1 + 2; x++) {
        const m = (x + i) % 2 ? roofA : roofB;
        k.set(x, y, za, m); k.set(x, y, zb, m);
        if (zb - za <= 1) for (let z = za; z <= zb; z++) k.set(x, y, z, m);
      }
      for (let z = za + 1; z < zb; z++) { k.set(x0, y, z, M.PLANK); k.set(x1, y, z, M.PLANK); }
    }
    // chaminé
    const chx = s.face < 0 ? x1 - 2 : x0 + 1;
    for (let y = gy + 1; y <= gy + WH + 9; y++) k.box(chx, y, z1 - 3, chx + 1, y, z1 - 2, M.STONEBRICK);
    // varanda com lampião
    const px0 = s.face < 0 ? x0 - 4 : x1 + 1, px1 = s.face < 0 ? x0 - 1 : x1 + 4;
    k.box(px0, gy, z0 + 1, px1, gy, z1 - 1, M.PLANK);
    for (let y = k.h(px0, z0) + 1; y < gy; y++) for (const z of [z0 + 1, z1 - 1]) for (const x of [px0, px1]) k.set(x, y, z, M.LOG);
    const postX = s.face < 0 ? px0 : px1;
    for (let y = gy + 1; y <= gy + WH; y++) { k.set(postX, y, z0 + 1, M.LOG); k.set(postX, y, z1 - 1, M.LOG); }
    for (let z = z0 + 1; z <= z1 - 1; z++) for (let x = px0; x <= px1; x++) k.set(x, gy + WH + 1, z, M.WOOD_DARK);
    lantern(postX, gy + WH - 1, mz + 2);
    // lenha empilhada do lado
    const lx = s.face < 0 ? x1 + 2 : x0 - 4;
    for (let y = 0; y < 3; y++) for (let z = z0 + 2; z <= z0 + 7 - y; z++) k.box(lx, gy + y, z, lx + 2, gy + y, z, (z + y) % 2 ? M.LOG : M.WOOD_DARK);
  };

  /** Pilha de toras deitadas (pirâmide). */
  const logPile = (x: number, z: number, y0: number, len: number, alongX: boolean) => {
    k.newGrp();
    for (let row = 0; row < 3; row++) for (let i = 0; i < 3 - row; i++) {
      const c = i * 3 + row * 1.5, cy = y0 + 1 + row * 2.6;
      for (let t = 0; t < len; t++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        if (a * a + b * b > 1.6) continue;
        const px = alongX ? x + t : Math.round(x + c + a), pz = alongX ? Math.round(z + c + a) : z + t;
        k.set(px, Math.round(cy + b), pz, (t === 0 || t === len - 1) && a === 0 && b === 0 ? M.PLANK : M.LOG);
      }
    }
  };

  /** Serraria: galpão aberto, bancada com a serra redonda, toras e tábuas empilhadas. */
  const sawmill = (s: { x: number; z: number; y: number; face: number }) => {
    k.newGrp();
    const x0 = s.x - 9, x1 = s.x + 9, z0 = s.z - 6, z1 = s.z + 6, gy = s.y + 1;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) for (let y = k.h(x, z) + 1; y < gy; y++) k.set(x, y, z, M.STONE);
    k.box(x0, gy - 1, z0, x1, gy - 1, z1, M.PLANK);
    for (const x of [x0, s.x, x1]) for (const z of [z0, z1]) for (let y = gy; y <= gy + 9; y++) k.set(x, y, z, M.LOG);
    for (let i = 0; i <= 7; i++) for (let x = x0 - 1; x <= x1 + 1; x++) {
      const y = gy + 10 + Math.min(i, 7 - i) * 0.6;
      k.set(x, Math.round(y), z0 - 1 + i * 2, M.WOOD_DARK);
      k.set(x, Math.round(y), z0 + i * 2, M.WOOD_DARK);
    }
    // bancada e serra
    k.box(x0 + 3, gy, s.z - 1, x1 - 3, gy + 2, s.z + 1, M.PLANK);
    for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) {
      const r = Math.hypot(a, b);
      if (r <= 4.3) k.set(s.x + a, gy + 5 + b, s.z, r < 1.2 ? M.METAL_DARK : M.METAL);
    }
    lantern(s.x, gy + 8, z0 + 1);
    // toras e tábuas do lado de fora
    logPile(x1 + 3, s.z - 5, s.y, 12, false);
    logPile(x0 - 13, z1 + 3, s.y, 12, true);
    k.newGrp();
    for (let y = 0; y < 4; y++) k.box(x0 + 2, gy + y, z1 + 3, x0 + 9, gy + y, z1 + 5, y % 2 ? M.PLANK : M.WOOD_DARK);
  };

  /** Ponte de madeira sobre o rio. */
  const bridge = (z: number) => {
    k.newGrp();
    const cx = Math.round(riverX(z)), wr = Math.ceil(halfW(z));
    const xa = cx - wr - 8, xb = cx + wr + 8, y = WL + 4;
    for (let x = xa; x <= xb; x++) {
      const end = Math.min(x - xa, xb - x);
      const yy = end < 4 ? Math.max(k.h(x, z) + 1, y - (4 - end)) : y;
      k.box(x, yy, z - 2, x, yy, z + 2, M.PLANK);
      for (let yb = k.h(x, z - 2) + 1; yb < yy; yb++) if (end < 4) k.box(x, yb, z - 2, x, yb, z + 2, M.DIRT);
      if (end >= 2) { k.set(x, yy + 1, z - 3, x % 3 === 0 ? M.LOG : 0); k.set(x, yy + 1, z + 3, x % 3 === 0 ? M.LOG : 0); k.set(x, yy + 2, z - 3, M.LOG); k.set(x, yy + 2, z + 3, M.LOG); }
      if (x % 3 === 0 && end >= 2) { k.set(x, yy + 1, z - 3, M.LOG); k.set(x, yy + 1, z + 3, M.LOG); k.set(x, yy, z - 3, M.LOG); k.set(x, yy, z + 3, M.LOG); }
      if ((x - xa) % 6 === 3 && end >= 4) for (let yb = k.h(x, z) + 1; yb < yy; yb++) { k.set(x, yb, z - 2, M.LOG); k.set(x, yb, z + 2, M.LOG); }
    }
    lantern(xa + 2, y + 2, z - 3);
    lantern(xb - 2, y + 2, z + 3);
  };

  /** Deque entrando na água. */
  const dock = (s: { x: number; z: number; y: number; face: number }) => {
    k.newGrp();
    const cx = Math.round(riverX(s.z)), wr = Math.ceil(halfW(s.z));
    const xs = s.face < 0 ? s.x - 16 : s.x + 16, xe = s.face < 0 ? cx + Math.round(wr * 0.4) : cx - Math.round(wr * 0.4);
    const lo = Math.min(xs, xe), hi = Math.max(xs, xe);
    for (let x = lo; x <= hi; x++) {
      const gy = Math.max(WL + 1, k.h(x, s.z) + 1);
      k.box(x, gy, s.z - 1, x, gy, s.z + 1, M.PLANK);
      if (x % 4 === 0) for (let y = k.h(x, s.z) + 1; y < gy; y++) { k.set(x, y, s.z - 1, M.LOG); k.set(x, y, s.z + 1, M.LOG); }
    }
  };

  const sA = sites[0], sB = sites[1], sC = sites[2], sD = sites[3];
  cabin(sA, M.ROOF_RED, M.ROOF_RED2);
  sawmill(sB);
  cabin(sC, M.ROOF_TEAL, M.ROOF_TEAL2);
  cabin(sD, M.WOOD_DARK, M.PLANK);
  bridge(108);
  dock(sC);
  // fogueira apagada perto da cabana 1 (o fogo da caixa de ferramentas acende)
  {
    k.newGrp();
    const fx = sA.x + sA.face * 13, fz = sA.z + 9, fy = k.h(fx, fz);
    for (let a = 0; a < 12; a++) { const t = (a / 12) * 6.283; k.set(Math.round(fx + Math.cos(t) * 2.4), fy + 1, Math.round(fz + Math.sin(t) * 2.4), M.STONE); }
    k.box(fx - 1, fy + 1, fz, fx + 1, fy + 1, fz, M.LOG); k.box(fx, fy + 2, fz - 1, fx, fy + 2, fz + 1, M.LOG);
    for (const [dx, dz] of [[4, 0], [-4, 1]]) k.box(fx + dx, fy + 1, fz + dz - 1, fx + dx, fy + 1, fz + dz + 1, M.LOG);
  }

  // ---------- árvores ----------
  const nearSite = (x: number, z: number, pad: number) => sites.some((s) => Math.hypot(x - s.x, z - s.z) < s.r + pad);
  const treeOk = (m: number) => m === M.GRASS || m === M.GRASS2 || m === M.MOSS;
  const giants: [number, number][] = [];
  for (let tries = 0; giants.length < 7 && tries < 3000; tries++) {
    const x = 24 + (R() * (SX - 48)) | 0, z = 24 + (R() * (SZ - 48)) | 0;
    if (D[x + SX * z] < 26 || nearSite(x, z, 16) || Math.abs(z - 108) < 18) continue;
    if (giants.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 46)) continue;
    if (!k.free(x, z, 6, treeOk)) continue;
    if (k.h(x, z) + 80 > SY - 4) continue;
    giants.push([x, z]);
    k.giant(x, z, 0.92 + R() * 0.22);
  }
  let trees = 0;
  for (let tries = 0; trees < 150 && tries < 9000; tries++) {
    const x = 8 + (R() * (SX - 16)) | 0, z = 8 + (R() * (SZ - 16)) | 0;
    const dr = D[x + SX * z];
    if (dr < halfW(z) + 7 || nearSite(x, z, 6) || Math.abs(z - 108) < 7 && dr < 30) continue;
    if (giants.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 15)) continue;
    // clareiras: menos árvores onde o ruído é baixo
    if (noise2(x * 0.025, z * 0.025, 31) < 0.36 && R() < 0.8) continue;
    if (!k.free(x, z, 8, treeOk)) continue;
    trees++;
    const hy = k.h(x, z), kind = R();
    if (hy > 52 || kind < 0.3) k.pine(x, z, 0.8 + R() * 0.35);
    else if (kind < 0.55) k.birch(x, z, 0.85 + R() * 0.3);
    else if (kind < 0.68) k.oak(x, z, M.LEAF_AUTUMN, M.LEAF_A, 0.85 + R() * 0.25);
    else k.oak(x, z, M.LEAF_A, M.LEAF_B, 0.85 + R() * 0.35, kind > 0.93 ? M.APPLE : 0);
  }

  // ---------- troncos caídos, pedras e cogumelos ----------
  const fallen = (x: number, z: number, len: number, alongX: boolean) => {
    k.newGrp();
    for (let t = 0; t < len; t++) {
      const px = alongX ? x + t : x, pz = alongX ? z : z + t;
      const gy = k.h(px, pz) + 2;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        if (a * a + b * b > 1.6) continue;
        const qx = alongX ? px : px + a, qz = alongX ? pz + a : pz;
        k.set(qx, gy + b, qz, b === 1 && noise2(qx * 0.3, qz * 0.3, 6) > 0.45 ? M.MOSS : M.LOG);
      }
    }
  };
  const mushroom = (x: number, z: number, big: boolean) => {
    k.newGrp();
    const gy = k.h(x, z) + 1;
    const st = big ? 5 + ((R() * 4) | 0) : 1 + ((R() * 2) | 0), cr = big ? 4 + R() * 1.5 : 1.3;
    for (let y = gy; y < gy + st; y++) { k.set(x, y, z, M.STEM); if (big) { k.set(x + 1, y, z, M.STEM); k.set(x, y, z + 1, M.STEM); k.set(x + 1, y, z + 1, M.STEM); } }
    const c = big ? 0.5 : 0;
    for (let y = 0; y <= (big ? 3 : 1); y++) for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) {
      const r = Math.hypot(dx - c, dz - c), rr = cr * (1 - (y / (big ? 4.2 : 2.2)) ** 2);
      if (r <= rr) k.set(x + dx, gy + st + y, z + dz, M.MUSHROOM);
    }
  };
  for (let i = 0, tries = 0; i < 12 && tries < 600; tries++) {
    const x = 14 + (R() * (SX - 40)) | 0, z = 14 + (R() * (SZ - 40)) | 0;
    const along = R() < 0.5;
    if (D[x + SX * z] < halfW(z) + 6 || nearSite(x, z, 6)) continue;
    let ok = true;
    for (let t = 0; t < 14 && ok; t += 2) ok = k.free(along ? x + t : x, along ? z : z + t, 2, treeOk);
    if (!ok) continue;
    fallen(x, z, 10 + ((R() * 6) | 0), along);
    i++;
  }
  for (let i = 0; i < 26; i++) {
    const x = 10 + (R() * (SX - 20)) | 0, z = 10 + (R() * (SZ - 20)) | 0;
    if (nearSite(x, z, 4) || D[x + SX * z] < halfW(z) + 1) continue;
    const t = k.h(x, z);
    if (!k.get(x, t + 1, z)) k.rock(x, z, 2 + ((R() * 4) | 0), true);
  }
  // pedrinhas na beira do rio
  for (let i = 0; i < 40; i++) {
    const z = RZ0 + 6 + ((R() * (RZ1 - RZ0 - 12)) | 0), side = R() < 0.5 ? -1 : 1;
    const x = Math.round(riverX(z) + side * (halfW(z) + 1 + R() * 2));
    if (!k.get(x, k.h(x, z) + 1, z)) k.rock(x, z, 1 + ((R() * 2) | 0), R() < 0.5);
  }
  let mush = 0;
  for (let tries = 0; mush < 60 && tries < 4000; tries++) {
    const x = 8 + (R() * (SX - 16)) | 0, z = 8 + (R() * (SZ - 16)) | 0;
    const shade = giants.some(([gx, gz]) => Math.hypot(gx - x, gz - z) < 22) || noise2(x * 0.05, z * 0.05, 19) > 0.6;
    if (!shade || nearSite(x, z, 3)) continue;
    const big = mush < 5;
    if (!k.free(x, z, big ? 6 : 1, treeOk)) continue;
    mushroom(x, z, big);
    mush++;
  }

  k.plants(0.06);

  // ---------- bichinhos ----------
  const sw = (z: number) => Math.round(riverX(z));
  k.critters.push(
    { sp: 0, n: 5, box: [sA.x - 14, sA.z - 14, sA.x + 14, sA.z + 14], homeR: 18 },
    { sp: 2, n: 4, box: [20, 20, 110, 110], homeR: 26, tint: 0xcfae8c },
    { sp: 2, n: 3, box: [150, 120, 236, 236], homeR: 26, tint: 0xbfb6aa },
    { sp: 2, n: 3, box: [20, 150, 100, 236], homeR: 24 },
    { sp: 3, n: 1, box: [sw(50) - 3, 40, sw(50) + 3, 60], homeR: 14, water: true },
    { sp: 3, n: 1, box: [sw(160) - 3, 150, sw(160) + 3, 172], homeR: 14, water: true },
    { sp: 1, n: 4, box: [sC.x - 12, sC.z - 12, sC.x + 12, sC.z + 12], homeR: 18 },
  );

  return k.result([SX / 2 - 20, 100, SZ + 60], { center: [SX / 2, 44, SZ / 2] });
}
