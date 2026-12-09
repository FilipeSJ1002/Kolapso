// Bots: enxergam pouco no escuro (lanterna e tiro denunciam), ouvem, andam pela cidade destruída,
// erram e acertam a mira com tempo de reação, procuram cobertura, curam, recarregam e jogam granada.
import * as THREE from 'three';
import type { Soldier } from './soldier';
import type { Combat, Brain } from './combat';
import { Nav, type NavPt } from './nav';
import { raycast } from '../raycast';

const _e = new THREE.Vector3(), _a = new THREE.Vector3();
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const angDiff = (a: number, b: number) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

/** fácil, normal, difícil */
const DIFF = [
  { react: 0.75, err: 0.15, settle: 1.1, turn: 3.0, range: 0.8, head: 0.0, burst: 3, semi: 0.42 },
  { react: 0.45, err: 0.09, settle: 2.0, turn: 4.8, range: 1.0, head: 0.12, burst: 5, semi: 0.3 },
  { react: 0.26, err: 0.05, settle: 3.3, turn: 7.0, range: 1.15, head: 0.3, burst: 8, semi: 0.2 },
];
/** distância preferida de luta por arma */
const PREF: Record<string, number> = { fuzil: 38, smg: 20, escopeta: 8, precisao: 80, pistola: 18 };
export const NADE_POW_BOT = 40;

type Mode = 'roam' | 'hold' | 'fight' | 'hunt' | 'cover' | 'heal' | 'nade';

export class Bot implements Brain {
  d: (typeof DIFF)[number];
  mode: Mode = 'roam';
  target: Soldier | null = null;
  vis = false;
  dist = 99;
  lastSeen = new THREE.Vector3(); lastSeenT = -99;
  interest = new THREE.Vector3(); interestT = -99;
  path: NavPt[] = []; pi = 0;
  goal = new THREE.Vector3(); hasGoal = false; pathAge = 0; wantPath = false;
  private thinkT = Math.random() * 0.2;
  private react = 0;
  private errY = 0; private errP = 0; private wob = Math.random() * 10;
  private strafe = 1; private strafeT = 0; private crouch = false;
  private pause = 0; private semiT = 0; private pull = false;
  private stuck = 0; private stuckT = 0; private lastP = new THREE.Vector3();
  private smoothT = 0;
  private holdT = 0; private coverT = 0; private healStick = 0;
  private nadeCool = 8 + Math.random() * 10;
  private nadeT = 0; private thrown = false;
  private headAim = false;
  private sweep = Math.random() * 6;
  private baseYaw = 0;
  private sideT = 0; private sideX = 0; private sideZ = 0;
  private night: boolean;

  constructor(public s: Soldier, public c: Combat, public nav: Nav) {
    this.d = DIFF[clamp(c.cfg.diff | 0, 0, 2)];
    this.night = c.g.render.tod >= 3;
  }

  onSpawn() {
    this.mode = 'roam'; this.target = null; this.vis = false;
    this.lastSeenT = -99; this.interestT = -99;
    this.path = []; this.pi = 0; this.hasGoal = false;
    this.stuck = 0; this.holdT = 0; this.coverT = 0; this.nadeT = 0; this.thrown = false;
    this.baseYaw = this.s.yaw;
    this.lastP.copy(this.s.pos);
    this.newRoam();
  }

  onHit(by: Soldier | null) {
    const s = this.s;
    // levou tiro: a mira treme e ele vira para quem atirou
    this.errY += (Math.random() - .5) * 0.12; this.errP += (Math.random() - .5) * 0.08;
    if (this.mode === 'heal') this.mode = 'hunt';
    this.healStick = 0;
    if (!by || by === s || !this.c.enemies(s, by)) return;
    if (!this.vis) {
      this.interest.copy(by.pos); this.interestT = this.c.time;
      this.baseYaw = Math.atan2(-(by.pos.x - s.pos.x), -(by.pos.z - s.pos.z));
      this.react = Math.min(this.react, 0.2);
      this.thinkT = Math.min(this.thinkT, 0.05);
    }
    // sangrando muito: corre para a cobertura
    if (s.body.blood < 0.55 && this.mode !== 'cover' && Math.random() < 0.7) this.seekCover(by.pos);
  }

  hear(src: Soldier, x: number, y: number, z: number, loud: number) {
    if (!this.c.enemies(this.s, src) || this.vis) return;
    if (this.c.time - this.interestT < 1.5 && loud < 0.5) return;
    const err = (1 - loud) * 10;
    this.interest.set(x + (Math.random() - .5) * err, y, z + (Math.random() - .5) * err);
    this.interestT = this.c.time;
  }

  private eye(out: THREE.Vector3) {
    const s = this.s;
    return out.set(s.pos.x, s.pos.y + 5.25 - s.mover.crouch * 1.7, s.pos.z);
  }

  // ---------------- percepção ----------------
  private perceive() {
    const s = this.s, c = this.c;
    const e = this.eye(_e);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    let best: Soldier | null = null, bs = 1e9, bd = 99;
    for (const o of c.soldiers) {
      if (!o.alive || !c.enemies(s, o)) continue;
      const dx = o.pos.x - e.x, dy = o.pos.y + 3.6 - e.y, dz = o.pos.z - e.z;
      const dist = Math.hypot(dx, dy, dz);
      const tracking = o === this.target && this.vis;
      let range = this.night ? 55 : 150;
      if (o.light) range += this.night ? 85 : 20;
      if (o.noise > 0.3) range += 70;
      if (o.mover.crouch > 0.5 && !o.light) range *= 0.7;
      range *= this.d.range * (tracking ? 1.35 : 1);
      if (dist > range) continue;
      const hd = Math.hypot(dx, dz) || 1;
      const cosA = (dx * fx + dz * fz) / hd;
      if (!tracking && dist > 7 && cosA < 0.3 && !(o.noise > 0.5 && dist < 30)) continue;
      if (!this.los(e, o)) continue;
      const sc = dist * (o === this.target ? 0.7 : 1);
      if (sc < bs) { bs = sc; best = o; bd = dist; }
    }
    const was = this.vis ? this.target : null;
    if (best) {
      if (best !== was) {
        this.react = this.d.react * (0.75 + Math.random() * 0.6) * (was ? 0.5 : 1) * (s.hurtT < 1 ? 0.8 : 1);
        const k = this.d.err * (1 + Math.min(1.5, bd / 70));
        this.errY = (Math.random() - .5) * 2 * k;
        this.errP = (Math.random() - .5) * 1.2 * k;
        this.headAim = Math.random() < this.d.head;
      }
      this.target = best; this.vis = true; this.dist = bd;
      this.lastSeen.copy(best.pos); this.lastSeenT = c.time;
    } else this.vis = false;
  }

  private los(e: THREE.Vector3, o: Soldier) {
    const w = this.c.g.world;
    for (let k = 0; k < 2; k++) {
      const px = o.pos.x, py = o.pos.y + (k ? 3.2 : 5.1 - o.mover.crouch * 1.6), pz = o.pos.z;
      const dx = px - e.x, dy = py - e.y, dz = pz - e.z, L = Math.hypot(dx, dy, dz);
      if (L < 0.5) return true;
      if (!raycast(w, e.x, e.y, e.z, dx / L, dy / L, dz / L, L - 0.4)) return true;
    }
    return false;
  }

  // ---------------- decisão ----------------
  private decide() {
    const s = this.s, c = this.c, b = s.body;
    const since = c.time - this.lastSeenT;
    if (this.mode === 'nade') { if (this.nadeT > 3 || (this.thrown && s.throwT < 0)) this.mode = 'hunt'; else return; }
    // arma: pistola se a principal acabou de vez
    if (s.cur === 0 && s.arm.ammo === 0 && s.arm.reserve === 0 && s.arms[1].ammo + s.arms[1].reserve > 0) s.switchTo(1);
    if (this.vis && this.target) {
      if (s.cur === 0 && s.arm.ammo === 0 && this.dist < 14 && s.arms[1].ammo > 0) s.switchTo(1);
      if (s.arm.ammo === 0) s.startReload();
      if (this.mode === 'cover' && this.coverT > 0) return;
      if ((b.blood < 0.5 || (s.reloadT >= 0 && this.dist > 18)) && this.mode !== 'cover' && Math.random() < 0.35) { if (this.seekCover(this.target.pos)) return; }
      this.mode = 'fight';
      return;
    }
    // ninguém à vista
    if (s.cur === 1 && since > 3 && s.arms[0].ammo + s.arms[0].reserve > 0) s.switchTo(0);
    if (s.arm.ammo < s.def.mag * 0.5 && s.arm.reserve > 0 && s.reloadT < 0 && !s.healing) s.startReload();
    const hurt = b.hurt > 0.004;
    if (hurt && since > 2.5 && s.hurtT > 1.6 && (b.bleedRate > 0.002 || b.blood < 0.85 || b.hurt > 0.04)) { this.mode = 'heal'; this.healStick = 1.5; return; }
    if (this.mode === 'heal' && hurt && this.healStick > 0) return;
    if (this.mode === 'cover' && this.coverT > 0) return;
    if (since < 9 && this.target) {
      if (since > 0.8 && since < 4 && s.grenades > 0 && this.nadeCool <= 0 && s.throwT < 0) {
        const d = Math.hypot(this.lastSeen.x - s.pos.x, this.lastSeen.z - s.pos.z);
        if (d > 12 && d < 46 && Math.random() < 0.4) { this.mode = 'nade'; this.nadeT = 0; this.thrown = false; this.path = []; return; }
      }
      this.mode = 'hunt';
      this.setGoal(this.lastSeen);
      return;
    }
    if (c.time - this.interestT < 10) {
      this.mode = 'hunt';
      this.setGoal(this.interest);
      return;
    }
    if (this.mode === 'hold' && this.holdT > 0) return;
    if (this.mode !== 'roam' || !this.hasGoal) { this.mode = 'roam'; this.newRoam(); }
  }

  private newRoam() {
    const s = this.s, c = this.c;
    const sp = c.g.gen?.spawns;
    const pts: [number, number, number][] = [];
    if (sp) {
      pts.push(...sp.ffa);
      if (c.cfg.mode === 'tdm') { const en = s.team === 0 ? sp.b : sp.a; pts.push(...en, ...en); }
    }
    if (!pts.length) pts.push([128, s.pos.y, 128]);
    for (let tries = 0; tries < 4; tries++) {
      const p = pts[(Math.random() * pts.length) | 0];
      const gx = p[0] + (Math.random() - .5) * 14, gz = p[2] + (Math.random() - .5) * 14;
      if (Math.hypot(gx - s.pos.x, gz - s.pos.z) < 20) continue;
      this.setGoal(_a.set(gx, p[1], gz), true);
      if (this.hasGoal) return;
    }
  }

  private setGoal(g: THREE.Vector3, force = false) {
    if (!force && this.hasGoal && this.goal.distanceTo(g) < 4 && this.pathAge < 5) return;
    this.goal.copy(g); this.hasGoal = true; this.wantPath = true;
  }

  private plan() {
    const s = this.s;
    const r = this.nav.findPath(s.pos.x, s.pos.y + 0.01, s.pos.z, this.goal.x, this.goal.y, this.goal.z, this.c.time);
    if (r === undefined) return; // sem orçamento: tenta no próximo quadro
    this.wantPath = false; this.pathAge = 0;
    if (!r || r.length < 2) { this.path = []; this.pi = 0; if (this.mode === 'roam') this.hasGoal = false; return; }
    this.path = r; this.pi = 1;
  }

  /** Procura um lugar perto onde a cabeça fica escondida de quem atira. */
  private seekCover(threat: THREE.Vector3) {
    const s = this.s, w = this.c.g.world, nav = this.nav;
    const ty = threat.y + 5;
    let best: [number, number, number] | null = null, bd = 1e9;
    for (let k = 0; k < 28; k++) {
      const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 13;
      const x = s.pos.x + Math.cos(a) * r, z = s.pos.z + Math.sin(a) * r;
      const ci = Math.floor(x / 2), cj = Math.floor(z / 2);
      const y = nav.stand(ci, cj, Math.round(s.pos.y), 1, 3);
      if (y < 0) continue;
      const cx = ci * 2 + 1, cz = cj * 2 + 1, cy = y + 3.4; // agachado
      const dx = cx - threat.x, dy = cy - ty, dz = cz - threat.z, L = Math.hypot(dx, dy, dz);
      const h = raycast(w, threat.x, ty, threat.z, dx / L, dy / L, dz / L, L - 0.8);
      if (!h) continue;
      // mais perto de mim e não na direção do inimigo
      const toward = ((cx - s.pos.x) * (threat.x - s.pos.x) + (cz - s.pos.z) * (threat.z - s.pos.z)) > 0 ? 8 : 0;
      const sc = r + toward;
      if (sc < bd) { bd = sc; best = [cx, y, cz]; }
    }
    if (!best) return false;
    this.mode = 'cover';
    this.coverT = 3.5 + Math.random() * 3;
    this.setGoal(_a.set(best[0], best[1], best[2]), true);
    return true;
  }

  // ---------------- ação (todo quadro) ----------------
  update(dt: number) {
    const s = this.s, c = this.c, I = s.in;
    I.fire = false; I.aim = false; I.sprint = false; I.jump = false; I.throw = false; I.heal = false; I.crouch = false; I.lean = 0;
    I.mx = 0; I.mz = 0;
    if (c.over) { this.aimOut(); return; }
    this.pathAge += 0.0; this.pathAge += dt;
    this.nadeCool -= dt; this.holdT -= dt; this.coverT -= dt; this.healStick -= dt; this.sideT -= dt;
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.14 + Math.random() * 0.08; this.perceive(); this.decide(); }
    if (this.wantPath) this.plan();
    const e = this.eye(_e);
    let wantYaw = s.yaw, wantPitch = 0, turnK = 0.6;
    let mx = 0, mz = 0;
    let moving = false;
    const fighting = this.vis && this.target && this.mode !== 'heal' && this.mode !== 'nade';

    if (this.mode === 'heal') {
      I.heal = true;
      wantYaw = this.baseYaw + Math.sin(c.time * 0.4 + this.sweep) * 0.5;
      wantPitch = -0.15;
    } else if (this.mode === 'nade') {
      this.nadeT += dt;
      const dx = this.lastSeen.x - s.pos.x, dz = this.lastSeen.z - s.pos.z;
      const hd = Math.hypot(dx, dz);
      wantYaw = Math.atan2(-dx, -dz);
      wantPitch = solveThrow(hd, this.lastSeen.y + 1 - (e.y - 0.2), NADE_POW_BOT);
      turnK = 1;
      if (!this.thrown && s.throwT < 0 && Math.abs(angDiff(s.yaw, wantYaw)) < 0.05 && Math.abs(s.pitch - wantPitch) < 0.05) {
        I.throw = true; this.thrown = true; this.nadeCool = 16 + Math.random() * 14;
      }
    } else {
      // andar pelo caminho
      const wp = this.follow(dt);
      if (wp) {
        const dx = wp.x - s.pos.x, dz = wp.z - s.pos.z, L = Math.hypot(dx, dz) || 1;
        mx = dx / L; mz = dz / L; moving = true;
        if (!fighting) { wantYaw = Math.atan2(-dx, -dz); wantPitch = clamp((wp.y - s.pos.y) * 0.08, -0.3, 0.3); }
        if (wp.y > s.pos.y + 0.6 && this.stuck > 0) I.jump = true;
      } else if (this.hasGoal && !this.wantPath && this.path.length && this.pi >= this.path.length) {
        // chegou
        this.hasGoal = false; this.path = [];
        if (this.mode === 'roam') { this.mode = 'hold'; this.holdT = s.def.id === 'precisao' ? 8 + Math.random() * 10 : 1 + Math.random() * 3; this.baseYaw = s.yaw; }
        if (this.mode === 'hunt') { this.interestT = -99; if (c.time - this.lastSeenT > 2) this.lastSeenT = -99; this.mode = 'hold'; this.holdT = 2 + Math.random() * 2; this.baseYaw = s.yaw; }
      }
      if (!fighting && !moving) {
        // parado: olha em volta
        this.sweep += dt;
        wantYaw = this.baseYaw + Math.sin(this.sweep * 0.55) * 1.1;
        wantPitch = Math.sin(this.sweep * 0.3) * 0.08;
        turnK = 0.35;
      }
      if (this.mode === 'hunt' && !fighting && this.c.time - this.interestT < 10 && Math.hypot(this.interest.x - s.pos.x, this.interest.z - s.pos.z) < 28) {
        // olhando para onde veio o barulho
        wantYaw = Math.atan2(-(this.interest.x - s.pos.x), -(this.interest.z - s.pos.z));
      }
      if (this.mode === 'cover' && !moving) { I.crouch = true; if (s.body.hurt > 0.004 && !fighting && s.hurtT > 1) I.heal = true; }
      I.sprint = moving && !fighting && (this.mode === 'roam' || this.mode === 'cover' || (this.mode === 'hunt' && c.time - this.lastSeenT > 4)) && this.path.length - this.pi > 4;
    }

    if (fighting) {
      const t = this.target!;
      const head = this.headAim || (t.mover.crouch > 0.5 && Math.random() < 0.01);
      const ax = t.pos.x, ay = t.pos.y + (head ? 5.0 - t.mover.crouch * 1.6 : 3.4 - t.mover.crouch * 0.9), az = t.pos.z;
      const dx = ax - e.x, dy = ay - e.y, dz = az - e.z;
      const hd = Math.hypot(dx, dz) || 1, dist = Math.hypot(hd, dy);
      this.dist = dist;
      const ty = Math.atan2(-dx, -dz), tp = Math.atan2(dy, hd);
      const settle = Math.exp(-dt * this.d.settle * (I.aim ? 1.3 : 1));
      this.errY *= settle; this.errP *= settle;
      this.wob += dt;
      const jit = this.d.err * 0.1 + (1 - s.body.blood) * 0.02;
      wantYaw = ty + this.errY + Math.sin(this.wob * 2.3) * jit;
      wantPitch = tp + this.errP + Math.sin(this.wob * 1.7 + 1) * jit * 0.6;
      turnK = 1;
      this.react -= dt;
      const aimed = Math.abs(angDiff(s.yaw, wantYaw)) < 0.035 + Math.atan2(0.6, dist) && Math.abs(s.pitch - wantPitch) < 0.05 + Math.atan2(0.8, dist);
      const clear = this.clearShot(e, dx / dist, dy / dist, dz / dist, dist);
      const def = s.def;
      I.aim = dist > 15 || def.id === 'precisao';
      if (this.react <= 0 && aimed && clear && s.reloadT < 0) {
        if (def.auto) {
          if (this.pause > 0) this.pause -= dt;
          else {
            I.fire = true;
            const len = dist < 12 ? 14 : dist < 30 ? this.d.burst + 2 : this.d.burst;
            if (s.burst >= len) { I.fire = false; this.pause = 0.12 + Math.random() * 0.3 + (dist > 40 ? 0.25 : 0); }
          }
        } else {
          this.semiT -= dt;
          if (this.pull) { I.fire = false; this.pull = false; }
          else if (this.semiT <= 0 && s.cool <= 0 && s.cycleT <= 0) { I.fire = true; this.pull = true; this.semiT = this.d.semi * (def.id === 'precisao' ? 2.2 : 1) * (0.8 + Math.random() * 0.5); }
        }
      } else this.pause = Math.max(this.pause - dt, 0);
      // movimento na luta: de lado, chegando perto ou se afastando
      if (this.mode !== 'cover' || this.coverT <= 0) {
        this.strafeT -= dt;
        if (this.strafeT <= 0) {
          this.strafeT = 0.45 + Math.random() * 1.1;
          this.strafe = Math.random() < 0.2 ? 0 : Math.random() < 0.5 ? -1 : 1;
          this.crouch = dist > 28 && Math.random() < 0.4 && def.id !== 'escopeta';
        }
        const pref = PREF[def.id] ?? 30;
        const fx = dx / hd, fz = dz / hd;
        const adv = dist > pref + 14 ? 0.9 : dist < pref * 0.45 ? -0.6 : 0;
        let sx = -fz * this.strafe * 0.85 + fx * adv, sz = fx * this.strafe * 0.85 + fz * adv;
        if ((sx || sz) && !this.safeStep(sx, sz)) { this.strafe = -this.strafe; sx = -fz * this.strafe * 0.85; sz = fx * this.strafe * 0.85; if (!this.safeStep(sx, sz)) { sx = 0; sz = 0; } }
        if (!moving || this.mode === 'fight') { mx = sx; mz = sz; }
        I.crouch = this.crouch && this.strafe === 0;
      } else I.crouch = !moving;
    }

    // desencalha
    this.stuckT -= dt;
    if (this.stuckT <= 0) {
      this.stuckT = 0.5;
      const moved = Math.hypot(s.pos.x - this.lastP.x, s.pos.z - this.lastP.z);
      this.lastP.copy(s.pos);
      if ((mx || mz) && moved < 0.5 && s.mover.grounded && !s.healing) this.stuck++; else this.stuck = 0;
      if (this.stuck === 2) I.jump = true;
      if (this.stuck >= 4) {
        this.stuck = 0;
        const a = Math.random() * Math.PI * 2;
        this.sideX = Math.cos(a); this.sideZ = Math.sin(a); this.sideT = 0.6;
        if (this.hasGoal) this.wantPath = true;
        else if (this.mode === 'roam') this.newRoam();
      }
    }
    if (this.sideT > 0) { mx = this.sideX; mz = this.sideZ; }
    I.mx = mx; I.mz = mz;

    // girar (com limite de velocidade)
    const maxT = this.d.turn * dt * (fighting ? 1 : 0.7);
    const k = Math.min(1, dt * (fighting ? 11 : 6) * turnK + 0.02);
    s.yaw += clamp(angDiff(wantYaw, s.yaw) * k, -maxT, maxT);
    s.pitch += clamp((clamp(wantPitch, -1.2, 1.2) - s.pitch) * k, -maxT, maxT);
    this.aimOut();
  }

  private aimOut() {
    const s = this.s;
    s.aimO.copy(this.eye(_e));
    s.aimD.set(-Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch));
  }

  /** Próximo ponto do caminho (pulando os que dá para ir em linha reta). */
  private follow(dt: number): NavPt | null {
    const s = this.s, p = s.pos;
    if (!this.path.length || this.pi >= this.path.length) return null;
    this.smoothT -= dt;
    if (this.smoothT <= 0) {
      this.smoothT = 0.3;
      const cur = { x: p.x, y: Math.round(p.y), z: p.z };
      for (let k = Math.min(this.path.length - 1, this.pi + 5); k > this.pi; k--)
        if (this.nav.walkable(cur, this.path[k])) { this.pi = k; break; }
    }
    let wp = this.path[this.pi];
    while (wp && (wp.x - p.x) ** 2 + (wp.z - p.z) ** 2 < 1.1 && Math.abs(wp.y - p.y) < 2.5) { this.pi++; wp = this.path[this.pi]; }
    // caminho velho ou muito longe dele: replaneja
    if (wp && ((wp.x - p.x) ** 2 + (wp.z - p.z) ** 2 > 14 * 14 || this.pathAge > 12)) this.wantPath = true;
    return wp ?? null;
  }

  /** Passo de lado não cai de prédio nem entra em parede. */
  private safeStep(x: number, z: number) {
    const s = this.s, L = Math.hypot(x, z) || 1;
    const y = this.nav.standAt(s.pos.x + (x / L) * 1.6, s.pos.z + (z / L) * 1.6, Math.round(s.pos.y), 1, 3);
    return y >= 0;
  }

  /** Nenhum amigo na linha de tiro. */
  private clearShot(e: THREE.Vector3, dx: number, dy: number, dz: number, dist: number) {
    for (const o of this.c.soldiers) {
      if (o === this.s || !o.alive || this.c.enemies(this.s, o)) continue;
      const px = o.pos.x - e.x, py = o.pos.y + 3 - e.y, pz = o.pos.z - e.z;
      const t = px * dx + py * dy + pz * dz;
      if (t < 0 || t > dist) continue;
      const cx = px - dx * t, cy = py - dy * t, cz = pz - dz * t;
      if (cx * cx + cz * cz < 2.2 && Math.abs(cy) < 3.3) return false;
    }
    return true;
  }
}

/** Ângulo para jogar a granada a uma distância horizontal d e desnível dy (mesma física do combate). */
export function solveThrow(d: number, dy: number, pw: number) {
  let best = 0.6, be = 1e9;
  for (let a = -0.2; a <= 1.0; a += 0.02) {
    const vx = pw * Math.cos(a), vy = pw * Math.sin(a) + 5.5;
    const disc = vy * vy - 110 * dy;
    if (disc < 0) continue;
    const t = (vy + Math.sqrt(disc)) / 55;
    const err = Math.abs(vx * t - d * 0.82); // quica e rola um pouco
    if (err < be) { be = err; best = a; }
    if (err < 0.8) break;
  }
  return best;
}

/** Fábrica: um Nav para todos os bots da partida. */
export function botBrains(c: Combat) {
  const nav = new Nav(c.g.world);
  return (s: Soldier) => new Bot(s, c, nav);
}
