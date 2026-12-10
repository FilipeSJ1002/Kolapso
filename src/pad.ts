// Controles (gamepad): lê os botões a cada quadro no mapeamento padrão (Xbox, PlayStation e parecidos).
// Analógicos com zona morta redonda; gatilhos contam como apertados a partir de um terço.
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;
const N = 17;
const DEAD = 0.18;

function stick(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  return [x * k, y * k];
}

export class Pad {
  id = '';
  b: boolean[] = new Array(N).fill(false);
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
    for (let i = 0; i < N; i++) this.prev[i] = this.b[i];
    let used = false;
    for (let i = 0; i < N; i++) {
      const bt = g.buttons[i];
      const v = bt ? (i === BTN.LT || i === BTN.RT ? bt.value : bt.pressed ? 1 : bt.value) : 0;
      const on = i === BTN.LT || i === BTN.RT ? v > 0.33 : v > 0.5;
      this.b[i] = on;
      if (on) used = true;
      if (i === BTN.LT) this.lt = v; else if (i === BTN.RT) this.rt = v;
    }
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
export function btnName(i: number, ps = pads.main?.ps ?? false) {
  const X = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', '↑', '↓', '←', '→'];
  const P = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→'];
  return (ps ? P : X)[i] ?? '?';
}
