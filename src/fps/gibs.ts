// Pedaços que se soltam do corpo (braço, perna, cabeça…): corpo rígido simples contra a grade de voxels.
import * as THREE from 'three';
import { bodyMat, type GibSpec } from './body';
import { P_BLOOD } from '../debris';
import type { Game } from '../game';

interface Gib {
  group: THREE.Group;
  p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3;
  samples: THREE.Vector3[];
  rad: number; mass: number; inertia: number;
  still: number; asleep: boolean;
  bleed: number; bleedT: number; age: number;
  geos: THREE.BufferGeometry[];
  thudCool: number;
}

const _v = new THREE.Vector3(), _r = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3(), _x = new THREE.Vector3();
const _q = new THREE.Quaternion();
const MAX = 40;

export class Gibs {
  list: Gib[] = [];
  constructor(public g: Game) {}

  spawn(spec: GibSpec) {
    if (!spec.pieces.length) return;
    // centro: média dos centros das peças
    const com = new THREE.Vector3();
    let wsum = 0;
    for (const pc of spec.pieces) {
      pc.geo.computeBoundingSphere();
      const bs = pc.geo.boundingSphere!;
      const c = bs.center.clone().applyMatrix4(pc.matrix);
      const wgt = Math.max(0.05, bs.radius);
      com.addScaledVector(c, wgt); wsum += wgt;
    }
    com.multiplyScalar(1 / wsum);
    const group = new THREE.Group();
    const inv = new THREE.Matrix4().makeTranslation(-com.x, -com.y, -com.z);
    const samples: THREE.Vector3[] = [];
    let rad = 0.2;
    for (const pc of spec.pieces) {
      const m = new THREE.Mesh(pc.geo, bodyMat);
      m.matrixAutoUpdate = false;
      m.matrix.multiplyMatrices(inv, pc.matrix);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
      pc.geo.computeBoundingBox();
      const bb = pc.geo.boundingBox!;
      for (let i = 0; i < 8; i++) {
        const s = new THREE.Vector3(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(m.matrix);
        // corpo arredondado: puxa os cantos um pouco para dentro
        samples.push(s.multiplyScalar(0.85));
        rad = Math.max(rad, s.length());
      }
      samples.push(bb.getCenter(new THREE.Vector3()).applyMatrix4(m.matrix));
    }
    group.position.copy(com);
    this.g.render.scene.add(group);
    const mass = Math.max(5, spec.cells);
    const gib: Gib = {
      group, p: com.clone(), v: new THREE.Vector3(spec.vx, spec.vy, spec.vz).addScaledVector(new THREE.Vector3(Math.random() - .5, Math.random(), Math.random() - .5), 2),
      q: new THREE.Quaternion(), w: new THREE.Vector3((Math.random() - .5) * 8, (Math.random() - .5) * 8, (Math.random() - .5) * 8),
      samples, rad, mass, inertia: mass * rad * rad * 0.4, still: 0, asleep: false,
      bleed: spec.bleed, bleedT: 2.5 + spec.bleed * 4, age: 0, geos: spec.pieces.map((p) => p.geo), thudCool: 0,
    };
    this.list.push(gib);
    while (this.list.length > MAX) this.remove(this.list[0]);
  }

  remove(gb: Gib) {
    gb.group.removeFromParent();
    for (const g of gb.geos) g.dispose();
    const i = this.list.indexOf(gb);
    if (i >= 0) this.list.splice(i, 1);
  }

  blast(cx: number, cy: number, cz: number, r: number, power: number) {
    for (const gb of this.list) {
      _v.copy(gb.p).sub(_t.set(cx, cy, cz));
      const d = _v.length() + 0.3;
      if (d > r * 2.5) continue;
      const f = power * (1 - d / (r * 2.5));
      gb.v.addScaledVector(_v.normalize(), f).y += f * 0.4;
      gb.w.x += (Math.random() - .5) * f; gb.w.z += (Math.random() - .5) * f;
      gb.asleep = false; gb.still = 0;
    }
  }

  update(dt: number) {
    const w = this.g.world;
    const h = Math.min(dt, 1 / 30) / 2;
    for (const gb of this.list) {
      gb.age += dt;
      gb.thudCool -= dt;
      // sangue do toco
      if (gb.bleedT > 0) {
        gb.bleedT -= dt;
        if (Math.random() < dt * (6 + gb.bleed * 30)) {
          const s = gb.samples[(Math.random() * gb.samples.length) | 0];
          _v.copy(s).applyQuaternion(gb.q).add(gb.p);
          this.g.debris.spawnRGB(_v.x, _v.y, _v.z, gb.v.x * 0.5 + (Math.random() - .5) * 2, gb.v.y * 0.5 + Math.random(), gb.v.z * 0.5 + (Math.random() - .5) * 2,
            0.3, 0.01, 0.015, 0.08 + Math.random() * 0.08, P_BLOOD);
        }
      }
      if (gb.asleep) continue;
      for (let s = 0; s < 2; s++) {
        gb.v.y -= 55 * h;
        gb.p.addScaledVector(gb.v, h);
        const wl = gb.w.length();
        if (wl > 1e-4) { _q.setFromAxisAngle(_x.copy(gb.w).multiplyScalar(1 / wl), wl * h); gb.q.premultiply(_q).normalize(); }
        // contatos
        let contacts = 0;
        for (const s0 of gb.samples) {
          _v.copy(s0).applyQuaternion(gb.q).add(gb.p);
          const vx = Math.floor(_v.x), vy = Math.floor(_v.y), vz = Math.floor(_v.z);
          if (!w.solid(vx, vy, vz)) continue;
          // normal: sai pelo lado livre mais perto (de preferência para cima)
          let best = 9, nx = 0, ny = 1, nz = 0;
          const tryN = (ax: number, ay: number, az: number, depth: number) => {
            if (depth < best && !w.solid(vx + ax, vy + ay, vz + az)) { best = depth; nx = ax; ny = ay; nz = az; }
          };
          tryN(0, 1, 0, (vy + 1 - _v.y) * 0.7);
          tryN(1, 0, 0, vx + 1 - _v.x); tryN(-1, 0, 0, _v.x - vx);
          tryN(0, 0, 1, vz + 1 - _v.z); tryN(0, 0, -1, _v.z - vz);
          tryN(0, -1, 0, _v.y - vy);
          if (best > 1.5) { best = vy + 1 - _v.y; nx = 0; ny = 1; nz = 0; }
          contacts++;
          _n.set(nx, ny, nz);
          gb.p.addScaledVector(_n, best * 0.6);
          _r.copy(_v).sub(gb.p);
          // velocidade no ponto
          const vp = _t.copy(gb.w).cross(_r).add(gb.v);
          const vn = vp.dot(_n);
          if (vn < 0) {
            if (vn < -9 && gb.thudCool <= 0) {
              gb.thudCool = 0.15;
              this.g.sfx.flesh?.(Math.min(1, -vn / 30), this.g.render.camera.position.distanceTo(gb.p));
            }
            const rn = _x.copy(_r).cross(_n);
            const j = -(1.25) * vn / (1 / gb.mass + rn.lengthSq() / gb.inertia);
            gb.v.addScaledVector(_n, j / gb.mass);
            gb.w.addScaledVector(rn, j / gb.inertia);
            // atrito
            const vt = vp.addScaledVector(_n, -vn);
            gb.v.addScaledVector(vt, -0.35);
            gb.w.multiplyScalar(0.92);
          }
        }
        if (contacts) { gb.v.multiplyScalar(0.985); }
        gb.w.multiplyScalar(0.995);
      }
      gb.group.position.copy(gb.p);
      gb.group.quaternion.copy(gb.q);
      if (gb.v.lengthSq() < 0.25 && gb.w.lengthSq() < 0.4) { gb.still += dt; if (gb.still > 0.7) gb.asleep = true; } else gb.still = 0;
      if (gb.p.y < -60) gb.asleep = true;
    }
  }

  clear() { while (this.list.length) this.remove(this.list[0]); }
}
