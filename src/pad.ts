// Controles (gamepad): lê os botões a cada quadro no mapeamento padrão (Xbox, PlayStation e parecidos).
// Analógicos com zona morta redonda; gatilhos contam como apertados a partir de um terço.
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;
const N = 17;
const DEAD = 0.18;

// ---- botões trocados pela pessoa ----
// O jogo lê sempre o botão "lógico" (o padrão da ação); aqui ele vem do botão físico escolhido.
// Trocar um botão já usado troca os dois de lugar. Start não troca (é a saída do menu).
const PKEY = 'padmap';
let custom: Record<number, number> = {};
const map: number[] = Array.from({ length: N }, (_, i) => i);
function rebuild() { for (let i = 0; i < N; i++) map[i] = custom[i] ?? i; }
let loaded = false;
async function load() {
  if (loaded) return; loaded = true;
  const { store } = await import('./store');
  custom = store.get<Record<number, number>>(PKEY) ?? {};
  rebuild();
}
async function save() { const { store } = await import('./store'); store.set(PKEY, { ...custom }); }
/** botão físico que faz a ação do botão lógico `i` */
export function padPhys(i: number) { return map[i]; }
export function setPadBind(logical: number, phys: number) {
  const old = map[logical];
  const other = map.findIndex((p, j) => j !== logical && p === phys);
  const next: Record<number, number> = { ...custom, [logical]: phys };
  if (other >= 0) next[other] = old;
  for (const k of Object.keys(next)) if (next[+k] === +k) delete next[+k];
  custom = next; rebuild(); void save();
}
export function resetPadBinds() { custom = {}; rebuild(); void save(); }
/** Quem espera o próximo botão (painel de botões). Recebe o botão físico. */
let capture: ((phys: number) => void) | null = null;
let waitUp = false;
export function capturePad(fn: ((phys: number) => void) | null) { capture = fn; }

function stick(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  return [x * k, y * k];
}

export class Pad {
  id = '';
  b: boolean[] = new Array(N).fill(false);
  /** botões físicos (antes da troca) */
  raw: boolean[] = new Array(N).fill(false);
  prev: boolean[] = new Array(N).fill(false);
  lx = 0; ly = 0; rx = 0; ry = 0; lt = 0; rt = 0;
  lastUse = 0;
  ps = false;
  constructor(public index: number) {}
  down(i: number) { return this.b[i]; }
  /** apertou neste quadro */
  hit(i: number) { return this.b[i] && !this.prev[i]; }
  /** soltou neste quadro */
  up(i: number) { return !this.b[i] && this.prev[i]; }
  read(g: Gamepad) {
    this.id = g.id;
    // o da Sony às vezes aparece só como "Wireless Controller"; o do Xbox também tem essas palavras
    this.ps = /054c|playstation|dualsense|dualshock/i.test(g.id) || (/wireless controller/i.test(g.id) && !/xbox|045e/i.test(g.id));
    void load();
    for (let i = 0; i < N; i++) this.prev[i] = this.b[i];
    let used = false;
    const val: number[] = [], on: boolean[] = [];
    for (let i = 0; i < N; i++) {
      const bt = g.buttons[i];
      val[i] = bt ? (i === BTN.LT || i === BTN.RT ? bt.value : bt.pressed ? 1 : bt.value) : 0;
      on[i] = i === BTN.LT || i === BTN.RT ? val[i] > 0.33 : val[i] > 0.5;
      if (on[i]) used = true;
    }
    // esperando um botão novo: o primeiro apertado vai para o painel (e não mexe no menu)
    if (capture) {
      const hit = on.findIndex((x, i) => x && !this.raw[i] && i !== BTN.START && i < 16);
      for (let i = 0; i < N; i++) this.raw[i] = on[i];
      if (hit >= 0) { const fn = capture; capture = null; waitUp = true; fn(hit); }
      this.b.fill(false); this.prev.fill(false);
      this.lastUse = performance.now();
      return;
    }
    for (let i = 0; i < N; i++) {
      this.raw[i] = on[i];
      const ph = map[i];
      this.b[i] = on[ph];
      if (i === BTN.LT) this.lt = val[ph]; else if (i === BTN.RT) this.rt = val[ph];
    }
    // logo depois de trocar, um botão ainda apertado não conta como "apertou agora"
    for (let i = 0; i < N; i++) if (this.b[i] && !this.prev[i] && waitUp) this.prev[i] = true;
    if (!on.some(Boolean)) waitUp = false;
    // sem mapeamento padrão, o direcional às vezes vem como eixo (eixo 9 em alguns controles)
    [this.lx, this.ly] = stick(g.axes[0] ?? 0, g.axes[1] ?? 0);
    [this.rx, this.ry] = stick(g.axes[2] ?? 0, g.axes[3] ?? 0);
    if (this.lx || this.ly || this.rx || this.ry) used = true;
    if (used) this.lastUse = performance.now();
  }
  release() { this.b.fill(false); this.prev.fill(false); this.lx = this.ly = this.rx = this.ry = this.lt = this.rt = 0; }
}

class Pads {
  all = new Map<number, Pad>();
  /** controles ligados, na ordem em que o navegador os numera */
  list: Pad[] = [];
  /** última vez que mexeram no teclado ou no mouse */
  lastKbm = 0;
  onConnect: ((p: Pad, on: boolean) => void) | null = null;
  constructor() {
    if (typeof addEventListener !== 'function') return;
    const kbm = () => { this.lastKbm = performance.now(); };
    addEventListener('keydown', (e) => { if (e.isTrusted) kbm(); }, { capture: true });
    addEventListener('mousedown', (e) => { if (e.isTrusted) kbm(); }, { capture: true });
    addEventListener('mousemove', (e) => { if (e.isTrusted && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) kbm(); }, { capture: true });
    addEventListener('gamepadconnected', (e) => { const g = (e as GamepadEvent).gamepad; this.poll(); const p = this.all.get(g.index); if (p) this.onConnect?.(p, true); });
    addEventListener('gamepaddisconnected', (e) => { const g = (e as GamepadEvent).gamepad; const p = this.all.get(g.index); this.poll(); if (p) this.onConnect?.(p, false); });
  }
  poll() {
    const gs = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const seen = new Set<number>();
    for (const g of gs) {
      if (!g || !g.connected) continue;
      seen.add(g.index);
      let p = this.all.get(g.index);
      if (!p) { p = new Pad(g.index); this.all.set(g.index, p); }
      p.read(g);
    }
    for (const i of [...this.all.keys()]) if (!seen.has(i)) this.all.delete(i);
    this.list = [...this.all.values()].sort((a, b) => a.index - b.index);
  }
  /** o controle usado por último (null = nenhum ligado) */
  get main(): Pad | null {
    let best: Pad | null = null;
    for (const p of this.list) if (!best || p.lastUse > best.lastUse) best = p;
    return best;
  }
  /** a pessoa está jogando no controle (mexeu nele depois do teclado e do mouse) */
  get active() { const m = this.main; return !!m && m.lastUse > 0 && m.lastUse >= this.lastKbm; }
}
export const pads = new Pads();

/** Nome do botão como aparece no controle. */
export function btnName(i: number, ps = pads.main?.ps ?? false, raw = false) {
  if (!raw) i = map[i] ?? i;
  const X = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', '↑', '↓', '←', '→'];
  const P = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→'];
  return (ps ? P : X)[i] ?? '?';
}
