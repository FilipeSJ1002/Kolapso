// Dimensões do mundo (em voxels). 1 voxel = 1 unidade no three.js.
export const SX = 256;
export const SY = 128;
export const SZ = 256;
export const N = SX * SY * SZ;
export const DZ = SX;
export const DY = SX * SZ;

// Chunks de malha
export const CS = 32;
export const CX = SX / CS;
export const CY = SY / CS;
export const CZ = SZ / CS;
export const NCHUNKS = CX * CY * CZ;

export const GRAVITY = 62;
export const MAX_DEBRIS = 28000;

export const idx = (x: number, y: number, z: number) => x + DZ * z + DY * y;
export const inBounds = (x: number, y: number, z: number) =>
  x >= 0 && y >= 0 && z >= 0 && x < SX && y < SY && z < SZ;
