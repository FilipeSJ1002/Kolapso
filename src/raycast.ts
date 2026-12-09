import type { World } from './world';

export interface Hit { x: number; y: number; z: number; nx: number; ny: number; nz: number; t: number; px: number; py: number; pz: number }

/** Percorre a grade de voxels (Amanatides–Woo) até achar um sólido. */
/** skip: material atravessado (o fantasma dos carros, quando a mira testa a lataria de verdade à parte). */
export function raycast(w: World, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, skip = 0): Hit | null {
  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const adx = Math.abs(dx) || 1e-9, ady = Math.abs(dy) || 1e-9, adz = Math.abs(dz) || 1e-9;
  let tMaxX = (sx > 0 ? x + 1 - ox : ox - x) / adx;
  let tMaxY = (sy > 0 ? y + 1 - oy : oy - y) / ady;
  let tMaxZ = (sz > 0 ? z + 1 - oz : oz - z) / adz;
  const tdx = 1 / adx, tdy = 1 / ady, tdz = 1 / adz;
  let nx = 0, ny = 0, nz = 0, t = 0;
  for (let i = 0; i < 2000; i++) {
    if (i > 0 && w.solid(x, y, z) && (!skip || w.get(x, y, z) !== skip)) {
      return { x, y, z, nx, ny, nz, t, px: ox + dx * t, py: oy + dy * t, pz: oz + dz * t };
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) { x += sx; t = tMaxX; tMaxX += tdx; nx = -sx; ny = 0; nz = 0; }
    else if (tMaxY < tMaxZ) { y += sy; t = tMaxY; tMaxY += tdy; nx = 0; ny = -sy; nz = 0; }
    else { z += sz; t = tMaxZ; tMaxZ += tdz; nx = 0; ny = 0; nz = -sz; }
    if (t > maxT) return null;
  }
  return null;
}
