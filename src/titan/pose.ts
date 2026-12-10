// Pose procedural dos heróis: guarda de luta, corrida, voo de braço esticado, socos, pisão, arremesso,
// palma, raio dos olhos e o corpo girando no ar quando é arremessado. Produz os 16 pontos do esqueleto.
import * as THREE from 'three';
import { Body, P, NP } from '../fps/body';
import { ik2, L_UARM, L_FARM, L_THIGH, L_SHIN } from '../fps/rig';

export interface PoseIn {
  pos: THREE.Vector3; quat: THREE.Quaternion; scale: number; dt: number;
  /** velocidade no espaço do corpo (x direita, z trás) */
  lvx: number; lvz: number;
  grounded: boolean; fly: number; speed: number;
  /** soco: lado (0 esq, 1 dir), tempo 0..1, tipo (0 leve, 1 gancho, 2 carregado), carga 0..1 */
  punchSide: number; punchT: number; punchKind: number; charge: number;
  stomp: number; throwT: number; clap: number; beam: number; tumble: number; dash: number;
  aimPitch: number;
  /** carregando: 1 algo acima da cabeça, 2 alguém agarrado na frente */
  carry?: number;
  hurt: number;
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const sm = (c: number, t: number, k: number, dt: number) => c + (t - c) * (1 - Math.exp(-k * dt));
const ease = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const lerp3 = (o: THREE.Vector3, a: number[], b: number[], k: number) => o.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);

export class HeroPose {
  phase = Math.random() * 6;
  flyS = 0; airS = 0; runS = 0; tumS = 0; beamS = 0; guardS = 1;
  spin = Math.random() * 6;
  /** posições no mundo: olhos (meio), punhos */
  eye = new THREE.Vector3();
  fist = [new THREE.Vector3(), new THREE.Vector3()];
  foot = [new THREE.Vector3(), new THREE.Vector3()];
  prev = new Float32Array(NP * 3);
  private L = new Float32Array(NP * 3);
  stepped = 0;

  update(b: Body, s: PoseIn) {
    const dt = Math.min(0.05, s.dt);
    this.prev.set(b.pts);
    this.flyS = sm(this.flyS, s.fly, 6, dt);
    this.airS = sm(this.airS, s.grounded ? 0 : 1, 8, dt);
    this.tumS = sm(this.tumS, s.tumble, 10, dt);
    this.beamS = sm(this.beamS, s.beam, 10, dt);
    const L = this.L, F = b.frame;
    const put = (k: number, v: THREE.Vector3) => { L[k * 3] = v.x; L[k * 3 + 1] = v.y; L[k * 3 + 2] = v.z; };
    const get = (k: number, v: THREE.Vector3) => v.set(L[k * 3], L[k * 3 + 1], L[k * 3 + 2]);
    const spd = s.grounded ? Math.hypot(s.lvx, s.lvz) : 0;
    this.runS = sm(this.runS, Math.min(1, spd / 14), 8, dt);
    const stepLen = 1.7 + Math.min(spd, 40) * 0.09;
    const old = this.phase;
    this.phase += dt * Math.PI * Math.min(spd, 60) / stepLen;
    this.stepped = s.grounded && spd > 2 && Math.floor(old / Math.PI) !== Math.floor(this.phase / Math.PI) ? 1 : 0;
    const amp = Math.min(1, spd / 4) * (1 - this.flyS);
    const mdx = spd > 0.01 ? s.lvx / spd : 0, mdz = spd > 0.01 ? s.lvz / spd : -1;
    const t = performance.now() / 1000;
    const tum = this.tumS, fl = this.flyS * (1 - tum);
    // ---- quadril (origem) e tronco ----
    const bob = -Math.abs(Math.sin(this.phase)) * 0.12 * amp + (1 - this.airS) * Math.sin(t * 2.2) * 0.03 * (1 - amp);
    const crouch = s.stomp > 0 && s.stomp < 0.55 ? 0 : 0.12 * (1 - amp) * (1 - fl);
    _v.set(0, bob - crouch, 0); put(P.ROOT, _v);
    put(P.HIPL, _w.set(-F.hip, bob - crouch - 0.2, 0)); put(P.HIPR, _w.set(F.hip, bob - crouch - 0.2, 0));
    put(P.WAIST, _w.set(0, bob - crouch + 0.3, 0));
    // inclinação: corre curvado, dá o soco girando o tronco
    const ps = s.punchSide ? 1 : -1;
    let twist = 0, lean = 0.12 + 0.2 * F.b + 0.35 * this.runS * Math.min(1, spd / 30) + s.dash * 0.4;
    if (s.punchT >= 0) {
      const k = s.punchT < 0.35 ? ease(s.punchT / 0.35) : 1 - ease((s.punchT - 0.55) / 0.45);
      twist = -ps * 0.45 * k + ps * 0.3 * s.charge; lean += 0.15 * k;
    } else if (s.charge > 0) twist = ps * 0.35 * s.charge;
    if (s.throwT >= 0) lean += s.throwT < 0.45 ? -0.35 : 0.5;
    if (s.stomp >= 0) lean += s.stomp < 0.5 ? -0.15 : 0.25;
    lean -= this.beamS * 0.1;
    lean = lean * (1 - fl) + 0.05 * fl;
    lean += Math.sin(t * 9 + this.spin) * 0.2 * s.hurt;
    _e.set(-lean, twist, Math.sin(this.phase) * 0.05 * amp, 'YXZ');
    _q.setFromEuler(_e);
    const W = get(P.WAIST, new THREE.Vector3());
    put(P.NECK, _v.set(0, F.neck, 0).applyQuaternion(_q).add(W));
    const SHL = _v.set(-F.sh, F.shY, 0).applyQuaternion(_q).add(W).clone(); put(P.SHL, SHL);
    const SHR = _v.set(F.sh, F.shY, 0).applyQuaternion(_q).add(W).clone(); put(P.SHR, SHR);
    // cabeça segue a mira (no voo, olha para a frente)
    const hp = Math.max(-0.8, Math.min(0.7, s.aimPitch * (1 - fl) + 1.2 * fl * 0.9)) + lean * (1 - fl) * 0.6 - 0.25 * F.b * (1 - fl);
    _e.set(hp, twist * 0.4, 0, 'YXZ'); _q2.setFromEuler(_e);
    const N = get(P.NECK, new THREE.Vector3());
    put(P.HEAD, _v.set(0, 0.5, 0).applyQuaternion(_q2).add(N));
    const eyeL = _v.set(0, 0.55, -0.42).applyQuaternion(_q2).add(N).clone();
    // ---- braços ----
    const hand = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1;
      // guarda: punhos na altura do queixo
      const guard = F.b ? [sd * 1.05, 0.95 + (i ? -0.1 : 0), -0.75 + (i ? 0.15 : 0)] : [sd * 0.38, 1.55 + (i ? -0.08 : 0), -0.62 + (i ? 0.12 : 0)];
      // corrida: braço balança
      const ph = this.phase + (i ? 0 : Math.PI);
      const run = [sd * (0.55 + 0.6 * F.b), 0.5 + Math.max(0, -Math.cos(ph)) * 0.6, -Math.cos(ph) * 0.75];
      const h = lerp3(hand[i], guard, run, this.runS * Math.min(1, spd / 18));
      if (s.dash > 0) h.set(sd * 0.6, 0.3, 1.0);
      // voo: braço direito esticado à frente (acima da cabeça no corpo deitado), esquerdo junto ao corpo
      if (fl > 0.01) {
        const fly = i ? [0.22, 3.55, -0.35] : [-0.62, -0.45, 0.12];
        const hov = [sd * 0.62, -0.1 + Math.sin(t * 2 + i) * 0.06, -0.15];
        const sp = Math.min(1, s.speed / 22);
        _w.set(hov[0] + (fly[0] - hov[0]) * sp, hov[1] + (fly[1] - hov[1]) * sp, hov[2] + (fly[2] - hov[2]) * sp);
        h.lerp(_w, fl);
      }
      // raio dos olhos: punhos cerrados ao lado do corpo
      if (this.beamS > 0.01) h.lerp(_w.set(sd * 0.75, -0.35, 0.2), this.beamS);
      // palma (estrondo): abre os braços e bate
      if (s.clap >= 0) {
        const c = s.clap;
        const wide = [sd * 2.1, 1.7, -0.2], shut = [sd * 0.06, 1.65, -1.9];
        if (c < 0.45) h.lerp(lerp3(_w, guard, wide, ease(c / 0.45)), 1);
        else h.copy(lerp3(_w, wide, shut, ease((c - 0.45) / 0.12)));
      }
      // arremesso: as duas mãos acima da cabeça e depois para a frente
      if (s.throwT >= 0) {
        const c = s.throwT;
        const up = [sd * 0.45, 3.3, 0.35], fwd = [sd * 0.35, 1.9, -2.0];
        h.copy(c < 0.45 ? lerp3(_w, guard, up, ease(c / 0.3)) : lerp3(_w, up, fwd, ease((c - 0.45) / 0.15)));
      }
      if (s.carry === 1) h.set(sd * 0.5, 3.25, 0.25);
      else if (s.carry === 2) h.set(sd * 0.42, 1.45, -1.25);
      // pisão: braços abertos para equilibrar
      if (s.stomp >= 0 && s.stomp < 0.7) h.lerp(_w.set(sd * 1.7, 1.2, -0.2), ease(s.stomp / 0.3) * (1 - ease((s.stomp - 0.55) / 0.15)));
      // soco
      if (i === s.punchSide && (s.punchT >= 0 || s.charge > 0)) {
        const back = [sd * 0.55, 1.35, 0.7];
        if (s.punchT < 0) h.lerp(_w.set(back[0], back[1], back[2]), ease(s.charge * 2));
        else {
          const pt = s.punchT;
          const k = pt < 0.3 ? ease(pt / 0.3) : pt < 0.55 ? 1 : 1 - ease((pt - 0.55) / 0.45);
          let tgt: number[];
          if (s.punchKind === 1) tgt = pt < 0.3 ? [sd * 0.3, 2.9, -1.0] : [sd * 0.25, 3.0, -1.1];     // gancho de baixo para cima
          else tgt = [sd * 0.12, 1.55, -2.35];
          const from = s.punchKind === 1 ? [sd * 0.35, 0.25, -0.5] : s.punchKind === 2 ? back : guard;
          if (s.punchKind === 1 && pt < 0.3) h.copy(lerp3(_w, from, tgt, ease(pt / 0.3)));
          else h.copy(lerp3(_w, guard, tgt, k));
        }
      }
      // girando no ar: braços soltos
      if (tum > 0.01) h.lerp(_w.set(sd * 1.9, 1.6 + Math.sin(t * 13 + i * 2) * 0.8, Math.cos(t * 11 + i) * 0.9), tum);
    }
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, sh = i ? SHR : SHL;
      const mid = new THREE.Vector3(), end = new THREE.Vector3();
      ik2(sh, hand[i], L_UARM * F.arm, L_FARM * F.arm, _w.set(sd * 0.7, -1, 0.55), mid, end);
      put(i ? P.ELR : P.ELL, mid); put(i ? P.HANDR : P.HANDL, end);
    }
    // ---- pernas ----
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1;
      const ph = this.phase + i * Math.PI;
      const fo = -Math.cos(ph) * stepLen * 0.5 * amp;
      const lift = Math.max(0, Math.sin(ph)) * (0.35 + Math.min(spd, 40) * 0.02) * amp;
      // guarda: um pé na frente do outro
      const st = (1 - amp) * (1 - fl);
      const f = new THREE.Vector3(sd * (0.42 + (F.hip - 0.3) * 1.6) + mdx * fo, -2.95 + lift - crouch * 0.2, mdz * fo + st * (i ? 0.35 : -0.3));
      // no ar: encolhe
      f.y += 0.6 * this.airS * (1 - fl); f.z += 0.3 * this.airS * (1 - fl);
      if (fl > 0.01) {
        const sp = Math.min(1, s.speed / 22);
        const fly = [sd * 0.22, -2.95, 0.25 + (i ? 0.25 : 0)], hov = [sd * 0.35, -2.75 + Math.sin(t * 1.7 + i) * 0.08, 0.15 + (i ? -0.25 : 0.2)];
        _w.set(hov[0] + (fly[0] - hov[0]) * sp, hov[1] + (fly[1] - hov[1]) * sp, hov[2] + (fly[2] - hov[2]) * sp);
        f.lerp(_w, fl);
      }
      if (s.stomp >= 0 && i === 1) {
        const c = s.stomp;
        const hi = new THREE.Vector3(0.45, -1.05, -0.9);
        if (c < 0.45) f.lerp(hi, ease(c / 0.35)); else if (c < 0.55) f.copy(hi.lerp(_w.set(0.45, -2.95, -0.6), ease((c - 0.45) / 0.1))); else f.set(0.45, -2.95, -0.6);
      }
      if (tum > 0.01) f.lerp(_w.set(sd * 0.9, -2.5 + Math.sin(t * 10 + i * 3) * 0.6, Math.cos(t * 9 + i) * 0.8), tum);
      const hip = get(i ? P.HIPR : P.HIPL, new THREE.Vector3());
      const mid = new THREE.Vector3(), end = new THREE.Vector3();
      ik2(hip, f, L_THIGH, L_SHIN, _w.set(sd * 0.12, 0.15, -1), mid, end);
      put(i ? P.KNR : P.KNL, mid); put(i ? P.ANKR : P.ANKL, end);
    }
    // ---- corpo → mundo ----
    const out = b.pts, sc = s.scale;
    for (let k = 0; k < NP; k++) {
      _v.set(L[k * 3] * sc, L[k * 3 + 1] * sc, L[k * 3 + 2] * sc).applyQuaternion(s.quat).add(s.pos);
      out[k * 3] = _v.x; out[k * 3 + 1] = _v.y; out[k * 3 + 2] = _v.z;
    }
    b.applyPose();
    this.eye.copy(eyeL).multiplyScalar(sc).applyQuaternion(s.quat).add(s.pos);
    for (let i = 0; i < 2; i++) {
      const k = i ? P.HANDR : P.HANDL, a = i ? P.ANKR : P.ANKL;
      this.fist[i].set(out[k * 3], out[k * 3 + 1], out[k * 3 + 2]);
      this.foot[i].set(out[a * 3], out[a * 3 + 1], out[a * 3 + 2]);
    }
  }
}
