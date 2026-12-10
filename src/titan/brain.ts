// Cabeça dos heróis-bot: escolhe um alvo, encosta (voando ou correndo, atravessando o que tiver no caminho),
// soca em sequência, carrega golpes, usa os poderes na distância certa e foge para se refazer quando apanha demais.
import * as THREE from 'three';
import type { Hero } from './hero';

const _v = new THREE.Vector3();

export class HeroBrain {
  tgt: Hero | null = null;
  private retarget = 0; private think = 0;
  private strafe = Math.random() < 0.5 ? -1 : 1; private strafeT = 0;
  private retreat = 0; private punchHold = 0; private beamT = 0; private powerHold = 0;
  private aimErr = new THREE.Vector3();
  private errT = 0;
  private holding = 0;

  constructor(public h: Hero, public diff: number) {}

  update(dt: number) {
    const h = this.h, I = h.in;
    I.jump = I.special = I.dash = I.fly = I.grab = I.fin = false;
    if (!h.alive) { I.punch = I.power = false; I.mx = I.mz = 0; return; }
    this.retarget -= dt; this.think -= dt; this.strafeT -= dt; this.retreat -= dt; this.punchHold -= dt; this.beamT -= dt; this.powerHold -= dt; this.errT -= dt;
    const foes = h.enemies();
    if (!this.tgt || !this.tgt.alive || this.retarget <= 0) {
      this.retarget = 1.2 + Math.random();
      let best: Hero | null = null, bs = 1e9;
      for (const e of foes) {
        let s = e.pos.distanceTo(h.pos);
        if (e === h.lastBy && h.hurtT < 3) s *= 0.4;
        if (e.isPlayer) s *= 0.8;
        if (s < bs) { bs = s; best = e; }
      }
      this.tgt = best;
    }
    const t = this.tgt;
    I.punch = this.punchHold > 0;
    I.power = this.powerHold > 0 || (h.def.id === 'aurora' && this.beamT > 0);
    if (!t) { I.mx = I.mz = 0; I.up = I.down = false; return; }
    const d = h.def, diff = this.diff;
    // mira (com erro que diminui na dificuldade)
    if (this.errT <= 0) { this.errT = 0.4; const e = [2.2, 1.2, 0.5][diff] ?? 1; this.aimErr.set((Math.random() - .5) * e, (Math.random() - .5) * e, (Math.random() - .5) * e); }
    const tc = t.chest.clone().add(this.aimErr);
    if (h.def.id === 'brasa' || h.def.id === 'colosso') tc.addScaledVector(t.vel, Math.min(0.6, h.pos.distanceTo(t.pos) / 85));
    const me = h.chest.clone();
    const to = _v.subVectors(tc, me);
    // o gigante alcança tudo o que está entre o peito e os joelhos: conta só a distância no chão
    const dist = h.sc > 2 && tc.y < me.y && tc.y > h.feet ? Math.hypot(to.x, to.z) : to.length();
    const turn = (5 + diff * 4) * dt;
    const wy = Math.atan2(-to.x, -to.z), wp = Math.atan2(to.y, Math.hypot(to.x, to.z));
    let dy = wy - h.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    h.yaw += Math.max(-turn, Math.min(turn, dy));
    h.pitch += Math.max(-turn, Math.min(turn, wp - h.pitch));
    h.aimAt = tc;
    const reach = h.reach() + t.rad;
    const aggr = [0.55, 0.8, 1][diff] ?? 0.8;
    // apanhou demais: sai de perto para se refazer
    if (h.low > 0.72 && this.retreat < -6 && Math.random() < dt * 0.6 * (diff + 1) / 3) this.retreat = 2.5 + Math.random() * 2;
    if (this.strafeT <= 0) { this.strafeT = 0.8 + Math.random() * 1.6; this.strafe = Math.random() < 0.5 ? -1 : 1; }
    if (this.retreat > 0) {
      I.mz = -1; I.mx = this.strafe; I.boost = true;
      I.up = d.fly && h.pos.y < t.pos.y + 25; I.down = false;
      if (d.fly && !h.flying) I.fly = true;
      I.punch = false;
      return;
    }
    // ---- aproximar ----
    const far = dist > reach * 0.85;
    I.mz = far ? 1 : dist < reach * 0.4 ? -0.5 : 0;
    I.mx = !far || dist < 30 ? this.strafe * 0.7 : 0;
    I.boost = dist > 45;
    if (d.fly) {
      if (!h.flying && (t.pos.y > h.pos.y + 6 || dist > 30)) I.fly = true;
      const dyy = tc.y - me.y;
      I.up = h.flying && dyy > 3; I.down = h.flying && dyy < -3;
    } else {
      I.up = I.down = false;
      if (h.grounded && (t.feet > h.feet + 6 * h.sc * 0.5 || (h.vel.lengthSq() < 4 && far && Math.random() < dt * 2))) I.jump = true;
    }
    if (this.think > 0) return;
    this.think = [0.32, 0.2, 0.12][diff] ?? 0.2;
    // ---- golpe final ----
    if (h.meter >= 1 && dist < 24 && !t.caught && Math.random() < 0.35 * aggr) { I.fin = true; return; }
    // ---- agarrar e arremessar ----
    if (h.held || h.car) {
      this.holding += this.think;
      if (h.held && Math.random() < 0.5) this.punchHold = 0.05;
      if (this.holding > 0.7 + Math.random() * 1.2) { I.grab = true; this.holding = 0; }
      return;
    }
    this.holding = 0;
    if (!h.heldBy && dist < reach * 1.15 && Math.random() < 0.07 * aggr) { I.grab = true; return; }
    if (!h.heldBy && dist > 14 && dist < 70 && Math.random() < 0.05 * aggr && h.g.vehicles.list.some((c) => !c.dead && !c.m.mount && c.pos.distanceTo(h.chest) < c.radius + h.reach())) { I.grab = true; return; }
    // ---- golpes ----
    if (dist < reach * 1.25 + 6 && this.punchHold <= 0 && Math.random() < aggr) {
      const charge = d.id !== 'corisco' && (t.stun > 0 || t.launched || Math.random() < 0.12);
      this.punchHold = charge ? 0.6 + Math.random() * 0.6 : d.id === 'corisco' ? 0.5 : 0.05;
    }
    // ---- poderes ----
    if (d.id === 'aurora') {
      if (dist > 22 && dist < 140 && h.energy > 0.45 && this.beamT <= 0 && Math.random() < 0.35 * aggr) this.beamT = 0.8 + Math.random() * 1.2;
      if (dist < 16 && h.cdSpecial <= 0 && Math.random() < 0.15 * aggr) I.special = true;
    } else if (d.id === 'colosso') {
      if (dist < 34 && h.cdPower <= 0 && Math.random() < 0.3 * aggr) this.powerHold = 0.05;
      else if (dist > 26 && dist < 110 && h.cdSpecial <= 0 && Math.random() < 0.25 * aggr) I.special = true;
      else if (dist > 30 && dist < 70 && h.cdDash <= 0 && Math.random() < 0.15 * aggr) I.dash = true;
    } else if (d.id === 'corisco') {
      if (dist > 8 && dist < 45 && h.cdPower <= 0 && Math.random() < 0.4 * aggr) this.powerHold = 0.05;
      if (dist > 15 && dist < 90 && h.cdSpecial <= 0 && Math.random() < 0.12 * aggr) I.special = true;
    } else if (d.id === 'rubro') {
      if (dist > 25 && dist < 75 && h.cdPower <= 0 && Math.random() < 0.3 * aggr) this.powerHold = 0.05;
      else if (dist < 25 && h.cdSpecial <= 0 && h.rageT <= 0 && Math.random() < 0.2 * aggr) I.special = true;
      else if (dist > 14 && dist < 45 && h.cdDash <= 0 && Math.random() < 0.15 * aggr) I.dash = true;
    } else if (d.id === 'brasa') {
      if (dist > 10 && dist < 110 && h.cdPower <= 0 && Math.random() < 0.55 * aggr) this.powerHold = 0.05;
      if (dist < 13 && h.cdSpecial <= 0 && Math.random() < 0.25 * aggr) I.special = true;
    }
  }
}
