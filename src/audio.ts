// Sons sintetizados na hora (sem arquivos): pancadas, explosões, chuvinha de cacos, ambiente.
import { EngineVoice, type MotorState } from './engine_audio';
import { S_DIRT, S_STONE, S_WOOD, S_GLASS, S_LEAF, S_METAL, S_SAND, S_WATER } from './materials';

const CLASS_F = [520, 1900, 760, 4200, 2800, 1300, 1400, 900];

export class Sfx {
  ctx: AudioContext | null = null;
  master!: GainNode; dry!: GainNode; rev!: ConvolverNode; revIn!: GainNode;
  noise!: AudioBuffer;
  muted = false;
  laserNodes: { g: GainNode; stop: () => void } | null = null;
  pourNodes: { g: GainNode; stop: () => void } | null = null;
  fireNodes: { g: GainNode; stop: () => void } | null = null;
  holeNodes: { g: GainNode; stop: () => void; o1: OscillatorNode; f: BiquadFilterNode } | null = null;
  twNodes: { g: GainNode; stop: () => void; f1: BiquadFilterNode; f2: BiquadFilterNode } | null = null;
  qkNodes: { g: GainNode; stop: () => void; f1: BiquadFilterNode; rg: GainNode } | null = null;
  tsNodes: { g: GainNode; stop: () => void; f1: BiquadFilterNode; f2: BiquadFilterNode; hg: GainNode } | null = null;
  engineNodes: { g: GainNode; stop: () => void; o1: OscillatorNode; o2: OscillatorNode; lfo: OscillatorNode; f: BiquadFilterNode } | null = null;
  fireT = 0; hissT = 0;
  ambG: GainNode | null = null;
  night = 0;
  birdT = 3; crickT = 1;
  clickBudget = 0;
  music = true;
  musicG: GainNode | null = null;
  musT = 1.5; musStep = 0; chord = 0;
  /** modo combate: sem música fofa nem passarinho; vento, trovoada de artilharia e tiros distantes */
  war = false;
  muffle: BiquadFilterNode | null = null;
  tinG: GainNode | null = null;
  warT = 6; farT = 9;
  beatT = 0; breathT = 0; breathPh = 0;
  healG: GainNode | null = null;
  healOn = false;

  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = (window.AudioContext || (window as any).webkitAudioContext);
      this.ctx = new AC();
    } catch { this.ctx = null; return; }
    const c = this.ctx!;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.9;
    comp.connect(this.master); this.master.connect(c.destination);
    // abafado (dor, explosão perto): passa-baixa antes do compressor
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.4;
    this.muffle.connect(comp);
    this.dry = c.createGain(); this.dry.connect(this.muffle);
    this.rev = c.createConvolver(); this.rev.buffer = this.impulse(2.4);
    this.revIn = c.createGain(); this.revIn.gain.value = 0.35;
    this.revIn.connect(this.rev); this.rev.connect(this.muffle);
    // zumbido no ouvido (não passa pelo abafado)
    this.tinG = c.createGain(); this.tinG.gain.value = 0;
    for (const f of [3760, 3795]) { const o = c.createOscillator(); o.frequency.value = f; o.connect(this.tinG); o.start(); }
    this.tinG.connect(this.master);
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbient();
    this.musicG = c.createGain(); this.musicG.gain.value = this.music && !this.war ? 0.55 : 0;
    const mrev = c.createGain(); mrev.gain.value = 0.9;
    this.musicG.connect(this.dry); this.musicG.connect(mrev); mrev.connect(this.revIn);
  }

  setMusic(on: boolean) {
    this.music = on;
    if (this.ctx && this.musicG) this.musicG.gain.setTargetAtTime(on && !this.war ? 0.55 : 0, this.ctx.currentTime, 0.4);
  }

  /** Nota suave de caixinha de música / piano elétrico. */
  private note(t: number, f: number, dur: number, gain: number) {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(gain * 0.35, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const o1 = c.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.001;
    const g2 = c.createGain(); g2.gain.value = 0.18;
    const o3 = c.createOscillator(); o3.type = 'triangle'; o3.frequency.value = f * 0.5;
    const g3 = c.createGain(); g3.gain.value = 0.25;
    o1.connect(g); o2.connect(g2); g2.connect(g); o3.connect(g3); g3.connect(g);
    g.connect(this.musicG!);
    for (const o of [o1, o2, o3]) { o.start(t); o.stop(t + dur + 0.05); }
  }

  /** Musiquinha generativa: acordes calmos em pentatônica, mais lenta à noite. */
  private musicTick(dt: number) {
    if (!this.music || !this.musicG) return;
    this.musT -= dt;
    if (this.musT > 0) return;
    const night = this.night > 0.5;
    const beat = night ? 0.95 : 0.62;
    this.musT = beat;
    const t = this.ctx!.currentTime + 0.05;
    // I – vi – IV – V em Dó, em notas da pentatônica
    const CH = [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17], [2, 5, 9, 12], [4, 7, 11, 14]];
    const prog = night ? [0, 1, 4, 2] : [0, 1, 2, 3];
    const st = this.musStep++;
    if (st % 8 === 0) {
      this.chord = prog[((st / 8) | 0) % prog.length];
      const root = 130.81 * Math.pow(2, CH[this.chord][0] / 12);
      this.note(t, root, beat * 7, 0.07);
      this.note(t + 0.03, root * Math.pow(2, (CH[this.chord][2] - CH[this.chord][0]) / 12), beat * 7, 0.04);
    }
    const ch = CH[this.chord];
    const chance = night ? 0.4 : 0.55;
    if (Math.random() < chance) {
      const k = ch[(Math.random() * ch.length) | 0] + (Math.random() < 0.4 ? 12 : 0);
      const f = 261.63 * Math.pow(2, k / 12);
      this.note(t + (Math.random() < 0.25 ? beat * 0.5 : 0), f, 2.2 + Math.random(), 0.05 + Math.random() * 0.03);
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  private impulse(sec: number) {
    const c = this.ctx!, len = (c.sampleRate * sec) | 0;
    const b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    return b;
  }

  private out(rev: number) {
    const c = this.ctx!;
    const g = c.createGain();
    g.connect(this.dry);
    if (rev > 0) { const r = c.createGain(); r.gain.value = rev; g.connect(r); r.connect(this.revIn); }
    return g;
  }

  private burst(t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q: number, gain: number, rev = 0.1, attack = 0.002) {
    const c = this.ctx!;
    const src = c.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    src.loop = true; // ruídos longos (trovão, explosão) não acabam antes da hora
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.out(rev));
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }

  private tone(t: number, dur: number, type: OscillatorType, f0: number, f1: number, gain: number, rev = 0.1) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.out(rev));
    o.start(t); o.stop(t + dur + 0.05);
  }

  private ok() { return this.ctx && this.ctx.state === 'running' && !this.muted; }
  private att(dist: number) { return 1 / (1 + dist / 70); }

  hit(cls: number, power: number, dist = 0) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist) * Math.min(1.2, 0.35 + power);
    switch (cls) {
      case S_DIRT: this.burst(t, 0.22, 'lowpass', 900, 200, 0.8, 0.5 * a); this.tone(t, 0.14, 'sine', 110, 50, 0.45 * a); break;
      case S_SAND: this.burst(t, 0.3, 'lowpass', 2200, 400, 0.6, 0.35 * a); break;
      case S_STONE: this.burst(t, 0.16, 'bandpass', 2200, 900, 1.1, 0.6 * a); this.burst(t, 0.05, 'highpass', 4000, 3000, 0.7, 0.3 * a); this.tone(t, 0.12, 'sine', 140, 60, 0.35 * a); break;
      case S_WOOD: this.burst(t, 0.12, 'bandpass', 900, 500, 3, 0.55 * a); this.tone(t, 0.16, 'triangle', 240, 170, 0.35 * a); break;
      case S_GLASS:
        this.burst(t, 0.25, 'highpass', 5000, 3000, 0.7, 0.35 * a, 0.3);
        for (let i = 0; i < 6; i++) this.tone(t + Math.random() * 0.12, 0.25 + Math.random() * 0.3, 'sine', 2600 + Math.random() * 3200, 2400 + Math.random() * 3000, 0.08 * a, 0.4);
        break;
      case S_LEAF: this.burst(t, 0.3, 'bandpass', 3200, 1800, 0.6, 0.3 * a); break;
      case S_WATER:
        this.burst(t, 0.35, 'lowpass', 1600, 300, 0.7, 0.4 * a);
        for (let i = 0; i < 3; i++) this.tone(t + Math.random() * 0.12, 0.09, 'sine', 500 + Math.random() * 500, 1300 + Math.random() * 700, 0.1 * a, 0.2);
        break;
      case S_METAL:
        for (const f of [330, 845, 1420, 2210]) this.tone(t, 0.5 + Math.random() * 0.4, 'sine', f * (0.95 + Math.random() * 0.1), f * 0.98, 0.12 * a, 0.35);
        this.burst(t, 0.05, 'highpass', 3000, 2000, 0.7, 0.3 * a);
        break;
    }
  }

  /** Chuvinha de cacos caindo no chão (o "crec crec" gostoso). */
  debris(landed: Float32Array, dist: number) {
    if (!this.ok()) return;
    this.clickBudget = Math.min(40, this.clickBudget + 3);
    const t = this.ctx!.currentTime;
    const a = this.att(dist);
    for (let cls = 0; cls < 8; cls++) {
      const s = landed[cls];
      if (s <= 0) continue;
      const n = Math.min(10, Math.ceil(s * 2));
      for (let k = 0; k < n && this.clickBudget > 0; k++, this.clickBudget--) {
        const f = CLASS_F[cls] * (0.7 + Math.random() * 0.8);
        const g = Math.min(0.22, 0.05 + Math.sqrt(s) * 0.03) * a;
        this.burst(t + Math.random() * 0.09, 0.025 + Math.random() * 0.05, 'bandpass', f, f * 0.7, 2.5, g, 0.15);
        if (cls === S_WATER) { this.tone(t + Math.random() * 0.1, 0.07, 'sine', 600 + Math.random() * 600, 1500 + Math.random() * 800, 0.05 * a, 0.2); continue; }
        if (cls === S_GLASS && Math.random() < 0.5) this.tone(t + Math.random() * 0.1, 0.18, 'sine', 3000 + Math.random() * 3000, 2800, 0.04 * a, 0.3);
      }
    }
  }

  explosion(size: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.6) * Math.min(1.4, 0.5 + size / 14);
    this.burst(t, 1.9, 'lowpass', 3200, 70, 0.7, 0.95 * a, 0.6, 0.004);
    this.tone(t, 0.8, 'sine', 85, 26, 1.0 * a, 0.3);
    this.burst(t, 0.08, 'highpass', 2500, 1500, 0.6, 0.5 * a, 0.2);
    for (let i = 0; i < 14; i++) this.burst(t + 0.15 + Math.random() * 1.1, 0.04, 'bandpass', 1500 + Math.random() * 2500, 800, 2, 0.08 * a, 0.3);
  }

  cannon() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.tone(t, 0.35, 'sine', 150, 40, 0.8, 0.2);
    this.burst(t, 0.3, 'lowpass', 1600, 200, 0.7, 0.6, 0.3);
    this.burst(t + 0.02, 0.45, 'bandpass', 900, 2600, 0.8, 0.15, 0.2);
  }

  /** Interface: passar de item (tique bem baixinho), confirmar e voltar. */
  ui(kind: 'move' | 'ok' | 'back') {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    if (kind === 'move') { this.tone(t, 0.03, 'sine', 2300, 2100, 0.028, 0.02); return; }
    if (kind === 'ok') { this.tone(t, 0.05, 'triangle', 880, 900, 0.07, 0.05); this.tone(t + 0.045, 0.09, 'sine', 1320, 1300, 0.06, 0.08); return; }
    this.tone(t, 0.05, 'triangle', 1100, 1080, 0.06, 0.05); this.tone(t + 0.045, 0.08, 'sine', 740, 720, 0.05, 0.06);
  }

  /** Pancada pesada da bola de demolição. */
  thud(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.6) * Math.min(1.3, 0.4 + power);
    this.tone(t, 0.45, 'sine', 95, 32, 0.9 * a, 0.25);
    this.burst(t, 0.35, 'lowpass', 1400, 120, 0.8, 0.6 * a, 0.35, 0.003);
  }

  /** Corrente chacoalhando. */
  clank(power: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    for (let i = 0; i < 3; i++) {
      const f = 1800 + Math.random() * 1600;
      this.tone(t + i * 0.045 + Math.random() * 0.02, 0.12, 'triangle', f, f * 0.96, 0.025 * Math.min(1, power), 0.15);
    }
  }

  /** Rebobinar: fita voltando (chiado que sobe e motorzinho acelerando) e um brilho quando termina. */
  rewind(dur: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, dur, 'bandpass', 260, 2600, 2.4, 0.14, 0.3, 0.35);
    this.burst(t + 0.05, dur * 0.9, 'highpass', 5000, 9000, 0.7, 0.03, 0.1, 0.2);
    this.tone(t, dur, 'sawtooth', 55, 210, 0.018, 0.05);
    [1047, 1319, 1568, 2093].forEach((f, i) => this.tone(t + dur - 0.3 + i * 0.08, 1.1, 'sine', f, f, 0.045, 0.7));
  }

  /** Farelos encaixando no lugar: estalinhos secos e baixinhos. */
  clicks(n: number, dist: number) {
    if (!this.ok() || n <= 0) return;
    const t = this.ctx!.currentTime, a = this.att(dist) * Math.min(1, 0.35 + n * 0.02);
    const k = Math.min(3, 1 + (n >> 3));
    for (let i = 0; i < k; i++) {
      const f = 2200 + Math.random() * 2600;
      this.burst(t + Math.random() * 0.04, 0.035, 'bandpass', f, f * 0.8, 3, 0.05 * a, 0.08, 0.001);
    }
  }

  whoosh() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.28, 'bandpass', 380, 1500, 1.2, 0.25, 0.1, 0.06);
  }

  beep(high = false) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.tone(t, 0.06, 'square', high ? 1900 : 1400, high ? 1900 : 1400, 0.06, 0.05);
  }

  /** Plim de conquista. */
  chime() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    [784, 988, 1319].forEach((f, i) => this.tone(t + i * 0.09, 0.6, 'sine', f, f, 0.08, 0.5));
  }

  /** Meta do desafio cumprida: dois toquinhos subindo. */
  tick() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    [659, 988].forEach((f, i) => this.tone(t + i * 0.08, 0.35, 'triangle', f, f, 0.09, 0.35));
  }

  /** Desafio do dia completo: fanfarrinha de brinquedo. */
  fanfare() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    const notes: [number, number, number][] = [[523, 0, 0.14], [659, 0.13, 0.14], [784, 0.26, 0.14], [1047, 0.39, 0.5], [784, 0.62, 0.12], [1047, 0.74, 0.8]];
    for (const [f, d, len] of notes) {
      this.tone(t + d, len + 0.15, 'square', f, f, 0.035, 0.3);
      this.tone(t + d, len + 0.3, 'triangle', f, f, 0.08, 0.45);
    }
    this.burst(t + 0.74, 0.5, 'highpass', 5000, 9000, 0.7, 0.05, 0.4, 0.004);
  }

  /** Voz com "boca" (filtro passa-banda) e vibrato opcional. */
  private voice(t: number, dur: number, type: OscillatorType, f0: number, f1: number, formant: number, q: number, gain: number, vib = 0) {
    const c = this.ctx!;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    if (vib) {
      const l = c.createOscillator(); l.frequency.value = vib;
      const lg = c.createGain(); lg.gain.value = f0 * 0.07;
      l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur + 0.05);
    }
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = formant; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.setValueAtTime(gain, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.out(0.12));
    o.start(t); o.stop(t + dur + 0.05);
  }

  /** Vozinhas dos bichos. kind: 0 galinha, 1 ovelha, 2 coelho, 3 pato · mood: 0 calmo, 1 assustado, 2 voando. */
  critter(kind: number, mood: number, dist: number, small = false) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist) * (mood ? 1 : 0.7);
    const p = (mood === 2 ? 1.3 : mood === 1 ? 1.12 : 1) * (small ? 1.7 : 1) * (0.94 + Math.random() * 0.12);
    if (kind >= 4) {
      // gente: só grita quando se assusta ou voa
      if (!mood) return;
      const q = (kind & 1 ? 1.35 : 0.85) * (0.9 + Math.random() * 0.2);
      this.voice(t, mood === 2 ? 0.7 : 0.4, 'sawtooth', 520 * q, (mood === 2 ? 300 : 430) * q, 1600, 6, 0.22 * a, 7);
    } else if (kind === 0) {
      const n = mood ? 4 : 2 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) this.voice(t + i * (mood ? 0.085 : 0.15), 0.07, 'square', 760 * p, 560 * p, 1500, 2.2, 0.32 * a);
      if (mood === 2) this.voice(t + n * 0.085, 0.32, 'square', 880 * p, 1250 * p, 1700, 2.2, 0.34 * a);
    } else if (kind === 1) {
      this.voice(t, mood ? 0.5 : 0.7, 'sawtooth', 290 * p, 265 * p, 1050, 3, 0.4 * a, 8);
    } else if (kind === 2) {
      this.tone(t, 0.07, 'sine', 1300 * p, 2000 * p, 0.12 * a, 0.1);
      if (mood) this.tone(t + 0.09, 0.07, 'sine', 1450 * p, 2300 * p, 0.1 * a, 0.1);
    } else {
      const n = mood ? 3 : 2;
      for (let i = 0; i < n; i++) this.voice(t + i * 0.16, 0.13, 'sawtooth', 520 * p, 390 * p, 1150, 4, 0.42 * a);
    }
  }

  /** Motorzinho do caminhão: ronco que sobe com a velocidade. */
  engine(on: boolean, rpm = 0, load = 0) {
    if (!this.ctx) return;
    if (on && !this.engineNodes && this.ok()) {
      let o1!: OscillatorNode, o2!: OscillatorNode, lfo!: OscillatorNode, f!: BiquadFilterNode;
      const L = this.loop((c, g) => {
        o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 42;
        o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = 43;
        lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 21;
        const lg = c.createGain(); lg.gain.value = 0.3;
        const am = c.createGain(); am.gain.value = 0.7;
        lfo.connect(lg); lg.connect(am.gain);
        f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 2.5;
        const g2 = c.createGain(); g2.gain.value = 0.45;
        o1.connect(f); o2.connect(g2); g2.connect(f); f.connect(am); am.connect(g);
        o1.start(); o2.start(); lfo.start();
        return () => { o1.stop(); o2.stop(); lfo.stop(); };
      }, 0.1);
      this.engineNodes = { ...L, o1, o2, lfo, f };
    } else if (!on && this.engineNodes) {
      const e = this.engineNodes; this.engineNodes = null;
      e.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      setTimeout(() => e.stop(), 500);
      return;
    }
    const e = this.engineNodes;
    if (!e) return;
    const t = this.ctx.currentTime, fq = 40 + rpm * 2.6;
    e.o1.frequency.setTargetAtTime(fq, t, 0.08); e.o2.frequency.setTargetAtTime(fq * 1.015, t, 0.08);
    e.lfo.frequency.setTargetAtTime(fq * 0.5, t, 0.08);
    e.f.frequency.setTargetAtTime(280 + rpm * 16 + load * 500, t, 0.1);
    e.g.gain.setTargetAtTime(this.muted ? 0.0001 : 0.07 + load * 0.07, t, 0.1);
  }

  /** Motor do carro do jogador: voz completa (perfil do modelo, giro/marcha do câmbio). null desliga. */
  private motorV: EngineVoice | null = null;
  motor(st: MotorState | null) {
    if (!this.ctx) return;
    if (st && !this.motorV && this.ok()) { const o = this.out(0.08); this.motorV = new EngineVoice(this.ctx, o, this.noise); }
    if (!st) { if (this.motorV) { this.motorV.stop(); this.motorV = null; } return; }
    this.motorV?.update(st, this.muted);
  }

  /** Motores dos outros carros (corrida): até 4 vozes, cada uma com o motor do seu modelo,
   *  volume e abafado pela distância, lado (estéreo) e efeito Doppler. Lista vazia desliga. */
  private packV: EngineVoice[] = [];
  pack(list: MotorState[]) {
    if (!this.ctx) return;
    if (list.length && !this.packV.length && this.ok()) {
      for (let i = 0; i < 4; i++) this.packV.push(new EngineVoice(this.ctx, this.out(0.18), this.noise));
    }
    if (!list.length) {
      if (this.packV.length) { const vs = this.packV; this.packV = []; for (const v of vs) v.stop(); }
      return;
    }
    // cada voz fica com o mesmo carro enquanto ele estiver perto (não troca de motor no meio do som)
    const free = this.packV.filter((v) => !list.some((e) => e.prof === v.prof));
    for (const e of list) {
      const v = this.packV.find((v) => v.prof === e.prof) ?? free.shift();
      v?.update(e, this.muted);
    }
    for (const v of free) v.update(null, this.muted);   // as que sobraram (as usadas saíram de free no shift)
  }

  /** Bi-biii! */
  honk() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    for (const [d, dur] of [[0, 0.14], [0.2, 0.32]]) {
      this.voice(t + d, dur, 'square', 415, 415, 900, 1.2, 0.3);
      this.voice(t + d, dur, 'square', 523, 523, 1200, 1.2, 0.22);
    }
  }

  /** Boing de desenho animado. */
  boing(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    this.tone(t, 0.32, 'sine', 170, 640, 0.22 * a, 0.15);
    this.tone(t, 0.25, 'triangle', 340, 1100, 0.06 * a, 0.15);
  }

  /** Trovão: estalo seco (de perto) e o estrondo que chega depois e vai rolando. */
  thunder(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    const near = Math.max(0, 1 - dist / 220);
    const a = 0.35 + 0.75 * near;
    const delay = Math.min(1.4, dist / 300); // a luz chega antes do som
    if (near > 0.15) {
      this.burst(t, 0.09, 'highpass', 4200, 2400, 0.7, 0.7 * near, 0.25, 0.001);
      this.burst(t + 0.01, 0.3, 'bandpass', 2600, 700, 0.8, 0.45 * near, 0.4);
    }
    this.burst(t + delay, 0.7, 'lowpass', 2400, 260, 0.8, 0.8 * a, 0.5, 0.003);
    this.tone(t + delay, 1.3, 'sine', 70, 26, 0.85 * a, 0.4);
    for (let i = 0; i < 6; i++)
      this.burst(t + delay + 0.25 + i * 0.32 + Math.random() * 0.2, 0.9 + Math.random() * 0.7, 'lowpass', 520 + Math.random() * 300, 80, 0.6, (0.42 - i * 0.05) * a, 0.7, 0.08);
  }

  /** Buraco negro abrindo: um "vuuum" que sobe. */
  holeOpen(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.5);
    this.tone(t, 0.7, 'sine', 32, 130, 0.6 * a, 0.4);
    this.burst(t, 0.8, 'bandpass', 180, 1400, 1.1, 0.3 * a, 0.5, 0.35);
  }

  /** Buraco negro: ronco grave que pulsa e um vento sendo sugado. */
  hole(on: boolean, k = 0, dist = 0) {
    if (!this.ctx) return;
    if (on && this.ok()) {
      if (!this.holeNodes) {
        let o1!: OscillatorNode, f!: BiquadFilterNode;
        const nodes = this.loop((c, g) => {
          o1 = c.createOscillator(); o1.type = 'sine'; o1.frequency.value = 42;
          const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 84.7;
          const og = c.createGain(); og.gain.value = 0.35;
          const lfo = c.createOscillator(); lfo.frequency.value = 2.2;
          const lg = c.createGain(); lg.gain.value = 0.25;
          const trem = c.createGain(); trem.gain.value = 0.75;
          lfo.connect(lg); lg.connect(trem.gain);
          o1.connect(trem); o2.connect(og); og.connect(trem); trem.connect(g);
          const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
          f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 300; f.Q.value = 1.6;
          const ng = c.createGain(); ng.gain.value = 0.7;
          n.connect(f); f.connect(ng); ng.connect(g);
          o1.start(); o2.start(); lfo.start(); n.start();
          return () => { o1.stop(); o2.stop(); lfo.stop(); n.stop(); };
        }, 0.0001);
        this.holeNodes = { ...nodes, o1, f };
      }
      const h = this.holeNodes, t = this.ctx.currentTime;
      h.g.gain.setTargetAtTime(Math.max(0.0001, 0.32 * k * this.att(dist * 0.5)), t, 0.08);
      h.o1.frequency.setTargetAtTime(38 + k * 14, t, 0.2);
      h.f.frequency.setTargetAtTime(220 + k * 900, t, 0.25);
    } else if (!on && this.holeNodes) {
      const h = this.holeNodes; this.holeNodes = null;
      h.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      setTimeout(() => h.stop(), 400);
    }
  }

  /** Tornado: ronco grave de trem de carga e um uivo que sobe e desce. */
  twister(on: boolean, k = 0, dist = 0) {
    if (!this.ctx) return;
    if (on && this.ok()) {
      if (!this.twNodes) {
        let f1!: BiquadFilterNode, f2!: BiquadFilterNode;
        const nodes = this.loop((c, g) => {
          const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.45;
          f1 = c.createBiquadFilter(); f1.type = 'lowpass'; f1.frequency.value = 260; f1.Q.value = 0.9;
          n.connect(f1); f1.connect(g);
          const n2 = c.createBufferSource(); n2.buffer = this.noise; n2.loop = true;
          f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 700; f2.Q.value = 2.4;
          const g2 = c.createGain(); g2.gain.value = 0.32;
          const lfo = c.createOscillator(); lfo.frequency.value = 0.27;
          const lg = c.createGain(); lg.gain.value = 190;
          lfo.connect(lg); lg.connect(f2.frequency);
          n2.connect(f2); f2.connect(g2); g2.connect(g);
          const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 33;
          const og = c.createGain(); og.gain.value = 0.3;
          const trem = c.createOscillator(); trem.frequency.value = 3.1;
          const tg = c.createGain(); tg.gain.value = 0.12;
          trem.connect(tg); tg.connect(og.gain);
          o.connect(og); og.connect(g);
          n.start(); n2.start(); lfo.start(); o.start(); trem.start();
          return () => { n.stop(); n2.stop(); lfo.stop(); o.stop(); trem.stop(); };
        }, 0.0001);
        this.twNodes = { ...nodes, f1, f2 };
      }
      const h = this.twNodes, t = this.ctx.currentTime;
      const near = Math.max(0, 1 - dist / 90);
      h.g.gain.setTargetAtTime(Math.max(0.0001, 0.5 * k * this.att(dist * 0.3)), t, 0.2);
      h.f1.frequency.setTargetAtTime(170 + k * 180 + near * 420, t, 0.3);
      h.f2.frequency.setTargetAtTime(480 + k * 420 + near * 300, t, 0.5);
    } else if (!on && this.twNodes) {
      const h = this.twNodes; this.twNodes = null;
      h.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.6);
      setTimeout(() => h.stop(), 2600);
    }
  }

  /** Terremoto: ronco surdo vindo de baixo da terra e tudo chacoalhando (vidro, metal, louça). */
  quake(on: boolean, k = 0, dist = 0) {
    if (!this.ctx) return;
    if (on && this.ok()) {
      if (!this.qkNodes) {
        let f1!: BiquadFilterNode, rg!: GainNode;
        const nodes = this.loop((c, g) => {
          const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.28;
          f1 = c.createBiquadFilter(); f1.type = 'lowpass'; f1.frequency.value = 110; f1.Q.value = 0.8;
          const ng = c.createGain(); ng.gain.value = 1.3;
          n.connect(f1); f1.connect(ng); ng.connect(g);
          // grave que pulsa sem ritmo certo (duas ondas lentas somadas)
          const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 36;
          const o2 = c.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 53;
          const og = c.createGain(); og.gain.value = 0.32;
          const og2 = c.createGain(); og2.gain.value = 0.12;
          const l1 = c.createOscillator(); l1.frequency.value = 1.3;
          const l2 = c.createOscillator(); l2.frequency.value = 2.9;
          const lg1 = c.createGain(); lg1.gain.value = 0.14;
          const lg2 = c.createGain(); lg2.gain.value = 0.09;
          l1.connect(lg1); lg1.connect(og.gain); l2.connect(lg2); lg2.connect(og.gain);
          o.connect(og); og.connect(g); o2.connect(og2); og2.connect(g);
          // chacoalhar: ruído agudo picotado
          const n2 = c.createBufferSource(); n2.buffer = this.noise; n2.loop = true;
          const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2300; f2.Q.value = 1.1;
          rg = c.createGain(); rg.gain.value = 0;
          const am = c.createGain(); am.gain.value = 0.5;
          const l3 = c.createOscillator(); l3.type = 'square'; l3.frequency.value = 11.5;
          const lg3 = c.createGain(); lg3.gain.value = 0.5;
          l3.connect(lg3); lg3.connect(am.gain);
          n2.connect(f2); f2.connect(am); am.connect(rg); rg.connect(g);
          n.start(); o.start(); o2.start(); l1.start(); l2.start(); n2.start(); l3.start();
          return () => { n.stop(); o.stop(); o2.stop(); l1.stop(); l2.stop(); n2.stop(); l3.stop(); };
        }, 0.0001);
        this.qkNodes = { ...nodes, f1, rg };
      }
      const h = this.qkNodes, t = this.ctx.currentTime;
      h.g.gain.setTargetAtTime(Math.max(0.0001, 0.75 * Math.min(1.2, k) * this.att(dist * 0.15)), t, 0.12);
      h.f1.frequency.setTargetAtTime(70 + k * 150, t, 0.2);
      h.rg.gain.setTargetAtTime(0.16 * k * k, t, 0.15);
    } else if (!on && this.qkNodes) {
      const h = this.qkNodes; this.qkNodes = null;
      h.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.7);
      setTimeout(() => h.stop(), 3200);
    }
  }

  /** Tsunami: o rugido da arrebentação (grave que vai e volta) com o chiado da espuma por cima.
   *  near (0..1): o quanto a frente está perto (mais perto, mais claro e mais chiado). */
  surf(on: boolean, k = 0, near = 0) {
    if (!this.ctx) return;
    if (on && this.ok()) {
      if (!this.tsNodes) {
        let f1!: BiquadFilterNode, f2!: BiquadFilterNode, hg!: GainNode;
        const nodes = this.loop((c, g) => {
          const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.5;
          f1 = c.createBiquadFilter(); f1.type = 'lowpass'; f1.frequency.value = 300; f1.Q.value = 0.7;
          const ng = c.createGain(); ng.gain.value = 1.1;
          n.connect(f1); f1.connect(ng); ng.connect(g);
          // a massa d'água vem em surtos
          const l1 = c.createOscillator(); l1.frequency.value = 0.37;
          const lg1 = c.createGain(); lg1.gain.value = 0.35;
          l1.connect(lg1); lg1.connect(ng.gain);
          // espuma chiando
          const n2 = c.createBufferSource(); n2.buffer = this.noise; n2.loop = true; n2.playbackRate.value = 1.1;
          f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2400; f2.Q.value = 0.6;
          hg = c.createGain(); hg.gain.value = 0.2;
          const l2 = c.createOscillator(); l2.frequency.value = 0.83;
          const lg2 = c.createGain(); lg2.gain.value = 0.08;
          l2.connect(lg2); lg2.connect(hg.gain);
          n2.connect(f2); f2.connect(hg); hg.connect(g);
          // ronco fundo
          const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 41;
          const og = c.createGain(); og.gain.value = 0.22;
          o.connect(og); og.connect(g);
          n.start(); l1.start(); n2.start(); l2.start(); o.start();
          return () => { n.stop(); l1.stop(); n2.stop(); l2.stop(); o.stop(); };
        }, 0.0001);
        this.tsNodes = { ...nodes, f1, f2, hg };
      }
      const h = this.tsNodes, t = this.ctx.currentTime;
      h.g.gain.setTargetAtTime(Math.max(0.0001, 0.6 * Math.min(1.2, k)), t, 0.25);
      h.f1.frequency.setTargetAtTime(170 + 560 * near, t, 0.3);
      h.f2.frequency.setTargetAtTime(1700 + 1500 * near, t, 0.4);
      h.hg.gain.setTargetAtTime(0.1 + 0.35 * near, t, 0.3);
    } else if (!on && this.tsNodes) {
      const h = this.tsNodes; this.tsNodes = null;
      h.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.9);
      setTimeout(() => h.stop(), 4200);
    }
  }

  /** Paredão d'água batendo em algo grande: estouro grave e a água espirrando para todo lado. */
  surge(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.4) * Math.min(1.3, 0.4 + power * 0.7);
    this.tone(t, 0.7, 'sine', 70, 28, 0.5 * a, 0.4);
    this.burst(t, 1.1, 'lowpass', 1800, 180, 0.7, 0.65 * a, 0.5, 0.01);
    this.burst(t + 0.05, 1.4, 'bandpass', 3000, 1100, 0.5, 0.28 * a, 0.5, 0.08);
  }

  /** Começo do terremoto: estrondo fundo que vem de longe, por baixo. */
  quakeBoom(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.2) * Math.min(1.3, 0.5 + power * 0.6);
    this.tone(t, 2.6, 'sine', 44, 22, 0.9 * a, 0.5);
    this.burst(t, 2.4, 'lowpass', 420, 45, 0.7, 0.85 * a, 0.7, 0.35);
    this.burst(t + 0.3, 1.6, 'bandpass', 160, 70, 1.2, 0.35 * a, 0.6, 0.4);
  }

  /** Chão rasgando: estalo seco, cascalho escorrendo e um baque. */
  crack(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.5) * Math.min(1.2, 0.35 + power * 0.6);
    this.burst(t, 0.07, 'highpass', 3400, 1800, 0.8, 0.55 * a, 0.25, 0.001);
    this.burst(t + 0.02, 0.5 + Math.random() * 0.3, 'bandpass', 1100, 260, 0.9, 0.45 * a, 0.35, 0.01);
    this.tone(t, 0.35, 'sine', 90 + Math.random() * 20, 34, 0.6 * a, 0.3);
    for (let i = 0; i < 5; i++) this.burst(t + 0.05 + Math.random() * 0.4, 0.03, 'bandpass', 1500 + Math.random() * 2500, 900, 2, 0.1 * a, 0.3);
  }

  /** Buraco negro sumindo: estalo que desce e um baque. */
  holePop(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.6);
    this.tone(t, 0.5, 'sine', 900, 45, 0.45 * a, 0.4);
    this.tone(t + 0.02, 0.9, 'sine', 70, 24, 0.9 * a, 0.5);
    this.burst(t, 1.2, 'lowpass', 2600, 90, 0.7, 0.75 * a, 0.7, 0.004);
    this.burst(t, 0.12, 'highpass', 3000, 1800, 0.6, 0.3 * a, 0.3);
  }

  /** Algo grande caindo no mar: baque grave, estouro de água e a chuva de borrifo voltando. */
  splash(size: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.6) * Math.min(1.3, 0.35 + size);
    this.tone(t, 0.45 + size * 0.3, 'sine', 120 - size * 40, 32, 0.6 * a, 0.3);
    this.burst(t, 0.5 + size * 0.4, 'lowpass', 2200, 300, 0.7, 0.7 * a, 0.35, 0.004);
    this.burst(t + 0.05, 0.9 + size * 0.8, 'bandpass', 3400, 1200, 0.6, 0.32 * a, 0.45, 0.06);
    for (let i = 0; i < 4 + size * 4; i++)
      this.tone(t + 0.15 + Math.random() * (0.5 + size * 0.6), 0.08, 'sine', 500 + Math.random() * 700, 1400 + Math.random() * 900, 0.05 * a, 0.25);
  }

  /** Cabo de aço arrebentando: estalo seco e um "tóim" metálico que treme. */
  cableSnap(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.4);
    this.burst(t, 0.08, 'highpass', 5200, 2600, 0.8, 0.8 * a, 0.3, 0.001);
    this.tone(t, 1.6, 'sawtooth', 210, 46, 0.22 * a, 0.6);
    this.tone(t, 1.1, 'triangle', 1450, 640, 0.18 * a, 0.6);
    this.tone(t + 0.01, 1.9, 'sine', 88, 30, 0.55 * a, 0.5);
    this.burst(t + 0.02, 0.9, 'bandpass', 900, 160, 1.4, 0.4 * a, 0.6, 0.01);
  }

  /** Prédio desabando: ronco grave e comprido, com estalos de concreto e vidro no meio. */
  collapse(size: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.3) * Math.min(1.4, 0.45 + size * 0.45);
    const d = 2.6 + size * 2.4;
    this.burst(t, d, 'lowpass', 1100, 55, 0.7, 0.9 * a, 0.7, 0.25);
    this.tone(t, d * 0.85, 'sine', 52, 24, 0.85 * a, 0.45);
    this.burst(t + 0.15, d * 0.75, 'bandpass', 1900, 420, 0.8, 0.22 * a, 0.6, 0.3);
    for (let i = 0; i < 8 + size * 10; i++)
      this.burst(t + Math.random() * d * 0.8, 0.05 + Math.random() * 0.06, 'bandpass', 700 + Math.random() * 2600, 450, 1.8, 0.11 * a, 0.45);
  }

  /** Laje caindo em cima de laje: baque seco de concreto (às vezes com vidro estourando). */
  floorCrash(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.4) * Math.min(1.3, 0.3 + power * 0.6);
    this.tone(t, 0.38, 'sine', 64 + Math.random() * 22, 28, 0.75 * a, 0.35);
    this.burst(t, 0.42, 'lowpass', 1500 + Math.random() * 500, 140, 0.8, 0.6 * a, 0.45, 0.003);
    this.burst(t, 0.08, 'bandpass', 2200 + Math.random() * 900, 1100, 1.2, 0.3 * a, 0.3);
    if (Math.random() < 0.45) for (let i = 0; i < 5; i++)
      this.tone(t + 0.04 + Math.random() * 0.22, 0.18 + Math.random() * 0.2, 'sine', 2500 + Math.random() * 3200, 2300 + Math.random() * 2800, 0.035 * a, 0.4);
  }

  /** Aço gemendo sob carga (a ponte avisando que vai). */
  groan(k: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.4) * (0.5 + k * 0.6);
    this.tone(t, 1.8, 'sawtooth', 58 + Math.random() * 10, 34, 0.16 * a, 0.7);
    this.tone(t + 0.2, 1.4, 'sawtooth', 96 + Math.random() * 20, 61, 0.09 * a, 0.7);
    this.burst(t, 1.6, 'bandpass', 420, 180, 3.5, 0.22 * a, 0.7, 0.4);
    this.burst(t + 0.6 + Math.random() * 0.4, 0.15, 'highpass', 3600, 2200, 0.7, 0.2 * a, 0.4, 0.002);
  }

  /** Buzina de navio (grave, com dois tons). */
  horn(dist: number, big = true) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 0.35);
    const f = big ? 82 : 176, d = big ? 1.6 : 0.7;
    for (const [m, g] of [[1, 0.2], [1.5, 0.12], [2, 0.08]] as const) {
      const c = this.ctx!, o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * m;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = big ? 600 : 1100;
      const gn = c.createGain();
      gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(g * a, t + 0.08);
      gn.gain.setValueAtTime(g * a, t + d - 0.2); gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(lp); lp.connect(gn); gn.connect(this.out(0.6));
      o.start(t); o.stop(t + d + 0.05);
    }
  }

  meteor() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 1.4, 'bandpass', 3000, 300, 0.9, 0.22, 0.3, 0.6);
  }

  private sirenN: { g: GainNode; stop: () => void } | null = null;
  private heliN: { g: GainNode; stop: () => void } | null = null;
  private rainN: { g: GainNode; stop: () => void } | null = null;
  /** Chuva (0 desliga, 1 chuva, 2 temporal): chiado filtrado em loop. */
  rain(level: number) {
    if (!this.ctx) return;
    if (level > 0.01 && !this.rainN && this.ok()) {
      this.rainN = this.loop((c, g) => {
        const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
        const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
        src.connect(hp); hp.connect(lp); lp.connect(g); src.start();
        return () => src.stop();
      }, 0.0001);
    }
    const n = this.rainN;
    if (!n) return;
    n.g.gain.setTargetAtTime(this.muted || level <= 0.01 ? 0.0001 : 0.16 * level, this.ctx.currentTime, 0.8);
    if (level <= 0.01) { this.rainN = null; setTimeout(() => n.stop(), 3000); }
  }
  /** Sirenes ao longe (0 desliga): sobem e descem devagar, duas viaturas fora de fase. */
  siren(level: number) {
    if (!this.ctx) return;
    if (level > 0.01 && !this.sirenN && this.ok()) {
      this.sirenN = this.loop((c, g) => {
        const os: OscillatorNode[] = [];
        for (const [base, rate] of [[760, 0.23], [690, 0.31]]) {
          const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = base;
          const l = c.createOscillator(); l.frequency.value = rate; const lg = c.createGain(); lg.gain.value = 260;
          l.connect(lg); lg.connect(o.frequency);
          const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.8;
          o.connect(f); f.connect(g); o.start(); l.start(); os.push(o, l);
        }
        return () => os.forEach((o) => o.stop());
      }, 0.0001);
    }
    const n = this.sirenN;
    if (!n) return;
    n.g.gain.setTargetAtTime(this.muted || level <= 0.01 ? 0.0001 : 0.05 * level, this.ctx.currentTime, 0.6);
    if (level <= 0.01) { this.sirenN = null; setTimeout(() => n.stop(), 2500); }
  }
  /** Hélice do helicóptero (0 desliga). */
  heli(level: number) {
    if (!this.ctx) return;
    if (level > 0.01 && !this.heliN && this.ok()) {
      this.heliN = this.loop((c, g) => {
        const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 55;
        const l = c.createOscillator(); l.type = 'square'; l.frequency.value = 13;
        const lg = c.createGain(); lg.gain.value = 0.5; const am = c.createGain(); am.gain.value = 0.5;
        l.connect(lg); lg.connect(am.gain);
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
        o.connect(f); f.connect(am); am.connect(g); o.start(); l.start();
        return () => { o.stop(); l.stop(); };
      }, 0.0001);
    }
    const n = this.heliN;
    if (!n) return;
    n.g.gain.setTargetAtTime(this.muted || level <= 0.01 ? 0.0001 : 0.12 * level, this.ctx.currentTime, 0.2);
    if (level <= 0.01) { this.heliN = null; setTimeout(() => n.stop(), 800); }
  }

  private loop(make: (c: AudioContext, g: GainNode) => () => void, gain: number) {
    const c = this.ctx!;
    const g = c.createGain(); g.gain.value = 0.0001;
    g.connect(this.out(0.15));
    g.gain.setTargetAtTime(gain, c.currentTime, 0.04);
    const stop = make(c, g);
    return { g, stop };
  }

  laser(on: boolean) {
    if (!this.ctx) return;
    if (on && !this.laserNodes && this.ok()) {
      this.laserNodes = this.loop((c, g) => {
        const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 118;
        const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = 237;
        const lfo = c.createOscillator(); lfo.frequency.value = 9; const lg = c.createGain(); lg.gain.value = 14;
        lfo.connect(lg); lg.connect(o1.frequency);
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1700; f.Q.value = 4;
        const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
        const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 5200; nf.Q.value = 1.4;
        const ng = c.createGain(); ng.gain.value = 0.5;
        o1.connect(f); o2.connect(f); f.connect(g); n.connect(nf); nf.connect(ng); ng.connect(g);
        o1.start(); o2.start(); lfo.start(); n.start();
        return () => { o1.stop(); o2.stop(); lfo.stop(); n.stop(); };
      }, 0.09);
    } else if (!on && this.laserNodes) {
      const ln = this.laserNodes; this.laserNodes = null;
      ln.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
      setTimeout(() => ln.stop(), 200);
    }
  }

  pour(on: boolean) {
    if (!this.ctx) return;
    if (on && !this.pourNodes && this.ok()) {
      this.pourNodes = this.loop((c, g) => {
        const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.6;
        n.connect(f); f.connect(g); n.start();
        return () => n.stop();
      }, 0.18);
    } else if (!on && this.pourNodes) {
      const pn = this.pourNodes; this.pourNodes = null;
      pn.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      setTimeout(() => pn.stop(), 300);
    }
  }

  /** Fogo: estalinhos e um ronco grave, mais alto quanto maior e mais perto. */
  fire(level: number, dist: number, dt: number) {
    if (!this.ctx) return;
    const a = level > 0 ? this.att(dist * 0.8) * Math.min(1, 0.2 + Math.sqrt(level) * 0.05) : 0;
    if (a > 0.01 && !this.fireNodes && this.ok()) {
      this.fireNodes = this.loop((c, g) => {
        const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; n.playbackRate.value = 0.6;
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 0.7;
        n.connect(f); f.connect(g); n.start();
        return () => n.stop();
      }, 0.0001);
    }
    if (this.fireNodes) {
      this.fireNodes.g.gain.setTargetAtTime(this.ok() ? a * 0.5 : 0.0001, this.ctx.currentTime, 0.15);
      if (a <= 0.01) {
        const fnd = this.fireNodes; this.fireNodes = null;
        fnd.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.2);
        setTimeout(() => fnd.stop(), 900);
      }
    }
    if (!this.ok() || a <= 0.01) return;
    this.fireT -= dt;
    const rate = Math.min(30, 4 + Math.sqrt(level) * 1.6);
    let guard = 0;
    while (this.fireT <= 0 && guard++ < 6) {
      this.fireT += (0.4 + Math.random() * 1.2) / rate;
      const t = this.ctx.currentTime + Math.random() * 0.03;
      this.burst(t, 0.01 + Math.random() * 0.03, 'bandpass', 1800 + Math.random() * 4500, 1200, 1.8, 0.16 * a * (0.4 + Math.random()), 0.12);
    }
  }

  /** Chiado de vapor quando a água apaga o fogo. */
  hiss(dist: number) {
    if (!this.ok()) return;
    const now = this.ctx!.currentTime;
    if (now < this.hissT) return;
    this.hissT = now + 0.25;
    this.burst(now, 0.6, 'highpass', 5000, 2500, 0.6, 0.18 * this.att(dist), 0.2, 0.03);
  }


  // ================= combate =================
  setWar(on: boolean) {
    this.war = on;
    if (this.ctx && this.musicG) this.musicG.gain.setTargetAtTime(on || !this.music ? 0 : 0.55, this.ctx.currentTime, 0.5);
    if (this.ambG && this.ctx) this.ambG.gain.setTargetAtTime(on ? 0.09 : 0.05, this.ctx.currentTime, 1);
  }
  /** 0 normal … 1 tudo abafado */
  setMuffle(k: number) {
    if (!this.ctx || !this.muffle) return;
    const f = 20000 * Math.pow(320 / 20000, Math.max(0, Math.min(1, k)));
    this.muffle.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.05);
  }
  setTinnitus(k: number) {
    if (!this.ctx || !this.tinG) return;
    this.tinG.gain.setTargetAtTime(this.muted ? 0 : Math.max(0, Math.min(1, k)) * 0.035, this.ctx.currentTime, 0.08);
  }
  private delay(dist: number) { return dist * 0.3 / 343; }

  /** Tiro: estalo + corpo + baque grave + cauda com eco de cidade. own = a arma é sua (mais seca e forte). */
  gun(kind: number, dist: number, own = false) {
    if (!this.ok()) return;
    // 0 fuzil, 1 submetralhadora, 2 escopeta, 3 precisão, 4 pistola
    const K = [
      { cr: 1, body: 1150, boom: 115, tail: 0.85, g: 1 },
      { cr: 0.75, body: 1500, boom: 140, tail: 0.6, g: 0.8 },
      { cr: 0.7, body: 700, boom: 78, tail: 1.15, g: 1.15 },
      { cr: 1.3, body: 900, boom: 70, tail: 1.7, g: 1.25 },
      { cr: 0.85, body: 1650, boom: 165, tail: 0.6, g: 0.75 },
    ][kind] ?? { cr: 1, body: 1100, boom: 110, tail: 0.8, g: 1 };
    const t = this.ctx!.currentTime + this.delay(dist);
    const a = Math.min(1.25, K.g * (own ? 1 : 1 / (1 + dist / 45)));
    const far = Math.min(1, dist / 160);
    // estalo (some com a distância)
    this.burst(t, 0.025 + far * 0.03, 'highpass', 3800 - far * 2600, 2400 - far * 1600, 0.7, 0.75 * K.cr * a * (1 - far * 0.85), 0.05, 0.001);
    this.burst(t, 0.16 + far * 0.15, 'bandpass', K.body * (1 - far * 0.5), K.body * 0.35, 0.9, 0.7 * a, 0.25, 0.001);
    this.tone(t, 0.22 + K.tail * 0.1, 'sine', K.boom * 1.4, K.boom * 0.4, 0.75 * a * (own ? 1.2 : 0.8), 0.2);
    // cauda e ecos nas paredes
    this.burst(t + 0.02, K.tail, 'lowpass', 1400 - far * 800, 120, 0.6, 0.22 * a, 0.7, 0.01);
    const echoes = own ? 3 : 2;
    for (let i = 0; i < echoes; i++) {
      const dt = 0.18 + i * 0.21 + Math.random() * 0.12;
      this.burst(t + dt, 0.22, 'lowpass', 900 - i * 200, 150, 0.7, 0.12 * a / (1 + i), 0.8, 0.01);
    }
  }
  /** Bala passando zunindo perto da cabeça. */
  whiz(power = 1) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.018, 'highpass', 5200, 4200, 0.8, 0.5 * power, 0, 0.001);
    this.burst(t + 0.005, 0.14, 'bandpass', 3600, 900, 3, 0.35 * power, 0.05, 0.004);
  }
  flesh(power: number, dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist) * Math.min(1.2, 0.4 + power);
    this.burst(t, 0.13, 'lowpass', 700, 140, 0.8, 0.6 * a, 0.08, 0.002);
    this.tone(t, 0.12, 'sine', 95, 45, 0.45 * a, 0.05);
    this.burst(t + 0.01, 0.05, 'bandpass', 1300, 700, 4, 0.22 * a, 0.05, 0.002);
  }
  bone(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    this.burst(t, 0.022, 'bandpass', 2600, 1800, 3, 0.55 * a, 0.05, 0.001);
    this.burst(t + 0.012, 0.05, 'bandpass', 1500, 900, 2, 0.3 * a, 0.05, 0.001);
  }
  armor(dist: number, helmet = false) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    this.burst(t, 0.05, 'bandpass', 1800, 900, 1.2, 0.5 * a, 0.1, 0.001);
    if (helmet) for (const f of [1650, 2930, 4100]) this.tone(t, 0.35, 'sine', f, f * 0.97, 0.08 * a, 0.3);
    else this.tone(t, 0.1, 'sine', 180, 90, 0.4 * a, 0.1);
  }
  ricochet(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    const f = 2200 + Math.random() * 2000;
    this.tone(t, 0.32, 'sine', f, f * (0.35 + Math.random() * 0.2), 0.09 * a, 0.3);
    this.burst(t, 0.04, 'highpass', 4000, 3000, 0.7, 0.2 * a, 0.1);
  }
  /** Mecânica da arma: 0 vazio, 1 pente sai, 2 pente entra, 3 ferrolho, 4 bomba, 5 cartucho, 6 trava, 7 estojo caindo */
  mech(type: number, dist = 0) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist) * 0.9;
    switch (type) {
      case 0: this.burst(t, 0.02, 'bandpass', 3200, 2600, 4, 0.35 * a, 0.05, 0.001); this.tone(t, 0.03, 'square', 1800, 1500, 0.04 * a, 0); break;
      case 1: this.burst(t, 0.04, 'bandpass', 1800, 1200, 3, 0.4 * a, 0.08); this.burst(t + 0.06, 0.08, 'bandpass', 900, 500, 2, 0.25 * a, 0.08); break;
      case 2: this.burst(t, 0.03, 'bandpass', 2200, 1600, 3, 0.5 * a, 0.08, 0.001); this.burst(t + 0.035, 0.03, 'bandpass', 3200, 2500, 4, 0.45 * a, 0.08, 0.001); break;
      case 3: this.burst(t, 0.05, 'bandpass', 1500, 2500, 3, 0.45 * a, 0.1); this.burst(t + 0.12, 0.04, 'bandpass', 2600, 1700, 3, 0.5 * a, 0.1, 0.001); break;
      case 4: this.burst(t, 0.09, 'bandpass', 900, 1600, 2, 0.5 * a, 0.12); this.burst(t + 0.16, 0.06, 'bandpass', 1800, 1100, 3, 0.55 * a, 0.12, 0.001); break;
      case 5: this.burst(t, 0.05, 'bandpass', 1300, 2000, 2.5, 0.35 * a, 0.08); break;
      case 6: this.burst(t, 0.015, 'bandpass', 4200, 3600, 5, 0.3 * a, 0.05, 0.001); break;
      case 7: for (let i = 0; i < 3; i++) this.tone(t + 0.05 + i * (0.07 + Math.random() * 0.05), 0.08, 'sine', 3800 + Math.random() * 1500, 3500, 0.03 * a / (1 + i), 0.15); break;
    }
  }
  /** Passo: classe de som do chão. */
  step(cls: number, dist: number, k = 1) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist * 1.6) * k;
    const f = [600, 1500, 800, 3000, 2000, 1200, 1300, 900][cls] ?? 900;
    this.burst(t, 0.07, 'lowpass', 500, 120, 0.7, 0.3 * a, 0.05, 0.003);
    this.burst(t + 0.005, 0.045, 'bandpass', f, f * 0.7, 1.5, 0.12 * a, 0.05, 0.002);
  }
  bodyFall(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    this.burst(t, 0.25, 'lowpass', 500, 80, 0.7, 0.55 * a, 0.15, 0.004);
    this.tone(t, 0.2, 'sine', 80, 40, 0.5 * a, 0.1);
    this.burst(t + 0.12, 0.15, 'lowpass', 800, 150, 0.6, 0.25 * a, 0.15, 0.004);
  }
  /** Ar saindo dos pulmões quando leva tiro. */
  gasp(k: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.32, 'bandpass', 1500, 520, 1.6, 0.22 * k, 0.05, 0.02);
    this.burst(t, 0.18, 'lowpass', 400, 90, 0.7, 0.3 * k, 0, 0.003);
  }
  /** Quadradinhos voltando no lugar (cura): tic-tic-tic. */
  healTick(n: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    for (let i = 0; i < Math.min(3, n); i++) {
      const f = 1500 + Math.random() * 1400;
      this.tone(t + Math.random() * 0.05, 0.04, 'triangle', f, f * 1.05, 0.025, 0.25);
    }
  }
  healLoop(on: boolean) {
    if (!this.ctx || on === this.healOn) return;
    this.healOn = on;
    if (on && this.ok()) {
      const c = this.ctx;
      const g = c.createGain(); g.gain.value = 0;
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 2;
      n.connect(f); f.connect(g); g.connect(this.out(0.3));
      n.start();
      g.gain.setTargetAtTime(0.05, c.currentTime, 0.2);
      this.healG = g;
      (g as any)._stop = () => { try { n.stop(c.currentTime + 0.5); } catch { /* ok */ } };
    } else if (this.healG) {
      const g = this.healG; this.healG = null;
      g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
      (g as any)._stop?.();
    }
  }
  pin() {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.02, 'bandpass', 3800, 3000, 5, 0.3, 0.05, 0.001);
    this.tone(t + 0.02, 0.25, 'sine', 2900, 2700, 0.05, 0.2);
  }
  bounce(dist: number) {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime, a = this.att(dist);
    this.tone(t, 0.08, 'triangle', 900, 600, 0.12 * a, 0.15);
    this.burst(t, 0.03, 'bandpass', 2000, 1500, 2, 0.15 * a, 0.1);
  }
  /** Batidas do coração (dor e pouco sangue). Chamar todo frame com o ritmo (bpm, 0 = desliga). */
  heart(dt: number, bpm: number, k: number) {
    if (!this.ok() || bpm <= 0 || k <= 0.01) { this.beatT = 0; return; }
    this.beatT -= dt;
    if (this.beatT > 0) return;
    this.beatT = 60 / bpm;
    const t = this.ctx!.currentTime;
    this.tone(t, 0.14, 'sine', 62, 38, 0.55 * k, 0);
    this.tone(t + 0.27, 0.12, 'sine', 55, 34, 0.38 * k, 0);
  }
  /** Respiração pesada (correndo ou ferido). */
  breath(dt: number, rate: number, k: number) {
    if (!this.ok() || k <= 0.02) { this.breathT = 0; return; }
    this.breathT -= dt;
    if (this.breathT > 0) return;
    this.breathPh ^= 1;
    this.breathT = 60 / rate / 2;
    const t = this.ctx!.currentTime;
    const inh = this.breathPh === 0;
    this.burst(t, this.breathT * 0.85, 'bandpass', inh ? 1100 : 750, inh ? 1700 : 450, 1.2, 0.09 * k, 0, this.breathT * 0.3);
  }
  /** Ambiente de guerra: vento, artilharia longe, tiroteio distante. */
  private warAmbient(dt: number) {
    const t = this.ctx!.currentTime;
    this.warT -= dt;
    if (this.warT <= 0) {
      this.warT = 9 + Math.random() * 18;
      const a = 0.25 + Math.random() * 0.35;
      this.burst(t, 2.2, 'lowpass', 260, 40, 0.6, a, 0.7, 0.05);
      this.tone(t, 1.6, 'sine', 48, 26, a * 0.8, 0.4);
    }
    this.farT -= dt;
    if (this.farT <= 0) {
      this.farT = 5 + Math.random() * 14;
      const n = 3 + ((Math.random() * 9) | 0), gap = 0.07 + Math.random() * 0.1;
      const a = 0.05 + Math.random() * 0.07;
      for (let i = 0; i < n; i++) {
        if (Math.random() < 0.2) continue;
        const st = t + i * gap + Math.random() * 0.02;
        this.burst(st, 0.12, 'bandpass', 700 + Math.random() * 300, 250, 1, a, 0.8, 0.002);
      }
    }
  }

  private startAmbient() {
    const c = this.ctx!;
    const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 0.5;
    const g = c.createGain(); g.gain.value = this.war ? 0.09 : 0.05;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07; const lg = c.createGain(); lg.gain.value = 0.03;
    lfo.connect(lg); lg.connect(g.gain);
    n.connect(f); f.connect(g); g.connect(this.dry);
    n.start(); lfo.start();
    this.ambG = g;
  }

  /** Passarinhos de dia, grilos à noite. */
  ambient(dt: number) {
    if (!this.ok()) return;
    if (this.war) { this.warAmbient(dt); return; }
    this.musicTick(dt);
    const t = this.ctx!.currentTime;
    if (this.night < 0.5) {
      this.birdT -= dt;
      if (this.birdT <= 0) {
        this.birdT = 2.5 + Math.random() * 6;
        const base = 2400 + Math.random() * 1600, notes = 2 + (Math.random() * 5 | 0);
        for (let i = 0; i < notes; i++) {
          const st = t + i * (0.09 + Math.random() * 0.06);
          this.tone(st, 0.08, 'sine', base * (1 + Math.random() * 0.25), base * (0.8 + Math.random() * 0.5), 0.035, 0.5);
        }
      }
    } else {
      this.crickT -= dt;
      if (this.crickT <= 0) {
        this.crickT = 0.6 + Math.random() * 1.4;
        for (let i = 0; i < 3; i++) this.tone(t + i * 0.055, 0.04, 'sine', 4600, 4500, 0.018, 0.4);
      }
    }
  }
}

void S_WATER; void S_DIRT; void S_STONE; void S_WOOD; void S_GLASS; void S_LEAF; void S_METAL; void S_SAND;
