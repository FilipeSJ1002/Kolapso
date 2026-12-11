// Motor de carro sintetizado, por modelo. Não é um "vrum" genérico: o som sai do próprio motor.
// - A onda base gira na frequência do ciclo (2 voltas do virabrequim) e os harmônicos montam o ronco:
//   o pico forte fica na ordem de queima (nº de cilindros), meias-ordens dão o "lope" irregular de V8,
//   e um pouco de aspereza aleatória deixa vivo.
// - Escapamento: distorção suave + filtro que abre com giro e carga + ressonância do cano.
// - Ar/escape: ruído que pulsa junto com as explosões (na lenta dá para ouvir cada "put").
// - Turbo assobiando e "psss" ao tirar o pé; estalos no escape ao aliviar em giro alto; batida de diesel.
// O giro e a marcha vêm da simulação do câmbio (drive.ts): cada troca derruba o giro e ele sobe de novo.

export interface EngineProf {
  name: string;
  cyl: number;          // cilindros (ordem de queima)
  idle: number; red: number;
  /** fração da velocidade máxima no fim de cada marcha */
  gears: number[];
  lope: number;         // meias-ordens (V8 de virabrequim cruzado = muito)
  rough: number;        // aspereza
  bright: number;       // escapamento aberto (corte do filtro)
  res: number;          // frequência da ressonância do cano, em múltiplos da queima
  breath: number;       // ruído de admissão/escape
  turbo: number; pops: number; diesel: number;
  vol: number;
}

const G5 = [0.26, 0.42, 0.6, 0.79, 1];
const G6 = [0.2, 0.33, 0.47, 0.62, 0.8, 1];
export const ENGINES: Record<string, EngineProf> = {
  // sedã: V6 macio, ronco redondo
  sedan: { name: 'V6', cyl: 6, idle: 750, red: 6800, gears: G5, lope: 0.18, rough: 0.12, bright: 1.0, res: 2.1, breath: 0.35, turbo: 0, pops: 0.15, diesel: 0, vol: 1 },
  // hatch: 4 cilindros girador, turbo e estalos
  hatch: { name: 'L4 turbo', cyl: 4, idle: 900, red: 7800, gears: G5, lope: 0.05, rough: 0.2, bright: 1.35, res: 2.6, breath: 0.55, turbo: 1, pops: 0.8, diesel: 0, vol: 0.95 },
  // utilitário: V8 grande e grave
  suv: { name: 'V8', cyl: 8, idle: 650, red: 5600, gears: G6, lope: 0.55, rough: 0.15, bright: 0.75, res: 1.6, breath: 0.3, turbo: 0, pops: 0.2, diesel: 0, vol: 1.1 },
  // picape: V8 de virabrequim cruzado, bem irregular
  pickup: { name: 'V8 lope', cyl: 8, idle: 620, red: 5800, gears: G5, lope: 0.85, rough: 0.22, bright: 0.85, res: 1.5, breath: 0.4, turbo: 0, pops: 0.35, diesel: 0, vol: 1.15 },
  // táxi: 4 cilindros manso
  taxi: { name: 'L4', cyl: 4, idle: 800, red: 6200, gears: G5, lope: 0.04, rough: 0.14, bright: 0.85, res: 2.3, breath: 0.3, turbo: 0, pops: 0, diesel: 0, vol: 0.85 },
  // viatura: V8 de perseguição, aberto e bravo
  police: { name: 'V8 bravo', cyl: 8, idle: 700, red: 6900, gears: G6, lope: 0.6, rough: 0.18, bright: 1.25, res: 1.9, breath: 0.5, turbo: 0, pops: 0.7, diesel: 0, vol: 1.2 },
  // van: 4 cilindros diesel
  van: { name: 'L4 diesel', cyl: 4, idle: 780, red: 4600, gears: G5, lope: 0.06, rough: 0.3, bright: 0.7, res: 2.0, breath: 0.35, turbo: 0.6, pops: 0, diesel: 0.7, vol: 0.95 },
  // táxi preto: 6 em linha diesel, batidinha característica
  cab: { name: 'L6 diesel', cyl: 6, idle: 700, red: 4500, gears: G5, lope: 0.1, rough: 0.25, bright: 0.7, res: 1.8, breath: 0.3, turbo: 0.4, pops: 0, diesel: 1, vol: 1 },
  // ônibus: diesel enorme, giro baixo, turbo e muitas marchas
  bus: { name: 'L6 diesel grande', cyl: 6, idle: 550, red: 2600, gears: G6, lope: 0.15, rough: 0.3, bright: 0.55, res: 1.3, breath: 0.45, turbo: 1, pops: 0, diesel: 0.8, vol: 1.3 },
  // carro de corrida do oval: V8 aspirado, escape aberto, giro alto
  stock: { name: 'V8 corrida', cyl: 8, idle: 1000, red: 8800, gears: [0.42, 0.62, 0.82, 1], lope: 0.5, rough: 0.1, bright: 1.5, res: 2.2, breath: 0.6, turbo: 0, pops: 0.6, diesel: 0, vol: 1.25 },
};
/** o mesmo motor com variações de preparação: cada carro soa um pouco diferente */
export function tune(p: EngineProf, seed: number): EngineProf {
  const r = (k: number) => { const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  return { ...p, name: p.name + ' #' + seed, red: p.red * (0.92 + r(1) * 0.12), lope: p.lope * (0.7 + r(2) * 0.6), rough: p.rough * (0.6 + r(3) * 0.9), bright: p.bright * (0.85 + r(4) * 0.3), res: p.res * (0.85 + r(5) * 0.3), gears: p.gears.map((g, i) => i === p.gears.length - 1 ? g : g * (0.95 + r(6 + i) * 0.1)) };
}
export const engineOf = (kind: string) => ENGINES[kind] ?? ENGINES.sedan;

/** onda do motor: harmônicos da frequência do ciclo */
function waveOf(c: AudioContext, p: EngineProf) {
  const N = Math.min(64, p.cyl * 6 + 2);
  const re = new Float32Array(N), im = new Float32Array(N);
  let seed = p.cyl * 977 + Math.round(p.lope * 100) * 31 + Math.round(p.rough * 100);
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let n = 1; n < N; n++) {
    let a = 0;
    if (n % p.cyl === 0) a += 1 / Math.pow(n / p.cyl, 0.75);                  // queima e múltiplos
    const half = p.cyl / 2;
    if (n % half === 0 && n % p.cyl !== 0) a += p.lope * 0.75 / Math.pow(n / half, 0.6);   // meia-ordem (lope)
    if (n < p.cyl) a += p.lope * 0.35 / n;                                    // balanço de baixo
    a += p.rough * 0.22 * rnd() / Math.pow(n, 0.35);                          // aspereza
    const ph = rnd() * Math.PI * 2;
    re[n] = a * Math.cos(ph); im[n] = a * Math.sin(ph);
  }
  return c.createPeriodicWave(re, im, { disableNormalization: false });
}

function softClip(k: number) {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * k) / Math.tanh(k); }
  return curve;
}

export interface MotorState { prof: EngineProf; rpm: number; load: number; gain: number; pan: number; dop: number; dist: number; pop: boolean; lift: boolean }

/** uma voz de motor (o do jogador ou um dos adversários) */
export class EngineVoice {
  private osc: OscillatorNode; private drive: GainNode; private shaper: WaveShaperNode;
  private lp: BiquadFilterNode; private peak: BiquadFilterNode; private env: GainNode; private pan: StereoPannerNode; private out: GainNode;
  private nBand: BiquadFilterNode; private nAm: GainNode; private nG: GainNode; private amOsc: OscillatorNode; private amDepth: GainNode;
  private dHp: BiquadFilterNode; private dG: GainNode; private dAm: GainNode;
  private tOsc: OscillatorNode; private tG: GainNode;
  private srcs: AudioScheduledSourceNode[] = [];
  prof: EngineProf | null = null;
  private boost = 0; private popT = 0;

  constructor(private c: AudioContext, dest: AudioNode, private noise: AudioBuffer) {
    const now = c.currentTime;
    this.out = c.createGain(); this.out.gain.value = 0.0001; this.out.connect(dest);
    this.pan = c.createStereoPanner(); this.pan.connect(this.out);
    this.env = c.createGain(); this.env.gain.value = 1; this.env.connect(this.pan);
    this.peak = c.createBiquadFilter(); this.peak.type = 'peaking'; this.peak.Q.value = 1.6; this.peak.gain.value = 7; this.peak.connect(this.env);
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 0.9; this.lp.connect(this.peak);
    this.shaper = c.createWaveShaper(); this.shaper.curve = softClip(2.2); this.shaper.oversample = '2x'; this.shaper.connect(this.lp);
    this.drive = c.createGain(); this.drive.connect(this.shaper);
    this.osc = c.createOscillator(); this.osc.connect(this.drive);
    // ruído pulsando com as explosões
    const ns = c.createBufferSource(); ns.buffer = noise; ns.loop = true; ns.playbackRate.value = 0.7;
    this.nBand = c.createBiquadFilter(); this.nBand.type = 'bandpass'; this.nBand.Q.value = 0.7;
    this.nAm = c.createGain(); this.nAm.gain.value = 0.5;
    this.amOsc = c.createOscillator(); this.amOsc.type = 'square';
    this.amDepth = c.createGain(); this.amDepth.gain.value = 0.5;
    this.amOsc.connect(this.amDepth); this.amDepth.connect(this.nAm.gain);
    this.nG = c.createGain(); this.nG.gain.value = 0;
    ns.connect(this.nBand); this.nBand.connect(this.nAm); this.nAm.connect(this.nG); this.nG.connect(this.lp);
    // batida de diesel: estalo agudo a cada queima
    const ds = c.createBufferSource(); ds.buffer = noise; ds.loop = true;
    this.dHp = c.createBiquadFilter(); this.dHp.type = 'bandpass'; this.dHp.frequency.value = 3200; this.dHp.Q.value = 1.2;
    this.dAm = c.createGain(); this.dAm.gain.value = 0;
    this.amOsc.connect(this.dAm.gain);
    this.dG = c.createGain(); this.dG.gain.value = 0;
    ds.connect(this.dHp); this.dHp.connect(this.dAm); this.dAm.connect(this.dG); this.dG.connect(this.env);
    // turbo
    this.tOsc = c.createOscillator(); this.tOsc.type = 'sine'; this.tOsc.frequency.value = 2500;
    this.tG = c.createGain(); this.tG.gain.value = 0;
    this.tOsc.connect(this.tG); this.tG.connect(this.env);
    for (const s of [this.osc, ns, this.amOsc, ds, this.tOsc]) { s.start(now); this.srcs.push(s); }
  }

  setProf(p: EngineProf) {
    if (this.prof === p) return;
    this.prof = p;
    this.osc.setPeriodicWave(waveOf(this.c, p));
  }

  update(st: MotorState | null, muted: boolean) {
    const c = this.c, t = c.currentTime;
    if (!st || muted) { this.out.gain.setTargetAtTime(0.0001, t, 0.12); return; }
    this.setProf(st.prof);
    const p = st.prof, r = Math.max(p.idle * 0.6, st.rpm), rr = r / p.red, L = st.load;
    const fc = (r / 120) * st.dop, fire = fc * p.cyl;
    const muff = 1 / (1 + st.dist / 70);
    this.osc.frequency.setTargetAtTime(fc, t, 0.02);
    this.amOsc.frequency.setTargetAtTime(fire, t, 0.02);
    this.drive.gain.setTargetAtTime(0.6 + L * 2.2 + rr * 0.8, t, 0.04);
    this.lp.frequency.setTargetAtTime(Math.max(120, (180 + fire * (2.2 + L * 3.5) * p.bright) * (0.35 + 0.65 * muff)), t, 0.04);
    this.peak.frequency.setTargetAtTime(Math.min(4000, fire * p.res), t, 0.05);
    this.nBand.frequency.setTargetAtTime(Math.min(6000, 300 + fire * 3), t, 0.05);
    this.nG.gain.setTargetAtTime(p.breath * (0.08 + L * 0.45) * (0.4 + rr), t, 0.05);
    this.dG.gain.setTargetAtTime(p.diesel * 0.18 * (0.5 + (1 - rr) * 0.8) * muff, t, 0.05);
    // turbo: enche com carga e giro, assobia; tirou o pé com pressão: "psss"
    const want = p.turbo * Math.max(0, L) * Math.min(1, rr * 1.4);
    if (st.lift && this.boost > 0.4 && p.turbo > 0) this.blowOff(this.boost, st.gain * muff);
    this.boost += (want - this.boost) * (want > this.boost ? 0.04 : 0.25);
    this.tOsc.frequency.setTargetAtTime(1800 + this.boost * 3800, t, 0.08);
    this.tG.gain.setTargetAtTime(this.boost * 0.025 * muff, t, 0.08);
    // estalos no escape ao aliviar em giro alto
    if (st.pop && p.pops > 0 && Math.random() < p.pops) this.crackle(p.pops, st.gain * muff);
    const vol = p.vol * st.gain * (0.32 + L * 0.5 + rr * 0.35);
    this.out.gain.setTargetAtTime(Math.max(0.0001, vol * 0.3), t, 0.05);
    this.pan.pan.setTargetAtTime(st.pan, t, 0.05);
  }

  private shot(t: number, dur: number, type: BiquadFilterType, f: number, q: number, g: number) {
    const c = this.c;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.5;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const e = c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(g, t + 0.004); e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(e); e.connect(this.pan);
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }
  private crackle(k: number, g: number) {
    const t = this.c.currentTime;
    if (t < this.popT) return;
    this.popT = t + 0.9;
    const n = 2 + Math.floor(Math.random() * 4 * k);
    let tt = t + 0.05;
    for (let i = 0; i < n; i++) { tt += 0.04 + Math.random() * 0.13; this.shot(tt, 0.03 + Math.random() * 0.04, 'bandpass', 500 + Math.random() * 1400, 1.2, 0.5 * g); }
  }
  private blowOff(b: number, g: number) {
    this.shot(this.c.currentTime, 0.35 + b * 0.25, 'highpass', 2200, 0.7, 0.18 * b * g);
  }

  stop() {
    const t = this.c.currentTime;
    this.out.gain.setTargetAtTime(0.0001, t, 0.1);
    setTimeout(() => { for (const s of this.srcs) try { s.stop(); } catch { /* já parou */ } this.out.disconnect(); }, 600);
  }
}

/** Câmbio automático e giro, por carro. Chamado a cada quadro com a velocidade da roda. */
export class Gearbox {
  gear = 1; rpm = 800; shiftT = 0; load = 0;
  /** eventos do quadro: tirou o pé (turbo "psss") e estalos */
  lift = false; pop = false;
  private thr0 = 0; private limT = 0;
  constructor(public prof: EngineProf) { this.rpm = prof.idle; }

  update(dt: number, speed: number, vtop: number, thr: number, slip: number, air: boolean) {
    const p = this.prof, n = p.gears.length;
    const sp = Math.abs(speed);
    this.lift = this.pop = false;
    if (this.shiftT > 0) this.shiftT -= dt;
    // troca de marcha (automática, mas com cara de piloto: sobe tarde acelerando, cedo passeando)
    const vg = vtop * p.gears[this.gear - 1];
    const inGear = p.red * sp / Math.max(1, vg);
    if (this.shiftT <= 0) {
      const upAt = thr > 0.6 ? 0.94 : 0.62;
      if (this.gear < n && inGear > p.red * upAt && sp > 2) { this.gear++; this.shiftT = thr > 0.6 ? 0.17 : 0.28; }
      else if (this.gear > 1) {
        const lower = p.red * sp / Math.max(1, vtop * p.gears[this.gear - 2]);
        if (inGear < p.red * 0.4 && lower < p.red * 0.85) { this.gear--; this.shiftT = 0.12; this.rpm = Math.min(p.red, this.rpm + p.red * 0.18); }
      }
    }
    if (sp < 1 && thr <= 0) this.gear = 1;
    let target: number;
    const eng = Math.max(0, thr);
    if (air || (sp < 1 && thr > 0.05)) target = p.idle + (p.red * 0.82 - p.idle) * eng;   // solto ou parado: gira livre
    else {
      target = Math.max(p.idle, p.red * sp / Math.max(1, vtop * p.gears[this.gear - 1]));
      if (this.gear === 1 && eng > 0.1) target = Math.max(target, p.red * (0.3 + 0.25 * eng));   // embreagem patinando na largada
    }
    if (slip > 0.3 && eng > 0.3) target += p.red * 0.3 * Math.min(1, slip);              // patinando: o giro dispara
    // corte de giro no limite
    if (target >= p.red * 0.995 && eng > 0.5) { this.limT += dt; target = p.red * ((this.limT * 14) % 1 < 0.5 ? 1 : 0.94); }
    target = Math.min(p.red, target);
    const up = target > this.rpm;
    this.rpm += (target - this.rpm) * Math.min(1, dt * (up ? (this.shiftT > 0 ? 3 : 7) : (this.shiftT > 0 ? 14 : 5)));
    this.load = this.shiftT > 0 ? 0.08 : eng > 0 ? eng : 0.04;
    // aliviou o pé em giro alto: estalos e turbo
    if (this.thr0 > 0.6 && eng < 0.2 && this.rpm > p.red * 0.55) { this.lift = true; this.pop = true; }
    if (this.shiftT > 0.1 && this.rpm > p.red * 0.75 && Math.random() < 0.25) this.pop = true;
    this.thr0 = eng;
  }
}
