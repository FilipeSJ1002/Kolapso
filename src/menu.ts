// Menu inicial minimalista: só texto, por cima do jogo que continua rodando atrás.
// Combate, Destruição, Arsenal (armas), Vestiário (visual) e Opções. Tudo fica salvo.
import { GUNS, GUN_COLORS, gunById } from './fps/guns';
import { DEFAULT_LOOK, type Look } from './fps/body';
import { DEFAULT_LOADOUT, type Loadout } from './fps/soldier';
import { DEFAULT_CFG, type MatchCfg } from './fps/combat';
import { DEFAULT_PREFS, type Prefs } from './fps/match';
import { MAPS } from './maps';
import { ico } from './ui';
import { store } from './store';
import { BINDS, keyOf, keyName, setBind, resetBinds, captureNext } from './input';
import { HEROES, BOSSES, heroById } from './titan/heroes';
import { DEFAULT_DUEL, DIFF_T, type DuelCfg } from './titan/duel';
import type { OnlineUI } from './titan/lobby';
import { CHAPTERS, STORY_KEY } from './titan/story';
import { TOD_T, WEATHER_T } from './titan/weather';
import { BTN, btnName, pads, capturePad, setPadBind, resetPadBinds } from './pad';

export interface FpsSave { prefs: Prefs; look: Look; loadout: Loadout; cfg: MatchCfg }
/** quality: -1 automática, 0..3 fixa */
export interface Opts { quality: number; music: boolean; sound: boolean; res: number; shadows: boolean; vol: boolean; ao: boolean; bloom: boolean; cap: number; padSens: number; padInvert: boolean }
export const DEFAULT_OPTS: Opts = { quality: -1, music: true, sound: true, res: 1, shadows: true, vol: true, ao: true, bloom: true, cap: 0, padSens: 1, padInvert: false };

interface Row {
  label: string;
  /** título de seção antes da linha */
  sec?: string;
  value: () => string;
  step?: (d: number) => void;
  swatch?: () => number | null;
  hover?: () => void;
}
type Named = { n: string; c: number };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const wrap = (i: number, n: number) => ((i % n) + n) % n;
function cycle<T>(list: T[], cur: T, d: number, eq: (a: T, b: T) => boolean = (a, b) => a === b) {
  const i = list.findIndex((x) => eq(x, cur));
  return list[wrap((i < 0 ? 0 : i) + d, list.length)];
}

const TOPS: Named[] = [
  { n: 'Oliva', c: 0x55603f }, { n: 'Verde-escuro', c: 0x3e4a34 }, { n: 'Areia', c: 0x9a8a66 }, { n: 'Coiote', c: 0x6e5c44 },
  { n: 'Cinza', c: 0x5a5c62 }, { n: 'Azul-noite', c: 0x2e3748 }, { n: 'Preto', c: 0x26272b },
];
const PANTS: Named[] = [
  { n: 'Oliva', c: 0x47513a }, { n: 'Verde-escuro', c: 0x3a4030 }, { n: 'Areia', c: 0x857456 }, { n: 'Coiote', c: 0x5e5040 },
  { n: 'Cinza', c: 0x4a4c52 }, { n: 'Azul-noite', c: 0x2a303c }, { n: 'Jeans', c: 0x34425c }, { n: 'Preto', c: 0x222326 },
];
const CAMOS = ['Lisa', 'Floresta', 'Digital', 'Urbana', 'Deserto'];
const VESTS: Named[] = [{ n: 'Sem colete', c: -1 }, { n: 'Oliva', c: 0x3a3f2c }, { n: 'Coiote', c: 0x6a5a40 }, { n: 'Cinza', c: 0x4a4c50 }, { n: 'Preto', c: 0x1e1f22 }];
const GEARS: Named[] = [{ n: 'Oliva', c: 0x2d3224 }, { n: 'Coiote', c: 0x5e5040 }, { n: 'Preto', c: 0x1c1d20 }];
const HEADS = ['Nada', 'Capacete', 'Gorro'];
const FACES = ['Rosto', 'Balaclava'];
const SKINS: Named[] = [
  { n: 'Clara', c: 0xf2c9a6 }, { n: 'Clara média', c: 0xe0ac84 }, { n: 'Média', c: 0xc68a64 },
  { n: 'Morena', c: 0x9c6844 }, { n: 'Escura', c: 0x7a4c30 }, { n: 'Bem escura', c: 0x5a3622 },
];
const HAIRS: Named[] = [{ n: 'Castanho-escuro', c: 0x2a1d14 }, { n: 'Castanho', c: 0x4a3022 }, { n: 'Preto', c: 0x1a1412 }, { n: 'Loiro', c: 0x8a6a3c }, { n: 'Grisalho', c: 0x6a6a6a }, { n: 'Ruivo', c: 0x8a3e1e }];
const DIFFS = ['Recruta', 'Soldado', 'Veterano'];
const Q_LABEL = ['Mínima', 'Leve', 'Média', 'Alta'];
/** botões que dá para trocar, com o que fazem em cada modo */
const PAD_ROWS: [number, string][] = [
  [BTN.A, 'Pular · subir'], [BTN.B, 'Agachar · descer'], [BTN.X, 'Soco · recarregar'], [BTN.Y, 'Especial · trocar arma'],
  [BTN.LB, 'Voar · curar'], [BTN.RB, 'Disparada · granada'], [BTN.LT, 'Poder · mirar'], [BTN.RT, 'Soco · atirar'],
  [BTN.LS, 'Correr'], [BTN.RS, 'Agarrar · olhar o corpo'], [BTN.UP, 'Golpe final · lanterna'], [BTN.DOWN, 'Visão noturna'],
  [BTN.LEFT, 'Inclinar esq. · câmera lenta'], [BTN.RIGHT, 'Inclinar dir.'], [BTN.BACK, 'Trocar herói · placar'],
];

function gunStats(id: string) {
  const d = gunById(id);
  const cl = (v: number) => Math.max(0.06, Math.min(1, v));
  return [
    ['Dano', cl((d.energy * Math.pow(d.pellets, 0.6)) / 48)],
    ['Cadência', cl(d.rpm / 920)],
    ['Precisão', cl(1 - Math.log10(d.spreadAds / 0.0004) / 2.2)],
    ['Controle', cl(1 - d.kick / 0.1)],
  ] as [string, number][];
}

export interface AchView { id: string; name: string; desc: string; on: boolean }

const MAIN_ITEMS: { go: string; label: string; desc: string }[] = [
  { go: 'titan', label: 'Titãs', desc: 'Heróis com superpoderes brigando no meio da cidade. Cada soco derruba um prédio, e o corpo também se quebra.' },
  { go: 'combat', label: 'Combate', desc: 'Partida contra bots numa cidade em ruínas, à noite. Tudo se quebra, inclusive você.' },
  { go: 'destroy', label: 'Destruição', desc: 'Mapas de voxel para desmontar com calma: marreta, bombas, canhão, fogo e mais.' },
  { go: 'arsenal', label: 'Arsenal', desc: 'Armas principal e secundária, e o acabamento delas.' },
  { go: 'locker', label: 'Vestiário', desc: 'Farda, colete, capacete e rosto do seu soldado.' },
  { go: 'opts', label: 'Opções', desc: 'Mira, campo de visão, qualidade gráfica e som.' },
];

const KEYS_SANDBOX: [string[], string][] = [
  [['W', 'A', 'S', 'D'], 'Voar'], [['Espaço', 'C'], 'Subir e descer'], [['Shift'], 'Voar rápido'],
  [['Clique'], 'Usar a ferramenta'], [['Direito'], 'Ação secundária'], [['1–0', 'Roda'], 'Trocar de ferramenta'], [['Tab'], 'Menu rápido (segure)'],
  [['Q', 'E'], 'Tamanho'], [['G'], 'Câmera lenta'], [['T'], 'Horário do dia'], [['V'], 'Modo foto'], [['J'], 'Desafio do dia'],
  [['R', 'R'], 'Rebobinar o mapa'],
];
const KEYS_COMBAT: [string[], string][] = [
  [['W', 'A', 'S', 'D'], 'Andar'], [['Shift'], 'Correr'], [['C'], 'Agachar'], [['Espaço'], 'Pular'],
  [['Direito'], 'Mirar'], [['R'], 'Recarregar'], [['G'], 'Granada'], [['F'], 'Lanterna'], [['N'], 'Visão noturna'], [['V'], 'Câmera corporal'], [['Q', 'E'], 'Inclinar'],
  [['X'], 'Segurar para curar'], [['I'], 'Olhar o corpo'], [['B'], 'Conferir o pente'], [['Tab'], 'Placar'],
];
export const keysHtml = (list: [string[], string][]) => list.map(([k, t]) => `<span class="kk">${k.map((x) => `<kbd>${esc(x)}</kbd>`).join('')}</span><span>${esc(t)}</span>`).join('');
export const COMBAT_KEYS = KEYS_COMBAT;
export const KEYS_TITAN: [string[], string][] = [
  [['W', 'A', 'S', 'D'], 'Andar / voar'], [['Espaço'], 'Pular / subir'], [['C'], 'Descer'], [['F'], 'Voar ou pousar'],
  [['Clique'], 'Soco (segure: carregado)'], [['Direito'], 'Poder'], [['Q'], 'Especial'], [['Shift'], 'Correr / disparada'], [['E'], 'Agarrar / arremessar'], [['R'], 'Golpe final (barra cheia)'], [['G'], 'Câmera lenta'], [['Tab'], 'Trocar de herói (livre)'],
];
// no controle (nomes dos botões como estão nele: Xbox ou PlayStation)
const b = (...i: number[]) => i.map((x) => btnName(x));
const STICKS: [string[], string][] = [[['Analógico esq.'], 'Andar'], [['Analógico dir.'], 'Olhar']];
export const padKeysTitan = (): [string[], string][] => [
  [['Analógico esq.'], 'Andar / voar'], [['Analógico dir.'], 'Olhar'], [b(BTN.A), 'Pular / subir'], [b(BTN.B), 'Descer'], [b(BTN.LB), 'Voar ou pousar'],
  [b(BTN.X, BTN.RT), 'Soco (segure: carregado)'], [b(BTN.LT), 'Poder'], [b(BTN.Y), 'Especial'], [b(BTN.RB), 'Correr / disparada'],
  [b(BTN.RS), 'Agarrar / arremessar'], [b(BTN.UP), 'Golpe final (barra cheia)'], [b(BTN.LEFT), 'Câmera lenta'], [b(BTN.BACK), 'Trocar de herói (livre)'], [b(BTN.START), 'Pausa'],
];
export const padKeysCombat = (): [string[], string][] => [
  ...STICKS, [b(BTN.LS), 'Correr'], [b(BTN.A), 'Pular'], [b(BTN.B), 'Agachar'], [b(BTN.RT), 'Atirar'], [b(BTN.LT), 'Mirar'],
  [b(BTN.X), 'Recarregar'], [b(BTN.Y), 'Trocar de arma'], [b(BTN.RB), 'Granada'], [b(BTN.LB), 'Segurar para curar'],
  [b(BTN.UP), 'Lanterna'], [b(BTN.DOWN), 'Visão noturna'], [b(BTN.LEFT, BTN.RIGHT), 'Inclinar'], [b(BTN.RS), 'Olhar o corpo'], [b(BTN.BACK), 'Placar'], [b(BTN.START), 'Pausa'],
];
export const padKeysSandbox = (): [string[], string][] => [
  [['Analógico esq.'], 'Voar'], [['Analógico dir.'], 'Olhar'], [b(BTN.A, BTN.B), 'Subir e descer'], [b(BTN.LS), 'Voar rápido'],
  [b(BTN.RT), 'Usar a ferramenta'], [b(BTN.LT), 'Ação secundária'], [b(BTN.LB, BTN.RB), 'Trocar de ferramenta'], [b(BTN.UP, BTN.DOWN), 'Tamanho'],
  [b(BTN.Y), 'Câmera lenta'], [b(BTN.X), 'Horário do dia'], [b(BTN.RIGHT), 'Modo foto'], [b(BTN.LEFT, BTN.LEFT), 'Rebobinar o mapa'], [b(BTN.BACK), 'Ajuda'], [b(BTN.START), 'Pausa'],
];

export class Menu {
  root: HTMLElement;
  save: FpsSave;
  opts: Opts;
  private panel = 'main';
  private pauseMode = false;
  private body: HTMLElement;
  private rows: Row[] = [];
  /** arma mostrada na vitrine do Arsenal */
  private showSlot = 0;
  /** item do menu principal em foco (para voltar a ele) */
  private lastMain = 'titan';
  titan: DuelCfg;
  ready = false;
  /** celular/tablet: o combate precisa de teclado e mouse */
  touch = false;
  onCombat: (() => void) | null = null;
  onTitan: (() => void) | null = null;
  /** modo história: começa o capítulo i */
  onStory: ((i: number) => void) | null = null;
  online: OnlineUI | null = null;
  onlineC: OnlineUI | null = null;
  private get onl() { return this.panel === 'onlinec' ? this.onlineC : this.online; }
  private onlineState = '';
  onSandbox: ((id: string) => void) | null = null;
  onPreview: ((what: { gun: string; color: number } | { look: Look } | null) => void) | null = null;
  onOpts: (() => void) | null = null;
  /** redesenha o menu principal se ele estiver aberto (o botão de instalar aparece/some) */
  refreshMain() { if (!this.root.hidden && this.panel === 'main') this.render(); }
  /** o navegador deixa instalar como app */
  canInstall: (() => boolean) | null = null;
  onInstall: (() => void) | null = null;
  /** "Voltar" quando o menu foi aberto pela pausa */
  onBack: (() => void) | null = null;
  private pauseRoot = '';
  /** sons da interface: mover o foco, confirmar, voltar */
  onSound: ((k: 'move' | 'ok' | 'back') => void) | null = null;
  today: () => string = () => '';
  achs: () => AchView[] = () => [];
  curMap: () => string = () => '';

  constructor() {
    this.root = document.getElementById('menu')!;
    this.body = this.root.querySelector('.mcol') as HTMLElement;
    const sv = store.get<Partial<FpsSave>>('fps') ?? {};
    this.save = {
      prefs: { ...DEFAULT_PREFS, ...(sv.prefs ?? {}) },
      look: { ...DEFAULT_LOOK, ...(sv.look ?? {}) },
      loadout: { ...DEFAULT_LOADOUT, ...(sv.loadout ?? {}) },
      cfg: { ...DEFAULT_CFG, ...(sv.cfg ?? {}) },
    };
    this.titan = { ...DEFAULT_DUEL, ...(store.get<Partial<DuelCfg>>('titan') ?? {}) };
    if (![...HEROES, ...BOSSES].some((h) => h.id === this.titan.hero)) this.titan.hero = DEFAULT_DUEL.hero;
    this.opts = { ...DEFAULT_OPTS, ...(store.get<Partial<Opts>>('opts') ?? {}) };
    store.merge.push((remote) => {
      if (remote.fps) { const r = remote.fps as Partial<FpsSave>; Object.assign(this.save.prefs, r.prefs ?? {}); Object.assign(this.save.look, r.look ?? {}); Object.assign(this.save.loadout, r.loadout ?? {}); Object.assign(this.save.cfg, r.cfg ?? {}); }
      if (remote.opts) Object.assign(this.opts, remote.opts);
      if (remote.titan) Object.assign(this.titan, remote.titan);
      if (!this.root.hidden) this.render();
    });
    this.root.addEventListener('keydown', (e) => this.key(e));
    // som baixinho ao passar de um item para outro
    let lastFocus: Element | null = null;
    this.body.addEventListener('focusin', (e) => {
      const t = e.target as HTMLElement;
      if (t !== lastFocus && t.matches('button')) { lastFocus = t; this.onSound?.('move'); }
      this.describe(t);
    });
    this.body.addEventListener('mouseover', (e) => {
      const t = (e.target as HTMLElement).closest('button');
      if (t && !t.disabled && t !== document.activeElement) t.focus({ preventScroll: true });
    });
  }

  get isOpen() { return !this.root.hidden; }

  open(panel = 'main', pause = false) {
    this.pauseMode = pause;
    this.pauseRoot = pause ? panel : '';
    this.root.hidden = false;
    this.root.classList.toggle('paused', pause);
    this.go(panel);
  }

  close() {
    this.root.hidden = true;
    this.onPreview?.(null);
  }

  persist() {
    store.set('fps', JSON.parse(JSON.stringify(this.save)));
    store.set('opts', { ...this.opts });
    store.set('titan', { ...this.titan });
  }

  setReady(on: boolean) {
    this.ready = on;
    this.root.classList.toggle('loading', !on);
    if (!this.root.hidden && this.panel === 'main') {
      const f = (document.activeElement as HTMLElement)?.dataset?.go;
      this.render();
      this.focusGo(f ?? this.lastMain);
    }
  }

  private focusGo(go: string) {
    const b = this.body.querySelector<HTMLElement>(`[data-go="${go}"]:not([disabled])`) ?? this.body.querySelector<HTMLElement>('button:not([disabled])');
    b?.focus({ preventScroll: true });
  }

  private go(panel: string) {
    const from = this.panel;
    this.panel = panel;
    this.render();
    if (panel === 'main') this.focusGo(from !== 'main' ? from : this.lastMain);
    else this.body.querySelector<HTMLElement>('button:not([disabled]):not(.ogo)')?.focus({ preventScroll: true });
  }

  private back() {
    this.onSound?.('back');
    if (this.panel === 'online' || this.panel === 'onlinec') { const o = this.onl; if (o?.state === 'room') o.leave(); else this.go(this.panel === 'online' ? 'titan' : 'combat'); return; }
    if (this.panel === 'story') { this.go('titan'); return; }
    if (this.panel === 'video' || this.panel === 'keys' || this.panel === 'padkeys') { captureNext(null); capturePad(null); this.waitKey = ''; this.waitPad = -1; this.go('opts'); return; }
    // aberto direto da pausa (ex.: trocar armas no meio da partida): voltar fecha e retorna à pausa
    if (this.pauseMode && this.panel === this.pauseRoot) { this.close(); this.onBack?.(); return; }
    if (this.pauseMode && this.panel !== 'locker' && this.panel !== 'arsenal' && this.panel !== 'combat' && this.panel !== 'destroy' && this.panel !== 'titan') { this.close(); this.onBack?.(); return; }
    if (this.panel !== 'main') this.go('main');
  }

  private key(e: KeyboardEvent) {
    if (e.code === 'Escape') { e.preventDefault(); this.back(); return; }
    const t = e.target as HTMLElement;
    const i = t?.dataset?.row != null ? +t.dataset.row : -1;
    if (i >= 0 && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault();
      if (this.rows[i].step) { this.rows[i].step!(e.code === 'ArrowLeft' ? -1 : 1); this.onSound?.('move'); this.changed(i); }
      return;
    }
    const bs = Array.from(this.body.querySelectorAll<HTMLElement>('button:not([disabled])'));
    const k = bs.indexOf(t);
    if (k < 0) return;
    // cartões de mapa: grade de 2 colunas
    const grid = t.classList.contains('mcard');
    let d = 0;
    if (e.code === 'ArrowDown') d = grid ? 2 : 1;
    else if (e.code === 'ArrowUp') d = grid ? -2 : -1;
    else if (grid && e.code === 'ArrowRight') d = 1;
    else if (grid && e.code === 'ArrowLeft') d = -1;
    if (!d) return;
    e.preventDefault();
    let j = k + d;
    if (j < 0 || j >= bs.length) j = wrap(k + Math.sign(d), bs.length);
    bs[j].focus();
  }

  /** linha que abre outro painel em vez de mudar valor */
  private pendingGo = '';
  private changed(i: number) {
    this.persist();
    this.onOpts?.();
    if (this.pendingGo) { const g = this.pendingGo; this.pendingGo = ''; this.go(g); return; }
    this.render();
    this.body.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus({ preventScroll: true });
  }

  private describe(t: HTMLElement) {
    const d = this.body.querySelector<HTMLElement>('.mdesc');
    if (!d) return;
    const txt = t.dataset.desc;
    if (txt != null) d.textContent = txt;
  }

  // ---------- desenho ----------
  private head(kick: string, title: string, sub = '') {
    return `${kick ? `<p class="mk caps">${esc(kick)}</p>` : ''}<h2 class="mt">${esc(title)}</h2>${sub ? `<p class="msub">${esc(sub)}</p>` : ''}`;
  }
  private backBtn() { return `<button class="mb ghost" data-go="back">${ico('back')}Voltar</button>`; }

  private keyList: [string, string][] = [];
  private setKeys(list: [string, string][]) {
    this.keyList = list;
    const el = document.getElementById('mKeys');
    if (!el) return;
    // no controle: os mesmos atalhos com os botões dele
    const P: Record<string, string> = { Enter: btnName(BTN.A), Esc: btnName(BTN.B) };
    const L = pads.active ? list.map(([k, t]) => [k.split(' ').map((x) => P[x] ?? x).join(' '), t] as [string, string]) : list;
    el.innerHTML = L.map(([k, t]) => `<span>${k.split(' ').map((x) => `<kbd>${esc(x)}</kbd>`).join('')}${esc(t)}</span>`).join('');
  }
  /** ligaram ou soltaram um controle, ou passaram a usar outro jeito de jogar: refaz as dicas */
  padChanged() {
    this.setKeys(this.keyList);
    if (!this.root.hidden && (this.panel === 'controls' || this.panel === 'titan')) {
      // guarda o que estava em foco (linha ou botão) para devolver depois de redesenhar
      const d = (document.activeElement as HTMLElement | null)?.dataset;
      const sel = d?.row != null ? `[data-row="${d.row}"]` : d?.go ? `[data-go="${d.go}"]` : '';
      this.render();
      if (sel) this.root.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
    }
  }

  private render() {
    const p = this.panel;
    this.rows = [];
    let html = '';
    if (p === 'main') html = this.mainHtml();
    else if (p === 'combat') html = this.combatHtml();
    else if (p === 'titan') html = this.titanHtml();
    else if (p === 'story') html = this.storyHtml();
    else if (p === 'destroy') html = this.destroyHtml();
    else if (p === 'arsenal') html = this.arsenalHtml();
    else if (p === 'locker') html = this.lockerHtml();
    else if (p === 'opts') html = this.optsHtml();
    else if (p === 'video') html = this.videoHtml();
    else if (p === 'keys') html = this.keysHtml();
    else if (p === 'padkeys') html = this.padKeysHtml();
    else if (p === 'controls') html = this.controlsHtml();
    else if (p === 'achs') html = this.achsHtml();
    else if (p === 'online' || p === 'onlinec') html = this.onlineHtml();
    this.body.innerHTML = html;
    if (p === 'online' || p === 'onlinec') this.bindOnline();
    let card = this.root.querySelector<HTMLElement>('.mhero');
    if (!card) { card = document.createElement('div'); card.className = 'mhero'; this.root.appendChild(card); }
    card.hidden = p !== 'titan' && !(p === 'online' && this.online?.state === 'room');
    if (!card.hidden) card.innerHTML = this.heroCard();
    const side = this.root.querySelector('.mside');
    side?.classList.toggle('sub', p !== 'main');
    side?.classList.toggle('wide', p === 'destroy');
    // reinicia a animação de entrada da coluna
    this.body.style.animation = 'none'; void this.body.offsetWidth; this.body.style.animation = '';
    this.body.querySelectorAll<HTMLElement>('[data-row]').forEach((b) => {
      const i = +b.dataset.row!;
      if (!this.rows[i].step) return;
      b.addEventListener('click', (e) => { e.stopPropagation(); this.rows[i].step!(e.shiftKey ? -1 : 1); this.onSound?.('ok'); this.changed(i); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); this.rows[i].step!(-1); this.onSound?.('ok'); this.changed(i); });
      const hv = this.rows[i].hover;
      if (hv) { b.addEventListener('mouseenter', hv); b.addEventListener('focus', hv); }
    });
    this.body.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const g = b.dataset.go!;
      if (g === 'back') { this.back(); return; }
      this.onSound?.('ok');
      if (g === 'play-combat') { this.persist(); this.onCombat?.(); }
      else if (g === 'play-titan') { this.persist(); this.onTitan?.(); }
      else if (g.startsWith('chap:')) this.onStory?.(+g.slice(5));
      else if (g === 'keys-reset') { resetBinds(); this.render(); }
      else if (g === 'install') this.onInstall?.();
      else if (g === 'pad-reset') { resetPadBinds(); this.render(); }
      else if (g === 'lite') { const o = this.opts; o.quality = 1; o.vol = false; o.ao = false; o.res = Math.min(o.res, 0.85); this.persist(); this.onOpts?.(); this.onSound?.('ok'); this.render(); }
      else if (g.startsWith('map:')) this.onSandbox?.(g.slice(4));
      else { if (p === 'main') this.lastMain = g; this.go(g); }
    }));
    const rowsKeys: [string, string][] = [['↑ ↓', 'Navegar'], ['← →', 'Mudar'], ['Esc', 'Voltar']];
    if (p === 'main') this.setKeys([['↑ ↓', 'Navegar'], ['Enter', 'Selecionar']]);
    else if (p === 'titan') this.setKeys([['↑ ↓', 'Navegar'], ['← →', 'Mudar'], ['Enter', 'Selecionar'], ['Esc', 'Voltar']]);
    else if (p === 'destroy') this.setKeys([['← → ↑ ↓', 'Escolher'], ['Esc', 'Voltar']]);
    else if (p === 'controls' || p === 'achs') this.setKeys([['Esc', 'Voltar']]);
    else this.setKeys(rowsKeys);
    // vitrine
    const spin = document.getElementById('spinHint');
    if (spin) spin.hidden = p !== 'arsenal' && p !== 'locker' && p !== 'titan' && p !== 'online' && !(p === 'onlinec' && this.onlineC?.state === 'room');
    if (p === 'arsenal') { const lo = this.save.loadout; this.onPreview?.({ gun: this.showSlot ? lo.secondary : lo.primary, color: lo.color }); }
    else if (p === 'locker') this.onPreview?.({ look: this.save.look });
    else if (p === 'titan' || p === 'online') this.onPreview?.({ look: heroById(this.titan.hero).look });
    else if (p === 'onlinec' && this.onlineC?.state === 'room') { const lo = this.save.loadout; this.onPreview?.({ gun: lo.primary, color: lo.color }); }
    else this.onPreview?.(null);
  }

  private rowsHtml(rows: Row[]) {
    const base = this.rows.length;
    this.rows.push(...rows);
    return `<div class="mrows">${rows.map((r, k) => {
      const sw = r.swatch?.();
      const sec = r.sec ? `<p class="msec caps">${esc(r.sec)}</p>` : '';
      const val = `${sw != null && sw >= 0 ? `<i class="sw" style="background:${hex(sw)}"></i>` : ''}${esc(r.value())}`;
      return `${sec}<button class="mrow${r.step ? '' : ' ro'}" data-row="${base + k}"${r.step ? '' : ' tabindex="-1"'}><span class="ml">${esc(r.label)}</span><span class="mv">${r.step ? ico('left', 'ar') : ''}${val}${r.step ? ico('right', 'ar') : ''}</span></button>`;
    }).join('')}</div>`;
  }

  private mainHtml() {
    const dis = this.ready ? '' : ' disabled';
    const items = MAIN_ITEMS.map((it) => {
      if ((it.go === 'combat' || it.go === 'titan') && this.touch) return `<button class="mb" disabled data-desc="${esc(it.desc)}">${esc(it.label)}<span class="tag">teclado e mouse</span></button>`;
      const off = it.go === 'combat' || it.go === 'destroy' || it.go === 'titan' ? dis : '';
      return `<button class="mb" data-go="${it.go}" data-desc="${esc(it.desc)}"${off}>${esc(it.label)}</button>`;
    }).join('');
    const first = MAIN_ITEMS.find((x) => x.go === this.lastMain) ?? MAIN_ITEMS[0];
    const inst = !this.pauseMode && this.canInstall?.() ? `<button class="mb ghost" data-go="install" data-desc="Abre em janela própria, em tela cheia, e funciona sem internet">Instalar o jogo</button>` : '';
    return `${items}${inst}${this.pauseMode ? this.backBtn() : ''}<p class="mdesc">${esc(first.desc)}</p>`;
  }

  private combatHtml() {
    const c = this.save.cfg;
    const tdm = c.mode === 'tdm';
    const rows: Row[] = [
      { sec: 'Regras', label: 'Modo', value: () => (tdm ? 'Equipes' : 'Todos contra todos'), step: () => { c.mode = tdm ? 'ffa' : 'tdm'; c.limit = c.mode === 'tdm' ? 30 : 15; } },
    ];
    if (tdm) rows.push({ label: 'Aliados', value: () => (c.allies ? `${c.allies} bots` : 'Só você'), step: (d) => { c.allies = Math.max(0, Math.min(7, c.allies + d)); } });
    rows.push(
      { label: tdm ? 'Inimigos' : 'Adversários', value: () => `${c.enemies} bots`, step: (d) => { c.enemies = Math.max(1, Math.min(tdm ? 10 : 11, c.enemies + d)); } },
      { label: 'Dificuldade', value: () => DIFFS[c.diff], step: (d) => { c.diff = wrap(c.diff + d, 3); } },
      { label: 'Meta', value: () => `${c.limit} abates`, step: (d) => { c.limit = cycle(tdm ? [20, 30, 50, 75] : [10, 15, 20, 30], c.limit, d); } },
      { label: 'Tempo', value: () => `${Math.round(c.time / 60)} min`, step: (d) => { c.time = cycle([300, 600, 900, 1200], c.time, d); } },
    );
    return `${this.head('Combate', 'Nova partida', 'Cidade em ruínas · noite e neblina')}${this.rowsHtml(rows)}
      <p class="mnote">Não há barra de vida: o corpo avisa. Segure <b>I</b> para olhar as feridas e <b>X</b> para curar.</p>
      <button class="mb primary" data-go="play-combat">Começar partida</button>
      <button class="mb" data-go="onlinec">Jogar online</button>
      ${this.backBtn()}`;
  }

  private titanHtml() {
    const c = this.titan, teams = c.mode === 'teams', free = c.mode === 'free', two = !!c.split;
    const maps = MAPS.filter((m) => !m.soon);
    const ids = [...HEROES, ...BOSSES].map((h) => h.id);
    const MODES: DuelCfg['mode'][] = ['ffa', 'teams', 'free'];
    const MODE_T = { ffa: 'Todos contra todos', teams: 'Equipes', free: 'Livre (só destruir)' };
    c.hero2 ??= ids.find((x) => x !== c.hero) ?? ids[0];
    const rows: Row[] = [
      { label: two ? 'Herói · jogador 1' : 'Herói', value: () => heroById(c.hero).name, step: (d) => { c.hero = cycle(ids, c.hero, d); if (heroById(c.hero).boss && !two) { c.mode = 'teams'; c.allies = 0; c.foes = HEROES.length; } } },
      { label: 'Jogadores', value: () => (two ? (pads.list.length ? '2 · tela dividida' : '2 · ligue um controle') : '1'), step: () => { c.split = !c.split; } },
    ];
    if (two) rows.push({ label: 'Herói · jogador 2', value: () => heroById(c.hero2!).name, step: (d) => { c.hero2 = cycle(ids, c.hero2!, d); } });
    rows.push(
      { sec: 'Luta', label: 'Mapa', value: () => maps.find((m) => m.id === c.map)?.name ?? maps[0].name, step: (d) => { c.map = cycle(maps.map((m) => m.id), c.map, d); } },
      { label: 'Modo', value: () => MODE_T[c.mode] ?? MODE_T.ffa, step: (d) => { c.mode = cycle(MODES, c.mode, d); } },
    );
    if (teams) rows.push({ label: 'Aliados', value: () => (c.allies ? `${c.allies} bots` : two ? 'Só vocês' : 'Só você'), step: (d) => { c.allies = Math.max(0, Math.min(3, c.allies + d)); } });
    if (!free) rows.push(
      { label: teams ? 'Inimigos' : 'Adversários', value: () => (c.foes ? `${c.foes} ${c.foes === 1 ? 'bot' : 'bots'}` : 'Nenhum bot'), step: (d) => { c.foes = Math.max(two && !teams ? 0 : 1, Math.min(5, c.foes + d)); } },
      { label: 'Vidas', value: () => `${c.lives}`, step: (d) => { c.lives = Math.max(1, Math.min(5, c.lives + d)); } },
      { label: 'Dificuldade', value: () => DIFF_T[c.diff], step: (d) => { c.diff = wrap(c.diff + d, 3); } },
    );
    rows.push(
      { sec: 'Cenário', label: 'Horário', value: () => TOD_T[(c.tod ?? -1) + 1], step: (d) => { c.tod = wrap((c.tod ?? -1) + 1 + d, TOD_T.length) - 1; } },
      { label: 'Clima', value: () => WEATHER_T[c.weather ?? 0], step: (d) => { c.weather = wrap((c.weather ?? 0) + d, WEATHER_T.length); } },
    );
    const note = two ? `<p class="mnote">Tela dividida: o jogador 1 joga no teclado e mouse (ou no primeiro controle) e o jogador 2 no controle.${pads.list.length ? '' : ' <b>Ligue um controle e aperte um botão nele.</b>'}${!free && !teams ? ' Um contra o outro.' : ' Os dois do mesmo lado.'}</p>`
      : free ? '<p class="mnote">Sem adversários e sem vidas contadas. Troque de herói a qualquer hora (Tab ou o botão de voltar do controle).</p>' : '';
    return `${this.head('Titãs', free ? 'Destruição livre' : 'Nova luta', free ? 'Um herói, a cidade inteira e nada no caminho' : 'Contra bots ou com amigos')}${this.rowsHtml(rows)}${note}
      <button class="mb primary" data-go="play-titan">${free ? 'Destruir' : 'Lutar'}</button>
      <button class="mb" data-go="story">Modo história</button>
      <button class="mb" data-go="online">Jogar online</button>
      ${this.backBtn()}`;
  }

  // ---------- história ----------
  private storyHtml() {
    const done = store.get<number>(STORY_KEY) ?? 0;
    const btns = CHAPTERS.map((c, i) => {
      const open = i <= done;
      const tag = i < done ? '<span class="tag">concluído</span>' : open ? '' : '<span class="tag">trancado</span>';
      return `<button class="mb${i === Math.min(done, CHAPTERS.length - 1) ? ' primary' : ''}" data-go="chap:${i}"${open ? '' : ' disabled'}><em>${i + 1}</em>${esc(c.title)}${tag}</button>`;
    }).join('');
    return `${this.head('Titãs', 'Modo história', 'O Kolapso está virando os heróis contra a cidade')}<div class="chaps">${btns}</div>
      <p class="mnote">Cinco lutas curtas com conversa antes e depois. Cada capítulo ensina um golpe novo.</p>
      ${this.backBtn()}`;
  }

  // ---------- online ----------
  private onlineHtml() {
    const o = this.onl;
    if (!o) return '';
    const fps = o.kind.key === 'c';
    void o.open();
    this.onlineState = o.state;
    const c = this.titan;
    let sub = '', top = '', act = '';
    const rows: Row[] = [];
    if (o.state === 'connecting' || o.state === 'idle') sub = 'Conectando…';
    else if (o.state === 'off') {
      sub = 'Indisponível aqui';
      top = `<p class="mnote">Não deu para ligar o online agora. Confira a internet e abra de novo. A versão baixada para jogar sem internet não tem online.</p>`;
    } else if (o.state === 'lobby') {
      sub = 'Salas abertas agora';
      top = `<label class="onick"><span class="caps">Seu nome</span><input id="oNick" maxlength="16" value="${esc(o.name)}" autocomplete="off" spellcheck="false"></label>
        <label class="onick"><span class="caps">Tem um código?</span><span class="ocode"><input id="oCode" maxlength="5" placeholder="ex.: k7m2q" autocomplete="off" spellcheck="false"><button class="ogo" data-o="code">Entrar</button></span></label>`;
      act = `<button class="mb primary" data-o="create">Criar sala</button>${o.direct ? '<p class="onote">Sem conta: os navegadores se ligam direto. As salas levam alguns segundos para aparecer, e em redes muito fechadas (empresa, escola, alguns dados móveis) pode não conectar.</p>' : ''}`;
    } else {
      const maps = MAPS.filter((m) => !m.soon), ids = HEROES.map((h) => h.id);
      sub = o.isHost ? `Sua sala · ${o.code.toUpperCase()}` : `Sala ${o.code.toUpperCase()}`;
      const k = this.save.cfg, tdm = k.mode === 'tdm';
      if (fps) {
        const prim = GUNS.filter((g) => g.slot === 0).map((g) => g.id), lo = this.save.loadout;
        rows.push({ label: 'Arma', value: () => gunById(lo.primary).name, step: (d) => { lo.primary = cycle(prim, lo.primary, d); } });
        if (o.isHost) rows.push(
          { sec: 'Partida', label: 'Modo', value: () => (tdm ? 'Equipes' : 'Todos contra todos'), step: () => { k.mode = tdm ? 'ffa' : 'tdm'; k.limit = k.mode === 'tdm' ? 30 : 15; } },
          { label: 'Bots', value: () => (o.bots ? `${o.bots}` : 'Nenhum'), step: (d) => { o.setBots(o.bots + d); } },
          { label: 'Dificuldade', value: () => DIFFS[k.diff], step: (d) => { k.diff = wrap(k.diff + d, 3); } },
          { label: 'Meta', value: () => `${k.limit} abates`, step: (d) => { k.limit = cycle(tdm ? [20, 30, 50, 75] : [10, 15, 20, 30], k.limit, d); } },
          { label: 'Tempo', value: () => `${Math.round(k.time / 60)} min`, step: (d) => { k.time = cycle([300, 600, 900, 1200], k.time, d); } },
        );
      } else rows.push({ label: 'Herói', value: () => heroById(c.hero).name, step: (d) => { c.hero = cycle(ids, c.hero, d); } });
      if (o.isHost && !fps) rows.push(
        { sec: 'Luta', label: 'Mapa', value: () => maps.find((m) => m.id === c.map)?.name ?? maps[0].name, step: (d) => { c.map = cycle(maps.map((m) => m.id), c.map, d); } },
        { label: 'Modo', value: () => (c.mode === 'teams' ? 'Equipes' : 'Todos contra todos'), step: () => { c.mode = c.mode === 'teams' ? 'ffa' : 'teams'; } },
        { label: 'Bots', value: () => (o.bots ? `${o.bots}` : 'Nenhum'), step: (d) => { o.setBots(o.bots + d); } },
        { label: 'Vidas', value: () => `${c.lives}`, step: (d) => { c.lives = Math.max(1, Math.min(5, c.lives + d)); } },
        { label: 'Dificuldade', value: () => DIFF_T[c.diff], step: (d) => { c.diff = wrap(c.diff + d, 3); } },
      );
      act = o.isHost ? `<button class="mb primary" data-o="start">${fps ? 'Começar partida' : 'Começar luta'}</button>` : '';
      act += `<button class="mb ghost" data-o="leave">Sair da sala</button>`;
    }
    return `${this.head(fps ? 'Combate' : 'Titãs', 'Online', sub)}${top}<div class="odyn">${this.onlineDyn()}</div>${rows.length ? this.rowsHtml(rows) : ''}${act}${o.state === 'room' ? '' : this.backBtn()}`;
  }
  /** a parte que muda sozinha (salas, jogadores, avisos) */
  private onlineDyn() {
    const o = this.onl!;
    const msg = o.msg ? `<p class="onote">${esc(o.msg)}</p>` : '';
    if (o.state === 'lobby') {
      const L = o.salas();
      const list = L.length ? L.map((s) => `<button class="mb osala" data-sala="${s.c}"${s.o ? '' : ' disabled'}><b>${esc(s.n)}</b><span>${s.m ? esc(s.m) + ' · ' : ''}${s.k} ${s.k === 1 ? 'jogador' : 'jogadores'}${s.o ? '' : ' · lutando'}</span></button>`).join('')
        : '<p class="onote">Nenhuma sala aberta. Crie uma e chame os amigos.</p>';
      return msg + list;
    }
    if (o.state !== 'room') return msg;
    const ps = o.players();
    const hc = o.shown();
    const li = ps.map((p) => `<li${p.me ? ' class="me"' : ''}><b>${esc(p.nm)}</b><span>${esc(p.hr)}${p.host ? ' · anfitrião' : ''}</span></li>`).join('');
    let info = '';
    if (!o.isHost) {
      if (!hc) info = 'Procurando o anfitrião…';
      else if (o.kind.key === 'c') {
        info = `${hc.mode === 'tdm' ? 'Equipes' : 'Todos contra todos'} · até ${hc.limit} abates · ${Math.round(hc.time / 60)} min${hc.bots ? ` · ${hc.bots} ${hc.bots === 1 ? 'bot' : 'bots'}` : ''}. ${hc.phase === 'play' ? 'Partida rolando: você entra na próxima.' : 'Esperando o anfitrião começar.'}`;
      } else {
        const m = MAPS.find((x) => x.id === hc.map)?.name ?? '';
        info = `${m} · ${hc.mode === 'teams' ? 'equipes' : 'todos contra todos'} · ${hc.lives} ${hc.lives === 1 ? 'vida' : 'vidas'}${hc.bots ? ` · ${hc.bots} ${hc.bots === 1 ? 'bot' : 'bots'}` : ''}. ${hc.phase === 'play' ? 'Luta rolando: você entra na próxima.' : 'Esperando o anfitrião começar.'}`;
      }
    } else info = ps.length < 2 ? `Chame amigos: eles veem sua sala em ${o.kind.key === 'c' ? 'Combate' : 'Titãs'} › Jogar online, ou entram com o código ${o.code.toUpperCase()}.` : 'Todos prontos? Comece.';
    return `${msg}<ul class="oplayers">${li}</ul><p class="onote">${esc(info)}</p>`;
  }
  private bindOnline() {
    const o = this.onl!;
    if (o.state === 'room') o.publish();
    const nick = this.body.querySelector<HTMLInputElement>('#oNick');
    if (nick) {
      nick.addEventListener('change', () => o.setName(nick.value));
      nick.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { o.setName(nick.value); nick.blur(); } if (e.key === 'Escape') nick.blur(); });
    }
    const code = this.body.querySelector<HTMLInputElement>('#oCode');
    code?.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') this.body.querySelector<HTMLElement>('[data-o="code"]')?.click(); if (e.key === 'Escape') code.blur(); });
    this.body.querySelectorAll<HTMLElement>('[data-o]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation(); this.onSound?.('ok');
      const a = b.dataset.o;
      if (a === 'create') void o.create();
      else if (a === 'code') {
        const c = (this.body.querySelector<HTMLInputElement>('#oCode')?.value ?? '').trim().toLowerCase();
        if (/^[a-z0-9]{5}$/.test(c)) void o.join(c);
        else { o.msg = 'O código tem 5 letras ou números.'; this.refreshOnline(); }
      } else if (a === 'leave') o.leave();
      else if (a === 'start') { this.persist(); const m = o.start(); if (m) { o.msg = m; this.refreshOnline(); } }
    }));
    this.body.querySelector('.odyn')?.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sala]');
      if (!b || (b as HTMLButtonElement).disabled) return;
      e.stopPropagation(); this.onSound?.('ok'); void o.join(b.dataset.sala!);
    });
  }
  /** a sala mudou: redesenha tudo se o estado mudou, senão só a lista */
  refreshOnline() {
    const o = this.onl;
    if (this.root.hidden || (this.panel !== 'online' && this.panel !== 'onlinec') || !o) return;
    if (o.state !== this.onlineState) { this.render(); this.body.querySelector<HTMLElement>('button:not([disabled]):not(.ogo)')?.focus({ preventScroll: true }); return; }
    const d = this.body.querySelector('.odyn');
    if (d) { const h = this.onlineDyn(); if ((d as HTMLElement).dataset.h !== h) { d.innerHTML = h; (d as HTMLElement).dataset.h = h; } }
  }

  /** Cartão do herói escolhido, ao lado da vitrine. */
  private heroCard() {
    const h = heroById(this.titan.hero);
    const st = h.stats.map((v, i) => `<span class="caps">${['Força', 'Velocidade', 'Resistência', 'Poder'][i]}</span><span class="mbar"><i style="width:${(v * 100).toFixed(0)}%;background:${h.color}"></i></span>`).join('');
    const ab = (k: string, a: { name: string; desc: string }) => `<li><kbd>${k}</kbd><span><b>${esc(a.name)}</b> ${esc(a.desc)}</span></li>`;
    return `<p class="mk caps">${esc(h.title)}</p><h3 class="gunname" style="color:${h.color}">${esc(h.name)}</h3><p class="gundesc">${esc(h.desc)}</p>
      <div class="mstats">${st}</div>
      <ul class="tskills">${pads.active ? `${ab(btnName(BTN.LT), h.power)}${ab(btnName(BTN.Y), h.special)}${ab(btnName(BTN.RB), h.dash)}` : `${ab('Direito', h.power)}${ab('Q', h.special)}${ab('Shift', h.dash)}`}</ul>`;
  }

  private destroyHtml() {
    const maps = MAPS.filter((m) => m.mode === 'sandbox');
    const cur = this.curMap();
    const t = this.today();
    const cards = maps.map((m) => m.soon
      ? `<button class="mcard" disabled><span class="th">${ico(m.icon ?? 'lock')}</span><span class="tag">Em breve</span><span class="nm">${esc(m.name)}</span><span class="ds">${esc(m.desc)}</span></button>`
      : `<button class="mcard${m.id === cur ? ' cur' : ''}" data-go="map:${m.id}"><span class="th" style="background-image:url(./maps/${m.id}.jpg)"></span><span class="nm">${esc(m.name)}</span><span class="ds">${esc(m.desc)}</span></button>`).join('');
    return `${this.head('Destruição', 'Escolha o mapa')}<div class="mmaps">${cards}</div>
      ${t ? `<div class="mtoday"><span class="caps">Desafio de hoje</span>${t}</div>` : ''}
      ${this.backBtn()}`;
  }

  private arsenalHtml() {
    const lo = this.save.loadout;
    const prim = GUNS.filter((g) => g.slot === 0).map((g) => g.id), sec = GUNS.filter((g) => g.slot === 1).map((g) => g.id);
    const rows: Row[] = [
      { label: 'Principal', value: () => gunById(lo.primary).name, step: (d) => { lo.primary = cycle(prim, lo.primary, d); this.showSlot = 0; }, hover: () => this.show(0) },
      { label: 'Secundária', value: () => gunById(lo.secondary).name, step: (d) => { lo.secondary = cycle(sec, lo.secondary, d); this.showSlot = 1; }, hover: () => this.show(1) },
      { label: 'Acabamento', value: () => GUN_COLORS[lo.color]?.name ?? '', swatch: () => GUN_COLORS[lo.color]?.poly ?? null, step: (d) => { lo.color = wrap(lo.color + d, GUN_COLORS.length); } },
    ];
    const g = gunById(this.showSlot ? lo.secondary : lo.primary);
    const st = gunStats(g.id).map(([n, v]) => `<span class="caps">${n}</span><span class="mbar"><i style="width:${(v * 100).toFixed(0)}%"></i></span>`).join('');
    return `${this.head('Seu soldado', 'Arsenal')}${this.rowsHtml(rows)}
      <h3 class="gunname">${esc(g.name)}</h3><p class="gundesc">${esc(g.desc)}</p>
      <div class="mstats">${st}<span class="caps">Pente</span><span class="v">${g.mag} tiros</span></div>
      ${this.backBtn()}`;
  }

  private show(slot: number) {
    if (this.showSlot === slot) return;
    this.showSlot = slot;
    const i = (document.activeElement as HTMLElement)?.dataset?.row;
    this.render();
    if (i != null) this.body.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus({ preventScroll: true });
  }

  private lockerHtml() {
    const lk = this.save.look;
    const named = (list: Named[], key: 'top' | 'pants' | 'gear' | 'skin' | 'hair', label: string, sec?: string): Row => ({
      sec, label, value: () => (list.find((x) => x.c === lk[key]) ?? { n: 'Outra' }).n, swatch: () => lk[key],
      step: (d) => { lk[key] = cycle(list, list.find((x) => x.c === lk[key]) ?? list[0], d).c; },
    });
    const vestCur = () => (lk.armor ? VESTS.find((v) => v.c === lk.vest) ?? VESTS[1] : VESTS[0]);
    const rows: Row[] = [
      named(TOPS, 'top', 'Farda', 'Roupa'),
      { label: 'Camuflagem', value: () => CAMOS[lk.camo] ?? CAMOS[0], step: (d) => { lk.camo = wrap(lk.camo + d, CAMOS.length); } },
      named(PANTS, 'pants', 'Calça'),
      {
        sec: 'Equipamento', label: 'Colete', value: () => vestCur().n, swatch: () => (lk.armor ? lk.vest : null),
        step: (d) => { const v = cycle(VESTS, vestCur(), d); lk.armor = v.c < 0 ? 0 : 1; if (v.c >= 0) { lk.vest = v.c; lk.helmetCol = v.c; } },
      },
      named(GEARS, 'gear', 'Bolsas e cintos'),
      { label: 'Cabeça', value: () => HEADS[lk.helmet] ?? HEADS[0], step: (d) => { lk.helmet = wrap(lk.helmet + d, HEADS.length); } },
      { label: 'Rosto', value: () => FACES[lk.mask] ?? FACES[0], step: (d) => { lk.mask = wrap(lk.mask + d, FACES.length); } },
      named(SKINS, 'skin', 'Pele', 'Aparência'),
      named(HAIRS, 'hair', 'Cabelo'),
    ];
    return `${this.head('Seu soldado', 'Vestiário')}${this.rowsHtml(rows)}${this.backBtn()}`;
  }

  private optsHtml() {
    const pr = this.save.prefs, o = this.opts;
    const rows: Row[] = [
      { sec: 'Mira', label: 'Sensibilidade', value: () => (pr.sens / 0.00044).toFixed(1), step: (d) => { pr.sens = Math.max(0.00044, Math.min(0.0066, Math.round(pr.sens / 0.00022 + d) * 0.00022)); } },
      { label: 'Campo de visão', value: () => `${pr.fov}°`, step: (d) => { pr.fov = Math.max(60, Math.min(100, pr.fov + d * 5)); } },
      { label: 'Ponto no centro', value: () => (pr.dot ? 'Ligado' : 'Desligado'), step: () => { pr.dot = !pr.dot; } },
      { sec: 'Vídeo', label: 'Qualidade gráfica', value: () => (o.quality < 0 ? 'Automática' : Q_LABEL[o.quality]), step: (d) => { o.quality = wrap(o.quality + 1 + d, 5) - 1; } },
      { label: 'Ajustes finos', value: () => (o.res < 1 || !o.shadows || !o.vol || !o.ao || !o.bloom || o.cap ? 'Personalizados' : 'Padrão'), step: () => { this.pendingGo = 'video'; } },
      { sec: 'Áudio', label: 'Música', value: () => (o.music ? 'Ligada' : 'Desligada'), step: () => { o.music = !o.music; } },
      { label: 'Efeitos sonoros', value: () => (o.sound ? 'Ligados' : 'Desligados'), step: () => { o.sound = !o.sound; } },
      { sec: 'Controle', label: 'Sensibilidade do analógico', value: () => o.padSens.toFixed(1), step: (d) => { o.padSens = Math.max(0.4, Math.min(2.5, Math.round((o.padSens + d * 0.1) * 10) / 10)); } },
      { label: 'Inverter vertical', value: () => (o.padInvert ? 'Sim' : 'Não'), step: () => { o.padInvert = !o.padInvert; } },
    ];
    return `${this.head('Ajustes', 'Opções')}${this.rowsHtml(rows)}<button class="mb" data-go="lite">Modo PC fraco</button><button class="mb" data-go="keys">Teclas</button><button class="mb" data-go="padkeys">Botões do controle</button>${this.backBtn()}`;
  }

  private videoHtml() {
    const o = this.opts;
    const onoff = (v: boolean) => (v ? 'Ligada' : 'Desligada');
    const rows: Row[] = [
      { label: 'Resolução', value: () => `${Math.round(o.res * 100)}%`, step: (d) => { o.res = cycle([0.5, 0.67, 0.85, 1], o.res, d); } },
      { label: 'Sombras', value: () => (o.shadows ? 'Ligadas' : 'Desligadas'), step: () => { o.shadows = !o.shadows; } },
      { label: 'Neblina de luz', value: () => onoff(o.vol), step: () => { o.vol = !o.vol; } },
      { label: 'Sombra nos cantos', value: () => onoff(o.ao), step: () => { o.ao = !o.ao; } },
      { label: 'Brilho das luzes', value: () => onoff(o.bloom), step: () => { o.bloom = !o.bloom; } },
      { label: 'Limite de quadros', value: () => (o.cap ? `${o.cap} por segundo` : 'Sem limite'), step: (d) => { o.cap = cycle([0, 30, 45, 60], o.cap, d); } },
    ];
    return `${this.head('Opções', 'Vídeo')}${this.rowsHtml(rows)}
      <p class="mnote">PC fraco: comece baixando a <b>resolução</b> e desligando a <b>neblina de luz</b>. As sombras pesam no mapa grande.</p>
      ${this.backBtn()}`;
  }

  private keysHtml() {
    const rows: Row[] = BINDS.map((b) => ({ label: b.label, value: () => (this.waitKey === b.id ? 'Aperte uma tecla…' : keyName(keyOf(b.id))), step: () => { this.askKey(b.id); } }));
    return `${this.head('Opções', 'Teclas', 'Clique e aperte a tecla nova · Esc cancela')}${this.rowsHtml(rows)}
      <button class="mb ghost" data-go="keys-reset">Voltar ao padrão</button>
      ${this.backBtn()}`;
  }

  private padKeysHtml() {
    const has = pads.list.length > 0;
    const rows: Row[] = PAD_ROWS.map(([b, t]) => ({ label: t, value: () => (this.waitPad === b ? 'Aperte um botão…' : btnName(b)), step: () => { this.askPad(b); } }));
    return `${this.head('Opções', 'Botões do controle', has ? 'Escolha a ação e aperte o botão novo no controle · Esc cancela' : 'Ligue um controle e aperte um botão nele')}${this.rowsHtml(rows)}
      <button class="mb ghost" data-go="pad-reset">Voltar ao padrão</button>
      <p class="mnote">Trocar para um botão que já tem função troca os dois de lugar. Start continua sendo a pausa.</p>
      ${this.backBtn()}`;
  }
  private waitPad = -1;
  private askPad(b: number) {
    if (!pads.list.length) return;
    this.waitPad = b;
    this.render();
    const done = () => {
      this.waitPad = -1;
      this.render();
      const i = PAD_ROWS.findIndex(([x]) => x === b);
      this.body.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus({ preventScroll: true });
    };
    capturePad((phys) => { setPadBind(b, phys); this.onSound?.('ok'); done(); });
    // Esc no teclado cancela
    captureNext((code) => { if (code === 'Escape') { capturePad(null); done(); } else captureNext(null); });
  }

  private waitKey = '';
  private askKey(id: string) {
    this.waitKey = id;
    captureNext((code) => {
      this.waitKey = '';
      if (code !== 'Escape') setBind(id, code);
      this.render();
      const i = BINDS.findIndex((b) => b.id === id);
      this.body.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus({ preventScroll: true });
    });
  }

  private controlsHtml() {
    const pad = pads.list.length > 0;
    return `${this.head('Ajuda', 'Controles', pad ? 'Controle ligado: dá para jogar tudo nele' : 'Também dá para jogar com controle: é só ligar e apertar um botão')}
      ${pad ? `<p class="msec caps">Controle · Destruição</p><div class="kgrid">${keysHtml(padKeysSandbox())}</div>
      <p class="msec caps">Controle · Titãs</p><div class="kgrid">${keysHtml(padKeysTitan())}</div>
      <p class="msec caps">Controle · Combate</p><div class="kgrid">${keysHtml(padKeysCombat())}</div>` : ''}
      <p class="msec caps">Teclado · Destruição</p><div class="kgrid">${keysHtml(KEYS_SANDBOX)}</div>
      <p class="msec caps">Teclado · Titãs</p><div class="kgrid">${keysHtml(KEYS_TITAN)}</div>
      <p class="msec caps">Teclado · Combate</p><div class="kgrid">${keysHtml(KEYS_COMBAT)}</div>
      ${this.backBtn()}`;
  }

  private achsHtml() {
    const list = this.achs();
    const n = list.filter((a) => a.on).length;
    return `${this.head('Destruição', 'Conquistas')}
      <div class="achsum"><span class="caps">${n} de ${list.length}</span><span class="mbar"><i style="width:${list.length ? (n / list.length * 100).toFixed(0) : 0}%"></i></span></div>
      <div class="achgrid">${list.map((a) => `<div class="ach${a.on ? ' on' : ''}">${ico(a.on ? 'trophy' : 'lock')}<b>${esc(a.name)}</b><span>${esc(a.desc)}</span></div>`).join('')}</div>
      ${this.backBtn()}`;
  }
}
