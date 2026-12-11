// Partida de combate: soldados, balas que atravessam gente e parede, granadas, placar, luzes da cidade.
import * as THREE from 'three';
import type { Game } from '../game';
import { Soldier, BOT_NAMES } from './soldier';
import { Gibs } from './gibs';
import { Body, PT, P, DEFAULT_LOOK, S as SV, type Look, type ShotResult, type GibSpec, type BodyHit } from './body';
import { Ragdoll } from './rig';
import { raycast } from '../raycast';
import { carve, explode } from '../destroy';
import { HARD, SOUND, KIND, K_BEDROCK, GLASSY, LEAFY, M, voxelColorLinear } from '../materials';
import { buildGrenade, BRASS_LIN, gunMat, type GunDef } from './guns';
import { P_NOSETTLE } from '../debris';
import { VS } from '../vehmodel';
import type { GenResult } from '../gen';
import type { FpsLink } from './net';
import { steadyLight } from '../render';

/** Camada dos objetos que mexem (soldados, pedaços): não entram na sombra da lua, só na da lanterna. */
export const L_DYN = 2;
export function setLayer(o: THREE.Object3D, l: number) { o.traverse((c) => c.layers.set(l)); }

export interface MatchCfg {
  mode: 'tdm' | 'ffa';
  /** bots no seu time (times) */
  allies: number;
  /** bots inimigos (times) ou total de bots (todos contra todos) */
  enemies: number;
  /** 0 recruta, 1 soldado, 2 veterano */
  diff: number;
  limit: number;
  time: number;
}
export const DEFAULT_CFG: MatchCfg = { mode: 'tdm', allies: 3, enemies: 4, diff: 1, limit: 30, time: 600 };

/** O que o combate precisa saber do jogador (player.ts implementa). */
export interface PlayerLike {
  s: Soldier;
  thirdPerson: boolean;
  control(dt: number): void;
  after(dt: number): void;
  hurt(part: number, res: ShotResult | null, dx: number, dy: number, dz: number, by: Soldier | null, power: number): void;
  whiz(power: number, dx: number, dy: number, dz: number): void;
  blastNear(dist: number, power: number): void;
  muzzle(out: THREE.Vector3): THREE.Vector3;
  died(by: Soldier | null, how: string): void;
  spawned(): void;
  fired(): void;
  eject(shell: boolean): void;
}
export interface Brain { update(dt: number): void; onHit?(by: Soldier | null, part: number): void; onSpawn?(): void; hear?(src: Soldier, x: number, y: number, z: number, loud: number): void }

const HEAL_RATE = 46;
/** parte do corpo → ponto do esqueleto que leva o empurrão */
const PART_PT = [P.ROOT, P.WAIST, P.HEAD, P.ELL, P.ELR, P.HANDL, P.HANDR, P.KNL, P.KNR, P.ANKL, P.ANKR];
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Vector3(), _q = new THREE.Quaternion(), _s3 = new THREE.Vector3();
const _c = new Float32Array(3);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// ---------------- rastros das balas ----------------
class Tracers {
  mesh: THREE.InstancedMesh;
  items: { a: THREE.Vector3; d: THREE.Vector3; len: number; t: number; speed: number; seg: number; w: number }[] = [];
  private mtx = new THREE.Matrix4();
  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0, -0.5);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.6, 1.5), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
    this.mesh = new THREE.InstancedMesh(geo, mat, 80);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }
  add(a: THREE.Vector3, b: THREE.Vector3, speed = 650, w = 0.035, seg = 7) {
    if (this.items.length >= 80) this.items.shift();
    const d = b.clone().sub(a);
    const len = d.length();
    if (len < 1) return;
    d.multiplyScalar(1 / len);
    this.items.push({ a: a.clone(), d, len, t: 0, speed, seg, w });
  }
  update(dt: number) {
    let n = 0;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it.t += dt * it.speed;
      const head = Math.min(it.len, it.t), tail = Math.max(0, it.t - it.seg);
      if (tail >= it.len) { this.items.splice(i--, 1); continue; }
      _v.copy(it.a).addScaledVector(it.d, head);
      _q.setFromUnitVectors(Z_AXIS, it.d);
      this.mtx.compose(_v, _q, _s3.set(it.w, it.w, Math.max(0.05, head - tail)));
      this.mesh.setMatrixAt(n++, this.mtx);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() { this.items.length = 0; this.mesh.count = 0; }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

// ---------------- clarão da boca do cano ----------------
const flashTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d')!;
  x.translate(32, 32);
  for (let i = 0; i < 6; i++) {
    x.rotate(Math.PI / 3 + (i % 2) * 0.2);
    const gr = x.createLinearGradient(0, 0, 0, 30);
    gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(1, 'rgba(255,150,40,0)');
    x.fillStyle = gr;
    x.beginPath(); x.moveTo(-4, 0); x.lineTo(0, 30 - (i % 2) * 10); x.lineTo(4, 0); x.fill();
  }
  const gr = x.createRadialGradient(0, 0, 0, 0, 0, 14);
  gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(1, 'rgba(255,190,80,0)');
  x.fillStyle = gr; x.beginPath(); x.arc(0, 0, 14, 0, 7); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
export { flashTex };

class Flashes {
  list: { s: THREE.Sprite; t: number }[] = [];
  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 12; i++) {
      const m = new THREE.SpriteMaterial({ map: flashTex, color: new THREE.Color(3, 2.2, 1.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: true });
      const s = new THREE.Sprite(m); s.visible = false; s.renderOrder = 7;
      scene.add(s); this.list.push({ s, t: 1 });
    }
  }
  spawn(p: THREE.Vector3, size: number) {
    let best = this.list[0];
    for (const f of this.list) if (f.t > best.t) best = f;
    best.t = 0; best.s.visible = true; best.s.position.copy(p);
    best.s.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    best.s.material.rotation = Math.random() * 6.28;
  }
  update(dt: number) {
    for (const f of this.list) {
      if (!f.s.visible) continue;
      f.t += dt / 0.055;
      if (f.t >= 1) f.s.visible = false; else f.s.material.opacity = 1 - f.t;
    }
  }
  dispose() { for (const f of this.list) { f.s.removeFromParent(); f.s.material.dispose(); } }
}

// ---------------- granadas ----------------
interface Nade { obj: THREE.Object3D; p: THREE.Vector3; v: THREE.Vector3; fuse: number; owner: Soldier; spin: THREE.Vector3; still: number; bounceCool: number }

// ---------------- luzes da cidade (postes e fogueiras perto da câmera) ----------------
interface LightCand { p: THREE.Vector3; fire: boolean; vox: [number, number, number] | null; alive: boolean; d: number; seed: number; shaft: number }

/** Facho de luz do poste na neblina: cone aberto para baixo, borda macia, some com a distância. */
const shaftGeo = (() => {
  const g = new THREE.CylinderGeometry(0.1, 1, 1, 32, 1, true);
  g.translate(0, -0.5, 0); // topo na origem, abre até y = -1
  return g;
})();
const shaftMat = new THREE.ShaderMaterial({
  uniforms: { uFogNear: { value: 0 }, uFogFar: { value: 1 }, uI: { value: 0.18 } },
  vertexShader: /* glsl */`varying float vT; varying vec3 vN; varying vec3 vV; varying vec3 vC; varying float vD;
    void main(){
      vT = -position.y;
      vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      vec3 nl = normalize(vec3(position.x, 0.0, position.z) + 1e-5);
      vN = normalize(mat3(viewMatrix) * mat3(modelMatrix) * mat3(instanceMatrix) * nl);
      vV = normalize(-mv.xyz);
      vC = instanceColor;
      vD = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`uniform float uFogNear, uFogFar, uI; varying float vT; varying vec3 vN; varying vec3 vV; varying vec3 vC; varying float vD;
    void main(){
      float edge = abs(dot(normalize(vN), normalize(vV)));
      float a = edge * edge * pow(1.0 - vT, 1.5) * smoothstep(0.0, 0.07, vT);
      a *= 1.0 - 0.8 * smoothstep(uFogNear, uFogFar, vD);
      a *= smoothstep(0.8, 5.0, vD);
      gl_FragColor = vec4(vC * a * uI, 1.0);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});
const SHAFT_COL = new THREE.Color(1.0, 0.8, 0.56), _sc = new THREE.Color();

class CityLights {
  cands: LightCand[] = [];
  slots: { l: THREE.PointLight; cur: number; want: number; f: number }[] = [];
  shafts: THREE.InstancedMesh | null = null;
  private shaftOf: number[] = [];
  t = 0;
  constructor(public g: Game, gen: GenResult | null) {
    for (const p of gen?.lamps ?? []) this.cands.push({ p: new THREE.Vector3(p[0], p[1], p[2]), fire: false, vox: [Math.floor(p[0]), Math.floor(p[1] + 0.5), Math.floor(p[2])], alive: true, d: 0, seed: Math.random() * 100, shaft: -1 });
    for (const p of gen?.fires ?? []) this.cands.push({ p: new THREE.Vector3(p[0], p[1] + 0.6, p[2]), fire: true, vox: null, alive: true, d: 0, seed: Math.random() * 100, shaft: -1 });
    this.slots = g.render.lampLights.map((l) => ({ l, cur: -1, want: -1, f: 0 }));
    for (const s of this.slots) { s.l.intensity = 0; s.l.visible = true; }
    this.makeShafts();
  }
  /** Um facho por poste em pé: do pé da lâmpada até o chão logo abaixo. */
  private makeShafts() {
    const w = this.g.world, mats: THREE.Matrix4[] = [];
    for (let i = 0; i < this.cands.length; i++) {
      const c = this.cands[i];
      if (c.fire || !c.vox) continue;
      const [x, top, z] = c.vox;
      let y = top - 1;
      while (y > 0 && w.get(x, y, z) === 0) y--;
      const H = top - (y + 1);
      if (H < 5 || H > 30) continue;
      c.shaft = mats.length; this.shaftOf.push(i);
      mats.push(new THREE.Matrix4().compose(new THREE.Vector3(x + 0.5, top, z + 0.5), new THREE.Quaternion(), new THREE.Vector3(H * 0.5, H, H * 0.5)));
    }
    if (!mats.length) return;
    const m = new THREE.InstancedMesh(shaftGeo, shaftMat, mats.length);
    mats.forEach((mt, i) => { m.setMatrixAt(i, mt); m.setColorAt(i, SHAFT_COL); });
    m.frustumCulled = false; m.renderOrder = 4;
    this.g.render.scene.add(m);
    this.shafts = m;
  }
  dispose() { this.shafts?.removeFromParent(); this.shafts?.dispose(); this.shafts = null; }
  /** brilho do poste agora (alguns têm mau contato e piscam) */
  private lampK(c: LightCand, now: number) {
    if (!c.alive) return 0;
    if (c.fire) return 0.75 + Math.sin(now * 17 + c.seed) * 0.12 + Math.sin(now * 7.3 + c.seed * 2) * 0.1 + Math.random() * 0.06;
    if ((c.seed | 0) % 7 === 0) return Math.sin(now * 23 + c.seed) > 0.93 || Math.random() < 0.02 ? 0.15 : 1;
    return 1;
  }
  update(dt: number) {
    const cam = this.g.render.camera.position;
    this.t -= dt;
    if (this.t <= 0) {
      this.t = 0.3;
      const w = this.g.world;
      for (const c of this.cands) {
        if (c.vox && c.alive && w.get(c.vox[0], c.vox[1], c.vox[2]) !== M.LAMP) c.alive = false;
        c.d = c.p.distanceToSquared(cam);
      }
      const order = this.cands.map((_, i) => i).filter((i) => this.cands[i].alive && this.cands[i].d < 150 * 150).sort((a, b) => this.cands[a].d - this.cands[b].d).slice(0, this.slots.length);
      const want = new Set(order);
      for (const s of this.slots) if (s.cur >= 0 && want.has(s.cur)) { s.want = s.cur; want.delete(s.cur); } else s.want = -1;
      const rest = [...want];
      for (const s of this.slots) if (s.want < 0 && rest.length) s.want = rest.shift()!;
    }
    const now = performance.now() / 1000;
    for (const s of this.slots) {
      if (s.cur !== s.want || (s.cur >= 0 && !this.cands[s.cur].alive)) {
        s.f -= dt * 7;
        if (s.cur >= 0 && !this.cands[s.cur].alive) s.f = 0;
        if (s.f <= 0) {
          s.f = 0; s.cur = s.want;
          if (s.cur >= 0) {
            const c = this.cands[s.cur];
            s.l.position.copy(c.p);
            s.l.color.set(c.fire ? 0xff7a2a : 0xffc27a);
            s.l.distance = c.fire ? 48 : 64;
          }
        }
      } else if (s.cur >= 0) s.f = Math.min(1, s.f + dt * 4);
      if (s.cur < 0) { s.l.intensity = 0; continue; }
      const c = this.cands[s.cur];
      s.l.intensity = (c.fire ? 62 : 95) * s.f * this.lampK(c, now);
    }
    const sh = this.shafts;
    if (sh) sh.visible = !this.g.render.vol.enabled;   // com a luz volumétrica o halo vem da própria neblina
    if (sh && sh.visible) {
      const fog = this.g.render.scene.fog as THREE.Fog, u = shaftMat.uniforms;
      u.uFogNear.value = fog.near; u.uFogFar.value = fog.far;
      for (let i = 0; i < this.shaftOf.length; i++) sh.setColorAt(i, _sc.copy(SHAFT_COL).multiplyScalar(this.lampK(this.cands[this.shaftOf[i]], now)));
      sh.instanceColor!.needsUpdate = true;
    }
  }
  /** Chamas e fumaça das fogueiras perto da câmera. */
  fx(dt: number) {
    const cam = this.g.render.camera.position;
    for (const c of this.cands) {
      if (!c.fire) continue;
      const d2 = c.p.distanceToSquared(cam);
      if (d2 > 130 * 130) continue;
      const n = dt * 60 * (d2 < 60 * 60 ? 1.4 : 0.6);
      for (let i = 0; i < n; i++) if (Math.random() < 0.8) this.g.fx.flame(c.p.x, c.p.y - 0.6, c.p.z, 1.1 + Math.random() * 0.7);
      if (Math.random() < dt * 5) this.g.fx.fireSmoke(c.p.x, c.p.y + 0.5, c.p.z, 2.2 + Math.random() * 1.6);
    }
  }
}

interface Corpse { body: Body; rag: Ragdoll; t: number }

export class Combat {
  /** online (null = partida só sua) */
  net: FpsLink | null = null;
  soldiers: Soldier[] = [];
  corpses: Corpse[] = [];
  player: PlayerLike | null = null;
  gibs: Gibs;
  tracers: Tracers;
  flashes: Flashes;
  nades: Nade[] = [];
  lights: CityLights;
  spots: { l: THREE.SpotLight; s: Soldier | null }[] = [];
  score = [0, 0];
  time = 0;
  over = false;
  winner = -1;
  feed: { a: string; b: string; how: string; t: number; mine: number }[] = [];
  onFeed: (() => void) | null = null;
  onEnd: ((winner: number) => void) | null = null;
  onMark: ((kind: number) => void) | null = null;
  brainFor: ((s: Soldier) => Brain) | null = null;
  paused = false;
  /** sem jogador (fundo do menu) */
  spectate = false;
  private fallQ: { s: Body; t: number }[] = [];
  private nadeGeo = buildGrenade();

  constructor(public g: Game, public cfg: MatchCfg) {
    this.gibs = new Gibs(g);
    this.tracers = new Tracers(g.render.scene);
    this.flashes = new Flashes(g.render.scene);
    this.lights = new CityLights(g, g.gen);
    const r = g.render;
    r.setLook(1);
    r.camera.layers.enable(L_DYN);
    // lanternas dos bots mais perto (sem sombra)
    for (let i = 0; i < 2; i++) {
      const l = steadyLight(new THREE.SpotLight(0xfff0d0, 0, 46, 0.42, 0.55, 1.5));
      l.castShadow = false;
      r.scene.add(l, l.target);
      this.spots.push({ l, s: null });
    }
    // a lua só redesenha a sombra quando o mundo muda; a lanterna redesenha sempre
    r.sun.shadow.autoUpdate = false;
    r.sun.shadow.needsUpdate = true;
    g.sfx.setWar(true);
    g.debris.onStain = (x, y, z, a) => { g.world.addStain(x, y, z, a); };
  }

  // ---------- soldados ----------
  add(s: Soldier) {
    this.soldiers.push(s);
    this.prepBody(s.body);
    setLayer(s.gunGroup, L_DYN);
    if (!s.isPlayer && !s.remote && this.brainFor) s.brain = this.brainFor(s);
    return s;
  }
  private prepBody(b: Body) {
    setLayer(b.group, L_DYN);
    b.onGib = (spec: GibSpec) => this.spawnGib(spec);
  }
  spawnGib(spec: GibSpec) {
    this.gibs.spawn(spec);
    const gb = this.gibs.list[this.gibs.list.length - 1];
    if (gb) setLayer(gb.group, L_DYN);
  }

  /** Cria os bots da partida. */
  populate(playerTeam = 0) {
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    const mk = (team: number) => {
      const look = botLook(team, this.cfg.mode);
      const lo = BOT_LOADOUTS[(Math.random() * BOT_LOADOUTS.length) | 0];
      const s = new Soldier(this.g, { team, name: names.pop() ?? 'Bot', bot: true, look, loadout: { ...lo, color: (Math.random() * 4) | 0 } });
      this.add(s);
      return s;
    };
    if (this.net) {
      // online: só o anfitrião põe bots
      const n = this.net;
      if (n.isHost) for (let i = 0; i < n.hc.bots; i++) { const id = `${n.me}.b${i}`; mk(n.teamOf(id)).netId = id; }
    } else if (this.cfg.mode === 'tdm') {
      for (let i = 0; i < this.cfg.allies; i++) mk(playerTeam);
      for (let i = 0; i < this.cfg.enemies; i++) mk(1 - playerTeam);
    } else {
      for (let i = 0; i < this.cfg.enemies; i++) mk(2);
    }
    for (const s of this.soldiers) if (!s.isPlayer) this.respawn(s, true);
  }

  enemies(a: Soldier, b: Soldier) { return a !== b && (this.cfg.mode === 'ffa' || a.team !== b.team); }

  /** o corpo antigo fica no chão; o soldado ganha um novo */
  private keepCorpse(s: Soldier) {
    if (s.rag) {
      this.corpses.push({ body: s.body, rag: s.rag, t: 0 });
      s.body = new Body(s.look, s.team === 2 ? 2 : s.team);
      this.g.render.scene.add(s.body.group);
      this.prepBody(s.body);
      while (this.corpses.length > 10) { const c = this.corpses.shift()!; c.body.dispose(); }
    }
  }
  /** marionete online: nasce onde o dono nasceu */
  respawnAt(s: Soldier, x: number, y: number, z: number, yaw: number) {
    this.keepCorpse(s);
    s.spawn(x, y, z, yaw);
    s.respawnT = 0; s.grenades = 2;
  }

  respawn(s: Soldier, first = false) {
    if (!first) this.keepCorpse(s);
    const sp = this.g.gen?.spawns;
    let pts = sp ? (this.cfg.mode === 'tdm' ? (s.team === 0 ? sp.a : sp.b) : sp.ffa) : [];
    if (!pts.length) pts = [[128, 40, 128]];
    let best = pts[0], bs = -1;
    for (const p of pts) {
      let dmin = 1e9;
      for (const o of this.soldiers) if (o.alive && o !== s && this.enemies(s, o)) dmin = Math.min(dmin, Math.hypot(o.pos.x - p[0], o.pos.z - p[2]));
      let mates = 0;
      for (const o of this.soldiers) if (o.alive && o !== s && !this.enemies(s, o) && Math.hypot(o.pos.x - p[0], o.pos.z - p[2]) < 1.6) mates++;
      const sc = Math.min(dmin, 120) + Math.random() * 25 - mates * 50;
      if (sc > bs) { bs = sc; best = p; }
    }
    const yaw = Math.atan2(-(128 - best[0]), -(128 - best[2]));
    s.spawn(best[0] + 0.5 + (Math.random() - .5) * 0.6, best[1], best[2] + 0.5 + (Math.random() - .5) * 0.6, yaw);
    s.respawnT = 0;
    if (s.isPlayer) this.player?.spawned();
    s.brain?.onSpawn?.();
  }

  // ---------- laço ----------
  update(dt: number) {
    const n = this.net;
    if (this.paused && !n) return;
    dt = Math.min(dt, 1 / 20);
    this.time += dt;
    if (n) { n.receive(); this.applyShots(); for (const s of [...this.soldiers]) if (s.remote) n.drive(s); }
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      if (s.isPlayer) this.player?.control(dt); else s.brain?.update(dt);
    }
    for (const s of this.soldiers) if (s.alive) this.stepAlive(s, dt); else this.stepDead(s, dt);
    this.separate();
    if (n) {
      for (const s of this.soldiers) if (s.remote) n.correct(s, dt);
      n.send(dt);
      n.tally(this.soldiers, this.score);
      if (!this.over) {
        const lim = this.cfg.limit;
        if (this.cfg.mode === 'tdm' ? this.score[0] >= lim || this.score[1] >= lim : this.soldiers.some((s) => s.kills >= lim)) this.end();
      }
    }
    if (this.player) this.player.after(dt);
    for (const c of this.corpses) { c.t += dt; c.rag.step(dt, this.g.world, c.body); c.body.bleedRate *= Math.exp(-dt * 0.4); c.body.update(dt, this.g); }
    for (let i = 0; i < this.fallQ.length; i++) {
      const f = this.fallQ[i];
      f.t -= dt;
      if (f.t <= 0) { this.g.sfx.bodyFall(this.dist(_v.set(f.s.pts[0], f.s.pts[1], f.s.pts[2]))); this.fallQ.splice(i--, 1); }
    }
    this.gibs.update(dt);
    this.updateNades(dt);
    this.tracers.update(dt);
    this.flashes.update(dt);
    this.lights.update(dt);
    this.lights.fx(dt);
    this.botLights();
    for (const f of this.feed) f.t += dt;
    while (this.feed.length && this.feed[0].t > 7) { this.feed.shift(); this.onFeed?.(); }
    if (!this.over && this.time >= this.cfg.time && !this.spectate) this.end();
    const r = this.g.render;
    r.renderer.shadowMap.needsUpdate = true;
  }

  dist(p: THREE.Vector3) { return this.g.render.camera.position.distanceTo(p); }

  private stepAlive(s: Soldier, dt: number) {
    const b = s.body, mv = s.mover, I = s.in;
    s.hurtT += dt;
    const legL = b.leg(0), legR = b.leg(1);
    const lostLeg = legL < 0.05 || legR < 0.05;
    const legs = Math.min(legL, legR);
    const armL = b.arm(0), armR = b.arm(1);
    // cura
    if (I.heal && !s.healing && b.hurt > 0 && s.throwT < 0) { s.healing = true; b.healing = true; s.reloadT = -1; b.healPart = -1; }
    if (s.healing && (!I.heal || b.hurt === 0)) { s.healing = false; b.healing = false; b.healPart = -1; }
    let healK = -1;
    if (s.healing) {
      const n = b.heal(dt, HEAL_RATE * (armL > 0.3 && armR > 0.3 ? 1 : 0.55));
      if (n && s.isPlayer) this.g.sfx.healTick(n);
      healK = b.healPart;
    }
    // postura
    let stance = 0;
    if (lostLeg) stance = 2;
    else if (s.healing && healK >= 0) stance = healK === PT.SHINL || healK === PT.SHINR || healK === PT.THIGHL || healK === PT.THIGHR ? 2 : 1;
    s.stance = stance;
    // andar
    const moving = Math.hypot(I.mx, I.mz) > 0.1;
    const sprint = I.sprint && moving && !I.aim && !s.healing && legs > 0.6 && s.reloadT < 0 && stance === 0 && !I.crouch;
    s.sprinting = sprint;
    let speed = sprint ? 14.5 : 9;
    if (I.crouch) speed = 4.6;
    if (I.aim) speed *= 0.55;
    speed *= 0.3 + 0.7 * legs;
    if (stance === 2) speed = lostLeg && !s.healing ? 1.5 : 0;
    if (s.healing) speed = 0;
    const ml = Math.hypot(I.mx, I.mz), mk = ml > 1 ? 1 / ml : 1;
    mv.move(dt, I.mx * mk * speed, I.mz * mk * speed, I.jump && legs > 0.55 && stance === 0, I.crouch || stance > 0);
    if (mv.landV > 36 && !s.remote) this.fallDamage(s, mv.landV);
    // arma
    const twoHands = armL > 0.25 && armR > 0.25;
    const canShoot = armR > 0.2 || armL > 0.2;
    if (!twoHands && s.def.hold === 1 && s.arms[1] && s.switchT <= 0) s.switchTo(1);
    s.trigger = I.fire && canShoot && !s.healing && s.throwT < 0;
    s.weapon(dt, () => this.fire(s), (k) => this.mechEvent(s, k));
    const cyc = s.def.cycle;
    if (cyc && s.cyclePrev > cyc * 0.45 && s.cycleT <= cyc * 0.45 && s.cycleT > 0) this.cycleFx(s);
    s.cyclePrev = s.cycleT;
    // granada
    if (I.throw && s.throwT < 0 && s.grenades > 0 && !s.healing && canShoot) { s.throwT = 0; s.reloadT = -1; if (s.isPlayer) this.g.sfx.pin(); }
    if (s.throwT >= 0) {
      const before = s.throwT;
      s.throwT += dt / 0.95;
      if (before < 0.62 && s.throwT >= 0.62) this.throwNade(s);
      if (s.throwT >= 1) s.throwT = -1;
    }
    // pose
    const Ps = s.pose;
    Ps.x = mv.pos.x; Ps.y = mv.pos.y + mv.stepY; Ps.z = mv.pos.z; Ps.yaw = s.yaw; Ps.pitch = s.pitch;
    Ps.vx = mv.vel.x; Ps.vz = mv.vel.z; Ps.grounded = mv.grounded; Ps.crouch = mv.crouch; Ps.stance = stance;
    Ps.hold = s.healing ? 0 : s.def.hold;
    Ps.aim = I.aim && !sprint ? 1 : 0;
    Ps.reload = s.reloadT >= 0 && !s.def.shellReload ? s.reloadT : -1;
    Ps.throwT = s.throwT; Ps.lean = I.lean;
    Ps.limp = legL < 0.95 || legR < 0.95 ? (legL < legR ? -(1 - legL) : 1 - legR) : 0;
    Ps.armL = armL; Ps.armR = armR;
    Ps.heal = s.healing && healK >= 0 ? this.woundPos(b, healK, s.healPos) : null;
    Ps.healArm = healK === PT.UARML || healK === PT.FARML ? 0 : healK === PT.UARMR || healK === PT.FARMR ? 1 : -1;
    Ps.sprint = sprint ? 1 : 0;
    Ps.dt = dt;
    s.rig.update(b, Ps);
    b.update(dt, this.g);
    s.noise = Math.max(0, s.noise - dt);
    // passos (som)
    if (s.rig.stepped && mv.grounded) {
      const sp = Math.hypot(mv.vel.x, mv.vel.z);
      if (sp > 2) this.g.sfx.step(SOUND[mv.floor()] ?? 0, s.isPlayer ? 3 : this.dist(mv.pos), s.isPlayer ? 0.45 : Math.min(1.3, sp / 9));
    }
    if (b.dead && !s.remote) this.kill(s, s.lastHitBy, -1, null, b.cause || 'sangue');
    s.place3p(s.isPlayer && !(this.player?.thirdPerson ?? false));
  }

  private stepDead(s: Soldier, dt: number) {
    s.deadT += dt;
    if (s.rag) s.rag.step(dt, this.g.world, s.body);
    s.body.bleedRate *= Math.exp(-dt * 0.4);
    s.body.update(dt, this.g);
    if (!s.isPlayer && !s.remote && !this.over) {
      s.respawnT -= dt;
      if (s.respawnT <= 0) this.respawn(s);
    }
  }

  /** Posição (mundo) da ferida de uma parte (ou da junta, se o membro caiu). */
  woundPos(b: Body, k: number, out: THREE.Vector3) {
    const p = b.parts[k];
    const n = b.woundN[k];
    if (n > 0 && p.attached) out.set((b.woundAt[k * 3] / n - p.jx) * SV, (b.woundAt[k * 3 + 1] / n - p.jy) * SV, (b.woundAt[k * 3 + 2] / n - p.jz) * SV).applyMatrix4(p.mesh.matrix);
    else out.setFromMatrixPosition(p.mesh.matrix);
    return out;
  }

  /** Empurra soldados que se encostam. */
  private separate() {
    const L = this.soldiers;
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j];
        if (!b.alive) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        if (Math.abs(a.pos.y - b.pos.y) > 4) continue;
        const d = Math.hypot(dx, dz);
        if (d > 1.35 || d < 1e-4) continue;
        const push = (1.35 - d) / 2, ux = dx / d, uz = dz / d;
        if (!a.mover.blocked(a.pos.x - ux * push, a.pos.y, a.pos.z - uz * push, a.mover.h)) { a.pos.x -= ux * push; a.pos.z -= uz * push; }
        if (!b.mover.blocked(b.pos.x + ux * push, b.pos.y, b.pos.z + uz * push, b.mover.h)) { b.pos.x += ux * push; b.pos.z += uz * push; }
      }
    }
  }

  // ---------- tiros ----------
  spreadOf(s: Soldier) {
    const def = s.def;
    const aim = s.rig.aimS;
    let sp = def.spreadHip + (def.spreadAds - def.spreadHip) * aim;
    const mv = Math.hypot(s.mover.vel.x, s.mover.vel.z);
    sp *= 1 + Math.min(1.5, mv / 8) * (aim > 0.5 ? 0.7 : 1);
    if (!s.mover.grounded) sp *= 2.5;
    if (s.mover.crouch > 0.5 || s.stance > 0) sp *= 0.8;
    sp *= 1 + s.bloom;
    const armL = s.body.arm(0), armR = s.body.arm(1);
    sp *= 1 + (1 - armR) * 2 + (def.hold === 1 ? (1 - armL) * 2.5 : 0);
    sp *= 1 + Math.max(0, 0.6 - s.body.blood) * 2;
    return sp;
  }

  muzzleOf(s: Soldier, out: THREE.Vector3) {
    if (s.isPlayer && this.player && !this.player.thirdPerson) return this.player.muzzle(out);
    return out.copy(s.arm.m3p.muzzle).applyMatrix4(s.rig.gunMat);
  }

  fire(s: Soldier) {
    const def = s.def;
    const spread = this.spreadOf(s);
    const d = s.aimD;
    // base perpendicular à mira
    const ux = Math.abs(d.y) < 0.95 ? new THREE.Vector3(0, 1, 0).cross(d).normalize() : new THREE.Vector3(1, 0, 0);
    const uy = new THREE.Vector3().crossVectors(d, ux);
    const muzzle = this.muzzleOf(s, new THREE.Vector3());
    for (let k = 0; k < def.pellets; k++) {
      const a = Math.random() * Math.PI * 2, r = spread * Math.sqrt(Math.random());
      const dir = _d.copy(d).addScaledVector(ux, Math.cos(a) * r).addScaledVector(uy, Math.sin(a) * r).normalize();
      const tracer = def.pellets > 1 ? k < 3 : def.auto ? s.shots % 2 === 0 : true;
      this.bullet(s, s.aimO, dir.clone(), def, tracer ? muzzle : null);
    }
    s.bloom = Math.min(1.6, s.bloom + (def.auto ? 0.1 : 0.25));
    const dist = s.isPlayer ? 0 : this.dist(muzzle);
    this.g.render.flash(muzzle.x, muzzle.y, muzzle.z, def.kind === 3 ? 95 : def.kind === 2 ? 85 : 60, 0.05, 0xffb45a);
    if (!s.isPlayer || this.player?.thirdPerson) this.flashes.spawn(muzzle, def.kind === 2 || def.kind === 3 ? 1.4 : 1);
    this.g.sfx.gun(def.kind, dist, s.isPlayer);
    const fp = s.isPlayer && this.player && !this.player.thirdPerson;
    if (!def.cycle && def.pellets === 1) { if (fp) this.player!.eject(false); else this.ejectFrom(s, false); }
    if (s.isPlayer) this.player?.fired();
    s.noise = 1;
    this.alert(s, muzzle, def.kind === 3 ? 160 : 120);
  }

  /** Bots ouvem tiros e explosões. */
  alert(src: Soldier, p: THREE.Vector3, range: number) {
    for (const o of this.soldiers) {
      if (o === src || !o.alive || !o.brain?.hear) continue;
      const d = o.pos.distanceTo(p);
      if (d < range) o.brain.hear(src, p.x, p.y, p.z, 1 - d / range);
    }
  }

  /** Estojo voando da janela de ejeção (3ª pessoa). */
  ejectFrom(s: Soldier, shell: boolean) {
    const m = s.rig.gunMat;
    _v.set(0.12, 0.12, -0.35).applyMatrix4(m);
    _w.setFromMatrixColumn(m, 0);
    this.casing(_v, _w.x * 3.5 + (Math.random() - .5), 2.5 + Math.random() * 1.5, _w.z * 3.5 + (Math.random() - .5), shell);
  }
  casing(p: THREE.Vector3, vx: number, vy: number, vz: number, shell = false) {
    const c = shell ? [0.33, 0.02, 0.02] : [BRASS_LIN.r, BRASS_LIN.g, BRASS_LIN.b];
    this.g.debris.spawnRGB(p.x, p.y, p.z, vx, vy, vz, c[0], c[1], c[2], shell ? 0.11 : 0.075, P_NOSETTLE, M.METAL);
  }

  /** Uma bala: atravessa corpos e voxels enquanto tiver energia. */
  bullet(s: Soldier | null, o: THREE.Vector3, d: THREE.Vector3, def: GunDef, tracerFrom: THREE.Vector3 | null, energy = def.energy) {
    const w = this.g.world;
    let E = energy;
    let px = o.x, py = o.y, pz = o.z;
    let travelled = 0;
    const maxDist = 420;
    let endT = maxDist;
    let first = true;
    const V = this.g.vehicles;
    for (let iter = 0; iter < 16; iter++) {
      const remain = maxDist - travelled;
      if (remain <= 0) break;
      // já dentro de um voxel sólido (depois de atravessar o anterior)? Os fantasmas dos carros não contam:
      // o carro é testado voxel a voxel logo abaixo.
      let wh: { x: number; y: number; z: number; nx: number; ny: number; nz: number; t: number; px: number; py: number; pz: number } | null = null;
      const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
      if (!first && w.solid(cx, cy, cz) && w.get(cx, cy, cz) !== M.VEH) wh = { x: cx, y: cy, z: cz, nx: -Math.sign(d.x), ny: 0, nz: 0, t: 0, px, py, pz };
      else wh = raycast(w, px, py, pz, d.x, d.y, d.z, remain, M.VEH);
      first = false;
      const wt = wh ? wh.t : remain;
      // carros: lataria fina
      const vh = V.any ? V.raycast(px, py, pz, d.x, d.y, d.z, wt) : null;
      const lim = vh ? vh.t : wt;
      // corpos
      let best: BodyHit | null = null, who: Soldier | null = null, corpse: Corpse | null = null;
      for (const t of this.soldiers) {
        if (t === s) continue;
        const h = t.body.rayHit(px, py, pz, d.x, d.y, d.z, best ? best.t : lim);
        if (h) { best = h; who = t; corpse = null; }
      }
      for (const c of this.corpses) {
        const h = c.body.rayHit(px, py, pz, d.x, d.y, d.z, best ? best.t : lim);
        if (h) { best = h; who = null; corpse = c; }
      }
      if (best) {
        // marionete atirando: o dono é quem conta o acerto (o aviso chega pela sala)
        if (who && s?.remote) { endT = travelled + best.t; break; }
        if (who && who.remote && who.alive && s) this.net?.shot(who, s, best, d, E, def.r0);
        const body = who ? who.body : corpse!.body;
        const res = body.shoot(best, d.x, d.y, d.z, E, def.r0, this.g);
        const hx = px + d.x * best.t, hy = py + d.y * best.t, hz = pz + d.z * best.t;
        if (who) this.hitSoldier(who, s, best.part, res, hx, hy, hz, d, E);
        else { corpse!.rag.push(PART_PT[best.part], d.x * (4 + E * 0.4), d.y * (4 + E * 0.4) + 1, d.z * (4 + E * 0.4)); this.g.sfx.flesh(Math.min(1, E / 20), this.dist(_v.set(hx, hy, hz))); }
        E = res.energy;
        const adv = Math.max(res.exitT, best.t) + 0.02;
        px += d.x * adv; py += d.y * adv; pz += d.z * adv; travelled += adv;
        if (res.stopped || E < 1) { endT = travelled; break; }
        continue;
      }
      if (vh) {
        E -= V.shot(vh, d.x, d.y, d.z, E, this.dist(_v.set(vh.px, vh.py, vh.pz)));
        if (E < 2.5) { endT = travelled + vh.t; break; }
        // atravessa a chapa e segue (banco, a outra porta, o motor...)
        const adv = vh.t + VS * 2.2;
        px += d.x * adv; py += d.y * adv; pz += d.z * adv; travelled += adv;
        continue;
      }
      if (wh) {
        const m = w.get(wh.x, wh.y, wh.z);
        const ix = px + d.x * wh.t, iy = py + d.y * wh.t, iz = pz + d.z * wh.t;
        const cost = KIND[m] === K_BEDROCK ? 999 : HARD[m] * 20 + 4;
        this.impact(wh.x, wh.y, wh.z, ix, iy, iz, wh.nx, wh.ny, wh.nz, m, E, def, d, cost);
        E -= cost;
        // sai do outro lado do voxel
        const tx = d.x > 0 ? (wh.x + 1 - ix) / d.x : d.x < 0 ? (wh.x - ix) / d.x : 1e9;
        const ty = d.y > 0 ? (wh.y + 1 - iy) / d.y : d.y < 0 ? (wh.y - iy) / d.y : 1e9;
        const tz = d.z > 0 ? (wh.z + 1 - iz) / d.z : d.z < 0 ? (wh.z - iz) / d.z : 1e9;
        const exitT = Math.max(0, Math.min(tx, ty, tz)) + 1e-3;
        const adv = wh.t + exitT;
        if (E < 6) { endT = travelled + wh.t; break; }
        px += d.x * adv; py += d.y * adv; pz += d.z * adv; travelled += adv;
        continue;
      }
      endT = travelled + remain;
      break;
    }
    const end = _w.set(o.x + d.x * endT, o.y + d.y * endT, o.z + d.z * endT);
    if (tracerFrom) this.tracers.add(tracerFrom, end, 650 + Math.random() * 150, def.kind === 3 ? 0.05 : 0.032, def.kind === 2 ? 4 : 7);
    // zunido perto da cabeça do jogador
    const P = this.player;
    if (P && s !== P.s && P.s.alive) {
      const h = P.s.rig.eye;
      const t = Math.max(0, Math.min(endT, (h.x - o.x) * d.x + (h.y - o.y) * d.y + (h.z - o.z) * d.z));
      const dd = Math.hypot(o.x + d.x * t - h.x, o.y + d.y * t - h.y, o.z + d.z * t - h.z);
      if (dd < 2.8 && t > 4) P.whiz(1 - dd / 2.8, d.x, d.y, d.z);
    }
  }

  /** Bala bateu num voxel: buraco, lasquinhas, poeira, faísca, som. */
  private impact(x: number, y: number, z: number, ix: number, iy: number, iz: number, nx: number, ny: number, nz: number, m: number, E: number, def: GunDef, d: THREE.Vector3, cost: number) {
    const g = this.g, w = g.world;
    const dist = this.dist(_m.set(ix, iy, iz));
    if (dist > 220) { if (KIND[m] !== K_BEDROCK && Math.random() < Math.min(1, E / cost)) w.set(x, y, z, 0); return; }
    voxelColorLinear(m, x, y, z, w.tint[x + 256 * z + 256 * 256 * y] ?? 0, _c, 0);
    const cr = Math.sqrt(_c[0]), cg = Math.sqrt(_c[1]), cb = Math.sqrt(_c[2]);
    const snd = SOUND[m];
    const glass = GLASSY[m], leaf = LEAFY[m];
    if (KIND[m] !== K_BEDROCK && Math.random() < Math.min(1, E / cost)) {
      if (m === M.LAMP) { g.fx.sparks(x + .5, y + .5, z + .5, 18, 0, -1, 0, 10, 1); g.sfx.hit(snd, 0.8, dist); }
      carve(g, x + .5, y + .5, z + .5, def.carve, { speed: 4 + E * 0.15, push: [d.x * 3, d.y * 3 + 1, d.z * 3], pChance: glass ? 1 : 0.7, noise: 0.25, collect: true, sizeMin: 0.25, sizeMax: 0.5, dust: glass ? 0 : 2 });
      g.stats.destroyed++;
    } else {
      w.setTint(x, y, z, 150);
    }
    // lascas voando para fora da parede
    const chips = leaf ? 1 : glass ? 4 : 3;
    for (let i = 0; i < chips; i++)
      g.debris.spawnRGB(ix + nx * 0.1, iy + ny * 0.1, iz + nz * 0.1, nx * (4 + Math.random() * 6) + (Math.random() - .5) * 5, ny * (4 + Math.random() * 6) + Math.random() * 4, nz * (4 + Math.random() * 6) + (Math.random() - .5) * 5,
        _c[0], _c[1], _c[2], 0.09 + Math.random() * 0.1, P_NOSETTLE, m);
    if (!leaf && !glass) g.fx.dust(ix + nx * 0.3, iy + ny * 0.3, iz + nz * 0.3, cr, cg, cb, 1, 0.5, 1.4 + E * 0.03);
    if (snd === 1 || snd === 6 || HARD[m] >= 0.6) {
      g.fx.sparks(ix, iy, iz, HARD[m] >= 0.8 ? 6 : 2, nx, ny, nz, 14, HARD[m] >= 0.8 ? 1 : 0.5);
      if (Math.random() < 0.18 && dist < 90) g.sfx.ricochet(dist);
    }
    if (dist < 140) g.sfx.hit(snd, Math.min(0.6, 0.15 + E / 60), dist);
  }

  private hitSoldier(v: Soldier, by: Soldier | null, part: number, res: ShotResult, x: number, y: number, z: number, d: THREE.Vector3, E: number) {
    const dist = v.isPlayer ? 2 : this.dist(_m.set(x, y, z));
    if (res.armor && res.stopped && res.flesh === 0) this.g.sfx.armor(dist, part === PT.HEAD);
    else { this.g.sfx.flesh(Math.min(1.2, E / 18), dist); if (res.bone) this.g.sfx.bone(dist); }
    // quem atirou ouve que acertou (marcador sonoro)
    if (by?.isPlayer && !v.isPlayer) this.g.sfx.flesh(0.35, 6);
    if (!v.alive) {
      if (v.rag) v.rag.push(PART_PT[part], d.x * (4 + E * 0.5), d.y * (4 + E * 0.5) + 1, d.z * (4 + E * 0.5));
      return;
    }
    // marcador de acerto na mira: 3 = derrubou, 2 = cabeça, 1 = parou no colete, 0 = acertou
    if (by?.isPlayer && !v.isPlayer) this.onMark?.(v.body.dead ? 3 : part === PT.HEAD ? 2 : res.armor && res.stopped && res.flesh === 0 ? 1 : 0);
    if (by && by !== v) { v.lastHitBy = by; v.lastHitT = this.time; }
    v.hurtT = 0;
    // tranco: para trás se veio da frente, gira para o lado
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw);
    const lx = d.x * cy - d.z * sy, lz = d.x * sy + d.z * cy;
    const k = Math.min(1, 0.25 + E / 30 + res.flesh * 0.01) * (part === PT.HEAD ? 1.6 : 1);
    v.rig.flinch(Math.sign(lz || 1) * 0.9 * k, -lx * 0.9 * k);
    v.brain?.onHit?.(by, part);
    if (v.isPlayer) this.player?.hurt(part, res, d.x, d.y, d.z, by, E);
    if (v.body.dead && !v.remote) {
      const push = new THREE.Vector3(d.x, d.y + 0.15, d.z).multiplyScalar(5 + E * 0.45);
      this.kill(v, by, part, push, v.body.cause || 'tiro');
    }
  }

  // ---------- mortes e placar ----------
  kill(v: Soldier, by: Soldier | null, part: number, push: THREE.Vector3 | null, how: string) {
    if (!v.alive) return;
    v.die(push, part);
    v.respawnT = 5 + Math.random() * 2;
    this.fallQ.push({ s: v.body, t: 0.55 });
    const credit = by && by !== v && this.time - v.lastHitT < 40 ? by : null;
    if (this.net) { if (!v.remote) v.deathsBy.push(credit?.netId ?? ''); v.lastHow = how; }
    else if (credit) {
      if (this.cfg.mode === 'tdm' && credit.team === v.team) { credit.kills--; this.score[credit.team] = Math.max(0, this.score[credit.team] - 1); }
      else { credit.kills++; if (this.cfg.mode === 'tdm') this.score[credit.team]++; }
    }
    const mine = credit?.isPlayer ? 1 : v.isPlayer ? -1 : 0;
    this.feed.push({ a: credit?.name ?? '', b: v.name, how, t: 0, mine });
    if (this.feed.length > 5) this.feed.shift();
    this.onFeed?.();
    if (v.isPlayer) this.player?.died(credit, how);
    if (!this.over && !this.spectate && !this.net) {
      if (this.cfg.mode === 'tdm' && credit && this.score[credit.team] >= this.cfg.limit) this.end();
      else if (this.cfg.mode === 'ffa' && credit && credit.kills >= this.cfg.limit) this.end();
    }
  }

  end() {
    if (this.over) return;
    this.over = true;
    if (this.cfg.mode === 'tdm') this.winner = this.score[0] === this.score[1] ? -1 : this.score[0] > this.score[1] ? 0 : 1;
    else {
      let best: Soldier | null = null;
      for (const s of this.soldiers) if (!best || s.kills > best.kills) best = s;
      this.winner = best ? best.id : -1;
    }
    this.onEnd?.(this.winner);
  }

  /** Recomeça a partida no mesmo mapa (placar zerado). */
  restart() {
    this.over = false; this.winner = -1; this.time = 0; this.score = [0, 0];
    this.feed.length = 0;
    for (const s of this.soldiers) { s.kills = 0; s.deaths = 0; s.rag = null; this.respawn(s, true); }
    for (const c of this.corpses) c.body.dispose();
    this.corpses.length = 0;
    this.gibs.clear();
  }

  private fallDamage(s: Soldier, v: number) {
    const k = Math.min(1, (v - 36) / 34);
    for (const side of [0, 1]) {
      const a = side ? P.ANKR : P.ANKL;
      const pts = s.body.pts;
      _v.set(pts[a * 3], pts[a * 3 + 1] - 1, pts[a * 3 + 2]);
      const h = s.body.rayHit(_v.x, _v.y, _v.z, 0, 1, 0, 3);
      if (h) s.body.shoot(h, 0, 1, 0, 6 + k * 16, 0.8 + k * 0.6, this.g, 0.15, 1);
    }
    if (s.isPlayer) this.player?.hurt(PT.SHINL, null, 0, 1, 0, null, 10 + k * 20);
    if (v > 78 || s.body.dead) this.kill(s, s.lastHitBy, PT.PELVIS, new THREE.Vector3(0, -2, 0), 'queda');
  }

  /** Eventos da arma: 0 vazio, 1 pente sai, 2 pente entra, 3 ferrolho, 4 bomba, 5 cartucho, 6 trava. */
  private mechEvent(s: Soldier, k: number) {
    const dist = s.isPlayer ? 0 : this.dist(s.pos);
    if (dist > 45) return;
    const def = s.def;
    if (k === 0) this.g.sfx.mech(0, dist);
    else if (k === 1) this.g.sfx.mech(1, dist);
    else if (k === 2) this.g.sfx.mech(2, dist);
    else if (k === 3) this.g.sfx.mech(def.cycle ? 3 : 6, dist);
    else if (k === 4) this.g.sfx.mech(def.id === 'escopeta' ? 4 : 3, dist);
    else if (k === 5) this.g.sfx.mech(5, dist);
    else if (k === 6) this.g.sfx.mech(6, dist);
  }

  /** Ferrolho/bomba depois do tiro: som + estojo. Chamado pelo controle quando o ciclo acontece. */
  cycleFx(s: Soldier) {
    const dist = s.isPlayer ? 0 : this.dist(s.pos);
    this.g.sfx.mech(s.def.id === 'escopeta' ? 4 : 3, dist);
    if (s.isPlayer && this.player && !this.player.thirdPerson) this.player.eject(s.def.id === 'escopeta');
    else this.ejectFrom(s, s.def.id === 'escopeta');
  }

  // ---------- granadas ----------
  private throwNade(s: Soldier) {
    if (s.grenades <= 0) return;
    s.grenades--;
    s.nades++;
    const obj = new THREE.Mesh(this.nadeGeo, gunMat);
    obj.castShadow = true;
    setLayer(obj, L_DYN);
    this.g.render.scene.add(obj);
    const o = s.rig.eye.clone().addScaledVector(s.aimD, 0.7);
    o.y -= 0.2;
    if (this.g.world.solid(Math.floor(o.x), Math.floor(o.y), Math.floor(o.z))) o.copy(s.rig.eye);
    const pw = s.isPlayer ? 44 : 40;
    const v = s.aimD.clone().multiplyScalar(pw).add(new THREE.Vector3(0, 5.5, 0)).add(s.mover.vel.clone().multiplyScalar(0.6));
    const fuse = 3.1 - (s.cookT > 0 ? Math.min(2, s.cookT) : 0);
    this.nades.push({ obj, p: o, v, fuse, owner: s, spin: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10), still: 0, bounceCool: 0 });
    s.cookT = -1;
    this.alert(s, o, 25);
  }

  private updateNades(dt: number) {
    const w = this.g.world;
    for (let i = 0; i < this.nades.length; i++) {
      const n = this.nades[i];
      n.fuse -= dt;
      n.bounceCool -= dt;
      if (n.fuse <= 0) {
        this.nades.splice(i--, 1);
        n.obj.removeFromParent();
        this.blast(n.p.x, n.p.y, n.p.z, n.owner);
        continue;
      }
      const sub = 3, h = dt / sub;
      for (let k = 0; k < sub; k++) {
        n.v.y -= 55 * h;
        for (let ax = 0; ax < 3; ax++) {
          const comp = ax === 0 ? n.v.x : ax === 1 ? n.v.y : n.v.z;
          if (!comp) continue;
          const np = n.p.clone();
          np.setComponent(ax, np.getComponent(ax) + comp * h + Math.sign(comp) * 0.14);
          if (w.solid(Math.floor(np.x), Math.floor(np.y), Math.floor(np.z))) {
            const sp = Math.abs(comp);
            if (sp > 4 && n.bounceCool <= 0) { this.g.sfx.bounce(this.dist(n.p)); n.bounceCool = 0.08; }
            n.v.setComponent(ax, -comp * 0.33);
            for (let o = 0; o < 3; o++) if (o !== ax) n.v.setComponent(o, n.v.getComponent(o) * 0.72);
            n.spin.multiplyScalar(0.6);
          } else n.p.setComponent(ax, n.p.getComponent(ax) + comp * h);
        }
      }
      n.obj.position.copy(n.p);
      n.obj.rotation.x += n.spin.x * dt; n.obj.rotation.y += n.spin.y * dt; n.obj.rotation.z += n.spin.z * dt;
    }
  }

  /** Explosão de granada: buraco no mundo, estilhaços nos corpos, empurrão. */
  blast(x: number, y: number, z: number, owner: Soldier | null) {
    const r = 3.1;
    explode(this.g, x, y, z, r);
    const w = this.g.world;
    const visit = (body: Body, s: Soldier | null, rag: Ragdoll | null) => {
      const cx = (body.bmin.x + body.bmax.x) / 2, cy = (body.bmin.y + body.bmax.y) / 2, cz = (body.bmin.z + body.bmax.z) / 2;
      const dx = cx - x, dy = cy - y, dz = cz - z;
      const d = Math.hypot(dx, dy, dz) || 0.01;
      if (d > 16) return;
      const hit = raycast(w, x, y, z, dx / d, dy / d, dz / d, d);
      const exposed = !hit || hit.t > d - 1.2;
      if (exposed) body.blast(x, y, z, r, this.g);
      const f = Math.max(0, 1 - d / 11);
      if (s && s.alive && !s.remote) {
        if (owner && owner !== s) { s.lastHitBy = owner; s.lastHitT = this.time; }
        else if (owner === s) { s.lastHitBy = s; s.lastHitT = this.time; }
        s.hurtT = 0;
        if (exposed) { s.mover.vel.x += dx / d * 26 * f; s.mover.vel.z += dz / d * 26 * f; s.mover.vel.y += 9 * f; }
        s.rig.flinch(0.8 * f, (Math.random() - .5) * f);
        s.brain?.onHit?.(owner, PT.TORSO);
        if (s.isPlayer) this.player?.hurt(PT.TORSO, null, dx / d, dy / d, dz / d, owner, 30 * f);
        if (body.dead) this.kill(s, owner, PT.TORSO, new THREE.Vector3(dx / d, 0.6, dz / d).multiplyScalar(30 * f + 6), 'granada');
      }
      if (rag) rag.blast(x, y, z, r * 2.2, 44);
    };
    for (const s of this.soldiers) visit(s.body, s, s.rag);
    for (const c of this.corpses) visit(c.body, null, c.rag);
    for (const s of this.soldiers) if (!s.alive && s.rag) s.rag.blast(x, y, z, r * 2.2, 44);
    this.gibs.blast(x, y, z, r * 2.4, 34);
    const P = this.player;
    if (P) P.blastNear(this.dist(_m.set(x, y, z)), 1);
    if (owner) this.alert(owner, _m.set(x, y, z), 180);
  }

  // ---------- online ----------
  setNet(n: FpsLink) {
    this.net = n;
    n.hooks = {
      soldiers: () => this.soldiers,
      makeRemote: (id, m, team) => {
        const s = new Soldier(this.g, { team, name: m.name, bot: m.bot, look: m.look, loadout: m.lo });
        s.remote = true; s.netId = id;
        return this.add(s);
      },
      removeRemote: (s) => { s.dispose(); this.soldiers = this.soldiers.filter((x) => x !== s); },
      respawnAt: (s, x, y, z, yaw) => this.respawnAt(s, x, y, z, yaw),
      killRemote: (s, by, how) => { s.lastHitBy = by; s.lastHitT = this.time; this.kill(s, by, PT.TORSO, null, how); },
      fire: (s) => this.fire(s),
    };
  }
  /** Tiros que os outros jogadores avisaram: o mesmo túnel no mesmo ponto do corpo. */
  private applyShots() {
    const n = this.net!;
    for (const e of n.inbox) {
      const v = this.soldiers.find((s) => s.netId === e.v);
      if (!v || !v.alive || !v.body.parts[e.hit.part]?.attached) continue;
      const by = this.soldiers.find((s) => s.netId === e.b) ?? null;
      const res = v.body.shoot(e.hit, e.d.x, e.d.y, e.d.z, e.E, e.r0, this.g);
      this.hitSoldier(v, by, e.hit.part, res, v.pos.x, v.pos.y + 4, v.pos.z, e.d, e.E);
    }
    n.inbox.length = 0;
  }

  /** As duas lanternas de bot mais perto da câmera viram luz de verdade. */
  private botLights() {
    const cam = this.g.render.camera.position;
    const all = this.soldiers.filter((s) => s.alive && !s.isPlayer && s.light && s.rig.gunVisible)
      .map((s) => ({ s, d: s.pos.distanceToSquared(cam) })).filter((o) => o.d < 140 * 140).sort((a, b) => a.d - b.d);
    // fachos na neblina: os quatro mais perto (as duas luzes de verdade ficam com os dois primeiros)
    const vol = this.g.render.vol;
    if (vol.enabled) for (const o of all.slice(0, 4)) {
      const m = o.s.rig.gunMat;
      _v.copy(o.s.arm.m3p.lens).applyMatrix4(m);
      _w.setFromMatrixColumn(m, 2).negate();
      vol.spot(_v, _w, 0xfff0d0, 300, 60, 0.36, 0.5);
    }
    const cand = all.filter((o) => o.d < 95 * 95).slice(0, this.spots.length);
    this.spots.forEach((sp, i) => {
      const c = cand[i];
      if (!c) { sp.l.intensity = 0; sp.s = null; return; }
      const s = c.s;
      sp.s = s;
      const m = s.rig.gunMat;
      _v.copy(s.arm.m3p.lens).applyMatrix4(m);
      _w.setFromMatrixColumn(m, 2).negate();
      sp.l.position.copy(_v);
      sp.l.target.position.copy(_v).addScaledVector(_w, 10);
      sp.l.target.updateMatrixWorld();
      sp.l.intensity = 85;
    });
  }

  dispose() {
    for (const s of this.soldiers) s.dispose();
    for (const c of this.corpses) c.body.dispose();
    this.soldiers.length = 0; this.corpses.length = 0;
    for (const n of this.nades) n.obj.removeFromParent();
    this.nades.length = 0;
    this.gibs.clear();
    this.tracers.dispose();
    this.flashes.dispose();
    for (const sp of this.spots) { sp.l.removeFromParent(); sp.l.target.removeFromParent(); sp.l.dispose(); }
    const r = this.g.render;
    this.lights.dispose();
    r.setLook(0.5);
    r.sun.shadow.autoUpdate = true;
    const lamps = this.g.lamps;
    r.lampLights.forEach((l, i) => { const p = lamps[i]; if (p) { l.position.set(p[0], p[1], p[2]); l.visible = true; } else l.visible = false; l.color.set(0xffc77a); l.distance = 60; });
    this.g.sfx.setWar(false);
    this.g.sfx.setMuffle(0); this.g.sfx.setTinnitus(0); this.g.sfx.healLoop(false);
    this.g.debris.onStain = null;
  }
}

// ---------------- visual dos bots ----------------
const SKINS = [0xf2c9a6, 0xe0ac84, 0xc68c64, 0x9c6844, 0x7a4c30, 0x5a3622];
const HAIRS = [0x2a1d16, 0x4a3022, 0x1a1412, 0x8a6a3c, 0x3a3a3a];
export function botLook(team: number, mode: string): Look {
  const r = (a: number[]) => a[(Math.random() * a.length) | 0];
  const camoA = [1, 3], camoB = [2, 4];
  const base: Look = { ...DEFAULT_LOOK };
  base.skin = r(SKINS); base.hair = r(HAIRS);
  if (mode === 'ffa') {
    base.camo = (Math.random() * 5) | 0;
    base.top = r([0x4a5a3a, 0x3a4250, 0x5a4a3a, 0x2e3a2e, 0x50505a]);
    base.pants = r([0x3a4030, 0x30343c, 0x4a4234]);
  } else if (team === 0) {
    base.camo = r(camoA); base.top = r([0x4a5a3a, 0x52603e]); base.pants = r([0x3a4030, 0x434a34]);
    base.vest = 0x3c4430;
  } else {
    base.camo = r(camoB); base.top = r([0x4a5058, 0x5a5a60]); base.pants = r([0x30343c, 0x3a3e46]);
    base.vest = 0x2e3238;
  }
  base.helmet = Math.random() < 0.7 ? 1 : Math.random() < 0.5 ? 2 : 0;
  base.mask = Math.random() < 0.3 ? 1 : 0;
  base.armor = Math.random() < 0.8 ? 1 : 0;
  // gear é a cor das alças e bolsas
  base.gear = team === 1 && mode !== 'ffa' ? r([0x26282c, 0x33363a, 0x1c1d20]) : r([0x2d3224, 0x3a3428, 0x5e5040]);
  base.helmetCol = base.armor ? base.vest : base.helmetCol;
  return base;
}
export const BOT_LOADOUTS = [
  { primary: 'fuzil', secondary: 'pistola' },
  { primary: 'fuzil', secondary: 'pistola' },
  { primary: 'smg', secondary: 'pistola' },
  { primary: 'escopeta', secondary: 'pistola' },
  { primary: 'precisao', secondary: 'pistola' },
];
