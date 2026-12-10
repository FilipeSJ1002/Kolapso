// Metrópole em volta do mapa (só de enfeite): as mesmas ruas a cada 80 blocos seguem até o horizonte,
// com quarteirões de prédios altos dos dois lados. A parte que se quebra continua sendo o centro.
import * as THREE from 'three';
import { SX, SZ } from '../config';

const STEP = 80, ROAD0 = 8, HALF = 11;  // eixos das ruas em 8 + 80k (iguais aos da cidade)

function windowTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = '#a9a6a0'; x.fillRect(0, 0, 64, 64);
  for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) {
    const lit = Math.random();
    x.fillStyle = lit > 0.9 ? '#e8d7a8' : lit > 0.5 ? '#2f3846' : '#46525f';
    x.fillRect(q * 16 + 3, r * 16 + 4, 10, 9);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}
function roadTex() {
  const c = document.createElement('canvas'); c.width = 160; c.height = 160;  // 1 px = 0.5 bloco
  const x = c.getContext('2d')!;
  x.fillStyle = '#7d7c78'; x.fillRect(0, 0, 160, 160);              // calçada
  x.fillStyle = '#2c2e33';
  x.fillRect(0, 0, 160, HALF * 2); x.fillRect(0, 160 - HALF * 2, 160, HALF * 2);
  x.fillRect(0, 0, HALF * 2, 160); x.fillRect(160 - HALF * 2, 0, HALF * 2, 160);
  x.fillStyle = '#c9b45a';
  for (let i = 30; i < 130; i += 12) { x.fillRect(i, 0, 6, 1); x.fillRect(i, 159, 6, 1); x.fillRect(0, i, 1, 6); x.fillRect(159, i, 1, 6); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Skyline {
  group = new THREE.Group();
  constructor(scene: THREE.Scene, groundY: number, seed = 3) {
    let s = seed;
    const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    // ---- chão com ruas (quatro faixas em volta do mapa) ----
    const rt = roadTex();
    const gm = new THREE.MeshStandardMaterial({ map: rt, roughness: 0.95 });
    const E = 1400;
    const strip = (x0: number, z0: number, x1: number, z1: number) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, groundY, (z0 + z1) / 2);
      const p = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - ROAD0 + STEP / 2) / STEP, (p.getZ(i) - ROAD0 + STEP / 2) / STEP);
      const m = new THREE.Mesh(g, gm); m.receiveShadow = false;
      this.group.add(m);
    };
    strip(-E, -E, SX + E, 0); strip(-E, SZ, SX + E, SZ + E); strip(-E, 0, 0, SZ); strip(SX, 0, SX + E, SZ);
    // ---- prédios ----
    const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    const tints = [[0.78, 0.82, 0.9], [0.9, 0.86, 0.78], [0.62, 0.7, 0.8], [0.85, 0.7, 0.6], [0.7, 0.75, 0.72], [0.95, 0.95, 0.95]];
    const box = (x0: number, z0: number, x1: number, z1: number, h: number, t: number[]) => {
      const y0 = groundY, y1 = groundY + h;
      const faces: [number[], number[], number[], number[], number, number][] = [
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], x1 - x0, h],
        [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], x1 - x0, h],
        [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], z1 - z0, h],
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], z1 - z0, h],
        [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 0],
      ];
      for (const [a, b, c, d, w, hh] of faces) {
        const n = pos.length / 3;
        pos.push(...a, ...b, ...c, ...d);
        const u = w / 10, v = hh / 10;  // janelas do tamanho das do centro
        uv.push(0, 0, u, 0, u, v, 0, v);
        const k = hh ? 1 : 0.55;      // teto escuro, sem janelas
        for (let i = 0; i < 4; i++) col.push(t[0] * k, t[1] * k, t[2] * k);
        idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    };
    const K = 9;
    for (let bx = -K; bx < K + 3; bx++) for (let bz = -K; bz < K + 3; bz++) {
      const x0 = ROAD0 + bx * STEP + HALF + 5, z0 = ROAD0 + bz * STEP + HALF + 5, size = STEP - 2 * (HALF + 5);
      // o centro é o mapa de verdade
      if (x0 + size > -4 && x0 < SX + 4 && z0 + size > -4 && z0 < SZ + 4) continue;
      const far = Math.hypot(x0 + size / 2 - SX / 2, z0 + size / 2 - SZ / 2);
      const tall = Math.max(0.35, 1.3 - far / 1100);
      // 1 a 4 prédios por quarteirão
      const split = R();
      const parts: [number, number, number, number][] = split < 0.3 ? [[0, 0, 1, 1]] : split < 0.65 ? [[0, 0, 0.5, 1], [0.5, 0, 1, 1]] : [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      for (const [a, b, c, d] of parts) {
        const g = 1.5;
        const X0 = x0 + a * size + g, X1 = x0 + c * size - g, Z0 = z0 + b * size + g, Z1 = z0 + d * size - g;
        const h = (25 + Math.pow(R(), 1.8) * 150) * tall;
        const t = tints[(R() * tints.length) | 0];
        box(X0, Z0, X1, Z1, h, t);
        // torre recuada em cima dos mais altos
        if (h > 90 && R() < 0.6) box(X0 + (X1 - X0) * 0.2, Z0 + (Z1 - Z0) * 0.2, X1 - (X1 - X0) * 0.2, Z1 - (Z1 - Z0) * 0.2, h + 10 + R() * 30, t);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const bm = new THREE.MeshStandardMaterial({ map: windowTex(), vertexColors: true, roughness: 0.6, metalness: 0.15 });
    const mesh = new THREE.Mesh(g, bm);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    scene.add(this.group);
  }
  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) { const mt = m.material as THREE.MeshStandardMaterial; mt.map?.dispose(); mt.dispose(); }
    });
  }
}
