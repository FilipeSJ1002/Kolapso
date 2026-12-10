// Sala ao vivo: quem está com o jogo aberto agora. Dentro do Claude usa a sala dele (presença de cada
// um, até 4 KiB). Fora dele (site, arquivo baixado), os navegadores se ligam direto uns aos outros
// (p2p.ts). Com ?netmock, uma sala de mentira entre abas do mesmo navegador, só para testar.
import { within } from '../store';

export interface RPeer { peer: string; isMe: boolean; sameTab: boolean; presence: Readonly<Record<string, any>>; updatedAt: number }
export interface RChange { peers: readonly RPeer[]; joined: readonly RPeer[]; left: readonly RPeer[] }
export interface RRoom {
  readonly name?: string;
  presence(patch: Record<string, any>): Promise<void>;
  peers(): readonly RPeer[];
  onPeers(fn: (c: RChange) => void, onError?: (e: { code: string }) => void): () => void;
  connected(): boolean;
  leave?(): Promise<void>;
}
export interface RLobby extends RRoom { join(name: string): Promise<RRoom>; readonly direct?: boolean }

let roomP: Promise<RLobby | null> | null = null;
export function getRoom(): Promise<RLobby | null> {
  roomP ??= (async () => {
    if (new URLSearchParams(location.search).has('netmock')) return wireLobby(bcWire, 3500);
    const c = (window as any).claude;
    if (c && typeof c.use === 'function') {
      try { return (await within(c.use('room') as Promise<RLobby | null>, 20000)) ?? null; } catch { return null; }
    }
    // fora do Claude: conexão direta entre navegadores (o código só carrega quando alguém abre o online)
    try { const p = await import('./p2p'); return Object.assign(wireLobby(p.p2pWire, 9000), { direct: true }); } catch { return null; }
  })();
  return roomP;
}

// ---------------- sala sobre um fio qualquer ----------------
/** Um canal entre os jogadores de uma sala: manda e recebe mensagens e avisa quem chegou e quem saiu. */
export interface Wire {
  send(m: any, to?: string): void;
  listen(h: { msg(m: any, from: string): void; join(from: string): void; leave(from: string): void }): void;
  close(): void;
}

const myPeer = Math.random().toString(36).slice(2, 10);
/**
 * Presença por cima de um fio: cada um manda só o que mudou (~30 vezes por segundo, no máximo), o
 * retrato inteiro a quem chega e, quando fica quieto, a cada segundo (para os outros saberem que
 * ainda está aí). Quem some por `stale` ms sai da lista.
 */
function wireRoom(name: string, w: Wire, stale: number): RRoom {
  let mine: Record<string, any> = {};
  let sent: Record<string, string> = {};
  const others = new Map<string, { presence: Readonly<Record<string, any>>; updatedAt: number; seen: number }>();
  const via = new Map<string, string>();
  const fns = new Set<(c: RChange) => void>();
  let snap: readonly RPeer[] = [];
  let left = false, sendT = 0, lastSend = 0;
  const build = () => {
    const me: RPeer = { peer: myPeer, isMe: true, sameTab: true, presence: Object.freeze({ ...mine }), updatedAt: Date.now() };
    snap = Object.freeze([me, ...[...others].map(([peer, o]) => ({ peer, isMe: false, sameTab: false, presence: o.presence, updatedAt: o.updatedAt }))]);
  };
  const fire = (joined: RPeer[] = [], gone: RPeer[] = []) => { build(); for (const f of fns) f({ peers: snap, joined, left: gone }); };
  const drop = (p: string) => { if (others.delete(p)) fire([], [{ peer: p } as RPeer]); };
  const full = (to?: string) => {
    if (left) return;
    w.send({ t: 'p', peer: myPeer, f: 1, d: mine }, to);
    if (!to) { sent = {}; for (const k in mine) sent[k] = JSON.stringify(mine[k]); lastSend = Date.now(); }
  };
  const flush = () => {
    sendT = 0;
    if (left) return;
    const d: Record<string, any> = {};
    let n = 0;
    for (const k in mine) { const j = JSON.stringify(mine[k]); if (sent[k] !== j) { d[k] = mine[k]; sent[k] = j; n++; } }
    for (const k in sent) if (!(k in mine)) { d[k] = null; delete sent[k]; n++; }
    if (n) { w.send({ t: 'p', peer: myPeer, d }); lastSend = Date.now(); }
  };
  w.listen({
    msg(m, from) {
      if (left || !m || typeof m.peer !== 'string' || m.peer === myPeer) return;
      if (m.t === 'bye') { drop(m.peer); return; }
      if (m.t !== 'p' || !m.d || typeof m.d !== 'object') return;
      via.set(from, m.peer);
      const o = others.get(m.peer);
      const base: Record<string, any> = m.f || !o ? {} : { ...o.presence };
      for (const k in m.d) { if (m.d[k] === null) delete base[k]; else base[k] = m.d[k]; }
      const now = Date.now();
      others.set(m.peer, { presence: Object.freeze(base), updatedAt: now, seen: now });
      fire(o ? [] : [{ peer: m.peer } as RPeer]);
    },
    join(from) { full(from); },
    leave(from) { const p = via.get(from); via.delete(from); if (p) drop(p); },
  });
  const hb = setInterval(() => {
    const now = Date.now();
    if (now - lastSend > 900) full();
    for (const [p, o] of others) if (now - o.seen > stale) drop(p);
  }, 1000);
  const bye = () => { if (!left) w.send({ t: 'bye', peer: myPeer }); };
  addEventListener('pagehide', bye);
  build();
  return {
    name,
    async presence(patch) {
      for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
      if (JSON.stringify(mine).length > 4096) throw new Error('invalid_argument');
      build();
      if (!sendT) sendT = window.setTimeout(flush, 33);
    },
    peers: () => snap,
    onPeers(fn) { fns.add(fn); queueMicrotask(() => fn({ peers: snap, joined: snap.slice(), left: [] })); return () => fns.delete(fn); },
    connected: () => !left,
    async leave() {
      if (left) return;
      bye(); left = true; clearInterval(hb); removeEventListener('pagehide', bye); fns.clear();
      w.close();
    },
  };
}
function wireLobby(mk: (name: string) => Wire, stale: number): RLobby {
  const lobby = wireRoom('lobby', mk('lobby'), stale);
  const rooms = new Map<string, RRoom>();
  return Object.assign(lobby, {
    async join(name: string) {
      const r = rooms.get(name);
      if (r && r.connected()) return r;
      const n = wireRoom('r-' + name, mk('r-' + name), stale); rooms.set(name, n); return n;
    },
  }) as RLobby;
}

// ---------------- fio de mentira (testes): abas do mesmo navegador ----------------
function bcWire(name: string): Wire {
  const ch = new BroadcastChannel('kolapso-mock-' + name);
  return {
    send(m, to) { ch.postMessage({ from: myPeer, to, m }); },
    listen(h) {
      ch.onmessage = (ev) => {
        const x = ev.data;
        if (!x || x.from === myPeer || (x.to && x.to !== myPeer)) return;
        if (x.k === 'hello') { h.join(x.from); ch.postMessage({ from: myPeer, to: x.from, k: 'hi' }); return; }
        if (x.k === 'hi') { h.join(x.from); return; }
        if (x.k === 'bye') { h.leave(x.from); return; }
        h.msg(x.m, x.from);
      };
      ch.postMessage({ from: myPeer, k: 'hello' });
    },
    close() { ch.postMessage({ from: myPeer, k: 'bye' }); ch.close(); },
  };
}
