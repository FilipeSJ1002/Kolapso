// Chuva: riscos finos caindo numa caixa que acompanha a câmera (as gotas que saem voltam pelo outro lado),
// inclinados pelo vento. Leve: só posições na CPU e um material de linha.
import * as THREE from 'three';
import { liteK } from './perf';

const BOX = 70, H = 60;
export class Rain {
  private n: number;
  private p: Float32Array; private v: Float32Array;
  private line: THREE.LineSegments;
  private geo: THREE.BufferGeometry;
  private wind = new THREE.Vector2(4, 2);
  on = 0;
  constructor(private scene: THREE.Scene, heavy: boolean) {
    this.n = Math.round((heavy ? 5200 : 3200) * Math.max(0.35, liteK()));
    this.p = new Float32Array(this.n * 3); this.v = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      this.p[i * 3] = (Math.random() - 0.5) * BOX; this.p[i * 3 + 1] = Math.random() * H; this.p[i * 3 + 2] = (Math.random() - 0.5) * BOX;
      this.v[i] = (heavy ? 62 : 48) * (0.8 + Math.random() * 0.4);
    }
    if (heavy) this.wind.set(11, 5);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.LineBasicMaterial({ color: 0xa9b8cc, transparent: true, opacity: heavy ? 0.42 : 0.34, depthWrite: false, fog: true });
    this.line = new THREE.LineSegments(this.geo, mat);
    this.line.frustumCulled = false;
    this.line.renderOrder = 5;
    scene.add(this.line);
    this.on = heavy ? 2 : 1;
  }
  update(dt: number, cam: THREE.Vector3) {
    const p = this.p, a = this.geo.attributes.position.array as Float32Array;
    const ox = cam.x - BOX / 2, oz = cam.z - BOX / 2, oy = cam.y - H * 0.45;
    const wx = this.wind.x, wz = this.wind.y;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3, vy = this.v[i];
      p[j + 1] -= vy * dt; p[j] += wx * dt; p[j + 2] += wz * dt;
      if (p[j + 1] < 0) { p[j + 1] += H; p[j] = Math.random() * BOX - BOX / 2; p[j + 2] = Math.random() * BOX - BOX / 2; }
      // a caixa é relativa à câmera: dá a volta nas bordas
      let x = (p[j] % BOX + BOX) % BOX, z = (p[j + 2] % BOX + BOX) % BOX;
      x += ox; z += oz;
      const y = oy + p[j + 1];
      const k = 0.022;
      const o = i * 6;
      a[o] = x; a[o + 1] = y; a[o + 2] = z;
      a[o + 3] = x - wx * k; a[o + 4] = y + vy * k; a[o + 5] = z - wz * k;
    }
    this.geo.attributes.position.needsUpdate = true;
  }
  dispose() { this.line.removeFromParent(); this.geo.dispose(); (this.line.material as THREE.Material).dispose(); }
}
