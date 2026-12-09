// Esqueleto: pose procedural dos vivos (andar, agachar, mirar, recarregar, se curar) com IK de dois ossos,
// e ragdoll (Verlet) dos mortos. Os dois só produzem os 16 pontos; o Body transforma em partes.
import * as THREE from 'three';
import { Body, P, NP, REST, S } from './body';
import type { World } from '../world';

export const L_UARM = 1.2, L_FARM = 1.1, L_THIGH = 1.4, L_SHIN = 1.3;

export interface PoseIn {
  x: number; y: number; z: number; yaw: number; pitch: number;
  vx: number; vz: number; grounded: boolean;
  crouch: number;
  /** 0 em pé, 1 ajoelhado, 2 sentado no chão */
  stance: number;
  /** 0 mãos livres, 1 arma longa, 2 pistola */
  hold: number;
  aim: number;
  reload: number;
  throwT: number;
  lean: number;
  limp: number;
  armL: number; armR: number;
  heal: THREE.Vector3 | null;
  healArm: number;
  sprint: number;
  dt: number;
}

export function poseIn(): PoseIn {
  return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, grounded: true, crouch: 0, stance: 0, hold: 1, aim: 0, reload: -1, throwT: -1, lean: 0, limp: 0, armL: 1, armR: 1, heal: null, healArm: -1, sprint: 0, dt: 0 };
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _eu = new THREE.Euler();

/** IK de dois ossos: acha o cotovelo/joelho. Escreve mid e end (a ponta pode ficar mais perto do que o alvo). */
export function ik2(root: THREE.Vector3, tgt: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3) {
  const d = _a.subVectors(tgt, root);
  let dist = d.length();
  if (dist < 1e-4) { d.copy(pole); dist = 1e-4; }
  const dn = d.normalize();
  dist = Math.max(Math.abs(l1 - l2) + 0.02, Math.min(l1 + l2 - 0.002, dist));
  end.copy(root).addScaledVector(dn, dist);
  const ca = Math.max(-1, Math.min(1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist)));
  const pp = _b.copy(pole).addScaledVector(dn, -pole.dot(dn));
  if (pp.lengthSq() < 1e-6) pp.set(dn.y, -dn.x, 0.3);
  pp.normalize();
  mid.copy(root).addScaledVector(dn, l1 * ca).addScaledVector(pp, l1 * Math.sqrt(1 - ca * ca));
}

const sm = (cur: number, to: number, k: number, dt: number) => cur + (to - cur) * (1 - Math.exp(-k * dt));

/** Pose procedural de um soldado vivo. */
export class Rig {
  phase = Math.random() * 6.28;
  cr = 0; kn = 0; si = 0; aimS = 0; sprS = 0; airS = 0; holdS = 1;
  flP = 0; flY = 0; flVP = 0; flVY = 0;
  prev = new Float32Array(NP * 3);
  hasPrev = false;
  gunMat = new THREE.Matrix4();
  gunVisible = true;
  /** posição (mundo) dos olhos */
  eye = new THREE.Vector3();
  private loc = new Float32Array(NP * 3);
  stepped = 0; // passo novo neste frame (para o som)

  flinch(p: number, y: number) { this.flVP += p; this.flVY += y; }

  update(b: Body, s: PoseIn) {
    const dt = Math.min(0.05, s.dt);
    this.prev.set(b.pts); this.hasPrev = true;
    this.cr = sm(this.cr, s.crouch, 10, dt);
    this.kn = sm(this.kn, s.stance === 1 ? 1 : 0, 5, dt);
    this.si = sm(this.si, s.stance === 2 ? 1 : 0, 4, dt);
    this.aimS = sm(this.aimS, s.aim, 12, dt);
    this.sprS = sm(this.sprS, s.sprint, 6, dt);
    this.airS = sm(this.airS, s.grounded ? 0 : 1, 8, dt);
    // tremida de quem levou tiro (mola)
    this.flVP -= (this.flP * 90 + this.flVP * 12) * dt; this.flP += this.flVP * dt;
    this.flVY -= (this.flY * 90 + this.flVY * 12) * dt; this.flY += this.flVY * dt;

    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    // velocidade no espaço do corpo
    const lvx = s.vx * cy - s.vz * sy, lvz = s.vx * sy + s.vz * cy;
    const speed = s.grounded ? Math.hypot(lvx, lvz) : 0;
    const stepLen = 1.6 + speed * 0.2;
    const old = this.phase;
    this.phase += dt * Math.PI * speed / stepLen * (1 - this.kn) * (1 - this.si);
    this.stepped = Math.floor(old / Math.PI) !== Math.floor(this.phase / Math.PI) ? 1 : 0;
    const amp = Math.min(1, speed / 3) * (1 - this.kn) * (1 - this.si);
    const mdx = speed > 0.01 ? lvx / speed : 0, mdz = speed > 0.01 ? lvz / speed : -1;
    const L = this.loc;
    const put = (k: number, x: number, y: number, z: number) => { L[k * 3] = x; L[k * 3 + 1] = y; L[k * 3 + 2] = z; };
    const get = (k: number, v: THREE.Vector3) => v.set(L[k * 3], L[k * 3 + 1], L[k * 3 + 2]);

    // ---- quadril ----
    const badPh = this.phase + (s.limp > 0 ? Math.PI : 0);
    let bob = -Math.abs(Math.sin(this.phase)) * 0.1 * amp - Math.max(0, -Math.sin(badPh)) * Math.abs(s.limp) * 0.28 * amp;
    const standH = 3.12 - this.cr * 1.2;
    let rootH = standH * (1 - this.kn) + 1.78 * this.kn;
    rootH = rootH * (1 - this.si) + 0.78 * this.si + bob * (1 - this.si);
    if (!s.grounded) rootH -= 0.25 * this.airS;
    const leanX = s.lean * 0.35;
    put(P.ROOT, leanX * 0.4, rootH, 0.05 * this.cr);
    put(P.HIPL, leanX * 0.4 - 0.3, rootH - 0.2, 0.05 * this.cr);
    put(P.HIPR, leanX * 0.4 + 0.3, rootH - 0.2, 0.05 * this.cr);
    put(P.WAIST, leanX * 0.45, rootH + 0.3, 0.05 * this.cr);

    // ---- tronco e cabeça ----
    let tp = Math.max(-0.45, Math.min(0.5, s.pitch * 0.35)) - 0.28 * this.sprS - 0.22 * this.cr - 0.25 * this.kn - 0.35 * this.si + this.flP;
    if (s.heal) tp -= 0.25;
    const roll = -s.lean * 0.22;
    _eu.set(tp, this.flY, roll, 'ZYX');
    _q.setFromEuler(_eu);
    const W = get(P.WAIST, new THREE.Vector3());
    const neck = _d.set(0, 1.5, 0).applyQuaternion(_q).add(W);
    put(P.NECK, neck.x, neck.y, neck.z);
    const shl = _d.set(-0.75, 1.3, 0).applyQuaternion(_q).add(W); put(P.SHL, shl.x, shl.y, shl.z);
    const shr = _d.set(0.75, 1.3, 0).applyQuaternion(_q).add(W); put(P.SHR, shr.x, shr.y, shr.z);
    const hp = s.heal ? -0.5 : s.pitch - tp;
    _eu.set(tp + Math.max(-0.9, Math.min(0.9, hp)), this.flY, roll, 'ZYX');
    _q2.setFromEuler(_eu);
    const head = _d.set(0, 0.5, 0).applyQuaternion(_q2).add(get(P.NECK, _e));
    put(P.HEAD, head.x, head.y, head.z);
    // olhos (para câmera de terceira pessoa / mira dos bots)
    const eyeL = _d.set(0, 0.5, -0.3).applyQuaternion(_q2).add(get(P.NECK, _e));
    this.eye.set(s.x + eyeL.x * cy + eyeL.z * sy, s.y + eyeL.y, s.z - eyeL.x * sy + eyeL.z * cy);

    // ---- pernas ----
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const ph = this.phase + i * Math.PI;
      const limpK = (s.limp < 0 && i === 0) || (s.limp > 0 && i === 1) ? Math.abs(s.limp) : 0;
      const a = amp * (1 - limpK * 0.5);
      const fo = -Math.cos(ph) * stepLen * 0.5 * a;
      const lift = Math.max(0, Math.sin(ph)) * (0.32 + speed * 0.025) * a * (1 - limpK * 0.7);
      let fx = side * 0.33 + mdx * fo + side * 0.12 * this.cr, fy = lift, fz = mdz * fo + (i ? 0.35 : -0.45) * this.cr;
      // no ar: pernas encolhidas
      fy += 0.5 * this.airS; fz += 0.25 * this.airS;
      // ajoelhado: pé esquerdo na frente, joelho direito no chão
      if (this.kn > 0.001) {
        const kx = side * 0.38, ky = 0, kz = i ? 1.25 : -0.95;
        fx += (kx - fx) * this.kn; fy += (ky - fy) * this.kn; fz += (kz - fz) * this.kn;
      }
      if (this.si > 0.001) {
        const kx = side * 0.5, ky = 0, kz = -2.35;
        fx += (kx - fx) * this.si; fy += (ky - fy) * this.si; fz += (kz - fz) * this.si;
      }
      const hip = get(i ? P.HIPR : P.HIPL, _c);
      const tgt = _e.set(fx, fy + 0.3, fz);
      const pole = _b.set(side * 0.15, 0.15 + this.si * 1.2 + this.kn * 0.2, -1);
      const mid = new THREE.Vector3(), end = new THREE.Vector3();
      ik2(hip.clone(), tgt.clone(), L_THIGH, L_SHIN, pole.clone(), mid, end);
      put(i ? P.KNR : P.KNL, mid.x, mid.y, mid.z);
      put(i ? P.ANKR : P.ANKL, end.x, end.y, end.z);
    }

    // ---- braços e arma ----
    const pitchG = s.pitch - (1 - this.aimS) * 0.55 * (s.hold === 1 ? 1 : 0.6) - this.sprS * 0.5;
    _eu.set(pitchG, this.flY * 0.5 + this.sprS * 0.6 * (s.hold === 1 ? 1 : 0), 0, 'YXZ');
    _q2.setFromEuler(_eu); // rotação da arma no espaço do corpo
    const gun = new THREE.Vector3();
    const handR = new THREE.Vector3(), handL = new THREE.Vector3();
    const SHR = get(P.SHR, new THREE.Vector3()), SHL = get(P.SHL, new THREE.Vector3());
    this.gunVisible = s.hold > 0;
    if (s.hold === 1) {
      const ads = _d.set(-0.42, -0.02, -0.85), low = _e.set(-0.3, -0.5, -0.7);
      gun.copy(low).lerp(ads, this.aimS).applyQuaternion(_q2).add(SHR);
      handR.copy(gun);
      handL.set(0, 0.06, -1.05).applyQuaternion(_q2).add(gun);
    } else if (s.hold === 2) {
      const chest = get(P.NECK, new THREE.Vector3()).lerp(W, 0.35);
      const ads = _d.set(0.12, 0.12, -1.55), low = _e.set(0.18, -0.55, -1.05);
      gun.copy(low).lerp(ads, this.aimS).applyQuaternion(_q2).add(chest);
      handR.copy(gun);
      handL.set(-0.08, -0.08, 0.06).applyQuaternion(_q2).add(gun);
    } else {
      handR.set(0.55, rootH - 0.6, -0.15);
      handL.set(-0.55, rootH - 0.6, -0.15);
      gun.copy(handR);
    }
    // recarregar: mão esquerda vai ao pente, ao colete e volta
    if (s.reload >= 0 && s.hold) {
      const magWell = new THREE.Vector3(0, -0.55, -0.35).applyQuaternion(_q2).add(gun);
      const pouch = new THREE.Vector3(-0.2, 1.0, -0.55).applyQuaternion(_q).add(W);
      const r = s.reload;
      const from = r < 0.25 ? handL.clone() : r < 0.5 ? magWell : r < 0.75 ? pouch : magWell;
      const to = r < 0.25 ? magWell : r < 0.5 ? pouch : r < 0.75 ? magWell : handL.clone();
      const k = (r % 0.25) / 0.25, e = k * k * (3 - 2 * k);
      handL.copy(from).lerp(to, e);
    }
    // arremesso de granada: mão direita para trás e para a frente
    if (s.throwT >= 0) {
      const t = s.throwT;
      const back = new THREE.Vector3(0.2, 0.55, 0.65).add(SHR);
      const fwd = new THREE.Vector3(0, 0.35, -1.9).applyQuaternion(_q2).add(SHR);
      handR.copy(t < 0.55 ? handR.clone().lerp(back, Math.min(1, t / 0.4)) : back.lerp(fwd, Math.min(1, (t - 0.55) / 0.2)));
    }
    // cura: mãos na ferida
    if (s.heal) {
      const hl = _e.copy(s.heal).sub(_d.set(s.x, s.y, s.z));
      // mundo → corpo
      const lx = hl.x * cy - hl.z * sy, lz = hl.x * sy + hl.z * cy;
      const wound = new THREE.Vector3(lx, hl.y, lz);
      const wob = Math.sin(performance.now() / 160) * 0.04;
      if (s.healArm !== 0) handL.copy(wound).add(_d.set(-0.18, 0.05 + wob, -0.12));
      if (s.healArm !== 1) handR.copy(wound).add(_d.set(0.18, 0.08 - wob, -0.12));
      if (s.healArm === 0) handL.set(-0.6, rootH - 0.5, 0.1);
      if (s.healArm === 1) handR.set(0.6, rootH - 0.5, 0.1);
      this.gunVisible = false;
    }
    // braço fraco: mão cai
    if (s.armL < 0.4) handL.set(-0.65, rootH - 0.55 + Math.sin(this.phase) * 0.05, 0.05);
    if (s.armR < 0.4) handR.set(0.65, rootH - 0.55, 0.05);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const sh = i ? SHR : SHL, hand = i ? handR : handL;
      const mid = new THREE.Vector3(), end = new THREE.Vector3();
      ik2(sh, hand, L_UARM, L_FARM, _b.set(side * 0.7, -1, 0.55), mid, end);
      put(i ? P.ELR : P.ELL, mid.x, mid.y, mid.z);
      put(i ? P.HANDR : P.HANDL, end.x, end.y, end.z);
    }

    // ---- corpo → mundo ----
    const out = b.pts;
    for (let k = 0; k < NP; k++) {
      const x = L[k * 3], y = L[k * 3 + 1], z = L[k * 3 + 2];
      out[k * 3] = s.x + x * cy + z * sy; out[k * 3 + 1] = s.y + y; out[k * 3 + 2] = s.z - x * sy + z * cy;
    }
    b.applyPose(_a.set(cy, 0, -sy));
    // matriz da arma em terceira pessoa (origem no punho)
    _q.setFromAxisAngle(_b.set(0, 1, 0), s.yaw).multiply(_q2);
    const gw = _c.set(s.x + gun.x * cy + gun.z * sy, s.y + gun.y, s.z - gun.x * sy + gun.z * cy);
    this.gunMat.compose(gw, _q, _d.set(1, 1, 1));
  }
}

// ---------- ragdoll ----------
const STICKS: [number, number, number][] = [];
function stick(a: number, b: number, k = 1) {
  STICKS.push([a, b, k]);
}
stick(P.SHL, P.ELL); stick(P.ELL, P.HANDL); stick(P.SHR, P.ELR); stick(P.ELR, P.HANDR);
stick(P.HIPL, P.KNL); stick(P.KNL, P.ANKL); stick(P.HIPR, P.KNR); stick(P.KNR, P.ANKR);
stick(P.ROOT, P.WAIST); stick(P.WAIST, P.NECK); stick(P.NECK, P.HEAD); stick(P.SHL, P.SHR); stick(P.HIPL, P.HIPR);
stick(P.SHL, P.NECK); stick(P.SHR, P.NECK); stick(P.SHL, P.WAIST); stick(P.SHR, P.WAIST);
stick(P.HIPL, P.ROOT); stick(P.HIPR, P.ROOT); stick(P.HIPL, P.WAIST); stick(P.HIPR, P.WAIST);
stick(P.SHL, P.HIPL); stick(P.SHR, P.HIPR); stick(P.SHL, P.HIPR, 0.6); stick(P.SHR, P.HIPL, 0.6); stick(P.ROOT, P.NECK);
stick(P.HEAD, P.SHL, 0.35); stick(P.HEAD, P.SHR, 0.35);
const LEN = STICKS.map(([a, b]) => Math.hypot(REST[a * 3] - REST[b * 3], REST[a * 3 + 1] - REST[b * 3 + 1], REST[a * 3 + 2] - REST[b * 3 + 2]) * S);
const RAD = new Float32Array(NP);
RAD.fill(0.22);
RAD[P.ROOT] = 0.42; RAD[P.WAIST] = 0.42; RAD[P.NECK] = 0.26; RAD[P.HEAD] = 0.36; RAD[P.SHL] = RAD[P.SHR] = 0.3; RAD[P.HIPL] = RAD[P.HIPR] = 0.3;

export class Ragdoll {
  p = new Float32Array(NP * 3);
  q = new Float32Array(NP * 3);
  still = 0;
  asleep = false;
  ground = 0;
  /** tamanho do corpo (herói gigante) */
  sc = 1;
  constructor(b: Body, prev: Float32Array | null, dt: number) {
    this.sc = b.scale;
    this.p.set(b.pts);
    if (prev) this.q.set(prev); else this.q.set(b.pts);
    // velocidade do último frame (limitada)
    const k = dt > 0 ? Math.min(1, (1 / 60) / dt) : 1;
    for (let i = 0; i < NP * 3; i++) this.q[i] = this.p[i] - (this.p[i] - this.q[i]) * k;
  }
  /** Empurra um ponto (velocidade em unidades/s). */
  push(k: number, vx: number, vy: number, vz: number, dt = 1 / 60) {
    this.q[k * 3] -= vx * dt; this.q[k * 3 + 1] -= vy * dt; this.q[k * 3 + 2] -= vz * dt;
    this.asleep = false; this.still = 0;
  }
  /** Explosão: empurra todos os pontos perto. */
  blast(cx: number, cy: number, cz: number, r: number, power: number) {
    for (let k = 0; k < NP; k++) {
      const dx = this.p[k * 3] - cx, dy = this.p[k * 3 + 1] - cy, dz = this.p[k * 3 + 2] - cz;
      const d = Math.hypot(dx, dy, dz) + 0.3;
      if (d > r * 2.2) continue;
      const f = power * (1 - d / (r * 2.2)) / d;
      this.push(k, dx * f, dy * f + power * 0.35 * (1 - d / (r * 2.2)), dz * f);
    }
  }
  step(dt: number, w: World, b: Body) {
    if (this.asleep) return;
    const sub = 2, h = Math.min(dt, 1 / 30) / sub;
    const p = this.p, q = this.q;
    let moved = 0;
    for (let s = 0; s < sub; s++) {
      for (let k = 0; k < NP; k++) {
        const o = k * 3;
        const vx = (p[o] - q[o]) * 0.995, vy = (p[o + 1] - q[o + 1]) * 0.995, vz = (p[o + 2] - q[o + 2]) * 0.995;
        q[o] = p[o]; q[o + 1] = p[o + 1]; q[o + 2] = p[o + 2];
        p[o] += vx; p[o + 1] += vy - 55 * h * h; p[o + 2] += vz;
      }
      for (let it = 0; it < 5; it++) {
        for (let j = 0; j < STICKS.length; j++) {
          const [a, c, k] = STICKS[j];
          const ao = a * 3, co = c * 3;
          const dx = p[co] - p[ao], dy = p[co + 1] - p[ao + 1], dz = p[co + 2] - p[ao + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6;
          const diff = (d - LEN[j] * this.sc) / d * 0.5 * k;
          p[ao] += dx * diff; p[ao + 1] += dy * diff; p[ao + 2] += dz * diff;
          p[co] -= dx * diff; p[co + 1] -= dy * diff; p[co + 2] -= dz * diff;
        }
        this.hinges();
        for (let k = 0; k < NP; k++) this.collide(k, w);
      }
    }
    for (let i = 0; i < NP * 3; i++) moved = Math.max(moved, Math.abs(p[i] - q[i]));
    if (moved < 0.004) { this.still += dt; if (this.still > 1.2) this.asleep = true; } else this.still = 0;
    b.pts.set(p);
    b.applyPose();
  }
  /** Joelho só dobra para a frente, cotovelo para trás. */
  private hinges() {
    const p = this.p;
    const fwd = _a.set(p[P.SHR * 3] - p[P.SHL * 3], p[P.SHR * 3 + 1] - p[P.SHL * 3 + 1], p[P.SHR * 3 + 2] - p[P.SHL * 3 + 2]);
    const up = _b.set(p[P.NECK * 3] - p[P.ROOT * 3], p[P.NECK * 3 + 1] - p[P.ROOT * 3 + 1], p[P.NECK * 3 + 2] - p[P.ROOT * 3 + 2]);
    const f = _c.crossVectors(up, fwd).normalize(); // frente do corpo (-Z local)
    for (const [hip, kn, an, sgn] of [[P.HIPL, P.KNL, P.ANKL, 1], [P.HIPR, P.KNR, P.ANKR, 1], [P.SHL, P.ELL, P.HANDL, -1], [P.SHR, P.ELR, P.HANDR, -1]]) {
      const mx = (p[hip * 3] + p[an * 3]) / 2, my = (p[hip * 3 + 1] + p[an * 3 + 1]) / 2, mz = (p[hip * 3 + 2] + p[an * 3 + 2]) / 2;
      const d = ((p[kn * 3] - mx) * f.x + (p[kn * 3 + 1] - my) * f.y + (p[kn * 3 + 2] - mz) * f.z) * sgn;
      if (d < 0) { p[kn * 3] -= f.x * d * sgn; p[kn * 3 + 1] -= f.y * d * sgn; p[kn * 3 + 2] -= f.z * d * sgn; }
    }
  }
  private collide(k: number, w: World) {
    const p = this.p, q = this.q, o = k * 3, r = RAD[k] * this.sc;
    let x = p[o], y = p[o + 1], z = p[o + 2];
    const x0 = Math.floor(x - r), x1 = Math.floor(x + r), y0 = Math.floor(y - r), y1 = Math.floor(y + r), z0 = Math.floor(z - r), z1 = Math.floor(z + r);
    let hit = false;
    for (let vy = y0; vy <= y1; vy++) for (let vz = z0; vz <= z1; vz++) for (let vx = x0; vx <= x1; vx++) {
      if (!w.solid(vx, vy, vz)) continue;
      const cx = Math.max(vx, Math.min(vx + 1, x)), cy = Math.max(vy, Math.min(vy + 1, y)), cz = Math.max(vz, Math.min(vz + 1, z));
      let dx = x - cx, dy = y - cy, dz = z - cz;
      let d = Math.hypot(dx, dy, dz);
      if (d >= r) continue;
      if (d < 1e-5) {
        // centro dentro do voxel: sai por cima se der
        if (!w.solid(vx, vy + 1, vz)) { dx = 0; dy = 1; dz = 0; d = 0; y = vy + 1 + r; p[o + 1] = y; hit = true; continue; }
        dx = 0; dy = 1; dz = 0;
      } else { dx /= d; dy /= d; dz /= d; }
      const pen = r - d;
      x += dx * pen; y += dy * pen; z += dz * pen;
      hit = true;
    }
    if (!hit) return;
    p[o] = x; p[o + 1] = y; p[o + 2] = z;
    // atrito: perde velocidade tangente
    const vx = x - q[o], vz = z - q[o + 2];
    q[o] = x - vx * 0.55; q[o + 2] = z - vz * 0.55;
    if (q[o + 1] < y - 0.2) q[o + 1] = y - 0.2;
  }
}
