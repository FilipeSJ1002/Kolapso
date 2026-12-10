// Salas online (Titãs e Combate). Na sala geral cada anfitrião anuncia a sua sala; quem entra numa sala diz o
// nome e o que leva (herói ou arma); o anfitrião escolhe as regras e começa (todos geram o mesmo mapa, pela semente).
import { getRoom, type RLobby, type RRoom, type RPeer } from '../net/room';
import type { HostCfg } from './net';
import { store } from '../store';
import { MAPS } from '../maps';

export interface Sala { c: string; n: string; m: string; k: number; o: boolean; g?: string }
/** o que muda entre os modos */
export interface Kind {
  /** prefixo da sala e marca no anúncio: 't' Titãs, 'c' Combate */
  key: string;
  max: number;
  maxBots: number;
  /** regras atuais do anfitrião */
  rules(): { map: string; mode: string; lives: number; diff: number; limit: number; time: number };
  /** o que mostro ao lado do meu nome (id do herói ou da arma) */
  tag(): string;
  tagName(id: string): string;
  teamMode(mode: string): boolean;
}
let nick = '';

export class OnlineUI {
  state: 'idle' | 'connecting' | 'off' | 'lobby' | 'room' = 'idle';
  lobby: RLobby | null = null;
  get direct() { return !!this.lobby?.direct; }
  room: RRoom | null = null;
  code = '';
  isHost = false;
  get name() { return nick; }
  /** bots que o anfitrião põe na luta */
  bots: number;
  inMatch = false;
  msg = '';
  private round = 0; private seed = 0; private hc: HostCfg | null = null;
  private lastR = -1; private hostSeen = 0; private everHost = false; private busy = false;
  private offRoom: (() => void) | null = null;
  onChange: () => void = () => {};
  onStart: (hc: HostCfg) => void = () => {};

  constructor(public kind: Kind) {
    nick ||= (store.get<string>('nick') ?? '').slice(0, 16) || `Jogador ${10 + Math.floor(Math.random() * 90)}`;
    this.bots = Math.max(0, Math.min(kind.maxBots, store.get<number>('netBots' + kind.key) ?? 1));
    setInterval(() => { if (this.state === 'room' || this.state === 'lobby') this.tick(); }, 1000);
  }

  async open() {
    if (this.state !== 'idle') return;
    this.state = 'connecting'; this.onChange();
    const l = await getRoom();
    if (!l) { this.state = 'off'; this.onChange(); return; }
    this.lobby = l; this.state = 'lobby';
    l.onPeers(() => this.tick(), () => { /* a sala geral caiu; o laço de 1 s tenta de novo */ });
    this.onChange();
  }

  setName(n: string) {
    nick = n.replace(/\s+/g, ' ').trim().slice(0, 16) || nick;
    store.set('nick', nick);
    this.publish();
  }
  setBots(n: number) { this.bots = Math.max(0, Math.min(this.kind.maxBots, n)); store.set('netBots' + this.kind.key, this.bots); this.publish(); }

  /** salas abertas anunciadas na sala geral */
  salas(): (Sala & { peer: string })[] {
    if (!this.lobby) return [];
    const out: (Sala & { peer: string })[] = [];
    for (const p of this.lobby.peers()) {
      const s = p.presence?.sala as Sala | undefined;
      if (p.sameTab || !s || typeof s.c !== 'string' || !/^[a-z0-9]{5}$/.test(s.c) || (s.g ?? 't') !== this.kind.key) continue;
      out.push({ peer: p.peer, c: s.c, n: String(s.n ?? '').slice(0, 16), m: String(s.m ?? ''), k: Number(s.k) || 1, o: !!s.o });
    }
    return out;
  }
  /** quem está na sala (com nome), o anfitrião primeiro */
  players(): { peer: string; nm: string; hr: string; host: boolean; me: boolean }[] {
    if (!this.room) return [];
    const L = this.room.peers().filter((p) => typeof p.presence?.nm === 'string')
      .map((p) => ({ peer: p.peer, nm: String(p.presence.nm).slice(0, 16), hr: this.kind.tagName(String(p.presence.hr ?? '')), host: !!p.presence.host, me: p.sameTab }));
    return L.sort((a, b) => +b.host - +a.host || a.peer.localeCompare(b.peer));
  }
  private hostPeer(): RPeer | null {
    const hs = (this.room?.peers() ?? []).filter((p) => p.presence?.host && !p.sameTab);
    return hs.sort((a, b) => a.peer.localeCompare(b.peer))[0] ?? null;
  }
  private me() { return this.room?.peers().find((p) => p.sameTab)?.peer ?? ''; }

  async create() {
    if (!this.lobby || this.busy) return;
    this.busy = true;
    const code = Array.from({ length: 5 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[(Math.random() * 31) | 0]).join('');
    try { await this.enter(code, true); } finally { this.busy = false; }
  }
  async join(code: string) {
    if (!this.lobby || this.busy) return;
    this.busy = true;
    try { await this.enter(code, false); } finally { this.busy = false; }
  }
  private async enter(code: string, host: boolean) {
    this.msg = '';
    let r: RRoom;
    try { r = await this.lobby!.join(this.kind.key + '-' + code); } catch { this.msg = 'Não deu para entrar nessa sala.'; this.onChange(); return; }
    this.room = r; this.code = code; this.isHost = host; this.state = 'room';
    this.lastR = -1; this.hostSeen = performance.now(); this.everHost = false; this.round = 0; this.hc = null;
    this.offRoom = r.onPeers(() => this.tick(), () => { /* idem */ });
    this.publish();
    this.onChange();
  }
  leave() {
    if (this.room) { this.offRoom?.(); void this.room.leave?.(); }
    this.room = null; this.offRoom = null; this.isHost = false; this.inMatch = false; this.hc = null;
    if (this.state === 'room') this.state = 'lobby';
    void this.lobby?.presence({ sala: null }).catch(() => {});
    this.onChange();
  }

  /** O que cada um mostra: nome e herói na sala; o anfitrião anuncia a sala na sala geral. */
  publish() {
    if (this.room) {
      const host = this.isHost ? this.hostCfg() : null;
      void this.room.presence({ nm: this.name, hr: this.kind.tag(), host }).catch(() => {});
    }
    if (this.lobby && this.isHost && this.room) {
      const m = MAPS.find((x) => x.id === this.kind.rules().map)?.name ?? '';
      void this.lobby.presence({ sala: { c: this.code, n: this.name, m, k: this.players().length || 1, o: !this.inMatch, g: this.kind.key } satisfies Sala }).catch(() => {});
    }
  }
  private hostCfg(): HostCfg {
    if (this.hc && this.inMatch) return this.hc;
    return { r: this.round, phase: 'wait', ...this.kind.rules(), bots: this.bots, seed: 0, ids: [], teams: {} };
  }
  /** a configuração que o anfitrião mostra agora (para os outros verem mapa e regras) */
  shown(): HostCfg | null {
    if (this.isHost) return this.hostCfg();
    const h = this.hostPeer()?.presence?.host as HostCfg | undefined;
    return h && typeof h.r === 'number' ? h : null;
  }

  /** Anfitrião: começa a luta com quem está na sala. */
  start(): string {
    if (!this.isHost || !this.room || this.inMatch) return '';
    const max = this.kind.max;
    const ps = this.players().slice(0, max);
    const ids = [this.me(), ...ps.filter((p) => !p.me).map((p) => p.peer)].filter(Boolean).slice(0, max);
    const bots = Math.min(this.bots, max - ids.length);
    if (ids.length + bots < 2) return 'Chame alguém ou ponha bots na luta.';
    const c = this.kind.rules();
    const teams: Record<string, number> = {};
    if (this.kind.teamMode(c.mode)) {
      const n = [0, 0];
      ids.forEach((p, i) => { teams[p + '.h'] = i % 2; n[i % 2]++; });
      for (let i = 0; i < bots; i++) { const t = n[0] <= n[1] ? 0 : 1; teams[`${ids[0]}.b${i}`] = t; n[t]++; }
    }
    this.round++;
    this.seed = 7 + ((Math.random() * 9000) | 0) + 1;
    this.hc = { r: this.round, phase: 'play', ...c, bots, seed: this.seed, ids, teams };
    this.lastR = this.round;
    this.begin(this.hc);
    return '';
  }
  private begin(hc: HostCfg) {
    this.inMatch = true;
    this.publish();
    this.onStart(hc);
  }
  /** Voltou da luta para a sala. */
  matchOver() {
    if (!this.inMatch) return;
    this.inMatch = false; this.hc = null;
    void this.room?.presence({ g: null, m: null }).catch(() => {});
    this.publish();
    this.onChange();
  }

  private tick() {
    if (this.state === 'room' && this.room) {
      if (!this.isHost) {
        const hp = this.hostPeer();
        const h = hp?.presence?.host as HostCfg | undefined;
        if (hp) { this.hostSeen = performance.now(); this.everHost = true; }
        // a ligação direta leva alguns segundos para achar o anfitrião; depois de achado, 5 s sem ele é saída
        else if (performance.now() - this.hostSeen > (this.everHost ? 5000 : 30000)) {
          const was = this.everHost;
          this.leave(); this.msg = was ? 'A sala fechou: o anfitrião saiu.' : 'Não achei essa sala. Confira o código ou peça para o anfitrião criar de novo.'; this.onChange(); return;
        }
        if (h && typeof h.r === 'number') {
          // quem chega com a luta rolando espera a próxima
          if (this.lastR < 0) this.lastR = h.r;
          else if (h.phase === 'play' && h.r > this.lastR && !this.inMatch) {
            this.lastR = h.r;
            if (Array.isArray(h.ids) && h.ids.includes(this.me())) this.begin(h);
          }
        }
      } else if (!this.inMatch) this.publish();
    }
    if (!this.inMatch) this.onChange();
  }
}
