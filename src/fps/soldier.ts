// Um soldado (jogador ou bot): corpo de voxels, esqueleto, caixa de colisão, armas e lanterna.
import * as THREE from 'three';
import { Body, DEFAULT_LOOK, PT, type Look } from './body';
import { Rig, Ragdoll, poseIn, type PoseIn } from './rig';
import { Mover } from './mover';
import { GUNS, buildGun, gunById, type GunDef, type GunModel } from './guns';
import type { Game } from '../game';

export interface Loadout { primary: string; secondary: string; color: number }
export const DEFAULT_LOADOUT: Loadout = { primary: 'fuzil', secondary: 'pistola', color: 0 };

export interface Arm { def: GunDef; ammo: number; reserve: number; m3p: GunModel }

export const coneGeo = (() => {
  const g = new THREE.ConeGeometry(3.2, 15, 20, 1, true);
  g.translate(0, -7.5, 0); g.rotateX(Math.PI / 2); // ponta na origem, abre para -Z
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const z = -pos.getZ(i) / 15; // 0 na lente … 1 no fim
    const k = Math.pow(1 - z, 1.6);
    col[i * 3] = k; col[i * 3 + 1] = k * 0.95; col[i * 3 + 2] = k * 0.82;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
})();
export const coneMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.075, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true });
const flareTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,250,230,1)'); gr.addColorStop(0.18, 'rgba(255,236,190,0.75)'); gr.addColorStop(1, 'rgba(255,220,160,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

let nextId = 1;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Soldier {
  id = nextId++;
  body: Body;
  rig = new Rig();
  mover: Mover;
  pose: PoseIn = poseIn();
  rag: Ragdoll | null = null;
  alive = true;
  deadT = 0;
  yaw = 0; pitch = 0;
  team: number;
  name: string;
  bot: boolean;
  look: Look;
  loadout: Loadout;
  arms: Arm[] = [];
  cur = 0;
  grenades = 2;
  // estado da arma
  cool = 0; reloadT = -1; reloadDur = 1; cycleT = 0; switchT = 0; throwT = -1;
  trigger = false; lastTrigger = false;
  burst = 0; bloom = 0;
  aimHeld = false;
  /** de onde sai o tiro e para onde (atualizado pelo controle) */
  aimO = new THREE.Vector3(); aimD = new THREE.Vector3(0, 0, -1);
  light = true;
  cone: THREE.Mesh; flare: THREE.Sprite;
  gunGroup = new THREE.Group();
  kills = 0; deaths = 0;
  lastHitBy: Soldier | null = null;
  lastHitT = -99;
  healing = false;
  sprinting = false;
  lean = 0;
  /** ruído recente (bots ouvem) */
  noise = 0;
  spawnT = 0;
  /** armas escolhidas no meio da partida: entram quando nascer de novo */
  pending: Loadout | null = null;
  /** quando nasceu (ms), para trocar de armas logo no começo da vida */
  bornAt = 0;
  isPlayer = false;
  shots = 0;
  /** online: soldado de outro jogador (marionete), id na sala, quem o derrubou em cada queda, granadas jogadas */
  remote = false; netId = ''; deathsBy: string[] = []; lastHow = 'tiro'; nades = 0;
  /** intenção deste frame (jogador ou bot escrevem; o combate executa) */
  in = { mx: 0, mz: 0, sprint: false, jump: false, crouch: false, aim: false, fire: false, heal: false, throw: false, lean: 0 };
  /** quem controla (bot) */
  brain: { update(dt: number): void; onHit?(by: Soldier | null, part: number): void; onSpawn?(): void; hear?(src: Soldier, x: number, y: number, z: number, loud: number): void } | null = null;
  /** última velocidade do corpo (para a pose) */
  stance = 0;
  /** tempo desde o último tiro levado (para tremidas e cura) */
  hurtT = 99;
  healArm = -1;
  healPos = new THREE.Vector3();
  respawnT = 0;
  /** granada já puxada (tempo segurando) */
  cookT = -1;
  /** ciclo do ferrolho/bomba no frame anterior (para o som e o estojo no meio do ciclo) */
  cyclePrev = 0;

  constructor(public g: Game, opts: { team: number; name: string; bot: boolean; look?: Look; loadout?: Loadout }) {
    this.team = opts.team; this.name = opts.name; this.bot = opts.bot;
    this.look = opts.look ?? DEFAULT_LOOK;
    this.loadout = opts.loadout ?? DEFAULT_LOADOUT;
    this.body = new Body(this.look, this.team);
    this.mover = new Mover(g.world);
    g.render.scene.add(this.body.group);
    this.cone = new THREE.Mesh(coneGeo, coneMat);
    this.cone.renderOrder = 5;
    this.flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: true }));
    this.flare.scale.set(0.9, 0.9, 1);
    this.gunGroup.matrixAutoUpdate = false;
    g.render.scene.add(this.gunGroup);
    g.render.scene.add(this.cone, this.flare);
    this.equip(this.loadout);
  }

  equip(lo: Loadout) {
    this.loadout = { ...lo };
    for (const a of this.arms) { a.m3p.group.removeFromParent(); a.m3p.dispose(); }
    this.arms = [gunById(lo.primary), gunById(lo.secondary)].map((def) => {
      const m3p = buildGun(def, lo.color, 1); // metade da resolução: de longe não faz diferença
      return { def, ammo: def.mag, reserve: def.reserve, m3p };
    });
    this.cur = 0;
    this.showGun();
  }

  get arm() { return this.arms[this.cur]; }
  get def() { return this.arms[this.cur].def; }

  showGun() {
    this.gunGroup.clear();
    this.gunGroup.add(this.arm.m3p.group);
  }

  /** Nasce de novo (inteiro) num ponto. */
  spawn(x: number, y: number, z: number, yaw: number) {
    this.mover.pos.set(x, y, z); this.mover.vel.set(0, 0, 0);
    this.mover.crouch = 0; this.mover.grounded = false;
    this.yaw = yaw; this.pitch = 0;
    this.alive = true; this.deadT = 0; this.rag = null;
    this.body.revive();
    if (this.pending) { this.equip(this.pending); this.pending = null; }
    this.bornAt = performance.now();
    for (const a of this.arms) { a.ammo = a.def.mag; a.reserve = a.def.reserve; a.m3p.setAmmo(a.ammo); }
    this.cur = 0; this.showGun();
    this.grenades = 2;
    this.cool = 0; this.reloadT = -1; this.cycleT = 0; this.switchT = 0; this.throwT = -1;
    this.healing = false; this.body.healing = false;
    this.lastHitBy = null;
    this.spawnT = 0;
    this.body.restPose(x, y, z, yaw);
    this.rig.hasPrev = false;
    this.body.group.visible = true;
  }

  get pos() { return this.mover.pos; }

  /** Pode atirar agora? */
  canFire() {
    return this.alive && !this.healing && this.reloadT < 0 && this.cycleT <= 0 && this.switchT <= 0 && this.throwT < 0 && this.cool <= 0 && !this.sprinting;
  }

  startReload() {
    const a = this.arm;
    if (!this.alive || this.reloadT >= 0 || a.ammo >= a.def.mag || a.reserve <= 0 || this.healing) return false;
    this.reloadT = 0;
    this.reloadDur = a.def.shellReload ? a.def.shellReload : a.def.reload + (a.ammo === 0 ? 0.35 : 0);
    return true;
  }

  switchTo(i: number) {
    if (i === this.cur || !this.arms[i] || !this.alive) return false;
    this.cur = i; this.switchT = 0.45; this.reloadT = -1; this.cycleT = 0;
    this.showGun();
    return true;
  }

  /** Atualiza temporizadores da arma; devolve eventos (para som/visual de quem controla). */
  weapon(dt: number, onFire: () => void, onReloadStep: (k: number) => void) {
    this.cool -= dt; this.cycleT -= dt; this.switchT -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.2);
    const a = this.arm;
    if (this.reloadT >= 0) {
      const before = this.reloadT;
      this.reloadT += dt / this.reloadDur;
      if (a.def.shellReload) {
        if (this.reloadT >= 1) {
          if (a.reserve > 0 && a.ammo < a.def.mag) { a.ammo++; a.reserve--; a.m3p.setAmmo(a.ammo); onReloadStep(5); }
          this.reloadT = a.ammo < a.def.mag && a.reserve > 0 && !this.trigger ? 0 : -1;
          if (this.reloadT < 0) { this.cycleT = 0.35; onReloadStep(4); }
        }
      } else {
        if (before < 0.25 && this.reloadT >= 0.25) onReloadStep(1);
        if (before < 0.72 && this.reloadT >= 0.72) {
          const need = a.def.mag - a.ammo, take = Math.min(need, a.reserve);
          a.ammo += take; a.reserve -= take; a.m3p.setAmmo(a.ammo);
          onReloadStep(2);
        }
        if (this.reloadT >= 1) { this.reloadT = -1; onReloadStep(a.def.cycle ? 3 : 6); }
      }
    }
    const pressed = this.trigger && !this.lastTrigger;
    this.lastTrigger = this.trigger;
    if (this.trigger && (a.def.auto || pressed) && this.canFire()) {
      if (a.ammo <= 0) {
        if (pressed) onReloadStep(0);
        this.cool = 0.25;
        return;
      }
      a.ammo--;
      a.m3p.setAmmo(a.ammo);
      this.cool = 60 / a.def.rpm;
      if (a.def.cycle) this.cycleT = a.def.cycle;
      this.burst++;
      this.shots++;
      onFire();
      this.noise = 1;
    }
    if (!this.trigger) this.burst = 0;
  }

  /** Coloca a arma e a lanterna (terceira pessoa) nas mãos. */
  place3p(hidden = false) {
    const show = this.alive && this.rig.gunVisible && !hidden;
    this.gunGroup.visible = show;
    if (show) this.gunGroup.matrix.copy(this.rig.gunMat);
    this.gunGroup.matrixWorldNeedsUpdate = true;
    const on = this.alive && this.light && show;
    this.cone.visible = on && !hidden; this.flare.visible = on;
    if (on) {
      const lens = _v.copy(this.arm.m3p.lens).applyMatrix4(this.rig.gunMat);
      this.cone.position.copy(lens);
      this.rig.gunMat.decompose(_v.set(0, 0, 0), _q, new THREE.Vector3());
      this.cone.quaternion.copy(_q);
      this.flare.position.copy(lens);
    }
  }

  /** Morre: vira ragdoll com o empurrão do tiro. */
  die(push: THREE.Vector3 | null, part: number = PT.TORSO) {
    if (!this.alive) return;
    this.alive = false;
    this.deadT = 0;
    this.deaths++;
    this.healing = false;
    this.rag = new Ragdoll(this.body, this.rig.hasPrev ? this.rig.prev : null, 1 / 60);
    if (push) {
      const pts = [0, 1, 2, 3];
      const k = part === PT.HEAD ? 3 : part === PT.TORSO ? 1 : part === PT.PELVIS ? 0 : -1;
      if (k >= 0) this.rag.push(k, push.x, push.y, push.z);
      for (const i of pts) this.rag.push(i, push.x * 0.35, push.y * 0.35, push.z * 0.35);
    }
    if (!this.body.dead) this.body.kill('?');
    this.gunGroup.visible = false; this.cone.visible = false; this.flare.visible = false;
  }

  dispose() {
    this.body.dispose();
    this.gunGroup.removeFromParent(); this.cone.removeFromParent(); this.flare.removeFromParent();
    for (const a of this.arms) a.m3p.dispose();
    (this.flare.material as THREE.Material).dispose();
  }
}

export const BOT_NAMES = ['Tatu', 'Jacaré', 'Capivara', 'Onça', 'Lobo', 'Gavião', 'Coruja', 'Sucuri', 'Tamanduá', 'Quati', 'Urubu', 'Jaguar', 'Carcará', 'Piranha', 'Lontra', 'Tucano', 'Arara', 'Mico', 'Bugio', 'Jabuti'];
export const ALL_GUNS = GUNS;
