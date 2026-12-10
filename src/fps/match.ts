// Uma partida de combate (ou o combate de fundo do menu, sem jogador):
// liga Combat + bots + jogador, cuida dos controles e do HUD quase invisível.
import { pads, btnName, BTN } from '../pad';
import * as THREE from 'three';
import type { Game } from '../game';
import type { Controls } from '../controls';
import { Combat, type MatchCfg } from './combat';
import { botBrains } from './bots';
import { Player } from './player';
import { DEFAULT_LOADOUT, type Loadout, type Soldier } from './soldier';
import { DEFAULT_LOOK, type Look } from './body';
import { U } from '../render';
import type { FpsLink } from './net';

export interface Prefs { fov: number; sens: number; dot: boolean }
export const DEFAULT_PREFS: Prefs = { fov: 75, sens: 0.0022, dot: false };

const HOW: Record<string, string> = { cabeça: 'na cabeça', coração: 'no coração', coluna: 'na coluna', sangue: 'sangrou', tronco: 'no tronco', granada: 'granada', queda: 'queda', tiro: 'tiro', '?': 'tiro' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

function el(tag: string, cls: string, parent: HTMLElement, html = '') {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

/** HUD do combate: criado uma vez, reaproveitado entre partidas. */
class Hud {
  root: HTMLElement;
  feed: HTMLElement; dot: HTMLElement; hm: HTMLElement; scope: HTMLElement; death: HTMLElement; board: HTMLElement; insp: HTMLElement; end: HTMLElement; vign: HTMLElement;
  constructor() {
    this.root = document.getElementById('fps') ?? el('div', '', document.body);
    this.root.id = 'fps';
    this.root.innerHTML = '';
    this.vign = el('div', 'vign', this.root);
    this.scope = el('div', 'scope', this.root, '<i></i>');
    this.dot = el('div', 'dot', this.root);
    this.hm = el('div', 'hm', this.root, '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7 7l5.5 5.5M25 7l-5.5 5.5M7 25l5.5-5.5M25 25l-5.5-5.5"/></svg>');
    this.feed = el('ol', 'feed', this.root);
    this.death = el('div', 'death', this.root);
    this.insp = el('div', 'insp', this.root);
    this.board = el('div', 'board', this.root);
    this.end = el('div', 'endm', this.root);
    this.root.hidden = true;
  }
}
let hud: Hud | null = null;

export class Match {
  c: Combat;
  p: Player | null = null;
  hud: Hud;
  /** câmera do fundo do menu: segue um bot */
  private follow: Soldier | null = null;
  private followT = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camInit = false;
  private hudT = 0;
  private boardOn = false;
  onEnd: ((winner: number) => void) | null = null;
  onLeave: (() => void) | null = null;
  onAgain: (() => void) | null = null;

  constructor(public g: Game, public ctl: Controls, public cfg: MatchCfg, o: { player: boolean; look?: Look; loadout?: Loadout; prefs?: Prefs; name?: string; net?: FpsLink }) {
    hud ??= new Hud();
    this.hud = hud;
    U.uDetail.value = 1;
    const cam = g.render.camera;
    cam.near = 0.06; cam.far = 600; cam.updateProjectionMatrix();
    this.c = new Combat(g, cfg);
    this.c.spectate = !o.player;
    this.c.brainFor = botBrains(this.c);
    const net = o.net ?? null;
    if (net) this.c.setNet(net);
    const myId = net ? net.me + '.h' : '';
    const prefs = o.prefs ?? DEFAULT_PREFS;
    if (o.player) {
      this.p = new Player(g, this.c, ctl, o.look ?? DEFAULT_LOOK, o.loadout ?? DEFAULT_LOADOUT, net ? net.teamOf(myId) : 0, o.name || 'Você', { fov: prefs.fov, sens: prefs.sens });
      this.p.onMsg = (a, b) => this.deathMsg(a, b);
      this.p.s.netId = myId;
      this.c.populate(0);
      this.c.respawn(this.p.s, true);
      this.hud.root.hidden = false;
      this.hud.dot.hidden = !prefs.dot;
    } else {
      this.c.populate(0);
      this.hud.root.hidden = true;
    }
    this.hud.feed.innerHTML = ''; this.hud.death.innerHTML = ''; this.hud.end.innerHTML = ''; this.hud.board.innerHTML = ''; this.hud.insp.innerHTML = '';
    this.hud.end.hidden = true; this.hud.board.hidden = true;
    this.c.onFeed = () => this.renderFeed();
    this.c.onMark = (k) => {
      const e = this.hud.hm;
      e.className = 'hm';
      void e.offsetWidth; // reinicia a animação
      e.className = 'hm on' + (k === 3 ? ' kill' : k === 2 ? ' head' : k === 1 ? ' armor' : '');
    };
    this.c.onEnd = (w) => { this.showEnd(w); this.onEnd?.(w); };
  }

  get playing() { return !!this.p; }

  /** Opções mudadas no menu de pausa valem na hora. */
  setPrefs(pr: Prefs) {
    if (!this.p) return;
    this.p.baseFov = pr.fov;
    this.p.baseSens = pr.sens;
    this.ctl.sens = pr.sens;
    this.hud.dot.hidden = !pr.dot;
  }

  // ---------- controles ----------
  keyDown(e: KeyboardEvent) {
    if (e.code === 'Tab') { e.preventDefault(); this.boardOn = true; this.renderBoard(); this.hud.board.hidden = false; return; }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyB', 'KeyI'].includes(e.code)) e.preventDefault();
    this.p?.keyDown(e.code);
  }
  keyUp(e: KeyboardEvent) {
    if (e.code === 'Tab') { e.preventDefault(); this.boardOn = false; this.hud.board.hidden = true; }
  }
  mouseDown(b: number) { if (this.c.over) return; this.p?.mouseDown(b); }
  mouseUp(b: number) { this.p?.mouseUp(b); }
  wheel(dy: number) { this.p?.wheel(dy); }
  pause(on: boolean) {
    if (!this.p) return;
    // online o mundo não para: só larga os comandos
    if (!this.c.net) this.c.paused = on;
    if (on) { this.p.releaseAll(); this.ctl.keys.clear(); this.g.sfx.healLoop(false); }
  }

  // ---------- laço ----------
  update(dt: number) {
    this.c.update(dt);
    if (!this.p) this.spectateCam(dt);
    this.hudT -= dt;
    if (this.p && this.hudT <= 0) { this.hudT = 0.2; this.renderInspect(); if (this.boardOn) this.renderBoard(); }
    if (this.p) {
      const h = this.hud;
      h.scope.classList.toggle('on', this.p.scoped);
      h.dot.classList.toggle('off', this.p.scoped || this.p.inspK > 0.3 || !this.p.s.alive || this.p.adsK > 0.6);
      if (this.p.deadT > 1.4 && !this.c.over) h.death.classList.add('ready');
    }
  }

  /** Fundo do menu: câmera atrás de um bot, mudando de bot de vez em quando. */
  private spectateCam(dt: number) {
    const cam = this.g.render.camera;
    this.followT -= dt;
    const f = this.follow;
    if (!f || (!f.alive && f.deadT > 3) || this.followT <= 0) {
      const alive = this.c.soldiers.filter((s) => s.alive);
      // prefere quem está brigando
      alive.sort((a, b) => (b.hurtT < 3 ? 1 : 0) + (b.noise > 0.2 ? 1 : 0) - ((a.hurtT < 3 ? 1 : 0) + (a.noise > 0.2 ? 1 : 0)));
      const pick = alive[Math.floor(Math.random() * Math.min(3, alive.length))] ?? null;
      if (pick !== this.follow) this.camInit = false;
      this.follow = pick; this.followT = 14 + Math.random() * 8;
    }
    const s = this.follow;
    if (!s) return;
    const yaw = s.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const base = s.alive ? _v.set(s.pos.x, s.pos.y + 5.2, s.pos.z) : _v.set(s.body.pts[0], s.body.pts[1] + 1, s.body.pts[2]);
    const want = _w.set(base.x - fx * 6.5 + rx * 2.2, base.y + 1.6, base.z - fz * 6.5 + rz * 2.2);
    // não atravessa parede
    const w = this.g.world;
    const dx = want.x - base.x, dy = want.y - base.y, dz = want.z - base.z, L = Math.hypot(dx, dy, dz);
    let k = 1;
    for (let t = 0.5; t < L; t += 0.5) if (w.solid(Math.floor(base.x + dx * t / L), Math.floor(base.y + dy * t / L), Math.floor(base.z + dz * t / L))) { k = Math.max(0.15, (t - 0.6) / L); break; }
    want.set(base.x + dx * k, base.y + dy * k, base.z + dz * k);
    const look = new THREE.Vector3(base.x + fx * 14, base.y - 0.8, base.z + fz * 14);
    if (!this.camInit) { this.camPos.copy(want); this.camLook.copy(look); this.camInit = true; }
    const a = 1 - Math.exp(-dt * 2.2);
    this.camPos.lerp(want, a); this.camLook.lerp(look, 1 - Math.exp(-dt * 3));
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    if (Math.abs(cam.fov - 62) > 0.01) { cam.fov = 62; cam.updateProjectionMatrix(); }
  }

  // ---------- HUD ----------
  private renderFeed() {
    const me = this.p?.s;
    this.hud.feed.innerHTML = this.c.feed.map((f) => {
      const cls = f.mine > 0 ? 'me' : f.mine < 0 ? 'mine' : '';
      const a = f.a ? `<b>${esc(f.a === me?.name ? 'Você' : f.a)}</b>` : '';
      return `<li class="${cls}">${a}<i>${esc(HOW[f.how] ?? f.how)}</i><b>${esc(f.b === me?.name ? 'você' : f.b)}</b></li>`;
    }).join('');
  }

  private deathMsg(a: string, b: string) {
    const d = this.hud.death;
    d.classList.remove('ready');
    d.innerHTML = a ? `<b>${esc(a)}</b><span>${esc(b)}</span><small>${pads.active ? `Aperte ${btnName(BTN.A)} para voltar` : 'Clique para voltar'}</small>` : '';
  }

  private renderInspect() {
    const p = this.p!;
    const on = p.inspK > 0.6 && p.s.alive;
    const h = this.hud.insp;
    h.classList.toggle('on', on);
    if (!on) return;
    const w = p.wounds();
    const s = p.s, a = s.arm;
    const rows = w.length ? w.map((x) => `<li class="k${x.state === 'perdido' ? 3 : x.state === 'grave' || x.state === 'osso quebrado' ? 2 : x.state === 'ferido' ? 1 : 0}"><span>${esc(x.label)}</span><i>${esc(x.state)}</i></li>`).join('') : '<li class="ok"><span>Inteiro</span><i>nenhum ferimento</i></li>';
    const bleed = s.body.bleedRate > 0.004 ? '<p class="bl">Sangrando · segure X para estancar</p>' : s.body.hurt > 0.004 ? '<p>Segure X para curar</p>' : '';
    h.innerHTML = `<ul>${rows}</ul>${bleed}<p class="gear">${esc(a.def.name)} · ${a.ammo} no pente · ${a.reserve} de reserva · ${s.grenades} ${s.grenades === 1 ? 'granada' : 'granadas'}</p>`;
  }

  private renderBoard() {
    const c = this.c, me = this.p?.s;
    const rows = (list: Soldier[]) => list.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
      .map((s) => `<tr class="${s === me ? 'me' : ''}${s.alive ? '' : ' dead'}"><td>${esc(s === me ? 'Você' : s.name)}</td><td>${s.kills}</td><td>${s.deaths}</td></tr>`).join('');
    const left = Math.max(0, c.cfg.time - c.time);
    const clock = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
    if (c.cfg.mode === 'tdm') {
      const t0 = c.soldiers.filter((s) => s.team === 0), t1 = c.soldiers.filter((s) => s.team === 1);
      this.hud.board.innerHTML = `<header><span class="t0">${c.score[0]}</span><small>${clock} · até ${c.cfg.limit}</small><span class="t1">${c.score[1]}</span></header>
        <div class="cols"><table><thead><tr><th>Seu time</th><th>abates</th><th>mortes</th></tr></thead>${rows(t0)}</table>
        <table><thead><tr><th>Inimigos</th><th>abates</th><th>mortes</th></tr></thead>${rows(t1)}</table></div>`;
    } else {
      this.hud.board.innerHTML = `<header><small>${clock} · até ${c.cfg.limit} abates</small></header><div class="cols"><table><thead><tr><th>Todos contra todos</th><th>abates</th><th>mortes</th></tr></thead>${rows([...c.soldiers])}</table></div>`;
    }
  }

  private showEnd(w: number) {
    if (!this.p) return;
    const c = this.c, e = this.hud.end;
    let title: string;
    if (c.cfg.mode === 'tdm') title = w === -1 ? 'Empate' : w === this.p.s.team ? 'Vitória' : 'Derrota';
    else title = w === this.p.s.id ? 'Você venceu' : `${esc(c.soldiers.find((s) => s.id === w)?.name ?? '')} venceu`;
    this.renderBoard();
    e.innerHTML = `<h2>${title}</h2>${c.cfg.mode === 'tdm' ? `<p class="sc"><span class="t0">${c.score[0]}</span> × <span class="t1">${c.score[1]}</span></p>` : ''}<div class="row"><button class="mb primary" data-a="again">${c.net ? 'Voltar à sala' : 'Jogar de novo'}</button><button class="mb ghost" data-a="menu">Menu</button></div>`;
    e.hidden = false;
    this.hud.board.hidden = false;
    this.p.releaseAll();
    this.ctl.unlock();
    e.querySelector('[data-a=again]')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onAgain?.(); });
    e.querySelector('[data-a=menu]')!.addEventListener('click', (ev) => { ev.stopPropagation(); this.onLeave?.(); });
  }

  dispose() {
    this.p?.dispose();
    this.c.dispose();
    this.hud.root.hidden = true;
    this.hud.end.hidden = true;
    this.hud.board.hidden = true;
    U.uDetail.value = 0;
    const cam = this.g.render.camera;
    cam.near = 0.3; cam.far = 4000; cam.fov = 70; cam.updateProjectionMatrix();
  }
}
