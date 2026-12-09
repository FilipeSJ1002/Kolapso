// Guarda as coisinhas da pessoa (conquistas, desafio do dia) no navegador e,
// quando o jogo roda como artefato com login, também na nuvem dela
// (data/users/<id>/prefs, que só ela enxerga) — assim vale em qualquer aparelho.

type Json = any;
const LKEY = 'farelo-prefs';

/** Espera uma promessa por até `ms`; depois desiste (null). */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((res) => {
    const t = setTimeout(() => res(null), ms);
    p.then((v) => { clearTimeout(t); res(v); }, () => { clearTimeout(t); res(null); });
  });
}

export interface Cloud { db: any; uid: string; user: any }
let cloudP: Promise<Cloud | null> | null = null;

/** Banco do artefato + id da pessoa, ou null (fora do Claude, sem login, sem permissão). */
export function cloud(): Promise<Cloud | null> {
  if (!cloudP) cloudP = (async () => {
    const c = (window as any).claude;
    if (!c || typeof c.use !== 'function') return null;
    try {
      const [db, user]: any[] = await Promise.all([within(c.use('db'), 12000), within(c.use('user'), 12000)]);
      if (!db || !user) return null;
      const uid = await within(user.id() as Promise<string | null>, 8000);
      if (!uid || typeof uid !== 'string') return null;
      return { db, uid, user };
    } catch { return null; }
  })();
  return cloudP;
}

export class Store {
  data: Record<string, Json> = {};
  /** Chamado quando chegam os dados da nuvem (para cada módulo juntar com os locais). */
  merge: ((remote: Record<string, Json>) => void)[] = [];
  private ref: any = null;
  private writing = false;
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private broken = false;

  constructor() {
    try {
      const raw = localStorage.getItem(LKEY);
      if (raw) this.data = JSON.parse(raw) || {};
      // conquistas antigas (antes deste arquivo existir)
      const old = localStorage.getItem('farelo-conquistas');
      if (old && !this.data.conquistas) this.data.conquistas = JSON.parse(old);
    } catch { /* sem armazenamento: tudo bem */ }
  }

  get<T = Json>(k: string): T | undefined { return this.data[k]; }

  set(k: string, v: Json) {
    this.data[k] = v;
    try { localStorage.setItem(LKEY, JSON.stringify(this.data)); } catch { /* ignora */ }
    this.schedule();
  }

  async connect() {
    const c = await cloud();
    if (!c) return;
    try {
      this.ref = c.db.doc(`data/users/${c.uid}/prefs`);
      const snap = await within(this.ref.get() as Promise<any>, 10000);
      if (snap && snap.exists) {
        const remote = snap.data() || {};
        for (const m of this.merge) m(remote);
      }
      this.schedule();
    } catch { this.ref = null; }
  }

  /** Junta várias mudanças numa escrita só (uma por vez, só quando mudou). */
  private schedule() {
    if (!this.ref || this.broken) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 2500);
  }

  private async flush() {
    this.timer = null;
    if (!this.ref) return;
    if (this.writing) { this.pending = true; return; }
    this.writing = true;
    try {
      await this.ref.set(JSON.parse(JSON.stringify(this.data)));
    } catch (e: any) {
      if (e?.code === 'invalid_argument' || e?.code === 'revoked' || e?.code === 'not_granted') this.broken = true;
    }
    this.writing = false;
    if (this.pending) { this.pending = false; this.schedule(); }
  }
}

export const store = new Store();
