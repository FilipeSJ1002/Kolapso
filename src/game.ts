import * as THREE from 'three';
import { NCHUNKS, SX, SY, SZ, DY, DZ } from './config';
import { GRP_SHIFT } from './world';
import { World } from './world';
import { Render } from './render';
import { Debris } from './debris';
import { Bodies } from './bodies';
import { Granular } from './granular';
import { Structure } from './structure';
import { Water } from './water';
import { Fire } from './fire';
import { Critters, type Mover } from './critters';
import { Achievements } from './achievements';
import { Challenge } from './challenge';
import { FX } from './fx';
import { Sfx } from './audio';
import type { GenResult } from './gen';
import { MAPS, type MapDef } from './maps';
import { carve } from './destroy';
import { KIND, K_STRUCT, K_GRANULAR, K_VEH, M, LEAFY, voxelColorLinear } from './materials';
import { Boats } from './boats';
import { Vehicles } from './vehicles';
import { BridgeWatch } from './bridge';
import { CityWatch } from './city';
import { SEA_U, clearRipples, addRipple } from './waves';
import { U } from './render';
import { Rewind } from './rewind';
import { TrackSkin } from './trackskin';

const _c = new Float32Array(3);

const _p = new THREE.Vector3();

export class Game {
  world = new World();
  render: Render;
  debris: Debris;
  bodies: Bodies;
  granular: Granular;
  structure: Structure;
  water: Water;
  fx: FX;
  sfx = new Sfx();
  stats = { destroyed: 0, built: 0, explosions: 0, launched: 0, trucked: 0, trees: 0, biggest: 0, dug: 0, doused: 0, meteors: 0, airMax: 0, restored: 0 };
  critters!: Critters;
  challenge!: Challenge;
  boats!: Boats;
  vehicles!: Vehicles;
  bridge!: BridgeWatch;
  city!: CityWatch;
  /** rebobinar: o mapa se remonta (inteiro ou numa área) */
  rewind!: Rewind;
  private lampT = 0;
  /** Luzes cujo ponto é mesmo um voxel de lâmpada (essas apagam quando a lâmpada some). */
  private lampVox: boolean[] = [];
  /** faróis de navegação: lanterna (some se quebrarem a lâmpada) */
  private beacons: { p: THREE.Vector3; on: boolean }[] = [];
  /** Coisas rápidas deste frame (bolas, carrinho) que derrubam bichos. */
  movers: Mover[] = [];
  ach = new Achievements();
  /** água que não está nos voxels (a onda do tsunami): a câmera dentro dela fica "submersa" */
  waterAt: ((x: number, y: number, z: number) => boolean) | null = null;
  achT = 0;
  marks: GenResult['marks'] | null = null;
  glass0 = 0;
  achSlow = 0;
  timeScale = 1;
  /** Luta do modo Titãs em andamento (desliga desafios/conquistas como no Combate). */
  duel = false;
  slowmo = false;
  lamps: [number, number, number][] = [];
  impactCool = 0;
  ready = false;
  seed = 7;
  map: MapDef = MAPS[0];
  /** Resultado do último gerador (lâmpadas, fogueiras, nascimentos). */
  gen: GenResult | null = null;
  private lookOf = '';
  private sunDirty = false;
  private sunT = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.render = new Render(canvas);
    const scene = this.render.scene;
    this.debris = new Debris(scene);
    this.fx = new FX(scene);
    this.bodies = new Bodies(this.world, this.debris, scene, this.render.matOpaque, this.render.matGlass);
    this.granular = new Granular(this.world, this.debris);
    this.structure = new Structure(this.world);
    this.water = new Water(this.world);
    this.fire = new Fire(this.world, scene);
    this.fire.onSteam = (x, y, z) => { this.fx.steam(x, y, z); this.sfx.hiss(this.render.camera.position.distanceTo(_p.set(x, y, z))); };
    this.fire.onBurnOut = (x, y, z) => {
      this.stats.destroyed++;
      if (Math.random() < 0.3) this.fx.ember(x + .5, y + .5, z + .5);
      if (Math.random() < 0.12) this.fx.fireSmoke(x + .5, y + .5, z + .5, 2.5);
    };
    this.critters = new Critters(this);
    this.challenge = new Challenge(this);
    this.boats = new Boats(this);
    this.vehicles = new Vehicles(this);
    this.bridge = new BridgeWatch(this);
    this.city = new CityWatch(this);
    this.rewind = new Rewind(this);
    this.boats.onSink = () => { this.ach.unlock('naufragio'); };
    this.bodies.onSplash = (x, y, z, speed, count) => this.splash(x, y, z, speed, count);
    // pedaço de cima de um prédio da cidade cortado de lado a lado: quem cuida é o vigia (cai andar por andar)
    this.structure.onIsland = (cells, n) => { if (!this.city.takeIsland(cells, n)) this.bodies.fromWorld(cells, n); };
    this.bodies.onBody = (mat, n) => {
      let log = 0, leaf = 0, white = 0;
      for (let i = 0; i < mat.length; i++) {
        const m = mat[i];
        if (!m) continue;
        if (m === M.LOG) log++; else if (LEAFY[m]) leaf++; else if (m === M.WHITE) white++;
      }
      if (log >= 30 && leaf >= 100) { this.ach.unlock('madeira'); this.stats.trees++; }
      if (n > this.stats.biggest) this.stats.biggest = n;
      if (n >= 2500) this.ach.unlock('desabou');
      if (white >= 400) this.ach.unlock('farol');
    };
    this.bodies.hooks = {
      crush: (x, y, z, r, vx, vy, vz) => {
        const res = carve(this, x, y, z, r, {
          speed: 7, push: [vx * 0.25, Math.abs(vy) * 0.1, vz * 0.25], noise: 0.3, pChance: 0.8,
          filter: (m) => KIND[m] === K_STRUCT || KIND[m] === K_GRANULAR || KIND[m] === K_VEH,
        });
        this.stats.destroyed += res.count;
        return res.count;
      },
      topple: (x, y, z, dx, dz, speed) => this.topple(x, y, z, dx, dz, speed),
      canCrush: (x, y, z) => !this.bridge.any || !this.bridge.isTower(x, y, z),
      impact: (x, y, z, speed, mass, cls) => {
        if (speed > 6) this.critters.blast(x, y, z, 1.5 + Math.log10(Math.max(10, mass)), speed * 0.9);
        if (this.impactCool > 0 || speed < 4) return;
        this.impactCool = 0.07;
        const dist = this.render.camera.position.distanceTo(new THREE.Vector3(x, y, z));
        const power = Math.min(1.3, speed / 25 + Math.log10(mass) * 0.18);
        this.sfx.hit(cls, power, dist);
        if (mass > 300 && speed > 9) {
          this.render.shake = Math.max(this.render.shake, Math.min(0.7, Math.log10(mass) * 0.12 * (1 - Math.min(1, dist / 220))));
          const m = this.world.get(Math.floor(x), Math.floor(y), Math.floor(z)) || 5;
          voxelColorLinear(m, 0, 0, 0, 0, _c, 0);
          this.fx.dust(x, y + 1, z, Math.sqrt(_c[0]), Math.sqrt(_c[1]), Math.sqrt(_c[2]), Math.min(8, 2 + mass / 800) | 0, 4, 4);
        }
      },
    };
    this.world.listener = {
      removed: (x, y, z) => { this.granular.wakeAround(x, y, z); this.structure.seedAround(x, y, z); this.water.wakeAround(x, y, z); this.bridge.poke(); this.city.poke(x, y, z); this.vehicles.removed(x, y, z); },
      added: (x, y, z) => { this.granular.wake(x, y, z); this.water.wake(x, y, z); },
    };
  }

  async build(progress: (p: number, msg: string) => void) {
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    this.rewind.cancel();
    progress(0.04, 'Esculpindo o terreno');
    await frame();
    const L = this.world.listener; this.world.listener = null;
    this.world.clearAll();
    const t0 = performance.now();
    const res = this.map.gen(this.world, this.seed);
    this.gen = res;
    console.log('gen', (performance.now() - t0).toFixed(0), 'ms');
    // a cópia do mapa como nasceu (para rebobinar), antes dos carros porem o fantasma de colisão
    this.rewind.snapshot();
    // carros de voxel fino (o fantasma de colisão entra no mundo antes da malha)
    this.vehicles.setup(res.vehicles);
    this.world.listener = L;
    // mar aberto: ondulação de verdade e água que não acaba
    this.world.seaLevel = res.sea ?? -1;
    SEA_U.uSwell.value = res.sea != null ? res.swell ?? 0.55 : 0;
    SEA_U.uSea.value = res.sea != null ? 1 : 0;
    if (res.waterCol != null) {
      const c = new THREE.Color(res.waterCol);   // sRGB -> linear
      SEA_U.uWaterCol.value.set(c.r, c.g, c.b, 1);
    } else SEA_U.uWaterCol.value.set(0, 0, 0, 0);
    clearRipples();
    this.lamps = res.lamps;
    this.beacons = (res.beacons ?? []).map((b) => ({ p: new THREE.Vector3(b[0], b[1], b[2]), on: true }));
    this.marks = res.marks;
    this.glass0 = this.countGlass();
    this.render.lampLights.forEach((l, i) => {
      const p = this.lamps[i];
      if (p) { l.position.set(p[0], p[1], p[2]); l.visible = true; } else l.visible = false;
      this.lampVox[i] = !!p && this.world.get(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])) === M.LAMP;
    });
    progress(0.2, 'Juntando os pedacinhos');
    await frame();
    const t1 = performance.now();
    let last = performance.now();
    for (let c = 0; c < NCHUNKS; c++) {
      this.render.rebuildChunk(this.world, c);
      if (performance.now() - last > 60) {
        progress(0.2 + 0.75 * (c / NCHUNKS), 'Juntando os pedacinhos');
        await frame();
        last = performance.now();
      }
    }
    this.world.dirtyList.length = 0; this.world.dirty.fill(0);
    console.log('mesh', (performance.now() - t1).toFixed(0), 'ms');
    if (this.map.critters) this.critters.spawnAll();
    this.boats.setup(res.boats);
    this.bridge.setup(res.bridge);
    this.city.setup(res.city);
    // pista: asfalto liso por cima dos blocos
    this.circuit = res.circuit ?? null;
    this.skin?.dispose(); this.skin = res.ground && res.circuit ? new TrackSkin(this, res.ground.h, res.circuit) : null;
    this.render.onChunk = this.skin ? (c) => this.skin?.chunk(c) : null;
    this.rewind.afterBuild();
    if (this.lookOf !== this.map.id) {
      this.lookOf = this.map.id;
      this.render.dark = this.map.dark ?? 0;
      this.render.setTodNow(this.map.tod);
      this.render.setFog(this.map.fog[0], this.map.fog[1], this.map.fogVol);
    }
    // a neblina deita no chão do mapa e para na água
    this.render.haze = this.map.haze ?? 1;
    this.render.carLights = this.map.mode !== 'combat';
    this.render.volY0 = this.groundLevel();
    this.render.volWaterY = this.world.seaLevel >= 0 ? this.world.seaLevel + 0.85 : -1;
    progress(1, 'Pronto');
    this.render.renderer.shadowMap.needsUpdate = true;
    this.ready = true;
  }

  async reset(progress: (p: number, msg: string) => void) {
    this.debris.clear(); this.bodies.clear(); this.granular.clear(); this.structure.clear(); this.water.clear(); this.fx.clear(); this.fire.clear(); this.critters.clear(); this.boats.clear(); this.vehicles.clear(); this.bridge.clear(); this.city.clear();
    this.stats.destroyed = 0;
    await this.build(progress);
  }

  fire!: Fire;
  fireT = 0;
  toppleFail = new Set<number>();
  /** Empurra um objeto pequeno inteiro para tombar na direção (dx, dz). */
  topple(x: number, y: number, z: number, dx: number, dz: number, speed: number): number {
    const w = this.world;
    if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) return 0;
    const i = x + DZ * z + DY * y;
    if (KIND[w.mat[i]] !== K_STRUCT) return 0;
    const g = w.flags[i] >> GRP_SHIFT;
    if (!g || g === 63 || this.toppleFail.has(g) || this.bridge.isBridgeGroup(g) || this.city.isBuildingGroup(g)) return 0;
    const hl = Math.hypot(dx, dz);
    if (hl < 0.5) return 0;
    const n = this.structure.collectGroup(i, g, 2200);
    if (!n) { this.toppleFail.add(g); return 0; }
    this.bodies.lastDir.set(dx / hl, 0, dz / hl);
    this.bodies.lastDirT = this.bodies.time;
    this.bodies.nextOmega = Math.min(2.2, 0.3 + speed * 0.05);
    this.bodies.fromWorld(this.structure.vis, n);
    this.bodies.nextOmega = 0;
    return n;
  }

  skin: TrackSkin | null = null;
  circuit: import('./circuit').Circuit | null = null;
  update(dt: number) {
    this.skin?.update();
    this.toppleFail.clear();
    const sdt = Math.min(dt, 1 / 30) * this.timeScale;
    this.impactCool -= dt;
    // rebobinando o mapa inteiro: areia, água, fogo, estruturas e os vigias esperam o mundo voltar
    const rw = this.rewind.global;
    this.bodies.update(sdt);
    this.debris.update(sdt, this.world);
    if (!rw) {
      this.granular.update(sdt);
      this.water.update(sdt);
      this.fire.update(sdt);
    }
    const combat = this.map.mode === 'combat' || this.duel;
    this.critters.update(sdt, this.movers);
    if (this.bridge.any && !rw) this.bridge.update(sdt);
    if (this.city.any && !rw) this.city.update(sdt);
    this.lampCheck(dt);
    this.beaconBeams();
    if (this.boats.any) {
      this.boats.update(sdt);
      if (this.bodies.active) this.boats.bodyHits(this.bodies.list);
    }
    if (this.vehicles.any) this.vehicles.update(sdt);
    if (!combat && !rw) this.challenge.update(dt);
    this.fireFx(dt, sdt);
    if (!rw) this.structure.process(5);
    this.rewind.update(sdt);
    const sp = this.debris.splashes;
    for (let k = 0; k < sp.length; k += 4) this.fx.splash(sp[k], sp[k + 1], sp[k + 2], sp[k + 3]);
    this.fx.update(sdt);
    const r = this.render;
    r.processDirty(this.world, this.debris.n > 15000 ? 5 : 8);
    r.updateTod(dt);
    const cp = r.camera.position;
    r.underwater = this.world.get(Math.floor(cp.x), Math.floor(cp.y + 0.15), Math.floor(cp.z)) === M.WATER || this.waterAt?.(cp.x, cp.y + 0.15, cp.z) ? 1 : 0;
    r.updateClouds(dt);
    r.updateFlashes(sdt);
    const land = this.debris.landed;
    let any = 0; for (let i = 0; i < 8; i++) any += land[i];
    if (any > 0) this.sfx.debris(land, 30);
    if (this.world.changed || this.debris.n > 0 || this.bodies.active || this.city.busy) r.renderer.shadowMap.needsUpdate = true;
    // combate: a sombra da lua só é refeita quando o mundo muda (no máximo 4 vezes por segundo)
    if (this.world.changed || this.bodies.active || this.city.busy) this.sunDirty = true;
    this.sunT -= dt;
    if (this.sunDirty && this.sunT <= 0 && !r.sun.shadow.autoUpdate) { r.sun.shadow.needsUpdate = true; this.sunDirty = false; this.sunT = 0.25; }
    this.world.changed = false;
    this.fx.light.copy(r.sun.color).multiplyScalar(r.sun.intensity * 0.18).add(r.hemi.color.clone().multiplyScalar(r.hemi.intensity * 0.6));
    this.sfx.night = r.todCur.lamp > 0.6 ? 1 : 0;
    this.sfx.ambient(dt);
    // conquistas (checagem leve)
    this.achT -= dt;
    if (this.achT <= 0 && !combat) {
      this.achT = 0.3;
      const d = this.stats.destroyed, a = this.ach;
      if (d > 0) a.unlock('primeiro');
      if (d >= 1000) a.unlock('mil');
      if (d >= 10000) a.unlock('dezmil');
      if (d >= 100000) a.unlock('cemmil');
      if (r.underwater) a.unlock('mergulho');
      if (this.stats.built >= 300) a.unlock('construtor');
      if (r.tod === 3 && r.todT >= 1) a.unlock('coruja');
      if (this.fire.n >= 600) a.unlock('fogareu');
      const mk = this.marks, mat = this.world.mat;
      if (mk) {
        if (mk.castle >= 0 && mat[mk.castle] !== M.SAND) a.unlock('castelo');
        let fallen = 0;
        for (const i of mk.dominoes) if (KIND[mat[i]] !== K_STRUCT) fallen++;
        if (mk.dominoes.length && fallen >= mk.dominoes.length - 2) a.unlock('domino');
        if (++this.achSlow % 4 === 0 && this.glass0 > 0 && !a.got.has('estufa') && this.countGlass() < this.glass0 * 0.5) a.unlock('estufa');
      }
    }
    if (this.water.moved > 250 && !combat) this.ach.unlock('enxurrada');
  }

  /** Altura típica do chão (para a neblina): o 30º percentil do topo das colunas. */
  private groundLevel() {
    const w = this.world, hs: number[] = [];
    for (let z = 8; z < SZ; z += 16) for (let x = 8; x < SX; x += 16) {
      let y = SY - 1;
      while (y > 0 && !w.get(x, y, z)) y--;
      hs.push(y + 1);
    }
    hs.sort((a, b) => a - b);
    return hs[Math.floor(hs.length * 0.3)] ?? 20;
  }

  /** Poste quebrado (ou que caiu junto com a ponte) apaga a luz. */
  private lampCheck(dt: number) {
    if ((this.lampT -= dt) > 0) return;
    this.lampT = 0.5;
    const ls = this.render.lampLights;
    for (let i = 0; i < ls.length; i++) {
      const p = this.lamps[i];
      if (!p || !ls[i].userData.on || !this.lampVox[i]) continue;
      const m = this.world.get(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]));
      if (m !== M.LAMP) ls[i].visible = false;
    }
    for (const b of this.beacons) if (b.on) {
      const p = b.p, f = Math.floor;
      let any = false;
      for (let dy = -2; dy <= 2 && !any; dy++) any = this.world.get(f(p.x), f(p.y) + dy, f(p.z)) === M.LAMP;
      b.on = any;
    }
  }

  /** Rebobinar: as lâmpadas que voltaram acendem de novo (all: todas as do mapa) e os faróis também. */
  relight(all: boolean) {
    this.render.lampLights.forEach((l, i) => {
      const p = this.lamps[i];
      if (!p) { l.visible = false; return; }
      if (all || !this.lampVox[i] || this.world.get(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])) === M.LAMP) l.visible = true;
    });
    for (const b of this.beacons) b.on = true;
    this.lampT = 0.4;
  }

  /** Farol de navegação: dois fachos opostos girando devagar, varrendo a neblina e o mar à noite. */
  private beaconBeams() {
    const r = this.render, vol = r.vol;
    if (!this.beacons.length || !vol.enabled) return;
    const k = THREE.MathUtils.smoothstep(r.todCur.lamp, 0.25, 0.8);
    if (k <= 0) return;
    const a = (U.uTime.value as number) * (Math.PI * 2 / 16);
    for (const b of this.beacons) {
      if (!b.on) continue;
      for (let s = 0; s < 2; s++) {
        const th = a + s * Math.PI;
        _bd.set(Math.cos(th), -0.04, Math.sin(th));
        vol.spot(b.p, _bd, 0xfff0d2, 6e5 * k, 300, 0.05, 0.6);
      }
      vol.point(b.p, 0xfff0d2, 900 * k);
    }
  }

  /** Algo grande caiu na água: coroa de respingo, anel de onda (no mar) e o tchibum. */
  splash(x: number, y: number, z: number, speed: number, count: number) {
    if (speed < 3) return;
    const size = Math.min(1.5, Math.log10(Math.max(10, count)) * 0.35 * Math.min(1, speed / 30 + 0.2));
    const power = Math.min(140, speed * Math.cbrt(count) * 0.25);
    const width = Math.min(10, 1 + Math.cbrt(count) * 0.55);
    this.fx.bigSplash(x, y, z, power, width);
    if (this.world.seaLevel >= 0) addRipple(x, z, Math.min(1.6, 0.2 + size * 0.9), U.uTime.value);
    const dist = this.render.camera.position.distanceTo(_p.set(x, y, z));
    this.sfx.splash(size, dist);
    if (count > 400 && speed > 12) this.render.shake = Math.max(this.render.shake, Math.min(0.5, size * 0.3 * (1 - Math.min(1, dist / 200))));
  }

  /** Explosão dentro do mar (ou rente a ele): coluna d'água e anel de onda. */
  seaBurst(x: number, y: number, z: number, r: number) {
    const sea = this.world.seaLevel;
    if (sea < 0) return;
    const top = sea + 1, depth = top - y;
    if (depth < -r * 0.5 || depth > r * 2.2) return;
    const xi = Math.floor(x), zi = Math.floor(z);
    if (this.world.get(xi, sea, zi) !== M.WATER && this.world.get(xi, sea - 1, zi) !== M.WATER) return;
    const k = 1 - Math.min(0.8, Math.abs(depth - r * 0.35) / (r * 2.5));
    this.fx.bigSplash(x, top, z, (30 + r * 10) * k, Math.min(10, 1.5 + r * 0.45));
    addRipple(x, z, Math.min(1.7, 0.35 + r * 0.13) * k, U.uTime.value);
    this.sfx.splash(Math.min(1.5, 0.5 + r * 0.08), this.render.camera.position.distanceTo(_p.set(x, top, z)));
  }

  /** Labaredas, fumaça, luz e som do fogo. */
  private fireFx(dt: number, sdt: number) {
    const f = this.fire;
    this.fireT += dt;
    f.updateLight(this.fireT);
    const cam = this.render.camera.position;
    const vf = this.vehicles.fireLevel;
    const fd = f.n ? cam.distanceTo(_p.set(f.cx, f.cy, f.cz)) : 1e9;
    this.sfx.fire(f.n + vf, f.n || vf ? Math.min(fd, vf ? this.vehicles.fireDist : 1e9) : 0, dt);
    if (!f.n || sdt <= 0) return;
    const k = Math.min(40, 2 + Math.sqrt(f.n) * 1.3) * Math.min(1, sdt * 60);
    const pt = [0, 0, 0], mat = this.world.mat;
    for (let i = 0; i < k; i++) {
      if (!f.sample(pt)) break;
      const [x, y, z] = pt;
      const above = y + 1 < SY ? mat[x + DZ * z + DY * (y + 1)] : 0;
      if (above && Math.random() < 0.7) continue; // dentro da copa: quase não aparece
      this.fx.flame(x + .5, y + 1, z + .5, 1.3 + Math.random() * 0.9);
      if (Math.random() < 0.12) this.fx.fireSmoke(x + .5, y + 2, z + .5, 2.2 + Math.random() * 1.5);
    }
  }

  countGlass() {
    const g = this.marks?.glass;
    if (!g) return 0;
    const mat = this.world.mat;
    let n = 0;
    for (let y = g[1]; y <= g[4]; y++) for (let z = g[2]; z <= g[5]; z++) for (let x = g[0]; x <= g[3]; x++)
      if (mat[x + DZ * z + DY * y] === M.GLASS) n++;
    return n;
  }

  center() { return new THREE.Vector3(SX / 2, 40, SZ / 2); }
}
const _bd = new THREE.Vector3();
