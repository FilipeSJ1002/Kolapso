import { Race } from './race';
import * as THREE from 'three';
import { Game } from './game';
import { Controls } from './controls';
import { Tools, TOOLS, PALETTE } from './tools';
import { ACHS, type Ach } from './achievements';
import { TODS } from './render';
import { M } from './materials';
import { SX, SZ } from './config';
import { explode, carve } from './destroy';
import { mapById } from './maps';
import { P_NOSETTLE } from './debris';
import { store } from './store';
import type { Goal } from './challenge';
import { Match } from './fps/match';
import { Duel, DEFAULT_DUEL } from './titan/duel';
import { CHAPTERS, STORY_KEY } from './titan/story';
import { OnlineUI } from './titan/lobby';
import { NetLink, type HostCfg } from './titan/net';
import { FpsLink } from './fps/net';
import { gunById } from './fps/guns';
import type { DuelCfg } from './titan/duel';
import { heroById } from './titan/heroes';
import { initInput, keyName, keyOf } from './input';
import { DEFAULT_CFG, type MatchCfg } from './fps/combat';
import { Menu } from './menu';
import { Preview } from './fps/preview';
import { ico, brand, fade } from './ui';
import { Wheel } from './wheel';
import { keysHtml, COMBAT_KEYS, KEYS_TITAN, padKeysTitan, padKeysCombat } from './menu';
import { pads, BTN, btnName, type Pad } from './pad';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;


const canvas = $<HTMLCanvasElement>('c');
const game = new Game(canvas);
const ctl = new Controls(canvas, game.render.camera, game.world);
const tools = new Tools(game, ctl);
const params = new URLSearchParams(location.search);
const menu = new Menu();
const preview = new Preview(game.render);
(window as any).__g = { game, ctl, tools, THREE, M, store, explode: (x: number, y: number, z: number, r: number) => explode(game, x, y, z, r), carve: (x: number, y: number, z: number, r: number) => carve(game, x, y, z, r) };

// ---------- HUD ----------
const bar = $('bar');
// marca e ícones de linha onde o HTML pede
document.querySelectorAll<HTMLElement>('[data-ico]').forEach((e) => e.insertAdjacentHTML('afterbegin', ico(e.dataset.ico!)));
document.querySelectorAll<HTMLElement>('[data-brand]').forEach((e) => { e.outerHTML = brand(e.dataset.brand === 'sm'); });
bar.innerHTML = TOOLS.map((t, i) => `<button class="slot" data-i="${i}" aria-label="${t.name}" title="${t.name}${i < 10 ? ` (${(i + 1) % 10})` : ''}">${i < 10 ? `<i>${(i + 1) % 10}</i>` : ''}${ico(t.id)}</button>`).join('');
bar.querySelectorAll<HTMLButtonElement>('.slot').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); tools.select(+b.dataset.i!); }));
const PIPS = 8;
$('sizePips').innerHTML = '<i></i>'.repeat(PIPS);
let lastToolId = '', hintT = 0;
function refreshTool() {
  const t = tools.tool;
  bar.querySelectorAll('.slot').forEach((s, i) => s.classList.toggle('on', i === tools.cur));
  $('toolName').textContent = t.name;
  $('toolHint').textContent = t.hint;
  // a dica aparece ao trocar de ferramenta e some sozinha
  if (t.id !== lastToolId) { lastToolId = t.id; hintT = 4.5; $('toolLabel').classList.remove('quiet'); }
  const k = Math.max(1, Math.round(((tools.size - t.min) / (t.max - t.min)) * (PIPS - 1)) + 1);
  $('sizePips').querySelectorAll('i').forEach((p, i) => p.classList.toggle('on', i < k));
  $('bag').textContent = t.id === 'shovel' ? (tools.bag.length ? `${tools.bag.length.toLocaleString('pt-BR')} na pá` : 'pá vazia: despeja areia')
    : t.id === 'build' ? PALETTE[tools.pal].name : '';
}
tools.onChange = refreshTool;
tools.onMsg = (m) => toast(m);
refreshTool();

// menu rápido (segurar Tab): o tempo quase para e o mouse aponta a ferramenta
const wheel = new Wheel(TOOLS);
(window as any).__g.wheel = wheel;
// testes: avança a simulação sem desenhar
(window as any).__g.step = (dt: number) => { tools.update(dt, Math.min(dt, 1 / 30) * game.timeScale); race?.update(dt); if (!race?.replay) game.update(dt); };
wheel.onPick = (i) => { tools.select(i); game.sfx.ui('ok'); };
wheel.onMove = () => game.sfx.ui('move');
wheel.onClose = () => { ctl.lookFrozen = false; };
function wheelOpen() {
  if (wheel.open || !started || title || glideT < 1 || !$('pause').hidden || menu.isOpen || touchMode) return;
  tools.release();
  ctl.rightDrag = false;
  ctl.lookFrozen = true;
  wheel.show(tools.cur, !ctl.locked);
}
function wheelClose(commit: boolean) {
  if (wheel.open) wheel.close(commit);
}
addEventListener('mousemove', (e) => {
  if (!wheel.open) return;
  if (ctl.locked) wheel.move(e.movementX, e.movementY);
  else wheel.hover(e.clientX - innerWidth / 2, e.clientY - innerHeight / 2);
});
addEventListener('blur', () => wheelClose(false));

let toastT = 0;
function toast(msg: string) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); toastT = 1.6; }

function setTod(i: number, say = false) { game.render.setTod(i); if (say) toast(TODS[game.render.tod].name); }
function setSlow(on: boolean) { game.slowmo = on; toast(on ? 'Câmera lenta' : 'Velocidade normal'); }
function setMusic(on: boolean, say = false) { game.sfx.setMusic(on); syncOpt('music', on); if (say) toast(on ? 'Música ligada' : 'Música desligada'); }
let medalT = 0;
const medalQ: (Ach & { kick?: string; big?: boolean })[] = [];
game.ach.onUnlock = (a) => { medalQ.push(a); renderAchs(); };
game.ach.onSync = () => renderAchs();
/** As conquistas aparecem num painel do menu (lista desenhada na hora). */
function renderAchs() { /* o painel lê game.ach na hora de abrir */ }

// ---------- desafio do dia ----------
const ch = game.challenge;
const chList = $('chList');
function buildChallenge() {
  chList.innerHTML = ch.goals.map(() => '<li><i class="ck"></i><span class="tx"></span><small></small><div class="pb"><i></i></div></li>').join('');
  const lis = chList.querySelectorAll('li');
  ch.goals.forEach((g, i) => { lis[i].querySelector('.tx')!.textContent = g.def.text(g.n); });
  renderChallenge();
}
function renderChallenge() {
  const lis = chList.querySelectorAll('li');
  if (lis.length !== ch.goals.length) { buildChallenge(); return; }
  let done = 0;
  ch.goals.forEach((g, i) => {
    const li = lis[i];
    if (g.done) done++;
    li.classList.toggle('done', g.done);
    (li.querySelector('.pb i') as HTMLElement).style.width = `${(Math.min(1, g.have / g.n) * 100).toFixed(1)}%`;
    li.querySelector('small')!.textContent = ch.label(g);
    if (li.querySelector('.tx')!.textContent !== g.def.text(g.n)) li.querySelector('.tx')!.textContent = g.def.text(g.n);
  });
  $('chSum').textContent = `${done}/${ch.goals.length}`;
  const st = ch.liveStreak;
  $('chStreak').hidden = st < 2;
  $('chStreak').textContent = `${st} dias`;
  $('chal').classList.toggle('all', ch.complete);
  $('chDone').hidden = !ch.complete;
}
let chDirty = true;
ch.onChange = () => { chDirty = true; };
ch.onGoal = (g: Goal) => {
  chDirty = true;
  if (ch.complete) return; // a festa grande vem no onAll
  game.sfx.tick();
  toast(`Meta cumprida: ${g.def.text(g.n)}`);
  const i = ch.goals.indexOf(g), li = chList.querySelectorAll('li')[i];
  if (li) { li.classList.remove('pop'); void (li as HTMLElement).offsetWidth; li.classList.add('pop'); }
};
ch.onAll = () => {
  chDirty = true;
  setChallengeMin(false);
  const st = ch.liveStreak;
  medalQ.unshift({ id: 'desafio', kick: 'Desafio do dia', name: 'Desafio completo', desc: st > 1 ? `${st} dias seguidos · amanhã tem outro` : 'Amanhã tem outro', big: true });
};
function setChallengeMin(min: boolean) {
  $('chal').classList.toggle('min', min);
  store.set('ui', { ...(store.get('ui') || {}), chMin: min });
}
$('chHead').addEventListener('click', (e) => { e.stopPropagation(); setChallengeMin(!$('chal').classList.contains('min')); });
{
  const ui = store.get<{ chMin?: boolean }>('ui');
  $('chal').classList.toggle('min', ui?.chMin ?? matchMedia('(max-width: 600px)').matches);
}
buildChallenge();

/** Chuva de confete de brinquedo na frente da câmera. */
function confetti() {
  const cam = game.render.camera, d = new THREE.Vector3();
  cam.getWorldDirection(d);
  const right = new THREE.Vector3().crossVectors(d, cam.up).normalize();
  const c = cam.position.clone().addScaledVector(d, 14);
  const mats = [M.TOY_A, M.TOY_B, M.TOY_C, M.TOY_D, M.TOY_E, M.TOY_F];
  const n = Math.min(320, game.debris.free - 100);
  for (let i = 0; i < n; i++) {
    const s = (Math.random() - .5) * 2;
    const x = c.x + right.x * s * 9 + (Math.random() - .5) * 4, z = c.z + right.z * s * 9 + (Math.random() - .5) * 4;
    const y = c.y + 6 + Math.random() * 6;
    game.debris.spawn(x, y, z, (Math.random() - .5) * 10 - d.x * 4, 6 + Math.random() * 12, (Math.random() - .5) * 10 - d.z * 4,
      mats[i % 6], 0, 0.25 + Math.random() * 0.2, P_NOSETTLE);
  }
  for (let i = 0; i < 6; i++) game.fx.poof(c.x + right.x * (i - 2.5) * 3, c.y + 2 + Math.random() * 3, c.z + right.z * (i - 2.5) * 3);
}

function medals(dt: number) {
  if (medalT > 0) { medalT -= dt; if (medalT <= 0) $('medal').classList.remove('show'); return; }
  if (game.rewind.global) return;   // as conquistas esperam o mapa terminar de se remontar
  const a = medalQ.shift();
  if (!a || !started) return;
  $('medalName').textContent = a.name; $('medalDesc').textContent = a.desc;
  $('medalKick').textContent = a.kick ?? 'Conquista';
  $('medal').classList.add('show');
  medalT = a.big ? 4.5 : 3.2;
  if (a.big) { game.sfx.fanfare(); confetti(); } else game.sfx.chime();
}
function setMute(on: boolean, say = false) { game.sfx.setMuted(on); syncOpt('sound', !on); if (say) toast(on ? 'Som desligado' : 'Som ligado'); }
/** Abre um painel do menu (controles, conquistas, opções) por cima da pausa da destruição. */
function sandboxPanel(panel: string) {
  ctl.unlock(); tools.release();
  $('pause').hidden = true; pauseFrom = 'sandbox';
  menu.open(panel, true);
}
$('pauseBtn').addEventListener('click', (e) => { e.stopPropagation(); if (!started) return; tools.release(); showPause(false); });

// ---------- estado do jogo ----------
let started = false;
let cursorMode = false;
let title = true;
let orbitA = 0.6;
const center = new THREE.Vector3(SX / 2, 38, SZ / 2);
/** centro da órbita do menu e do deslize inicial: cada mapa pode ter o seu */
function syncCenter() { const c = game.gen?.center; center.set(c ? c[0] : SX / 2, c ? c[1] : 38, c ? c[2] : SZ / 2); }
const glideFrom = new THREE.Vector3(), glideTo = new THREE.Vector3();
let glideT = 1;

async function play() {
  game.sfx.start();
  menu.close();
  $('pause').hidden = true;
  $('hud').hidden = false;
  if (title) {
    ctl.pos.copy(game.render.camera.position);
    ctl.lookAt(center);
    // desliza até mais perto da vila
    glideFrom.copy(ctl.pos);
    let gk = 0.42;
    const w = game.world;
    const at = (x: number, y: number, z: number) => w.solid(Math.floor(x), Math.floor(y), Math.floor(z));
    // nada sólido numa bolha em volta da câmera (telhado ou galho grudado na cara fica feio)...
    const near = (v: THREE.Vector3) => {
      for (let a = -8; a <= 8; a += 2) for (let b = -8; b <= 8; b += 2) for (let c = -8; c <= 8; c += 2) if (at(v.x + a, v.y + b, v.z + c)) return true;
      return false;
    };
    // ...e a vista para o centro livre por uns bons metros (nada de nascer com um tronco na cara)
    const blind = (v: THREE.Vector3) => {
      const dx = center.x - v.x, dy = center.y - 4 - v.y, dz = center.z - v.z, L = Math.hypot(dx, dy, dz) || 1;
      for (let t = 2, n = Math.min(34, L * 0.5); t < n; t += 1.5) if (at(v.x + dx / L * t, v.y + dy / L * t, v.z + dz / L * t)) return true;
      return false;
    };
    do { glideTo.copy(center).lerp(ctl.pos, gk); gk += 0.05; } while (gk < 1 && (near(glideTo) || blind(glideTo)));
    glideT = 0;
    title = false;
  }
  started = true;
  ctl.enabled = true;
  if (touchMode) { cursorMode = false; $('cross').classList.remove('free'); return; }
  if (pads.active) { cursorMode = false; ctl.padPlay = true; $('cross').classList.remove('free'); return; }
  ctl.padPlay = false;
  const ok = await ctl.lock();
  cursorMode = !ok;
  $('cross').classList.toggle('free', cursorMode);
  if (cursorMode) toast('Mire com o cursor · botão direito gira a câmera');
}
$('resume').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('pause').hidden = true; play(); });
$('pHelp').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); sandboxPanel('controls'); });
$('pAchs').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); sandboxPanel('achs'); });
$('pOpts').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); sandboxPanel('opts'); });
$('pRebuild').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('pause').hidden = true; void play(); startRewind(); });
$('pNew').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('pause').hidden = true; void rebuild().then(() => play()); });
$('pMenu').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('back'); toMenu(); });

ctl.onLockChange = (locked) => {
  if (locked) ctl.freeLook = false;
  if (duel) {
    duel.pause(!locked);
    if (locked) $('cpause').hidden = true;
    else if (!duel.over && !menu.isOpen) showCPause(false);
    return;
  }
  if (match?.playing) {
    match.pause(!locked);
    if (locked) $('cpause').hidden = true;
    else if (!match.c.over && !menu.isOpen) showCPause(false);
    return;
  }
  if (!locked) wheelClose(false);
  if (!locked && started && !cursorMode) {
    tools.release();
    if (!menu.isOpen) showPause(false);
  }
  $('cross').classList.toggle('free', !locked);
};

canvas.addEventListener('mousedown', (e) => {
  if (duel) {
    if (!ctl.locked && !ctl.freeLook) { if (!duel.over && $('cpause').hidden) lockCombat(); return; }
    duel.mouseDown(e.button);
    return;
  }
  if (match?.playing) {
    if (!ctl.locked && !ctl.freeLook) { if (!match.c.over) lockCombat(); return; }
    match.mouseDown(e.button);
    return;
  }
  if (!started) return;
  if (wheel.open) { wheelClose(true); return; }
  if (ctl.locked) { tools.down(e.button); return; }
  if (cursorMode) {
    if (e.button === 2) ctl.rightDrag = true;
    else if (e.button === 0) tools.down(0);
  } else if ($('pause').hidden && !menu.isOpen) play();
});
addEventListener('mouseup', (e) => { if (duel) { duel.mouseUp(e.button); return; } if (match?.playing) { match.mouseUp(e.button); return; } tools.up(e.button); if (e.button === 2) ctl.rightDrag = false; });
canvas.addEventListener('wheel', (e) => {
  if (duel) { e.preventDefault(); return; }
  if (match?.playing) { e.preventDefault(); match.wheel(e.deltaY); return; }
  if (!started) return;
  e.preventDefault();
  if (wheel.open) { wheel.step(e.deltaY > 0 ? 1 : -1); return; }
  tools.select(tools.cur + (e.deltaY > 0 ? 1 : -1));
}, { passive: false });

let lastR = -10;
addEventListener('keydown', (e) => {
  if (duel) {
    if (e.code === 'Escape' && ctl.freeLook) { ctl.freeLook = false; duel.pause(true); if (!duel.over && !menu.isOpen) showCPause(false); return; }
    if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.code === 'KeyG' && !e.repeat && !duel.paused && !duel.net && !duel.talk) { setSlow(!game.slowmo); return; }
    if (!e.repeat && !duel.paused) duel.keyDown(e.code);
    return;
  }
  if (match?.playing) {
    // sem a trava, o Esc não solta nada: pausa aqui
    if (e.code === 'Escape' && ctl.freeLook) {
      ctl.freeLook = false;
      match.pause(true);
      if (!match.c.over && !menu.isOpen) showCPause(false);
      return;
    }
    if (!e.repeat) match.keyDown(e);
    else if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    return;
  }
  if (e.code === 'Tab' && started && !title && !menu.isOpen && $('pause').hidden) { e.preventDefault(); if (!e.repeat) wheelOpen(); return; }
  if (!started || e.repeat) return;
  const c = e.code;
  if (c === 'Escape' && wheel.open) { wheelClose(false); return; }
  // dirigindo: R desvira, H buzina (o carro lê as teclas), F sai do carro
  if (tools.drive.driving && (c === 'KeyR' || c === 'KeyH' || c === 'KeyF' || c === 'KeyQ' || c === 'KeyE')) { if (c === 'KeyF') tools.drive.exit(); return; }
  if (c.startsWith('Digit')) { const d = +c.slice(5), n = d === 0 ? 9 : d - 1; if (n >= 0 && n < TOOLS.length) tools.select(n); wheelClose(false); }
  else if (c === 'KeyQ') tools.resize(-1);
  else if (c === 'KeyE') tools.resize(1);
  else if (c === 'KeyT') setTod((game.render.tod + 1) % 4, true);
  else if (c === 'KeyG') setSlow(!game.slowmo);
  else if (c === 'KeyM') setMute(!game.sfx.muted, true);
  else if (c === 'KeyN') setMusic(!game.sfx.music, true);
  else if (c === 'KeyV') { document.body.classList.toggle('photo'); if (document.body.classList.contains('photo')) toast('Modo foto · V volta'); }
  else if (c === 'KeyH') sandboxPanel('controls');
  else if (c === 'KeyJ') setChallengeMin(!$('chal').classList.contains('min'));
  else if (c === 'KeyF') tools.down(2);
  else if (c === 'KeyP') {
    const q = (game.render.quality + 3) % 4;
    game.render.setQuality(q);
    autoQ = false;
    menu.opts.quality = q; menu.persist();
    toast(`Qualidade: ${Q_NAMES[q]}`);
  } else if (c === 'KeyR') askRewind('Aperte R');
  if (c === 'Space' || c.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', (e) => { if (duel) return; if (match?.playing) { match.keyUp(e); return; } if (e.code === 'KeyF') tools.up(2); if (e.code === 'Tab') wheelClose(true); });
addEventListener('resize', () => game.render.resize());

// ---------- toque (celular e tablet) ----------
let touchMode = false;
function enableTouch() {
  if (touchMode) return;
  touchMode = true; ctl.touch = true;
  menu.touch = true; // vale no próximo desenho do menu (sem refazer embaixo do dedo)
  document.body.classList.add('touch');
  $('touch').hidden = false;
  $('pauseBtn').hidden = false;
  $('cross').classList.remove('free');
}
const coarse = matchMedia('(pointer: coarse)').matches;
if (coarse) enableTouch();
addEventListener('touchstart', enableTouch, { passive: true, capture: true });

const looks = new Map<number, { x: number; y: number; sx: number; sy: number; t: number; moved: boolean; using: boolean }>();
function ndc(x: number, y: number) {
  const r = canvas.getBoundingClientRect();
  return new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
}
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  if (!started) return;
  for (const t of Array.from(e.changedTouches)) looks.set(t.identifier, { x: t.clientX, y: t.clientY, sx: t.clientX, sy: t.clientY, t: performance.now(), moved: false, using: false });
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  for (const t of Array.from(e.changedTouches)) {
    const L = looks.get(t.identifier);
    if (!L) continue;
    const dx = t.clientX - L.x, dy = t.clientY - L.y;
    L.x = t.clientX; L.y = t.clientY;
    // dedo parado que virou "segurar": arrastar mira a ferramenta (o laser corta onde o dedo passa)
    if (L.using) { ctl.tapAim = ndc(L.x, L.y); continue; }
    if (Math.hypot(t.clientX - L.sx, t.clientY - L.sy) > 14) L.moved = true;
    if (!L.moved) continue;
    ctl.yaw -= dx * 0.006;
    ctl.pitch = Math.max(-1.55, Math.min(1.55, ctl.pitch - dy * 0.006));
    ctl.lastLook = performance.now();
  }
}, { passive: false });
let tapT = 0;
const endLook = (e: TouchEvent) => {
  e.preventDefault();
  for (const t of Array.from(e.changedTouches)) {
    const L = looks.get(t.identifier);
    looks.delete(t.identifier);
    if (!L) continue;
    if (L.using) { tools.up(0); ctl.tapAim = null; continue; }
    if (L.moved || !started || e.type === 'touchcancel') continue;
    // toque rápido: usa a ferramenta onde tocou
    ctl.tapAim = ndc(t.clientX, t.clientY);
    tools.down(0);
    tapT = 0.09;
  }
};
canvas.addEventListener('touchend', endLook, { passive: false });
canvas.addEventListener('touchcancel', endLook, { passive: false });
function tapTick(dt: number) {
  // segurar o dedo parado na tela = segurar o botão da ferramenta
  const now = performance.now();
  for (const L of looks.values()) {
    if (L.moved || L.using || now - L.t < 280 || !started) continue;
    L.using = true;
    ctl.tapAim = ndc(L.x, L.y);
    tools.down(0);
  }
  if (tapT <= 0) return;
  tapT -= dt;
  if (tapT <= 0) { tools.up(0); ctl.tapAim = null; }
}

const stickEl = $('stick'), knob = stickEl.querySelector('i') as HTMLElement;
let stickId = -1;
function moveStick(t: Touch) {
  const r = stickEl.getBoundingClientRect(), R = r.width / 2;
  let x = (t.clientX - r.left - R) / R, y = (t.clientY - r.top - R) / R;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  ctl.stick.set(x, y);
  knob.style.transform = `translate(${(x * R * 0.62).toFixed(1)}px, ${(y * R * 0.62).toFixed(1)}px)`;
}
stickEl.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; stickId = t.identifier; moveStick(t); }, { passive: false });
stickEl.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of Array.from(e.changedTouches)) if (t.identifier === stickId) moveStick(t); }, { passive: false });
const endStick = (e: TouchEvent) => {
  for (const t of Array.from(e.changedTouches)) if (t.identifier === stickId) { stickId = -1; ctl.stick.set(0, 0); knob.style.transform = ''; }
};
stickEl.addEventListener('touchend', endStick);
stickEl.addEventListener('touchcancel', endStick);

function holdBtn(id: string, down: () => void, up: () => void) {
  const b = $(id);
  const end = () => { if (!b.classList.contains('on')) return; b.classList.remove('on'); up(); };
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch { /* ok */ } b.classList.add('on'); down(); });
  b.addEventListener('pointerup', end);
  b.addEventListener('pointercancel', end);
  b.addEventListener('lostpointercapture', end);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
holdBtn('tUse', () => { ctl.tapAim = null; tools.down(0); }, () => tools.up(0));
holdBtn('tAlt', () => tools.down(2), () => tools.up(2));
holdBtn('tUp', () => ctl.keys.add('Space'), () => ctl.keys.delete('Space'));
holdBtn('tDown', () => ctl.keys.add('KeyC'), () => ctl.keys.delete('KeyC'));
$('szMinus').addEventListener('click', (e) => { e.stopPropagation(); tools.resize(-1); });
$('szPlus').addEventListener('click', (e) => { e.stopPropagation(); tools.resize(1); });

// ---------- controle (gamepad) ----------
// O controle faz o papel do teclado e do mouse: as mesmas ações, com analógico de verdade para andar e olhar.
pads.onConnect = (_p, on) => { toast(on ? 'Controle conectado' : 'Controle desconectado'); if (!on && duel?.split && !duel.paused && !duel.over) padPause(); menu.padChanged(); };
/** teclas que o controle está segurando em cada conjunto de teclas (para soltar só as dele) */
const padHeldKeys = new Map<Set<string>, Set<string>>();
function padHold(keys: Set<string>, code: string, on: boolean) {
  let mine = padHeldKeys.get(keys);
  if (!mine) { mine = new Set(); padHeldKeys.set(keys, mine); }
  if (on) { if (!keys.has(code)) { keys.add(code); mine.add(code); } }
  else if (mine.has(code)) { keys.delete(code); mine.delete(code); }
}
/** botões do mouse que o controle está segurando, por jogador */
const padMouse: [boolean, boolean][] = [[false, false], [false, false]];
function padReleaseAll() {
  for (const [keys, mine] of padHeldKeys) { for (const c of mine) keys.delete(c); mine.clear(); }
  for (let i = 0; i < 2; i++) {
    if (padMouse[i][0]) { if (duel) duel.mouseUp(0, i); else if (match) match.mouseUp(0); else tools.up(0); }
    if (padMouse[i][1]) { if (duel) duel.mouseUp(2, i); else if (match) match.mouseUp(2); else tools.up(2); }
    padMouse[i] = [false, false];
  }
  ctl.padMove.set(0, 0);
  if (duel) for (const L of duel.locals) L.move.set(0, 0);
  padFast = false;
}
function padMouseSet(i: number, b: 0 | 2, on: boolean) {
  const k = b ? 1 : 0;
  if (padMouse[i][k] === on) return;
  padMouse[i][k] = on;
  if (duel) { if (on) duel.mouseDown(b, i); else duel.mouseUp(b, i); }
  else if (match?.playing) { if (on) match.mouseDown(b); else match.mouseUp(b); }
  else if (on) tools.down(b); else tools.up(b);
}
/** analógico direito: gira a câmera (curva suave: inclinar pouco gira devagar) */
function padLook(look: { yaw: number; pitch: number }, p: Pad, dt: number, k = 1) {
  if (!p.rx && !p.ry) return;
  const c = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 1.7);
  const s = (menu.opts.padSens ?? 1) * k;
  look.yaw -= c(p.rx) * 3.1 * s * dt;
  look.pitch -= c(p.ry) * 2.2 * s * dt * (menu.opts.padInvert ? -1 : 1);
  look.pitch = Math.max(-1.5, Math.min(1.5, look.pitch));
  ctl.lastLook = performance.now();
}
/** a tela por cima de tudo agora (menu, pausa, fim de partida) */
function padRoot(): HTMLElement | null {
  if (menu.isOpen) return menu.root;
  for (const id of ['pause', 'cpause']) if (!$(id).hidden) return $(id);
  return document.querySelector<HTMLElement>('#titan .tend:not([hidden]), #fps .endm:not([hidden])');
}
const visibleBtns = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled])')).filter((b) => b.offsetParent !== null);
function sendKey(code: string, root: HTMLElement) {
  const a = document.activeElement as HTMLElement | null;
  const t = a && root.contains(a) ? a : root;
  for (const type of ['keydown', 'keyup']) t.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
}
let navDir = '', navT = 0, padFast = false;
function padMenu(p: Pad, root: HTMLElement, dt: number) {
  const dir = p.down(BTN.UP) || p.ly < -0.55 ? 'ArrowUp' : p.down(BTN.DOWN) || p.ly > 0.55 ? 'ArrowDown'
    : p.down(BTN.LEFT) || p.lx < -0.55 ? 'ArrowLeft' : p.down(BTN.RIGHT) || p.lx > 0.55 ? 'ArrowRight' : '';
  let step = false;
  if (dir !== navDir) { navDir = dir; navT = 0.36; step = !!dir; }
  else if (dir) { navT -= dt; if (navT <= 0) { navT = 0.1; step = true; } }
  const bs = visibleBtns(root);
  const a = document.activeElement as HTMLElement | null;
  const inside = !!a && root.contains(a) && a !== root;
  if (step) {
    if (!inside) bs[0]?.focus({ preventScroll: false });
    else if (root === menu.root || root.id === 'pause' || root.id === 'cpause') sendKey(dir, root);
    else {
      // telas de fim: anda entre os botões
      const k = bs.indexOf(a!), d = dir === 'ArrowDown' || dir === 'ArrowRight' ? 1 : -1;
      bs[(k + d + bs.length) % bs.length]?.focus();
    }
  }
  if (p.hit(BTN.A)) { if (inside && a!.matches('button, [data-row]')) a!.click(); else bs[0]?.focus(); }
  if (p.hit(BTN.B) || p.hit(BTN.START)) {
    if (root === menu.root) { if (p.hit(BTN.B)) sendKey('Escape', root); }
    else if (root.id === 'pause') $('resume').click();
    else if (root.id === 'cpause') $('cresume').click();
  }
  // vitrine do menu: o analógico direito gira a arma ou o herói
  if (p.rx && preview.on) preview.spin += p.rx * dt * 2.4;
}
/** Start: pausa o que estiver rodando. */
function padPause() {
  padReleaseAll();
  if (duel) { ctl.freeLook = false; duel.pause(true); ctl.unlock(); if (!duel.over) showCPause(false); }
  else if (match?.playing) { ctl.freeLook = false; match.pause(true); ctl.unlock(); if (!match.c.over) showCPause(false); }
  else if (started) { tools.release(); ctl.unlock(); showPause(false); }
}
/** Qual controle comanda o jogador i (na tela dividida com um controle só, o 1 fica no teclado). */
function padOf(i: number): Pad | null {
  const L = pads.list;
  if (duel?.split) return L.length >= 2 ? L[i] ?? null : i === 1 ? L[0] ?? null : null;
  return i === 0 ? pads.main : null;
}
function padTitan(i: number, p: Pad, dt: number) {
  const d = duel!, L = d.locals[i];
  if (!L) return;
  L.move.set(p.lx, p.ly);
  padLook(L.look, p, dt);
  padHold(L.keys, 'Space', p.down(BTN.A)); if (p.hit(BTN.A)) d.keyDown('Space', i);
  padHold(L.keys, 'KeyC', p.down(BTN.B));
  padHold(L.keys, 'ShiftLeft', p.down(BTN.RB) || p.down(BTN.LS));
  if (p.hit(BTN.RB) || p.hit(BTN.LS)) d.keyDown('ShiftLeft', i);
  padMouseSet(i, 0, p.down(BTN.X) || p.down(BTN.RT));
  padMouseSet(i, 2, p.down(BTN.LT));
  if (p.hit(BTN.Y)) d.keyDown('KeyQ', i);
  if (p.hit(BTN.LB)) d.keyDown('KeyF', i);
  if (p.hit(BTN.RS)) d.keyDown('KeyE', i);
  if (p.hit(BTN.UP)) d.keyDown('KeyR', i);
  if (p.hit(BTN.BACK)) d.keyDown('Tab', i);
  if (p.hit(BTN.LEFT) && !d.net && !d.talk) setSlow(!game.slowmo);
}
const fakeKey = (code: string) => ({ code, preventDefault() { /* nada */ } }) as unknown as KeyboardEvent;
function padCombatTick(p: Pad, dt: number) {
  const m = match!;
  // correr: aperta L3 e continua correndo até soltar o analógico
  if (p.hit(BTN.LS)) padFast = !padFast;
  if (Math.hypot(p.lx, p.ly) < 0.2) padFast = false;
  ctl.padMove.set(p.lx, p.ly);
  padLook(ctl, p, dt, p.down(BTN.LT) ? 0.45 : 1);
  padHold(ctl.keys, 'ShiftLeft', padFast);
  padHold(ctl.keys, 'Space', p.down(BTN.A));
  if (p.hit(BTN.A)) { m.keyDown(fakeKey('Space')); if (m.p && m.p.deadT > 1.4) { m.mouseDown(0); m.mouseUp(0); } }
  padHold(ctl.keys, 'KeyX', p.down(BTN.LB));
  padHold(ctl.keys, 'KeyI', p.down(BTN.RS));
  padHold(ctl.keys, 'KeyQ', p.down(BTN.LEFT));
  padHold(ctl.keys, 'KeyE', p.down(BTN.RIGHT));
  padMouseSet(0, 0, p.down(BTN.RT));
  padMouseSet(0, 2, p.down(BTN.LT));
  const edge: [number, string][] = [[BTN.B, 'KeyC'], [BTN.X, 'KeyR'], [BTN.RB, 'KeyG'], [BTN.UP, 'KeyF'], [BTN.DOWN, 'KeyN']];
  for (const [b, c] of edge) if (p.hit(b)) m.keyDown(fakeKey(c));
  if (p.hit(BTN.Y)) m.wheel(1);
  if (p.hit(BTN.BACK)) m.keyDown(fakeKey('Tab'));
  if (p.up(BTN.BACK)) m.keyUp(fakeKey('Tab'));
}
function padSandbox(p: Pad, dt: number) {
  if (p.hit(BTN.LS)) padFast = !padFast;
  if (Math.hypot(p.lx, p.ly) < 0.1) padFast = false;
  ctl.padMove.set(p.lx, p.ly);
  padLook(ctl, p, dt);
  padHold(ctl.keys, 'Space', p.down(BTN.A));
  padHold(ctl.keys, 'KeyC', p.down(BTN.B));
  padHold(ctl.keys, 'ShiftLeft', padFast);
  padMouseSet(0, 0, p.down(BTN.RT));
  padMouseSet(0, 2, p.down(BTN.LT));
  if (p.hit(BTN.RB)) tools.select(tools.cur + 1);
  if (p.hit(BTN.LB)) tools.select(tools.cur - 1);
  if (p.hit(BTN.UP)) tools.resize(1);
  if (p.hit(BTN.DOWN)) tools.resize(-1);
  if (p.hit(BTN.X)) setTod((game.render.tod + 1) % 4, true);
  if (p.hit(BTN.Y)) setSlow(!game.slowmo);
  if (p.hit(BTN.LEFT)) askRewind(`Aperte ${btnName(BTN.LEFT)}`);
  if (p.hit(BTN.RIGHT)) { document.body.classList.toggle('photo'); if (document.body.classList.contains('photo')) toast(`Modo foto · ${btnName(BTN.RIGHT)} volta`); }
  if (p.hit(BTN.BACK)) sandboxPanel('controls');
}
let padWas = false, padAct = false;
function padTick(dt: number) {
  pads.poll();
  if (pads.active !== padAct) { padAct = pads.active; menu.padChanged(); setDuelKeys(); }
  if (!pads.list.length) { if (padWas) { padReleaseAll(); padWas = false; } return; }
  const root = padRoot();
  const main = pads.main;
  if (root) {
    if (padWas) { padReleaseAll(); padWas = false; }
    if (main && (pads.active || root !== menu.root || main.lastUse > performance.now() - 400)) padMenu(main, root, dt);
    return;
  }
  navDir = '';
  if (duel && !duel.over) {
    if (duel.paused) return;
    let any = false;
    for (let i = 0; i < duel.locals.length; i++) {
      const p = padOf(i);
      if (!p) continue;
      if (p.hit(BTN.START)) { padPause(); return; }
      padTitan(i, p, dt); any = true;
    }
    padWas = any;
    return;
  }
  if (!main || !pads.active) { if (padWas) { padReleaseAll(); padWas = false; } return; }
  // na tela de título: A ou Start abre o menu
  if (title && !match) { if (main.hit(BTN.A) || main.hit(BTN.START)) menu.open('main'); return; }
  if (main.hit(BTN.START)) { padPause(); return; }
  if (match?.playing && !match.c.over) { padCombatTick(main, dt); padWas = true; return; }
  if (started && !title && !match && glideT >= 1) { padSandbox(main, dt); padWas = true; return; }
}
(window as any).__g.pads = pads;


// ---------- rebobinar: o mapa se remonta, farelo por farelo ----------
function askRewind(how: string) {
  if (game.rewind.global) return;
  const now = performance.now() / 1000;
  if (now - lastR < 1.6) { lastR = -10; startRewind(); }
  else { lastR = now; toast(`${how} de novo para rebobinar o mapa`); }
}
function startRewind() {
  if (!game.ready || match || game.rewind.global) return;
  tools.clear();
  const n = game.rewind.start(null);
  if (!n) { toast('O mapa já está inteiro'); return; }
  game.sfx.rewind(game.rewind.T);
  $('rwFill').style.transform = 'scaleX(0)';
  $('rewind').hidden = false;
  // cena de cinema: o resto do HUD sai de cena enquanto o mapa se remonta
  document.body.classList.add('rw');
  $('toast').classList.remove('show'); toastT = 0;
  if (medalT > 0) { medalT = 0; $('medal').classList.remove('show'); }
}
game.rewind.onDone = () => {
  $('rewind').hidden = true;
  document.body.classList.remove('rw');
  game.ach.unlock('rebobinar');
  toast(`${game.map.name} de volta ao começo`);
};
tools.onRewindAll = () => askRewind('Clique com o direito');

async function rebuild() {
  tools.clear();
  toast('Reconstruindo');
  game.seed = 7 + ((Math.random() * 9000) | 0) + 1;
  await game.reset(() => {});
  toast(`${game.map.name} novinha`);
}

// ---------- combate ----------
let match: Match | null = null;
// combate online
const onlineC = new OnlineUI({
  key: 'c', max: 10, maxBots: 8,
  rules: () => { const k = menu.save.cfg; return { map: 'ruinas', mode: k.mode, lives: 0, diff: k.diff, limit: k.limit, time: k.time }; },
  tag: () => menu.save.loadout.primary, tagName: (id) => gunById(id).name, teamMode: (m) => m === 'tdm',
});
menu.onlineC = onlineC;
onlineC.onChange = () => menu.refreshOnline();
onlineC.onStart = (hc) => { void goCombatNet(hc); };
(window as any).__g.onlineC = onlineC;
// ---------- corrida ----------
let race: Race | null = null;
function killRace() { if (!race) return; race.dispose(); race = null; (window as any).__g.race = null; }
function startRace() {
  killRace();
  tools.select(TOOLS.findIndex((t) => t.id === 'car'));
  race = new Race(game, ctl, tools.drive);
  race.onAgain = () => { void (async () => { killRace(); if (await loadMap(game.map.id)) { menu.close(); startRace(); play(); } })(); };
  (window as any).__g.race = race;
}
(window as any).__g.startRace = () => startRace();
function killMatch() {
  if (!match) return;
  const net = !!match.c.net;
  match.dispose(); match = null; (window as any).__g.match = null;
  if (net) onlineC.matchOver();
}
async function goCombatNet(hc: HostCfg) {
  endDuel();
  game.seed = hc.seed;
  if (!(await loadMap('ruinas', 'onlinec'))) { onlineC.matchOver(); return; }
  if (!onlineC.inMatch || !onlineC.room) return; // saiu da sala enquanto carregava
  menu.close();
  wheelClose(false);
  fade(560);
  killMatch();
  tools.release(); tools.clear();
  const sv = menu.save;
  const link = new FpsLink(onlineC.room, hc, onlineC.isHost, onlineC.name);
  const cfg: MatchCfg = { mode: hc.mode === 'tdm' ? 'tdm' : 'ffa', allies: 0, enemies: hc.bots, diff: hc.diff, limit: hc.limit, time: hc.time };
  match = new Match(game, ctl, cfg, { player: true, prefs: { ...sv.prefs }, look: { ...sv.look }, loadout: { ...sv.loadout }, name: onlineC.name, net: link });
  $('hud').hidden = true;
  match.onLeave = () => toMenu();
  match.onAgain = () => toMenu('onlinec');
  (window as any).__g.match = match;
  game.sfx.start();
  match.update(1 / 60); match.pause(true); showCPause(true);
}
/** Partida com o jogador, ou só bots lutando (fundo do menu). */
function startCombat(withPlayer: boolean) {
  wheelClose(false);
  if (match || withPlayer) fade(withPlayer ? 560 : 700);
  killMatch();
  const sv = menu.save;
  // fundo do menu: uma batalha que não acaba nunca
  const cfg = withPlayer ? { ...sv.cfg } : { ...DEFAULT_CFG, allies: 4, enemies: 5, limit: 1e9, time: 1e9 };
  match = new Match(game, ctl, cfg, { player: withPlayer, prefs: { ...sv.prefs }, look: { ...sv.look }, loadout: { ...sv.loadout } });
  $('hud').hidden = true;
  match.onLeave = () => toMenu();
  match.onAgain = () => { $('cpause').hidden = true; startCombat(true); lockCombat(); };
  (window as any).__g.match = match;
}
// ---------- Titãs ----------
let duel: Duel | null = null;
function endDuel() { if (!duel) return; game.slowmo = false; const net = !!duel.net; duel.dispose(); duel = null; (window as any).__g.duel = null; if (net) online.matchOver(); }
function startDuel(over?: Partial<DuelCfg>) {
  wheelClose(false);
  fade(560);
  killMatch();
  endDuel();
  tools.release(); tools.clear();
  title = false; started = false; ctl.enabled = false;
  $('hud').hidden = true;
  const t = menu.titan;
  duel = new Duel(game, ctl, over ? { ...DEFAULT_DUEL, ...over } : { ...t, p2: t.split ? t.hero2 : undefined });
  duel.onLeave = () => toMenu();
  duel.onAgain = () => { $('cpause').hidden = true; if (over?.story != null) void playChapter(over.story); else { startDuel(); lockCombat(); } };
  duel.onHero = (i, id) => { if (i === 0) menu.titan.hero = id; else menu.titan.hero2 = id; menu.persist(); };
  setDuelKeys();
  (window as any).__g.duel = duel;
  // os titãs trazem modelos e materiais novos: compila tudo antes da briga começar
  if (!loadingMap && !params.has('nowarm')) { showLoader('Preparando os titãs'); void finishLoader('Preparando os titãs', false); }
}
/** Nomes das teclas no HUD de cada jogador: teclado ou botões do controle dele. */
function setDuelKeys() {
  if (!duel) return;
  duel.keyNames = (i) => {
    const p = padOf(i);
    if (p && (i > 0 || pads.active)) return { punch: `${btnName(BTN.X, p.ps)}/${btnName(BTN.RT, p.ps)}`, power: btnName(BTN.LT, p.ps), special: btnName(BTN.Y, p.ps), dash: btnName(BTN.RB, p.ps), fly: btnName(BTN.LB, p.ps), swap: btnName(BTN.BACK, p.ps), grab: btnName(BTN.RS, p.ps), fin: btnName(BTN.UP, p.ps) };
    const k = (id: string) => keyName(keyOf(id));
    return { punch: 'Clique', power: 'Direito', special: k('q'), dash: k('run'), fly: k('light'), swap: k('tab'), grab: k('e'), fin: k('reload') };
  };
  duel.buildAbil();
}
// ---------- Titãs online ----------
const online = new OnlineUI({
  key: 't', max: 6, maxBots: 4,
  rules: () => { const c = menu.titan; return { map: c.map, mode: c.mode === 'free' ? 'ffa' : c.mode, lives: c.lives, diff: c.diff, limit: 0, time: 0 }; },
  tag: () => menu.titan.hero, tagName: (id) => heroById(id).name, teamMode: (m) => m === 'teams',
});
menu.online = online;
online.onChange = () => menu.refreshOnline();
online.onStart = (hc) => { void goTitanNet(new NetLink(online.room!, hc, online.isHost, online.name), hc); };
async function goTitanNet(link: NetLink, hc: HostCfg) {
  // todos geram a mesma cidade (mesma semente), sempre do zero
  game.seed = hc.seed;
  if (!(await loadMap(hc.map, 'online'))) { online.matchOver(); return; }
  if (!online.inMatch) return; // saiu da sala enquanto carregava
  menu.close();
  wheelClose(false);
  fade(560);
  tools.release(); tools.clear();
  title = false; started = false; ctl.enabled = false;
  $('hud').hidden = true;
  duel = new Duel(game, ctl, { ...menu.titan, map: hc.map, mode: hc.mode as DuelCfg['mode'], lives: hc.lives, diff: hc.diff, foes: hc.bots, allies: 0 }, link);
  duel.onLeave = () => toMenu();
  duel.onAgain = () => toMenu('online');
  (window as any).__g.duel = duel;
  showLoader('Preparando os titãs'); void finishLoader('Preparando os titãs', false);
  game.sfx.start();
  duel.update(1 / 60); duel.pause(true); showCPause(true);
}
(window as any).__g.online = online;

/** Modo história: sempre numa cidade nova, com a conversa antes e depois. */
async function playChapter(i: number) {
  const ch = CHAPTERS[i];
  if (!ch) { toMenu(); return; }
  $('cpause').hidden = true;
  endDuel();
  if (!(await loadMap(ch.cfg.map))) return;
  menu.close();
  startDuel({ ...ch.cfg, story: i, split: false, p2: undefined });
  duel!.onWin = (n) => { if ((store.get<number>(STORY_KEY) ?? 0) < n + 1) store.set(STORY_KEY, n + 1); };
  duel!.onNext = () => { void playChapter(i + 1); };
  game.sfx.start();
  duel!.update(1 / 60); duel!.pause(true); showCPause(true);
}
(window as any).__g.playChapter = playChapter;
menu.onStory = (i) => { void playChapter(i); };

async function goTitan() {
  if (menu.titan.split && !pads.list.length) { toast('Tela dividida: ligue um controle e aperte um botão nele'); return; }
  const id = menu.titan.map;
  const here = game.map.id === id;
  if (!here && !(await loadMap(id))) return;
  menu.close();
  startDuel();
  game.sfx.start();
  if (here) lockCombat();
  else { duel!.update(1 / 60); duel!.pause(true); showCPause(true); }
}
async function lockCombat() {
  game.sfx.start();
  // tela dividida com um controle só: o jogador 1 usa o mouse, então trava
  if (pads.active && !(duel?.split && pads.list.length < 2)) {
    // no controle não precisa travar o mouse
    ctl.freeLook = true; ctl.padPlay = true;
    match?.pause(false); duel?.pause(false); $('cpause').hidden = true;
    return;
  }
  ctl.padPlay = false;
  const ok = await ctl.lock();
  if (!ok) {
    // a página não deixou travar o mouse: joga assim mesmo, com o mouse solto girando a câmera
    ctl.freeLook = true;
    match?.pause(false); duel?.pause(false); $('cpause').hidden = true;
    toast('Mouse solto: mova o mouse para mirar · Esc pausa');
  }
}
const DIFF_NAME = ['Recruta', 'Soldado', 'Veterano'];
function showCPause(ready: boolean) {
  if (duel) {
    const t = duel.cfg, h = heroById(t.hero);
    $('cpKick').textContent = ready ? 'Pronto' : 'Pausado';
    $('cpTitle').textContent = h.name;
    const nn = duel.net ? duel.net.hc.ids.length : 0;
    const two = duel.split ? ' · tela dividida' : '';
    $('cpTitle').textContent = duel.split ? `${h.name} × ${heroById(duel.locals[1].h.def.id).name}` : h.name;
    $('cpSub').textContent = duel.net ? `${game.map.name} · online, ${nn} ${nn === 1 ? 'jogador' : 'jogadores'}${t.foes ? ` e ${t.foes} ${t.foes === 1 ? 'bot' : 'bots'}` : ''} · ${t.mode === 'teams' ? 'equipes' : 'todos contra todos'}`
      : t.mode === 'free' ? `${game.map.name} · destruição livre${two}`
      : `${game.map.name} · ${t.mode === 'teams' ? `equipes, ${t.allies ? `${t.allies} aliados` : duel.split ? 'só vocês' : 'sozinho'} contra ${t.foes}` : duel.split ? `um contra o outro${t.foes ? `, mais ${t.foes} ${t.foes === 1 ? 'bot' : 'bots'}` : ''}` : `todos contra todos, ${t.foes} ${t.foes === 1 ? 'adversário' : 'adversários'}`}${two}`;
    const keys = $('cpKeys');
    keys.hidden = !ready;
    if (ready) { keys.innerHTML = keysHtml(pads.active || duel.split ? padKeysTitan() : KEYS_TITAN); keys.dataset.k = 'titan'; }
    $('cresume').textContent = ready ? 'Começar' : 'Continuar';
    $('cresume').classList.toggle('primary', ready);
    $('chelp').hidden = true;
    $('carms').hidden = true;
    $('cpFoot').textContent = `${t.mode === 'free' ? 'Sem limite de vidas' : `${t.lives} ${t.lives === 1 ? 'vida' : 'vidas'}`} · ${game.stats.destroyed.toLocaleString('pt-BR')} pedaços no chão`;
    $('cpause').hidden = false;
    $('cresume').focus({ preventScroll: true });
    return;
  }
  const c = match?.c, cfg = c?.cfg ?? menu.save.cfg;
  $('cpKick').textContent = ready ? 'Pronto' : 'Pausado';
  $('cpTitle').textContent = mapById('ruinas').name;
  const nc = c?.net ? c.net.hc.ids.length : 0;
  $('cpSub').textContent = c?.net ? `Online · ${nc} ${nc === 1 ? 'jogador' : 'jogadores'}${cfg.enemies ? ` e ${cfg.enemies} ${cfg.enemies === 1 ? 'bot' : 'bots'}` : ''} · ${cfg.mode === 'tdm' ? 'equipes' : 'todos contra todos'}`
    : cfg.mode === 'tdm'
    ? `Equipes · ${cfg.allies ? `${cfg.allies} aliados` : 'sozinho'} contra ${cfg.enemies} · ${DIFF_NAME[cfg.diff] ?? ''}`
    : `Todos contra todos · ${cfg.enemies} adversários · ${DIFF_NAME[cfg.diff] ?? ''}`;
  const keys = $('cpKeys');
  keys.hidden = !ready;
  const kk = pads.active ? 'combat-pad' : 'combat';
  if (ready && keys.dataset.k !== kk) { keys.innerHTML = keysHtml(pads.active ? padKeysCombat() : COMBAT_KEYS); keys.dataset.k = kk; }
  $('cresume').textContent = ready ? 'Começar' : 'Continuar';
  $('cresume').classList.toggle('primary', ready);
  $('chelp').hidden = ready;
  $('carms').hidden = ready || !match?.p;
  if (c && !ready) {
    const left = Math.max(0, cfg.time - c.time);
    $('cpFoot').textContent = `${cfg.mode === 'tdm' ? `Placar ${c.score[0]} × ${c.score[1]} · ` : ''}${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
  } else $('cpFoot').textContent = `Até ${cfg.limit} abates · ${Math.round(cfg.time / 60)} min`;
  $('cpause').hidden = false;
  $('cresume').focus({ preventScroll: true });
}
function showPause(ready: boolean) {
  $('pKick').textContent = ready ? 'Destruição' : 'Pausado';
  $('pTitle').textContent = game.map.name;
  $('pSub').textContent = ready ? game.map.desc : `${TODS[game.render.tod].name}${game.slowmo ? ' · câmera lenta' : ''}`;
  $('resume').textContent = ready ? 'Começar' : 'Continuar';
  $('resume').classList.toggle('primary', ready);
  $('pHelp').hidden = ready; $('pAchs').hidden = ready; $('pRebuild').hidden = ready;
  $('pNew').hidden = ready || game.map.id !== 'ilha';
  $('pFoot').textContent = `${game.stats.destroyed.toLocaleString('pt-BR')} destruídos`;
  $('pause').hidden = false;
  $('resume').focus({ preventScroll: true });
}
$('cresume').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('cpause').hidden = true; lockCombat(); });
$('chelp').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('cpause').hidden = true; pauseFrom = 'combat'; menu.open('controls', true); });
$('carms').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('cpause').hidden = true; pauseFrom = 'combat'; armsBefore = JSON.stringify(menu.save.loadout); menu.open('arsenal', true); });
let armsBefore = '';
/** Volta do Arsenal no meio da partida: arma nova já (se acabou de nascer ou está morto) ou na próxima vida. */
function applyArms() {
  const p = match?.p, lo = menu.save.loadout;
  if (!p || !armsBefore || JSON.stringify(lo) === armsBefore) { armsBefore = ''; return; }
  armsBefore = '';
  const s = p.s;
  if (!s.alive || performance.now() - s.bornAt < 8000) { if (s.alive) s.equip({ ...lo }); else s.pending = { ...lo }; toast(s.alive ? 'Armas trocadas' : 'Armas novas quando você voltar'); }
  else { s.pending = { ...lo }; toast('Armas novas na próxima vez que você nascer'); }
}
$('copts').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('ok'); $('cpause').hidden = true; pauseFrom = duel ? 'titan' : 'combat'; menu.open('opts', true); });
$('cleave').addEventListener('click', (e) => { e.stopPropagation(); game.sfx.ui('back'); toMenu(); });
// navegação por setas e sons nos menus de pausa (o menu principal cuida dos dele)
for (const id of ['pause', 'cpause']) {
  const root = $(id);
  root.addEventListener('keydown', (e) => {
    if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp') return;
    const bs = Array.from(root.querySelectorAll<HTMLElement>('button')).filter((b) => !b.hidden);
    const k = bs.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    bs[(k + (e.code === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
  });
  root.addEventListener('focusin', () => game.sfx.ui('move'));
  root.addEventListener('mouseover', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && b !== document.activeElement) b.focus({ preventScroll: true }); });
}

// ---------- menu ----------
let pauseFrom: 'sandbox' | 'combat' | 'titan' | null = null;
(window as any).__g.menu = menu;
(window as any).__g.preview = preview;
const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
menu.today = () => `<ol>${ch.goals.map((g) => `<li class="${g.done ? 'done' : ''}">${escHtml(g.def.text(g.n))}</li>`).join('')}</ol>`;
menu.achs = () => ACHS.map((a) => ({ id: a.id, name: a.name, desc: a.desc, on: game.ach.got.has(a.id) }));
menu.curMap = () => (game.map.mode === 'sandbox' ? game.map.id : '');
menu.onSound = (k) => game.sfx.ui(k);
menu.onPreview = (w) => {
  if (!w) preview.hide();
  else if ('gun' in w) preview.showGun(w.gun, w.color);
  else preview.showBody(w.look);
};
menu.onCombat = () => { void goCombat(); };
menu.onTitan = () => { void goTitan(); };
(window as any).__g.startDuel = startDuel;
menu.onSandbox = (id) => { void goSandbox(id); };
menu.onOpts = applyOpts;
// ---------- instalar como app (tela cheia, funciona sem internet) ----------
let installEv: any = null;
const standalone = () => matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || (navigator as any).standalone === true;
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') && !params.has('nosw')) {
  addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEv = e; menu.refreshMain(); });
addEventListener('appinstalled', () => { installEv = null; toast('Kolapso instalado · abra pelo ícone'); menu.refreshMain(); });
menu.canInstall = () => !!installEv && !standalone();
menu.onInstall = () => {
  if (!installEv) return;
  const ev = installEv; installEv = null;
  ev.prompt();
  ev.userChoice?.finally?.(() => menu.refreshMain());
};
menu.onBack = () => {
  if (pauseFrom === 'titan' && duel) showCPause(false);
  else if (pauseFrom === 'combat' && match?.playing) { applyArms(); showCPause(false); }
  else if (pauseFrom === 'sandbox' && started) showPause(false);
  pauseFrom = null;
};
// o primeiro clique em qualquer lugar já liga o som (o navegador exige um gesto)
addEventListener('pointerdown', () => game.sfx.start(), { capture: true });
// arrastar na vitrine gira a arma ou o boneco
{
  let dragX = -1;
  const root = menu.root;
  root.addEventListener('pointerdown', (e) => {
    if (!preview.on || (e.target as HTMLElement).closest('button')) return;
    dragX = e.clientX; root.classList.add('drag');
    try { root.setPointerCapture(e.pointerId); } catch { /* ok */ }
  });
  root.addEventListener('pointermove', (e) => {
    if (dragX < 0) return;
    preview.spin += (e.clientX - dragX) * 0.0016;
    dragX = e.clientX;
  });
  const end = () => { dragX = -1; root.classList.remove('drag'); };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}

/** Guarda na hora uma opção mudada por atalho (M, N, P) para o menu mostrar igual. */
function syncOpt(k: 'music' | 'sound', v: boolean) {
  if (menu.opts[k] === v) return;
  menu.opts[k] = v;
  menu.persist();
}
function applyOpts() {
  const o = menu.opts;
  game.render.setOverrides({ res: o.res, shadows: o.shadows, vol: o.vol, ao: o.ao, bloom: o.bloom });
  frameCap = o.cap;
  if (o.quality < 0) { if (!autoQ) { autoQ = true; aqDropped = false; aqGood = 0; aqWarm = 1.5; } }
  else { autoQ = false; if (game.render.quality !== o.quality) game.render.setQuality(o.quality); }
  if (game.sfx.music !== o.music) setMusic(o.music);
  if (game.sfx.muted === o.sound) setMute(!o.sound);
  match?.setPrefs(menu.save.prefs);
}

/** Volta para o menu principal, com o jogo rodando atrás. */
function toMenu(panel = 'main') {
  wheelClose(false);
  ctl.freeLook = false;
  ctl.unlock();
  tools.release();
  started = false;
  ctl.enabled = false;
  pauseFrom = null;
  $('hud').hidden = true; $('pause').hidden = true; $('cpause').hidden = true;
  document.body.classList.remove('photo');
  const wasNet = !!duel?.net, wasNetC = !!match?.c.net;
  if (duel) { endDuel(); fade(500); }
  killRace();
  if (wasNet && panel !== 'online') online.leave();
  if (wasNetC && panel !== 'onlinec') onlineC.leave();
  if (game.map.mode === 'combat') startCombat(false);
  else { fade(600); killMatch(); title = true; }
  menu.open(panel);
}

let loadingMap = false;
/** Troca de mapa por trás do menu (a barrinha embaixo mostra o progresso). */
async function loadMap(id: string, panel = 'main') {
  if (loadingMap) return false;
  loadingMap = true;
  menu.open(panel);
  menu.setReady(false);
  killMatch();
  killRace();
  endDuel();
  tools.clear();
  title = true;
  game.map = mapById(id);
  showLoader('Carregando ' + game.map.name);
  await game.reset(progress);
  syncCenter();
  await finishLoader();
  menu.setReady(true);
  loadingMap = false;
  aqWarm = 2.5; aqAcc = 0; aqN = 0;
  return true;
}

async function goCombat() {
  endDuel();
  const here = game.map.mode === 'combat';
  if (!here && !(await loadMap('ruinas'))) return;
  menu.close();
  startCombat(true);
  game.sfx.start();
  // ainda dentro do clique: o navegador deixa travar o mouse; depois de carregar, pede mais um clique
  if (here) lockCombat();
  else {
    match!.update(1 / 60); // um passo para a câmera já ficar nos olhos do soldado
    match!.pause(true);
    showCPause(true);
  }
}

async function goSandbox(id: string) {
  const here = game.map.id === id;
  if (!here) { if (!(await loadMap(id))) return; }
  else { killMatch(); endDuel(); }
  menu.close();
  title = true;
  // pista: já com a ferramenta de dirigir na mão
  if (id === 'pista') tools.select(TOOLS.findIndex((t) => t.id === 'car'));
  if (game.map.race) startRace();
  if (here || touchMode) play();
  else showPause(true);
}

// ---------- carregamento ----------
function progress(p: number, msg: string) {
  $('loadFill').style.width = `${(p * 100).toFixed(0)}%`;
  $('loadMsg').textContent = msg;
  // a tela grande reserva o fim da barra para os shaders
  const k = Math.min(0.86, p * 0.86);
  $('ldFill').style.width = `${(k * 100).toFixed(0)}%`;
  $('ldPct').textContent = `${(k * 100).toFixed(0)}%`;
  $('ldMsg').textContent = p >= 1 ? 'Compilando shaders' : msg;
}
const TIPS = [
  'Segure o clique para carregar um soco: quanto mais tempo, mais longe o outro voa.',
  'Na Pista, segure R para desvirar o carro e H para buzinar.',
  'O jogo ajusta a qualidade sozinho pelo seu FPS; dá para travar em Ajustes.',
  'Prédios desabam andar por andar: acerte a base para derrubar tudo.',
  'No modo Titãs, E agarra carros, pedaços de prédio e até o inimigo.',
  'Rebobinar remonta o mundo inteiro: os farelos voltam voando.',
  'Feche outras abas pesadas para o jogo ficar mais fluido.',
];
let loaderOn = false;
function showLoader(msg = 'Preparando…') {
  const el = $('loader');
  loaderOn = true;
  el.hidden = false; el.classList.remove('out');
  $('ldMsg').textContent = msg; $('ldFill').style.width = '0%'; $('ldPct').textContent = '0%';
  $('ldTip').textContent = TIPS[(Math.random() * TIPS.length) | 0];
}
/** Compila os shaders atrás da tela, completa a barra e some com a tela. */
async function finishLoader(msg = 'Compilando shaders', full = true) {
  if (!loaderOn) showLoader(msg);
  $('ldMsg').textContent = msg; $('ldFill').style.width = '90%'; $('ldPct').textContent = '90%';
  await new Promise((r) => requestAnimationFrame(() => r(0)));
  await game.render.warmup(full);
  $('ldFill').style.width = '100%'; $('ldPct').textContent = '100%'; $('ldMsg').textContent = 'Pronto';
  await new Promise((r) => setTimeout(r, 120));
  loaderOn = false;
  const el = $('loader');
  el.classList.add('out');
  setTimeout(() => { if (!loaderOn) el.hidden = true; }, 480);
}

const hot = (window as any).claude?.hot;
hot?.snapshot?.(() => ({
  cam: [ctl.pos.x, ctl.pos.y, ctl.pos.z, ctl.yaw, ctl.pitch], tool: tools.cur, tod: game.render.tod, sizes: tools.sizes,
}));

async function boot(data: any) {
  game.render.resize();
  // começa na cidade em ruínas, com os bots lutando atrás do menu (no celular, na ilha)
  game.map = mapById(params.get('map') ?? (coarse ? 'ilha' : 'ruinas'));
  store.connect();
  initInput();
  menu.open('main');
  menu.setReady(false);
  showLoader();
  await game.build(progress);
  syncCenter();
  await finishLoader();
  menu.setReady(true);
  if (data?.tod != null) setTod(data.tod);
  if (data?.tool != null) tools.select(data.tool);
  if (Array.isArray(data?.sizes)) data.sizes.forEach((s: number, i: number) => { const t = TOOLS[i]; if (t && typeof s === 'number' && isFinite(s)) tools.sizes[i] = Math.max(t.min, Math.min(t.max, s)); });
  if (Array.isArray(data?.cam)) {
    ctl.pos.set(data.cam[0], data.cam[1], data.cam[2]); ctl.yaw = data.cam[3]; ctl.pitch = data.cam[4];
    title = false;
  }
  refreshTool();
  const shot = params.get('shot');
  if (shot) {
    const v = shot.split(',').map(Number);
    ctl.pos.set(v[0], v[1], v[2]); ctl.yaw = v[3]; ctl.pitch = v[4];
    title = false;
    menu.close(); $('hud').hidden = false; started = true; ctl.enabled = true; cursorMode = true;
    $('cross').classList.remove('free');
  }
  if (game.map.mode === 'combat') {
    const now = params.has('play');
    if (now) menu.close();
    startCombat(now);
  }
  if (params.get('tod')) setTod(+params.get('tod')!);
  applyOpts();
  if (params.get('q')) { autoQ = false; game.render.setQuality(+params.get('q')!); }
  else if (coarse && menu.opts.quality < 0) game.render.setQuality(1); // celular: começa leve, o automático sobe se der
  requestAnimationFrame(loop);
}

// ---------- qualidade automática: mede o fps e ajusta ----------
const Q_NAMES = ['mínima', 'leve', 'média', 'alta'];
let autoQ = !params.get('q'), aqAcc = 0, aqN = 0, aqWarm = 2.5, aqGood = 0, aqDropped = false;
function autoQuality(dt: number) {
  // vale na ilha, no combate e até atrás do menu; nunca enquanto um mapa carrega
  if (!autoQ || loadingMap || document.hidden || (!started && !match && !duel)) return;
  if (aqWarm > 0) { aqWarm -= dt; return; }
  if (dt > 0.25) return;
  aqAcc += dt; aqN++;
  if (aqAcc < 2.5) return;
  const fps = aqN / aqAcc;
  aqAcc = 0; aqN = 0;
  const q = game.render.quality;
  if (fps < 36 && q > 0) {
    game.render.setQuality(q - 1);
    aqDropped = true; aqWarm = 1.5; aqGood = 0;
    toast(`Qualidade ajustada: ${Q_NAMES[q - 1]} (P muda)`);
  } else if (fps > 57 && q < 3 && !aqDropped) {
    if (++aqGood >= 2) { game.render.setQuality(q + 1); aqGood = 0; aqWarm = 1.5; }
  } else aqGood = 0;
}

let last = performance.now();
let hudT = 0;
const fpsEl = params.has('fps') ? document.body.appendChild(Object.assign(document.createElement('div'), { style: 'position:fixed;left:8px;bottom:8px;color:#fff;font:12px monospace;text-shadow:0 1px 2px #000' })) : null;
let fpsAcc = 0, fpsN = 0;

let frameCap = 0;
function loop(now: number) {
  requestAnimationFrame(loop);
  // limite de quadros (PC fraco esquenta menos): pula o quadro se ainda é cedo
  if (frameCap && now - last < 1000 / frameCap - 2) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!(window as any).__g.hold) { frame(dt); autoQuality(dt); }
}

function frame(dt: number) {
  padTick(dt);
  game.timeScale += ((wheel.open ? 0.1 : game.slowmo ? 0.22 : 1) - game.timeScale) * (1 - Math.exp(-dt * (wheel.open ? 12 : 6)));
  const cam = game.render.camera;
  if (duel) {
    duel.update(dt);
  } else if (match) {
    match.update(dt);
  } else if (title) {
    orbitA += dt * 0.05;
    cam.position.set(center.x + Math.cos(orbitA) * 215, 125, center.z + Math.sin(orbitA) * 215);
    cam.lookAt(center.x, center.y - 4, center.z);
    ctl.pos.copy(cam.position);
  } else if (glideT < 1) {
    glideT = Math.min(1, glideT + dt / 1.4);
    const k = 1 - Math.pow(1 - glideT, 3);
    ctl.pos.copy(glideFrom).lerp(glideTo, k);
    ctl.update(0);
  } else {
    ctl.update(dt);
  }
  if (!match && !duel) tools.update(dt, Math.min(dt, 1 / 30) * game.timeScale);
  if (race && started) race.update(dt);
  // corrida pausada: o mundo congela (senão os adversários seguem sem piloto)
  if ((!race || started) && !race?.replay) game.update(dt);
  if (tools.busy) game.render.renderer.shadowMap.needsUpdate = true;
  // tremida de câmera
  const r = game.render;
  if (r.shake > 0.001) {
    const s = r.shake * (match || duel ? 0.35 : 0.9);
    cam.position.x += (Math.random() - .5) * s; cam.position.y += (Math.random() - .5) * s; cam.position.z += (Math.random() - .5) * s;
    r.shake *= Math.exp(-dt * 7);
  }
  U_TIME.value += dt;
  preview.update(dt);
  if (duel?.split) {
    // uma câmera por jogador, cada uma na sua metade; a tremida vale para as duas
    const vs = duel.views().map((v) => {
      const s = r.shake * 0.35, p = v.pos.clone();
      if (s > 0.001) p.add(new THREE.Vector3((Math.random() - .5) * s, (Math.random() - .5) * s, (Math.random() - .5) * s));
      return { pos: p, quat: v.quat, fov: v.fov };
    });
    r.renderViews(vs);
  } else {
    if (r.splitN !== 1) r.setSplit(1);
    r.render();
  }
  hudT -= dt;
  if (hudT <= 0 && started) {
    hudT = 0.1;
    $('count').textContent = game.stats.destroyed.toLocaleString('pt-BR');
    if (chDirty) { chDirty = false; renderChallenge(); }
  }
  if (game.rewind.global) $('rwFill').style.transform = `scaleX(${game.rewind.progress.toFixed(3)})`;
  else if (!$('rewind').hidden) { $('rewind').hidden = true; document.body.classList.remove('rw'); }
  medals(dt);
  tapTick(dt);
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('show'); }
  if (hintT > 0 && started) { hintT -= dt; if (hintT <= 0) $('toolLabel').classList.add('quiet'); }
  if (fpsEl) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fpsEl.textContent = `${(fpsN / fpsAcc).toFixed(0)} fps · cacos ${game.debris.n} · corpos ${game.bodies.list.length} · areia ${game.granular.nCur}`; fpsAcc = 0; fpsN = 0; }
  }
}

import { U } from './render';
const U_TIME = U.uTime;
(window as any).__g.frame = frame;

if (hot?.ready) hot.ready(boot); else boot(hot?.data ?? {});
void SZ;
