import * as THREE from 'three';
import { OPAQUE, GLASSY, EMIT, WATERY, PAT, INVIS, voxelColor } from './materials';

/** Esfera de recorte direto da caixa (uma passada no array): o computeBoundingSphere do three faz duas, lentas. */
export function fastBounds(g: THREE.BufferGeometry) {
  const a = g.getAttribute('position').array as ArrayLike<number>;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < a.length; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2);
}

// Buffers crescentes para a malha
export class MeshBuf {
  pos: Int16Array; nrm: Int8Array; col: Uint8Array; emi: Uint8Array; mi: Uint8Array; idx: Uint32Array;
  quads = 0;
  constructor(q = 4096) {
    this.pos = new Int16Array(q * 12); this.nrm = new Int8Array(q * 12);
    this.col = new Uint8Array(q * 16); this.emi = new Uint8Array(q * 4); this.mi = new Uint8Array(q * 8); this.idx = new Uint32Array(q * 6);
  }
  reset() { this.quads = 0; }
  grow() {
    const q = (this.pos.length / 12) * 2;
    const g = <T extends Int16Array | Int8Array | Uint8Array | Uint32Array>(a: T, n: number): T => {
      const b = new (a.constructor as any)(n) as T; b.set(a as any); return b;
    };
    this.pos = g(this.pos, q * 12); this.nrm = g(this.nrm, q * 12);
    this.col = g(this.col, q * 16); this.emi = g(this.emi, q * 4); this.mi = g(this.mi, q * 8); this.idx = g(this.idx, q * 6);
  }
  toGeometry(): THREE.BufferGeometry | null {
    if (this.quads === 0) return null;
    const v = this.quads * 4;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, v * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, v * 3), 3, true));
    geo.setAttribute('col4', new THREE.BufferAttribute(this.col.slice(0, v * 4), 4, true));
    geo.setAttribute('emi', new THREE.BufferAttribute(this.emi.slice(0, v), 1, true));
    // padrão da textura + quinas expostas (+u, -u, +v, -v) para o chanfro
    geo.setAttribute('mi', new THREE.BufferAttribute(this.mi.slice(0, v * 2), 2, false));
    const ni = this.quads * 6;
    if (v < 65536) geo.setIndex(new THREE.BufferAttribute(Uint16Array.from(this.idx.subarray(0, ni)), 1));
    else geo.setIndex(new THREE.BufferAttribute(this.idx.slice(0, ni), 1));
    fastBounds(geo);
    return geo;
  }
}

// cantos de cada face (CCW visto de fora) e normais
const FACES: { n: number[]; c: number[][] }[] = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];
const AO_LEVELS = [0.42, 0.62, 0.8, 1.0];

const colTmp = new Uint8Array(3);

/**
 * Gera malha a partir de uma grade com borda de 1 voxel.
 * pm/pt: materiais/tint na grade acolchoada (px*py*pz), índice = x + px*(z + pz*y)
 * ox,oy,oz: coordenada do mundo da célula interna (0,0,0) — usada para variar a cor.
 */
export function meshPadded(
  pm: Uint8Array, pt: Uint8Array, px: number, py: number, pz: number,
  ox: number, oy: number, oz: number, out: MeshBuf, outGlass: MeshBuf, outWater: MeshBuf | null = null,
  ps: Uint8Array | null = null,
) {
  out.reset(); outGlass.reset(); outWater?.reset();
  const sx = 1, sz = px, sy = px * pz;
  const nOff = [sx, -sx, sy, -sy, sz, -sz];
  // offsets AO por face/vértice: [lado1, lado2, canto]
  const aoOff: number[][] = [];
  const strides = [sx, sy, sz];
  for (let f = 0; f < 6; f++) {
    const F = FACES[f];
    const axis = F.n[0] !== 0 ? 0 : F.n[1] !== 0 ? 1 : 2;
    const ua = (axis + 1) % 3, va = (axis + 2) % 3;
    const base = nOff[f];
    const arr: number[] = [];
    for (let v = 0; v < 4; v++) {
      const c = F.c[v];
      const su = (c[ua] ? 1 : -1) * strides[ua];
      const sv = (c[va] ? 1 : -1) * strides[va];
      arr.push(base + su, base + sv, base + su + sv);
    }
    aoOff.push(arr);
  }
  const vis = [0, 0, 0, 0, 0, 0];
  const ao = [0, 0, 0, 0];
  // vizinhos no plano da face (para saber se a quina é exposta): +u, -u, +v, -v
  const UV_AX = [[2, 1], [2, 1], [0, 2], [0, 2], [0, 1], [0, 1]];
  const edgeOff = UV_AX.map(([u, v]) => [strides[u], -strides[u], strides[v], -strides[v]]);

  for (let y = 1; y < py - 1; y++) {
    for (let z = 1; z < pz - 1; z++) {
      let i = 1 + px * (z + pz * y);
      for (let x = 1; x < px - 1; x++, i++) {
        const m = pm[i];
        if (m === 0 || INVIS[m]) continue;
        const opq = OPAQUE[m];
        let any = 0;
        for (let f = 0; f < 6; f++) {
          const nm = pm[i + nOff[f]];
          const v = nm === 0 || INVIS[nm] ? 1 : (opq && !OPAQUE[nm]) ? 1 : 0;
          vis[f] = v; any |= v;
        }
        if (!any) continue;
        const wx = ox + x - 1, wy = oy + y - 1, wz = oz + z - 1;
        const wat = WATERY[m];
        // água: quantos voxels de água tem embaixo (fundura, para escurecer o mar)
        let dep = 0;
        if (wat) { let j = i - sy; while (j >= 0 && dep < 21 && pm[j] === m) { dep++; j -= sy; } }
        voxelColor(m, wx, wy, wz, wat ? 0 : pt[i], colTmp, 0, ps && !wat ? ps[i] : 0);
        const e = EMIT[m] * 255;
        const buf = wat ? (outWater ?? outGlass) : GLASSY[m] ? outGlass : out;
        // água: os cantos de cima da superfície livre descem um pouquinho (no shader)
        const surf = wat && pm[i + sy] !== m ? 255 : 0;
        const pat = PAT[m];
        for (let f = 0; f < 6; f++) {
          if (!vis[f]) continue;
          const eo = edgeOff[f];
          const edges = (OPAQUE[pm[i + eo[0]]] ? 0 : 1) | (OPAQUE[pm[i + eo[1]]] ? 0 : 2) | (OPAQUE[pm[i + eo[2]]] ? 0 : 4) | (OPAQUE[pm[i + eo[3]]] ? 0 : 8);
          if (buf.quads * 12 + 12 > buf.pos.length) buf.grow();
          const F = FACES[f];
          const ao3 = aoOff[f];
          for (let v = 0; v < 4; v++) {
            if (wat) { ao[v] = 3; continue; }
            const s1 = OPAQUE[pm[i + ao3[v * 3]]], s2 = OPAQUE[pm[i + ao3[v * 3 + 1]]], c = OPAQUE[pm[i + ao3[v * 3 + 2]]];
            ao[v] = (s1 && s2) ? 0 : 3 - s1 - s2 - c;
          }
          const q = buf.quads;
          const vb = q * 4;
          for (let v = 0; v < 4; v++) {
            const c = F.c[v];
            const p3 = (vb + v) * 3;
            buf.pos[p3] = x - 1 + c[0]; buf.pos[p3 + 1] = y - 1 + c[1]; buf.pos[p3 + 2] = z - 1 + c[2];
            buf.nrm[p3] = F.n[0] * 127; buf.nrm[p3 + 1] = F.n[1] * 127; buf.nrm[p3 + 2] = F.n[2] * 127;
            const p4 = (vb + v) * 4;
            buf.col[p4] = colTmp[0]; buf.col[p4 + 1] = colTmp[1]; buf.col[p4 + 2] = colTmp[2];
            buf.col[p4 + 3] = wat ? Math.min(255, dep * 12) : AO_LEVELS[ao[v]] * 255;
            buf.emi[vb + v] = wat ? (c[1] ? surf : 0) : e;
            buf.mi[(vb + v) * 2] = pat; buf.mi[(vb + v) * 2 + 1] = edges;
          }
          const ib = q * 6;
          if (ao[0] + ao[2] > ao[1] + ao[3]) {
            buf.idx[ib] = vb; buf.idx[ib + 1] = vb + 1; buf.idx[ib + 2] = vb + 2;
            buf.idx[ib + 3] = vb; buf.idx[ib + 4] = vb + 2; buf.idx[ib + 5] = vb + 3;
          } else {
            buf.idx[ib] = vb + 1; buf.idx[ib + 1] = vb + 2; buf.idx[ib + 2] = vb + 3;
            buf.idx[ib + 3] = vb + 1; buf.idx[ib + 4] = vb + 3; buf.idx[ib + 5] = vb;
          }
          buf.quads++;
        }
      }
    }
  }
}
