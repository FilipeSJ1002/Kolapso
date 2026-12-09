// Online dos Titãs: cada jogador é dono do próprio herói (e o anfitrião, dos bots). O estado de cada um
// vai na presença da sala; os heróis dos outros são marionetes que repetem os comandos do dono
// (então quebram a cidade aqui também), corrigidas para a posição dele. Golpe dado em herói alheio vira
// um aviso numa fila curta; quem apanha é quem desconta a própria vida.
import * as THREE from 'three';
import type { RRoom, RPeer } from '../net/room';
import type { Hero } from './hero';
import { heroById } from './heroes';

/** Configuração da luta que o anfitrião publica. */
export interface HostCfg { r: number; phase: 'wait' | 'play'; map: string; mode: string; lives: number; diff: number; limit: number; time: number; bots: number; seed: number; ids: string[]; teams: Record<string, number> }

interface Snap {
  hero: string; team: number; name: string;
  p: THREE.Vector3; v: THREE.Vector3; yaw: number; pitch: number; aim: THREE.Vector3;
  vigor: number; alive: boolean; flying: boolean; launched: boolean;
  bits: number; mx: number; mz: number; lives: number; uses: number[]; deathsBy: string[];
  at: number;
}
interface Seen { uses: number[]; gone: number }

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const HOW = ['soco', 'raio', 'fogo', 'pedra', 'estrondo', 'pisão', 'rajada', 'investida', 'erupção', 'tremor'];

export interface NetHooks {
  heroes(): Hero[];
  makeRemote(id: string, s: { hero: string; team: number; name: string }): Hero;
  removeRemote(h: Hero): void;
  spawnAt(h: Hero, x: number, y: number, z: number, yaw: number): void;
}

export class NetLink {
  me = '';
  /** fila de golpes dados em heróis alheios */
  private ev: { s: number; t: number; d: any[] }[] = [];
  private seq = 0;
  private lastSeq = new Map<string, number>();
  private snaps = new Map<string, Snap>();
  private seen = new Map<string, Seen>();
  private sendT = 0;
  /** golpes recebidos para aplicar (vítima, atacante, ...) */
  inbox: { v: string; b: string; dmg: number; dir: THREE.Vector3; kb: number; kind: number; at: THREE.Vector3; how: string }[] = [];

  constructor(public room: RRoom, public hc: HostCfg, public isHost: boolean, public myName: string) {
    this.me = room.peers().find((p) => p.sameTab)?.peer ?? 'eu';
  }

  teamOf(id: string) {
    const t = this.hc.teams[id];
    if (t != null) return t;
    // todos contra todos: cada um no seu
    let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
    return 10 + (Math.abs(h) % 9000);
  }
  /** quantos heróis a luta deve ter (para não acabar antes de todos chegarem) */
  get expected() { return this.hc.ids.length + this.hc.bots; }

  hitEvent(v: Hero, by: Hero | null, dmg: number, dir: THREE.Vector3, kb: number, kind: number, at: THREE.Vector3, how: string) {
    const hi = Math.max(0, HOW.indexOf(how));
    this.ev.push({ s: ++this.seq, t: performance.now(), d: [this.seq, v.netId, by?.netId ?? '', r2(dmg), r3(dir.x), r3(dir.y), r3(dir.z), r2(kb), kind, r2(at.x), r2(at.y), r2(at.z), hi] });
  }

  private state(h: Hero) {
    const I = h.in, a = h.aimAt ?? h.pos;
    const bits = (I.up ? 1 : 0) | (I.down ? 2 : 0) | (I.boost ? 4 : 0) | (I.punch ? 8 : 0) | (I.power ? 16 : 0);
    const fl = (h.alive ? 1 : 0) | (h.flying ? 2 : 0) | (h.launched ? 4 : 0);
    return [h.netId, h.def.id, h.team, h.name, r2(h.pos.x), r2(h.pos.y), r2(h.pos.z), r2(h.vel.x), r2(h.vel.y), r2(h.vel.z), r3(h.yaw), r3(h.pitch), r2(a.x), r2(a.y), r2(a.z),
      Math.round(h.vigor * 10) / 10, fl, bits, r2(I.mx), r2(I.mz), h.lives, h.uses[0], h.uses[1], h.uses[2], h.deathsBy.join(',')];
  }

  /** Manda o meu lado (~20 vezes por segundo). */
  send(dt: number) {
    this.sendT -= dt;
    if (this.sendT > 0) return;
    this.sendT = 0.05;
    const now = performance.now();
    this.ev = this.ev.filter((e) => now - e.t < 1500).slice(-40);
    const mine = this.hooks.heroes().filter((h) => !h.remote).map((h) => this.state(h));
    let g = { r: this.hc.r, s: mine, e: this.ev.map((e) => e.d) };
    while (JSON.stringify(g).length > 3300 && g.e.length) { this.ev.shift(); g = { ...g, e: this.ev.map((e) => e.d) }; }
    void this.room.presence({ g }).catch(() => { /* sala caiu: segue sozinho */ });
  }

  hooks!: NetHooks;

  /** Lê a sala: cria/remove marionetes, guarda o estado de cada uma e os golpes novos. */
  receive() {
    const now = performance.now();
    const live = new Set<string>();
    for (const p of this.room.peers() as readonly RPeer[]) {
      if (p.sameTab) continue;
      const g = p.presence?.g as any;
      if (!g || g.r !== this.hc.r || !Array.isArray(g.s)) continue;
      for (const a of g.s) {
        if (!Array.isArray(a) || a.length < 25 || typeof a[0] !== 'string') continue;
        const id = a[0] as string;
        if (!id.startsWith(p.peer)) continue; // ninguém fala por herói alheio
        live.add(id);
        let s = this.snaps.get(id);
        if (!s) { s = { p: new THREE.Vector3(), v: new THREE.Vector3(), aim: new THREE.Vector3() } as Snap; this.snaps.set(id, s); }
        const num = (i: number) => (typeof a[i] === 'number' && isFinite(a[i]) ? a[i] : 0);
        s.hero = heroById(String(a[1])).id; s.team = num(2); s.name = String(a[3]).slice(0, 24);
        s.p.set(num(4), num(5), num(6)); s.v.set(num(7), num(8), num(9)); s.yaw = num(10); s.pitch = num(11); s.aim.set(num(12), num(13), num(14));
        s.vigor = num(15); const fl = num(16); s.alive = !!(fl & 1); s.flying = !!(fl & 2); s.launched = !!(fl & 4);
        s.bits = num(17); s.mx = num(18); s.mz = num(19); s.lives = num(20); s.uses = [num(21), num(22), num(23)];
        s.deathsBy = typeof a[23 + 1] === 'string' && a[24] ? a[24].split(',').slice(0, 50) : [];
        s.at = p.updatedAt ? now - (Date.now() - p.updatedAt) : now;
      }
      // golpes novos deste jogador
      if (Array.isArray(g.e)) {
        const last = this.lastSeq.get(p.peer) ?? 0;
        let top = last;
        for (const e of g.e) {
          if (!Array.isArray(e) || typeof e[0] !== 'number' || e[0] <= last) continue;
          top = Math.max(top, e[0]);
          const n = (i: number) => (typeof e[i] === 'number' && isFinite(e[i]) ? e[i] : 0);
          const dmg = Math.min(80, Math.max(0, n(3)));
          this.inbox.push({ v: String(e[1]), b: String(e[2]), dmg, dir: new THREE.Vector3(n(4), n(5), n(6)).normalize(), kb: Math.min(160, Math.max(0, n(7))), kind: Math.max(0, Math.min(2, n(8) | 0)), at: new THREE.Vector3(n(9), n(10), n(11)), how: HOW[n(12) | 0] ?? 'soco' });
        }
        this.lastSeq.set(p.peer, top);
      }
    }
    // marionetes novas e as que sumiram
    const heroes = this.hooks.heroes();
    for (const id of live) if (!heroes.some((h) => h.netId === id)) {
      const s = this.snaps.get(id)!;
      const h = this.hooks.makeRemote(id, s);
      this.seen.set(id, { uses: s.uses.slice(), gone: 0 });
      this.hooks.spawnAt(h, s.p.x, s.p.y, s.p.z, s.yaw);
      if (!s.alive) h.body.group.visible = false;
    }
    for (const h of heroes) if (h.remote) {
      const sn = this.seen.get(h.netId);
      if (!sn) continue;
      if (live.has(h.netId)) sn.gone = 0;
      else if ((sn.gone += 1) > 90) { this.snaps.delete(h.netId); this.seen.delete(h.netId); this.hooks.removeRemote(h); }
    }
  }

  /** Antes do passo: comandos do dono na marionete. */
  drive(h: Hero) {
    const s = this.snaps.get(h.netId), sn = this.seen.get(h.netId);
    if (!s || !sn) return;
    const I = h.in;
    I.mx = s.mx; I.mz = s.mz; I.up = !!(s.bits & 1); I.down = !!(s.bits & 2); I.boost = !!(s.bits & 4); I.punch = !!(s.bits & 8);
    I.power = h.def.id === 'aurora' ? !!(s.bits & 16) : false;
    I.jump = false; I.fly = false;
    I.special = false; I.dash = false;
    if (s.uses[0] > sn.uses[0] && h.def.id !== 'aurora') { I.power = true; h.cdPower = 0; }
    if (s.uses[1] > sn.uses[1]) { I.special = true; h.cdSpecial = 0; }
    if (s.uses[2] > sn.uses[2]) { I.dash = true; h.cdDash = 0; }
    sn.uses = s.uses.slice();
    h.yaw = s.yaw; h.pitch = s.pitch; (h.aimAt ??= new THREE.Vector3()).copy(s.aim);
    h.flying = s.flying; if (s.launched && !h.launched) { h.launched = true; h.launchT = 0; }
    h.vigor = s.vigor; h.stun = 0;
    // vida e morte: o dono manda
    if (!s.alive && h.alive) h.die(this.hooks.heroes().find((x) => x.netId === s.deathsBy[s.deathsBy.length - 1]) ?? null);
    else if (s.alive && !h.alive) { this.hooks.spawnAt(h, s.p.x, s.p.y, s.p.z, s.yaw); h.body.group.visible = true; }
    h.deathsBy = s.deathsBy; h.lives = s.lives;
  }

  /** Depois do passo: puxa a marionete para onde o dono diz que ela está. */
  correct(h: Hero, dt: number) {
    const s = this.snaps.get(h.netId);
    if (!s || !h.alive) return;
    const age = Math.min(0.3, Math.max(0, (performance.now() - s.at) / 1000));
    const tx = s.p.x + s.v.x * age, ty = s.p.y + s.v.y * age, tz = s.p.z + s.v.z * age;
    const d = Math.hypot(h.pos.x - tx, h.pos.y - ty, h.pos.z - tz);
    if (d > 12 * h.sc) h.pos.set(tx, ty, tz);
    else { const k = 1 - Math.exp(-dt * 10); h.pos.x += (tx - h.pos.x) * k; h.pos.y += (ty - h.pos.y) * k; h.pos.z += (tz - h.pos.z) * k; }
    h.vel.lerp(s.v, 1 - Math.exp(-dt * 8));
  }

  /** Placar: nocautes contados pelas quedas que cada um declara. */
  tally(heroes: Hero[]) {
    for (const h of heroes) h.kills = 0;
    for (const v of heroes) for (const k of v.deathsBy) { const by = heroes.find((x) => x.netId === k); if (by && by !== v) by.kills++; }
    for (const h of heroes) h.deaths = h.deathsBy.length;
  }
}
