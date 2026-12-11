// Corrida na pista oval: grid de largada dois a dois, contagem, voltas, posições ao vivo e chegada.
// Os adversários usam a mesma física de carro do jogador (suspensão, pneu, amassado, roda que solta,
// fogo): o piloto automático só mexe no volante, no acelerador e no freio. Encostou, rodou, capotou:
// fica no chão até conseguir voltar, ou abandona se o carro morreu.
import * as THREE from 'three';
import { Drive } from './drive';
import type { Circuit } from './circuit';
import type { Game } from './game';
import type { Controls } from './controls';
import type { Car } from './vehicles';
import type { VKind } from './vehmodel';
import { ENGINES, engineOf, tune, type MotorState } from './engine_audio';
import { RaceRec, Replay, LiveTV } from './replay';

interface Racer {
  name: string; d: Drive; car: Car; me: boolean;
  s: number; lap: number; prog: number;
  lane: number; laneT: number; skill: number; aggro: number;
  stuckT: number; flipT: number; done: number; out: boolean;
  /** entrou quente na curva (erro de piloto) */ hot: number; inTurn: boolean; chkS: number;
  /** sem roda: vai mancando pela faixa de dentro até abandonar; destroço sai de guincho */ limp: number; towT: number;
}

const NAMES = ['Bento', 'Rocha', 'Vidal', 'Tavares', 'Quina', 'Moreno', 'Lobo', 'Farias', 'Sena', 'Prado', 'Brito', 'Neves', 'Duarte', 'Paiva'];
const PAINTS = [0xc2272d, 0x1f5fbf, 0xf2f2f2, 0x16181c, 0xe0b020, 0x2f8f4f, 0xe2672a, 0x7a3fb8, 0x14a3a3, 0xd94f9a, 0x8a8f98, 0x3d6b2a];
const KINDS: VKind[] = ['sedan', 'sedan', 'hatch', 'sedan', 'cab', 'sedan', 'hatch', 'sedan', 'police', 'sedan', 'taxi', 'sedan'];
const TOP = 58;
const _p = [0, 0, 0, 0], _q = [0, 0, 0, 0];
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);

const kmh = (v: number) => Math.round(Math.abs(v) * 1.8);

export class Race {
  racers: Racer[] = [];
  state: 'count' | 'go' | 'over' = 'count';
  t = 0;
  laps: number;
  order = 0;
  onAgain: (() => void) | null = null;
  onLeave: (() => void) | null = null;
  private el: HTMLElement;
  private bigT = 0;
  c: Circuit;
  rec!: RaceRec;
  replay: Replay | null = null;
  private afterReplay: (() => void) | null = null;
  tv: LiveTV | null = null;
  private fov0 = 50;
  private wrap = (s: number) => ((s % this.c.lap) + this.c.lap) % this.c.lap;

  constructor(public g: Game, public ctl: Controls, public me: Drive, opts: { cars?: number; laps?: number } = {}) {
    this.c = g.circuit!;
    this.laps = opts.laps ?? this.c.laps;
    this.el = document.getElementById('race') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'race' }));
    this.el.innerHTML = '<div class="rbar"><b class="rpos"></b><span class="rlap"></span><span class="rspd"></span></div><ol class="rboard"></ol><div class="rbig"></div><div class="rend" hidden></div><div class="rrep"></div><div class="rkeys"><kbd>C</kbd> câmera de TV · <kbd>B</kbd> replay</div>';
    this.el.hidden = false;
    this.grid(opts.cars ?? 12);
  }

  private grid(n: number) {
    const V = this.g.vehicles;
    const meAt = Math.min(n - 1, 6);   // larga no meio do pelotão: mais confusão
    const names = NAMES.slice().sort(() => Math.random() - 0.5);
    for (let i = 0; i < n; i++) {
      const row = i >> 1, col = i & 1;
      const gl = Math.min(5, this.c.hw - 4);
      const s = this.c.start - 12 - row * 13, l = col ? gl : -gl;
      const me = i === meAt;
      const kind = me ? 'sedan' : KINDS[i % KINDS.length];
      const paint = me ? 0xe2672a : kind === 'taxi' || kind === 'police' || kind === 'cab' ? undefined : PAINTS[i % PAINTS.length];
      const car = V.spawn({ kind, x: _p[0], z: _p[1], yaw: 0, paint });
      if (!car) continue;
      const d = me ? this.me : new Drive(this.g, this.ctl, true);
      d.enter(car);
      d.top = TOP;
      d.engine = tune(kind === 'sedan' ? ENGINES.stock : engineOf(kind), i + 1);   // cada carro com seu ronco
      d.box = null;
      d.hp = 100;
      const r: Racer = { name: me ? 'Você' : names[i % names.length], d, car, me, s, lap: -1, prog: 0, lane: l, laneT: 2 + Math.random() * 3, skill: 0.93 + Math.random() * 0.1, aggro: Math.random(), stuckT: 0, flipT: 0, done: 0, out: false, hot: 0, inTurn: false, chkS: s, limp: 0, towT: 0 };
      this.place(r, s, l);
      r.chkS = s;
      if (!me) d.ai = (dd, dt) => this.pilot(r, dd, dt);
      this.racers.push(r);
    }
    this.state = 'count'; this.t = 0;
    this.me.ai = null;
    this.rec = new RaceRec(this.racers.map((r) => r.car));
    for (const r of this.racers) r.d.onCrash = (v) => { if (v > 17 && this.state === 'go') this.rec.mark(r.car, v, 'crash'); };
    this.fov0 = this.g.render.camera.fov;
  }

  /** põe o carro na pista em s/l, de pé e apontado para a frente */
  private place(r: Racer, s: number, l: number) {
    const car = r.car;
    this.c.point(s, l, _p);
    const x = _p[0], z = _p[1];
    let y = this.c.gy + 1;
    const w = this.g.world;
    while (y < 60 && (w.solid(Math.floor(x), y, Math.floor(z)) || w.solid(Math.floor(x), y + 1, Math.floor(z)))) y++;
    // ângulo que leva o eixo do carro (fwd) para a direção da pista
    const hd = Math.atan2(-_p[3], _p[2]);
    car.quat.setFromAxisAngle(_Y, hd + (r.d.fwd > 0 ? 0 : Math.PI));
    car.pos.set(x, y + 1.6, z);
    car.vel.set(_p[2], 0, _p[3]).multiplyScalar(0);
    car.ang.set(0, 0, 0);
    this.g.vehicles.wake(car);
    r.s = s;
  }

  /** velocidade boa para a curva que vem: v² = v_curva² + 2·freada·distância (o mais apertado na frente manda) */
  private cornerV(s: number, sp: number) {
    const C = this.c, kk = (4.1 + 0.11 * C.bank) * C.grip ** 0.3;
    let v = 1e9;
    const reach = Math.max(20, sp * 2.4);
    for (let d = 0; d <= reach; d += 3) {
      const k = Math.abs(C.curvAt(s + d));
      if (k < 1e-4) continue;
      const vc = kk * Math.sqrt(1 / k);
      v = Math.min(v, Math.sqrt(vc * vc + 2 * 13 * Math.sqrt(C.grip) * d));
    }
    return v;
  }

  /** piloto automático */
  private pilot(r: Racer, d: Drive, dt: number) {
    const car = r.car, C = this.c, HW = C.hw, wrap = this.wrap, LAP = C.lap;
    if (this.state === 'count' || r.out) { d.thr = 0; d.steer = 0; d.hand = true; return; }
    d.hand = false;
    const p = car.pos, sp = d.speed;
    const loc = C.locate(p.x, p.z, r.s), s = loc.s, lnow = loc.lat;
    const lim = HW - 5, off = Math.min(8, HW - 4);
    // quem está logo à frente na mesma faixa: desvia (se o lado estiver livre) ou segue atrás
    let tgt = TOP * r.skill;
    const latOf = (o: Racer) => C.lat(o.car.pos.x, o.car.pos.z, o.s);
    const free = (lane: number) => this.racers.every((o) => o === r || o.car.dead || Math.abs(latOf(o) - lane) > 4.5 || Math.abs(((o.s - s + LAP * 1.5) % LAP) - LAP / 2) > 12);
    for (const o of this.racers) {
      if (o === r || o.car.dead) continue;
      const ds = wrap(o.s - s);
      if (ds > 20 + Math.max(0, sp) * 0.3 || ds < 1) continue;
      const lo = latOf(o);
      if (Math.abs(lo - r.lane) > 4.5 && Math.abs(lo - lnow) > 4.5) continue;
      const vo = o.d.speed;
      if (vo < sp + 1) {
        const a = Math.max(-lim, Math.min(lim, lo - off)), b = Math.max(-lim, Math.min(lim, lo + off));
        const pick = (lo > 0 ? [a, b] : [b, a]).find((l) => Math.abs(l - lo) > 4 && free(l));
        if (pick !== undefined && !r.limp) { r.lane = pick; r.laneT = 2 + Math.random() * 2; }
        // sem espaço: cola atrás (os mais agressivos às vezes dão um toque)
        else if (ds < 14) tgt = Math.min(tgt, vo + (r.aggro > 0.7 ? 3 : -2));
      }
    }
    // perdeu roda: sai da linha de corrida (apron ou beira de dentro), devagar, e abandona
    if (!r.limp && d.wheels.some((w) => w.lost)) r.limp = 0.001;
    if (r.limp) {
      r.limp += dt;
      r.lane = C.look === 'oval' ? -HW - 3 : -(HW - 2);
      tgt = Math.min(tgt, 14);
      if (r.limp > 7 || Math.abs(sp) < 1 && r.limp > 2) { r.out = true; d.thr = 0; d.hand = true; return; }
    }
    // troca de faixa de vez em quando (ultrapassagem, linha por fora na curva)
    r.laneT -= dt;
    if (r.laneT <= 0 && !r.limp) { r.laneT = 3 + Math.random() * 4; const nl = Math.max(-lim, Math.min(lim, r.lane + (Math.random() - 0.5) * 10)); if (free(nl)) r.lane = nl; }
    // curva chegando: freia para a velocidade da curva (inclinação e aderência do piso contam)
    const look = 10 + Math.max(0, sp) * 0.5;
    const turn = C.turnAt(s + Math.max(sp, 10) * 1.2) > 0.25 || C.turnAt(s) > 0.25;
    // às vezes o piloto erra a freada e chega quente demais na curva (aí é muro ou rodada)
    if (turn && !r.inTurn) r.hot = Math.random() < 0.07 + r.aggro * 0.1 ? 6 + Math.random() * 6 : 0;
    r.inTurn = turn;
    tgt = Math.min(tgt, this.cornerV(s, sp) + (r.skill - 0.98) * 40 + (turn ? r.hot : 0));
    // volante: mira um ponto à frente na faixa escolhida
    C.point(s + look, r.lane, _p);
    _f.set(d.fwd, 0, 0).applyQuaternion(car.quat);
    const dx = _p[0] - p.x, dz = _p[1] - p.z;
    const ang = Math.atan2(_f.x * dz - _f.z * dx, _f.x * dx + _f.z * dz);   // + = esquerda
    // a física diz: esterço positivo gira para a esquerda (anti-horário visto de cima)
    const want = Math.max(-1, Math.min(1, (-ang) / Math.max(0.05, d.steerMax()) * 1.2));
    d.steer += (want - d.steer) * Math.min(1, dt * 8);
    // contramão (rodou): volta na direção certa devagar
    C.point(s, 0, _q);
    const along = _f.x * _q[2] + _f.z * _q[3];
    if (along < 0.2) tgt = Math.min(tgt, 12);
    // fora da pista (grama ou parede): volta para o asfalto
    if (Math.abs(lnow) > HW + 1) tgt = Math.min(tgt, 18);
    d.thr = sp < tgt - 1 ? 1 : sp > tgt + 3 ? -0.7 : 0.25;
    // virou ou travou: espera um pouco e volta para a pista (se o carro ainda anda)
    _u.set(0, 1, 0).applyQuaternion(car.quat);
    r.flipT = _u.y < 0.45 ? r.flipT + dt : 0;
    // preso: quase não andou nos últimos 4 segundos (encostado no muro, atravessado, sem roda)
    r.stuckT += dt;
    let stuck = false;
    if (r.stuckT > 4) { stuck = wrap(s - r.chkS) < 10 || wrap(s - r.chkS) > LAP - 10; r.stuckT = 0; r.chkS = s; }
    if (r.flipT > 3 || stuck) {
      if (d.hp < 12 || d.wheels.filter((w) => w.lost).length >= 2 || car.burn > 0) { r.out = true; return; }
      this.place(r, s - 6, Math.max(-lim, Math.min(lim, lnow)));
      r.chkS = s - 6;
      r.flipT = r.stuckT = 0;
      this.g.fx.poof(car.pos.x, car.pos.y, car.pos.z);
    }
  }

  update(dt: number) {
    if (this.keyEdge('KeyB')) this.state === 'over' ? this.highlights(() => {}) : this.instant();
    if (this.replay) {
      const skip = this.keyEdge('Enter') || this.keyEdge('NumpadEnter');
      if (skip || !this.replay.update(dt)) this.stopReplay();
      else { this.repHud(); return; }
    }
    if (this.keyEdge('KeyC')) {
      this.tv = this.tv ? null : new LiveTV(this.c, this.g.world, this.g.render.camera);
      if (!this.tv) { const cam = this.g.render.camera; cam.fov = this.fov0; cam.updateProjectionMatrix(); }
      this.big(this.tv ? 'Câmera de TV' : 'Câmera do carro', 'ready', 1.2);
    }
    this.t += dt;
    if (this.state !== 'count') this.rec.tick(dt);
    if (this.state === 'count') {
      const c = 3 - Math.floor(this.t);
      this.big(c > 0 ? String(c) : 'Vai!', c > 0 ? 'ready' : 'go');
      this.me.thr = 0; this.me.hand = true;
      if (this.t >= 3) { this.state = 'go'; this.g.sfx.cannon?.(); }
    }
    this.bigT -= dt;
    if (this.bigT <= 0) this.el.querySelector<HTMLElement>('.rbig')!.textContent = '';
    for (const r of this.racers) {
      if (r.d !== this.me) r.d.update(dt);
      if (r.car.dead && !r.out) { r.out = true; this.rec.mark(r.car, 30, 'boom'); }
      if (!r.car.dead && this.state === 'go') { _u.set(0, 1, 0).applyQuaternion(r.car.quat); if (_u.y < 0.1) this.rec.mark(r.car, 20, 'flip'); }
      // guincho: o destroço some da pista um tempo depois (o que está pegando fogo queima antes)
      if (r.out && !r.car.dead && !r.me) {
        r.towT += dt;
        if (r.towT > (r.car.burn > 0 ? 16 : 8)) { const c = r.car.pos; this.g.fx.poof(c.x, c.y, c.z); this.g.vehicles.kill(r.car); }
      }
      if (r.out || r.car.dead) continue;
      const LAP = this.c.lap, wrap = this.wrap;
      const s = this.c.param(r.car.pos.x, r.car.pos.z, r.s);
      const a0 = wrap(r.s - this.c.start), a1 = wrap(s - this.c.start);
      if (this.state !== 'count') {
        if (a0 > LAP * 0.75 && a1 < LAP * 0.25) this.lapUp(r);
        else if (a0 < LAP * 0.25 && a1 > LAP * 0.75) r.lap--;
      }
      r.s = s;
      r.prog = r.done ? 1e9 - r.done : r.lap * LAP + a1;
    }
    // jogador: o motor só solta depois da contagem
    if (this.state === 'count' && this.me.car) { this.me.thr = 0; this.me.hand = true; }
    if (this.state === 'go' && this.racers.every((r) => r.done || r.out || r.car.dead)) this.finish();
    if (this.state === 'over' && (this.keyEdge('Enter') || this.keyEdge('NumpadEnter'))) this.onAgain?.();
    this.hud();
    this.sounds();
    const meCar = this.me.car ?? this.racers.find((r) => r.me)?.car;
    if (this.tv && meCar && !meCar.dead) this.tv.update(meCar, dt);
  }

  private keyEdge(code: string) {
    if (!this.ctl.keys.has(code)) return false;
    this.ctl.keys.delete(code);
    return true;
  }

  /** B: revê o último lance (ou os últimos segundos do jogador) em câmera lenta */
  private instant() {
    if (this.state === 'count' || this.rec.dur < 2) return;
    const T = this.rec.t, ev = this.rec.events.filter((e) => T - e.t < 10).sort((a, b) => b.v - a.v)[0];
    const me = this.racers.findIndex((r) => r.me);
    const car = ev ? ev.car : Math.max(0, me);
    const mid = ev ? ev.t : T - 3;
    this.startReplay([{ t0: Math.max(0, mid - 3.5), t1: Math.min(this.rec.dur - 0.05, mid + 2.5), car, speed: 0.55, title: ev ? `Lance de ${this.racers[ev.car].name}` : 'Replay' }], () => {});
  }

  /** fim de corrida: os melhores lances, um atrás do outro */
  private highlights(done: () => void) {
    const best = this.rec.best(4);
    if (!best.length) { done(); return; }
    this.startReplay(best.map((e) => ({ t0: Math.max(0, e.t - 3), t1: Math.min(this.rec.dur - 0.05, e.t + 3.5), car: e.car, speed: 0.45, title: `${e.kind === 'boom' ? 'Explosão' : e.kind === 'flip' ? 'Capotagem' : 'Pancada'} · ${this.racers[e.car].name}` })), done);
  }

  private startReplay(shots: { t0: number; t1: number; car: number; speed: number; title: string }[], done: () => void) {
    if (this.replay) this.stopReplay();
    this.replay = new Replay(this.rec, this.c, this.g.world, this.g.render.camera, shots, Math.random() < 0.5 ? 'side' : 'heli');
    this.afterReplay = done;
    this.g.sfx.pack([]);
    this.el.classList.add('replay');
  }

  private stopReplay() {
    const r = this.replay;
    if (!r) return;
    this.replay = null;
    r.end(this.fov0);
    this.el.classList.remove('replay');
    this.el.querySelector<HTMLElement>('.rrep')!.textContent = '';
    const f = this.afterReplay; this.afterReplay = null;
    f?.();
  }

  private repHud() {
    const s = this.replay?.shot;
    const e = this.el.querySelector<HTMLElement>('.rrep')!;
    const txt = `<b>● REPLAY</b><span>${s?.title ?? ''}</span><i>Enter pula</i>`;
    if (e.innerHTML !== txt) e.innerHTML = txt;
  }

  /** ronco dos 4 carros mais perto da câmera (volume, lado e Doppler) */
  private sounds() {
    const cam = this.g.render.camera, cp = cam.position;
    _f.set(1, 0, 0).applyQuaternion(cam.quaternion);   // direita da câmera
    const lv = this.me.car?.vel;
    const near = this.racers.filter((r) => !r.me && !r.car.dead && !r.out).map((r) => ({ r, d: r.car.pos.distanceTo(cp) })).filter((o) => o.d < 130).sort((a, b) => a.d - b.d).slice(0, 4);
    this.g.sfx.pack(near.map(({ r, d }): MotorState | null => {
      _u.subVectors(cp, r.car.pos).divideScalar(Math.max(0.1, d));   // do carro para quem ouve
      let vr = r.car.vel.dot(_u);
      if (lv) vr -= lv.dot(_u);
      if (!r.d.box) return null;
      const dop = Math.max(0.8, Math.min(1.25, 450 / (450 - vr)));   // som a ~450 u/s, um pouco exagerado
      return r.d.motorState(1 / (1 + (d / 18) ** 1.25), Math.max(-1, Math.min(1, -_u.dot(_f) * 1.2)), dop, d);
    }).filter((m): m is MotorState => !!m));
  }

  private lapUp(r: Racer) {
    r.lap++;
    if (r.lap >= this.laps && !r.done) {
      r.done = ++this.order;
      if (r.me) {
        this.big(`${r.done}º lugar`, 'go', 4);
        // o jogador chegou: os outros terminam a volta em ritmo de bandeira
        setTimeout(() => { if (this.state === 'go') this.finish(); }, 6000);
      } else if (r.done === 1) this.big(`${r.name} venceu`, 'ready', 2.5);
    } else if (r.me && r.lap === this.laps - 1) this.big('Última volta', 'ready', 2);
  }

  private finish() {
    if (this.state === 'over') return;
    this.state = 'over';
    this.tv = null;
    this.highlights(() => this.results());
  }

  private results() {
    const rank = this.ranking();
    const end = this.el.querySelector<HTMLElement>('.rend')!;
    end.innerHTML = `<h2>Bandeira quadriculada</h2><ol>${rank.map((r, i) => `<li class="${r.me ? 'me' : ''}"><b>${i + 1}º</b><span>${r.name}</span><i>${r.done ? 'chegou' : r.out || r.car.dead ? 'abandonou' : `volta ${Math.max(1, r.lap + 1)}`}</i></li>`).join('')}</ol><p><kbd>Enter</kbd> correr de novo · <kbd>B</kbd> melhores lances · <kbd>Esc</kbd> menu</p>`;
    end.hidden = false;
  }

  ranking() {
    return this.racers.slice().sort((a, b) => {
      const ao = a.out || a.car.dead, bo = b.out || b.car.dead;
      if (a.done || b.done) return (a.done || 1e9) - (b.done || 1e9);
      if (ao !== bo) return ao ? 1 : -1;
      return b.prog - a.prog;
    });
  }

  private big(txt: string, cls: string, t = 1) {
    const b = this.el.querySelector<HTMLElement>('.rbig')!;
    if (b.textContent !== txt) { b.textContent = txt; b.className = 'rbig ' + cls; }
    this.bigT = t;
  }

  private hudT = 0;
  private hud() {
    const now = performance.now();
    if (now - this.hudT < 120) return;
    this.hudT = now;
    const rank = this.ranking();
    const me = this.racers.find((r) => r.me);
    const q = (c: string) => this.el.querySelector<HTMLElement>('.' + c)!;
    if (me) {
      const pos = rank.indexOf(me) + 1;
      q('rpos').textContent = `${pos}º`;
      q('rlap').textContent = `Volta ${Math.max(1, Math.min(this.laps, me.lap + 1))}/${this.laps} · ${this.racers.length} carros`;
      q('rspd').textContent = `${kmh(this.me.speed)} km/h`;
    }
    q('rboard').innerHTML = rank.slice(0, 6).concat(me && !rank.slice(0, 6).includes(me) ? [me] : []).map((r) => `<li class="${r.me ? 'me' : ''}${r.out || r.car.dead ? ' out' : ''}"><b>${rank.indexOf(r) + 1}</b>${r.name}</li>`).join('');
  }

  dispose() {
    if (this.replay) { this.replay.end(this.fov0); this.replay = null; }
    if (this.tv) { const cam = this.g.render.camera; cam.fov = this.fov0; cam.updateProjectionMatrix(); this.tv = null; }
    for (const r of this.racers) {
      if (r.d === this.me) { this.me.exit(); this.me.top = 0; this.me.engine = null; }
      else r.d.clear();
      if (!r.car.dead) this.g.vehicles.kill(r.car);
    }
    this.racers = [];
    this.g.sfx.pack([]);
    this.el.hidden = true;
    this.el.innerHTML = '';
  }
}
