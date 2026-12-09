// Sala ao vivo: quem está com o jogo aberto agora. Usa a sala do Claude (presença de cada um,
// ~30 vezes por segundo, até 4 KiB); fora dele não há online. Com ?netmock, uma sala de mentira entre
// abas do mesmo navegador (BroadcastChannel), só para testar.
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
export interface RLobby extends RRoom { join(name: string): Promise<RRoom> }

let roomP: Promise<RLobby | null> | null = null;
export function getRoom(): Promise<RLobby | null> {
  roomP ??= (async () => {
    if (new URLSearchParams(location.search).has('netmock')) return mockLobby();
    const c = (window as any).claude;
    if (!c || typeof c.use !== 'function') return null;
    try { return (await within(c.use('room') as Promise<RLobby | null>, 20000)) ?? null; } catch { return null; }
  })();
  return roomP;
}

// ---------------- sala de mentira (testes) ----------------
const myPeer = Math.random().toString(36).slice(2, 10);
function mockRoom(name: string): RRoom & { join?: (n: string) => Promise<RRoom> } {
  const ch = new BroadcastChannel('farelo-mock-' + name);
  let mine: Record<string, any> = {};
  const others = new Map<string, { presence: Record<string, any>; updatedAt: number; seen: number }>();
  const fns = new Set<(c: RChange) => void>();
  let snap: readonly RPeer[] = [];
  let left = false;
  const build = () => {
    const me: RPeer = { peer: myPeer, isMe: true, sameTab: true, presence: Object.freeze({ ...mine }), updatedAt: Date.now() };
    snap = Object.freeze([me, ...[...others].map(([peer, o]) => ({ peer, isMe: false, sameTab: false, presence: o.presence, updatedAt: o.updatedAt }))]);
  };
  const fire = (joined: RPeer[] = [], gone: RPeer[] = []) => { build(); for (const f of fns) f({ peers: snap, joined, left: gone }); };
  let sendT = 0;
  const send = () => { if (!left) ch.postMessage({ t: 'p', peer: myPeer, presence: mine }); };
  ch.onmessage = (ev) => {
    const m = ev.data;
    if (!m || m.peer === myPeer || left) return;
    if (m.t === 'hello') { send(); return; }
    if (m.t === 'bye') { if (others.delete(m.peer)) fire([], [{ peer: m.peer } as RPeer]); return; }
    const isNew = !others.has(m.peer);
    others.set(m.peer, { presence: Object.freeze({ ...m.presence }), updatedAt: Date.now(), seen: Date.now() });
    fire(isNew ? [{ peer: m.peer } as RPeer] : []);
  };
  const hb = setInterval(() => {
    send();
    const now = Date.now();
    for (const [p, o] of others) if (now - o.seen > 3500) { others.delete(p); fire([], [{ peer: p } as RPeer]); }
  }, 1000);
  addEventListener('beforeunload', () => ch.postMessage({ t: 'bye', peer: myPeer }));
  ch.postMessage({ t: 'hello', peer: myPeer });
  build();
  return {
    name,
    async presence(patch) {
      for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
      if (JSON.stringify(mine).length > 4096) throw new Error('invalid_argument');
      build();
      // agrupa como a sala real (~30 por segundo)
      if (!sendT) sendT = window.setTimeout(() => { sendT = 0; send(); }, 33);
    },
    peers: () => snap,
    onPeers(fn) { fns.add(fn); queueMicrotask(() => fn({ peers: snap, joined: snap.slice(), left: [] })); return () => fns.delete(fn); },
    connected: () => !left,
    async leave() { left = true; ch.postMessage({ t: 'bye', peer: myPeer }); clearInterval(hb); ch.close(); fns.clear(); },
  };
}
function mockLobby(): RLobby {
  const lobby = mockRoom('lobby');
  const rooms = new Map<string, RRoom>();
  return Object.assign(lobby, {
    async join(name: string) {
      const r = rooms.get(name);
      if (r && r.connected()) return r;
      const n = mockRoom('r-' + name); rooms.set(name, n); return n;
    },
  }) as RLobby;
}
