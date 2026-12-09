import * as THREE from 'three';

// Modelinhos feitos de voxels (bichos, caminhão): monta, arredonda e vira malha com cor por vértice.

export type Vox = Map<string, number>;
export const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

export function model() {
  const m: Vox = new Map();
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) m.set(key(x, y, z), c);
  };
  // arredonda as quinas de uma caixa (bordas verticais e beiradas de cima/baixo)
  const round = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const ex = x === x0 || x === x1, ez = z === z0 || z === z1, ey = y === y0 || y === y1;
      if ((ex && ez) || (ey && (ex || ez))) m.delete(key(x, y, z));
    }
  };
  const put = (x: number, y: number, z: number, c: number) => m.set(key(x, y, z), c);
  return { m, box, round, put };
}

const FACES: [number[], number[][]][] = [
  [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
  [[-1, 0, 0], [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]],
  [[0, 1, 0], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]],
  [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [[0, 0, 1], [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]]],
  [[0, 0, -1], [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
];

const _col = new THREE.Color();
/** Malha só com as faces visíveis; S = tamanho de um voxel do modelo; (ox,oy,oz) desloca a origem. */
export function meshVox(v: Vox, S: number, ox = 0, oy = 0, oz = 0) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  for (const [k, c] of v) {
    const [x, y, z] = k.split(',').map(Number);
    const j = 1 + (((Math.imul(x * 73856093 ^ y * 19349663 ^ z * 83492791, 2654435761) >>> 0) % 1000) / 1000 - 0.5) * 0.08;
    _col.setHex(c);
    for (const [n, cs] of FACES) {
      if (v.has(key(x + n[0], y + n[1], z + n[2]))) continue;
      const b = pos.length / 3;
      for (const q of cs) {
        pos.push((x + q[0] + ox) * S, (y + q[1] + oy) * S, (z + q[2] + oz) * S);
        nor.push(n[0], n[1], n[2]);
        col.push(_col.r * j, _col.g * j, _col.b * j);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
