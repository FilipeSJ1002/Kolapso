// Desafio do dia: três metas de destruição sorteadas pela data (todo mundo
// recebe as mesmas no mesmo dia), com progresso guardado e sequência de dias.
import type { Game } from './game';
import { store } from './store';
import { KIND, K_STRUCT, M } from './materials';

type Kind = 'add' | 'max';
interface Def {
  id: string;
  tier: 0 | 1 | 2;
  ns: number[];
  kind: Kind;
  text: (n: number) => string;
  read: (g: Game, c: Challenge) => number;
  pct?: boolean;
}

const fmt = (n: number) => Math.floor(n).toLocaleString('pt-BR');

const DEFS: Def[] = [
  // fáceis
  { id: 'solte', tier: 0, ns: [1500, 2500, 4000], kind: 'add', text: (n) => `Solte ${fmt(n)} pedacinhos`, read: (g) => g.stats.destroyed },
  { id: 'lance', tier: 0, ns: [2, 3, 4], kind: 'add', text: (n) => `Lance ${n} bichinhos pelos ares`, read: (g) => g.stats.launched },
  { id: 'exploda', tier: 0, ns: [6, 10, 15], kind: 'add', text: (n) => `Faça ${n} explosões`, read: (g) => g.stats.explosions },
  { id: 'meteoro', tier: 0, ns: [2, 3], kind: 'add', text: (n) => `Chame ${n} chuvas de meteoros`, read: (g) => g.stats.meteors },
  // médias
  { id: 'queime', tier: 1, ns: [400, 800, 1200], kind: 'add', text: (n) => `Queime ${fmt(n)} pedacinhos`, read: (g) => g.fire.burnt },
  { id: 'atropele', tier: 1, ns: [300, 600, 900], kind: 'add', text: (n) => `Atropele ${fmt(n)} pedacinhos com o caminhãozinho`, read: (g) => g.stats.trucked },
  { id: 'arvores', tier: 1, ns: [2, 3, 5], kind: 'add', text: (n) => `Derrube ${n} árvores inteiras`, read: (g) => g.stats.trees },
  { id: 'cave', tier: 1, ns: [800, 1500], kind: 'add', text: (n) => `Cave ${fmt(n)} pedacinhos com a pá`, read: (g) => g.stats.dug },
  { id: 'apague', tier: 1, ns: [60, 120], kind: 'add', text: (n) => `Apague ${n} chamas com água`, read: (g) => g.stats.doused },
  { id: 'rapido', tier: 1, ns: [1000, 1800], kind: 'max', text: (n) => `Solte ${fmt(n)} pedacinhos em 20 segundos`, read: (_g, c) => c.sprint },
  // especiais
  { id: 'domino', tier: 2, ns: [1], kind: 'max', pct: true, text: () => 'Derrube os dominós da fazenda', read: dominoes },
  { id: 'estufa', tier: 2, ns: [1], kind: 'max', pct: true, text: () => 'Quebre metade do vidro da estufa', read: glass },
  { id: 'castelo', tier: 2, ns: [1], kind: 'max', pct: true, text: () => 'Desmanche o castelo de areia', read: (g) => (g.marks && g.marks.castle >= 0 && g.world.mat[g.marks.castle] !== M.SAND ? 1 : 0) },
  { id: 'voo', tier: 2, ns: [1.5, 2.5], kind: 'max', text: (n) => `Voe ${n.toLocaleString('pt-BR')} s com o caminhãozinho`, read: (g) => g.stats.airMax },
  { id: 'pedaco', tier: 2, ns: [1500, 3000], kind: 'max', text: (n) => `Faça um pedaço de ${fmt(n)} blocos despencar`, read: (g) => g.stats.biggest },
];

function dominoes(g: Game) {
  const mk = g.marks;
  if (!mk || !mk.dominoes.length) return 0;
  let fallen = 0;
  for (const i of mk.dominoes) if (KIND[g.world.mat[i]] !== K_STRUCT) fallen++;
  return Math.min(1, fallen / Math.max(1, mk.dominoes.length - 2));
}
function glass(g: Game) {
  if (!g.glass0) return 0;
  return Math.min(1, (g.glass0 - g.countGlass()) / (g.glass0 * 0.5));
}

/** Data local como AAAA-MM-DD. */
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function prevDay(k: string) {
  const [y, m, d] = k.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d - 1));
}
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Goal { def: Def; n: number; have: number; done: boolean; prev: number }
interface Saved { day: string; have: number[]; done: boolean[]; streak: number; last: string; total: number }

export class Challenge {
  day = dayKey();
  goals: Goal[] = [];
  streak = 0;       // dias seguidos com o desafio completo
  last = '';        // último dia completo
  total = 0;        // desafios completos no total
  sprint = 0;
  onGoal: ((g: Goal) => void) | null = null;
  onAll: (() => void) | null = null;
  onChange: (() => void) | null = null;
  private t = 0;
  private saveT = 0;
  private dirty = false;
  private hist: number[] = []; // [t, destroyed, ...] para a meta "em 20 segundos"
  private clock = 0;

  constructor(private g: Game) {
    this.pick();
    const s = store.get<Saved>('desafio');
    if (s) this.load(s, false);
    store.merge.push((remote) => { if (remote.desafio) this.load(remote.desafio, true); });
  }

  /** As três metas de hoje: uma fácil, uma média e uma especial. */
  private pick() {
    const r = rng('farelo-' + this.day);
    this.goals = ([0, 1, 2] as const).map((tier) => {
      const pool = DEFS.filter((d) => d.tier === tier);
      const def = pool[Math.floor(r() * pool.length)];
      const n = def.ns[Math.floor(r() * def.ns.length)];
      return { def, n, have: 0, done: false, prev: def.kind === 'add' ? def.read(this.g, this) : 0 };
    });
  }

  private load(s: Saved, merge: boolean) {
    if (!s || typeof s !== 'object') return;
    // vale o registro com a conquista mais recente (ou a sequência maior no mesmo dia)
    if (typeof s.last === 'string' && typeof s.streak === 'number' &&
      (!merge || s.last > this.last || (s.last === this.last && s.streak > this.streak))) { this.last = s.last; this.streak = s.streak; }
    if (typeof s.total === 'number') this.total = merge ? Math.max(this.total, s.total) : s.total;
    if (s.day === this.day && Array.isArray(s.have)) {
      this.goals.forEach((gl, i) => {
        const h = Number(s.have[i]) || 0;
        gl.have = Math.max(gl.have, h);
        gl.done = gl.done || !!(s.done && s.done[i]) || gl.have >= gl.n;
      });
    }
    if (merge) { this.dirty = true; this.onChange?.(); }
  }

  /** Sequência que ainda vale (completou hoje ou ontem). */
  get liveStreak() { return this.last === this.day || this.last === prevDay(this.day) ? this.streak : 0; }
  get complete() { return this.goals.every((g) => g.done); }

  update(dt: number) {
    this.clock += dt;
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.25;
    // virou o dia com o jogo aberto: desafio novo
    const today = dayKey();
    if (today !== this.day) { this.day = today; this.pick(); this.dirty = true; this.onChange?.(); }
    // "em 20 segundos": janela deslizante do contador
    const d = this.g.stats.destroyed, h = this.hist;
    if (h.length && d < h[h.length - 1]) h.length = 0;
    h.push(this.clock, d);
    while (h.length > 2 && this.clock - h[0] > 20) h.splice(0, 2);
    this.sprint = d - h[1];
    let changed = false;
    for (const gl of this.goals) {
      const cur = gl.def.read(this.g, this);
      let v = gl.have;
      if (gl.def.kind === 'add') {
        if (cur > gl.prev) v += cur - gl.prev;
        gl.prev = cur;
      } else v = Math.max(v, cur);
      if (v !== gl.have) { gl.have = v; changed = true; }
      if (!gl.done && gl.have >= gl.n) {
        gl.done = true; changed = true;
        this.onGoal?.(gl);
        if (this.complete) this.finish();
      }
    }
    if (changed) { this.dirty = true; this.onChange?.(); }
    this.saveT -= 0.25;
    if (this.dirty && this.saveT <= 0) { this.saveT = 3; this.dirty = false; this.save(); }
  }

  private finish() {
    if (this.last !== this.day) {
      this.streak = this.last === prevDay(this.day) ? this.streak + 1 : 1;
      this.last = this.day;
      this.total++;
    }
    this.save();
    this.onAll?.();
  }

  private save() {
    const s: Saved = { day: this.day, have: this.goals.map((g) => Math.round(g.have * 100) / 100), done: this.goals.map((g) => g.done), streak: this.streak, last: this.last, total: this.total };
    store.set('desafio', s);
  }

  /** Texto do progresso de uma meta (ex.: 1.234 / 2.500, 40%). */
  label(gl: Goal) {
    if (gl.done) return 'feito!';
    if (gl.def.pct) return `${Math.floor(Math.min(1, gl.have / gl.n) * 100)}%`;
    if (gl.def.id === 'voo') return `${gl.have.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} / ${gl.n.toLocaleString('pt-BR')} s`;
    return `${fmt(Math.min(gl.have, gl.n))} / ${fmt(gl.n)}`;
  }
}
