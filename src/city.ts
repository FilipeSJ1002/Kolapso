// Vigia da cidade grande: cada prédio sabe quais voxels seguram cada andar. Quando os apoios de um andar cedem
// (explosão, serra, bola de demolição, outro prédio caindo em cima), a parte de cima desaba:
//  - estrago por igual: cai reta e vai esmagando andar por andar até o chão (cada laje que bate cospe um jato
//    de poeira pelas janelas); lá embaixo o bloco de cima se desfaz no monte de entulho, numa nuvem enorme;
//  - estrago só de um lado: desce um andar, inclina para o lado fraco e tomba inteiro feito árvore; quando bate
//    (no chão ou no vizinho) racha em pedaços que seguem rolando — e o vizinho pode ir junto.
import * as THREE from 'three';
import { SX, SY, SZ, DY, GRAVITY } from './config';
import { KIND, K_STRUCT, K_TERRAIN, K_BEDROCK, GLASSY, M } from './materials';
import { meshPadded, MeshBuf } from './mesher';
import { F_LOOSE, GRP_SHIFT } from './world';
import { G_BUILD0, G_BUILD1, type CityBuilding, type CityInfo } from './citykit';
import { P_NOSETTLE } from './debris';
import type { Game } from './game';
import type { Detached, HomeInfo } from './rewind';

const G_EFF = GRAVITY * 0.6;   // o que está embaixo freia um tanto: cai mais devagar que queda livre
const VMAX = 26;               // velocidade máxima da parte de cima (voxels/s)
const CRUSH_E = 110;           // energia para esmagar um andar (por andar de massa caindo)
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _p = new THREE.Vector3();

interface BState {
  b: CityBuilding; i: number;
  n0: number[];                 // apoios de cada andar no começo
  c0: Float32Array;             // centro dos apoios de cada andar (x, z)
  floors: number;               // andares ainda de pé (diminui depois de um desabamento parcial)
  dirty: boolean; busy: boolean; down: boolean;
  cx: number; cz: number; hx: number; hz: number;
  layerVox: number;             // voxels de um andar típico (a "massa" de um andar)
}

/** Bloco de voxels arrancado do mundo (a parte de cima de um prédio). */
interface Block {
  mat: Uint8Array; tint: Uint8Array; nx: number; ny: number; nz: number;
  ox: number; oy: number; oz: number; count: number;
  com: THREE.Vector3; x0: number; x1: number; z0: number; z1: number;
}

interface Slice { mesh: THREE.Group; y0: number; count: number; cells: Int32Array }

interface Fall {
  st: BState; block: Block; slices: Slice[]; grp: THREE.Group;
  drop: number; v: number; front: number; standTop: number; m: number;
  phase: number;                // 0: esmagando os andares de baixo; 1: no chão, o bloco se desfaz por baixo
  arrested: boolean;            // parou no meio (pouca massa caindo)
  rub: number; pileH: number; pileBase: number;
  px0: number; pz0: number; pw: number; pd: number; placed: Uint8Array; colTop: Int16Array;
  pal: number[]; t: number; crashT: number; size: number;
}

interface Tilt {
  st: BState; s: number; block: Block; slices: Slice[]; grp: THREE.Group;
  phase: number; drop: number; v: number; gap: number;
  pivot: THREE.Vector3; axis: THREE.Vector3; theta: number; omega: number; L: number;
  probes: Float32Array; t: number; dustT: number;
}

/** Amostra aleatória de voxels (reservatório) para os cacos e o entulho. */
class Samp {
  n = 0; seen = 0;
  x = new Int16Array(96); y = new Int16Array(96); z = new Int16Array(96); m = new Uint8Array(96); t = new Uint8Array(96);
  reset() { this.n = 0; this.seen = 0; return this; }
  add(x: number, y: number, z: number, m: number, t: number) {
    this.seen++;
    let k = this.n;
    if (k >= 96) { k = (Math.random() * this.seen) | 0; if (k >= 96) return; } else this.n++;
    this.x[k] = x; this.y[k] = y; this.z[k] = z; this.m[k] = m; this.t[k] = t;
  }
}

export class CityWatch {
  list: BState[] = [];
  falls: Fall[] = [];
  tilts: Tilt[] = [];
  private col = new Uint8Array(SX * SZ);   // prédio (índice + 1) dono de cada coluna
  private checkT = 0;
  private anyDirty = false;
  private buf = new MeshBuf(8192); private bufG = new MeshBuf(2048);
  private samp = new Samp();
  time = 0;
  /** quando o último prédio começou a cair (para o "efeito cascata") */
  private lastFallT = -99;
  downs = 0;
  log: string[] = [];

  constructor(public g: Game) {}

  setup(info: CityInfo | undefined) {
    this.clear();
    this.list = [];
    this.col.fill(0);
    this.time = 0; this.lastFallT = -99; this.downs = 0; this.log.length = 0;
    if (!info) return;
    const mat = this.g.world.mat;
    info.buildings.forEach((b, i) => {
      const F = b.ys.length - 1;
      const n0: number[] = [], c0 = new Float32Array(F * 2);
      let tot = 0;
      for (let s = 0; s < F; s++) {
        const sup = b.sup[s];
        let cx = 0, cz = 0;
        for (let k = 0; k < sup.length; k++) { const j = sup[k]; cx += j % SX; cz += ((j / SX) | 0) % SZ; }
        n0.push(sup.length);
        c0[s * 2] = sup.length ? cx / sup.length + .5 : 0; c0[s * 2 + 1] = sup.length ? cz / sup.length + .5 : 0;
      }
      // massa de um andar típico: voxels do grupo entre a 2ª e a 3ª laje
      if (F >= 3) {
        for (let y = b.ys[1] + 1; y <= b.ys[2]; y++) for (let z = b.z0; z <= b.z1; z++) for (let x = b.x0; x <= b.x1; x++) {
          const j = x + SX * z + DY * y;
          if (mat[j] && (this.g.world.flags[j] >> GRP_SHIFT) === b.g) tot++;
        }
      }
      const x0 = b.x0 + 2, x1 = b.x1 - 2, z0 = b.z0 + 2, z1 = b.z1 - 2;
      this.list.push({
        b, i, n0, c0, floors: F, dirty: false, busy: false, down: false,
        cx: (x0 + x1 + 1) / 2, cz: (z0 + z1 + 1) / 2, hx: (x1 - x0 + 1) / 2, hz: (z1 - z0 + 1) / 2,
        layerVox: Math.max(200, tot || (x1 - x0) * (z1 - z0)),
      });
      for (let z = b.z0; z <= b.z1; z++) for (let x = b.x0; x <= b.x1; x++) this.col[x + SX * z] = i + 1;
    });
  }

  get any() { return this.list.length > 0; }
  get busy() { return this.falls.length + this.tilts.length > 0; }

  /** Grupos dos prédios: grandes demais para "tombar inteiro" com um empurrão (quem cuida é o vigia). */
  isBuildingGroup(gr: number) { return this.list.length > 0 && gr >= G_BUILD0 && gr <= G_BUILD1; }

  /** Algo sumiu em (x, y, z): se for num prédio, confere os apoios dele logo mais. */
  poke(x: number, _y: number, z: number) {
    if (!this.list.length || x < 0 || z < 0 || x >= SX || z >= SZ) return;
    const k = this.col[x + SX * z];
    if (!k) return;
    const st = this.list[k - 1];
    if (!st.dirty) { st.dirty = true; this.anyDirty = true; }
  }

  private byGroup(gr: number) { return this.list.find((s) => s.b.g === gr) ?? null; }

  update(dt: number) {
    if (!this.list.length) return;
    this.time += dt;
    for (let i = 0; i < this.falls.length; i++) if (!this.stepFall(this.falls[i], dt)) this.falls.splice(i--, 1);
    for (let i = 0; i < this.tilts.length; i++) if (!this.stepTilt(this.tilts[i], dt)) this.tilts.splice(i--, 1);
    this.checkT -= dt;
    if (this.anyDirty && this.checkT <= 0) {
      this.checkT = 0.15; this.anyDirty = false;
      for (const st of this.list) if (st.dirty) { st.dirty = false; if (!st.busy && !st.down) this.check(st); }
    }
  }

  // ---------------------------------------------------------------- apoios
  /** Conta os apoios de cada andar; o andar mais baixo que não aguenta mais derruba tudo o que está em cima. */
  private check(st: BState) {
    const w = this.g.world, mat = w.mat, flags = w.flags, b = st.b, F0 = b.ys.length - 1;
    for (let s = 0; s < st.floors; s++) {
      const sup = b.sup[s], n0 = st.n0[s];
      if (!n0) continue;
      let alive = 0, ax = 0, az = 0;
      for (let k = 0; k < sup.length; k++) {
        const i = sup[k], m = mat[i];
        if (!m || KIND[m] !== K_STRUCT || (flags[i] & F_LOOSE) || (flags[i] >> GRP_SHIFT) !== b.g) continue;
        alive++; ax += i % SX; az += ((i / SX) | 0) % SZ;
      }
      const frac = alive / n0;
      const load = (st.floors - s) / F0;
      // apoio que sobrou só de um lado aguenta menos (o peso fica pendurado do lado que perdeu)
      let dx = 0, dz = 0;
      if (alive > 0) { dx = st.c0[s * 2] - (ax / alive + .5); dz = st.c0[s * 2 + 1] - (az / alive + .5); }
      const off = Math.hypot(dx / st.hx, dz / st.hz);
      if (frac >= 0.12 + 0.4 * load + 0.6 * (b.lean ?? 1) * off * Math.sqrt(load)) continue;
      // cedeu: por igual (cai reto) ou só de um lado (tomba para lá)
      this.log.push(`${b.name} andar ${s} apoios ${alive}/${n0} desvio ${off.toFixed(2)} t=${this.time.toFixed(2)}`);
      if (frac > 0.06 && off > 0.2 && s < st.floors - 2) {
        // tomba para o lado que perdeu os apoios (no eixo dominante: os prédios são caixas)
        if (Math.abs(dx) / st.hx >= Math.abs(dz) / st.hz) this.startTilt(st, s, Math.sign(dx), 0);
        else this.startTilt(st, s, 0, Math.sign(dz));
      } else this.startFall(st, s);
      return;
    }
  }

  /** Ilha solta vinda da checagem de estrutura: se for o pedaço de cima de um prédio (corte de lado a lado),
   *  o vigia cuida (desabamento andar por andar). Devolve true se cuidou. */
  takeIsland(cells: Int32Array, n: number): boolean {
    if (!this.list.length || n < 300) return false;
    const flags = this.g.world.flags;
    // grupo da maioria (voto de Boyer-Moore numa amostra)
    let gb = 0, cnt = 0;
    const step = Math.max(1, Math.floor(n / 240));
    for (let k = 0; k < n; k += step) {
      const gr = flags[cells[k]] >> GRP_SHIFT;
      if (gr < G_BUILD0 || gr > G_BUILD1) continue;
      if (gr === gb) cnt++; else if (!cnt) { gb = gr; cnt = 1; } else cnt--;
    }
    if (!gb) return false;
    const st = this.byGroup(gb);
    if (!st || st.busy || st.down || n < st.layerVox * 0.4) return false;
    let x0 = 1e9, x1 = -1, z0 = 1e9, z1 = -1, yLow = 1e9;
    for (let k = 0; k < n; k++) {
      const i = cells[k], x = i % SX, z = ((i / SX) | 0) % SZ, y = (i / DY) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; if (y < yLow) yLow = y;
    }
    // um canto cortado (pedaço que não cobre a planta) cai como corpo solto comum
    if ((x1 - x0 + 1) * (z1 - z0 + 1) < st.hx * st.hz * 4 * 0.55) return false;
    const copy = Int32Array.from(cells.subarray(0, n));
    const block = this.quiet(() => this.blockFrom(copy, n));
    if (!block) return true;
    this.wakeRegion(st, yLow - 1, st.b.top + 1);
    // topo do que ficou de pé embaixo do corte
    const ys = st.b.ys;
    let topY = -1;
    for (let y = yLow - 1; y >= ys[0]; y--) if (this.anyAt(st, y)) { topY = y; break; }
    let k = -1;
    for (let j = 0; j < st.floors; j++) if (ys[j] < topY && topY <= ys[j + 1]) { k = j; break; }
    if (k < 0 && topY > ys[st.floors]) k = st.floors - 1;
    const front = topY >= 0 ? topY + 1 : ys[0] + 1;
    this.log.push(`${st.b.name} cortado em y=${yLow} (andar ${k}) t=${this.time.toFixed(2)}`);
    this.beginFall(st, block, front, k);
    return true;
  }

  // ---------------------------------------------------------------- desabamento reto
  private startFall(st: BState, s: number) {
    const ys = st.b.ys;
    const block = this.quiet(() => this.extract(st, ys[s + 1] + 1));
    const sp = this.samp.reset();
    const n = this.quiet(() => this.removeRange(st, ys[s] + 1, ys[s + 1], sp));
    this.wakeRegion(st, ys[s], st.b.top + 1);
    this.g.stats.destroyed += n;
    this.burst(st, ys[s] + 1, ys[s + 1], 1, sp);
    if (!block) { st.floors = s; if (s === 0) st.down = true; return; }
    this.beginFall(st, block, ys[s] + 1, s - 1);
  }

  private beginFall(st: BState, block: Block, front: number, standTop: number) {
    const slices = this.makeSlices(st, block);
    const grp = new THREE.Group();
    for (const s of slices) grp.add(s.mesh);
    this.g.render.scene.add(grp);
    const b = st.b;
    const px0 = Math.max(0, Math.floor(st.cx - st.hx) - 5), pz0 = Math.max(0, Math.floor(st.cz - st.hz) - 5);
    const pw = Math.min(SX - px0, Math.ceil(st.hx * 2) + 11), pd = Math.min(SZ - pz0, Math.ceil(st.hz * 2) + 11);
    const pal: number[] = [];
    for (let k = 0; k < 48; k++) {
      const i = (Math.random() * block.mat.length) | 0;
      for (let t = 0; t < 30; t++) {
        const m = block.mat[(i + t * 977) % block.mat.length];
        if (m && !GLASSY[m]) { pal.push(m); break; }
      }
    }
    const size = Math.min(2, block.count / 15000);
    const f: Fall = {
      st, block, slices, grp, drop: 0, v: 0, front, standTop, m: block.count / st.layerVox,
      phase: standTop < 0 ? 1 : 0, arrested: false, rub: 0, pileH: 0, pileBase: standTop < 0 ? front : 0,
      px0, pz0, pw, pd, placed: new Uint8Array(pw * pd), colTop: new Int16Array(pw * pd).fill(-1),
      pal: pal.length ? pal : [M.CONCRETE], t: 0, crashT: 0, size,
    };
    st.busy = true;
    this.falls.push(f);
    this.started(st);
    const g = this.g, dist = this.dist(st.cx, front + 10, st.cz);
    g.sfx.collapse(0.6 + size, dist);
    g.render.shake = Math.max(g.render.shake, (0.2 + size * 0.2) * this.near(dist));
    void b;
  }

  private stepFall(f: Fall, dt: number): boolean {
    f.t += dt; f.crashT -= dt;
    f.v = Math.min(VMAX, f.v + G_EFF * dt);
    f.drop += f.v * dt;
    let guard = 0;
    while (f.slices.length && f.slices[0].y0 - f.drop <= f.front && guard++ < 4) {
      f.drop = f.slices[0].y0 - f.front;
      if (f.phase === 0) this.crushStory(f); else this.eatSlice(f);
    }
    f.grp.position.y = -f.drop;
    // poeira escorrendo pelas bordas da parte que cai e saindo pela frente de esmagamento
    if (f.slices.length) {
      const st = f.st;
      let k = dt * (10 + f.v * 1.2);
      while (k > 0) {
        if (Math.random() < k) {
          const a = Math.random() * 6.283;
          const [px, pz, ux, uz] = this.facade(st, a);
          const y = f.slices[0].y0 - f.drop + Math.random() * 2;
          const s = 3 + Math.random() * 6;
          this.cloud(st, px + ux, y, pz + uz, ux * s, Math.random() * 3, uz * s, 3 + Math.random() * 3, 4 + Math.random() * 4, 0.45);
        }
        k -= 1;
      }
    }
    if (!f.slices.length) { this.finishFall(f); return false; }
    return true;
  }

  /** A parte de cima bateu no andar de pé mais alto: ele vira poeira e cacos. */
  private crushStory(f: Fall) {
    const st = f.st, ys = st.b.ys, k = f.standTop;
    const sp = this.samp.reset();
    const n = this.quiet(() => this.removeRange(st, ys[k] + 1, f.front - 1, sp));
    this.g.stats.destroyed += n;
    this.burst(st, ys[k] + 1, f.front - 1, 0.6 + f.size * 0.5, sp);
    this.billow(st, ys[k] + 1, 0.3 + f.size * 0.3);
    f.front = ys[k] + 1;
    f.standTop = k - 1;
    // quantidade de movimento (o andar esmagado vai junto) e energia gasta para esmagar
    const mL = n / st.layerVox;
    f.v = f.v * f.m / (f.m + mL);
    f.m += mL * 0.5;
    f.v = Math.sqrt(Math.max(0, f.v * f.v - (2 * CRUSH_E) / Math.max(0.3, f.m)));
    f.rub += mL;
    this.crashSound(f);
    if (f.standTop < 0) { f.phase = 1; f.front = ys[0] + 1; f.pileBase = f.front; }
    else if (f.v < 2.5 && f.m < 2.2) { f.phase = 1; f.arrested = true; f.pileBase = f.front; this.log.push(`${st.b.name} parou no andar ${k}`); }
  }

  /** No chão (ou em cima do que parou de pé): o andar de baixo da parte que cai se desfaz em entulho. */
  private eatSlice(f: Fall) {
    const st = f.st, s = f.slices.shift()!;
    f.grp.remove(s.mesh);
    this.disposeSlice(s);
    this.g.stats.destroyed += s.count;
    // cacos e poeira saindo rente ao chão
    const blk = f.block, sp = this.samp.reset();
    for (let k = 0; k < Math.min(90, s.cells.length); k++) {
      const li = s.cells[(Math.random() * s.cells.length) | 0];
      const x = li % blk.nx, y = (li / (blk.nx * blk.nz)) | 0, z = ((li / blk.nx) | 0) % blk.nz;
      sp.add(blk.ox + x, Math.round(f.front + Math.random() * 3), blk.oz + z, blk.mat[li], blk.tint[li]);
    }
    this.burst(st, f.front, f.front + 3, 0.7 + f.size * 0.6, sp, true);
    this.billow(st, f.front, 0.6 + f.size * 0.5);
    f.rub += s.count / st.layerVox;
    f.v *= 0.55;
    this.growPile(f);
    f.front = f.pileBase + Math.floor(f.pileH * 0.5);
    this.crashSound(f);
  }

  private finishFall(f: Fall) {
    const st = f.st, g = this.g;
    this.growPile(f);
    g.render.scene.remove(f.grp);
    for (const s of f.slices) this.disposeSlice(s);
    st.busy = false;
    if (f.arrested) st.floors = Math.max(0, f.standTop + 1);
    else { st.floors = 0; st.down = true; }
    this.surge(st, f.pileBase, 0.6 + f.size * 0.7);
    const dist = this.dist(st.cx, f.pileBase, st.cz);
    g.sfx.thud(1.2, dist);
    g.render.shake = Math.max(g.render.shake, (0.3 + f.size * 0.25) * this.near(dist));
    this.ended(st, f.block.count);
    this.log.push(`${st.b.name} fim ${f.arrested ? 'parcial' : 'total'} t=${this.time.toFixed(2)}`);
  }

  private crashSound(f: Fall) {
    if (f.crashT > 0) return;
    f.crashT = 0.09;
    const st = f.st, dist = this.dist(st.cx, f.front, st.cz);
    this.g.sfx.floorCrash(0.5 + f.size * 0.4, dist);
    this.g.render.shake = Math.max(this.g.render.shake, (0.1 + f.size * 0.12) * this.near(dist));
  }

  /** Monte de entulho solto crescendo onde o prédio estava (mais alto no meio, escorrendo para a rua). */
  private growPile(f: Fall) {
    const w = this.g.world, st = f.st;
    const target = Math.min(16, f.rub * 0.36);
    while (f.pileH < target) {
      f.pileH++;
      const H = f.pileH;
      for (let c = 0; c < f.pw * f.pd; c++) {
        const x = f.px0 + (c % f.pw), z = f.pz0 + ((c / f.pw) | 0);
        const d = Math.max(Math.abs(x + .5 - st.cx) / (st.hx + 1.5), Math.abs(z + .5 - st.cz) / (st.hz + 1.5));
        const n = (Math.sin(x * 1.7 + z * 0.9) + Math.sin(x * 0.6 - z * 1.3)) * 0.12;
        let p = (1.3 - d + n) / 0.6;
        if (p <= 0) continue;
        p = Math.pow(Math.min(1, p), 0.8);
        const want = Math.round(H * p);
        while (f.placed[c] < want) {
          if (f.colTop[c] < 0) {
            // primeira vez: acha o chão (ou o que sobrou de pé) desta coluna
            let y = Math.min(SY - 2, f.pileBase + 18);
            while (y > 0 && !w.solid(x, y - 1, z)) y--;
            // só onde o chão está na altura do monte (não escorre para terraços de baixo nem para a rua lá embaixo)
            f.colTop[c] = y > f.pileBase + target + 1 || y < f.pileBase - 3 ? 32000 : y;
          }
          let y = f.colTop[c];
          if (y >= SY - 1 || y > f.pileBase + target + 2) { f.placed[c] = 255; break; }
          while (y < SY - 1 && w.solid(x, y, z)) y++;
          w.place(x, y, z, f.pal[(Math.random() * f.pal.length) | 0], true, 0);
          f.colTop[c] = y + 1;
          f.placed[c]++;
        }
      }
    }
  }

  // ---------------------------------------------------------------- tombo
  private startTilt(st: BState, s: number, dx: number, dz: number) {
    const ys = st.b.ys;
    const block = this.quiet(() => this.extract(st, ys[s + 1] + 1));
    const sp = this.samp.reset();
    const n = this.quiet(() => this.removeRange(st, ys[s] + 1, ys[s + 1], sp));
    this.wakeRegion(st, ys[s], st.b.top + 1);
    this.g.stats.destroyed += n;
    this.burst(st, ys[s] + 1, ys[s + 1], 1, sp);
    if (!block) { st.floors = s; return; }
    const front = ys[s] + 1, gap = ys[s + 1] - ys[s];
    const pivot = new THREE.Vector3(
      dx > 0 ? block.x1 + 1 : dx < 0 ? block.x0 : block.com.x,
      front,
      dz > 0 ? block.z1 + 1 : dz < 0 ? block.z0 : block.com.z);
    const axis = new THREE.Vector3(dz, 0, -dx);
    const slices = this.makeSlices(st, block);
    const grp = new THREE.Group();
    for (const sl of slices) grp.add(sl.mesh);
    this.g.render.scene.add(grp);
    // pontos de teste na casca externa do bloco (para saber quando bateu em algo grande)
    const { nx, ny, nz, mat } = block;
    const pr: number[] = [];
    const stepP = Math.max(1, Math.round(Math.cbrt(block.count / 2500)));
    for (let y = 2; y < ny; y += stepP) for (let z = 0; z < nz; z += stepP) for (let x = 0; x < nx; x += stepP) {
      if (!(x === 0 || x >= nx - stepP || z === 0 || z >= nz - stepP || y >= ny - stepP)) continue;
      if (!mat[x + nx * (z + nz * y)]) continue;
      pr.push(block.ox + x + .5, block.oy + y + .5, block.oz + z + .5);
    }
    const L = _v.copy(block.com).sub(pivot).setY(block.com.y - gap - pivot.y).length();
    this.tilts.push({ st, s, block, slices, grp, phase: 0, drop: 0, v: 0, gap, pivot, axis, theta: 0, omega: 0, L: Math.max(8, L), probes: new Float32Array(pr), t: 0, dustT: 0 });
    st.busy = true;
    this.started(st);
    const dist = this.dist(st.cx, front, st.cz);
    this.g.sfx.groan(1, dist);
    this.g.sfx.floorCrash(1, dist);
  }

  private stepTilt(t: Tilt, dt: number): boolean {
    const g = this.g, st = t.st;
    t.t += dt;
    if (t.phase === 0) {
      t.v += G_EFF * 1.2 * dt;
      t.drop = Math.min(t.gap, t.drop + t.v * dt);
      t.grp.position.y = -t.drop;
      if (t.drop >= t.gap) {
        t.phase = 1;
        t.omega = 0.05 + t.v * 0.004;
        const dist = this.dist(t.pivot.x, t.pivot.y, t.pivot.z);
        g.sfx.floorCrash(1.1, dist);
        g.render.shake = Math.max(g.render.shake, 0.35 * this.near(dist));
        const sp = this.samp.reset();
        this.burst(st, t.pivot.y, t.pivot.y + 3, 0.8, sp, true);
      }
      return true;
    }
    // dobradiça: gira em volta da quina de baixo do lado fraco, cada vez mais rápido
    t.omega += (GRAVITY * 0.9 / t.L) * (Math.sin(t.theta) + 0.08) * dt;
    t.theta += t.omega * dt;
    _q.setFromAxisAngle(t.axis, t.theta);
    t.grp.quaternion.copy(_q);
    _v.copy(t.pivot); _v.y += t.gap; _v.applyQuaternion(_q);
    t.grp.position.copy(t.pivot).sub(_v);
    // a base rangendo: poeira na dobradiça
    t.dustT -= dt;
    if (t.dustT <= 0) {
      t.dustT = 0.08;
      const ax = t.axis, w2 = Math.max(st.hx, st.hz);
      const u = (Math.random() - .5) * 2 * w2;
      this.cloud(st, t.pivot.x + ax.x * u, t.pivot.y + Math.random() * 2, t.pivot.z + ax.z * u, (Math.random() - .5) * 4, 1 + Math.random() * 2, (Math.random() - .5) * 4, 2 + Math.random() * 2, 2.5 + Math.random() * 2, 0.4);
    }
    // bateu em algo grande (chão, outro prédio)? então racha e segue como pedaços soltos
    if (t.theta > 0.04) {
      const w = g.world, P = t.probes, pos = t.grp.position;
      let crushed = 0;
      for (let k = 0; k < P.length; k += 3) {
        _p.set(P[k], P[k + 1], P[k + 2]).applyQuaternion(_q).add(pos);
        const x = Math.floor(_p.x), y = Math.floor(_p.y), z = Math.floor(_p.z);
        if (!w.solid(x, y, z)) continue;
        const i = x + SX * z + DY * y, m = y < 0 ? M.BEDROCK : w.mat[i];
        const big = y < 0 || KIND[m] === K_TERRAIN || KIND[m] === K_BEDROCK || this.isBuildingGroup(w.flags[i] >> GRP_SHIFT);
        if (big) { this.tiltImpact(t); return false; }
        // poste, árvore, carro: atropela
        if (crushed < 4 && g.bodies.hooks) {
          _v.copy(t.axis).multiplyScalar(t.omega).cross(_p.clone().sub(t.pivot));
          g.bodies.hooks.crush(x + .5, y + .5, z + .5, 2.2, _v.x, _v.y, _v.z);
          crushed++;
        }
      }
    }
    if (t.theta > 1.5 || t.t > 9) { this.tiltImpact(t); return false; }
    return true;
  }

  private tiltImpact(t: Tilt) {
    const g = this.g, st = t.st, b = t.block;
    const q = t.grp.quaternion, pos = t.grp.position;
    const origin = new THREE.Vector3(b.ox, b.oy, b.oz).applyQuaternion(q).add(pos);
    const k = Math.max(3, Math.min(9, Math.round(b.count / 3500)));
    g.bodies.breakBlock(b.mat, b.tint, b.nx, b.ny, b.nz, b.ox, b.oy, b.oz, origin, q.clone(), t.pivot, t.axis, t.omega, k, 0.33);
    // poeira ao longo do prédio caído
    const top = new THREE.Vector3(b.com.x, b.oy + b.ny, b.com.z).applyQuaternion(q).add(pos);
    const bot = new THREE.Vector3(b.com.x, b.oy, b.com.z).applyQuaternion(q).add(pos);
    const [dr, dg, db] = st.b.dust;
    for (let i = 0; i < 70; i++) {
      _p.copy(bot).lerp(top, Math.random());
      const a = Math.random() * 6.283, s = 6 + Math.random() * 14;
      this.g.fx.cloud(_p.x + (Math.random() - .5) * 6, _p.y + Math.random() * 3, _p.z + (Math.random() - .5) * 6,
        Math.cos(a) * s, 1 + Math.random() * 4, Math.sin(a) * s, 4 + Math.random() * 5, 5 + Math.random() * 5,
        dr * (0.9 + Math.random() * 0.2), dg * (0.9 + Math.random() * 0.2), db * (0.9 + Math.random() * 0.2), 0.5, 3);
    }
    g.render.scene.remove(t.grp);
    for (const s of t.slices) this.disposeSlice(s);
    const mid = bot.clone().lerp(top, 0.5), dist = this.dist(mid.x, mid.y, mid.z);
    g.sfx.collapse(1.2, dist);
    g.sfx.thud(1.3, dist);
    g.render.shake = Math.max(g.render.shake, 0.7 * this.near(dist));
    st.busy = false;
    st.floors = t.s;
    if (t.s === 0) st.down = true;
    g.ach.unlock('tombo');
    this.ended(st, b.count);
    this.log.push(`${st.b.name} tombou θ=${t.theta.toFixed(2)} t=${this.time.toFixed(2)}`);
  }

  // ---------------------------------------------------------------- conquistas
  private started(st: BState) {
    if (this.time - this.lastFallT < 9) this.g.ach.unlock('cascata');
    this.lastFallT = this.time;
    void st;
  }

  private ended(st: BState, n: number) {
    this.downs++;
    const g = this.g;
    g.ach.unlock('predio');
    if (st.b.ys.length - 1 >= 20) g.ach.unlock('arranha');
    if (n > g.stats.biggest) g.stats.biggest = n;
    if (this.list.every((s) => s.down || s.floors <= 2)) g.ach.unlock('fantasma');
    this.lastFallT = Math.max(this.lastFallT, this.time);
  }

  // ---------------------------------------------------------------- voxels
  /** Faz fn sem avisar ninguém (estrutura, areia) a cada voxel: o vigia cuida da vizinhança depois. */
  private quiet<T>(fn: () => T): T {
    const w = this.g.world, L = w.listener;
    w.listener = null;
    try { return fn(); } finally { w.listener = L; }
  }

  /** Tem algum voxel do prédio nesta altura? */
  private anyAt(st: BState, y: number) {
    const b = st.b, mat = this.g.world.mat, flags = this.g.world.flags;
    for (let z = b.z0; z <= b.z1; z++) {
      let i = b.x0 + SX * z + DY * y;
      for (let x = b.x0; x <= b.x1; x++, i++) if (mat[i] && (flags[i] >> GRP_SHIFT) === b.g) return true;
    }
    return false;
  }

  /** Arranca do mundo todos os voxels do prédio de yFrom para cima e devolve como bloco. */
  private extract(st: BState, yFrom: number): Block | null {
    const b = st.b, w = this.g.world, mat = w.mat, flags = w.flags;
    const cells: number[] = [];
    for (let y = Math.max(0, yFrom); y <= Math.min(SY - 1, b.top); y++) for (let z = b.z0; z <= b.z1; z++) {
      let i = b.x0 + SX * z + DY * y;
      for (let x = b.x0; x <= b.x1; x++, i++) if (mat[i] && (flags[i] >> GRP_SHIFT) === b.g && !(flags[i] & F_LOOSE)) cells.push(i);
    }
    return this.blockFrom(cells, cells.length);
  }

  private blockFrom(cells: ArrayLike<number>, n: number): Block | null {
    if (!n) return null;
    const w = this.g.world;
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1, y1 = -1, z1 = -1;
    for (let k = 0; k < n; k++) {
      const i = cells[k], y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const nx = x1 - x0 + 1, ny = y1 - y0 + 1, nz = z1 - z0 + 1;
    const mat = new Uint8Array(nx * ny * nz), tint = new Uint8Array(nx * ny * nz);
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < n; k++) {
      const i = cells[k], y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
      const li = (x - x0) + nx * ((z - z0) + nz * (y - y0));
      mat[li] = w.mat[i]; tint[li] = w.tint[i];
      cx += x + .5; cy += y + .5; cz += z + .5;
    }
    for (let k = 0; k < n; k++) { const i = cells[k]; w.set(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ, 0); }
    return { mat, tint, nx, ny, nz, ox: x0, oy: y0, oz: z0, count: n, com: new THREE.Vector3(cx / n, cy / n, cz / n), x0, x1, z0, z1 };
  }

  /** Tira do mundo os voxels do prédio entre yLo e yHi (o andar que cedeu ou foi esmagado). */
  private removeRange(st: BState, yLo: number, yHi: number, sp: Samp): number {
    const b = st.b, w = this.g.world, mat = w.mat, flags = w.flags, tint = w.tint;
    let n = 0;
    for (let y = Math.max(0, yLo); y <= Math.min(SY - 1, yHi); y++) for (let z = b.z0; z <= b.z1; z++) {
      let i = b.x0 + SX * z + DY * y;
      for (let x = b.x0; x <= b.x1; x++, i++) {
        const m = mat[i];
        if (!m || (flags[i] >> GRP_SHIFT) !== b.g) continue;
        sp.add(x, y, z, m, tint[i]);
        w.set(x, y, z, 0);
        n++;
      }
    }
    return n;
  }

  /** Depois de arrancar um pedaço em silêncio: acorda o entulho solto e confere o que era de outros objetos. */
  private wakeRegion(st: BState, yLo: number, yHi: number) {
    const b = st.b, w = this.g.world, mat = w.mat, flags = w.flags;
    const gr = this.g.granular, str = this.g.structure;
    for (let y = Math.max(0, yLo); y <= Math.min(SY - 1, yHi); y++) for (let z = Math.max(0, b.z0 - 1); z <= Math.min(SZ - 1, b.z1 + 1); z++) {
      for (let x = Math.max(0, b.x0 - 1); x <= Math.min(SX - 1, b.x1 + 1); x++) {
        const i = x + SX * z + DY * y, m = mat[i];
        if (!m || (flags[i] >> GRP_SHIFT) === b.g) continue;
        if (w.isGranular(i)) gr.wake(x, y, z);
        else if (KIND[m] === K_STRUCT) str.seed(i);
      }
    }
  }

  /** Malhas de cada andar do bloco (para sumirem um por um). */
  private makeSlices(st: BState, blk: Block): Slice[] {
    const ys = st.b.ys, F = ys.length - 1;
    const storyOf = (y: number) => {
      if (y <= ys[0]) return -1;
      for (let j = 0; j < F; j++) if (y <= ys[j + 1]) return j;
      return F;
    };
    const { nx, ny, nz, mat, tint } = blk;
    const out: Slice[] = [];
    let ly0 = 0;
    while (ly0 < ny) {
      const s = storyOf(blk.oy + ly0);
      let ly1 = ly0;
      while (ly1 + 1 < ny && storyOf(blk.oy + ly1 + 1) === s) ly1++;
      const h = ly1 - ly0 + 1, P0 = nx + 2, P1 = h + 2, P2 = nz + 2;
      const pm = new Uint8Array(P0 * P1 * P2), pt = new Uint8Array(pm.length);
      const cells: number[] = [];
      for (let y = 0; y < h; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const li = x + nx * (z + nz * (ly0 + y));
        if (!mat[li]) continue;
        const pi = (x + 1) + P0 * ((z + 1) + P2 * (y + 1));
        pm[pi] = mat[li]; pt[pi] = tint[li];
        cells.push(li);
      }
      if (cells.length) {
        meshPadded(pm, pt, P0, P1, P2, blk.ox, blk.oy + ly0, blk.oz, this.buf, this.bufG);
        const grp = new THREE.Group();
        grp.position.set(blk.ox, blk.oy + ly0, blk.oz);
        const geo = this.buf.toGeometry();
        if (geo) {
          const mesh = new THREE.Mesh(geo, this.g.render.matOpaque);
          mesh.castShadow = true; mesh.receiveShadow = true;
          grp.add(mesh);
        }
        const geoG = this.bufG.toGeometry();
        if (geoG) { const gm = new THREE.Mesh(geoG, this.g.render.matGlass); gm.renderOrder = 2; grp.add(gm); }
        out.push({ mesh: grp, y0: blk.oy + ly0, count: cells.length, cells: Int32Array.from(cells) });
      }
      ly0 = ly1 + 1;
    }
    return out;
  }

  private disposeSlice(s: Slice) {
    for (const c of s.mesh.children) (c as THREE.Mesh).geometry?.dispose();
  }

  // ---------------------------------------------------------------- efeitos
  /** Ponto da fachada na direção a (a partir do centro do prédio) e a direção para fora. */
  private facade(st: BState, a: number): [number, number, number, number] {
    const ux = Math.cos(a), uz = Math.sin(a);
    const t = Math.min(st.hx / Math.max(1e-3, Math.abs(ux)), st.hz / Math.max(1e-3, Math.abs(uz)));
    return [st.cx + ux * t, st.cz + uz * t, ux, uz];
  }

  private cloud(st: BState, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, a: number) {
    // muita poeira no ar: solta menos (cada nuvem é um quadrado grande e transparente — caro para desenhar)
    const n = this.g.fx.smoke.n;
    if (n > 2400 && Math.random() < (n - 2400) / 1600) return;
    const [r, g, b] = st.b.dust, k = 0.88 + Math.random() * 0.22;
    this.g.fx.cloud(x, y, z, vx, vy, vz, size, life * 0.9, r * k, g * k, b * k, a, size * 0.4);
  }

  /** Andar estourando: jatos de poeira pelas janelas em volta do prédio inteiro e cacos voando. */
  private burst(st: BState, yLo: number, yHi: number, power: number, sp: Samp, ground = false) {
    const g = this.g, n = Math.round((ground ? 16 : 14) + 12 * power);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const [px, pz, ux, uz] = this.facade(st, a);
      const y = yLo + Math.random() * Math.max(1, yHi - yLo + 1);
      const s = (ground ? 12 : 8) + Math.random() * (ground ? 16 : 12) * Math.min(1.6, power);
      this.cloud(st, px + ux, y, pz + uz, ux * s + (Math.random() - .5) * 4, (ground ? 0.5 : 1) + Math.random() * 3, uz * s + (Math.random() - .5) * 4,
        (ground ? 3.5 : 2.6) + Math.random() * 3, (ground ? 4.5 : 3) + Math.random() * 3.5, 0.5);
    }
    // cacos: os vidros estilhaçam e somem, o resto cai e vira entulho na rua
    const free = g.debris.free;
    const cnt = Math.min(sp.n, free > 6000 ? 96 : free > 1500 ? 40 : 0);
    for (let k = 0; k < cnt; k++) {
      const x = sp.x[k], y = sp.y[k], z = sp.z[k], m = sp.m[k];
      let ux = x + .5 - st.cx, uz = z + .5 - st.cz;
      const l = Math.hypot(ux, uz) || 1; ux /= l; uz /= l;
      const s = 4 + Math.random() * 10 * Math.min(1.5, power);
      g.debris.spawn(x + .5, y + .5, z + .5, ux * s + (Math.random() - .5) * 3, Math.random() * 5, uz * s + (Math.random() - .5) * 3,
        m, sp.t[k], 0.6 + Math.random() * 0.35, GLASSY[m] ? P_NOSETTLE : 0, x, y, z);
    }
  }

  /** Nuvem subindo em volta da base: engole o pé do prédio enquanto ele afunda. */
  private billow(st: BState, y: number, power: number) {
    const n = Math.round(8 + 12 * power);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const [px, pz, ux, uz] = this.facade(st, a);
      const out = 1 + Math.random() * 5;
      this.cloud(st, px + ux * out, y + Math.random() * 4, pz + uz * out, ux * (1 + Math.random() * 4), 3 + Math.random() * 7, uz * (1 + Math.random() * 4),
        5 + Math.random() * 5, 8 + Math.random() * 6, 0.5);
    }
  }

  /** Fim do desabamento: a nuvem rola pela rua em todas as direções e sobe devagar. */
  private surge(st: BState, y: number, power: number) {
    const n = Math.round(40 + 50 * Math.min(2, power));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const [px, pz, ux, uz] = this.facade(st, a);
      const s = 12 + Math.random() * 22 * Math.min(1.5, power);
      this.cloud(st, px - ux * 2, y + Math.random() * 3, pz - uz * 2, ux * s, 0.3 + Math.random() * 1.5, uz * s, 5 + Math.random() * 6, 7 + Math.random() * 6, 0.45);
    }
    for (let i = 0; i < 26 * Math.min(2, power); i++) {
      this.cloud(st, st.cx + (Math.random() - .5) * st.hx * 2, y + 2 + Math.random() * 12, st.cz + (Math.random() - .5) * st.hz * 2,
        (Math.random() - .5) * 3, 1.5 + Math.random() * 3, (Math.random() - .5) * 3, 7 + Math.random() * 7, 8 + Math.random() * 6, 0.4);
    }
  }

  private dist(x: number, y: number, z: number) { return this.g.render.camera.position.distanceTo(_p.set(x, y, z)); }
  private near(d: number) { return 1 - Math.min(1, d / 320); }

  /** Rebobinar: os pedaços de prédio caindo ou tombando que `pick` escolher saem da física (e da cena, no done).
   *  Em casa o grupo fica na pose identidade (as fatias já estão nas coordenadas do mundo). */
  detachMoving(pick: (p: THREE.Vector3, r: number) => boolean): Detached[] {
    const out: Detached[] = [];
    const scene = this.g.render.scene;
    const take = (grp: THREE.Group, slices: Slice[], st: BState, blk: Block) => {
      const box = new THREE.Box3().setFromObject(grp);
      if (box.isEmpty()) return false;
      const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      if (!pick(c, size.length() * 0.5)) return false;
      let count = 0;
      for (const s of slices) count += s.count;
      const n = Math.min(240, Math.max(16, (count / 40) | 0)), pts = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        pts[k * 3] = box.min.x + Math.random() * size.x;
        pts[k * 3 + 1] = box.min.y + Math.random() * size.y;
        pts[k * 3 + 2] = box.min.z + Math.random() * size.z;
      }
      // casa: as células das fatias que ainda estão no grupo
      let tot = 0;
      for (const s of slices) tot += s.cells.length;
      const cells = new Int32Array(tot), mats = new Uint8Array(tot), lc = new THREE.Vector3();
      let m = 0;
      for (const s of slices) for (let k = 0; k < s.cells.length; k++) {
        const li = s.cells[k], mt = blk.mat[li];
        if (!mt) continue;
        const x = li % blk.nx, y = (li / (blk.nx * blk.nz)) | 0, z = ((li / blk.nx) | 0) % blk.nz;
        const wx = blk.ox + x, wy = blk.oy + y, wz = blk.oz + z;
        if (wx < 0 || wy < 0 || wz < 0 || wx >= SX || wy >= SY || wz >= SZ) continue;
        cells[m] = wx + SX * wz + DY * wy; mats[m] = mt; m++;
        lc.x += wx + 0.5; lc.y += wy + 0.5; lc.z += wz + 0.5;
      }
      if (m) lc.divideScalar(m);
      const home: HomeInfo = { p: new THREE.Vector3(), q: new THREE.Quaternion(), lc, cells: cells.subarray(0, m), mats: mats.subarray(0, m) };
      out.push({ obj: grp, c, count, pts, done: () => { scene.remove(grp); for (const s of slices) this.disposeSlice(s); }, home });
      st.busy = false;
      return true;
    };
    this.falls = this.falls.filter((f) => !take(f.grp, f.slices, f.st, f.block));
    this.tilts = this.tilts.filter((t) => !take(t.grp, t.slices, t.st, t.block));
    return out;
  }

  /** Restaurar: prédio que tinha desabado e foi remontado volta a ser vigiado com todos os andares. */
  rearm() {
    const mat = this.g.world.mat;
    for (const st of this.list) {
      const F = st.b.ys.length - 1;
      if (st.busy || (st.floors === F && !st.down)) continue;
      let ok = true;
      for (let s = 0; s < F && ok; s++) {
        const sup = st.b.sup[s];
        let have = 0;
        for (let k = 0; k < sup.length; k++) if (mat[sup[k]]) have++;
        ok = have >= sup.length * 0.97;
      }
      if (ok) { st.floors = F; st.down = false; st.dirty = false; }
    }
  }

  clear() {
    const scene = this.g.render.scene;
    for (const f of this.falls) { scene.remove(f.grp); for (const s of f.slices) this.disposeSlice(s); }
    for (const t of this.tilts) { scene.remove(t.grp); for (const s of t.slices) this.disposeSlice(s); }
    this.falls.length = 0; this.tilts.length = 0;
    for (const st of this.list) { st.busy = false; st.dirty = false; }
    this.anyDirty = false;
  }
}

void SZ;
