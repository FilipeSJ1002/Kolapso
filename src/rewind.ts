// Rebobinar: o mundo volta a ser como nasceu. Entulho, pedaços soltos e cacos se desfazem em farelos que voam de
// volta para o lugar — de baixo para cima, como um filme passando ao contrário — até tudo ficar de pé de novo.
// O mapa inteiro (R duas vezes, ou "Rebobinar" na pausa) ou só uma área (ferramenta Restaurar).
//
// Como funciona: logo depois de gerar o mapa guardamos uma cópia dele. Rebobinar compara o mundo com a cópia e
// agenda o conserto em blocos (de 1, 2 ou 4 voxels de lado, conforme o tamanho do estrago). Cada bloco que falta
// chega voando como um farelo, saindo do entulho mais perto (que some quando o farelo sai), de um pedaço que está
// se desfazendo ou, se não tiver nada por perto, juntando-se do ar. O entulho que sobrar some de cima para baixo.
import * as THREE from 'three';
import { SX, SY, SZ, N, DY, DZ, CS, CX, CZ } from './config';
import { INVIS, WATERY, SOLID, voxelColorLinear } from './materials';
import { F_QUEUED, type ChangeListener } from './world';
import { P_NOSETTLE, P_KEEP } from './debris';
import type { Game } from './game';

const MAXC = 16384;                        // farelos no ar (ou pousados esperando a malha) ao mesmo tempo
const EMAX = 16384;                        // pontos de onde saem farelos (pedaços se desfazendo)
const GC = 16, GX = SX / GC, GZ = SZ / GC; // grade das fontes (colunas de 16×16)
const TICK = 1 / 60;                       // resolução da agenda
const MX = SX >> 2, MY = SY >> 2, MZ = SZ >> 2;  // macroblocos de 4³: só varre de novo onde mudou

// o que falta fazer em cada voxel (P_HOME: volta junto com um pedaço inteiro que está voando para casa)
const P_ADD = 1, P_REM = 2, P_FIX = 3, P_WADD = 4, P_WREM = 5, P_HOME = 6;
// tarefas: montar (falta voxel ou ele mudou de cor), limpar entulho, voltar água, tirar água derramada
const O_BUILD = 0, O_CLEAR = 1, O_WADD = 2, O_WREM = 3;
const CODES = [(1 << P_ADD) | (1 << P_FIX), 1 << P_REM, 1 << P_WADD, 1 << P_WREM];

export interface Region { x: number; y: number; z: number; r: number }

/** Onde um pedaço solto estava quando o mapa nasceu: pose do objeto em casa, centro local e as células dele. */
export interface HomeInfo { p: THREE.Vector3; q: THREE.Quaternion; lc: THREE.Vector3; cells: Int32Array; mats: Uint8Array }

/** Algo que sai da física (corpo solto, pedaço de prédio caindo): volta voando para casa ou some encolhendo. */
export interface Detached { obj: THREE.Object3D; c: THREE.Vector3; count: number; pts: Float32Array; done: () => void; home?: HomeInfo }

/** Pedaço inteiro voltando para o lugar (como o filme ao contrário): sobe num arco, gira de volta e encaixa. */
interface Home {
  obj: THREE.Object3D; done: () => void; count: number;
  c1: THREE.Vector3; q1: THREE.Quaternion;   // centro e giro agora
  c0: THREE.Vector3; q0: THREE.Quaternion;   // centro e giro em casa
  lc: THREE.Vector3; h: THREE.Vector3;       // centro no espaço do objeto; ponto de controle do arco
  cells: Int32Array; ybase: number;
  t0: number; dur: number;
  /** 0 esperando/voando, 1 encaixado esperando a malha do mundo, 2 pronto */
  st: number; parkT: number; chunks: Int32Array; planned: boolean;
  /** pedaço que estava assentado no mundo: na hora de levantar, esses voxels saem dali (rem: volta o que era
   *  antes, normalmente ar; air: fica vazio até o farelo do original chegar) */
  lift: { rem: Int32Array; air: Int32Array } | null;
}

interface Fade {
  obj: THREE.Object3D; p0: THREE.Vector3; s0: THREE.Vector3; c: THREE.Vector3;
  t0: number; dur: number; k: number; done: (() => void) | null;
  /** encolhe em volta do centro c (mexe a posição); senão só a escala */
  pos: boolean;
  /** cresce em vez de sumir (carro voltando) */
  grow: boolean;
}

/** Tarefas em blocos (arrays que crescem). */
class Ops {
  n = 0;
  x = new Int16Array(4096); y = new Int16Array(4096); z = new Int16Array(4096);
  b = new Uint8Array(4096); kind = new Uint8Array(4096); crumb = new Uint8Array(4096);
  /** 0 a fazer, 1 feita, 2 farelo voando */
  done = new Uint8Array(4096);
  /** fila de entulho por coluna da grade (o de cima primeiro) */
  next = new Int32Array(4096);

  push(x: number, y: number, z: number, b: number, kind: number, crumb: number) {
    if (this.n === this.x.length) this.grow();
    const k = this.n++;
    this.x[k] = x; this.y[k] = y; this.z[k] = z; this.b[k] = b; this.kind[k] = kind; this.crumb[k] = crumb;
    this.done[k] = 0; this.next[k] = -1;
    return k;
  }

  private grow() {
    const L = this.x.length * 2;
    const g16 = (a: Int16Array) => { const c = new Int16Array(L); c.set(a); return c; };
    const g8 = (a: Uint8Array) => { const c = new Uint8Array(L); c.set(a); return c; };
    this.x = g16(this.x); this.y = g16(this.y); this.z = g16(this.z);
    this.b = g8(this.b); this.kind = g8(this.kind); this.crumb = g8(this.crumb); this.done = g8(this.done);
    const nx = new Int32Array(L); nx.set(this.next); this.next = nx;
  }
}

const easeIn = (k: number) => k * k * k;
const _c = new THREE.Vector3(), _q = new THREE.Quaternion();
const backOut = (k: number) => { const t = k - 1; return 1 + 2.70158 * t * t * t + 1.70158 * t * t; };

export class Rewind {
  /** o mapa como nasceu */
  mat0: Uint8Array | null = null;
  private tint0: Uint8Array | null = null;
  private flags0: Uint8Array | null = null;
  private pend: Uint8Array | null = null;
  private macro = new Uint8Array(MX * MY * MZ);
  private ops = new Ops();
  private sched = new Map<number, number[]>();
  private tickNext = 0;
  private srcHead = new Int32Array(GX * GZ).fill(-1);
  private emX = new Float32Array(EMAX); private emY = new Float32Array(EMAX); private emZ = new Float32Array(EMAX);
  private emD = new Int32Array(EMAX); private emU = new Float32Array(EMAX);
  private emN = 0;
  private emCell: number[][] = Array.from({ length: GX * GZ }, () => []);
  private fades: Fade[] = [];
  private homes: Home[] = [];
  time = 0;
  /** rebobinando o mapa inteiro (os outros sistemas esperam) */
  global = false;
  /** duração do rebobinar inteiro */
  T = 0;
  private tStart = 0;
  private tEnd = 0;
  private globalN = 0;
  /** voxels remontados até agora (conquista) */
  restored = 0;
  /** terminou o rebobinar inteiro (quantos voxels voltaram) */
  onDone: ((n: number) => void) | null = null;
  private saved: ChangeListener | null = null;
  private crit0 = 0;
  private cars0: THREE.Vector3[] = [];
  private keepCars: THREE.Vector3[] = [];
  private carsDirty = false;
  private rearm = false;
  // ---------- farelos voando ----------
  n = 0;
  private sx = new Float32Array(MAXC); private sy = new Float32Array(MAXC); private sz = new Float32Array(MAXC);
  private hx = new Float32Array(MAXC); private hy = new Float32Array(MAXC); private hz = new Float32Array(MAXC);
  private tx = new Float32Array(MAXC); private ty = new Float32Array(MAXC); private tz = new Float32Array(MAXC);
  private t0 = new Float32Array(MAXC); private du = new Float32Array(MAXC);
  private ax = new Float32Array(MAXC); private ay = new Float32Array(MAXC); private az = new Float32Array(MAXC);
  private spin = new Float32Array(MAXC); private size = new Float32Array(MAXC);
  /** 0 voando para o lugar, 1 pousado esperando a malha do mundo, 2 sumindo (entulho que sobrou) */
  private st = new Uint8Array(MAXC);
  private cop = new Int32Array(MAXC);
  private chunk = new Int32Array(MAXC);
  private cA = new Float32Array(MAXC * 3); private cB = new Float32Array(MAXC * 3);
  private col: Float32Array;
  mesh: THREE.InstancedMesh;
  private landed = 0;
  private landX = 0; private landY = 0; private landZ = 0;
  private clickT = 0;

  constructor(public g: Game) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, emissive: 0xffe2b0, emissiveIntensity: 0.05 });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, MAXC);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.col = new Float32Array(MAXC * 3);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(this.col, 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    g.render.scene.add(this.mesh);
  }

  /** Guarda o mapa como nasceu (logo depois de gerar, antes dos carros porem o fantasma de colisão). */
  snapshot() {
    this.cancel();
    const w = this.g.world;
    if (!this.mat0) { this.mat0 = new Uint8Array(N); this.tint0 = new Uint8Array(N); this.flags0 = new Uint8Array(N); }
    this.mat0.set(w.mat); this.tint0!.set(w.tint); this.flags0!.set(w.flags);
  }

  /** Mapa pronto: quantos bichos e onde estavam os carros (para saber depois o que mudou). */
  afterBuild() {
    this.crit0 = this.g.critters.list.length;
    this.cars0 = this.g.vehicles.list.map((c) => c.pos.clone());
  }

  get progress() { return this.global ? Math.min(1, (this.time - this.tStart) / this.T) : 0; }

  /** Começa a rebobinar (reg = só aquela esfera). Devolve quantos voxels vão voltar (0 = nada mudou). */
  start(reg: Region | null): number {
    if (!this.mat0 || this.global) return 0;
    if (!this.pend) this.pend = new Uint8Array(N);
    return reg ? this.startRegion(reg) : this.startGlobal();
  }

  /** Para tudo (mapa novo): o que estava se desfazendo some de vez. */
  cancel() {
    if (this.saved) { this.g.world.listener = this.saved; this.saved = null; }
    this.global = false;
    this.sched.clear();
    this.ops.n = 0;
    this.srcHead.fill(-1);
    for (const f of this.fades) if (f.k < 1) {
      if (f.grow) f.obj.scale.copy(f.s0);
      else { f.obj.visible = false; f.done?.(); }
    }
    this.fades.length = 0;
    for (const h of this.homes) if (h.st !== 2) { h.obj.visible = false; h.done(); }
    this.homes.length = 0;
    this.clearEmitters();
    this.n = 0; this.mesh.count = 0;
    if (this.pend) this.pend.fill(0);
    this.macro.fill(0);
    this.rearm = false;
  }

  // ======================= começo =======================
  private startGlobal() {
    const g = this.g, w = g.world;
    const c = this.scanAll();
    const vox = c.add + c.rem + c.fix + c.wadd + c.wrem;
    // carros: os intactos ficam; os amassados (ou que andaram) encolhem agora e voltam no fim
    const keep: THREE.Vector3[] = [], hurt: typeof g.vehicles.list = [];
    for (const car of g.vehicles.list) {
      const home = this.cars0.some((p) => p.distanceToSquared(car.pos) < 6.25);
      if (car.shared && !car.dead && car.burn <= 0 && home) keep.push(car.pos.clone()); else hurt.push(car);
    }
    this.carsDirty = hurt.length > 0 || g.vehicles.list.length !== this.cars0.length;
    const boatsHurt = g.boats.list.some((b) => !b.alive || b.count < b.total || b.doomT >= 0);
    const moving = g.bodies.list.length + g.city.falls.length + g.city.tilts.length + g.debris.n;
    if (!vox && !moving && !this.carsDirty && !boatsHurt) return 0;
    this.global = true;
    this.globalN = vox;
    this.saved = w.listener; w.listener = null;
    // pedaços inteiros que ainda estão como nasceram voltam voando para casa; o resto se desfaz
    const rest = this.planHomes(this.detachParts(null));
    this.planBaked(null);
    // farelo de 1 voxel se couber; de 2 ou 4 quando o estrago é enorme (buraco negro, chuva de meteoros...)
    const b = c.add <= 70000 ? 1 : c.add <= 380000 ? 2 : 4;
    const L = this.blocks(b);
    let crumbs = 0;
    for (const op of L.build) crumbs += this.ops.crumb[op];
    this.T = Math.min(7.5, Math.max(2.8, 2.4 + crumbs / 15000));
    const now = this.time, pre = 0.3, fly = 0.95, span = this.T - pre - fly;
    this.tStart = now; this.tEnd = now + this.T;
    const frac = (k: number, n: number) => (n > 1 ? k / (n - 1) : 0);
    const tb = (k: number) => now + pre + span * frac(k, L.build.length);
    // de baixo para cima; o entulho some de cima para baixo; a água derramada some logo e a de verdade volta no fim
    L.build.forEach((op, k) => this.at(tb(k) + (Math.random() - 0.5) * 0.06, op));
    L.clear.forEach((op, k) => this.at(now + 0.12 + span * 0.85 * (1 - frac(k, L.clear.length)), op));
    L.wrem.forEach((op, k) => this.at(now + 0.05 + span * 0.4 * (1 - frac(k, L.wrem.length)), op));
    L.wadd.forEach((op, k) => this.at(now + this.T - 1.0 + 0.85 * frac(k, L.wadd.length), op));
    this.flyHome(L.build, tb, 0.25);
    this.dissolve(rest, null);
    for (const car of hurt) this.fade(car.root, car.pos.clone(), now + Math.random() * 0.3, 0.8, null, false);
    this.keepCars = keep;
    g.fire.clear();
    return Math.max(1, vox);
  }

  private startRegion(reg: Region) {
    const c = this.scanRegion(reg);
    let vox = c.add + c.rem + c.fix + c.wadd + c.wrem;
    const h0 = this.homes.length;
    const rest = this.planHomes(this.detachParts(reg));
    this.planBaked(reg);
    for (let k = h0; k < this.homes.length; k++) vox += this.homes[k].cells.length;
    this.dissolve(rest, reg);
    if (!vox) return 0;
    const L = this.blocks(1);
    const now = this.time;
    const span = Math.min(1.4, Math.max(0.12, L.build.length / 2600));
    const frac = (k: number, n: number) => (n > 1 ? k / (n - 1) : 0);
    const tb = (k: number) => now + 0.03 + span * frac(k, L.build.length);
    L.build.forEach((op, k) => this.at(tb(k), op));
    L.clear.forEach((op, k) => this.at(now + 0.02 + span * 0.6 * (1 - frac(k, L.clear.length)), op));
    L.wrem.forEach((op) => this.at(now + 0.02, op));
    L.wadd.forEach((op, k) => this.at(now + span + 0.5 + 0.3 * frac(k, L.wadd.length), op));
    this.flyHome(L.build, tb, 0.04);
    this.rearm = true;
    return vox;
  }

  /** Compara o mundo inteiro com o original e marca o que precisa voltar. */
  private scanAll() {
    const w = this.g.world, mat = w.mat, tint = w.tint, flags = w.flags, stain = w.stain;
    const m0a = this.mat0!, t0a = this.tint0!, f0a = this.flags0!, pend = this.pend!, macro = this.macro;
    const c = { add: 0, rem: 0, fix: 0, wadd: 0, wrem: 0 };
    let i = 0;
    for (let y = 0; y < SY; y++) {
      const my = (y >> 2) * MX * MZ;
      for (let z = 0; z < SZ; z++) {
        const mz = my + (z >> 2) * MX;
        for (let x = 0; x < SX; x++, i++) {
          const m = mat[i], m0 = m0a[i];
          let p: number;
          if (m === m0) {
            if (m === 0) continue;
            if (tint[i] === t0a[i] && stain[i] === 0 && ((flags[i] ^ f0a[i]) & ~F_QUEUED) === 0) continue;
            p = P_FIX;
          } else {
            if (INVIS[m] || INVIS[m0]) continue;
            if (WATERY[m0]) p = m === 0 ? P_WADD : P_REM;
            else if (WATERY[m]) p = m0 === 0 ? P_WREM : P_ADD;
            else p = m0 === 0 ? P_REM : P_ADD;
          }
          if (pend[i]) continue;
          pend[i] = p;
          macro[mz + (x >> 2)] = 1;
          if (p === P_ADD) c.add++; else if (p === P_REM) c.rem++; else if (p === P_FIX) c.fix++; else if (p === P_WADD) c.wadd++; else c.wrem++;
        }
      }
    }
    return c;
  }

  /** Mesma coisa, só dentro da esfera. */
  private scanRegion(reg: Region) {
    const w = this.g.world, mat = w.mat, tint = w.tint, flags = w.flags, stain = w.stain;
    const m0a = this.mat0!, t0a = this.tint0!, f0a = this.flags0!, pend = this.pend!, macro = this.macro;
    const c = { add: 0, rem: 0, fix: 0, wadd: 0, wrem: 0 };
    const r = reg.r, r2 = r * r;
    const x0 = Math.max(0, Math.floor(reg.x - r)), x1 = Math.min(SX - 1, Math.floor(reg.x + r));
    const y0 = Math.max(0, Math.floor(reg.y - r)), y1 = Math.min(SY - 1, Math.floor(reg.y + r));
    const z0 = Math.max(0, Math.floor(reg.z - r)), z1 = Math.min(SZ - 1, Math.floor(reg.z + r));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - reg.y;
      for (let z = z0; z <= z1; z++) {
        const dz = z + 0.5 - reg.z;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - reg.x;
          if (dx * dx + dy * dy + dz * dz > r2) continue;
          const i = x + DZ * z + DY * y;
          const m = mat[i], m0 = m0a[i];
          let p: number;
          if (m === m0) {
            if (m === 0) continue;
            if (tint[i] === t0a[i] && stain[i] === 0 && ((flags[i] ^ f0a[i]) & ~F_QUEUED) === 0) continue;
            p = P_FIX;
          } else {
            if (INVIS[m] || INVIS[m0]) continue;
            if (WATERY[m0]) p = m === 0 ? P_WADD : P_REM;
            else if (WATERY[m]) p = m0 === 0 ? P_WREM : P_ADD;
            else p = m0 === 0 ? P_REM : P_ADD;
          }
          if (pend[i]) continue;
          pend[i] = p;
          macro[(x >> 2) + MX * ((z >> 2) + MZ * (y >> 2))] = 1;
          if (p === P_ADD) c.add++; else if (p === P_REM) c.rem++; else if (p === P_FIX) c.fix++; else if (p === P_WADD) c.wadd++; else c.wrem++;
        }
      }
    }
    return c;
  }

  /** Junta o que foi marcado em blocos de b³ (de baixo para cima) e cria as tarefas. */
  private blocks(b: number) {
    const L = { build: [] as number[], clear: [] as number[], wadd: [] as number[], wrem: [] as number[] };
    const pend = this.pend!, macro = this.macro, o = this.ops;
    for (let my = 0; my < MY; my++) for (let mz = 0; mz < MZ; mz++) for (let mx = 0; mx < MX; mx++) {
      const mi = mx + MX * (mz + MZ * my);
      if (!macro[mi]) continue;
      macro[mi] = 0;
      const X0 = mx << 2, Y0 = my << 2, Z0 = mz << 2;
      for (let by = Y0; by < Y0 + 4; by += b) for (let bz = Z0; bz < Z0 + 4; bz += b) for (let bx = X0; bx < X0 + 4; bx += b) {
        let mask = 0;
        for (let y = by; y < by + b; y++) for (let z = bz; z < bz + b; z++) {
          let i = bx + DZ * z + DY * y;
          for (let x = 0; x < b; x++, i++) if (pend[i]) mask |= 1 << pend[i];
        }
        if (!mask) continue;
        if (mask & CODES[O_BUILD]) L.build.push(o.push(bx, by, bz, b, O_BUILD, mask & (1 << P_ADD) ? 1 : 0));
        if (mask & CODES[O_CLEAR]) {
          const op = o.push(bx, by, bz, b, O_CLEAR, 0);
          L.clear.push(op);
          const cell = ((bx / GC) | 0) + GX * ((bz / GC) | 0);
          o.next[op] = this.srcHead[cell]; this.srcHead[cell] = op;
        }
        if (mask & CODES[O_WADD]) L.wadd.push(o.push(bx, by, bz, b, O_WADD, 0));
        if (mask & CODES[O_WREM]) L.wrem.push(o.push(bx, by, bz, b, O_WREM, 0));
      }
    }
    return L;
  }

  /** Corpos soltos e pedaços de prédio caindo por perto saem da física. */
  private detachParts(reg: Region | null): Detached[] {
    const g = this.g;
    const near = (p: THREE.Vector3, r: number) => !reg || Math.hypot(p.x - reg.x, p.y - reg.y, p.z - reg.z) < reg.r * 1.3 + r * 0.6;
    return [...g.bodies.detach(near), ...g.city.detachMoving(near)];
  }

  /** O voxel está diferente do original (e não é o fantasma de um carro passando)? */
  private differs(i: number) {
    const w = this.g.world, m = w.mat[i];
    if (INVIS[m]) return false;
    return m !== this.mat0![i] || w.tint[i] !== this.tint0![i] || w.stain[i] !== 0;
  }

  /** Quem ainda é (quase todo) do jeito que nasceu volta inteiro para casa: as células dele saem da lista dos
   *  farelos (P_HOME) e voltam ao mundo quando ele encaixa. Devolve os que não têm casa (vão se desfazer). */
  private planHomes(parts: Detached[]) {
    const rest: Detached[] = [];
    const m0a = this.mat0!, pend = this.pend!;
    for (const p of parts) {
      const hm = p.home;
      if (!hm || !hm.cells.length) { rest.push(p); continue; }
      let ok = 0;
      for (let k = 0; k < hm.cells.length; k++) { const m0 = m0a[hm.cells[k]]; if (m0 && m0 === hm.mats[k]) ok++; }
      if (ok < hm.cells.length * 0.6) { rest.push(p); continue; }
      const cells: number[] = [];
      let ybase = SY;
      for (let k = 0; k < hm.cells.length; k++) {
        const i = hm.cells[k];
        if (m0a[i] !== hm.mats[k]) continue;
        const pe = pend[i];
        if (pe === P_ADD || pe === P_FIX || (pe === 0 && this.differs(i))) {
          pend[i] = P_HOME; cells.push(i);
          const y = (i / DY) | 0;
          if (y < ybase) ybase = y;
        }
      }
      if (!cells.length) { rest.push(p); continue; }
      const obj = p.obj, lc = hm.lc.clone();
      this.homes.push({
        obj, done: p.done, count: p.count,
        c1: lc.clone().applyQuaternion(obj.quaternion).add(obj.position), q1: obj.quaternion.clone(),
        c0: lc.clone().applyQuaternion(hm.q).add(hm.p), q0: hm.q.clone(),
        lc, h: new THREE.Vector3(), cells: Int32Array.from(cells), ybase,
        t0: 0, dur: 1, st: 0, parkT: 0, chunks: new Int32Array(0), planned: false, lift: null,
      });
    }
    return rest;
  }

  /** Pedaços que já tinham assentado inteiros (viraram entulho no chão): se ainda estão lá do mesmo jeito,
   *  levantam e voltam para casa. Os registros usados (ou que não valem mais) saem da lista. */
  private planBaked(reg: Region | null) {
    const B = this.g.bodies.baked;
    if (!B.length) return 0;
    const w = this.g.world, m0a = this.mat0!, pend = this.pend!;
    let total = 0;
    for (let e = 0; e < B.length; e++) {
      const b = B[e];
      if (reg && Math.hypot(b.pos.x - reg.x, b.pos.y - reg.y, b.pos.z - reg.z) > reg.r * 1.3 + b.r * 0.6) continue;
      B.splice(e, 1); e--;
      let still = 0;
      for (let k = 0; k < b.cells.length; k++) if (w.mat[b.cells[k]] === b.mat[b.li[k]]) still++;
      if (still < b.cells.length * 0.6) continue;
      const { nx, ny, nz, mat } = b;
      let ok = 0, tot = 0;
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const m = mat[x + nx * (z + nz * y)];
        if (!m) continue;
        tot++;
        const wx = b.ox + x, wy = b.oy + y, wz = b.oz + z;
        if (wx < 0 || wy < 0 || wz < 0 || wx >= SX || wy >= SY || wz >= SZ) continue;
        if (m0a[wx + DZ * wz + DY * wy] === m) ok++;
      }
      if (ok < tot * 0.6) continue;
      // onde está agora: sai dali quando levantar
      const rem: number[] = [], air: number[] = [];
      for (let k = 0; k < b.cells.length; k++) {
        const c = b.cells[k];
        if (w.mat[c] !== b.mat[b.li[k]]) continue;
        const pe = pend[c];
        if (pe === P_REM) { pend[c] = 0; rem.push(c); } else if (pe === P_ADD || pe === P_FIX || pe === P_HOME) air.push(c);
      }
      // casa
      const cells: number[] = [];
      let ybase = SY;
      for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const m = mat[x + nx * (z + nz * y)];
        if (!m) continue;
        const wx = b.ox + x, wy = b.oy + y, wz = b.oz + z;
        if (wx < 0 || wy < 0 || wz < 0 || wx >= SX || wy >= SY || wz >= SZ) continue;
        const i = wx + DZ * wz + DY * wy;
        if (m0a[i] !== m) continue;
        const pe = pend[i];
        if (pe === P_ADD || pe === P_FIX || (pe === 0 && this.differs(i))) {
          pend[i] = P_HOME; cells.push(i);
          if (wy < ybase) ybase = wy;
        }
      }
      if (!cells.length && !rem.length && !air.length) continue;
      const gh = this.g.bodies.ghost(b);
      this.homes.push({
        obj: gh.obj, done: gh.done, count: b.count,
        c1: b.pos.clone(), q1: b.quat.clone(),
        c0: new THREE.Vector3(b.ox, b.oy, b.oz).add(b.com), q0: new THREE.Quaternion(),
        lc: new THREE.Vector3(), h: new THREE.Vector3(), cells: Int32Array.from(cells), ybase: cells.length ? ybase : 0,
        t0: 0, dur: 1, st: 0, parkT: 0, chunks: new Int32Array(0), planned: false,
        lift: { rem: Int32Array.from(rem), air: Int32Array.from(air) },
      });
      total += cells.length;
    }
    return total;
  }

  /** Hora de cada pedaço voltar: chega logo depois que a montagem passa pela base dele (o que está embaixo já
   *  está de pé), saindo um pouco depois do começo e subindo devagar num arco. */
  private flyHome(L: number[], timeOf: (k: number) => number, lead: number) {
    const o = this.ops, now = this.time;
    for (const h of this.homes) {
      if (h.planned) continue;
      h.planned = true;
      let tArr = now + lead + 0.6;
      if (L.length && h.ybase > 0) {
        // primeira tarefa numa fileira de macroblocos toda acima da base (a de baixo pode ter voxels abaixo dela);
        // + o voo de um farelo, que pousa um tanto depois de sair
        const row = ((h.ybase - 1) >> 2) + 1;
        let lo = 0, hi = L.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if ((o.y[L[m]] >> 2) < row) lo = m + 1; else hi = m; }
        if (lo > 0) tArr = timeOf(lo - 1) + 0.55;
      }
      const d = h.c1.distanceTo(h.c0);
      h.t0 = now + lead + Math.random() * 0.12;
      h.dur = Math.max(Math.min(1.8, 0.75 + d * 0.02), tArr - h.t0);
      // arco: bem visível nos pedaços pequenos; quase reto nos enormes (topo de prédio sobe direto)
      h.h.copy(h.c1).add(h.c0).multiplyScalar(0.5);
      h.h.y = Math.max(h.c1.y, h.c0.y) + (0.8 + d * 0.16) / (1 + h.count / 2000);
    }
  }

  /** Os que não voltam inteiros (e os cacos por perto) se desfazem em farelo. */
  private dissolve(parts: Detached[], reg: Region | null) {
    const g = this.g, now = this.time;
    for (const p of parts) {
      const t0 = now + Math.random() * (reg ? 0.08 : 0.3);
      const dur = reg ? 0.55 : Math.min(2.4, 0.8 + Math.cbrt(p.count) * 0.05);
      const fi = this.fade(p.obj, p.c, t0, dur, p.done, true);
      for (let j = 0; j + 2 < p.pts.length; j += 3) this.emit(p.pts[j], p.pts[j + 1], p.pts[j + 2], fi, t0 + dur * 0.9);
    }
    // cacos: encolhem e somem depressa (sem virar entulho), e servem de fonte enquanto isso
    const D = g.debris;
    for (let i = 0; i < D.n; i++) {
      if (reg && Math.hypot(D.px[i] - reg.x, D.py[i] - reg.y, D.pz[i] - reg.z) > reg.r * 1.6) continue;
      D.fl[i] = (D.fl[i] & ~P_KEEP) | P_NOSETTLE;
      D.maxLife[i] = Math.min(D.maxLife[i], D.life[i] + 0.7 + Math.random() * 0.5);
      if ((i & 3) === 0) this.emit(D.px[i], D.py[i], D.pz[i], -1, now + 0.6);
    }
  }

  private fade(obj: THREE.Object3D, c: THREE.Vector3, t0: number, dur: number, done: (() => void) | null, pos: boolean, grow = false) {
    this.fades.push({ obj, p0: obj.position.clone(), s0: grow ? new THREE.Vector3(1, 1, 1) : obj.scale.clone(), c, t0, dur, k: 0, done, pos, grow });
    return this.fades.length - 1;
  }

  private emit(x: number, y: number, z: number, fi: number, until: number) {
    if (this.emN >= EMAX) return;
    const e = this.emN++;
    this.emX[e] = x; this.emY[e] = y; this.emZ[e] = z; this.emD[e] = fi; this.emU[e] = until;
    this.emCell[this.cellOf(x, z)].push(e);
  }

  private clearEmitters() {
    this.emN = 0;
    for (const L of this.emCell) L.length = 0;
  }

  private cellOf(x: number, z: number) {
    return Math.min(GX - 1, Math.max(0, (x / GC) | 0)) + GX * Math.min(GZ - 1, Math.max(0, (z / GC) | 0));
  }

  private at(t: number, op: number) {
    const k = Math.max(this.tickNext, Math.round(t / TICK));
    let a = this.sched.get(k);
    if (!a) { a = []; this.sched.set(k, a); }
    a.push(op);
  }

  // ======================= tarefas =======================
  private run(op: number) {
    const o = this.ops;
    if (o.done[op]) return;
    const kind = o.kind[op];
    if (kind === O_BUILD) {
      if (o.crumb[op] && this.n < MAXC) this.launch(op);
      else this.apply(op);
    } else if (kind === O_CLEAR) this.vanish(op);
    else this.apply(op);
  }

  /** Resolve o bloco: cada voxel marcado volta a ser o que era. */
  private apply(op: number) {
    const o = this.ops;
    if (o.done[op] === 1) return 0;
    o.done[op] = 1;
    const mask = CODES[o.kind[op]], b = o.b[op], pend = this.pend!;
    const X = o.x[op], Y = o.y[op], Z = o.z[op];
    let n = 0;
    for (let y = Y; y < Y + b; y++) for (let z = Z; z < Z + b; z++) {
      let i = X + DZ * z + DY * y;
      for (let x = X; x < X + b; x++, i++) {
        const p = pend[i];
        if (!p || !((1 << p) & mask)) continue;
        pend[i] = 0;
        if (this.put(i, x, y, z)) n++;
      }
    }
    this.restored += n;
    return n;
  }

  private put(i: number, x: number, y: number, z: number) {
    const w = this.g.world;
    if (INVIS[w.mat[i]]) return false;   // um carro está passando por ali: deixa (o acerto final resolve)
    w.mat[i] = this.mat0![i]; w.tint[i] = this.tint0![i]; w.stain[i] = 0;
    w.flags[i] = (this.flags0![i] & ~F_QUEUED) | (w.flags[i] & F_QUEUED);
    w.markDirty(x, y, z, true);
    return true;
  }

  private firstCell(op: number, mask: number) {
    const o = this.ops, b = o.b[op], pend = this.pend!;
    const X = o.x[op], Y = o.y[op], Z = o.z[op];
    for (let y = Y; y < Y + b; y++) for (let z = Z; z < Z + b; z++) {
      let i = X + DZ * z + DY * y;
      for (let x = 0; x < b; x++, i++) { const p = pend[i]; if (p && (1 << p) & mask) return i; }
    }
    return -1;
  }

  /** Um farelo sai de algum lugar e voa até o bloco; quando pousa, o bloco volta. */
  private launch(op: number) {
    const o = this.ops, b = o.b[op];
    const ci = this.firstCell(op, 1 << P_ADD);
    if (ci < 0) { this.apply(op); return; }
    const i = this.n++;
    const tx = o.x[op] + b * 0.5, ty = o.y[op] + b * 0.5, tz = o.z[op] + b * 0.5;
    this.tx[i] = tx; this.ty[i] = ty; this.tz[i] = tz;
    const cy = (ci / DY) | 0, rr = ci - cy * DY, cz = (rr / SX) | 0, cx = rr - cz * SX;
    voxelColorLinear(this.mat0![ci], cx, cy, cz, this.tint0![ci], this.cB, i * 3);
    this.cA[i * 3] = this.cB[i * 3]; this.cA[i * 3 + 1] = this.cB[i * 3 + 1]; this.cA[i * 3 + 2] = this.cB[i * 3 + 2];
    this.source(tx, ty, tz, i);
    const dx = tx - this.sx[i], dy = ty - this.sy[i], dz = tz - this.sz[i];
    const d = Math.hypot(dx, dy, dz) || 1, dh = Math.hypot(dx, dz) || 1;
    const sw = (Math.random() - 0.5) * d * 0.35;
    this.hx[i] = (this.sx[i] + tx) * 0.5 - (dz / dh) * sw;
    this.hz[i] = (this.sz[i] + tz) * 0.5 + (dx / dh) * sw;
    this.hy[i] = Math.max(this.sy[i], ty) + 0.8 + d * 0.22;
    this.t0[i] = this.time;
    this.du[i] = Math.min(1.0, 0.4 + d * 0.012) * (0.85 + Math.random() * 0.3);
    let a = Math.random() - 0.5, bb = Math.random() - 0.5, c = Math.random() - 0.5;
    const l = Math.hypot(a, bb, c) || 1; a /= l; bb /= l; c /= l;
    this.ax[i] = a; this.ay[i] = bb; this.az[i] = c;
    this.spin[i] = (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 8);
    this.size[i] = b;
    this.st[i] = 0;
    this.cop[i] = op;
    o.done[op] = 2;
    if (Math.random() < 0.02) this.g.fx.glint(this.sx[i], this.sy[i], this.sz[i]);
  }

  /** De onde vem o farelo: entulho perto (que some agora), um pedaço se desfazendo, ou do ar em volta. */
  private source(tx: number, ty: number, tz: number, i: number) {
    const gx = Math.min(GX - 1, Math.max(0, (tx / GC) | 0)), gz = Math.min(GZ - 1, Math.max(0, (tz / GC) | 0));
    const o = this.ops, w = this.g.world;
    for (let ring = 0; ring <= 3; ring++) {
      for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const cx = gx + dx, cz = gz + dz;
        if (cx < 0 || cz < 0 || cx >= GX || cz >= GZ) continue;
        const cell = cx + GX * cz;
        let op = this.srcHead[cell];
        while (op >= 0 && o.done[op]) op = o.next[op];
        if (op < 0) { this.srcHead[cell] = -1; continue; }
        this.srcHead[cell] = o.next[op];
        const ri = this.firstCell(op, 1 << P_REM);
        if (ri >= 0) {
          const ry = (ri / DY) | 0, r2 = ri - ry * DY, rz = (r2 / SX) | 0, rx = r2 - rz * SX;
          if (w.mat[ri]) voxelColorLinear(w.mat[ri], rx, ry, rz, w.tint[ri], this.cA, i * 3);
        }
        const b = o.b[op];
        this.sx[i] = o.x[op] + b * 0.5; this.sy[i] = o.y[op] + b * 0.5; this.sz[i] = o.z[op] + b * 0.5;
        this.apply(op);
        return;
      }
    }
    const now = this.time;
    for (let ring = 0; ring <= 4; ring++) {
      for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const cx = gx + dx, cz = gz + dz;
        if (cx < 0 || cz < 0 || cx >= GX || cz >= GZ) continue;
        const L = this.emCell[cx + GX * cz];
        let tries = 4;
        while (L.length && tries-- > 0) {
          const j = (Math.random() * L.length) | 0, e = L[j];
          if (this.emU[e] < now) { L[j] = L[L.length - 1]; L.pop(); continue; }
          let x = this.emX[e], y = this.emY[e], z = this.emZ[e];
          const fi = this.emD[e];
          if (fi >= 0 && this.fades[fi]) {
            const f = this.fades[fi], s = 1 - easeIn(f.k);
            x = f.c.x + (x - f.c.x) * s; y = f.c.y + (y - f.c.y) * s; z = f.c.z + (z - f.c.z) * s;
          }
          this.sx[i] = x; this.sy[i] = y; this.sz[i] = z;
          return;
        }
      }
    }
    // do ar: poeira se juntando em volta do lugar
    const a = Math.random() * Math.PI * 2, d = 3 + Math.random() * 7;
    this.sx[i] = tx + Math.cos(a) * d; this.sy[i] = ty + (Math.random() - 0.65) * d; this.sz[i] = tz + Math.sin(a) * d;
  }

  /** Entulho que ninguém usou: some (às vezes subindo como farelo que se apaga). */
  private vanish(op: number) {
    const o = this.ops;
    if (o.done[op]) return;
    const ri = this.firstCell(op, 1 << P_REM);
    if (ri >= 0 && this.n < MAXC * 0.8 && Math.random() < 0.45) {
      const w = this.g.world, m = w.mat[ri];
      if (m && SOLID[m]) {
        const i = this.n++, b = o.b[op];
        const ry = (ri / DY) | 0, r2 = ri - ry * DY, rz = (r2 / SX) | 0, rx = r2 - rz * SX;
        voxelColorLinear(m, rx, ry, rz, w.tint[ri], this.cA, i * 3);
        this.cB[i * 3] = this.cA[i * 3]; this.cB[i * 3 + 1] = this.cA[i * 3 + 1]; this.cB[i * 3 + 2] = this.cA[i * 3 + 2];
        const x = o.x[op] + b * 0.5, y = o.y[op] + b * 0.5, z = o.z[op] + b * 0.5;
        this.sx[i] = x; this.sy[i] = y; this.sz[i] = z;
        this.tx[i] = x + (Math.random() - 0.5) * 3; this.ty[i] = y + 2.5 + Math.random() * 3; this.tz[i] = z + (Math.random() - 0.5) * 3;
        this.hx[i] = (x + this.tx[i]) * 0.5; this.hy[i] = this.ty[i]; this.hz[i] = (z + this.tz[i]) * 0.5;
        this.t0[i] = this.time; this.du[i] = 0.45 + Math.random() * 0.35;
        this.ax[i] = 0; this.ay[i] = 1; this.az[i] = 0; this.spin[i] = (Math.random() - 0.5) * 10;
        this.size[i] = b * 0.9; this.st[i] = 2; this.cop[i] = -1;
      }
    }
    this.apply(op);
  }

  // ======================= todo quadro =======================
  update(dt: number) {
    this.time += dt;
    const now = this.time;
    const cur = Math.floor(now / TICK);
    if (!this.sched.size) this.tickNext = cur + 1;
    else for (; this.tickNext <= cur; this.tickNext++) {
      const a = this.sched.get(this.tickNext);
      if (!a) continue;
      this.sched.delete(this.tickNext);
      for (const op of a) this.run(op);
    }
    if (this.fades.length) this.updateFades(now);
    const homing = this.homes.length > 0 && this.updateHomes(now, dt);
    if (this.n) this.updateCrumbs(now, dt);
    else if (this.mesh.count) this.mesh.count = 0;
    if (this.global) {
      if (now >= this.tEnd && !this.sched.size && !this.n && !homing && this.fades.every((f) => f.k >= 1 || f.grow)) this.finishGlobal();
    } else if (!this.sched.size && !this.n && !homing) {
      if (this.homes.length) this.homes.length = 0;
      if (this.rearm) { this.rearm = false; this.g.city.rearm(); this.g.relight(false); }
      if (this.ops.n && !this.fades.some((f) => f.k < 1)) { this.ops.n = 0; this.srcHead.fill(-1); }
    }
  }

  /** Pedaços voltando para casa. Devolve se ainda tem algum a caminho (ou esperando a malha). */
  private updateHomes(now: number, dt: number) {
    const dirty = this.g.world.dirty, pend = this.pend!;
    let busy = false;
    for (const h of this.homes) {
      if (h.st === 2) continue;
      busy = true;
      if (h.st === 1) {
        // encaixado: some quando a malha do mundo já mostra os voxels dele
        h.parkT += dt;
        let clean = true;
        for (let k = 0; k < h.chunks.length; k++) if (dirty[h.chunks[k]]) { clean = false; break; }
        if (clean || h.parkT > 0.8) { h.obj.visible = false; h.done(); h.st = 2; }
        continue;
      }
      if (now < h.t0) continue;
      if (h.lift) {
        // levanta: os voxels dele saem de onde tinham assentado e o pedaço aparece no lugar
        const w = this.g.world, lf = h.lift;
        for (let j = 0; j < lf.rem.length; j++) {
          const i: number = lf.rem[j];
          if (pend[i] || INVIS[w.mat[i]]) continue;
          const y = (i / DY) | 0, r = i - y * DY, z = (r / SX) | 0, x = r - z * SX;
          this.put(i, x, y, z);
        }
        for (let j = 0; j < lf.air.length; j++) {
          const i: number = lf.air[j], m = w.mat[i];
          if (!m || INVIS[m]) continue;
          const y = (i / DY) | 0, r = i - y * DY, z = (r / SX) | 0, x = r - z * SX;
          w.mat[i] = 0; w.tint[i] = 0; w.stain[i] = 0; w.flags[i] &= F_QUEUED;
          w.markDirty(x, y, z, true);
        }
        h.lift = null;
        h.obj.visible = true;
      }
      // sai de uma vez (o filme virou) e assenta devagar em casa
      const k = Math.min(1, (now - h.t0) / h.dur), u = 1 - Math.pow(1 - k, 1.6);
      const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
      _c.set(a * h.c1.x + b * h.h.x + c * h.c0.x, a * h.c1.y + b * h.h.y + c * h.c0.y, a * h.c1.z + b * h.h.z + c * h.c0.z);
      _q.slerpQuaternions(h.q1, h.q0, u);
      h.obj.quaternion.copy(_q);
      h.obj.position.copy(h.lc).applyQuaternion(_q).negate().add(_c);
      if (k < 1) continue;
      // chegou: os voxels dele voltam ao mundo
      const ch = new Set<number>();
      let n = 0;
      for (let j = 0; j < h.cells.length; j++) {
        const i = h.cells[j];
        if (pend[i] !== P_HOME) continue;
        pend[i] = 0;
        const y = (i / DY) | 0, r = i - y * DY, z = (r / SX) | 0, x = r - z * SX;
        if (this.put(i, x, y, z)) { n++; ch.add(((x / CS) | 0) + CX * (((z / CS) | 0) + CZ * ((y / CS) | 0))); }
      }
      this.restored += n;
      h.chunks = Int32Array.from(ch);
      h.st = 1; h.parkT = 0;
      if (h.count > 24) {
        const cam = this.g.render.camera.position;
        this.g.sfx.thud(0.15 + Math.min(0.6, h.count / 4000), Math.hypot(h.c0.x - cam.x, h.c0.y - cam.y, h.c0.z - cam.z));
      }
      if (Math.random() < 0.5) this.g.fx.glint(h.c0.x, h.c0.y, h.c0.z);
    }
    return busy;
  }

  private updateFades(now: number) {
    let alive = false;
    for (const f of this.fades) {
      if (f.k >= 1) continue;
      const k = Math.max(0, Math.min(1, (now - f.t0) / f.dur));
      f.k = k;
      if (f.grow) {
        const s = k >= 1 ? 1 : Math.max(0.001, backOut(k));
        f.obj.scale.set(f.s0.x * s, f.s0.y * s, f.s0.z * s);
      } else {
        const s = Math.max(0.001, 1 - easeIn(k));
        f.obj.scale.set(f.s0.x * s, f.s0.y * s, f.s0.z * s);
        if (f.pos) f.obj.position.set(f.c.x + (f.p0.x - f.c.x) * s, f.c.y + (f.p0.y - f.c.y) * s, f.c.z + (f.p0.z - f.c.z) * s);
        if (k >= 1) { f.obj.visible = false; f.done?.(); }
      }
      if (f.k < 1) alive = true;
    }
    if (!alive && !this.n && !this.sched.size) { this.fades.length = 0; this.clearEmitters(); }
  }

  private updateCrumbs(now: number, dt: number) {
    const te = this.mesh.instanceMatrix.array as Float32Array, col = this.col, dirty = this.g.world.dirty;
    for (let i = 0; i < this.n; i++) {
      let st = this.st[i];
      const k = (now - this.t0[i]) / this.du[i];
      if (st === 1) {
        if (dirty[this.chunk[i]] === 0 || k > 1.9) { this.kill(i); i--; continue; }
      } else if (k >= 1) {
        if (st === 2) { this.kill(i); i--; continue; }
        // pousou: o bloco volta ao mundo; o farelo fica parado até a malha do pedaço ficar pronta
        const op = this.cop[i];
        if (op >= 0) this.apply(op);
        this.st[i] = st = 1;
        const tx = this.tx[i], ty = this.ty[i], tz = this.tz[i];
        const ccx = Math.min(CX - 1, (tx / CS) | 0), ccy = (ty / CS) | 0, ccz = Math.min(CZ - 1, (tz / CS) | 0);
        this.chunk[i] = ccx + CX * (ccz + CZ * ccy);
        this.landed++; this.landX = tx; this.landY = ty; this.landZ = tz;
        if (Math.random() < 0.012) this.g.fx.glint(tx, ty + this.size[i] * 0.5, tz);
      }
      let px: number, py: number, pz: number, ang: number, sc: number, mix: number;
      if (st === 1) {
        px = this.tx[i]; py = this.ty[i]; pz = this.tz[i]; ang = 0; sc = this.size[i] * 0.97; mix = 1;
      } else {
        const t = Math.max(0, k);
        const u = st === 2 ? t : 1 - Math.pow(1 - t, 2.2);
        const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
        px = a * this.sx[i] + b * this.hx[i] + c * this.tx[i];
        py = a * this.sy[i] + b * this.hy[i] + c * this.ty[i];
        pz = a * this.sz[i] + b * this.hz[i] + c * this.tz[i];
        ang = this.spin[i] * (1 - u) * (1 - u);
        sc = st === 2 ? this.size[i] * (1 - t) : this.size[i] * (0.8 + 0.2 * u);
        mix = Math.min(1, t * 1.5);
      }
      const half = ang * 0.5, s = Math.sin(half);
      const qx = this.ax[i] * s, qy = this.ay[i] * s, qz = this.az[i] * s, qw = Math.cos(half);
      const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
      const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
      const wx = qw * x2, wy = qw * y2, wz = qw * z2;
      const o = i * 16;
      te[o] = (1 - (yy + zz)) * sc; te[o + 1] = (xy + wz) * sc; te[o + 2] = (xz - wy) * sc; te[o + 3] = 0;
      te[o + 4] = (xy - wz) * sc; te[o + 5] = (1 - (xx + zz)) * sc; te[o + 6] = (yz + wx) * sc; te[o + 7] = 0;
      te[o + 8] = (xz + wy) * sc; te[o + 9] = (yz - wx) * sc; te[o + 10] = (1 - (xx + yy)) * sc; te[o + 11] = 0;
      te[o + 12] = px; te[o + 13] = py; te[o + 14] = pz; te[o + 15] = 1;
      const c3 = i * 3;
      col[c3] = this.cA[c3] + (this.cB[c3] - this.cA[c3]) * mix;
      col[c3 + 1] = this.cA[c3 + 1] + (this.cB[c3 + 1] - this.cA[c3 + 1]) * mix;
      col[c3 + 2] = this.cA[c3 + 2] + (this.cB[c3 + 2] - this.cA[c3 + 2]) * mix;
    }
    this.mesh.count = this.n;
    const im = this.mesh.instanceMatrix;
    im.clearUpdateRanges(); im.addUpdateRange(0, this.n * 16); im.needsUpdate = true;
    const ic = this.mesh.instanceColor!;
    ic.clearUpdateRanges(); ic.addUpdateRange(0, this.n * 3); ic.needsUpdate = true;
    // estalinhos dos farelos encaixando
    this.clickT -= dt;
    if (this.landed && this.clickT <= 0) {
      this.clickT = 0.045;
      const cam = this.g.render.camera.position;
      this.g.sfx.clicks(this.landed, Math.hypot(this.landX - cam.x, this.landY - cam.y, this.landZ - cam.z));
      this.landed = 0;
    }
  }

  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    this.sx[i] = this.sx[j]; this.sy[i] = this.sy[j]; this.sz[i] = this.sz[j];
    this.hx[i] = this.hx[j]; this.hy[i] = this.hy[j]; this.hz[i] = this.hz[j];
    this.tx[i] = this.tx[j]; this.ty[i] = this.ty[j]; this.tz[i] = this.tz[j];
    this.t0[i] = this.t0[j]; this.du[i] = this.du[j];
    this.ax[i] = this.ax[j]; this.ay[i] = this.ay[j]; this.az[i] = this.az[j];
    this.spin[i] = this.spin[j]; this.size[i] = this.size[j];
    this.st[i] = this.st[j]; this.cop[i] = this.cop[j]; this.chunk[i] = this.chunk[j];
    const a = i * 3, b = j * 3;
    this.cA[a] = this.cA[b]; this.cA[a + 1] = this.cA[b + 1]; this.cA[a + 2] = this.cA[b + 2];
    this.cB[a] = this.cB[b]; this.cB[a + 1] = this.cB[b + 1]; this.cB[a + 2] = this.cB[b + 2];
  }

  // ======================= fim do rebobinar inteiro =======================
  private finishGlobal() {
    const g = this.g, w = g.world;
    const cars = this.carsDirty;
    if (cars) g.vehicles.clear();
    this.sync(cars);
    g.fire.clear(); g.water.clear(); g.granular.clear(); g.structure.clear();
    g.bodies.baked.length = 0;
    g.city.setup(g.gen?.city);
    g.bridge.setup(g.gen?.bridge);
    if (cars) {
      g.vehicles.setup(g.gen?.vehicles);
      for (const car of g.vehicles.list) {
        if (this.keepCars.some((p) => p.distanceToSquared(car.pos) < 6.25)) continue;
        car.root.scale.setScalar(0.001);
        this.fade(car.root, car.pos.clone(), this.time + Math.random() * 0.25, 0.55, null, false, true);
      }
    }
    g.boats.renew();
    if (g.map.critters && g.critters.list.length < this.crit0) g.critters.spawnAll();
    g.relight(true);
    w.listener = this.saved; this.saved = null;
    g.render.renderer.shadowMap.needsUpdate = true;
    this.global = false;
    this.keepCars = [];
    this.homes.length = 0;
    this.ops.n = 0; this.srcHead.fill(-1);
    this.pend!.fill(0);
    this.onDone?.(this.globalN);
  }

  /** Acerto final: tudo o que ainda estiver diferente volta direto (fantasma de carro só se os carros voltarem). */
  private sync(inv: boolean) {
    const w = this.g.world, mat = w.mat, tint = w.tint, flags = w.flags, stain = w.stain;
    const m0a = this.mat0!, t0a = this.tint0!, f0a = this.flags0!;
    let i = 0;
    for (let y = 0; y < SY; y++) for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++, i++) {
      const m = mat[i], m0 = m0a[i];
      if (m === m0) {
        if (m === 0 || (tint[i] === t0a[i] && stain[i] === 0 && flags[i] === f0a[i])) continue;
      } else if (!inv && INVIS[m]) continue;
      mat[i] = m0; tint[i] = t0a[i]; stain[i] = 0; flags[i] = f0a[i];
      w.markDirty(x, y, z, true);
    }
  }

  /** Mira da ferramenta Restaurar: o primeiro voxel do mapa original no caminho (o que já não está mais lá). */
  pickOrig(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number) {
    const m0 = this.mat0;
    if (!m0) return null;
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const adx = Math.abs(dx) || 1e-9, ady = Math.abs(dy) || 1e-9, adz = Math.abs(dz) || 1e-9;
    let tMaxX = (sx > 0 ? x + 1 - ox : ox - x) / adx, tMaxY = (sy > 0 ? y + 1 - oy : oy - y) / ady, tMaxZ = (sz > 0 ? z + 1 - oz : oz - z) / adz;
    const tdx = 1 / adx, tdy = 1 / ady, tdz = 1 / adz;
    let t = 0;
    for (let k = 0; k < 2000; k++) {
      if (k > 0 && x >= 0 && z >= 0 && y >= 0 && x < SX && z < SZ && y < SY) {
        const m = m0[x + DZ * z + DY * y];
        if (m && SOLID[m] && !INVIS[m]) return { x, y, z, t };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) { x += sx; t = tMaxX; tMaxX += tdx; }
      else if (tMaxY < tMaxZ) { y += sy; t = tMaxY; tMaxY += tdy; }
      else { z += sz; t = tMaxZ; tMaxZ += tdz; }
      if (t > maxT) return null;
    }
    return null;
  }
}
