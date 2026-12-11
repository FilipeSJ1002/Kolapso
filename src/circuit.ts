// Circuito genérico: a linha do meio da pista amostrada a cada unidade (posição, direção, curvatura,
// inclinação). Serve para qualquer formato: oval, pista de terra cheia de curvas, o "oito" que se cruza.
// Convenção: "lat" é a distância de lado até a linha do meio, + para a DIREITA de quem corre
// (no oval anti-horário isso é o lado de fora).
import { SX, SZ } from './config';

export interface CircuitOpts {
  hw: number; gy: number;
  /** subida máxima da borda de fora no meio da curva */
  bank: number;
  /** posição (s) da linha de chegada */
  start: number;
  /** relevo extra do piso (terra): altura a somar em x,z */
  bump?: (x: number, z: number) => number;
  /** raio (em unidades) da busca no mapa pré-calculado */
  reach?: number;
  /** aparência do piso: oval (apron amarelo por dentro), asfalto com faixas brancas dos dois lados, terra */
  look?: 'oval' | 'asphalt' | 'dirt';
  /** lama (0..1) em x,z: escurece e escorrega */
  mud?: (x: number, z: number) => number;
  /** aderência do piso (terra solta < 1); a IA freia antes */
  grip?: number;
  /** voltas da corrida */
  laps?: number;
}

const RAD = 100;

export class Circuit {
  n: number; lap: number;
  px: Float32Array; pz: Float32Array; tx: Float32Array; tz: Float32Array;
  /** curvatura com sinal (+ = curva à esquerda) suavizada; turn = 0..1 quanto de curva (para inclinação) */
  curv: Float32Array; turn: Float32Array;
  hw: number; gy: number; bank: number; start: number;
  bump: ((x: number, z: number) => number) | null;
  look: 'oval' | 'asphalt' | 'dirt'; mud: ((x: number, z: number) => number) | null; grip: number; laps: number;
  /** amostra mais perto de cada célula do mapa (-1 = longe) */
  private near: Int32Array;

  /** pts: linha do meio fechada (qualquer espaçamento); é reamostrada a cada 1 unidade */
  constructor(pts: [number, number][], o: CircuitOpts) {
    this.hw = o.hw; this.gy = o.gy; this.bank = o.bank; this.start = o.start; this.bump = o.bump ?? null;
    this.look = o.look ?? 'asphalt'; this.mud = o.mud ?? null; this.grip = o.grip ?? 1; this.laps = o.laps ?? 6;
    // comprimento e reamostragem uniforme
    const m = pts.length, cum = [0];
    for (let i = 0; i < m; i++) { const a = pts[i], b = pts[(i + 1) % m]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const L = cum[m], n = Math.max(16, Math.round(L));
    this.n = n; this.lap = L;
    this.px = new Float32Array(n); this.pz = new Float32Array(n); this.tx = new Float32Array(n); this.tz = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * L / n;
      while (cum[j + 1] < s) j++;
      const a = pts[j], b = pts[(j + 1) % m], f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      this.px[i] = a[0] + (b[0] - a[0]) * f; this.pz[i] = a[1] + (b[1] - a[1]) * f;
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a], l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }
    // curvatura: quanto a direção gira por unidade (+ = esquerda, igual ao esterço do carro)
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 3 + n) % n, b = (i + 3) % n;
      const cr = this.tx[a] * this.tz[b] - this.tz[a] * this.tx[b];
      raw[i] = -Math.asin(Math.max(-1, Math.min(1, cr))) / (6 * L / n);
    }
    this.curv = this.blur(raw, 8);
    // quanto de curva, entrando e saindo devagar (a inclinação acompanha)
    let mx = 0;
    const ac = this.blur(this.curv.map(Math.abs), 22);
    for (const v of ac) mx = Math.max(mx, v);
    this.turn = ac.map((v) => Math.min(1, v / Math.max(1e-6, mx * 0.85)));
    // mapa de "amostra mais perto" (splat em volta de cada amostra)
    const R = o.reach ?? RAD;
    this.near = new Int32Array(SX * SZ).fill(-1);
    const best = new Float32Array(SX * SZ).fill(1e9);
    for (let i = 0; i < n; i++) {
      const cx = Math.round(this.px[i]), cz = Math.round(this.pz[i]);
      for (let z = Math.max(0, cz - R); z <= Math.min(SZ - 1, cz + R); z++) {
        const dz = z + 0.5 - this.pz[i], dz2 = dz * dz;
        for (let x = Math.max(0, cx - R); x <= Math.min(SX - 1, cx + R); x++) {
          const dx = x + 0.5 - this.px[i], d = dx * dx + dz2, k = x + SX * z;
          if (d < best[k]) { best[k] = d; this.near[k] = i; }
        }
      }
    }
  }

  private blur(a: Float32Array, r: number) {
    const n = a.length, o = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let k = -r; k <= r; k++) s += a[(i + k + n) % n]; o[i] = s / (2 * r + 1); }
    return o;
  }

  private _r = { i: 0, s: 0, lat: 0, d2: 0 };
  /** projeção de (x,z) na linha do meio. hint = um s perto (para o "oito": não pula para o outro trecho no cruzamento) */
  locate(x: number, z: number, hint?: number) {
    const n = this.n, r = this._r;
    let i0: number, w: number;
    if (hint !== undefined && !isNaN(hint)) { i0 = Math.round(((hint % this.lap) + this.lap) % this.lap * n / this.lap) % n; w = 40; }
    else {
      const cx = Math.floor(x), cz = Math.floor(z);
      const c = cx >= 0 && cz >= 0 && cx < SX && cz < SZ ? this.near[cx + SX * cz] : -1;
      if (c < 0) { r.i = 0; r.s = 0; r.lat = 1e4; r.d2 = 1e8; return r; }
      i0 = c; w = 4;
    }
    let bi = i0, bd = 1e18;
    for (let k = -w; k <= w; k++) {
      const i = (i0 + k + n) % n, dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
      if (d < bd) { bd = d; bi = i; }
    }
    // entre a amostra e a vizinha: posição contínua
    const dx = x - this.px[bi], dz = z - this.pz[bi];
    const along = dx * this.tx[bi] + dz * this.tz[bi];
    const step = this.lap / n;
    r.i = bi;
    r.s = (((bi * step + along) % this.lap) + this.lap) % this.lap;
    r.lat = dz * this.tx[bi] - dx * this.tz[bi];
    r.d2 = bd;
    return r;
  }
  param(x: number, z: number, hint?: number) { return this.locate(x, z, hint).s; }
  lat(x: number, z: number, hint?: number) { return this.locate(x, z, hint).lat; }

  /** ponto em s, l para a direita: [x, z, direção x, direção z] */
  point(s: number, l: number, out: number[] = [0, 0, 0, 0]) {
    const n = this.n, f = ((((s % this.lap) + this.lap) % this.lap) / this.lap) * n;
    const i = Math.floor(f) % n, j = (i + 1) % n, t = f - Math.floor(f);
    let tx = this.tx[i] + (this.tx[j] - this.tx[i]) * t, tz = this.tz[i] + (this.tz[j] - this.tz[i]) * t;
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const x = this.px[i] + (this.px[j] - this.px[i]) * t, z = this.pz[i] + (this.pz[j] - this.pz[i]) * t;
    out[0] = x - tz * l; out[1] = z + tx * l; out[2] = tx; out[3] = tz;
    return out;
  }
  private at(a: Float32Array, s: number) {
    const n = this.n, f = ((((s % this.lap) + this.lap) % this.lap) / this.lap) * n;
    const i = Math.floor(f) % n, t = f - Math.floor(f);
    return a[i] + (a[(i + 1) % n] - a[i]) * t;
  }
  curvAt(s: number) { return this.at(this.curv, s); }
  turnAt(s: number) { return this.at(this.turn, s); }

  /** altura do piso liso (curva inclinada para fora); NaN fora do asfalto */
  surfH(x: number, z: number, hint?: number) {
    const r = this.locate(x, z, hint), hw = this.hw;
    if (Math.abs(r.lat) > hw + 3 || r.d2 > (hw + 3.5) * (hw + 3.5)) return NaN;
    const tk = this.at(this.turn, r.s), c = this.at(this.curv, r.s);
    // curva à esquerda: o lado direito (de fora) sobe; curva à direita: o esquerdo
    const side = c >= 0 ? r.lat : -r.lat;
    let h = this.gy + 1 + this.bank * tk * Math.max(0, Math.min(1, (side + hw) / (2 * hw)));
    if (this.bump) h += this.bump(x, z);
    return h;
  }
}

/** linha fechada suave (Catmull-Rom) pelos pontos de controle */
export function spline(ctrl: [number, number][], per = 24): [number, number][] {
  const out: [number, number][] = [], m = ctrl.length;
  for (let i = 0; i < m; i++) {
    const p0 = ctrl[(i - 1 + m) % m], p1 = ctrl[i], p2 = ctrl[(i + 1) % m], p3 = ctrl[(i + 2) % m];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}
