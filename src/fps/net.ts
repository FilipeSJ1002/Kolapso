// Combate online: cada jogador é dono do próprio soldado (o anfitrião, dos bots). O estado vai na presença da
// sala; os soldados dos outros são marionetes que repetem postura, mira, troca de arma, tiros e granadas.
// Tiro que acerta soldado alheio vira um aviso com o ponto exato no corpo (o mesmo túnel de voxels sai nos
// dois lados); quem levou é quem decide se morreu. Granada: cada um sofre a que vê explodir perto de si.
import * as THREE from 'three';
import type { RRoom, RPeer } from '../net/room';
import type { HostCfg } from '../titan/net';
import type { Soldier, Loadout } from './soldier';
import type { Look, BodyHit } from './body';
import { gunById } from './guns';

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const LOOK_K: (keyof Look)[] = ['skin', 'hair', 'top', 'pants', 'camo', 'vest', 'armor', 'gear', 'helmet', 'helmetCol', 'mask', 'maskCol'];
const HOWS = ['tiro', 'cabeça', 'coração', 'coluna', 'sangue', 'tronco', 'granada', 'queda', '?'];

export interface Meta { name: string; bot: boolean; look: Look; lo: Loadout }
interface Snap {
  team: number; p: THREE.Vector3; v: THREE.Vector3; yaw: number; pitch: number;
  alive: boolean; bits: number; mx: number; mz: number; lean: number; cur: number; shots: number; nades: number;
  deathsBy: string[]; how: string; at: number;
}
export interface ShotIn { v: string; b: string; hit: BodyHit; d: THREE.Vector3; E: number; r0: number }

export interface FpsHooks {
  soldiers(): Soldier[];
  makeRemote(id: string, m: Meta, team: number): Soldier;
  removeRemote(s: Soldier): void;
  respawnAt(s: Soldier, x: number, y: number, z: number, yaw: number): void;
  killRemote(s: Soldier, by: Soldier | null, how: string): void;
  fire(s: Soldier): void;
}

export class FpsLink {
  me: string;
  hooks!: FpsHooks;
  inbox: ShotIn[] = [];
  private ev: { t: number; d: any[] }[] = [];
  private seq = 0;
  private lastSeq = new Map<string, number>();
  private snaps = new Map<string, Snap>();
  private metas = new Map<string, Meta>();
  private seen = new Map<string, { shots: number; nades: number; gone: number }>();
  private sendT = 0; private metaT = 0;

  constructor(public room: RRoom, public hc: HostCfg, public isHost: boolean, public myName: string) {
    this.me = room.peers().find((p) => p.sameTab)?.peer ?? 'eu';
  }
  get tdm() { return this.hc.mode === 'tdm'; }
  /** time de um soldado: equipes do anfitrião; todos contra todos: jogadores 0, bots 2 */
  teamOf(id: string) { return this.tdm ? (this.hc.teams[id] ?? 0) : id.includes('.b') ? 2 : 0; }
  /** quem derrubou quem, curtinho: jogador k → k, bot i → 100 + i */
  private code(id: string) {
    if (!id) return -1;
    const j = id.lastIndexOf('.'), peer = id.slice(0, j), suf = id.slice(j + 1);
    if (suf[0] === 'b') return 100 + ((+suf.slice(1)) | 0);
    return this.hc.ids.indexOf(peer);
  }
  private decode(c: number) {
    if (!(c >= 0)) return '';
    if (c >= 100) return `${this.hc.ids[0]}.b${c - 100}`;
    return this.hc.ids[c] ? `${this.hc.ids[c]}.h` : '';
  }
  get expected() { return this.hc.ids.length + this.hc.bots; }

  shot(v: Soldier, by: Soldier, h: BodyHit, d: THREE.Vector3, E: number, r0: number) {
    this.ev.push({ t: performance.now(), d: [++this.seq, v.netId, by.netId, h.part, r3(h.t), h.cell, r3(h.ox), r3(h.oy), r3(h.oz), r3(h.dx), r3(h.dy), r3(h.dz), r3(d.x), r3(d.y), r3(d.z), r2(E), r2(r0)] });
  }

  private state(s: Soldier) {
    const I = s.in, m = s.mover;
    const bits = (I.crouch ? 1 : 0) | (I.aim ? 2 : 0) | (I.sprint ? 4 : 0) | (I.heal ? 8 : 0) | (s.reloadT >= 0 ? 16 : 0) | (s.alive ? 32 : 0);
    const hi = HOWS.indexOf(s.lastHow);
    return [s.netId, s.team, r2(m.pos.x), r2(m.pos.y), r2(m.pos.z), r2(m.vel.x), r2(m.vel.y), r2(m.vel.z), r3(s.yaw), r3(s.pitch), bits, r2(I.mx), r2(I.mz), r2(I.lean), s.cur, s.shots, s.nades, s.deathsBy.map((k) => this.code(k)).join(','), hi < 0 ? 0 : hi];
  }
  private meta(s: Soldier) { return [s.name.slice(0, 16), s.bot ? 1 : 0, ...LOOK_K.map((k) => s.look[k] ?? 0), s.loadout.primary, s.loadout.secondary, s.loadout.color]; }

  send(dt: number) {
    this.sendT -= dt; this.metaT -= dt;
    if (this.sendT > 0) return;
    this.sendT = 0.05;
    const mine = this.hooks.soldiers().filter((s) => !s.remote);
    // quem é cada um (nome, roupa, armas): de vez em quando, a sala guarda
    if (this.metaT <= 0) {
      this.metaT = 2;
      const m: Record<string, any[]> = {};
      for (const s of mine) m[s.netId] = this.meta(s);
      void this.room.presence({ m: { r: this.hc.r, l: m } }).catch(() => {});
    }
    const now = performance.now();
    this.ev = this.ev.filter((e) => now - e.t < 1000).slice(-24);
    let g = { r: this.hc.r, s: mine.map((s) => this.state(s)), e: this.ev.map((e) => e.d) };
    while (JSON.stringify(g).length > 2600 && this.ev.length) { this.ev.shift(); g = { ...g, e: this.ev.map((e) => e.d) }; }
    void this.room.presence({ g }).catch(() => {});
  }

  receive() {
    const now = performance.now();
    const live = new Set<string>();
    const n = (a: any[], i: number) => (typeof a[i] === 'number' && isFinite(a[i]) ? a[i] : 0);
    for (const p of this.room.peers() as readonly RPeer[]) {
      if (p.sameTab) continue;
      const mm = p.presence?.m as any;
      if (mm && mm.r === this.hc.r && mm.l && typeof mm.l === 'object') {
        for (const id of Object.keys(mm.l).slice(0, 12)) {
          const a = mm.l[id];
          if (!id.startsWith(p.peer) || !Array.isArray(a)) continue;
          const old = this.metas.get(id);
          if (old) {
            // trocou de armas no meio da partida
            const o2 = 2 + LOOK_K.length, lo = { primary: gunById(String(a[o2])).id, secondary: gunById(String(a[o2 + 1])).id, color: n(a, o2 + 2) | 0 };
            if (lo.primary !== old.lo.primary || lo.secondary !== old.lo.secondary || lo.color !== old.lo.color) {
              old.lo = lo;
              this.hooks.soldiers().find((s) => s.netId === id)?.equip(lo);
            }
            continue;
          }
          const look = {} as Look;
          LOOK_K.forEach((k, i) => { (look as any)[k] = n(a, 2 + i); });
          const o = 2 + LOOK_K.length;
          this.metas.set(id, { name: String(a[0] ?? '').slice(0, 16) || 'Soldado', bot: !!a[1], look, lo: { primary: gunById(String(a[o])).id, secondary: gunById(String(a[o + 1])).id, color: n(a, o + 2) | 0 } });
        }
      }
      const g = p.presence?.g as any;
      if (!g || g.r !== this.hc.r || !Array.isArray(g.s)) continue;
      for (const a of g.s) {
        if (!Array.isArray(a) || a.length < 19 || typeof a[0] !== 'string' || !a[0].startsWith(p.peer)) continue;
        const id = a[0];
        live.add(id);
        let s = this.snaps.get(id);
        if (!s) { s = { p: new THREE.Vector3(), v: new THREE.Vector3() } as Snap; this.snaps.set(id, s); }
        s.team = n(a, 1); s.p.set(n(a, 2), n(a, 3), n(a, 4)); s.v.set(n(a, 5), n(a, 6), n(a, 7)); s.yaw = n(a, 8); s.pitch = n(a, 9);
        s.bits = n(a, 10); s.alive = !!(s.bits & 32); s.mx = n(a, 11); s.mz = n(a, 12); s.lean = n(a, 13); s.cur = n(a, 14) ? 1 : 0;
        s.shots = n(a, 15); s.nades = n(a, 16);
        s.deathsBy = typeof a[17] === 'string' && a[17] ? a[17].split(',').slice(0, 300).map((c: string) => this.decode(+c)) : [];
        s.how = HOWS[n(a, 18) | 0] ?? 'tiro';
        s.at = p.updatedAt ? now - (Date.now() - p.updatedAt) : now;
      }
      if (Array.isArray(g.e)) {
        const last = this.lastSeq.get(p.peer) ?? 0;
        let top = last;
        for (const e of g.e) {
          if (!Array.isArray(e) || e.length < 17 || typeof e[0] !== 'number' || e[0] <= last) continue;
          top = Math.max(top, e[0]);
          if (!String(e[2]).startsWith(p.peer)) continue;
          const part = n(e, 3) | 0;
          if (part < 0 || part > 20) continue;
          const hit: BodyHit = { part, t: n(e, 4), cell: n(e, 5) | 0, ox: n(e, 6), oy: n(e, 7), oz: n(e, 8), dx: n(e, 9), dy: n(e, 10), dz: n(e, 11) };
          this.inbox.push({ v: String(e[1]), b: String(e[2]), hit, d: new THREE.Vector3(n(e, 12), n(e, 13), n(e, 14)).normalize(), E: Math.min(120, Math.max(0, n(e, 15))), r0: Math.min(3, Math.max(0.1, n(e, 16))) });
        }
        this.lastSeq.set(p.peer, top);
      }
    }
    const list = this.hooks.soldiers();
    for (const id of live) if (!list.some((s) => s.netId === id)) {
      const m = this.metas.get(id), sn = this.snaps.get(id)!;
      if (!m) continue; // ainda não sabe quem é
      const s = this.hooks.makeRemote(id, m, sn.team);
      this.seen.set(id, { shots: sn.shots, nades: sn.nades, gone: 0 });
      this.hooks.respawnAt(s, sn.p.x, sn.p.y, sn.p.z, sn.yaw);
    }
    for (const s of list) if (s.remote) {
      const sn = this.seen.get(s.netId);
      if (!sn) continue;
      if (live.has(s.netId)) sn.gone = 0;
      else if (++sn.gone > 90) { this.snaps.delete(s.netId); this.seen.delete(s.netId); this.metas.delete(s.netId); this.hooks.removeRemote(s); }
    }
  }

  /** Antes do passo: a marionete faz o que o dono fez. */
  drive(s: Soldier) {
    const sn = this.snaps.get(s.netId), se = this.seen.get(s.netId);
    if (!sn || !se) return;
    // vida e morte: o dono manda
    if (!sn.alive && s.alive) {
      const k = sn.deathsBy[sn.deathsBy.length - 1];
      this.hooks.killRemote(s, this.hooks.soldiers().find((x) => x.netId === k) ?? null, sn.how);
    } else if (sn.alive && !s.alive) { this.hooks.respawnAt(s, sn.p.x, sn.p.y, sn.p.z, sn.yaw); se.shots = sn.shots; se.nades = sn.nades; }
    s.deathsBy = sn.deathsBy;
    if (!s.alive) return;
    const I = s.in;
    I.mx = sn.mx; I.mz = sn.mz; I.lean = sn.lean;
    I.crouch = !!(sn.bits & 1); I.aim = !!(sn.bits & 2); I.sprint = !!(sn.bits & 4); I.heal = !!(sn.bits & 8);
    I.jump = false; I.fire = false; I.throw = false;
    s.yaw = sn.yaw; s.pitch = sn.pitch;
    if (sn.cur !== s.cur) s.switchTo(sn.cur);
    if (sn.bits & 16 && s.reloadT < 0 && s.switchT <= 0) { s.reloadT = 0; s.reloadDur = s.def.reload; }
    s.aimO.copy(s.rig.eye);
    s.aimD.set(-Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch));
    // tiros que o dono deu desde a última vez (no máximo 4 de uma vez)
    const nf = Math.min(4, sn.shots - se.shots);
    for (let i = 0; i < nf; i++) { s.shots++; this.hooks.fire(s); }
    se.shots = sn.shots;
    if (sn.nades > se.nades && s.throwT < 0) { I.throw = true; s.grenades = Math.max(1, s.grenades); }
    se.nades = sn.nades;
  }

  /** Depois do passo: puxa para onde o dono diz que está. */
  correct(s: Soldier, dt: number) {
    const sn = this.snaps.get(s.netId);
    if (!sn || !s.alive) return;
    const age = Math.min(0.25, Math.max(0, (performance.now() - sn.at) / 1000));
    const m = s.mover;
    const tx = sn.p.x + sn.v.x * age, ty = sn.p.y + sn.v.y * age, tz = sn.p.z + sn.v.z * age;
    const d = Math.hypot(m.pos.x - tx, m.pos.y - ty, m.pos.z - tz);
    if (d > 6) m.pos.set(tx, ty, tz);
    else { const k = 1 - Math.exp(-dt * 12); m.pos.x += (tx - m.pos.x) * k; m.pos.y += (ty - m.pos.y) * k; m.pos.z += (tz - m.pos.z) * k; }
    m.vel.lerp(sn.v, 1 - Math.exp(-dt * 10));
  }

  /** Placar a partir das quedas que cada um declara. */
  tally(list: Soldier[], score: number[]) {
    for (const s of list) s.kills = 0;
    for (const v of list) for (const k of v.deathsBy) {
      const by = list.find((x) => x.netId === k);
      if (!by || by === v) continue;
      if (this.tdm && by.team === v.team) by.kills--; else by.kills++;
    }
    for (const s of list) s.deaths = s.deathsBy.length;
    if (this.tdm) { score[0] = 0; score[1] = 0; for (const s of list) if (s.team === 0 || s.team === 1) score[s.team] += s.kills; score[0] = Math.max(0, score[0]); score[1] = Math.max(0, score[1]); }
  }
}
