// Replay da corrida com câmeras de transmissão.
// A corrida inteira é gravada (posição e giro de cada carro, 30 vezes por segundo, e as batidas fortes).
// - B: revê os últimos segundos em câmera lenta.
// - No fim: os melhores lances (as maiores pancadas e capotagens), um atrás do outro.
// As câmeras: na beira da pista (troca para a próxima quando o carro passa, com zoom), helicóptero
// girando em volta, e a câmera baixa colada atrás do carro. O mundo fica como está agora (o replay
// mostra os carros; os buracos e destroços já estão lá).
import * as THREE from 'three';
import type { Car } from './vehicles';
import type { Circuit } from './circuit';
import type { World } from './world';

/** algo no caminho entre a câmera e o carro? (muro, árvore, poste) */
function blocked(w: World, a: THREE.Vector3, b: THREE.Vector3) {
  const d = a.distanceTo(b), n = Math.ceil(d / 0.8);
  for (let i = 2; i < n - 3; i++) {
    const t = i / n;
    if (w.solid(Math.floor(a.x + (b.x - a.x) * t), Math.floor(a.y + (b.y - a.y) * t), Math.floor(a.z + (b.z - a.z) * t))) return true;
  }
  return false;
}
/** lugar para a câmera fixa perto de s: tenta os dois lados e alturas até enxergar o carro */
function post(C: Circuit, w: World, s: number, tgt: THREE.Vector3, out: THREE.Vector3, first: 1 | -1) {
  const tries: [number, number, number][] = [[first, 7, 5], [-first as 1 | -1, 7, 5], [first, 6, 11], [-first as 1 | -1, 6, 11], [first, 4, 18], [-first as 1 | -1, 4, 18], [first, 2, 28]];
  for (const [side, off, h] of tries) {
    C.point(s, side * (C.hw + off), _p);
    out.set(_p[0], C.gy + h, _p[1]);
    if (!blocked(w, out, tgt)) return;
  }
}

const HZ = 30;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _p = [0, 0, 0, 0];

export interface RecEvent { t: number; car: number; v: number; kind: 'crash' | 'flip' | 'boom' }

export class RaceRec {
  /** quadros: para cada um, 7 números por carro (pos + quat) */
  frames: Float32Array[] = [];
  events: RecEvent[] = [];
  private acc = 0;
  t = 0;
  constructor(public cars: Car[]) {}

  tick(dt: number) {
    this.t += dt;
    this.acc += dt;
    if (this.acc < 1 / HZ) return;
    this.acc -= 1 / HZ;
    if (this.frames.length > HZ * 60 * 12) return;   // no máximo 12 minutos
    const f = new Float32Array(this.cars.length * 8);
    this.cars.forEach((c, i) => {
      const o = i * 8;
      f[o] = c.pos.x; f[o + 1] = c.pos.y; f[o + 2] = c.pos.z;
      f[o + 3] = c.quat.x; f[o + 4] = c.quat.y; f[o + 5] = c.quat.z; f[o + 6] = c.quat.w;
      f[o + 7] = c.dead ? 0 : 1;
    });
    this.frames.push(f);
  }

  /** marca um lance (junta pancadas seguidas do mesmo carro) */
  mark(car: Car, v: number, kind: RecEvent['kind']) {
    const i = this.cars.indexOf(car);
    if (i < 0) return;
    const last = this.events.find((e) => e.car === i && this.t - e.t < 2.5);
    if (last) {
      if (kind !== last.kind && kind !== 'crash') { last.v += 10; last.kind = kind; }
      else last.v = Math.max(last.v, kind === 'crash' ? v : v + 10);
      last.t = Math.min(last.t, this.t);
      return;
    }
    this.events.push({ t: this.t, car: i, v: kind === 'crash' ? v : v + 10, kind });
  }

  /** os melhores lances (sem repetir o mesmo momento) */
  best(n: number) {
    const out: RecEvent[] = [];
    for (const e of this.events.slice().sort((a, b) => b.v - a.v)) {
      if (out.length >= n) break;
      if (out.some((o) => Math.abs(o.t - e.t) < 5)) continue;
      out.push(e);
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /** pose do carro i no tempo t (interpolada); false se ainda não existia ou já tinha sumido */
  pose(i: number, t: number, pos: THREE.Vector3, quat: THREE.Quaternion) {
    const F = this.frames, k = t * HZ, a = Math.max(0, Math.min(F.length - 1, Math.floor(k))), b = Math.min(F.length - 1, a + 1), f = Math.max(0, Math.min(1, k - a));
    if (!F.length) return false;
    const A = F[a], B = F[b], o = i * 8;
    if (!A[o + 7]) return false;
    pos.set(A[o] + (B[o] - A[o]) * f, A[o + 1] + (B[o + 1] - A[o + 1]) * f, A[o + 2] + (B[o + 2] - A[o + 2]) * f);
    quat.set(A[o + 3], A[o + 4], A[o + 5], A[o + 6]);
    _q.set(B[o + 3], B[o + 4], B[o + 5], B[o + 6]);
    quat.slerp(_q, f);
    return true;
  }
  get dur() { return this.frames.length / HZ; }
}

interface Shot { t0: number; t1: number; car: number; cam: 'side' | 'heli' | 'low' | 'tower'; speed: number; title: string }

/** toca o replay: mexe nos carros (só no visual) e na câmera; devolve false quando acabou */
export class Replay {
  shots: Shot[] = [];
  private si = 0;
  t = 0;
  private post = -1;
  private orbit = Math.random() * 6;
  private fov = 50;
  private camPos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private hold: { pos: THREE.Vector3; quat: THREE.Quaternion }[];
  private chk = 0;

  constructor(public rec: RaceRec, public C: Circuit, public w: World, public cam: THREE.PerspectiveCamera, shots: Omit<Shot, 'cam'>[], start?: Shot['cam']) {
    // guarda onde os carros estão agora (o replay é só visual: depois volta tudo)
    this.hold = rec.cars.map((c) => ({ pos: c.root.position.clone(), quat: c.root.quaternion.clone() }));
    const cams: Shot['cam'][] = ['side', 'heli', 'low', 'tower'];
    let ci = start ? cams.indexOf(start) : 0;
    this.shots = shots.map((s) => ({ ...s, cam: cams[ci++ % cams.length] }));
    this.t = this.shots[0]?.t0 ?? 0;
    this.fov = cam.fov;
  }

  get shot() { return this.shots[this.si]; }

  update(dt: number) {
    const s = this.shots[this.si];
    if (!s) return false;
    this.t += dt * s.speed;
    if (this.t >= s.t1) {
      this.si++;
      const n = this.shots[this.si];
      if (!n) return false;
      this.t = n.t0; this.post = -1;
    }
    const sh = this.shots[this.si];
    // carros no lugar do replay
    this.rec.cars.forEach((c, i) => {
      if (this.rec.pose(i, this.t, _a, _q)) { c.root.visible = true; c.root.position.copy(_a); c.root.quaternion.copy(_q); }
      else c.root.visible = false;
    });
    this.camera(sh, dt);
    return true;
  }

  private camera(s: Shot, dt: number) {
    const cam = this.cam, C = this.C;
    if (!this.rec.pose(s.car, this.t, _a, _q)) { this.rec.pose(s.car, Math.max(0, this.t - 0.5), _a, _q); }
    const tgt = _a;
    const loc = C.locate(tgt.x, tgt.z);
    this.look.lerp(tgt, this.post < 0 ? 1 : Math.min(1, dt * 8));
    let fov = 50;
    if (s.cam === 'side' || s.cam === 'tower') {
      // câmeras fixas na beira da pista a cada 45 unidades; troca quando o carro passa da metade
      const step = 45;
      const k = Math.round(loc.s / step + 0.35);
      this.chk -= dt;
      if (k !== this.post || (this.chk <= 0 && blocked(this.w, this.camPos, tgt))) {
        if (k !== this.post) this.look.copy(tgt);
        this.post = k; this.chk = 0.4;
        post(C, this.w, k * step, tgt, this.camPos, s.cam === 'tower' ? -1 : 1);
        if (s.cam === 'tower') this.camPos.y += 8;
      }
      cam.position.copy(this.camPos);
      // zoom de transmissão: o carro fica do mesmo tamanho na tela
      const d = this.camPos.distanceTo(tgt);
      fov = Math.max(10, Math.min(55, 2 * Math.atan(9 / Math.max(1, d)) * 180 / Math.PI));
    } else if (s.cam === 'heli') {
      this.orbit += dt * 0.25;
      _b.set(Math.cos(this.orbit) * 26, 34, Math.sin(this.orbit) * 26).add(tgt);
      if (this.post < 0) { this.camPos.copy(_b); this.post = 0; }
      this.camPos.lerp(_b, Math.min(1, dt * 2));
      cam.position.copy(this.camPos);
      fov = 38;
    } else {
      // baixa, atrás e um pouco de lado, olhando o carro
      _b.set(-7, 1.2, 2.5).applyQuaternion(_q);
      const head = _b.clone();
      head.y = 0; head.normalize().multiplyScalar(-7); head.y = 1.3;
      _b.copy(tgt).add(head.applyAxisAngle(THREE.Object3D.DEFAULT_UP, 0.35));
      if (this.post < 0) { this.camPos.copy(_b); this.post = 0; }
      this.camPos.lerp(_b, Math.min(1, dt * 5));
      cam.position.copy(this.camPos);
      fov = 62;
    }
    this.fov += (fov - this.fov) * Math.min(1, dt * 4);
    cam.fov = this.fov; cam.updateProjectionMatrix();
    _m.lookAt(cam.position, this.look, THREE.Object3D.DEFAULT_UP);
    cam.quaternion.setFromRotationMatrix(_m);
    cam.updateMatrixWorld();
  }

  /** volta tudo como estava (carros no lugar de verdade, câmera do jogo) */
  end(fov: number) {
    this.rec.cars.forEach((c, i) => {
      if (c.dead) return;
      c.root.visible = true;
      c.root.position.copy(c.pos); c.root.quaternion.copy(c.quat);
      void this.hold[i];
    });
    this.cam.fov = fov; this.cam.updateProjectionMatrix();
  }
}

/** câmera de TV ao vivo (tecla C): mesma lógica do replay, seguindo um carro em tempo real */
export class LiveTV {
  private post = -1; private camPos = new THREE.Vector3(); private look = new THREE.Vector3(); private fov = 50;
  private kind: 'side' | 'heli' = 'side'; private kt = 0; private orbit = 0;
  private chk = 0;
  constructor(public C: Circuit, public w: World, public cam: THREE.PerspectiveCamera) {}
  update(car: Car, dt: number) {
    const C = this.C, tgt = car.pos, cam = this.cam;
    this.kt += dt;
    if (this.kt > 9) { this.kt = 0; this.kind = this.kind === 'side' ? 'heli' : 'side'; this.post = -1; }
    const loc = C.locate(tgt.x, tgt.z);
    let fov = 45;
    if (this.kind === 'side') {
      const step = 45, k = Math.round(loc.s / step + 0.35);
      this.chk -= dt;
      if (k !== this.post || (this.chk <= 0 && blocked(this.w, this.camPos, tgt))) { if (k !== this.post) this.look.copy(tgt); this.post = k; this.chk = 0.4; post(C, this.w, k * step, tgt, this.camPos, 1); }
      fov = Math.max(10, Math.min(55, 2 * Math.atan(9 / Math.max(1, this.camPos.distanceTo(tgt))) * 180 / Math.PI));
    } else {
      this.orbit += dt * 0.2;
      _b.set(Math.cos(this.orbit) * 26, 34, Math.sin(this.orbit) * 26).add(tgt);
      if (this.post < 0) { this.camPos.copy(_b); this.post = 0; this.look.copy(tgt); }
      this.camPos.lerp(_b, Math.min(1, dt * 2));
    }
    this.look.lerp(tgt, Math.min(1, dt * 8));
    this.fov += (fov - this.fov) * Math.min(1, dt * 4);
    cam.position.copy(this.camPos);
    cam.fov = this.fov; cam.updateProjectionMatrix();
    _m.lookAt(cam.position, this.look, THREE.Object3D.DEFAULT_UP);
    cam.quaternion.setFromRotationMatrix(_m);
    cam.updateMatrixWorld();
  }
  reset() { this.post = -1; this.kt = 0; }
}
