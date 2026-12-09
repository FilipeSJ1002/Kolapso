// Menu rápido de ferramentas: segure Tab, aponte com o mouse e solte. O tempo quase para enquanto escolhe.
import { ico } from './ui';
import type { ToolDef } from './tools';

const R_SLOT = 148, R_IN = 108, R_OUT = 188;
const TAU = Math.PI * 2;
const pt = (r: number, a: number) => `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;

export class Wheel {
  el: HTMLElement;
  open = false;
  sel = -1;
  onPick: ((i: number) => void) | null = null;
  onMove: (() => void) | null = null;
  /** Chamado sempre que fecha (por Tab, clique, Esc ou tecla). */
  onClose: (() => void) | null = null;
  private cur = -1;
  private vx = 0; private vy = 0;
  private slots: HTMLElement[];
  private sec: SVGPathElement; private edge: SVGPathElement; private ptr: SVGCircleElement;
  private nameEl: HTMLElement; private subEl: HTMLElement;
  private hideT = 0;

  constructor(private tools: ToolDef[]) {
    const N = tools.length;
    const el = document.createElement('div');
    el.id = 'wheel'; el.hidden = true;
    el.setAttribute('role', 'listbox'); el.setAttribute('aria-label', 'Ferramentas');
    const slots = tools.map((t, i) => {
      const a = (i / N) * TAU;
      return `<button class="wslot" role="option" data-i="${i}" aria-label="${t.name}" style="--x:${(Math.sin(a) * R_SLOT).toFixed(1)}px;--y:${(-Math.cos(a) * R_SLOT).toFixed(1)}px">${ico(t.id)}${i < 10 ? `<i>${(i + 1) % 10}</i>` : ''}</button>`;
    }).join('');
    el.innerHTML = `<div class="wheel"><div class="wbase"></div>
      <svg class="wring" viewBox="-200 -200 400 400" aria-hidden="true"><circle class="wline" r="${R_IN}"/><circle class="wline" r="${R_OUT}"/><path class="wsec"/><path class="wedge"/><circle class="wptr" r="3.5"/></svg>
      ${slots}<div class="wcenter"><b></b><span></span></div></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.slots = [...el.querySelectorAll<HTMLElement>('.wslot')];
    this.sec = el.querySelector('.wsec')!; this.edge = el.querySelector('.wedge')!; this.ptr = el.querySelector('.wptr')!;
    this.nameEl = el.querySelector('.wcenter b')!; this.subEl = el.querySelector('.wcenter span')!;
    for (const b of this.slots) {
      b.addEventListener('pointerenter', () => this.set(+b.dataset.i!));
      b.addEventListener('click', (e) => { e.stopPropagation(); this.set(+b.dataset.i!); this.close(true); });
    }
    // com o cursor solto: clicar em qualquer lugar confirma, a rodinha gira a seleção
    el.addEventListener('mousedown', (e) => { if (e.target === el || !(e.target as HTMLElement).closest('.wslot')) { e.preventDefault(); this.close(true); } });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.step(e.deltaY > 0 ? 1 : -1); }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  show(cur: number, cursor: boolean) {
    if (this.open) return;
    clearTimeout(this.hideT);
    this.open = true; this.cur = cur; this.vx = 0; this.vy = 0;
    this.el.hidden = false;
    this.el.classList.toggle('free', cursor);
    this.slots.forEach((s, i) => s.classList.toggle('cur', i === cur));
    this.ptr.style.opacity = '0';
    this.sel = -1;
    this.set(cur, true);
    void this.el.offsetWidth;
    this.el.classList.add('on');
  }

  /** Fecha; com commit, troca para a ferramenta apontada. */
  close(commit: boolean) {
    if (!this.open) return;
    this.open = false;
    this.el.classList.remove('on');
    this.hideT = window.setTimeout(() => { if (!this.open) this.el.hidden = true; }, 180);
    this.onClose?.();
    if (commit && this.sel >= 0 && this.sel !== this.cur) this.onPick?.(this.sel);
  }

  /** Mouse travado: o movimento acumulado vira um manche que aponta o setor. */
  move(dx: number, dy: number) {
    if (!this.open) return;
    this.vx += dx; this.vy += dy;
    const l = Math.hypot(this.vx, this.vy);
    if (l > 90) { this.vx *= 90 / l; this.vy *= 90 / l; }
    const k = Math.min(1, l / 90) * (R_IN - 16);
    if (l > 1) { this.ptr.setAttribute('cx', (this.vx / l * k).toFixed(1)); this.ptr.setAttribute('cy', (this.vy / l * k).toFixed(1)); }
    this.ptr.style.opacity = l > 8 ? '1' : '0';
    if (l >= 22) this.pointTo(this.vx, this.vy);
  }

  /** Cursor solto: aponta pela posição relativa ao centro da tela. */
  hover(dx: number, dy: number) {
    if (this.open && Math.hypot(dx, dy) > 42) this.pointTo(dx, dy);
  }

  step(dir: number) {
    const N = this.slots.length;
    this.set(((this.sel < 0 ? this.cur : this.sel) + dir + N) % N);
  }

  private pointTo(dx: number, dy: number) {
    const N = this.slots.length;
    let a = Math.atan2(dx, -dy);
    if (a < 0) a += TAU;
    this.set(Math.round(a / (TAU / N)) % N);
  }

  private set(i: number, silent = false) {
    if (i === this.sel) return;
    this.sel = i;
    const N = this.slots.length, c = (i / N) * TAU, h = Math.PI / N - 0.014;
    this.slots.forEach((s, k) => { s.classList.toggle('sel', k === i); s.setAttribute('aria-selected', String(k === i)); });
    this.sec.setAttribute('d', `M${pt(R_OUT, c - h)} A${R_OUT} ${R_OUT} 0 0 1 ${pt(R_OUT, c + h)} L${pt(R_IN, c + h)} A${R_IN} ${R_IN} 0 0 0 ${pt(R_IN, c - h)} Z`);
    const e = h - 0.05;
    this.edge.setAttribute('d', `M${pt(R_OUT - 4, c - e)} A${R_OUT - 4} ${R_OUT - 4} 0 0 1 ${pt(R_OUT - 4, c + e)}`);
    const t = this.tools[i];
    this.nameEl.textContent = t.name;
    this.subEl.textContent = t.hint.split(' · ')[0];
    if (!silent) this.onMove?.();
  }
}
