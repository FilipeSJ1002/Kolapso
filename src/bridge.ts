// Vigia da ponte vermelha: quando um cabo principal é cortado de lado a lado, ele arrebenta de verdade.
// O corte abre como um zíper para os dois lados (os pedaços chicoteiam para trás e caem), os pendurais
// soltos despencam em lascas e, sem eles, os pedaços do tabuleiro daquele vão perdem apoio e caem no mar.
// O cabo do outro lado do mesmo vão aguenta um pouco, geme e cede também. Torre cortada nas duas pernas:
// os cabos que passam por cima dela arrebentam ali e a torre tomba.
import { SX, SZ } from './config';
import { M } from './materials';
import { G_TOWER, G_SEG, type BridgeInfo, type CableRun, type TowerInfo } from './gen_bridge';
import { GRP_SHIFT } from './world';
import type { Game } from './game';
import * as THREE from 'three';

const DY = SX * SZ;
const CHUNK = 7;          // colunas de cabo por pedaço que sai voando
const ZIP_SPEED = 85;     // colunas por segundo
const _p = new THREE.Vector3();

interface Zip { run: RunState; x: number; dir: number; acc: number; from: number }
interface RunState { r: CableRun; snapped: boolean; len: number }
interface Ev { t: number; fn: () => void }

export class BridgeWatch {
  runs: RunState[] = [];
  towers: { t: TowerInfo; down: boolean }[] = [];
  zips: Zip[] = [];
  events: Ev[] = [];
  time = 0;
  private checkT = 0;
  private dirty = 0;
  snaps = 0;
  /** registro curto (depuração): quem arrebentou e por quê */
  log: string[] = [];

  constructor(public g: Game) {}

  setup(info: BridgeInfo | undefined) {
    this.zips.length = 0; this.events.length = 0; this.time = 0; this.snaps = 0; this.dirty = 0; this.log.length = 0;
    this.runs = info ? info.runs.map((r) => ({ r, snapped: false, len: r.x1 - r.x0 + 1 })) : [];
    this.towers = info ? info.towers.map((t) => ({ t, down: false })) : [];
  }

  get any() { return this.runs.length > 0; }

  /** Torre ou cabo principal: o que cai em cima não esfarela (só ferramenta corta; o vigia cuida do resto). */
  isTower(x: number, y: number, z: number) {
    const w = this.g.world;
    if (x < 0 || z < 0 || y < 0 || x >= SX || z >= SZ) return false;
    const i = x + SX * z + DY * y;
    const gr = w.flags[i] >> GRP_SHIFT;
    return gr === G_TOWER[0] || gr === G_TOWER[1] || (gr === 0 && w.mat[i] === M.CABLE);
  }

  /** Grupos da ponte (torres e pedaços do tabuleiro): grandes demais para "tombar inteiro" com um empurrão. */
  isBridgeGroup(gr: number) { return this.runs.length > 0 && (gr === G_TOWER[0] || gr === G_TOWER[1] || gr === G_SEG[0] || gr === G_SEG[1]); }

  /** O mundo mudou: confere os cabos e as torres logo mais. */
  poke() { this.dirty = 1; }

  update(dt: number) {
    if (!this.runs.length) return;
    this.time += dt;
    // eventos marcados (o outro cabo cedendo, gemidos)
    for (let i = 0; i < this.events.length; i++) {
      if (this.events[i].t <= this.time) { const e = this.events[i]; this.events.splice(i--, 1); e.fn(); }
    }
    // zíperes abrindo
    for (let i = 0; i < this.zips.length; i++) if (!this.stepZip(this.zips[i], dt)) this.zips.splice(i--, 1);
    // confere cortes (no máximo 5 vezes por segundo, só se algo mudou)
    this.checkT -= dt;
    if (this.dirty && this.checkT <= 0) {
      this.checkT = 0.2; this.dirty = 0;
      this.checkRuns();
      this.checkTowers();
    }
  }

  private isCable(i: number) { return this.g.world.mat[i] === M.CABLE; }

  private checkRuns() {
    for (const rs of this.runs) {
      if (rs.snapped) continue;
      const cols = rs.r.cols;
      for (let c = 0; c < cols.length; c++) {
        const col = cols[c];
        let alive = false;
        for (const i of col) if (this.isCable(i)) { alive = true; break; }
        if (!alive) { this.log.push(`cut ${rs.r.side}/${rs.r.span}@${rs.r.x0 + c} t=${this.time.toFixed(2)}`); this.snap(rs, c, true); break; }
      }
    }
  }

  private checkTowers() {
    const w = this.g.world;
    for (const ts of this.towers) {
      if (ts.down) continue;
      let cut = 0;
      for (const leg of ts.t.legs) {
        for (const lv of leg) {
          let any = false;
          for (const i of lv) if (w.isStruct(i)) { any = true; break; }
          if (!any) { cut++; break; }
        }
      }
      if (cut < 2) continue;
      // as duas pernas cortadas: os cabos que passam por cima arrebentam ali e a torre vai
      ts.down = true;
      this.log.push(`tower ${ts.t.x} t=${this.time.toFixed(2)}`);
      const Tx = ts.t.x;
      const g = this.g;
      g.sfx.groan(1, g.render.camera.position.distanceTo(_p.set(Tx, 90, 128)));
      for (const rs of this.runs) {
        if (rs.snapped || Tx < rs.r.x0 - 1 || Tx > rs.r.x1 + 1) continue;
        const c = Math.max(0, Math.min(rs.len - 1, Tx - rs.r.x0));
        this.events.push({ t: this.time + 0.15 + Math.random() * 0.35, fn: () => { if (!rs.snapped) this.snap(rs, c, false); } });
      }
      // o vão vizinho também perde a tração nesse lado
      for (const rs of this.runs) {
        if (rs.snapped || !(rs.r.x0 === Tx + 1 || rs.r.x1 === Tx - 1)) continue;
        const c = rs.r.x0 === Tx + 1 ? 0 : rs.len - 1;
        this.events.push({ t: this.time + 0.3 + Math.random() * 0.4, fn: () => { if (!rs.snapped) this.snap(rs, c, false); } });
      }
      g.ach.unlock('torre');
    }
  }

  /** Arrebenta o cabo deste vão na coluna c: abre o zíper para os dois lados; o par do outro lado cede depois. */
  snap(rs: RunState, c: number, first: boolean) {
    if (rs.snapped) return;
    rs.snapped = true;
    this.snaps++;
    const g = this.g, r = rs.r;
    const x = r.x0 + c;
    const col = r.cols[c];
    const y = col.length ? Math.floor(col[0] / DY) : 90;
    const z = r.side ? 128 + 12.5 : 128 - 12.5;
    const dist = g.render.camera.position.distanceTo(_p.set(x, y, z));
    g.sfx.cableSnap(dist);
    g.render.shake = Math.max(g.render.shake, 0.35 * (1 - Math.min(1, dist / 260)));
    g.fx.sparks(x + 0.5, y + 1, z, 26, 0, 0.6, r.side ? 1 : -1, 26, 1.2);
    g.render.flash(x + 0.5, y + 2, z, 160, 0.1, 0xffd2a0);
    // abre para os dois lados
    if (c > 0) this.zips.push({ run: rs, x: c - 1, dir: -1, acc: 0, from: c });
    this.zips.push({ run: rs, x: c, dir: 1, acc: 0, from: c });
    g.ach.unlock('ponte');
    // o cabo do outro lado do mesmo vão aguenta um pouco e cede
    const pair = this.runs.find((o) => o !== rs && o.r.span === r.span && o.r.side !== r.side);
    if (pair && !pair.snapped) {
      const wait = (first ? 1.2 : 0.7) + Math.random() * 0.6;
      this.events.push({ t: this.time + wait * 0.45, fn: () => g.sfx.groan(0.7, g.render.camera.position.distanceTo(_p.set(x, y, 128))) });
      this.events.push({ t: this.time + wait, fn: () => { if (!pair.snapped) this.snap(pair, Math.max(0, Math.min(pair.len - 1, c + ((Math.random() * 9) | 0) - 4)), false); } });
    }
  }

  /** Avança o zíper: a cada CHUNK colunas, aquele pedaço do cabo vira um corpo chicoteando para trás. */
  private stepZip(z: Zip, dt: number): boolean {
    const r = z.run.r;
    z.acc += dt * ZIP_SPEED;
    while (z.acc >= CHUNK) {
      z.acc -= CHUNK;
      const a = z.x, b = z.x + z.dir * (CHUNK - 1);
      const lo = Math.max(0, Math.min(a, b)), hi = Math.min(z.run.len - 1, Math.max(a, b));
      if (lo > hi) return false;
      this.release(z, lo, hi);
      z.x = b + z.dir;
      if (z.x < 0 || z.x >= z.run.len) return false;
    }
    return true;
  }

  /** Solta as colunas lo..hi do cabo: o cabo vira corpo, os pendurais viram lascas que caem. */
  private release(zp: Zip, lo: number, hi: number) {
    const g = this.g, w = g.world, r = zp.run.r;
    const cells: number[] = [];
    for (let c = lo; c <= hi; c++) for (const i of r.cols[c]) if (w.mat[i] === M.CABLE) cells.push(i);
    // quanto mais perto do corte, mais forte o chicote
    const near = 1 - Math.min(1, Math.abs((lo + hi) / 2 - zp.from) / Math.max(20, zp.run.len * 0.6));
    const side = r.side ? 1 : -1;
    if (cells.length >= 6) {
      // sentido do recuo: o cabo corre de volta para a ancoragem/torre (para longe do corte) e sobe um pouco
      const sp = 5 + near * 13;
      g.bodies.fromWorld(cells, cells.length, { vx: zp.dir * sp, vy: 3 + near * 7 + Math.random() * 2, vz: side * (1.5 + Math.random() * 2.5), spin: 0.6 + near * 1.1, soft: true });
    } else for (const i of cells) this.shard(i, zp.dir * 6, side);
    // pendurais: arrebentam em lascas (o que fica no tabuleiro some junto se o tabuleiro cair)
    for (let c = lo; c <= hi; c++) {
      const h = r.hang[c];
      if (!h || !h.length) continue;
      for (let k = h.length - 1; k >= 0; k--) {
        const i = h[k];
        if (w.mat[i] !== M.CABLE) continue;
        if (k % 3 === 0 && g.debris.free > 1500) this.shard(i, zp.dir * 3, side);
        else w.set(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ, 0);
      }
    }
    if (Math.random() < 0.35) g.sfx.groan(0.3, g.render.camera.position.distanceTo(_p.set(r.x0 + lo, 90, 128)));
  }

  private shard(i: number, vx: number, side: number) {
    const g = this.g, w = g.world;
    const x = i % SX, y = (i / DY) | 0, z = ((i / SX) | 0) % SZ;
    const m = w.mat[i], t = w.tint[i];
    w.set(x, y, z, 0);
    g.debris.spawn(x + .5, y + .5, z + .5, vx + (Math.random() - .5) * 4, Math.random() * 3, side * Math.random() * 3 + (Math.random() - .5) * 2, m, t, 0.5 + Math.random() * 0.3, 0, x, y, z);
  }

  clear() { this.zips.length = 0; this.events.length = 0; }
}
