// Uma luta do modo Titãs: heróis (você + bots) num mapa qualquer, câmera de ombro, HUD de barras,
// efeitos (ondas de choque, rastros, raios dos olhos, bolas de fogo, pedras arremessadas) e o placar de vidas.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Controls } from '../controls';
import { Hero, FEET, type Arena } from './hero';
import { HeroBrain } from './brain';
import type { NetLink } from './net';
import { HEROES, heroById } from './heroes';
import { Gibs } from '../fps/gibs';
import { Lightning } from '../forces';
import { explode } from '../destroy';
import { raycast } from '../raycast';
import { SX, SY, SZ } from '../config';
import { M, KIND, K_BEDROCK } from '../materials';
import { carve, dominant } from '../destroy';
import type { Car } from '../vehicles';
import { CityLife } from './life';
import { P } from '../fps/body';
import { Weather } from './weather';
import { CHAPTERS, type Line } from './story';

export interface DuelCfg {
  hero: string; map: string; mode: 'ffa' | 'teams' | 'free'; foes: number; allies: number; lives: number; diff: number;
  /** heróis dos adversários, em ordem (opcional) */ foeIds?: string[];
  /** herói do jogador 2 (tela dividida); sem ele, joga um só */ p2?: string;
  /** escolhas do menu: dois jogadores e o herói do segundo */ split?: boolean; hero2?: string;
  /** aliados em ordem (opcional) */ allyIds?: string[];
  /** modo história: número do capítulo */ story?: number;
  /** horário: -1 = o do mapa, 0..3 = manhã, meio-dia, pôr do sol, noite, 4 = sorteado */ tod?: number;
  /** clima: 0 limpo, 1 chuva, 2 temporal, 3 sorteado */ weather?: number;
}
export const DEFAULT_DUEL: DuelCfg = { hero: 'aurora', map: 'cidade', mode: 'ffa', foes: 1, allies: 0, lives: 3, diff: 1 };
export const DIFF_T = ['Fácil', 'Normal', 'Difícil'];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const UP = new THREE.Vector3(0, 1, 0);
const TEAM_HUE = ['#5aa8ff', '#ff5a5a', '#5aff9a', '#ffd25a', '#d25aff', '#5affef'];

interface Fx { m: THREE.Mesh; t: number; life: number; kind: number; r: number }
/** Câmera de um jogador neste quadro. */
export interface View { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number }
/** Um jogador neste computador: herói, câmera e comandos (o 1 usa teclado e mouse; o 2, um controle). */
export interface Local {
  h: Hero; i: number;
  look: { yaw: number; pitch: number };
  keys: Set<string>; edges: Set<string>;
  mouseL: boolean; mouseR: boolean;
  /** analógico de andar (x: direita, y: para baixo) */
  move: THREE.Vector2;
  camOff: THREE.Vector3; camInit: boolean; fov: number; spec: Hero | null;
  view: View;
}
interface Ball { m: THREE.Mesh; p: THREE.Vector3; v: THREE.Vector3; owner: Hero; t: number }
interface Rock { b: any; owner: Hero; t: number }
interface Thrown { car: Car; owner: Hero; t: number; hit: Set<number> }

const ringGeo = new THREE.SphereGeometry(1, 24, 12);
const discGeo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5); // lookAt aponta o +Z para o alvo
const ballGeo = new THREE.IcosahedronGeometry(1, 1);
const addMat = (c: number, o = 1) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

/** HUD (DOM), feito uma vez. */
class Hud {
  root: HTMLElement; bars: HTMLElement; abil: HTMLElement; feed: HTMLElement; big: HTMLElement; end: HTMLElement; tags: HTMLElement; cross: HTMLElement; mark: HTMLElement; hint: HTMLElement; dlg: HTMLElement; boss: HTMLElement;
  cross2: HTMLElement; count: HTMLElement; loc: HTMLElement[];
  constructor() {
    this.root = document.getElementById('titan') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'titan' }));
    this.root.innerHTML = '<div class="tbars"></div><div class="ttags"></div><div class="tcross"><i></i></div><div class="tcross c2"><i></i></div><div class="tmark"></div><ol class="tfeed"></ol><div class="tcount"></div><div class="tbig"></div><div class="tabil"></div><div class="tloc l0"></div><div class="tloc l1"></div><div class="thint"></div><div class="tend" hidden></div><div class="tdlg" hidden></div><div class="tboss" hidden><b></b><span></span><i><u></u></i></div><div class="tflash"></div>';
    const q = (c: string) => this.root.querySelector('.' + c) as HTMLElement;

    this.bars = q('tbars'); this.abil = q('tabil'); this.feed = q('tfeed'); this.big = q('tbig'); this.end = q('tend'); this.tags = q('ttags'); this.cross = q('tcross'); this.mark = q('tmark'); this.hint = q('thint'); this.dlg = q('tdlg'); this.boss = q('tboss');
    this.cross2 = q('c2'); this.count = q('tcount'); this.loc = [q('l0'), q('l1')];
    this.root.hidden = true;
  }
}
let hud: Hud | null = null;

export class Duel implements Arena {
  heroes: Hero[] = [];
  me: Hero | null = null;
  brains = new Map<Hero, HeroBrain>();
  gibs: Gibs; sky: Lightning;
  weather: Weather | null = null;
  private fx: Fx[] = []; private balls: Ball[] = []; private rocks: Rock[] = []; private cars: Thrown[] = [];
  life: CityLife | null = null;
  private beams = new Map<Hero, THREE.Mesh[]>();
  private stopT = 0;
  /** soco na câmera (zoom), flash na tela e câmera lenta do nocaute */
  private kick = 0; private flashK = 0; private koSlow = 0; private flashEl!: HTMLElement;
  over = false; paused = false; time = 0;
  private respawnQ: { h: Hero; t: number }[] = [];
  private hud: Hud;
  private feedL: { txt: string; t: number }[] = [];
  private bigT = 0;
  private tagEls = new Map<Hero, HTMLElement>();
  private hudT = 0;
  /** quem joga neste computador (1 ou 2, na tela dividida) */
  locals: Local[] = [];
  get split() { return this.locals.length > 1; }
  get free() { return this.cfg.mode === 'free'; }
  /** teste: um bot joga no seu lugar */
  auto = false;
  autoplay(diff = 2) { this.auto = true; for (const L of this.locals) this.brains.set(L.h, new HeroBrain(L.h, diff)); }
  /** online: a ligação com a sala (null = luta só sua) */
  net: NetLink | null = null;
  private netT = 0;
  onLeave: (() => void) | null = null;
  onAgain: (() => void) | null = null;

  constructor(public g: Game, public ctl: Controls, public cfg: DuelCfg, net: NetLink | null = null) {
    hud ??= new Hud();
    this.hud = hud;
    this.flashEl = hud.root.querySelector(".tflash") as HTMLElement;
    this.gibs = new Gibs(g);
    this.sky = new Lightning(g);
    g.duel = true;
    const cam = g.render.camera;
    cam.near = 0.15; cam.far = 1800; cam.updateProjectionMatrix();
    // times: no "todos contra todos" cada um é o seu time
    const ffa = cfg.mode === 'ffa', free = cfg.mode === 'free';
    if (free) { cfg.foes = 0; cfg.allies = 0; }
    const two = !!cfg.p2 && !net;
    const mine = heroById(cfg.hero);
    const pool = HEROES.filter((h) => h.id !== mine.id);
    const pick = (i: number) => (i < pool.length ? pool[i] : HEROES[(Math.random() * HEROES.length) | 0]);
    const order = [...pool].sort(() => Math.random() - 0.5);
    const used = new Map<string, number>();
    const nameOf = (id: string, base: string) => { const n = (used.get(id) ?? 0) + 1; used.set(id, n); return n > 1 ? `${base} ${['', '', 'II', 'III', 'IV', 'V', 'VI'][n] ?? n}` : base; };
    used.set(mine.id, 1);
    this.net = net;
    let k = 0;
    if (net) {
      // online: só o seu herói (e os bots, se a sala é sua); os outros chegam pela sala
      net.hooks = {
        heroes: () => this.heroes,
        makeRemote: (id, s) => this.addRemote(id, s),
        removeRemote: (h) => this.dropRemote(h),
        spawnAt: (h, x, y, z, yaw) => h.spawn(x, y, z, yaw),
      };
      const id = net.me + '.h';
      this.me = this.add(new Hero(this, mine, net.teamOf(id), net.myName, true), cfg);
      this.me.netId = id;
      if (net.isHost) for (let i = 0; i < net.hc.bots; i++) {
        const d = order[k++ % order.length] ?? pick(i), bid = `${net.me}.b${i}`;
        const h = this.add(new Hero(this, d, net.teamOf(bid), nameOf(d.id, d.name)), cfg);
        h.netId = bid;
      }
      const slot = Math.max(0, net.hc.ids.indexOf(net.me)), all = Math.max(2, net.expected);
      this.heroes.forEach((h, i) => this.place(h, h.isPlayer ? slot : net.hc.ids.length + i - 1, all, true));
    } else this.me = this.add(new Hero(this, mine, 0, two ? 'Jogador 1' : 'Você', true), cfg);
    this.locals.push(this.mkLocal(this.me, 0, ctl, ctl.keys, ctl.padMove));
    if (two) {
      // jogador 2: no "todos contra todos" é adversário; em equipes e no livre, joga junto
      const h2 = this.add(new Hero(this, heroById(cfg.p2!), ffa ? 1 : 0, 'Jogador 2', true), cfg);
      this.locals.push(this.mkLocal(h2, 1, { yaw: 0, pitch: -0.1 }, new Set(), new THREE.Vector2()));
    }
    const fo = ffa ? this.locals.length : 1;
    if (!net && !ffa && !free) for (let i = 0; i < cfg.allies; i++) { const d = cfg.allyIds?.[i] ? heroById(cfg.allyIds[i]) : order[k++ % order.length] ?? pick(i); this.add(new Hero(this, d, 0, nameOf(d.id, d.name)), cfg); }
    if (!net) for (let i = 0; i < cfg.foes; i++) { const d = cfg.foeIds?.[i] ? heroById(cfg.foeIds[i]) : order[k++ % order.length] ?? pick(i); this.add(new Hero(this, d, ffa ? i + fo : 1, nameOf(d.id, d.name)), cfg); }
    if (ffa && !net) this.me.team = 0;
    // cada um nasce caindo do céu num canto da arena
    const n = this.heroes.length;
    if (!net) this.heroes.forEach((h, i) => this.place(h, i, n, true));
    this.hud.root.hidden = false; this.hud.root.classList.remove('over');
    this.hud.end.hidden = true;
    this.hud.feed.innerHTML = ''; this.hud.big.textContent = '';
    this.hud.tags.innerHTML = '';
    this.hud.root.classList.toggle('split', this.split);
    this.hud.root.classList.toggle('free', free);
    this.hud.count.textContent = '';
    this.buildBars();
    this.buildAbil();
    this.life = new CityLife(g, ['cidade', 'londres', 'paris', 'ponte'].includes(g.map?.id ?? cfg.map));
    this.weather = new Weather(g, this.sky, net ? -1 : cfg.tod ?? -1, net ? 0 : cfg.weather ?? 0);
    for (const L of this.locals) { L.look.yaw = L.h.yaw; L.look.pitch = -0.1; }
    g.sfx.setWar(false);
    if (cfg.story != null && CHAPTERS[cfg.story]) {
      const ch = CHAPTERS[cfg.story];
      for (const h of this.heroes) if (h.team !== this.me!.team) h.lives = ch.foeLives;
      // todo mundo chega no chão antes da conversa
      for (let i = 0; i < 150; i++) for (const h of this.heroes) h.update(1 / 60);
      this.say(ch.intro, () => { this.big(ch.title, ch.sub, 2.6); this.tip = ch.tip; this.tipT = 10; this.hud.hint.textContent = ch.tip; });
    } else if (free) this.big(this.split ? 'Destruição livre' : mine.name, 'Sem adversários · derrube a cidade inteira', 2.6);
    else if (this.split) this.big('Tela dividida', ffa ? 'Jogador 1 contra Jogador 2' : 'Os dois juntos', 2.6);
    else this.big(`${mine.name}`, 'Derrube todos · a cidade é o ringue', 2.6);
  }

  private mkLocal(h: Hero, i: number, look: { yaw: number; pitch: number }, keys: Set<string>, move: THREE.Vector2): Local {
    return { h, i, look, keys, edges: new Set(), mouseL: false, mouseR: false, move, camOff: new THREE.Vector3(), camInit: false, fov: 72, spec: null, view: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 72 } };
  }
  /** como o herói aparece no placar */
  label(h: Hero) { return h.isPlayer && !this.split ? 'Você' : h.name; }

  private add(h: Hero, cfg: DuelCfg) {
    h.lives = cfg.mode === 'free' ? 1 : cfg.lives;
    h.body.onGib = (spec) => this.gibs.spawn(spec);
    this.heroes.push(h);
    if (!h.isPlayer && !h.remote) this.brains.set(h, new HeroBrain(h, cfg.diff));
    return h;
  }

  /** Herói de outro jogador (marionete). */
  private addRemote(id: string, s: { hero: string; team: number; name: string }) {
    const h = new Hero(this, heroById(s.hero), s.team, s.name);
    h.remote = true; h.netId = id; h.lives = this.cfg.lives;
    h.body.onGib = (spec) => this.gibs.spawn(spec);
    this.heroes.push(h);
    this.buildBars();
    return h;
  }
  private dropRemote(h: Hero) {
    h.dispose();
    this.heroes = this.heroes.filter((x) => x !== h);
    const ms = this.beams.get(h);
    if (ms) for (const m of ms) { m.removeFromParent(); (m.material as THREE.Material).dispose(); }
    this.beams.delete(h);
    this.tagEls.get(h)?.remove(); this.tagEls.delete(h);
    for (const L of this.locals) if (L.spec === h) L.spec = null;
    this.buildBars();
    this.feedL.unshift({ txt: `${h.name} saiu`, t: 5 }); this.feedL.length = Math.min(5, this.feedL.length); this.renderFeed();
    this.checkEnd();
  }

  /** Nascimento: em volta do centro do mapa, caindo do céu (o gigante já de pé). */
  private place(h: Hero, i: number, n: number, first: boolean) {
    const c = this.g.gen?.center;
    const cx = c ? c[0] : SX / 2, cz = c ? c[2] : SZ / 2;
    let best: [number, number, number] | null = null;
    for (let tries = 0; tries < 30; tries++) {
      const a = (first ? (i / n) * Math.PI * 2 : Math.random() * Math.PI * 2) + (Math.random() - .5) * 0.5;
      const r = 26 + Math.random() * 40 + (n > 4 ? 15 : 0);
      const x = Math.max(12, Math.min(SX - 12, cx + Math.cos(a) * r)), z = Math.max(12, Math.min(SZ - 12, cz + Math.sin(a) * r));
      const top = this.top(x, z);
      if (top < 0) continue;
      // longe dos inimigos vivos
      let near = 1e9;
      for (const o of this.heroes) if (o !== h && o.alive) near = Math.min(near, Math.hypot(o.pos.x - x, o.pos.z - z));
      if (!best || near > 30) { best = [x, top, z]; if (near > 30) break; }
    }
    const [x, top, z] = best ?? [cx, 40, cz];
    const y = h.sc > 2 ? top + FEET * h.sc + 0.5 : Math.min(SY + 60, top + FEET * h.sc + 34 + Math.random() * 10);
    const yaw = Math.atan2(-(cx - x), -(cz - z));
    h.spawn(x, y, z, yaw);
    if (h.def.fly && !first) h.flying = true;
  }
  private top(x: number, z: number) {
    const w = this.g.world, xi = Math.floor(x), zi = Math.floor(z);
    for (let y = SY - 1; y > 0; y--) { const m = w.get(xi, y, zi); if (m && w.solid(xi, y, zi)) return y + 1; if (m === M.WATER) return y + 1; }
    return 1;
  }

  // ================= Arena =================
  hitStop(t: number) { this.stopT = Math.max(this.stopT, t); }
  dist(x: number, y: number, z: number) {
    _v.set(x, y, z);
    if (!this.split) return this.g.render.camera.position.distanceTo(_v);
    let d = 1e9;
    for (const L of this.locals) d = Math.min(d, L.view.pos.distanceTo(_v));
    return d;
  }
  shake(k: number, x: number, y: number, z: number) {
    const d = this.dist(x, y, z);
    const r = this.g.render;
    r.shake = Math.max(r.shake, k * Math.max(0, 1 - d / 220) * 2.2);
  }
  /** Impacto de verdade: congela, dá um soco na lente, pisca a tela e levanta uma onda de poeira. k ~ 0.3 (leve) .. 2 (brutal). */
  impact(k: number, x: number, y: number, z: number) {
    const d = this.dist(x, y, z), near = Math.max(0, 1 - d / 160);
    if (near <= 0) return;
    const kk = k * near;
    this.kick = Math.min(2.2, Math.max(this.kick, kk));
    if (kk > 0.6) this.flashK = Math.min(0.5, Math.max(this.flashK, (kk - 0.4) * 0.3));
    this.hitStop(Math.min(0.3, 0.03 + k * 0.1));
    if (k >= 0.8) {
      const fx = this.g.fx, n = Math.round(6 + k * 6), R = 1.5 + k * 1.5;
      let gy = y; const w = this.g.world;
      for (let i = 0; i < 6 && gy > 1 && !w.solid(Math.floor(x), Math.floor(gy) - 1, Math.floor(z)); i++) gy -= 1;
      const ground = y - gy < 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.3, sp = 18 + k * 14;
        const cy = ground ? gy + 0.4 : y;
        fx.cloud(x + Math.cos(a) * R, cy, z + Math.sin(a) * R, Math.cos(a) * sp, ground ? 1.5 : Math.random() * 6 - 3, Math.sin(a) * sp, 2.2 + k * 1.2, 0.7 + k * 0.3, 0.62, 0.58, 0.52, 0.42, 3);
      }
      this.ring(x, ground ? gy + 0.3 : y, z, 3 + k * 4, 0xfff0d8, 0.3 + k * 0.08);
    }
  }
  ring(x: number, y: number, z: number, r: number, color: number, life = 0.4) {
    const m = new THREE.Mesh(ringGeo, addMat(color, 0.35));
    m.position.set(x, y, z); m.scale.setScalar(r * 0.2); m.renderOrder = 6;
    this.g.render.scene.add(m);
    this.fx.push({ m, t: 0, life, kind: 0, r });
    const d = new THREE.Mesh(discGeo, addMat(color, 0.55));
    d.position.set(x, y, z); d.scale.setScalar(r * 0.2); d.renderOrder = 6;
    this.g.render.scene.add(d);
    this.fx.push({ m: d, t: 0, life: life * 1.2, kind: 1, r: r * 1.15 });
  }
  streak(a: THREE.Vector3, b: THREE.Vector3, color: number, w = 0.25) {
    const m = new THREE.Mesh(boxGeo, addMat(color, 0.9));
    m.position.copy(a);
    const l = a.distanceTo(b);
    if (l < 0.05) return;
    m.lookAt(b); m.scale.set(w, w, l); m.renderOrder = 6;
    this.g.render.scene.add(m);
    this.fx.push({ m, t: 0, life: 0.28, kind: 2, r: w });
  }
  fireball(o: THREE.Vector3, d: THREE.Vector3, owner: Hero) {
    const m = new THREE.Mesh(ballGeo, addMat(0xff8a2a, 1));
    m.scale.setScalar(0.9); m.position.copy(o);
    this.g.render.scene.add(m);
    this.balls.push({ m, p: o.clone(), v: d.clone().multiplyScalar(88), owner, t: 0 });
    this.g.sfx.whoosh();
  }
  rock(b: unknown, owner: Hero) { this.rocks.push({ b, owner, t: 0 }); }
  // ================= conversa (modo história) =================
  talk: { lines: Line[]; i: number; t: number; then: () => void } | null = null;
  private tip = ''; private tipT = 0;
  /** fim de capítulo: próximo */
  onNext: (() => void) | null = null;
  /** capítulo vencido (para salvar o progresso) */
  onWin: ((i: number) => void) | null = null;
  /** Passa a conversa (uma fala de cada vez, câmera em quem fala) e depois chama `then`. */
  say(lines: Line[], then: () => void) {
    if (!lines.length) { then(); return; }
    this.talk = { lines, i: 0, t: 0, then };
    this.hud.root.classList.add('cine', 'talking');
    this.releaseAll();
    this.showLine();
  }
  private showLine() {
    const T = this.talk!, who = T.lines[T.i][0];
    const h = who ? this.heroes.find((x) => x.def.id === who) ?? null : null;
    const name = who ? heroById(who).name : '', col = who ? heroById(who).color : '#d8d2c4';
    const e = this.hud.dlg;
    e.hidden = false;
    e.innerHTML = `${name ? `<b style="color:${col}">${esc(name)}</b>` : ''}<p class="${name ? '' : 'narr'}"></p><small>${T.i < T.lines.length - 1 ? 'clique, espaço ou A para continuar' : 'clique, espaço ou A para seguir'}</small>`;
    T.t = 0;
    // câmera em quem fala (o narrador mostra o jogador e o adversário)
    const me = this.me!;
    const sp = h ?? me;
    const other = this.heroes.find((x) => x.team !== sp.team) ?? sp;
    this.cine = { by: sp, v: h ? sp : other, t: 0.5, talk: true };
  }
  private talkUpdate(dt: number) {
    const T = this.talk!, txt = T.lines[T.i][1];
    T.t += dt;
    const n = Math.min(txt.length, Math.floor(T.t * 55));
    const p = this.hud.dlg.querySelector('p');
    if (p && p.textContent!.length !== n) p.textContent = txt.slice(0, n);
    if (this.cine) this.cine.t += dt * 0.4;
  }
  private nextLine() {
    const T = this.talk!;
    // o primeiro clique termina de escrever a fala
    if (T.t * 55 < T.lines[T.i][1].length) { T.t = 99; return; }
    T.i++;
    if (T.i < T.lines.length) { this.showLine(); return; }
    this.talk = null; this.cine = null;
    this.hud.dlg.hidden = true;
    this.hud.root.classList.remove('cine', 'talking');
    T.then();
  }

  /** Golpe final: nome na tela, faixas de cinema e câmera girando em volta dos dois. */
  private cine: { by: Hero; v: Hero; t: number; talk?: boolean } | null = null;
  finisher(by: Hero, v: Hero) {
    this.cine = { by, v, t: 0 };
    this.big(by.def.fin, by.def.name, 2.2);
    this.hud.root.classList.add('cine');
  }
  thrown(car: Car, owner: Hero) { this.cars.push({ car, owner, t: 0, hit: new Set() }); }
  /** Carros arremessados: atropelam heróis e furam paredes até perder o embalo. */
  private updateCars(dt: number) {
    const g = this.g;
    for (const r of this.cars) {
      r.t += dt;
      const car = r.car, s = car.vel.length();
      if (car.dead || r.t > 4 || (s < 12 && r.t > 0.3)) { r.t = 99; continue; }
      for (const e of r.owner.enemies()) {
        if (r.hit.has(e.id)) continue;
        e.closest(car.pos, _w);
        if (_w.distanceTo(car.pos) > car.radius * 0.8 + e.rad) continue;
        r.hit.add(e.id);
        const dir = car.vel.clone().normalize(); dir.y += 0.25; dir.normalize();
        this.hit(e, r.owner, 24 + s * 0.2, dir, Math.min(120, s * 0.8 / Math.sqrt(e.mass) + 18), 2, _w.clone(), 'carro');
        this.impact(1.2, _w.x, _w.y, _w.z); this.shake(0.4, _w.x, _w.y, _w.z);
        g.sfx.hit(2, 1.2, this.dist(_w.x, _w.y, _w.z));
        car.vel.multiplyScalar(0.55);
      }
      // parede no caminho: o carro abre caminho e perde embalo
      if (s > 18) {
        const R = car.radius * 0.75, p = car.pos;
        const ax = p.x + car.vel.x / s * R * 0.6, ay = p.y + car.vel.y / s * R * 0.6, az = p.z + car.vel.z / s * R * 0.6;
        const w = g.world;
        let solid = false;
        for (let y = Math.floor(ay - R); y <= ay + R && !solid; y += 2) for (let z = Math.floor(az - R); z <= az + R && !solid; z += 2) for (let x = Math.floor(ax - R); x <= ax + R; x += 2) if (w.solid(x, y, z)) { solid = true; break; }
        if (solid) {
          const res = carve(g, ax, ay, az, R, { speed: 6 + s * 0.2, push: [car.vel.x * 0.3, 2, car.vel.z * 0.3], noise: 0.35, pChance: 0.5, maxP: 220, dust: 6, filter: (m) => KIND[m] !== K_BEDROCK });
          if (res.count) {
            g.stats.destroyed += res.count;
            g.sfx.hit(dominant(res), Math.min(1.3, 0.4 + res.count / 60), this.dist(ax, ay, az));
            this.shake(Math.min(0.5, res.count / 200), ax, ay, az);
            car.vel.multiplyScalar(Math.max(0.6, 1 - res.count * 0.0025));
          }
        }
      }
    }
    this.cars = this.cars.filter((x) => x.t < 99);
  }
  bolt(x: number, z: number, owner: Hero) {
    const top = this.top(x, z);
    this.sky.fire(x, top, z, 1.4);
    this.g.sfx.thunder(this.dist(x, top, z));
    this.shake(0.4, x, top, z);
    for (const e of owner.enemies()) {
      const d = Math.hypot(e.pos.x - x, e.pos.z - z);
      if (d > 7 + e.rad) continue;
      this.hit(e, owner, 20 * (1 - d / 10) + 6, _v.set((e.pos.x - x) / (d + 0.5) * 0.5, 1, (e.pos.z - z) / (d + 0.5) * 0.5).normalize(), 28, 1, e.chest.clone(), 'raio');
    }
  }
  hit(v: Hero, by: Hero | null, dmg: number, dir: THREE.Vector3, kb: number, kind: number, at: THREE.Vector3, how: string) {
    // barra do golpe final: enche batendo (e um pouco apanhando)
    if (how !== 'golpe final' && v.alive && v.shield <= 0) {
      if (by && by !== v && !by.fin) by.meter = Math.min(1, by.meter + dmg / (v.kit ? 600 : 170));
      v.meter = Math.min(1, v.meter + dmg / 420);
    }
    const n = this.net;
    if (!n) { v.takeHit(by, dmg, dir, kb, kind, at, how); return; }
    // golpe de herói alheio: quem bateu é quem avisa
    if (by?.remote) return;
    if (v.remote) {
      if (!by) return;
      if (v.alive && v.shield <= 0) n.hitEvent(v, by, dmg, dir, kb, kind, at, how);
      v.takeHit(by, dmg, dir, kb, kind, at, how, true);
      return;
    }
    v.takeHit(by, dmg, dir, kb, kind, at, how);
  }
  /** Golpes que os outros jogadores avisaram. */
  private inbox() {
    const n = this.net!;
    for (const e of n.inbox) {
      const v = this.heroes.find((h) => h.netId === e.v);
      if (!v) continue;
      const by = this.heroes.find((h) => h.netId === e.b) ?? null;
      v.takeHit(by, e.dmg, e.dir, e.kb, e.kind, e.at, e.how, v.remote);
    }
    n.inbox.length = 0;
  }

  ko(v: Hero, by: Hero | null) {
    const me1 = v.isPlayer && !this.split;
    const txt = by && by !== v ? `${by.name} derrubou ${me1 ? 'você' : v.name}` : `${me1 ? 'Você caiu' : v.name + ' caiu'}`;
    this.feedL.unshift({ txt, t: 6 }); this.feedL.length = Math.min(5, this.feedL.length);
    this.renderFeed();
    // no livre, ninguém perde vida: cai e volta
    if (this.free) v.lives = 1;
    if (this.free) { if (v.isPlayer) this.big('Caiu', 'voltando…', 2); }
    else if (v.isPlayer) this.big(this.split ? `${v.name} caiu` : 'Nocaute', v.lives > 0 ? `${v.lives} ${v.lives === 1 ? 'vida' : 'vidas'} · voltando…` : 'Sem vidas', 3);
    else if (by?.isPlayer) this.big('Nocaute!', v.name, 1.6);
    this.g.sfx.explosion(1.5, this.dist(v.pos.x, v.pos.y, v.pos.z));
    this.hitStop(0.22);
    this.impact(2, v.chest.x, v.chest.y, v.chest.z);
    if (!this.net) this.koSlow = 1.1;
    if (v.lives > 0 && !v.remote) this.respawnQ.push({ h: v, t: this.free ? 2.5 : 4.5 });
    this.buildBars();
    this.checkEnd();
  }

  // ================= entrada =================
  keyDown(code: string, i = 0) {
    if (this.talk) { if (code === 'Space' || code === 'Enter' || code === 'KeyE' || code === 'NumpadEnter') this.nextLine(); return; }
    const L = this.locals[i];
    if (!L) return;
    L.edges.add(code);
    if (code === 'Tab' && this.free && !this.net) this.swapHero(L, 1);
  }
  keyUp(_code: string) { /* lido direto das teclas apertadas */ }
  mouseDown(b: number, i = 0) { if (this.talk) { if (b === 0) this.nextLine(); return; } const L = this.locals[i]; if (!L) return; if (b === 0) L.mouseL = true; if (b === 2) L.mouseR = true; }
  mouseUp(b: number, i = 0) { const L = this.locals[i]; if (!L) return; if (b === 0) L.mouseL = false; if (b === 2) L.mouseR = false; }
  releaseAll() { for (const L of this.locals) { L.mouseL = L.mouseR = false; L.edges.clear(); } }
  pause(on: boolean) { this.paused = on; if (on) { this.releaseAll(); for (const L of this.locals) { L.keys.clear(); L.move.set(0, 0); } } }

  /** Livre: troca de herói na hora, no mesmo lugar. */
  swapHero(L: Local, d: number) {
    const old = L.h;
    if (!old.alive) return;
    const ids = HEROES.map((x) => x.id);
    const def = HEROES[(ids.indexOf(old.def.id) + d + ids.length) % ids.length];
    const h = new Hero(this, def, old.team, old.name, true);
    h.lives = 1; h.body.onGib = (spec) => this.gibs.spawn(spec);
    h.spawn(old.pos.x, old.pos.y + (h.sc - old.sc) * FEET, old.pos.z, old.yaw);
    if (def.fly && old.flying) h.flying = true;
    old.dispose();
    this.heroes[this.heroes.indexOf(old)] = h;
    const ms = this.beams.get(old);
    if (ms) for (const m of ms) { m.removeFromParent(); (m.material as THREE.Material).dispose(); }
    this.beams.delete(old);
    L.h = h; if (L.i === 0) this.me = h;
    L.camInit = false;
    if (L.i === 0) this.cfg.hero = def.id; else this.cfg.p2 = def.id;
    this.buildBars(); this.buildAbil();
    this.big(def.name, def.title, 1.4);
    this.g.sfx.whoosh();
    this.onHero?.(L.i, def.id);
  }
  /** avisa quem guarda as escolhas (o herói trocado no livre fica salvo) */
  onHero: ((i: number, id: string) => void) | null = null;

  private playerInput(L: Local) {
    const h = L.h, k = L.keys, I = h.in, E = L.edges, mv = L.move;
    I.mz = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    I.mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    if (!I.mz && !I.mx && (mv.x || mv.y)) { I.mz = -mv.y; I.mx = mv.x; }
    I.up = k.has('Space'); I.down = k.has('KeyC') || k.has('ControlLeft');
    I.boost = k.has('ShiftLeft') || k.has('ShiftRight');
    I.punch = L.mouseL; I.power = L.mouseR;
    I.jump = E.has('Space'); I.special = E.has('KeyQ'); I.grab = E.has('KeyE'); I.fin = E.has('KeyR'); I.fly = E.has('KeyF');
    I.dash = E.has('ShiftLeft') || E.has('ShiftRight');
    E.clear();
    L.look.pitch = Math.max(-1.45, Math.min(1.45, L.look.pitch));
    h.yaw = L.look.yaw; h.pitch = L.look.pitch;
  }

  // ================= laço =================
  update(dt: number) {
    const net = this.net;
    if (this.paused && !net) { this.camera(0); return; }
    if (this.talk) { for (const h of this.heroes) h.kit?.skin(dt); this.weather?.rainOnly(dt, this.g.render.camera.position); this.talkUpdate(dt); this.camera(dt); this.updateFx(dt); this.hudUpdate(dt); return; }
    if (this.tipT > 0) { this.tipT -= dt; if (this.tipT <= 0) this.hud.hint.textContent = ''; }
    this.time += dt;
    const g = this.g;
    if (net) {
      net.receive(); this.inbox();
      net.send(dt); net.tally(this.heroes);
      this.netT -= dt;
      if (this.netT <= 0) { this.netT = 0.5; this.checkEnd(); }
    }
    for (const L of this.locals) {
      if (this.auto) { L.look.yaw = L.h.yaw; L.look.pitch = Math.max(-0.5, Math.min(0.3, L.h.pitch)); }
      else if (!this.paused) this.playerInput(L);
      else { const I = L.h.in; I.mx = I.mz = 0; I.up = I.down = I.boost = I.punch = I.power = I.jump = I.special = I.dash = I.fly = false; }
    }
    // congela o instante do golpe
    this.kick *= Math.exp(-dt * 9);
    this.flashK *= Math.exp(-dt * 14);
    this.flashEl.style.opacity = this.flashK > 0.01 ? this.flashK.toFixed(3) : '0';
    if (this.stopT > 0) { this.stopT -= dt; this.camera(dt); this.updateFx(dt * 0.15); this.hudUpdate(dt); return; }
    // nocaute: o mundo desacelera e volta aos poucos
    if (this.koSlow > 0) this.koSlow -= dt;
    const slow = this.koSlow > 0 ? 0.25 + 0.75 * Math.max(0, 1 - this.koSlow / 1.1) ** 2 : 1;
    const sdt = Math.min(dt, 1 / 30) * g.timeScale * slow;
    for (const [h, b] of this.brains) b.update(sdt);
    if (net) for (const h of this.heroes) if (h.remote) net.drive(h);
    for (const h of this.heroes) h.update(sdt);
    for (const h of this.heroes) h.kit?.tick(sdt);
    if (net) for (const h of this.heroes) if (h.remote) net.correct(h, sdt);
    this.separate();
    this.gibs.update(sdt);
    this.sky.update(sdt);
    this.updateBalls(sdt);
    this.updateRocks(sdt);
    this.updateCars(sdt);
    this.life?.update(sdt, this.heroes, g.render.camera.position);
    this.weather?.update(sdt, this.heroes, g.render.camera.position);
    if (this.cine) {
      this.cine.t += sdt;
      if (!this.cine.by.fin || this.cine.t > 3) { this.cine = null; this.hud.root.classList.remove('cine'); }
    }
    this.updateBeams();
    this.updateFx(sdt);
    for (const r of this.respawnQ) r.t -= dt;
    for (const r of this.respawnQ.filter((x) => x.t <= 0)) { if (this.heroes.includes(r.h)) { this.place(r.h, 0, 1, false); this.buildBars(); } }
    this.respawnQ = this.respawnQ.filter((x) => x.t > 0);
    // corpos sumindo devagar depois de um tempo
    for (const h of this.heroes) if (!h.alive && h.deadT > 4.3 && h.lives > 0) h.body.group.visible = false;
    g.render.renderer.shadowMap.needsUpdate = true;
    this.camera(dt);
    this.hudUpdate(dt);
  }

  /** Heróis não se atravessam. */
  private separate() {
    const L = this.heroes;
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j];
      if (!a.alive || !b.alive || a.held === b || b.held === a) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz), min = a.hw + b.hw;
      if (d >= min || d < 1e-4) continue;
      if (a.feet > b.top || b.feet > a.top) continue;
      const push = (min - d) / d, ma = a.mass, mb = b.mass, ka = mb / (ma + mb), kb = ma / (ma + mb);
      a.pos.x -= dx * push * ka; a.pos.z -= dz * push * ka;
      b.pos.x += dx * push * kb; b.pos.z += dz * push * kb;
    }
  }

  private updateBalls(dt: number) {
    const g = this.g;
    for (const b of this.balls) {
      b.t += dt;
      const step = b.v.length() * dt, dir = _v.copy(b.v).normalize();
      let hitT = -1, who: Hero | null = null;
      const h = raycast(g.world, b.p.x, b.p.y, b.p.z, dir.x, dir.y, dir.z, step);
      if (h) hitT = h.t;
      for (const e of b.owner.enemies()) {
        e.closest(b.p, _w);
        if (_w.distanceTo(b.p) < e.rad + 1.2) { hitT = 0; who = e; break; }
      }
      if (hitT >= 0 || b.t > 2.5) {
        const p = b.p.clone().addScaledVector(dir, Math.max(0, hitT));
        explode(g, p.x, p.y, p.z, 3.2);
        for (const e of b.owner.enemies()) {
          e.closest(p, _w);
          const d = _w.distanceTo(p);
          if (d > 7 + e.rad) continue;
          const to = _w.clone().sub(p).normalize(); to.y += 0.4; to.normalize();
          this.hit(e, b.owner, (e === who ? 10 : 0) + 14 * (1 - d / 9), to, 14 + 18 * (1 - d / 9), 1, _w.clone(), 'fogo');
        }
        b.t = 99;
        continue;
      }
      b.p.addScaledVector(b.v, dt);
      b.m.position.copy(b.p);
      b.m.scale.setScalar(0.9 + Math.sin(b.t * 40) * 0.12);
      g.fx.fireTrail(b.p.x, b.p.y, b.p.z, 1.3);
      g.render.sustain(b.p.x, b.p.y, b.p.z, 420, 0xff8a3a);
    }
    for (const b of this.balls.filter((x) => x.t >= 99)) { b.m.removeFromParent(); (b.m.material as THREE.Material).dispose(); }
    this.balls = this.balls.filter((x) => x.t < 99);
  }

  private updateRocks(dt: number) {
    for (const r of this.rocks) {
      r.t += dt;
      const b = r.b;
      if (!b?.pos || !this.g.bodies.list.includes(b)) { r.t = 99; continue; }
      const s = b.vel.length();
      if (s < 10 && r.t > 0.4) { r.t = 99; continue; }
      for (const e of r.owner.enemies()) {
        e.closest(b.pos, _w);
        if (_w.distanceTo(b.pos) > (b.radius ?? 3) + e.rad) continue;
        const dir = b.vel.clone().normalize(); dir.y += 0.3; dir.normalize();
        this.hit(e, r.owner, 26 + s * 0.12, dir, Math.min(110, s * 0.9 / Math.sqrt(e.mass) + 12), 2, _w.clone(), 'pedra');
        this.impact(1.1, _w.x, _w.y, _w.z);
        b.vel.multiplyScalar(0.4);
        r.t = 99;
        break;
      }
    }
    this.rocks = this.rocks.filter((x) => x.t < 99);
  }

  /** Raios dos olhos: dois feixes (núcleo branco e brilho colorido) e luz onde batem. */
  private updateBeams() {
    let any = false;
    for (const h of this.heroes) {
      let ms = this.beams.get(h);
      if (!h.beam || !h.alive) { if (ms) for (const m of ms) m.visible = false; continue; }
      any = true;
      if (!ms) {
        ms = [0, 1, 2, 3].map((i) => { const m = new THREE.Mesh(cylGeo, addMat(i < 2 ? 0xfff2e0 : h.def.glow, i < 2 ? 1 : 0.55)); m.renderOrder = 7; this.g.render.scene.add(m); return m; });
        this.beams.set(h, ms);
      }
      const o = h.beamO, e = h.beamE, sc = h.sc;
      const right = _w.set(Math.cos(h.faceYaw), 0, -Math.sin(h.faceYaw));
      const fl = 0.7 + Math.random() * 0.6;
      for (let i = 0; i < 4; i++) {
        const m = ms[i], side = i % 2 ? 1 : -1;
        const a = _v.copy(o).addScaledVector(right, side * 0.16 * sc);
        m.visible = true;
        m.position.copy(a);
        m.lookAt(e);
        const w = (i < 2 ? 0.07 : 0.22) * sc * fl;
        m.scale.set(w, w, a.distanceTo(e));
      }
      this.g.render.sustain(e.x, e.y, e.z, 700, h.def.glow);
      if (Math.random() < 0.3) this.g.fx.ember(e.x, e.y, e.z);
    }
    this.g.sfx.laser(any);
  }

  private updateFx(dt: number) {
    for (const f of this.fx) {
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      const mat = f.m.material as THREE.MeshBasicMaterial;
      if (f.kind < 2) {
        const e = 1 - Math.pow(1 - k, 3);
        f.m.scale.setScalar(Math.max(0.01, f.r * (0.2 + 0.8 * e)));
        mat.opacity = (f.kind ? 0.6 : 0.3) * (1 - k) * (1 - k);
      } else {
        mat.opacity = 0.9 * (1 - k);
        f.m.scale.x = f.m.scale.y = f.r * (1 - k * 0.7);
      }
    }
    for (const f of this.fx) if (f.t >= f.life) { f.m.removeFromParent(); (f.m.material as THREE.Material).dispose(); }
    this.fx = this.fx.filter((f) => f.t < f.life);
  }

  // ================= câmera de ombro =================
  private camera(dt: number) {
    for (const L of this.locals) this.view(L, dt);
    if (!this.split) {
      const cam = this.g.render.camera, v = this.locals[0]?.view;
      if (!v) return;
      cam.position.copy(v.pos); cam.quaternion.copy(v.quat);
      if (Math.abs(cam.fov - v.fov) > 0.05) { cam.fov = v.fov; cam.updateProjectionMatrix(); }
      cam.updateMatrixWorld();
    }
  }
  /** As câmeras deste quadro (uma por jogador). */
  views(): View[] { return this.locals.map((L) => L.view); }

  private view(L: Local, dt: number) {
    let h: Hero | null = L.h;
    // morto e sem vidas: assiste quem sobrou
    if (!h.alive && h.lives <= 0) {
      if (!L.spec || (!L.spec.alive && L.spec.lives <= 0)) L.spec = this.heroes.find((x) => x.alive) ?? null;
      if (L.spec) h = L.spec;
    }
    const sc = h.sc;
    const yaw = L.look.yaw, pitch = L.look.pitch;
    const fwd = _v.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    let pivot: THREE.Vector3;
    if (h.alive) pivot = new THREE.Vector3(h.pos.x, h.pos.y + (h.kit ? 2 : h.flying ? 0.9 : 1.9) * sc, h.pos.z);
    else { const p = h.body.pts; pivot = new THREE.Vector3(p[0], p[1] + 2 * sc, p[2]); }
    // o Kolapso é enorme: câmera mais alta e por cima do ombro para enxergar a briga em volta
    const dist = (6.5 + 4.6 * sc) * (h.kit ? 1.3 : 1), side = 1.5 * Math.pow(sc, 0.85) * (h.kit ? 2.6 : 1);
    const want = new THREE.Vector3().copy(right).multiplyScalar(side).addScaledVector(fwd, -dist).add(_w.set(0, 0.6 * sc, 0));
    // parede atrás: a câmera chega mais perto
    // herói enterrado num prédio: o ponto de apoio sobe até sair do concreto
    const w = this.g.world;
    for (let k = 0; k < 14 && w.solid(Math.floor(pivot.x), Math.floor(pivot.y), Math.floor(pivot.z)); k++) pivot.y += 0.6 * sc;
    const free = (v: THREE.Vector3) => {
      const L2 = v.length(), d = v.clone().divideScalar(L2);
      const hit = raycast(w, pivot.x, pivot.y, pivot.z, d.x, d.y, d.z, L2 + 0.8);
      return hit ? Math.max(1.2, hit.t - 0.8) : L2;
    };
    const Lw = want.length();
    let len = free(want);
    if (len < Lw * 0.45) {
      // atrás está fechado: tenta por cima do ombro, olhando para baixo
      for (const up of [0.7, 1.4]) {
        const alt = want.clone().add(_w.set(0, Lw * up, 0)).setLength(Lw);
        const l2 = free(alt);
        if (l2 > len * 1.6) { want.copy(alt); len = l2; break; }
      }
    }
    want.setLength(len);
    if (!L.camInit || dt === 0) { L.camOff.copy(want); L.camInit = true; }
    else L.camOff.lerp(want, 1 - Math.exp(-dt * (len < L.camOff.length() ? 30 : 10)));
    const V = L.view;
    V.pos.copy(pivot).add(L.camOff);
    _e.set(pitch, yaw, 0, 'YXZ');
    V.quat.setFromEuler(_e);
    // golpe final envolvendo este jogador: câmera de cinema girando em volta dos dois
    const C = this.cine;
    if (C && (C.by === L.h || C.v === L.h || this.locals.length === 1)) {
      const mid = C.by.chest.clone().lerp(C.v.chest, 0.5);
      const S = Math.max(C.by.sc, C.v.sc);
      let a = Math.atan2(C.v.pos.x - C.by.pos.x, C.v.pos.z - C.by.pos.z) + Math.PI / 2 + C.t * 0.55;
      let R = 7 + 5 * S, up = 1.5 + 1.2 * S - C.t * 0.6, talkH = 0;
      if (C.talk) {
        // conversa: de frente para quem fala (3/4), ou um plano aberto mostrando os dois
        const d = C.by.pos.distanceTo(C.v.pos);
        if (C.by === C.v) {
          // pela altura de verdade (cabeça e pés): serve do Corisco ao Kolapso
          const p = C.by.body.pts, hy = p[P.HEAD * 3 + 1], fy = (p[P.ANKL * 3 + 1] + p[P.ANKR * 3 + 1]) / 2, Hh = Math.max(2, hy - fy);
          mid.set(p[P.HEAD * 3], (hy + fy) / 2, p[P.HEAD * 3 + 2]);
          R = 5 + Hh * 1.6; up = Hh * 0.12; talkH = Hh;
          // de frente, levemente de lado; se tiver parede, procura o lado livre
          const base = C.by.faceYaw + Math.PI;
          let best = 0, bt = -1;
          for (const o of [0.55, -0.55, 1.2, -1.2, 0]) {
            const x = Math.sin(base + o), z = Math.cos(base + o), l = Math.hypot(R, up);
            const w = raycast(this.g.world, mid.x, mid.y, mid.z, x * R / l, up / l, z * R / l, l);
            const t = w ? w.t : 999;
            if (t > bt + 0.5) { bt = t; best = o; }
            if (!w) break;
          }
          a = base + best + C.t * 0.04;
        }
        else { a = Math.atan2(C.v.pos.x - C.by.pos.x, C.v.pos.z - C.by.pos.z) + Math.PI / 2 + C.t * 0.04; R = Math.max(R, d * 0.75 + 6); up = 3 + d * 0.3; }
      }
      const cp = new THREE.Vector3(mid.x + Math.sin(a) * R, mid.y + up, mid.z + Math.cos(a) * R);
      // não entra na parede: encosta antes
      const to = cp.clone().sub(mid), tl = to.length(); to.divideScalar(tl);
      const wh = raycast(this.g.world, mid.x, mid.y, mid.z, to.x, to.y, to.z, tl);
      if (wh) cp.copy(mid).addScaledVector(to, Math.max(2.5 * S, wh.t - 1));
      // quem fala fica no terço de cima (a caixa de texto ocupa a parte de baixo)
      if (C.talk && C.by === C.v) mid.y += talkH * 0.02;
      const k = Math.min(1, C.t * 4);
      V.pos.lerp(cp, k);
      const look = new THREE.Matrix4().lookAt(V.pos, mid, UP);
      V.quat.slerp(new THREE.Quaternion().setFromRotationMatrix(look), k);
      V.fov = L.fov = 58;
    }
    // campo de visão abre com a velocidade
    const sp = h.alive ? h.vel.length() : 0;
    const f = 72 + Math.min(20, Math.max(0, sp - 25) * 0.3) - h.charge * 8;
    L.fov += (f - L.fov) * (1 - Math.exp(-dt * 5));
    // soco na lente: fecha o campo de visão por um instante
    V.fov = L.fov - this.kick * 7;
    // o que está sob a mira
    const me = L.h;
    if (me.alive) {
      const o = V.pos;
      const wh = raycast(this.g.world, o.x, o.y, o.z, fwd.x, fwd.y, fwd.z, 500);
      let t = wh ? wh.t : 500;
      for (const e of me.enemies()) { const bh = e.body.rayHit(o.x, o.y, o.z, fwd.x, fwd.y, fwd.z, t); if (bh) t = bh.t; }
      // nada perto do próprio corpo
      t = Math.max(t, L.camOff.length() + 2 * sc);
      (me.aimAt ??= new THREE.Vector3()).copy(o).addScaledVector(fwd, t);
    }
  }

  // ================= HUD =================
  announce(a: string, b: string) { this.big(a, b, 2.8); }
  private big(a: string, b: string, t: number) {
    this.hud.big.innerHTML = `<b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ''}`;
    this.hud.big.classList.add('on');
    this.bigT = t;
  }
  private renderFeed() { this.hud.feed.innerHTML = this.feedL.map((f) => `<li>${esc(f.txt)}</li>`).join(''); }

  private buildBars() {
    const teams = this.cfg.mode === 'teams';
    // no livre só aparecem os jogadores
    this.hud.bars.innerHTML = this.heroes.map((h, i) => {
      if (this.free && !h.isPlayer) return `<div class="tfb" data-i="${i}" hidden></div>`;
      const col = teams ? TEAM_HUE[h.team] : h.def.color;
      const lives = this.free ? '' : '<i></i>'.repeat(Math.max(0, h.lives));
      return `<div class="tfb${h.isPlayer ? ' me' : ''}${!h.alive && h.lives <= 0 ? ' out' : ''}" data-i="${i}" style="--c:${col}"><b>${esc(this.label(h))}</b><small>${h.isPlayer ? esc(h.def.name) : ''}</small><span class="vb"><u></u><i></i></span>${h.isPlayer ? '<span class="mb"><i></i></span>' : ''}<span class="lv">${lives}</span></div>`;
    }).join('');
  }
  /** Teclas (ou botões) das habilidades de cada jogador. */
  keyNames: (i: number) => { punch: string; power: string; special: string; dash: string; fly: string; swap: string; grab: string; fin: string } = () =>
    ({ punch: 'Clique', power: 'Direito', special: 'Q', dash: 'Shift', fly: 'F', swap: 'Tab', grab: 'E', fin: 'R' });
  buildAbil() {
    const s = (key: string, a: { name: string }, id: string) => `<div class="ta" data-a="${id}"><kbd>${esc(key)}</kbd><b>${esc(a.name)}</b><i></i></div>`;
    const html = (L: Local) => {
      const d = L.h.def, K = this.keyNames(L.i);
      return `<div class="ta"><kbd>${esc(K.punch)}</kbd><b>Soco · segure para carregar</b></div>${s(K.power, d.power, 'p')}${s(K.special, d.special, 's')}${s(K.dash, d.dash, 'd')}<div class="ta"><kbd>${esc(K.grab)}</kbd><b>Agarrar · arremessar</b></div><div class="ta fin" data-a="f"><kbd>${esc(K.fin)}</kbd><b>${esc(d.fin)}</b><i></i></div>${d.fly ? `<div class="ta"><kbd>${esc(K.fly)}</kbd><b>Voar / pousar</b></div>` : ''}${this.free && !this.net ? `<div class="ta"><kbd>${esc(K.swap)}</kbd><b>Trocar de herói</b></div>` : ''}`;
    };
    // só mexe no que mudou (trocar entre teclado e controle chama isto várias vezes)
    const put = (e: HTMLElement, h: string) => { if (e.dataset.h !== h) { e.innerHTML = h; e.dataset.h = h; } };
    if (this.split) {
      put(this.hud.abil, '');
      this.locals.forEach((L, i) => put(this.hud.loc[i], `<p style="--c:${L.h.def.color}"><b>${esc(L.h.name)}</b> ${esc(L.h.def.name)}</p>${html(L)}`));
    } else {
      put(this.hud.abil, this.locals[0] ? html(this.locals[0]) : '');
      for (const e of this.hud.loc) put(e, '');
    }
    this.hud.hint.textContent = this.tipT > 0 ? this.tip : '';
  }
  private hudUpdate(dt: number) {
    const B = this.heroes.find((h) => h.kit);
    const be = this.hud.boss;
    if (!B || !B.alive || this.talk || B.isPlayer) { if (!be.hidden) be.hidden = true; }
    else {
      if (be.hidden) { be.hidden = false; be.querySelector('b')!.textContent = B.def.name; }
      be.querySelector('span')!.textContent = B.kit!.phase ? ['', 'Fase 2', 'Fase final'][B.kit!.phase] : B.def.title;
      (be.querySelector('u') as HTMLElement).style.width = `${Math.max(0, B.vigor / B.maxVigor * 100).toFixed(1)}%`;
    }
    this.bigT -= dt;
    if (this.bigT <= 0) this.hud.big.classList.remove('on');
    let ch = false;
    for (const f of this.feedL) { f.t -= dt; if (f.t <= 0) ch = true; }
    if (ch) { this.feedL = this.feedL.filter((f) => f.t > 0); this.renderFeed(); }
    this.hudT -= dt;
    const cam = this.g.render.camera;
    // barras de vida
    if (this.hudT <= 0) {
      this.hudT = 0.05;
      const els = this.hud.bars.querySelectorAll<HTMLElement>('.tfb');
      this.heroes.forEach((h, i) => {
        const el = els[i]; if (!el || el.hidden) return;
        const k = Math.max(0, h.vigor) / h.maxVigor;
        (el.querySelector('.vb i') as HTMLElement).style.transform = `scaleX(${k.toFixed(3)})`;
        const mb = el.querySelector('.mb') as HTMLElement | null;
        if (mb) { (mb.firstChild as HTMLElement).style.transform = `scaleX(${h.meter.toFixed(3)})`; mb.classList.toggle('full', h.meter >= 1); }
        const gh = el.querySelector('.vb u') as HTMLElement;
        const cur = +(gh.dataset.k ?? 1);
        const nk = cur > k ? Math.max(k, cur - 0.02) : k;
        gh.dataset.k = String(nk); gh.style.transform = `scaleX(${nk.toFixed(3)})`;
        el.classList.toggle('dead', !h.alive);
        el.classList.toggle('low', h.alive && k < 0.3);
      });
      // recargas e mira de cada jogador
      this.locals.forEach((L, i) => {
        const me = L.h, box = this.split ? this.hud.loc[i] : this.hud.abil;
        const cd = (id: string, left: number, max: number) => {
          const e = box.querySelector<HTMLElement>(`[data-a="${id}"] i`);
          if (e) e.style.transform = `scaleY(${max > 0 ? Math.max(0, Math.min(1, left / max)).toFixed(3) : 0})`;
        };
        if (me.def.id === 'aurora') cd('p', 1 - me.energy, 1); else cd('p', me.cdPower, me.def.power.cd);
        cd('s', me.cdSpecial, me.def.special.cd);
        cd('d', me.cdDash, me.def.dash.cd);
        cd('f', 1 - me.meter, 1);
        box.querySelector('[data-a="f"]')?.classList.toggle('ready', me.meter >= 1);
        const cr = i ? this.hud.cross2 : this.hud.cross;
        cr.classList.toggle('charge', me.charge > 0.05);
        cr.style.setProperty('--k', me.charge.toFixed(2));
      });
      if (this.free) this.hud.count.innerHTML = `<b>${this.g.stats.destroyed.toLocaleString('pt-BR')}</b> pedaços no chão`;
    }
    // nomes em cima dos outros heróis (na tela dividida não: cada metade tem a sua câmera)
    const W = innerWidth, H = innerHeight;
    for (const h of this.heroes) {
      if (h.isPlayer && !this.split) continue;
      let el = this.tagEls.get(h);
      if (!el) {
        el = document.createElement('div'); el.className = 'ttag';
        el.style.setProperty('--c', this.cfg.mode === 'teams' ? TEAM_HUE[h.team] : h.def.color);
        el.innerHTML = `<b>${esc(h.name)}</b><span><i></i></span>`;
        this.hud.tags.appendChild(el); this.tagEls.set(h, el);
      }
      if (this.split) { el.hidden = true; continue; }
      const p = _v.set(h.pos.x, h.top + 1.2 * h.sc, h.pos.z).project(cam);
      const vis = h.alive && p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1;
      el.hidden = !vis;
      if (!vis) continue;
      const d = cam.position.distanceTo(h.pos);
      el.style.transform = `translate(${((p.x * 0.5 + 0.5) * W).toFixed(0)}px, ${((-p.y * 0.5 + 0.5) * H).toFixed(0)}px) scale(${Math.max(0.6, Math.min(1, 60 / d)).toFixed(2)})`;
      el.classList.toggle('ally', h.team === this.me!.team && this.cfg.mode === 'teams');
      (el.querySelector('i') as HTMLElement).style.transform = `scaleX(${(Math.max(0, h.vigor) / h.maxVigor).toFixed(3)})`;
    }
  }

  private checkEnd() {
    if (this.over || this.free) return;
    const live = new Set<number>();
    for (const h of this.heroes) if (h.alive || h.lives > 0) live.add(h.team);
    const out = (h: Hero) => !h.alive && h.lives <= 0;
    const meOut = this.locals.length > 0 && this.locals.every((L) => out(L.h));
    // online: espera todo mundo chegar, e quem cai fica assistindo até o fim
    if (this.net && this.heroes.length < this.net.expected && this.time < 25) return;
    if (live.size > 1 && !(meOut && this.cfg.mode === 'ffa' && !this.net)) return;
    this.over = true; this.hud.root.classList.add('over');
    const win = live.size === 1 ? [...live][0] : -1;
    const winner = this.locals.find((L) => L.h.team === win && !(this.split && this.cfg.mode === 'ffa' && out(L.h)));
    const won = !meOut && !!winner;
    // tela dividida, um contra o outro: diz quem ganhou
    const title = this.split && this.cfg.mode === 'ffa' ? (winner ? `${winner.h.name} venceu` : 'Os bots venceram') : won ? 'Vitória' : 'Derrota';
    const rows = [...this.heroes].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).map((h) => `<tr class="${h.isPlayer ? 'me' : ''}"><td>${esc(h.isPlayer ? `${this.label(h)} · ${h.def.name}` : h.name)}</td><td>${h.kills}</td><td>${h.deaths}</td></tr>`).join('');
    const st = this.cfg.story;
    if (st != null && CHAPTERS[st]) {
      const ch = CHAPTERS[st], last = st >= CHAPTERS.length - 1;
      const endStory = () => {
        const e = this.hud.end;
        e.innerHTML = won
          ? `<h2>${esc(ch.title)}</h2><p>${last ? 'História concluída · a cidade está salva' : 'Capítulo concluído'}</p><div class="row">${last ? '' : '<button class="mb primary" data-a="next">Próximo capítulo</button>'}<button class="mb${last ? ' primary' : ' ghost'}" data-a="menu">Menu</button></div>`
          : `<h2>Derrota</h2><p>${esc(ch.title)} · tente de novo</p><div class="row"><button class="mb primary" data-a="again">Tentar de novo</button><button class="mb ghost" data-a="menu">Menu</button></div>`;
        e.hidden = false;
        this.releaseAll(); this.ctl.unlock();
        e.querySelector('[data-a=again]')?.addEventListener('click', (ev) => { ev.stopPropagation(); this.onAgain?.(); });
        e.querySelector('[data-a=next]')?.addEventListener('click', (ev) => { ev.stopPropagation(); this.onNext?.(); });
        e.querySelector('[data-a=menu]')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onLeave?.(); });
        (e.querySelector('.primary') as HTMLElement | null)?.focus({ preventScroll: true });
      };
      if (won) { this.onWin?.(st); setTimeout(() => this.say(ch.outro, endStory), 2200); }
      else setTimeout(endStory, 1800);
      this.big(won ? 'Vitória' : 'Derrota', '', 2);
      return;
    }
    setTimeout(() => {
      const e = this.hud.end;
      e.innerHTML = `<h2>${esc(title)}</h2><p>${this.g.stats.destroyed.toLocaleString('pt-BR')} pedaços da cidade no chão</p><table><thead><tr><th>Herói</th><th>nocautes</th><th>quedas</th></tr></thead>${rows}</table><div class="row"><button class="mb primary" data-a="again">${this.net ? 'Voltar à sala' : 'Lutar de novo'}</button><button class="mb ghost" data-a="menu">Menu</button></div>`;
      e.hidden = false;
      this.releaseAll();
      this.ctl.unlock();
      e.querySelector('[data-a=again]')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onAgain?.(); });
      e.querySelector('[data-a=menu]')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onLeave?.(); });
      (e.querySelector('[data-a=again]') as HTMLElement).focus({ preventScroll: true });
    }, 1800);
    this.big(title, won ? 'A cidade não aguentou' : '', 2);
  }

  dispose() {
    this.life?.dispose(); this.life = null;
    this.weather?.dispose(); this.weather = null;
    for (const h of this.heroes) h.dispose();
    for (const ms of this.beams.values()) for (const m of ms) { m.removeFromParent(); (m.material as THREE.Material).dispose(); }
    for (const f of this.fx) { f.m.removeFromParent(); (f.m.material as THREE.Material).dispose(); }
    for (const b of this.balls) { b.m.removeFromParent(); (b.m.material as THREE.Material).dispose(); }
    this.gibs.clear?.();
    this.sky.clear();
    this.g.sfx.laser(false);
    this.g.duel = false;
    this.hud.root.hidden = true; this.hud.end.hidden = true;
    this.hud.tags.innerHTML = '';
    this.hud.root.classList.remove('split', 'free');
    for (const e of [...this.hud.loc, this.hud.abil]) { e.innerHTML = ''; e.dataset.h = ''; }
    const cam = this.g.render.camera;
    cam.near = 0.3; cam.far = 4000; cam.fov = 70; cam.updateProjectionMatrix();
    void UP; void _q;
  }
}
