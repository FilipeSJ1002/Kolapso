import * as THREE from 'three';
import type { Boat } from './boats';
import { GRAVITY, SX, SY, SZ, DY, DZ } from './config';
import { KIND, K_TERRAIN, K_GRANULAR, K_BEDROCK, K_LIQUID, LEAFY, GLASSY, HARD, SOUND, SOLID, S_WATER, M, voxelColorLinear } from './materials';
import { carve, dominant, explode } from './destroy';
import { raycast, type Hit } from './raycast';
import { P_KEEP } from './debris';
import type { Game } from './game';
import type { Controls } from './controls';
import { Truck } from './truck';
import { Drive, DRIVE_KINDS, KIND_NAME } from './drive';
import { Lightning, BlackHole } from './forces';
import { Tornado, Quake, Tsunami } from './nature';

export interface ToolDef { id: string; name: string; hint: string; size: number; min: number; max: number; step: number; unit: string }

export const TOOLS: ToolDef[] = [
  { id: 'hammer', name: 'Marreta', hint: 'Segure para martelar · botão direito: pancada forte', size: 3.5, min: 2, max: 7, step: 0.5, unit: '' },
  { id: 'shovel', name: 'Pá', hint: 'Cave terra ou pegue água · botão direito despeja', size: 4, min: 2, max: 8, step: 0.5, unit: '' },
  { id: 'bomb', name: 'Bomba', hint: 'Arremesse · botão direito detona todas', size: 9, min: 5, max: 18, step: 1, unit: '' },
  { id: 'cannon', name: 'Canhão', hint: 'Bola pesada que atravessa paredes', size: 2.4, min: 1.5, max: 4.5, step: 0.25, unit: '' },
  { id: 'laser', name: 'Laser', hint: 'Segure para cortar · derrube árvores e torres', size: 1.4, min: 0.8, max: 3, step: 0.2, unit: '' },
  { id: 'meteor', name: 'Meteoros', hint: 'Chuva de meteoros onde você mirar', size: 7, min: 4, max: 12, step: 0.5, unit: '' },
  { id: 'build', name: 'Construir', hint: 'Coloque blocos · botão direito troca o material', size: 3, min: 1, max: 9, step: 1, unit: '' },
  { id: 'wreck', name: 'Bola de demolição', hint: 'Clique para arremessar · segure para arrastar pela mira · botão direito solta a bola', size: 3.5, min: 2, max: 6, step: 0.5, unit: '' },
  { id: 'fire', name: 'Fogo', hint: 'Segure para pôr fogo (madeira, folhas, feno) · botão direito joga água', size: 2.5, min: 1.5, max: 5, step: 0.5, unit: '' },
  { id: 'truck', name: 'Caminhãozinho', hint: 'Clique no chão para dirigir · Espaço pula · Shift turbo · direito sai', size: 1, min: 0.75, max: 2, step: 0.25, unit: '' },
  { id: 'car', name: 'Dirigir', hint: 'Clique num carro para entrar (ou no chão para trazer um) · W/S acelera e freia · A/D vira · Espaço freio de mão · R desvira · H buzina · F ou direito sai · direito fora do carro troca o modelo', size: 1, min: 1, max: 1, step: 0, unit: '' },
  { id: 'bolt', name: 'Raio', hint: 'Cai no ponto mais alto perto da mira · segure para repetir · botão direito: tempestade', size: 4, min: 2.5, max: 8, step: 0.5, unit: '' },
  { id: 'hole', name: 'Buraco negro', hint: 'Engole tudo em volta e some num estalo · clique de novo ou botão direito: colapsar', size: 6, min: 3, max: 10, step: 0.5, unit: '' },
  { id: 'tornado', name: 'Tornado', hint: 'Clique no chão: o funil desce e anda sozinho · segure para guiar · botão direito: dissipar', size: 7, min: 4, max: 12, step: 1, unit: '' },
  { id: 'quake', name: 'Terremoto', hint: 'Clique para escolher o epicentro · tamanho = magnitude · botão direito: tremor secundário', size: 7, min: 4, max: 12, step: 1, unit: '' },
  { id: 'tsunami', name: 'Tsunami', hint: 'A onda nasce do outro lado do mapa e vem até você · mais alta onde você mira · botão direito: acalmar', size: 8, min: 4, max: 12, step: 1, unit: '' },
  { id: 'rewind', name: 'Restaurar', hint: 'Segure para os farelos voltarem ao lugar · botão direito: rebobinar o mapa todo', size: 7, min: 3, max: 20, step: 1, unit: '' },
];
const TRUCK = TOOLS.findIndex((t) => t.id === 'truck');

/** Materiais da ferramenta de construir. */
export const PALETTE: { m: number; name: string }[] = [
  { m: M.BRICK, name: 'tijolo' }, { m: M.PLANK, name: 'madeira' }, { m: M.STONEBRICK, name: 'pedra' },
  { m: M.PLASTER_W, name: 'parede' }, { m: M.GLASS, name: 'vidro' }, { m: M.TOY_A, name: 'bloco rosa' },
  { m: M.TOY_B, name: 'bloco azul' }, { m: M.TOY_C, name: 'bloco amarelo' }, { m: M.TOY_D, name: 'bloco verde' },
  { m: M.METAL, name: 'metal' }, { m: M.LAMP, name: 'lâmpada' }, { m: M.LEAF_A, name: 'folhas' },
  { m: M.SAND, name: 'areia' }, { m: M.DIRT, name: 'terra' }, { m: M.WATER, name: 'água' },
];

interface Proj {
  kind: 'bomb' | 'ball' | 'meteor';
  pos: THREE.Vector3; vel: THREE.Vector3; r: number; t: number; fuse: number; energy: number;
  mesh: THREE.Mesh; size: number; rolling: boolean; beepT: number; dead: boolean; delay: number;
  /** bomba que caiu num barco: vai junto, presa no convés */
  boat: Boat | null; local: THREE.Vector3 | null;
}

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new Float32Array(3);
const _a = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4(), _s1 = new THREE.Vector3(1, 1, 1), _Y = new THREE.Vector3(0, 1, 0);
const MAX_LINKS = 120;
const _t2 = new THREE.Vector3();
const _n2 = new THREE.Vector3();

export class Tools {
  cur = 0;
  sizes = TOOLS.map((t) => t.size);
  primary = false; secondary = false;
  holdT = 0; holdT2 = 0;
  projs: Proj[] = [];
  bag: number[] = [];
  beam: THREE.Mesh; beamGlow: THREE.Mesh;
  bombGeo = new THREE.SphereGeometry(1, 18, 12);
  bombMat = new THREE.MeshStandardMaterial({ color: 0x2a2633, roughness: 0.4, metalness: 0.3, emissive: 0xff3040, emissiveIntensity: 0 });
  ballMat = new THREE.MeshStandardMaterial({ color: 0x3b3f4a, roughness: 0.28, metalness: 0.85 });
  meteorMat = new THREE.MeshStandardMaterial({ color: 0x3a2318, roughness: 0.9, emissive: 0xff6a1a, emissiveIntensity: 3 });
  onChange: (() => void) | null = null;
  hover: Hit | null = null;
  pal = 0;
  ghost: THREE.Mesh;
  // bola de demolição
  wk = { on: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), anchor: new THREE.Vector3(), prevAnchor: new THREE.Vector3(), respawn: 0, grow: 1, hitCd: 0, clankT: 0, wet: false, contact: 0, extra: 0, hold: 0, smash: 0 };
  wreckBall: THREE.Mesh; chain: THREE.InstancedMesh; hook: THREE.Mesh;
  truck: Truck;
  drive: Drive;
  onMsg?: (s: string) => void;
  /** modelo de carro que aparece ao clicar no chão */
  carKind = 0;
  sky: Lightning; hole: BlackHole;
  twister: Tornado;
  quake: Quake;
  tsunami: Tsunami;
  /** Restaurar: a esfera que mostra o que vai se remontar */
  orb: THREE.Mesh;
  /** botão direito do Restaurar: rebobinar o mapa todo (quem cuida é o main, com confirmação) */
  onRewindAll: (() => void) | null = null;

  constructor(public g: Game, public ctl: Controls) {
    const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 1.2, 1.8), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), bm);
    this.beam.visible = false; this.beam.frustumCulled = false;
    const gm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.4, 0.8), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beamGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), gm);
    this.beamGlow.visible = false; this.beamGlow.frustumCulled = false;
    g.render.scene.add(this.beam, this.beamGlow);
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
    this.ghost.add(edges);
    this.ghost.visible = false;
    g.render.scene.add(this.ghost);
    // bola de demolição: bola de ferro, corrente de elos e um carrinho amarelo de guindaste
    const wm = new THREE.MeshStandardMaterial({ color: 0x30333c, roughness: 0.3, metalness: 0.85 });
    this.wreckBall = new THREE.Mesh(this.bombGeo, wm);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 0.3, 12), wm); cap.position.y = 1.0;
    const eye = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.05, 6, 12), wm); eye.position.y = 1.18;
    const band = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.045, 6, 32).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffc93f, roughness: 0.45, metalness: 0.3 }));
    band.position.y = 0.05;
    this.wreckBall.add(cap, eye, band);
    this.wreckBall.castShadow = true; this.wreckBall.visible = false;
    for (const c of this.wreckBall.children) c.castShadow = true;
    const lg = new THREE.TorusGeometry(0.28, 0.085, 6, 12); lg.scale(1, 1.6, 1);
    this.chain = new THREE.InstancedMesh(lg, new THREE.MeshStandardMaterial({ color: 0x9aa0ab, roughness: 0.3, metalness: 0.9 }), MAX_LINKS);
    this.chain.castShadow = true; this.chain.frustumCulled = false; this.chain.count = 0; this.chain.visible = false;
    this.hook = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 2.2), new THREE.MeshStandardMaterial({ color: 0xffc93f, roughness: 0.55, metalness: 0.15 }));
    const pul = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.5, 14).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4b505a, roughness: 0.4, metalness: 0.7 }));
    pul.position.y = -0.75; this.hook.add(pul);
    this.hook.visible = false;
    g.render.scene.add(this.wreckBall, this.chain, this.hook);
    this.truck = new Truck(g, ctl);
    this.drive = new Drive(g, ctl);
    this.sky = new Lightning(g);
    this.hole = new BlackHole(g);
    this.twister = new Tornado(g);
    this.quake = new Quake(g);
    this.tsunami = new Tsunami(g);
    this.orb = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.78, 0.45), transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.025, 6, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.6, 0.9), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    rim.rotation.x = Math.PI / 2;
    this.orb.add(rim);
    this.orb.visible = false; this.orb.renderOrder = 3;
    g.render.scene.add(this.orb);
  }

  /** Restaurar: onde mirar. O que existe agora ou o que já existiu ali (o pedaço que sumiu), o que vier primeiro. */
  private restoreAim(): THREE.Vector3 | null {
    this.ctl.aim(_o, _d);
    const h = raycast(this.g.world, _o.x, _o.y, _o.z, _d.x, _d.y, _d.z, 320, this.g.vehicles.any ? M.VEH : 0);
    const h0 = this.g.rewind.pickOrig(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, h ? h.t + 0.5 : 320);
    if (h0 && (!h || h0.t < h.t - 0.25)) return _t2.set(h0.x + 0.5, h0.y + 0.5, h0.z + 0.5);
    return h ? _t2.set(h.x + 0.5, h.y + 0.5, h.z + 0.5) : null;
  }

  private restoreAt() {
    const p = this.restoreAim();
    if (!p) return;
    const n = this.g.rewind.start({ x: p.x, y: p.y, z: p.z, r: this.size });
    if (!n) return;
    this.g.stats.restored += n;
    if (this.g.stats.restored >= 5000) this.g.ach.unlock('restauro');
  }

  /** Caixa onde os blocos vão aparecer (canto mínimo e tamanho). */
  private buildBox(hit: Hit) {
    const s = Math.round(this.size);
    const half = Math.floor(s / 2);
    // começa encostado na face atingida
    let x0 = hit.x + hit.nx - half, y0 = hit.y + hit.ny - half, z0 = hit.z + hit.nz - half;
    if (hit.nx > 0) x0 = hit.x + 1; else if (hit.nx < 0) x0 = hit.x - s;
    if (hit.ny > 0) y0 = hit.y + 1; else if (hit.ny < 0) y0 = hit.y - s;
    if (hit.nz > 0) z0 = hit.z + 1; else if (hit.nz < 0) z0 = hit.z - s;
    return { x0, y0, z0, s };
  }

  private build() {
    const hit = this.pick(160, false);
    if (!hit) return;
    const { x0, y0, z0, s } = this.buildBox(hit);
    const m = PALETTE[this.pal].m, w = this.g.world;
    let n = 0;
    for (let y = y0; y < y0 + s; y++) for (let z = z0; z < z0 + s; z++) for (let x = x0; x < x0 + s; x++) {
      if (x < 0 || z < 0 || y < 0 || x >= SX || z >= SZ || y >= SY) continue;
      if (w.solid(x, y, z)) continue;
      if (m === M.WATER) { if (!w.get(x, y, z)) w.set(x, y, z, m, false, 40); }
      else w.place(x, y, z, m);
      n++;
    }
    if (n) {
      this.g.stats.built += n;
      this.g.sfx.hit(SOUND[m], 0.35, 8);
      const c = new THREE.Vector3(x0 + s / 2, y0 + s / 2, z0 + s / 2);
      voxelColorLinear(m, x0, y0, z0, 0, _c, 0);
      this.g.fx.dust(c.x, c.y, c.z, Math.sqrt(_c[0]), Math.sqrt(_c[1]), Math.sqrt(_c[2]), 3, s, 1.5 + s * 0.3);
    }
  }

  cyclePalette(dir = 1) {
    this.pal = (this.pal + dir + PALETTE.length) % PALETTE.length;
    this.onChange?.();
  }

  private updateGhost() {
    this.orb.visible = false;
    if (this.tool.id === 'rewind' && !this.g.rewind.global) {
      const p = this.restoreAim();
      if (p) {
        this.orb.visible = true;
        this.orb.position.copy(p);
        this.orb.scale.setScalar(this.size);
        this.orb.children[0].rotation.z += 0.02;
        (this.orb.material as THREE.MeshBasicMaterial).opacity = this.primary ? 0.2 : 0.11;
      }
    }
    const show = this.tool.id === 'build';
    if (!show) { this.ghost.visible = false; return; }
    const hit = this.pick(160, false);
    if (!hit) { this.ghost.visible = false; return; }
    const { x0, y0, z0, s } = this.buildBox(hit);
    this.ghost.visible = true;
    this.ghost.position.set(x0 + s / 2, y0 + s / 2, z0 + s / 2);
    this.ghost.scale.setScalar(s + 0.04);
    voxelColorLinear(PALETTE[this.pal].m, 0, 0, 0, 0, _c, 0);
    (this.ghost.material as THREE.MeshBasicMaterial).color.setRGB(_c[0], _c[1], _c[2]);
  }

  get tool() { return TOOLS[this.cur]; }
  get size() { return this.sizes[this.cur]; }

  select(i: number) {
    if (i === this.cur) return;
    this.release();
    this.truck.exit();
    this.drive.exit();
    this.cur = (i + TOOLS.length) % TOOLS.length;
    this.onChange?.();
  }

  resize(dir: number) {
    const t = TOOLS[this.cur];
    this.sizes[this.cur] = Math.max(t.min, Math.min(t.max, +(this.sizes[this.cur] + dir * t.step).toFixed(2)));
    this.onChange?.();
  }

  release() {
    this.primary = false; this.secondary = false;
    this.g.sfx.laser(false); this.g.sfx.pour(false);
    this.beam.visible = false; this.beamGlow.visible = false;
  }

  /** Mira: o voxel do mundo (ou de um barco, se estiver na frente) que o raio da câmera acerta. */
  pick(maxT = 400, boats = true): (Hit & { boat?: Boat }) | null {
    this.ctl.aim(_o, _d);
    const veh = boats && this.g.vehicles.any;
    let h: (Hit & { boat?: Boat }) | null = raycast(this.g.world, _o.x, _o.y, _o.z, _d.x, _d.y, _d.z, maxT, veh ? M.VEH : 0);
    // carro: a lataria fina, não o bloco invisível de colisão
    if (veh) h = this.g.vehicles.raycast(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, h ? h.t : maxT) ?? h;
    if (!boats || !this.g.boats.any) return h;
    return this.g.boats.raycast(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, h ? h.t : maxT) ?? h;
  }

  setLastDir() {
    this.ctl.aim(_o, _d);
    this.g.bodies.lastDir.set(_d.x, 0, _d.z).normalize();
    this.g.bodies.lastDirT = this.g.bodies.time;
  }

  down(button: number) {
    if (this.g.rewind.global) return;   // o mapa está se remontando
    if (button === 0) { this.primary = true; this.holdT = 0; this.onPrimary(); }
    if (button === 2) { this.secondary = true; this.holdT2 = 0; this.onSecondary(); }
  }
  up(button: number) {
    if (button === 0) { this.primary = false; this.g.sfx.laser(false); this.beam.visible = false; this.beamGlow.visible = false; }
    if (button === 2) { this.secondary = false; this.g.sfx.pour(false); }
  }

  private onPrimary() {
    const id = this.tool.id;
    if (id === 'hammer') this.hammer(false);
    else if (id === 'shovel') this.dig();
    else if (id === 'bomb') this.throwBomb();
    else if (id === 'cannon') this.fire();
    else if (id === 'meteor') this.meteors();
    else if (id === 'build') this.build();
    else if (id === 'wreck') this.wreckKick(58);
    else if (id === 'fire') this.flame(1 / 60);
    else if (id === 'truck') this.truckUse();
    else if (id === 'car') this.carUse();
    else if (id === 'bolt') this.bolt();
    else if (id === 'hole') this.blackHole();
    else if (id === 'tornado') this.tornadoAt();
    else if (id === 'quake') this.quakeAt();
    else if (id === 'tsunami') this.tsunamiAt();
    else if (id === 'rewind') this.restoreAt();
  }

  private onSecondary() {
    const id = this.tool.id;
    if (id === 'hammer') this.hammer(true);
    else if (id === 'bomb') { for (const p of this.projs) if (p.kind === 'bomb') p.fuse = Math.min(p.fuse, 0.05 + Math.random() * 0.15); }
    else if (id === 'build') this.cyclePalette(1);
    else if (id === 'wreck') this.wreckDrop();
    else if (id === 'fire') this.splashWater();
    else if (id === 'truck') this.truck.exit();
    else if (id === 'car') { if (this.drive.driving) this.drive.exit(); else { this.carKind = (this.carKind + 1) % DRIVE_KINDS.length; this.onMsg?.(`Próximo carro: ${KIND_NAME[DRIVE_KINDS[this.carKind]]}`); } }
    else if (id === 'bolt') this.storm();
    else if (id === 'hole') this.hole.collapse();
    else if (id === 'tornado') this.twister.dissipate();
    else if (id === 'quake') this.quake.aftershock();
    else if (id === 'tsunami') this.tsunami.calm();
    else if (id === 'rewind') this.onRewindAll?.();
  }

  /** Tornado: clique no chão faz o funil descer ali; com ele já andando, o clique (e segurar) guia. */
  private tornadoAt(steerOnly = false) {
    const hit = this.pick(700, false);
    if (!hit) return;
    const tw = this.twister;
    if (tw.on && tw.dying < 0) { tw.steerTo(hit.px, hit.pz, steerOnly ? 0.45 : 1.4); return; }
    if (steerOnly) return;
    this.setLastDir();
    tw.spawn(hit.px, hit.pz, this.size);
  }

  /** Terremoto: o clique escolhe o epicentro; tremendo, um clique novo é um tremor secundário. */
  private quakeAt() {
    if (this.quake.on) { this.quake.aftershock(); return; }
    const hit = this.pick(900, false);
    if (!hit) return;
    this.setLastDir();
    this.quake.spawn(hit.px, hit.pz, this.size);
  }

  /** Tsunami: a onda sai do horizonte (atrás do que você está vendo) e vem na sua direção; bate mais forte onde você mirou. */
  private tsunamiAt() {
    const hit = this.pick(900, false);
    const cam = this.g.render.camera.position;
    let px = cam.x, pz = cam.z;
    if (hit) { px = hit.px; pz = hit.pz; }
    this.setLastDir();
    this.tsunami.spawn(px, pz, this.size);
  }

  /** Raio: cai no ponto mais alto perto de onde você mirou. */
  private bolt() {
    const hit = this.pick(600);
    if (!hit) return;
    this.setLastDir();
    this.sky.fire(hit.px, hit.py, hit.pz, this.size);
  }

  private storm() {
    const hit = this.pick(600);
    if (!hit) return;
    this.sky.storm(hit.px, hit.pz, this.size);
    this.g.sfx.whoosh();
  }

  /** Buraco negro: abre um pouco acima da superfície mirada (ou no ar, à frente). */
  private blackHole() {
    const h = this.hole;
    if (h.on) { h.collapse(); return; }
    const hit = this.pick(300);
    this.ctl.aim(_o, _d);
    const s = this.size;
    if (hit) _p.set(hit.px + hit.nx * s * 0.8, hit.py + hit.ny * s * 0.8 + s * 0.35, hit.pz + hit.nz * s * 0.8);
    else _p.copy(_o).addScaledVector(_d, 70);
    h.spawn(_p.x, _p.y, _p.z, s);
  }

  /** Dirigir: clique num carro entra nele; no chão, traz um carro novo (o modelo troca no botão direito). */
  private carUse() {
    const D = this.drive, g = this.g;
    if (D.driving) { g.sfx.honk(); return; }
    this.ctl.aim(_o, _d);
    const hc = g.vehicles.raycast(_o.x, _o.y, _o.z, _d.x, _d.y, _d.z, 220);
    if (hc && hc.car.m.wheels.length && !hc.car.m.prop) { D.enter(hc.car); return; }
    const hit = this.pick(220, false);
    if (!hit) return;
    const x = hit.px + hit.nx * 3, z = hit.pz + hit.nz * 3;
    const paints = [0xc2272d, 0x1f5fbf, 0xf2f2f2, 0x16181c, 0xe0b020, 0x2f8f4f, 0x8a8f98, 0xe2672a];
    const kind = DRIVE_KINDS[this.carKind];
    const car = g.vehicles.spawn({ kind, x, z, yaw: this.ctl.yaw + Math.PI / 2, paint: kind === 'taxi' || kind === 'police' || kind === 'cab' ? undefined : paints[(Math.random() * paints.length) | 0] });
    if (car) { g.fx.poof(car.pos.x, car.pos.y + 1, car.pos.z); D.enter(car); }
  }

  /** Caminhãozinho: clique no chão chama (e entra); dirigindo, o clique buzina. */
  private truckUse() {
    const t = this.truck;
    if (t.driving) { t.honk(); return; }
    const hit = this.pick(220, false);
    if (t.on && (!hit || t.pos.distanceTo(_p.set(hit.px, hit.py, hit.pz)) < 12 * t.scale + 4)) { t.enter(); return; }
    if (!hit) return;
    // mirou numa parede: aparece no chão do lado de cá dela
    const s = this.size, w = this.g.world;
    const x = hit.px + hit.nx * 5 * s, z = hit.pz + hit.nz * 5 * s;
    let y = Math.floor(hit.py + hit.ny * 2 + 1);
    while (y < SY - 1 && w.solid(Math.floor(x), y, Math.floor(z))) y++;
    while (y > 0 && !w.solid(Math.floor(x), y - 1, Math.floor(z))) y--;
    t.scale = s;
    t.place(x, y + 1.5, z, this.ctl.yaw);
    t.enter();
  }

  private hammer(strong: boolean) {
    const hit = this.pick(220);
    // acertou um bichinho antes da parede? ele sai voando (e volta tontinho)
    const ch = this.g.critters.rayHit(_o, _d, hit ? hit.t + 0.5 : 220);
    if (ch) {
      this.g.critters.bonk(ch.c, _d, strong ? 34 : 22);
      this.g.render.shake = Math.max(this.g.render.shake, 0.1);
      return;
    }
    if (!hit) return;
    this.setLastDir();
    // pancada forte em objeto pequeno (dominó, poste, caixote): empurra inteiro
    const hm = this.g.world.get(hit.x, hit.y, hit.z);
    if (strong && this.g.topple(hit.x, hit.y, hit.z, _d.x, _d.z, 22) > 0) {
      this.g.sfx.hit(SOUND[hm] ?? 2, 0.8, hit.t * 0.3);
      this.g.render.shake = Math.max(this.g.render.shake, 0.2);
      return;
    }
    const r = this.size * (strong ? 1.7 : 1);
    // na lataria do carro: o golpe é no ponto exato (não no centro do bloco)
    const car = (hit as { car?: unknown }).car || (hit as { boat?: unknown }).boat;
    const bx = car ? hit.px : hit.x + .5, by = car ? hit.py : hit.y + .5, bz = car ? hit.pz : hit.z + .5;
    const cx = bx - hit.nx * r * 0.25, cy = by - hit.ny * r * 0.25, cz = bz - hit.nz * r * 0.25;
    const res = carve(this.g, cx, cy, cz, r, {
      speed: strong ? 16 : 9, push: [_d.x * 7 + hit.nx * 5, _d.y * 7 + hit.ny * 5 + 2, _d.z * 7 + hit.nz * 5],
      noise: 0.22, hardScale: 0.25, dust: 4, maxP: 700,
    });
    if (!res.count) { this.g.sfx.hit(1, 0.3, hit.t); return; }
    this.g.stats.destroyed += res.count;
    this.g.sfx.hit(dominant(res), Math.min(1.2, 0.4 + res.count / 120), hit.t * 0.3);
    this.g.render.shake = Math.max(this.g.render.shake, strong ? 0.35 : 0.12);
    this.g.debris.impulse(cx, cy, cz, r * 2, strong ? 10 : 4);
    if (strong) this.g.bodies.blast(cx, cy, cz, r, 14);
  }

  private dig() {
    const hit = this.pick(160);
    if (!hit) return;
    const r = this.size;
    const cx = hit.x + .5, cy = hit.y + .5, cz = hit.z + .5;
    const res = carve(this.g, cx, cy, cz, r, {
      speed: 5, push: [-_d.x * 6, 9, -_d.z * 6], noise: 0.18, collect: true, maxP: 260, sizeMin: 0.5, sizeMax: 0.85,
      filter: (m) => KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR || KIND[m] === K_LIQUID || LEAFY[m] === 1,
    });
    if (!res.count) { this.g.sfx.hit(5, 0.25, 10); return; }
    for (const [m, n] of res.mats) for (let k = 0; k < n; k++) if (this.bag.length < 12000 && !LEAFY[m]) this.bag.push(m);
    if (this.bag.length >= 2000) this.g.ach.unlock('toupeira');
    this.g.stats.destroyed += res.count;
    this.g.stats.dug += res.count;
    this.g.sfx.hit(SOUND[[...res.mats.keys()][0]] ?? 0, 0.6, 6);
    this.onChange?.();
  }

  private pour(dt: number) {
    const g = this.g;
    this.ctl.aim(_o, _d);
    const n = Math.min(Math.floor(dt * 620) + (Math.random() < (dt * 620) % 1 ? 1 : 0), g.debris.free - 100);
    const right = new THREE.Vector3(_d.z, 0, -_d.x).normalize();
    for (let i = 0; i < n; i++) {
      const m = this.bag.length ? this.bag.pop()! : M.SAND;
      const s = 0.6 + this.size * 0.12;
      const ox = _o.x + _d.x * 4 + right.x * 1.4 + (Math.random() - .5) * s;
      const oy = _o.y + _d.y * 4 - 1.2 + (Math.random() - .5) * s;
      const oz = _o.z + _d.z * 4 + right.z * 1.4 + (Math.random() - .5) * s;
      const sp = 15 + Math.random() * 4;
      g.debris.spawn(ox, oy, oz, _d.x * sp + (Math.random() - .5) * 2, _d.y * sp + 3 + Math.random() * 2, _d.z * sp + (Math.random() - .5) * 2,
        m, 0, 0.9, P_KEEP, (Math.random() * 999) | 0, (Math.random() * 999) | 0, 7);
    }
    g.sfx.pour(true);
    this.onChange?.();
  }

  private spawnProj(kind: Proj['kind'], pos: THREE.Vector3, vel: THREE.Vector3, r: number, size: number, delay = 0) {
    const mat = kind === 'bomb' ? this.bombMat.clone() : kind === 'ball' ? this.ballMat : this.meteorMat;
    const mesh = new THREE.Mesh(this.bombGeo, mat);
    mesh.scale.setScalar(r);
    mesh.castShadow = true;
    mesh.position.copy(pos);
    mesh.visible = delay <= 0;
    this.g.render.scene.add(mesh);
    const p: Proj = { kind, pos: pos.clone(), vel: vel.clone(), r, t: 0, fuse: 2.2, energy: 0, mesh, size, rolling: false, beepT: 0, dead: false, delay, boat: null, local: null };
    if (kind === 'ball') p.energy = 140 * size * size;
    this.projs.push(p);
    return p;
  }

  private throwBomb() {
    this.ctl.aim(_o, _d);
    this.setLastDir();
    const pos = _o.clone().addScaledVector(_d, 3).add(new THREE.Vector3(0, -0.6, 0));
    const vel = _d.clone().multiplyScalar(52).add(new THREE.Vector3(0, 9, 0));
    this.spawnProj('bomb', pos, vel, 1.3, this.size);
    this.g.sfx.whoosh();
  }

  private fire() {
    this.ctl.aim(_o, _d);
    this.setLastDir();
    const pos = _o.clone().addScaledVector(_d, 3);
    this.spawnProj('ball', pos, _d.clone().multiplyScalar(150), this.size, this.size);
    this.g.sfx.cannon();
    this.g.render.shake = Math.max(this.g.render.shake, 0.18);
  }

  private meteors() {
    const hit = this.pick(500);
    if (!hit) return;
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, rr = Math.random() * this.size * 4;
      const tx = hit.px + Math.cos(a) * rr, tz = hit.pz + Math.sin(a) * rr;
      const from = new THREE.Vector3(tx - 60 + Math.random() * 30, SY + 90 + Math.random() * 40, tz - 40 + Math.random() * 30);
      const vel = new THREE.Vector3(tx, hit.py, tz).sub(from).normalize().multiplyScalar(110 + Math.random() * 30);
      this.spawnProj('meteor', from, vel, 1.6 + this.size * 0.18, this.size, i * 0.22 + Math.random() * 0.15);
    }
    this.g.sfx.meteor();
    this.g.stats.meteors++;
    this.g.ach.unlock('dinossauros');
  }

  /** Lança-chamas: jato de fogo até a mira e acende o que queima. */
  private flame(dt: number) {
    const g = this.g;
    const hit = this.pick(70);
    this.ctl.aim(_o, _d);
    const cam = g.render.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const from = cam.position.clone().addScaledVector(right, 0.8).addScaledVector(up, -0.9).addScaledVector(_d, 2.6);
    const to = hit ? new THREE.Vector3(hit.px, hit.py, hit.pz) : _o.clone().addScaledVector(_d, 40);
    const n = Math.max(2, Math.round(dt * 180));
    for (let i = 0; i < n; i++) {
      const t = 0.06 + 0.94 * Math.pow(Math.random(), 0.6);
      const p = from.clone().lerp(to, t);
      const sp = 0.4 + t * this.size * 0.5;
      g.fx.flame(p.x + (Math.random() - .5) * sp, p.y + (Math.random() - .5) * sp - 0.5, p.z + (Math.random() - .5) * sp, 0.3 + t * (0.9 + this.size * 0.45));
    }
    if (Math.random() < dt * 6) g.sfx.whoosh();
    const ch = g.critters.rayHit(_o, _d, hit ? hit.t : 40);
    if (ch) g.critters.singe(ch.c);
    if (!hit) return;
    this.setLastDir();
    if (hit.boat && Math.random() < dt * 2) g.boats.ignite(hit.boat);
    const car = (hit as { car?: import('./vehicles').Car }).car;
    if (car && Math.random() < dt * 0.7) g.vehicles.ignite(car);
    const c = g.fire.igniteSphere(hit.px - hit.nx * 0.5, hit.py - hit.ny * 0.5, hit.pz - hit.nz * 0.5, this.size, Math.min(1, dt * 14), 120);
    if (!c && Math.random() < dt * 8) g.fx.sparks(hit.px, hit.py, hit.pz, 2, hit.nx, hit.ny, hit.nz, 6, 0.8);
    if (Math.random() < dt * 10) g.render.flash(hit.px + hit.nx * 2, hit.py + hit.ny * 2 + 1, hit.pz + hit.nz * 2, 130, 0.12, 0xff7a2a);
  }

  /** Balde d'água: apaga o fogo onde mirou e a água cai de verdade. */
  private splashWater() {
    const g = this.g;
    const hit = this.pick(90);
    this.ctl.aim(_o, _d);
    const r = this.size * 2.4;
    if (hit) {
      const put = g.fire.douse(hit.px, hit.py, hit.pz, r) + (g.boats.any ? g.boats.douse(hit.px, hit.py, hit.pz, r) * 20 : 0)
        + (g.vehicles.any ? g.vehicles.douse(hit.px, hit.py, hit.pz, r) * 20 : 0);
      g.stats.doused += put;
      for (const c of g.critters.list) if (c.pos.distanceTo(_p.set(hit.px, hit.py, hit.pz)) < r + 2) c.singe = 0;
      for (let i = 0; i < Math.min(12, put); i++) g.fx.steam(hit.px + (Math.random() - .5) * r, hit.py + (Math.random() - .5) * r * 0.5, hit.pz + (Math.random() - .5) * r);
      if (put) g.sfx.hiss(hit.t);
    }
    // um balde de gotas de verdade
    const n = Math.min(90, g.debris.free - 200);
    for (let i = 0; i < n; i++) {
      const sp = 26 + Math.random() * 8;
      g.debris.spawn(_o.x + _d.x * 3 + (Math.random() - .5) * 1.2, _o.y + _d.y * 3 - 0.6 + (Math.random() - .5), _o.z + _d.z * 3 + (Math.random() - .5) * 1.2,
        _d.x * sp + (Math.random() - .5) * 5, _d.y * sp + 4 + Math.random() * 3, _d.z * sp + (Math.random() - .5) * 5,
        M.WATER, 0, 0.5, P_KEEP, (Math.random() * 999) | 0, (Math.random() * 999) | 0, 7);
    }
    g.sfx.hit(S_WATER, 0.5, 6);
  }

  private laser(dt: number) {
    const g = this.g;
    const hit = this.pick(260);
    this.ctl.aim(_o, _d);
    const cam = g.render.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const from = cam.position.clone().addScaledVector(right, 0.9).addScaledVector(up, -0.7).addScaledVector(_d, 1.2);
    const to = hit ? new THREE.Vector3(hit.px, hit.py, hit.pz) : _o.clone().addScaledVector(_d, 260);
    const len = from.distanceTo(to);
    for (const b of [this.beam, this.beamGlow]) {
      b.visible = true; b.position.copy(from); b.lookAt(to); b.scale.set(1, 1, len);
    }
    (this.beamGlow.material as THREE.MeshBasicMaterial).opacity = 0.25 + Math.random() * 0.2;
    g.sfx.laser(true);
    const ch = g.critters.rayHit(_o, _d, hit ? hit.t : 260);
    if (ch && Math.random() < dt * 8) { g.critters.singe(ch.c); g.critters.bonk(ch.c, _d, 12); }
    if (!hit) return;
    this.setLastDir();
    const r = this.size;
    const cx = hit.px - hit.nx * 0.4 + _d.x * r * 0.4, cy = hit.py - hit.ny * 0.4 + _d.y * r * 0.4, cz = hit.pz - hit.nz * 0.4 + _d.z * r * 0.4;
    const res = carve(g, cx, cy, cz, r, { speed: 5, push: [hit.nx * 4, hit.ny * 4 + 2, hit.nz * 4], noise: 0.1, scorch: 210, pChance: 0.22, sizeMin: 0.35, sizeMax: 0.6 });
    g.stats.destroyed += res.count;
    g.fx.sparks(hit.px, hit.py, hit.pz, 3 + (Math.random() * 4 | 0), hit.nx, hit.ny, hit.nz, 14);
    if (Math.random() < dt * 14) {
      const m = g.world.get(hit.x, hit.y, hit.z) || M.STONE;
      voxelColorLinear(m, 0, 0, 0, 120, _c, 0);
      g.fx.dust(hit.px, hit.py, hit.pz, 0.35, 0.33, 0.32, 1, 1, 1.6);
    }
    g.render.flash(hit.px + hit.nx, hit.py + hit.ny, hit.pz + hit.nz, 260, 0.08, 0xff4a7a);
    if (Math.random() < dt * 3) g.fire.igniteSphere(hit.px, hit.py, hit.pz, r + 1.2, 0.3, 6);
  }

  update(dt: number, sdt: number) {
    const id = this.tool.id;
    this.g.movers.length = 0;
    if (this.primary) {
      this.holdT += dt;
      if (id === 'hammer' && this.holdT > 0.14) { this.holdT = 0; this.hammer(false); }
      if (id === 'shovel' && this.holdT > 0.16) { this.holdT = 0; this.dig(); }
      if (id === 'cannon' && this.holdT > 0.38) { this.holdT = 0; this.fire(); }
      if (id === 'laser') this.laser(dt);
      if (id === 'fire') this.flame(dt);
      if (id === 'build' && this.holdT > 0.2) { this.holdT = 0; this.build(); }
      if (id === 'bolt' && this.holdT > 0.55) { this.holdT = 0; this.bolt(); }
      if (id === 'rewind' && this.holdT > 0.2) { this.holdT = 0; this.restoreAt(); }
      if (id === 'tornado' && this.holdT > 0.12) { this.holdT = 0; this.tornadoAt(true); }
    }
    if (this.secondary) {
      this.holdT2 += dt;
      if (id === 'shovel') this.pour(dt);
      if (id === 'hammer' && this.holdT2 > 0.45) { this.holdT2 = 0; this.hammer(true); }
      if (id === 'fire' && this.holdT2 > 0.35) { this.holdT2 = 0; this.splashWater(); }
    }
    this.updateProjs(sdt);
    this.updateGhost();
    this.updateWreck(dt, sdt);
    // o que está voando rápido derruba bichinhos no caminho
    for (const p of this.projs) if (p.delay <= 0) this.g.movers.push({ p: p.pos, v: p.vel, r: p.r });
    if (this.wk.on) this.g.movers.push({ p: this.wk.pos, v: this.wk.vel, r: this.size });
    this.sky.update(sdt);
    this.hole.update(sdt);
    this.twister.update(sdt);
    this.quake.update(sdt);
    this.tsunami.update(sdt);
    const ts = this.sizes[TRUCK];
    this.truck.scale += (ts - this.truck.scale) * Math.min(1, dt * 4);
    this.truck.update(sdt);
    this.drive.update(sdt);
  }

  get busy() { return this.projs.length > 0 || (this.wk.on && this.wk.vel.lengthSq() > 0.02) || this.truck.busy || this.drive.busy || this.sky.busy || this.hole.on || this.twister.on || this.quake.on || this.tsunami.on; }

  // ---------- bola de demolição ----------
  get wreckLen() { return 13 + this.size * 1.6; }

  private wreckAnchor(out: THREE.Vector3) {
    const r = this.size, p = this.ctl.pos;
    const ahead = 9 + r * 1.6;
    return out.set(p.x - Math.sin(this.ctl.yaw) * ahead, p.y + this.wreckLen - 6 - r * 0.6, p.z - Math.cos(this.ctl.yaw) * ahead);
  }

  /** Para onde a bola quer ir: o ponto mirado (ou bem à frente). */
  private wreckTarget(out: THREE.Vector3) {
    const hit = this.pick(260);
    if (hit) return out.set(hit.px, hit.py, hit.pz);
    this.ctl.aim(_o, _d);
    return out.copy(_o).addScaledVector(_d, 80);
  }

  /** Corrente que a bola consegue alcançar até o ponto mirado. */
  private wreckReach(target: THREE.Vector3) {
    return Math.max(0, Math.min(48, target.distanceTo(this.wreckAnchor(_t2)) + this.size * 0.4 - this.wreckLen));
  }

  /** Arremessa a bola na mira: a corrente solta o quanto precisar e depois recolhe. */
  private wreckKick(speed: number) {
    const k = this.wk;
    if (!k.on || k.grow < 0.6) return;
    const tgt = this.wreckTarget(new THREE.Vector3());
    k.extra = Math.max(k.extra, this.wreckReach(tgt));
    k.hold = 0.5;
    _t.copy(tgt).sub(k.pos);
    const dist = _t.length();
    if (dist < 1e-3) return;
    const t = dist / speed;
    k.vel.copy(_t).multiplyScalar(speed / dist);
    k.vel.y += Math.min(30, 0.5 * GRAVITY * t); // compensa a queda no caminho
    this.setLastDir();
    this.g.sfx.whoosh(); this.g.sfx.clank(0.8);
  }

  private wreckDrop() {
    const k = this.wk;
    if (!k.on || k.grow < 0.95) return;
    this.wreckTarget(_t).sub(k.pos).normalize();
    const v = k.vel.clone().addScaledVector(_t, 30);
    if (v.length() < 45) v.setLength(45);
    this.setLastDir();
    this.spawnProj('ball', k.pos, v, this.size, this.size * 1.15);
    this.g.sfx.clank(1); this.g.sfx.whoosh();
    k.on = false; k.respawn = 0.9;
  }

  /** Voxels sólidos encostando na bola: devolve a quantidade e a normal (de dentro para fora) em _n. */
  private overlap(pos: THREE.Vector3, r: number, list: number[] | null) {
    const w = this.g.world, mat = w.mat;
    const x0 = Math.max(0, Math.floor(pos.x - r)), x1 = Math.min(SX - 1, Math.floor(pos.x + r));
    const y0 = Math.max(0, Math.floor(pos.y - r)), y1 = Math.min(SY - 1, Math.floor(pos.y + r));
    const z0 = Math.max(0, Math.floor(pos.z - r)), z1 = Math.min(SZ - 1, Math.floor(pos.z + r));
    const r2 = r * r;
    let n = 0;
    _n.set(0, 0, 0);
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const i = x + DZ * z + DY * y;
      const m = mat[i];
      if (!SOLID[m]) continue;
      const dx = pos.x - x - .5, dy = pos.y - y - .5, dz = pos.z - z - .5;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2) + 1e-3, wgt = (r - d) / d;
      _n.x += dx * wgt; _n.y += dy * wgt; _n.z += dz * wgt;
      n++;
      if (list) list.push(m);
    }
    // abaixo do mundo conta como chão
    if (pos.y - r < 0) { _n.y += (r - pos.y) * 2; n++; }
    return n;
  }

  private updateWreck(dt: number, sdt: number) {
    const k = this.wk, g = this.g;
    const want = this.tool.id === 'wreck' && this.ctl.enabled;
    if (!want) {
      if (this.wreckBall.visible) { this.wreckBall.visible = false; this.chain.visible = false; this.hook.visible = false; }
      k.on = false; k.respawn = 0;
      return;
    }
    const r = this.size;
    this.wreckAnchor(_a);
    if (!k.on) {
      k.respawn -= dt;
      this.hook.visible = true; this.hook.position.copy(_a);
      this.wreckBall.visible = false; this.chain.visible = false;
      if (k.respawn > 0) return;
      k.on = true; k.grow = 0.05;
      k.pos.copy(_a).y -= this.wreckLen * 0.7;
      k.vel.set(0, 0, 0); k.extra = 0; k.hold = 0;
      k.prevAnchor.copy(_a);
    }
    k.grow = Math.min(1, k.grow + dt * 2.5);
    k.hitCd -= dt; k.clankT -= dt;
    k.smash *= Math.exp(-dt * 0.7);
    const rr = r * k.grow;
    // segurando: a corrente acompanha a mira e a bola é puxada até ela; soltou: recolhe
    let drive = 0;
    if (this.primary) {
      const tgt = this.wreckTarget(_t2.set(0, 0, 0)).clone();
      const want = this.wreckReach(tgt);
      k.extra += Math.max(-30 * dt, Math.min(40 * dt, want - k.extra));
      k.hold = Math.max(k.hold, 0.15);
      _t.copy(tgt).sub(k.pos);
      const d = _t.length();
      if (d > 0.5) { _t.divideScalar(d); drive = 95; }
    } else {
      k.hold -= dt;
      if (k.hold <= 0) k.extra = Math.max(0, k.extra - 30 * dt);
    }
    const L = this.wreckLen + k.extra;
    const sp0 = k.vel.length();
    const steps = Math.min(14, Math.max(1, Math.ceil(Math.max(sp0 * sdt, k.prevAnchor.distanceTo(_a)) / 0.35)));
    const h = sdt / steps;
    const mass = r * r * r * 1.2;
    const list: number[] = [];
    k.contact = Math.max(0, k.contact - dt);
    void sp0;
    for (let s = 1; s <= steps; s++) {
      if (h <= 0) break;
      _p.copy(k.prevAnchor).lerp(_a, s / steps); // âncora andando junto com a câmera
      const prev = _n2.copy(k.pos);
      k.vel.y -= GRAVITY * h;
      if (drive) k.vel.addScaledVector(_t, drive * h);
      k.vel.multiplyScalar(1 - (k.wet ? 2.6 : 0.12) * h);
      if (k.vel.lengthSq() > 72 * 72) k.vel.setLength(72);
      k.pos.addScaledVector(k.vel, h);
      // corrente (só puxa, nunca empurra)
      _d.copy(k.pos).sub(_p);
      const dl = _d.length();
      if (dl > L) {
        k.pos.copy(_p).addScaledVector(_d, L / dl);
        if (k.clankT <= 0 && k.vel.length() > 14) { k.clankT = 0.35; g.sfx.clank(k.vel.length() / 40); }
        k.vel.copy(k.pos).sub(prev).divideScalar(h); // a corrente (e a câmera arrastando) vira velocidade
      }
      // carro: amassa e sai rolando (corpo rígido), não vira entulho de bloco
      if (g.vehicles.any && k.grow > 0.9 && g.vehicles.ram(k.pos.x, k.pos.y, k.pos.z, k.vel.x, k.vel.y, k.vel.z, rr, mass * 2)) {
        k.vel.multiplyScalar(0.72);
        g.render.shake = Math.max(g.render.shake, 0.25);
      }
      // batida: quebra o que der, empurra para fora do resto
      list.length = 0;
      const rc = rr + 0.4;
      const n = this.overlap(k.pos, rc, list);
      if (n) {
        const nl = _n.length();
        const nrm = nl > 1e-4 ? _n.clone().divideScalar(nl) : new THREE.Vector3(0, 1, 0);
        const speed = k.vel.length(), vn = Math.max(0, -k.vel.dot(nrm));
        const hitSp = vn * 0.65 + speed * 0.35;
        const E = 0.5 * mass * hitSp * hitSp;
        let cost = 0, can = 0;
        for (const m of list) {
          const lim = this.breakSpeed(m);
          if (hitSp > lim) { cost += 3 + HARD[m] * 34 * ((KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR) ? 1.6 : 1); can++; }
        }
        const soft = cost > E * 0.8; // não aguenta tudo: só o que é fraquinho
        if (can && k.grow > 0.9) {
          const res = carve(g, k.pos.x, k.pos.y, k.pos.z, rc + 0.3, {
            speed: 3 + hitSp * 0.22, push: [k.vel.x * 0.5, k.vel.y * 0.4 + 2, k.vel.z * 0.5], noise: 0.06, maxP: 520, dust: 4, sizeMin: 0.55, sizeMax: 1.0,
            filter: (m) => m !== M.VEH && SOLID[m] === 1 && hitSp > this.breakSpeed(m) && (!soft || this.breakSpeed(m) < 5),
          });
          if (res.count) {
            const spent = soft ? res.count * 4 : Math.min(cost, E * 0.8);
            k.vel.multiplyScalar(Math.sqrt(Math.max(0.04, 1 - spent / Math.max(1, E))));
            g.stats.destroyed += res.count;
            const dist = g.render.camera.position.distanceTo(k.pos);
            if (k.hitCd <= 0) {
              k.hitCd = 0.09;
              g.sfx.hit(dominant(res), Math.min(1.3, 0.35 + res.count / 70), dist * 0.4);
              if (res.count > 12) g.sfx.thud(Math.min(1, hitSp / 40), dist);
            }
            g.render.shake = Math.max(g.render.shake, Math.min(0.55, 0.06 + res.count / 260));
            g.debris.impulse(k.pos.x, k.pos.y, k.pos.z, rr * 2.2, Math.min(18, hitSp * 0.35));
            g.bodies.lastDir.set(k.vel.x, 0, k.vel.z).normalize(); g.bodies.lastDirT = g.bodies.time;
            g.bodies.blast(k.pos.x, k.pos.y, k.pos.z, rr * 1.1, Math.min(26, hitSp * 0.6));
            k.smash += res.count;
            if (hitSp > 30 && k.smash >= 400) g.ach.unlock('demolidor');
          }
        }
        // empurra para fora do que ficou e quica de leve
        for (let it = 0; it < 6; it++) {
          const left = this.overlap(k.pos, rc, null);
          if (!left) break;
          const l2 = _n.length();
          if (l2 < 0.05 || left > rr * rr * rr * 2.6) { k.pos.lerp(_p, 0.12); continue; } // enterrada: sobe pela corrente
          _n.divideScalar(l2);
          k.pos.addScaledVector(_n, Math.min(0.4, 0.03 + 0.2 * left / Math.max(1, rr * rr)));
          const vn2 = k.vel.dot(_n);
          if (vn2 < 0) {
            if (it === 0 && k.contact <= 0 && -vn2 > 7 && k.hitCd <= 0) {
              k.hitCd = 0.12;
              g.sfx.hit(1, Math.min(0.9, -vn2 / 30), g.render.camera.position.distanceTo(k.pos) * 0.4);
            }
            k.vel.addScaledVector(_n, -vn2 * 1.25);
            k.vel.multiplyScalar(1 - 4 * h); // atrito
          }
          k.contact = 0.15;
        }
      }
      // água
      const wx = Math.floor(k.pos.x), wy = Math.floor(k.pos.y), wz = Math.floor(k.pos.z);
      const wet = g.world.get(wx, wy, wz) === M.WATER;
      if (wet && !k.wet && k.vel.length() > 5) {
        g.fx.splash(k.pos.x, k.pos.y + rr * 0.5, k.pos.z, Math.min(2, k.vel.length() / 18));
        g.sfx.hit(S_WATER, Math.min(1.2, k.vel.length() / 25), g.render.camera.position.distanceTo(k.pos) * 0.4);
      }
      k.wet = wet;
    }
    k.prevAnchor.copy(_a);
    this.drawWreck(_a, rr, L);
  }

  /** Velocidade mínima para quebrar cada material. */
  private breakSpeed(m: number) {
    if (KIND[m] === K_BEDROCK) return 1e9;
    if (LEAFY[m] || GLASSY[m] || HARD[m] <= 0.12) return 3;
    if (KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR) return 21;
    return 8 + HARD[m] * 6;
  }

  private drawWreck(anchor: THREE.Vector3, rr: number, L: number) {
    const k = this.wk;
    this.hook.visible = true; this.hook.position.copy(anchor);
    this.hook.rotation.y = this.ctl.yaw;
    const b = this.wreckBall;
    b.visible = true; b.position.copy(k.pos); b.scale.setScalar(rr);
    _d.copy(anchor).sub(k.pos);
    const dl = _d.length();
    if (dl > 1e-3) b.quaternion.setFromUnitVectors(_Y, _d.divideScalar(dl));
    // corrente: da polia até a argola da bola, com barriga quando está frouxa
    const A = _o.copy(anchor); A.y -= 1.0;
    const B = _p.copy(k.pos).addScaledVector(_d, rr * 1.22);
    const span = A.distanceTo(B);
    const len = Math.max(span, L - rr * 1.22 - 1);
    const sag = Math.sqrt(Math.max(0, len * len - span * span)) * 0.5;
    const C = _t.copy(A).add(B).multiplyScalar(0.5); C.y -= sag * 2;
    const nL = Math.min(MAX_LINKS, Math.max(2, Math.ceil(len / 0.78)));
    const P = new THREE.Vector3(), T = new THREE.Vector3();
    for (let i = 0; i < nL; i++) {
      const t = (i + 0.5) / nL, u = 1 - t;
      P.set(u * u * A.x + 2 * u * t * C.x + t * t * B.x, u * u * A.y + 2 * u * t * C.y + t * t * B.y, u * u * A.z + 2 * u * t * C.z + t * t * B.z);
      T.set(2 * u * (C.x - A.x) + 2 * t * (B.x - C.x), 2 * u * (C.y - A.y) + 2 * t * (B.y - C.y), 2 * u * (C.z - A.z) + 2 * t * (B.z - C.z));
      if (T.lengthSq() < 1e-6) T.set(0, -1, 0);
      T.normalize();
      _q.setFromUnitVectors(_Y, T);
      _q2.setFromAxisAngle(_Y, (i & 1) * Math.PI / 2);
      _q.multiply(_q2);
      _m4.compose(P, _q, _s1);
      this.chain.setMatrixAt(i, _m4);
    }
    this.chain.count = nL;
    this.chain.instanceMatrix.needsUpdate = true;
    this.chain.visible = true;
  }

  private updateProjs(dt: number) {
    const g = this.g, w = g.world;
    for (const p of this.projs) {
      if (p.delay > 0) { p.delay -= dt; p.mesh.visible = p.delay <= 0; continue; }
      p.t += dt;
      if (p.kind === 'bomb') {
        p.fuse -= dt;
        p.beepT -= dt;
        const rate = p.fuse < 0.6 ? 0.08 : p.fuse < 1.2 ? 0.18 : 0.35;
        if (p.beepT <= 0) { p.beepT = rate; g.sfx.beep(p.fuse < 0.6); (p.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 4; }
        const em = p.mesh.material as THREE.MeshStandardMaterial;
        em.emissiveIntensity = Math.max(0, em.emissiveIntensity - dt * 30);
        if (p.boat && !p.boat.alive) { p.boat = null; p.local = null; }
        if (p.boat && p.local) g.boats.toWorld(p.boat, p.local.x, p.local.y, p.local.z, p.pos);
        else {
          this.ballPhysics(p, dt, 0.35);
          // caiu num barco: gruda no convés e vai junto
          const b = g.boats.any ? g.boats.touch(p.pos, p.r * 0.8) : null;
          if (b) {
            const l = g.boats.toLocal(b, p.pos.x, p.pos.y, p.pos.z, new THREE.Vector3());
            for (let k = 0; k < 40 && g.boats.solidLocal(b, l.x, l.y - p.r * 0.7, l.z); k++) l.y += 0.25;
            p.boat = b; p.local = l; p.vel.set(0, 0, 0);
            g.sfx.hit(5, 0.25, g.render.camera.position.distanceTo(p.pos));
          }
        }
        if (p.fuse <= 0) {
          p.dead = true;
          explode(g, p.pos.x, p.pos.y, p.pos.z, p.size);
        }
      } else if (p.kind === 'meteor') {
        const steps = Math.ceil(p.vel.length() * dt / 0.5);
        for (let s = 0; s < steps && !p.dead; s++) {
          p.pos.addScaledVector(p.vel, dt / steps);
          if (this.touches(p.pos, p.r * 0.7) || (g.boats.any && g.boats.touch(p.pos, p.r * 0.7)) || p.pos.y < -20) {
            p.dead = true;
            explode(g, p.pos.x, p.pos.y, p.pos.z, p.size * (0.85 + Math.random() * 0.4));
            g.fire.igniteSphere(p.pos.x, p.pos.y, p.pos.z, p.size + 4, 0.35, 120);
          }
        }
        g.fx.fireTrail(p.pos.x, p.pos.y, p.pos.z, p.r * 1.6);
        g.fx.fireTrail(p.pos.x - p.vel.x * 0.01, p.pos.y - p.vel.y * 0.01, p.pos.z - p.vel.z * 0.01, p.r * 1.3);
        p.mesh.rotation.x += dt * 5; p.mesh.rotation.z += dt * 3;
      } else {
        if (!p.rolling) this.ballPlow(p, dt);
        else this.ballPhysics(p, dt, 0.25);
        if (p.t > 7 || (p.rolling && p.t > 4)) p.dead = true;
      }
      if (p.pos.y < -100 || Math.abs(p.pos.x - SX / 2) > 900 || Math.abs(p.pos.z - SZ / 2) > 900) p.dead = true;
      p.mesh.position.copy(p.pos);
      if (p.kind === 'ball' && p.rolling) p.mesh.scale.setScalar(p.r * Math.min(1, (7 - p.t) / 0.5 + 0.0001));
    }
    for (const p of this.projs) if (p.dead) {
      g.render.scene.remove(p.mesh);
      if (p.kind === 'bomb') (p.mesh.material as THREE.Material).dispose();
    }
    this.projs = this.projs.filter((p) => !p.dead);
  }

  private touches(pos: THREE.Vector3, r: number) {
    const w = this.g.world;
    for (const [dx, dy, dz] of [[0, 0, 0], [r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]])
      if (w.solid(Math.floor(pos.x + dx), Math.floor(pos.y + dy), Math.floor(pos.z + dz))) return true;
    return false;
  }

  /** Física simples de bola: quica e rola. */
  private ballPhysics(p: Proj, dt: number, bounce: number) {
    const w = this.g.world;
    p.vel.y -= GRAVITY * dt;
    const steps = Math.max(1, Math.ceil(p.vel.length() * dt / 0.4));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (let a = 0; a < 3; a++) {
        const v = p.vel.getComponent(a);
        const np = p.pos.clone(); np.setComponent(a, np.getComponent(a) + v * h);
        const probe = np.clone(); probe.setComponent(a, probe.getComponent(a) + Math.sign(v) * p.r * 0.9);
        if (w.solid(Math.floor(probe.x), Math.floor(probe.y), Math.floor(probe.z))) {
          p.vel.setComponent(a, -v * bounce);
          if (a === 1) { p.vel.x *= 0.8; p.vel.z *= 0.8; }
          if (Math.abs(v) > 12 && p.kind === 'bomb') this.g.sfx.hit(5, 0.25, this.g.render.camera.position.distanceTo(p.pos));
        } else p.pos.copy(np);
      }
    }
    p.mesh.rotation.x += p.vel.z * dt * 0.5; p.mesh.rotation.z -= p.vel.x * dt * 0.5;
  }

  /** Bola de canhão: atravessa voxels gastando energia conforme a dureza. */
  private ballPlow(p: Proj, dt: number) {
    const g = this.g, w = g.world, mat = w.mat;
    p.vel.y -= GRAVITY * 0.25 * dt;
    const steps = Math.max(1, Math.ceil(p.vel.length() * dt / 0.45));
    const h = dt / steps;
    let removedTotal = 0;
    const r = p.r, r2 = r * r;
    const sounds = new Float32Array(8);
    for (let s = 0; s < steps && !p.rolling; s++) {
      p.pos.addScaledVector(p.vel, h);
      // atravessa barcos também
      if (g.boats.any) {
        const nb = g.boats.hit(p.pos.x, p.pos.y, p.pos.z, r, p.vel.length() * 0.25);
        if (nb) { p.energy -= nb * 2; removedTotal += nb; sounds[5] += nb; if (p.energy <= 0) { p.rolling = true; p.vel.multiplyScalar(0.18); break; } }
      }
      const x0 = Math.floor(p.pos.x - r), x1 = Math.floor(p.pos.x + r);
      const y0 = Math.floor(p.pos.y - r), y1 = Math.floor(p.pos.y + r);
      const z0 = Math.floor(p.pos.z - r), z1 = Math.floor(p.pos.z + r);
      for (let y = Math.max(0, y0); y <= Math.min(SY - 1, y1); y++) for (let z = Math.max(0, z0); z <= Math.min(SZ - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(SX - 1, x1); x++) {
        const i = x + DZ * z + DY * y;
        const m = mat[i];
        if (!m) continue;
        const dx = x + .5 - p.pos.x, dy = y + .5 - p.pos.y, dz = z + .5 - p.pos.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        if (KIND[m] === K_BEDROCK || p.energy <= 0) { p.rolling = true; break; }
        p.energy -= 0.6 + HARD[m] * 4;
        const t = w.tint[i];
        w.set(x, y, z, 0);
        removedTotal++;
        sounds[SOUND[m]]++;
        if (g.debris.free > 400 && Math.random() < 0.8)
          g.debris.spawn(x + .5, y + .5, z + .5, p.vel.x * 0.32 + (Math.random() - .5) * 9, p.vel.y * 0.25 + Math.random() * 7, p.vel.z * 0.32 + (Math.random() - .5) * 9,
            m, t, 0.55 + Math.random() * 0.4, LEAFY[m] ? 0 : 0, x, y, z);
      }
      if (p.rolling) { p.vel.multiplyScalar(0.18); break; }
    }
    if (removedTotal) {
      g.stats.destroyed += removedTotal;
      p.vel.multiplyScalar(Math.max(0.75, 1 - removedTotal * 0.0015));
      let best = 0; for (let i = 1; i < 7; i++) if (sounds[i] > sounds[best]) best = i;
      g.sfx.hit(best, Math.min(1.2, 0.3 + removedTotal / 60), g.render.camera.position.distanceTo(p.pos) * 0.5);
      g.render.shake = Math.max(g.render.shake, 0.1);
    }
    if (p.vel.length() < 25) p.rolling = true;
    p.mesh.rotation.x += dt * 8;
  }

  clear() {
    this.truck.remove();
    this.sky.clear();
    this.hole.clear();
    this.twister.clear();
    this.quake.clear();
    this.tsunami.clear();
    this.wk.on = false; this.wk.respawn = 0;
    for (const p of this.projs) this.g.render.scene.remove(p.mesh);
    this.projs.length = 0;
    this.bag.length = 0;
    this.release();
  }
}

void _c;
