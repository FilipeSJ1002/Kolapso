// Um herói do modo Titãs: corpo de voxels (com sangue e membros que caem), física de quem voa e atravessa
// paredes, socos com investida, golpe carregado e os poderes de cada um.
import * as THREE from 'three';
import type { Game } from '../game';
import { Body, PT, P } from '../fps/body';
import { Ragdoll } from '../fps/rig';
import { HeroPose, type PoseIn } from './pose';
import type { HeroDef } from './heroes';
import { carve, dominant } from '../destroy';
import { raycast } from '../raycast';
import { SX, SZ, DY, DZ } from '../config';
import { GLASSY, KIND, K_BEDROCK } from '../materials';
import type { Car } from '../vehicles';
import { BossKit } from './boss';

export interface HeroIn {
  mx: number; mz: number; up: boolean; down: boolean; boost: boolean;
  punch: boolean; power: boolean;
  /** bordas (valem um quadro) */
  grab?: boolean; fin?: boolean; jump: boolean; special: boolean; dash: boolean; fly: boolean;
}
export const blankIn = (): HeroIn => ({ mx: 0, mz: 0, up: false, down: false, boost: false, punch: false, power: false, jump: false, special: false, dash: false, fly: false });

/** O que o herói pede da arena (efeitos, projéteis, placar). */
export interface Arena {
  g: Game; heroes: Hero[];
  hitStop(t: number): void;
  ring(x: number, y: number, z: number, r: number, color: number, life?: number): void;
  streak(a: THREE.Vector3, b: THREE.Vector3, color: number, w?: number): void;
  fireball(o: THREE.Vector3, d: THREE.Vector3, owner: Hero): void;
  rock(b: unknown, owner: Hero): void;
  /** carro arremessado (machuca quem acertar e abre buraco no que bater) */
  thrown(car: Car, owner: Hero): void;
  /** começou um golpe final (câmera de cinema, nome na tela) */
  finisher?(by: Hero, v: Hero): void;
  bolt(x: number, z: number, owner: Hero): void;
  ko(v: Hero, by: Hero | null): void;
  /** todo dano passa por aqui (no online, cada um é dono da própria vida) */
  hit(v: Hero, by: Hero | null, dmg: number, dir: THREE.Vector3, kb: number, kind: number, at: THREE.Vector3, how: string): void;
  shake(k: number, x: number, y: number, z: number): void;
  impact(k: number, x: number, y: number, z: number): void;
  dist(x: number, y: number, z: number): number;
  /** título grande na tela (fases do chefe) */
  announce?(a: string, b: string): void;
}

/** Altura do quadril acima da sola (em tamanho 1). */
export const FEET = 3.25;
const HEAD_UP = 2.75;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion();
const _a2 = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
/** Capa presa nos ombros: tecido de verdade (pontos ligados com distância fixa, não estica),
 *  arrastada junto com o corpo, empurrada pelo vento do movimento e sempre por trás das costas. */
class Cape {
  static COLS = 6; static ROWS = 10;
  mesh: THREE.Mesh;
  private p: Float32Array; private q: Float32Array;
  private init = false;
  private t = Math.random() * 10;
  private last = new THREE.Vector3();
  constructor(scene: THREE.Scene, color: number) {
    const g = new THREE.PlaneGeometry(1, 1, Cape.COLS - 1, Cape.ROWS - 1);
    const n = Cape.COLS * Cape.ROWS * 3;
    this.p = new Float32Array(n); this.q = new Float32Array(n);
    // forro mais escuro por dentro: cor por vértice não dá nos dois lados, então só um degradê de cima para baixo
    const col = new Float32Array(n), c = new THREE.Color(color);
    for (let i = 0; i < Cape.COLS * Cape.ROWS; i++) { const f = Math.floor(i / Cape.COLS) / (Cape.ROWS - 1), k = 1 - f * 0.35; col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, flatShading: true }));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }
  update(pts: Float32Array, sc: number, vel: THREE.Vector3, dt: number, vis: boolean) {
    this.mesh.visible = vis;
    if (!vis) { this.init = false; return; }
    dt = Math.min(dt, 1 / 30);
    this.t += dt;
    const P3 = (k: number) => new THREE.Vector3(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]);
    const shl = P3(P.SHL), shr = P3(P.SHR), neck = P3(P.NECK), waist = P3(P.WAIST);
    const right = shr.clone().sub(shl).normalize(), up = neck.clone().sub(waist).normalize();
    const back = new THREE.Vector3().crossVectors(right, up).normalize();
    const w = shl.distanceTo(shr) * 1.1, len = 3.4 * sc;
    const top = shl.clone().add(shr).multiplyScalar(0.5).addScaledVector(up, -0.1 * sc).addScaledVector(back, 0.42 * sc);
    const C = Cape.COLS, R = Cape.ROWS, p = this.p, q = this.q;
    const seg = len / (R - 1);
    const anchor = (c: number, o: THREE.Vector3) => o.copy(top).addScaledVector(right, (c / (C - 1) - 0.5) * w);
    const tmp = new THREE.Vector3();
    if (!this.init) {
      for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
        anchor(c, tmp).addScaledVector(up, -r * seg).addScaledVector(back, r * seg * 0.15);
        const o = (r * C + c) * 3; p[o] = q[o] = tmp.x; p[o + 1] = q[o + 1] = tmp.y; p[o + 2] = q[o + 2] = tmp.z;
      }
      this.last.copy(top); this.init = true;
    }
    // o tecido vai junto com o corpo (quase tudo): só a sobra vira arrasto
    const dx = top.x - this.last.x, dy = top.y - this.last.y, dz = top.z - this.last.z;
    this.last.copy(top);
    const carry = Math.hypot(dx, dy, dz) > 6 * sc ? 1 : 0.9;
    for (let i = C * 3; i < p.length; i += 3) { p[i] += dx * carry; p[i + 1] += dy * carry; p[i + 2] += dz * carry; q[i] += dx * carry; q[i + 1] += dy * carry; q[i + 2] += dz * carry; }
    // forças: peso, vento contra o movimento e uma ondulação
    const sp = vel.length();
    const ax = -vel.x * 0.9, ay = -40 - vel.y * 0.9, az = -vel.z * 0.9;
    const fl = (0.6 + Math.min(1, sp / 30) * 2.4) * sc;
    for (let r = 1; r < R; r++) for (let c = 0; c < C; c++) {
      const o = (r * C + c) * 3;
      const wv = Math.sin(this.t * (5 + sp * 0.12) + r * 0.8 + c * 0.6) * fl * r / R;
      const vx = (p[o] - q[o]) * 0.97, vy = (p[o + 1] - q[o + 1]) * 0.97, vz = (p[o + 2] - q[o + 2]) * 0.97;
      q[o] = p[o]; q[o + 1] = p[o + 1]; q[o + 2] = p[o + 2];
      p[o] += vx + (ax + back.x * wv * 20) * dt * dt;
      p[o + 1] += vy + (ay + back.y * wv * 20) * dt * dt;
      p[o + 2] += vz + (az + back.z * wv * 20) * dt * dt;
    }
    // amarras: linha de cima presa nos ombros; vizinhos com distância fixa
    for (let c = 0; c < C; c++) { anchor(c, tmp); const o = c * 3; p[o] = q[o] = tmp.x; p[o + 1] = q[o + 1] = tmp.y; p[o + 2] = q[o + 2] = tmp.z; }
    const link = (i: number, j: number, L: number, pinI: boolean) => {
      const ex = p[j] - p[i], ey = p[j + 1] - p[i + 1], ez = p[j + 2] - p[i + 2];
      const d = Math.hypot(ex, ey, ez) || 1e-6, k = (d - L) / d;
      if (pinI) { p[j] -= ex * k; p[j + 1] -= ey * k; p[j + 2] -= ez * k; return; }
      const h = k * 0.5;
      p[i] += ex * h; p[i + 1] += ey * h; p[i + 2] += ez * h; p[j] -= ex * h; p[j + 1] -= ey * h; p[j + 2] -= ez * h;
    };
    const cw = w / (C - 1);
    for (let it = 0; it < 6; it++) {
      for (let r = 1; r < R; r++) for (let c = 0; c < C; c++) {
        const o = (r * C + c) * 3;
        link(o - C * 3, o, seg, r === 1);
        if (c > 0) link(o - 3, o, cw * (1 + r / R * 0.3), false);
      }
      // não entra no corpo: fica atrás do plano das costas
      for (let i = C * 3; i < p.length; i += 3) {
        const d = (p[i] - top.x) * back.x + (p[i + 1] - top.y) * back.y + (p[i + 2] - top.z) * back.z;
        const minD = 0.05 * sc;
        if (d < minD) { const m = minD - d; p[i] += back.x * m; p[i + 1] += back.y * m; p[i + 2] += back.z * m; }
      }
    }
    const a = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    (a.array as Float32Array).set(p);
    a.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angTo = (a: number, b: number, d: number) => { let x = b - a; while (x > Math.PI) x -= Math.PI * 2; while (x < -Math.PI) x += Math.PI * 2; return a + clamp(x, -d, d); };

let NEXT = 1;

export class Hero {
  id = NEXT++;
  body: Body;
  pose = new HeroPose();
  sc: number; hw: number; rad: number; mass: number;
  pos = new THREE.Vector3(); vel = new THREE.Vector3(); quat = new THREE.Quaternion();
  yaw = 0; pitch = 0; faceYaw = 0; tilt = 0;
  /** ponto mirado (jogador: o que está sob a mira; bot: o alvo) */
  aimAt: THREE.Vector3 | null = null;
  grounded = false; flying = false;
  vigor: number; maxVigor: number; lives: number;
  alive = true; deadT = 0; ragdoll: Ragdoll | null = null;
  /** arremessado (girando, atravessando o que tiver na frente) */
  launched = false; launchT = 0;
  stun = 0; hurtT = 9; shield = 0;
  /** online: herói de outro jogador (marionete), id na rede, quem derrubou em cada queda, poderes usados */
  remote = false; netId = ''; deathsBy: string[] = []; uses = [0, 0, 0];
  lastBy: Hero | null = null;
  kills = 0; deaths = 0;
  in: HeroIn = blankIn();
  private wasPunch = false;
  /** clique guardado durante um soco: sai assim que der (o combo não perde cliques) */
  private punchBuf = 0;
  private punchQ = 0;
  /** socos dados (para testes) */
  punches: number[] = [];
  private fistPrev = new THREE.Vector3();
  // ---- golpes ----
  punchT = -1; punchSide = 1; punchKind = 0; combo = 0; comboT = 0; charge = 0; holdT = 0; struck = false; chargeUsed = 0;
  private lungeT = 0; private lunge: Hero | null = null;
  cdPower = 0; cdSpecial = 0; cdDash = 0;
  /** energia do raio dos olhos (0..1) */
  energy = 1;
  beam = false; beamO = new THREE.Vector3(); beamE = new THREE.Vector3(); beamHero = false;
  private beamTick = 0; private carveTick = 0;
  stompT = -1; throwT = -1; clapT = -1; dashT = -1;
  dashDir = new THREE.Vector3();
  private dashHit = new Set<number>();
  private rockB: any = null;
  /** agarrado: quem eu seguro, quem me segura, carro levantado e o pedaço de prédio levantado com o botão de agarrar */
  held: Hero | null = null; heldBy: Hero | null = null; car: Car | null = null; private lifted = false;
  gripT = 0; escape = 0; private wasPunchHeld = false;
  /** barra do golpe final (0..1) e o golpe em andamento; `caught`: preso no golpe final de alguém */
  meter = 0;
  fin: { t: number; tgt: Hero; n: number; done: boolean; dir: THREE.Vector3 } | null = null;
  caught: Hero | null = null;
  private boomed = false;
  private stepCool = 0;
  landV = 0;
  private cape: Cape | null = null;
  /** Rubro: no ar depois do salto-bomba */
  leaping = false;
  /** Rubro: tempo de fúria que falta */
  rageT = 0;
  /** força dos golpes agora (a fúria aumenta) */
  get might() { return this.def.str * (this.rageT > 0 ? 1.6 : 1); }
  /** último estrago em paredes (para o som e a tremida) */
  plowed = 0;

  constructor(public a: Arena, public def: HeroDef, public team: number, public name: string, public isPlayer = false) {
    this.sc = def.scale;
    this.hw = 0.72 * this.sc; this.rad = 0.95 * this.sc;
    this.mass = this.sc * this.sc * def.heft;
    this.body = new Body(def.look, team);
    this.body.tough = true;
    this.body.scale = this.sc;
    this.body.bandGlow = 0.9;
    this.body.eyeGlow = 0.5;
    this.body.remeshBudget = 4;
    this.maxVigor = this.vigor = def.vigor;
    this.lives = 3;
    a.g.render.scene.add(this.body.group);
    if (def.cape != null) this.cape = new Cape(a.g.render.scene, def.cape);
    if (def.boss) { this.hw = 1.15 * this.sc; this.rad = 1.3 * this.sc; this.kit = new BossKit(this); }
  }
  /** só o chefe: pele própria, fases e golpes */
  kit: BossKit | null = null;

  get g() { return this.a.g; }
  get feet() { return this.pos.y - (this.flying || this.launched ? 1.6 : FEET) * this.sc; }
  get top() { return this.pos.y + (this.flying || this.launched ? 1.6 : HEAD_UP) * this.sc; }
  get chest() { return _a.set(this.pos.x, this.pos.y + (this.flying ? 0 : 1.2 * this.sc), this.pos.z); }
  get low() { return 1 - Math.max(0, this.vigor) / this.maxVigor; }

  aimDir(out: THREE.Vector3, from?: THREE.Vector3) {
    if (this.aimAt && from) { out.subVectors(this.aimAt, from); const l = out.length(); if (l > 0.5) return out.multiplyScalar(1 / l); }
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  /** Eixo do corpo (pés → cabeça) no mundo, para acertos. */
  axis(a: THREE.Vector3, b: THREE.Vector3) {
    const p = this.body.pts;
    a.set((p[P.ANKL * 3] + p[P.ANKR * 3]) / 2, (p[P.ANKL * 3 + 1] + p[P.ANKR * 3 + 1]) / 2, (p[P.ANKL * 3 + 2] + p[P.ANKR * 3 + 2]) / 2);
    b.set(p[P.HEAD * 3], p[P.HEAD * 3 + 1], p[P.HEAD * 3 + 2]);
  }
  /** Ponto do eixo do corpo mais perto de q. */
  closest(q: THREE.Vector3, out: THREE.Vector3) {
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    this.axis(a, b);
    const ab = b.sub(a), t = clamp(_v.subVectors(q, a).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
    return out.copy(a).addScaledVector(ab, t);
  }
  enemies() { return this.a.heroes.filter((h) => h !== this && h.alive && (h.team !== this.team || this.team < 0)); }

  spawn(x: number, y: number, z: number, yaw: number) {
    this.pos.set(x, y, z); this.vel.set(0, 0, 0);
    this.yaw = this.faceYaw = yaw; this.pitch = 0; this.tilt = 0;
    this.alive = true; this.ragdoll = null; this.deadT = 0;
    this.vigor = this.maxVigor;
    this.body.revive();
    this.body.group.visible = true;
    this.launched = false; this.stun = 0; this.hurtT = 9; this.shield = 2.5;
    this.flying = false; this.grounded = false;
    this.punchT = -1; this.charge = 0; this.beam = false; this.stompT = this.throwT = this.clapT = this.dashT = -1;
    this.energy = 1; this.cdPower = this.cdSpecial = this.cdDash = 0;
    this.rockB = null; this.letGo();
    this.orient(1);
    this.poseUpdate(1 / 60);
  }

  // ================= colisão =================
  blocked(x: number, y: number, z: number) {
    const w = this.g.world, hw = this.hw, sc = this.sc;
    const fl = this.flying || this.launched;
    const y0 = Math.floor(y - (fl ? 1.6 : FEET) * sc + 1e-3), y1 = Math.floor(y + (fl ? 1.6 : HEAD_UP) * sc - 1e-3);
    const x0 = Math.floor(x - hw), x1 = Math.floor(x + hw - 1e-4), z0 = Math.floor(z - hw), z1 = Math.floor(z + hw - 1e-4);
    for (let yy = Math.max(0, y0); yy <= y1; yy++) for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++) if (w.solid(xx, yy, zz)) return true;
    return y0 < 0;
  }

  /** Atravessa o que estiver na frente (cacos voam no sentido do movimento). */
  plow(sp: number) {
    const v = this.vel, sc = this.sc, g = this.g;
    const dx = v.x / sp, dy = v.y / sp, dz = v.z / sp;
    const fl = this.flying || this.launched;
    const feet = this.feet;
    // buraco do tamanho do corpo e um pouco mais quando vem rápido (os pequenos também abrem passagem)
    const r = 1.5 * Math.max(sc, 0.95) + Math.min(2.2, sp * 0.025);
    const ys = fl ? [this.pos.y] : sc > 2 ? [feet + 0.22 * 6 * sc, feet + 0.5 * 6 * sc, feet + 0.8 * 6 * sc] : [feet + 1.6 * sc, feet + 4.2 * sc];
    let total = 0;
    let res: ReturnType<typeof carve> | null = null;
    const ahead = this.hw + r * 0.45;
    // perto do chão, não cava o chão (só quem cai de cima abre cratera)
    const yMin = this.grounded || (!fl && dy > -0.5) ? feet + 0.6 : undefined;
    for (const y of ys) {
      const cx = this.pos.x + dx * ahead, cy = y + (fl ? dy * ahead : 0), cz = this.pos.z + dz * ahead;
      if (!this.anySolid(cx, cy, cz, r)) continue;
      res = carve(g, cx, cy, cz, r, { speed: 5 + sp * 0.25, push: [v.x * 0.35, Math.abs(v.y) * 0.1 + 2, v.z * 0.35], noise: 0.35, pChance: 0.5, maxP: 160 * sc, dust: 4, yMin, filter: (m) => KIND[m] !== K_BEDROCK });
      total += res.count;
    }
    if (!total || !res) return;
    g.stats.destroyed += total;
    this.plowed += total;
    const d = this.a.dist(this.pos.x, this.pos.y, this.pos.z);
    if (this.stepCool <= 0 || total > 40) { g.sfx.hit(dominant(res), Math.min(1.3, 0.35 + total / 70), d); this.stepCool = 0.08; }
    if (total > 30) this.a.shake(Math.min(0.5, total / 400), this.pos.x, this.pos.y, this.pos.z);
    // o freio depende da força do herói, não do tamanho; voando rápido quase não freia
    // (atravessa o prédio), devagar vai perdendo força e para no meio
    const fast = fl && !this.launched && sp > Math.max(45, this.def.flySpd * 1.6);
    const k = total * (fast ? 0.00035 : 0.0042) / Math.max(this.mass, this.def.heft * (fl ? 1.4 : 1));
    v.multiplyScalar(Math.max(this.launched ? 0.75 : fast ? 0.96 : 0.6, 1 - k));
    if (this.launched) this.hurtWall(total);
  }
  private anySolid(cx: number, cy: number, cz: number, r: number) {
    const w = this.g.world;
    for (let y = Math.floor(cy - r); y <= cy + r; y += 1) for (let z = Math.floor(cz - r); z <= cz + r; z += 1) for (let x = Math.floor(cx - r); x <= cx + r; x += 1) if (w.solid(x, y, z)) return true;
    return false;
  }
  private hurtWall(n: number) {
    if (this.remote) return;
    // atravessar prédio arremessado machuca um pouco (sem matar)
    this.vigor = Math.max(1, this.vigor - n * 0.025);
  }

  private move(dt: number) {
    const v = this.vel, p = this.pos;
    const sp = v.length();
    // voando, qualquer embalo já quebra a parede (devagar, só um pedaço)
    const thr = this.launched ? 12 : this.dashT >= 0 ? 10 : this.flying && this.def.fly ? 9 : this.def.plow > 0 ? this.def.plow : 1.5;
    // segurando alguém, quem abre o buraco é o corpo dele (vai na frente)
    if (sp > thr && !this.held) this.plow(sp);
    const steps = Math.min(14, Math.max(1, Math.ceil(v.length() * dt / 0.4)));
    const h = dt / steps;
    const sc = this.sc, F = (this.flying || this.launched ? 1.6 : FEET) * sc;
    const stepH = Math.max(1.05, 0.62 * sc);
    this.landV = 0;
    let ground = false;
    for (let s = 0; s < steps; s++) {
      // Y
      const ny = p.y + v.y * h;
      if (!this.blocked(p.x, ny, p.z)) p.y = ny;
      else if (v.y < 0) {
        const top = Math.floor(ny - F + 1e-3) + 1;
        if (!this.blocked(p.x, top + F, p.z) && top + F <= p.y + 0.01) p.y = top + F;
        this.landV = Math.max(this.landV, -v.y);
        v.y = 0; ground = true;
      } else v.y = Math.min(0, v.y);
      // X e Z
      for (let ax = 0; ax < 2; ax++) {
        const d = (ax ? v.z : v.x) * h;
        if (!d) continue;
        const nx = ax ? p.x : p.x + d, nz = ax ? p.z + d : p.z;
        if (!this.blocked(nx, p.y, nz)) { p.x = nx; p.z = nz; continue; }
        if ((this.grounded || ground) && !this.flying) {
          let up = 0;
          for (let k = 1; k <= Math.ceil(stepH); k++) if (!this.blocked(nx, Math.floor(p.y - F) + k + F, nz)) { up = Math.floor(p.y - F) + k + F; break; }
          if (up && !this.blocked(p.x, up, p.z)) { p.y = up; p.x = nx; p.z = nz; continue; }
        }
        if (ax) v.z *= this.launched ? -0.25 : 0; else v.x *= this.launched ? -0.25 : 0;
      }
    }
    // dentro de algo (cresceu, desceu do voo): sobe até caber
    if (this.blocked(p.x, p.y, p.z)) { for (let k = 0; k < 8 * sc && this.blocked(p.x, p.y, p.z); k++) p.y += 0.5; }
    this.grounded = ground || (v.y <= 0 && this.blocked(p.x, p.y - 0.08, p.z));
    // limites do mapa
    const m = this.hw + 1;
    if (p.x < m) { p.x = m; v.x = Math.abs(v.x) * 0.3; } if (p.x > SX - m) { p.x = SX - m; v.x = -Math.abs(v.x) * 0.3; }
    if (p.z < m) { p.z = m; v.z = Math.abs(v.z) * 0.3; } if (p.z > SZ - m) { p.z = SZ - m; v.z = -Math.abs(v.z) * 0.3; }
    if (p.y > 240) { p.y = 240; v.y = Math.min(0, v.y); }
  }

  // ================= quadro =================
  update(dt: number) {
    this.stepCool -= dt;
    if (!this.alive) { this.deadUpdate(dt); return; }
    const d = this.def, I = this.in, sc = this.sc;
    if (this.rageT > 0) {
      this.rageT -= dt;
      if (Math.random() < 0.35) { const c = this.chest; this.g.fx.ember(c.x + (Math.random() - .5) * 2 * sc, c.y + (Math.random() - .5) * 3 * sc, c.z + (Math.random() - .5) * 2 * sc); }
      if (this.rageT <= 0) { this.body.eyeGlow = 0.5; this.body.bandGlow = 0.9; this.body.parts[PT.HEAD].dirty = true; }
    }
    this.cdPower -= dt; this.cdSpecial -= dt; this.cdDash -= dt; this.comboT -= dt; this.stun -= dt; this.shield -= dt;
    this.hurtT += dt;
    // fôlego de herói: longe da briga, o corpo se refaz
    if (this.hurtT > 4 && !this.kit) {
      this.vigor = Math.min(this.maxVigor, this.vigor + this.maxVigor * 0.04 * dt);
      this.body.heal(dt, 22);
      this.body.blood = Math.min(1, this.body.blood + dt * 0.05);
    }
    this.body.blood = Math.max(0.3, this.body.blood);
    if (this.heldBy) { this.heldUpdate(dt); return; }
    if (this.caught) { this.caughtUpdate(dt); return; }
    if (this.fin) { this.finUpdate(dt); return; }
    if (this.in.fin && this.meter >= 1 && !this.launched && this.stun <= 0) this.startFin();
    if (this.kit) { this.flying = true; this.launched = false; }
    const free = !this.launched && this.stun <= 0;
    this.grabLogic(free);
    // ---- voo, pulo ----
    if (free) {
      if (d.fly && !this.kit && (I.fly || (I.jump && !this.grounded))) { this.flying = !this.flying || I.jump; if (this.flying) this.vel.y = Math.max(this.vel.y, 4); }
      else if (I.jump && this.grounded) { this.vel.y = d.jump; this.grounded = false; }
      if (this.flying && I.down && this.grounded && !this.kit) this.flying = false;
    }
    // ---- vontade de andar ----
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const busy = this.stompT >= 0 || this.throwT >= 0 || (this.clapT >= 0 && this.clapT < 0.6);
    const mx = free && !busy ? I.mx : 0, mz = free && !busy ? I.mz : 0;
    const v = this.vel;
    if (this.launched) {
      this.launchT += dt;
      v.y -= 32 * dt;
      v.multiplyScalar(Math.exp(-dt * 0.35));
      const s = v.length();
      if ((this.grounded && s < 14) || (this.launchT > 0.7 && s < 16) || this.launchT > 3) {
        this.launched = false;
        if (d.fly && !this.grounded) this.flying = true;
      }
    } else if (this.dashT >= 0) {
      this.dashUpdate(dt);
    } else if (this.flying) {
      const boost = I.boost && (mz > 0 || mx !== 0);
      const spd = boost ? d.boost : d.flySpd;
      const ad = this.aimDir(_v);
      const fx = ad.x * mz + cy * mx, fy = ad.y * mz + (I.up ? 1 : 0) - (I.down ? 1 : 0), fz = ad.z * mz - sy * mx;
      const l = Math.hypot(fx, fy, fz);
      _w.set(0, 0, 0);
      if (l > 0.01) _w.set(fx / l * spd, fy / l * spd, fz / l * spd);
      const acc = boost ? 2.4 : 4.5;
      v.lerp(_w, 1 - Math.exp(-acc * dt));
      if (this.grounded && v.y < 0) v.y = 0;
      const s = v.length();
      if (s > 60 && !this.boomed) { this.boomed = true; this.sonic(); }
      if (s < 45) this.boomed = false;
      if (boost && d.id === 'brasa' && Math.random() < 0.8) this.g.fx.fireTrail(this.pos.x - v.x * 0.03, this.pos.y, this.pos.z - v.z * 0.03, 1.2 + Math.random());
    } else {
      const run = I.boost && mz > 0;
      const spd = (run ? d.run : d.walk) * (this.rageT > 0 ? 1.3 : 1);
      const l = Math.hypot(mx, mz);
      const wx = l > 0 ? (-sy * mz + cy * mx) / l * spd : 0, wz = l > 0 ? (-cy * mz - sy * mx) / l * spd : 0;
      const k = this.grounded ? (run && d.id === 'corisco' ? 5 : 11) : 2;
      v.x += (wx - v.x) * (1 - Math.exp(-k * dt)); v.z += (wz - v.z) * (1 - Math.exp(-k * dt));
      v.y -= 55 * dt;
      if (d.id === 'corisco' && run && this.grounded && Math.random() < 0.5) this.a.streak(_a.set(this.pos.x, this.pos.y + 0.6, this.pos.z), _b.set(this.pos.x - v.x * 0.06, this.pos.y + 0.6 + (Math.random() - .5), this.pos.z - v.z * 0.06), 0x6fe8ff, 0.12);
    }
    // golpes e poderes
    this.punchLogic(dt, free);
    this.powers(dt, free);
    this.move(dt);
    this.landing();
    this.orient(dt);
    this.poseUpdate(dt);
    this.body.update(dt, this.g);
    this.cape?.update(this.body.pts, this.sc, this.vel, dt, this.body.group.visible);
    // passos do gigante fazem tremer
    if (this.pose.stepped && this.grounded) {
      const dd = this.a.dist(this.pos.x, this.pos.y, this.pos.z);
      if (sc > 2) { this.g.sfx.thud(0.9, dd); this.a.shake(0.18, this.pos.x, this.pos.y, this.pos.z); const f = this.pose.foot[this.pose.phase % (Math.PI * 2) < Math.PI ? 1 : 0]; this.g.fx.dust(f.x, f.y, f.z, 0.6, 0.55, 0.5, 3, 3, 5); }
      else this.g.sfx.step(1, dd, 0.6);
    }
  }

  private landing() {
    const lv = this.landV;
    if (this.leaping && (this.launched || this.flying)) this.leaping = false;
    if (this.leaping && this.grounded) {
      // salto-bomba: cai com tudo onde mirou
      this.leaping = false;
      this.impact(this.pos.x, this.feet, this.pos.z, 30, 3.4 * Math.max(1, this.sc), 'salto');
      return;
    }
    if (lv < 24 || !this.grounded) return;
    const sc = this.sc, g = this.g;
    const x = this.pos.x, y = this.feet, z = this.pos.z;
    // cratera: quem cai de muito alto (ou foi arremessado) afunda o chão
    const r = Math.min(4 + sc * 1.5, 0.6 * sc + lv * 0.035 * Math.sqrt(sc));
    const res = carve(g, x, y, z, r, { speed: 8 + lv * 0.2, noise: 0.4, pChance: 0.5, maxP: 300, dust: 14, filter: (m) => KIND[m] !== K_BEDROCK });
    g.stats.destroyed += res.count;
    g.fx.dust(x, y + 1, z, 0.65, 0.6, 0.55, 8, r, 6 + r);
    this.a.ring(x, y + 0.4, z, r * 3, 0xd8c8b0, 0.6);
    const dd = this.a.dist(x, y, z);
    g.sfx.quakeBoom(Math.min(1.2, lv / 60 * (0.6 + sc * 0.1)), dd);
    this.a.shake(Math.min(0.9, lv / 90 * (0.5 + sc * 0.15)), x, y, z);
    if (lv > 40) this.a.impact(Math.min(1.6, lv / 70 * (0.6 + sc * 0.12)), x, y, z);
    g.critters.blast(x, y, z, r * 2, lv * 0.5);
    this.pos.y -= 0.01;
    if (this.launched) this.hurtWall(res.count);
    // quem está perto voa um pouco
    if (sc > 2 || lv > 50) for (const e of this.enemies()) {
      const d = Math.hypot(e.pos.x - x, e.pos.z - z);
      if (d < r * 3 && e.grounded) this.a.hit(e, this, 4, _v.set((e.pos.x - x) / (d + 0.1), 0.8, (e.pos.z - z) / (d + 0.1)).normalize(), 18 * (1 - d / (r * 3)) + 6, 0, e.pos, 'tremor');
    }
  }

  private orient(dt: number) {
    const v = this.vel;
    if (this.launched) {
      const s = v.length();
      _v.set(v.z, 0, -v.x);
      if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
      _q.setFromAxisAngle(_v.normalize(), -Math.min(14, s * 0.12) * dt);
      this.quat.premultiply(_q);
      return;
    }
    let fy = this.yaw, tilt = 0;
    if (this.flying) {
      const s = v.length(), hs = Math.hypot(v.x, v.z);
      // o chefe paira em pé (só inclina um pouco para onde vai)
      const k = smooth(9, 26, s) * (this.punchT >= 0 || this.beam || this.charge > 0 ? 0.25 : 1) * (this.kit ? 0.12 : 1);
      if (k > 0.01) {
        const vy = Math.atan2(-v.x, -v.z);
        let dd = vy - this.yaw; while (dd > Math.PI) dd -= Math.PI * 2; while (dd < -Math.PI) dd += Math.PI * 2;
        fy = this.yaw + dd * k;
        tilt = k * (Math.atan2(v.y, Math.max(0.01, hs)) - Math.PI / 2);
      }
    }
    if (this.dashT >= 0 && this.def.id === 'corisco') fy = Math.atan2(-this.dashDir.x, -this.dashDir.z);
    this.faceYaw = angTo(this.faceYaw, fy, dt * 14);
    this.tilt += (tilt - this.tilt) * (1 - Math.exp(-dt * 7));
    // saindo do giro: endireita aos poucos
    _e.set(this.tilt, this.faceYaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    this.quat.slerp(_q, Math.min(1, dt * 12));
  }

  private poseUpdate(dt: number) {
    const v = this.vel;
    const c = Math.cos(this.faceYaw), s = Math.sin(this.faceYaw);
    const pi: PoseIn = {
      pos: this.pos, quat: this.quat, scale: this.sc, dt,
      lvx: (v.x * c - v.z * s) * (this.kit ? 0.15 : 1), lvz: (v.x * s + v.z * c) * (this.kit ? 0.15 : 1),
      grounded: this.grounded && !this.flying, fly: this.flying && !this.launched ? 1 : 0, speed: this.kit ? Math.min(3, v.length()) : v.length(),
      punchSide: this.punchSide, punchT: this.punchT, punchKind: this.punchKind, charge: this.charge,
      stomp: this.stompT, throwT: this.throwT, clap: this.clapT, beam: this.beam ? 1 : 0, tumble: this.launched ? 1 : 0,
      dash: this.dashT >= 0 && this.def.id !== 'corisco' ? 1 : 0,
      aimPitch: this.pitch, hurt: this.stun > 0 || this.heldBy ? 1 : 0,
      carry: this.held ? 2 : this.car || (this.lifted && this.rockB) ? 1 : 0,
    };
    this.pose.update(this.body, pi);
  }

  // ================= socos =================
  private punchLogic(dt: number, free: boolean) {
    const I = this.in, d = this.def;
    const pressed = I.punch && !this.wasPunch, released = !I.punch && this.wasPunch;
    this.wasPunch = I.punch;
    if (!free || this.beam || this.throwT >= 0 || this.stompT >= 0 || this.dashT >= 0) { this.charge = 0; this.holdT = 0; }
    else if (d.id === 'corisco') {
      // rajada de socos: segurar é socar sem parar
      if (I.punch && (this.punchT < 0 || this.punchT > 0.55)) this.startPunch(this.combo >= 5 ? 1 : 0);
    } else {
      if (pressed) { this.punchQ = Math.min(2, this.punchQ + 1); this.punchBuf = 0.6; }
      this.punchBuf -= dt;
      if (this.punchBuf <= 0) this.punchQ = 0;
      // encadeia: o próximo soco sai já na volta do anterior
      if (this.punchQ > 0 && (this.punchT < 0 || this.punchT > 0.45)) { this.punchQ--; this.punchBuf = 0.6; this.startPunch(this.comboT > 0 && this.combo >= 2 ? 1 : 0); this.holdT = I.punch ? this.holdT : 0; }
      if (I.punch) {
        this.holdT += dt;
        if (this.holdT > 0.3 && this.punchT < 0) this.charge = Math.min(1, this.charge + dt / 1.1);
      }
      if (released) {
        if (this.charge > 0.12) { this.chargeUsed = this.charge; this.startPunch(2); }
        this.charge = 0; this.holdT = 0;
      }
    }
    if (this.punchT < 0) return;
    const dur = d.punchDur * (this.punchKind === 2 ? 1.5 : this.punchKind === 1 ? 1.25 : 1);
    // investida até o alvo antes do impacto
    const lu = this.lunge;
    if (lu && !this.struck && this.punchT < 0.3) {
      lu.closest(this.chest, _w);
      const to = _w.sub(this.chest), dist = to.length();
      const reach = this.reach() + lu.rad;
      if (dist > reach * 0.85 && this.lungeT < (this.punchKind === 2 ? 0.6 : 0.32) && lu.alive) {
        this.lungeT += dt;
        const ls = (this.punchKind === 2 ? 70 : 42) * (this.sc > 2 ? 0.55 : 1);
        this.vel.copy(to.multiplyScalar(ls / dist));
        if (!this.def.fly) this.vel.y = Math.max(this.vel.y, -5);
        this.yaw = Math.atan2(-to.x, -to.z);
        this.punchT = Math.min(this.punchT + dt / dur * 0.3, 0.28);
        return;
      }
    }
    this.punchT += dt / dur;
    // rastro do punho no golpe
    const fist = this.pose.fist[this.punchSide];
    if (this.punchT > 0.12 && this.punchT < 0.42 && this.fistPrev.lengthSq() > 0 && this.fistPrev.distanceToSquared(fist) > 0.01)
      this.a.streak(this.fistPrev, fist, this.punchKind ? this.def.glow : 0xfff4e0, (0.12 + this.punchKind * 0.08) * Math.max(1, this.sc));
    this.fistPrev.copy(fist);
    if (!this.struck && this.punchT >= 0.3) { this.struck = true; this.strike(); }
    if (this.punchT >= 1) this.punchT = -1;
  }

  reach() { return 2.3 * Math.max(this.sc, 0.9) + 0.8; }

  private startPunch(kind: number) {
    this.punchKind = kind;
    this.punches.push(kind); if (this.punches.length > 20) this.punches.shift();
    this.punchT = 0; this.struck = false; this.lungeT = 0;
    this.punchSide = kind === 2 ? 1 : 1 - this.punchSide;
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    if (kind >= 1) this.combo = 0;
    this.comboT = 0.95;
    this.fistPrev.set(0, 0, 0);
    if (kind >= 1) this.g.sfx.whoosh();
    // alvo para a investida: o inimigo mais perto dentro do cone da mira
    const ad = this.aimDir(_b, this.chest).clone(), c = this.chest.clone();
    let best: Hero | null = null, bs = 1e9;
    const range = (kind === 2 ? 34 : 16) + 3 * this.sc;
    for (const e of this.enemies()) {
      e.closest(c, _w);
      const to = _w.sub(c), dist = to.length();
      if (dist > range + e.rad) continue;
      const dot = to.dot(ad) / Math.max(0.01, dist);
      if (dot < (dist < this.reach() * 1.5 ? -0.2 : 0.72)) continue;
      const sc = dist * (1.6 - dot);
      if (sc < bs) { bs = sc; best = e; }
    }
    this.lunge = best;
    this.g.sfx.whoosh();
  }

  private strike() {
    const kind = this.punchKind, d = this.def, sc = this.sc, g = this.g;
    const c = this.chest.clone();
    const ad = this.aimDir(_b, c).clone();
    const reach = this.reach();
    let hit: Hero | null = null, hp = new THREE.Vector3(), bd = 1e9;
    // o gigante soca de cima para baixo: vale o braço inteiro, do peito até perto dos joelhos
    const lowY = sc > 2 ? this.feet + 1.2 * sc : c.y;
    for (const e of this.enemies()) {
      e.closest(c, _w);
      const o = lowY < c.y ? _a2.set(c.x, Math.max(lowY, Math.min(c.y, _w.y)), c.z) : c;
      const to = _w.clone().sub(o), dist = to.length();
      if (dist > reach + e.rad) continue;
      if (to.dot(ad) / Math.max(0.01, dist) < -0.1) continue;
      if (dist < bd) { bd = dist; hit = e; hp.copy(_w); }
    }
    const ch = this.chargeUsed;
    const pow = [1, 1.9, 2.4 + 3 * ch][kind] * this.might;
    if (hit) {
      const dir = hp.clone().sub(c).normalize().multiplyScalar(0.5).addScaledVector(ad, 0.5);
      // no ar mirando para baixo, o gancho vira martelada: crava o outro no chão
      const hammer = kind === 1 && !this.grounded && this.pitch < -0.35;
      if (kind === 1) dir.y += hammer ? -2.2 : 0.9;
      if (kind === 2) dir.y += 0.18;
      dir.normalize();
      const dmg = [7, 13, 22 + 38 * ch][kind] * this.might;
      const kb = Math.min(160, [8, 36, 50 + 85 * ch][kind] * this.might / Math.sqrt(hit.mass));
      this.a.hit(hit, this, dmg, dir, kb, kind, hp, 'soco');
      this.a.impact([0.35, 0.8, 1.2 + ch * 0.9][kind] * Math.min(1.5, 0.75 + this.might * 0.25), hp.x, hp.y, hp.z);
      // faíscas e tremida no impacto
      g.fx.sparks(hp.x, hp.y, hp.z, 6 + kind * 8, -ad.x, -ad.y, -ad.z, 14 + kind * 8, 1);
      this.a.shake(0.06 + kind * 0.1, hp.x, hp.y, hp.z);
      this.a.ring(hp.x, hp.y, hp.z, (1.4 + kind * 1.6) * Math.sqrt(sc), kind === 2 ? 0xfff2d0 : 0xffffff, 0.22 + kind * 0.08);
      const dd = this.a.dist(hp.x, hp.y, hp.z);
      g.sfx.thud(Math.min(1.4, 0.5 + pow * 0.25), dd);
      if (kind >= 1) g.sfx.explosion(0.6 + kind * 0.5, dd + 20);
      this.a.shake(0.1 + kind * 0.18, hp.x, hp.y, hp.z);
      // o golpe para de avançar no alvo
      if (this.lunge) this.vel.multiplyScalar(0.25);
    }
    // o soco também acerta a cidade
    const fp = c.clone().addScaledVector(ad, reach * 0.85);
    // heróis do tamanho de gente batem com força de super-herói: o buraco não encolhe com eles
    const r = [1.8, 2.7, 3.6 + 3.4 * ch][kind] * (sc > 2 ? Math.pow(sc, 0.85) * 0.75 : 0.75 + 0.25 * this.might);
    if (this.anySolid(fp.x, fp.y, fp.z, r)) {
      const res = carve(g, fp.x, fp.y, fp.z, r, { speed: 8 + pow * 7, push: [ad.x * pow * 9, ad.y * pow * 9 + 2, ad.z * pow * 9], noise: 0.35, pChance: 0.6, maxP: 600, dust: 10, filter: (m) => KIND[m] !== K_BEDROCK });
      g.stats.destroyed += res.count;
      if (res.count) {
        g.sfx.hit(dominant(res), Math.min(1.4, 0.4 + res.count / 60), this.a.dist(fp.x, fp.y, fp.z));
        if (!hit) this.a.shake(Math.min(0.4, res.count / 300), fp.x, fp.y, fp.z);
      }
    }
    if (kind === 2) {
      const S = Math.max(1, sc);
      g.debris.impulse(fp.x, fp.y, fp.z, 7 + 5 * ch * S, 34 + 34 * ch);
      g.bodies.blast(fp.x, fp.y, fp.z, 5 + 4 * ch * S, 24 + 28 * ch);
      if (!hit) this.a.ring(fp.x, fp.y, fp.z, 5 + 5 * ch * S, 0xfff2d0, 0.35);
    }
  }

  // ================= levar golpe =================
  /** `visual`: herói de outro jogador; só a ferida e o empurrão (a vida é o dono quem conta) */
  takeHit(by: Hero | null, dmg: number, dir: THREE.Vector3, kb: number, kind: number, at: THREE.Vector3, how: string, visual = false) {
    if (!this.alive || this.shield > 0) return;
    // o chefe: o golpe final dos heróis não leva um terço dele de uma vez
    if (this.kit && how === 'golpe final') dmg = Math.min(dmg, this.maxVigor * 0.055);
    if (!visual) { this.vigor -= dmg * (this.rageT > 0 ? 0.6 : 1); this.hurtT = 0; }
    if (by) this.lastBy = by;
    const g = this.g, b = this.body, sc = this.sc;
    const low = this.low;
    const ko = !visual && this.vigor <= 0;
    // ferida: quanto mais cansado, mais o golpe arranca
    const energy = dmg * (0.035 + 0.55 * low * low) * (ko ? 2.2 : 1);
    const o = _a.copy(at).addScaledVector(dir, -3 * sc);
    let h = b.rayHit(o.x, o.y, o.z, dir.x, dir.y, dir.z, 7 * sc);
    if (!h) { this.closest(at, _w); _v.subVectors(_w, o).normalize(); h = b.rayHit(o.x, o.y, o.z, _v.x, _v.y, _v.z, 9 * sc); }
    const dd = this.a.dist(at.x, at.y, at.z);
    if (h && energy > 0.3 && !this.kit) {
      const res = b.shoot(h, dir.x, dir.y, dir.z, energy, 0.5 + 1.9 * low, g, 0.22, 1 + 2.2 * low, 0.5 + low);
      if (res.cells > 3) g.sfx.flesh(Math.min(1, energy / 12), dd);
      if (res.bone) g.sfx.bone(dd);
      // golpe forte num corpo moído: o membro sai inteiro
      const part = h.part;
      const limb = part !== PT.TORSO && part !== PT.PELVIS && (part !== PT.HEAD || ko);
      if (kind >= 1 && limb && (ko || low > 0.62) && Math.random() < (ko ? 0.75 : 0.22)) {
        b.rip(part, dir.x * kb * 0.5, dir.y * kb * 0.5 + 4, dir.z * kb * 0.5);
        g.sfx.bone(dd);
      }
      if (ko && kind === 2 && part === PT.TORSO) {
        // golpe final no peito: atravessa
        const h2 = b.rayHit(o.x, o.y, o.z, dir.x, dir.y, dir.z, 9 * sc);
        if (h2) b.shoot(h2, dir.x, dir.y, dir.z, 70, 3.2, g, 0.35, 4, 1.5);
      }
    }
    // agarrado: só o golpe carregado arranca das mãos de quem segura
    if (this.heldBy && !visual) {
      if (kind < 2) { kb = 0; this.stun = Math.max(this.stun, 0.2); if (!ko) return; }
      else this.letGo();
    }
    // quem leva um golpe forte solta o que estava segurando
    if (!visual && kind >= 1 && (this.held || this.car || this.lifted)) this.letGo();
    // empurrão (o gigante quase não sai do lugar, e só um golpe de verdade o atrapalha)
    const giant = sc > 2;
    if (giant && how !== 'soco') kb *= 0.3;
    if (this.kit) { kb = Math.min(kb * 0.25, 8); this.stun = 0; }
    this.vel.addScaledVector(dir, kb);
    this.vel.y += kb * 0.2;
    if (visual) { /* o resto vem do dono */ }
    else if (kb > 20 && !this.kit) { this.launched = true; this.launchT = 0; this.flying = false; this.grounded = false; }
    else if (how === 'soco curto') { /* não atordoa quem segura */ }
    else if (this.kit) { /* não atordoa */ }
    else if (!giant || kind >= 1) this.stun = Math.max(this.stun, (0.16 + kind * 0.12) * (giant ? 0.5 : 1));
    if (!visual && (kb > 10 || (kind >= 1 && !giant))) { this.punchT = -1; this.charge = 0; this.beam = false; this.clapT = -1; this.stompT = -1; this.dropRock(); }
    if (!visual && (ko || b.dead)) this.die(by);
  }

  die(by: Hero | null) {
    if (!this.alive) return;
    this.alive = false; this.deadT = 0;
    this.vigor = 0;
    this.deaths++; this.lives--;
    this.deathsBy.push((by ?? this.lastBy)?.netId ?? '');
    if (by && by !== this) by.kills++;
    this.beam = false; this.dropRock(); this.letGo();
    if (this.fin) { this.fin.tgt.caught = null; this.fin = null; }
    this.caught = null;
    this.body.kill('nocaute');
    this.ragdoll = new Ragdoll(this.body, this.pose.prev, 1 / 60);
    const v = this.vel;
    for (let k = 0; k < 16; k++) this.ragdoll.push(k, v.x * 0.8, v.y * 0.8, v.z * 0.8);
    this.a.ko(this, by ?? this.lastBy);
  }

  private deadUpdate(dt: number) {
    this.deadT += dt;
    const r = this.ragdoll;
    if (r) {
      // corpo arremessado também atravessa paredes finas
      r.step(dt, this.g.world, this.body);
      this.body.update(dt, this.g);
      this.cape?.update(this.body.pts, this.sc, this.vel, dt, this.body.group.visible);
    }
  }

  // ================= poderes =================
  private powers(dt: number, free: boolean) {
    const I = this.in, d = this.def;
    const ok = free && this.punchT < 0 && this.throwT < 0 && this.stompT < 0 && this.dashT < 0;
    // Kolapso nas mãos do jogador: os golpes saem no botão (o chefe controlado pelo jogo solta sozinho)
    if (this.kit) {
      if (!this.isPlayer || !ok) return;
      if (I.power && this.cdPower <= 0) { this.cdPower = d.power.cd; this.uses[0]++; this.kit.rain(); }
      if (I.special && this.cdSpecial <= 0) { this.cdSpecial = d.special.cd; this.uses[1]++; this.kit.wave(); }
      if (I.dash && this.cdDash <= 0) { this.cdDash = d.dash.cd; this.uses[2]++; this.kit.gravity(); }
      return;
    }
    // ---- raio dos olhos (segura) ----
    if (d.id === 'aurora') {
      const want = I.power && free && this.energy > 0.02 && this.punchT < 0;
      if (want !== this.beam) { this.beam = want; this.body.eyeGlow = want ? 4 : 0.5; this.body.parts[PT.HEAD].dirty = true; }
      if (this.beam) this.beamUpdate(dt); else this.energy = Math.min(1, this.energy + dt * 0.28);
    } else if (I.power && ok && this.cdPower <= 0) {
      this.cdPower = d.power.cd; this.uses[0]++;
      if (d.id === 'colosso') this.stompT = 0;
      else if (d.id === 'corisco') this.startDash();
      else if (d.id === 'rubro') this.leap();
      else if (d.id === 'brasa') {
        const o = _a.copy(this.pose.fist[1]);
        this.a.fireball(o, this.aimDir(_v, o).clone(), this);
        this.punchSide = 1; this.punchKind = 0; this.punchT = 0.3; this.struck = true; this.lunge = null;
      }
    }
    if (I.special && ok && this.cdSpecial <= 0) {
      this.cdSpecial = d.special.cd; this.uses[1]++;
      if (d.id === 'aurora') this.clapT = 0;
      else if (d.id === 'colosso') this.throwT = 0;
      else if (d.id === 'corisco') this.storm();
      else if (d.id === 'brasa') this.erupt();
      else if (d.id === 'rubro') this.rage();
    }
    if (I.dash && ok && (d.id === 'colosso' || d.id === 'rubro') && this.cdDash <= 0) { this.cdDash = d.dash.cd; this.uses[2]++; this.dashT = 0; this.dashDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); this.dashHit.clear(); this.g.sfx.whoosh(); }
    // ---- palma ----
    if (this.clapT >= 0) {
      const old = this.clapT;
      this.clapT += dt / 0.8;
      if (old < 0.55 && this.clapT >= 0.55) this.clap();
      if (this.clapT >= 1) this.clapT = -1;
    }
    // ---- pisão ----
    if (this.stompT >= 0) {
      const old = this.stompT;
      this.stompT += dt / 1.0;
      if (old < 0.52 && this.stompT >= 0.52) this.stomp();
      if (this.stompT >= 1) this.stompT = -1;
    }
    // ---- arremesso ----
    if (this.throwT >= 0) {
      const old = this.throwT;
      this.throwT += dt / 1.25;
      if (old < 0.22 && this.throwT >= 0.22) this.grabRock();
      if (this.rockB) this.holdRock();
      if (old < 0.6 && this.throwT >= 0.6) this.release();
      if (this.throwT >= 1) this.throwT = -1;
    }
  }

  private beamUpdate(dt: number) {
    const g = this.g;
    this.energy = Math.max(0, this.energy - dt * 0.3);
    const o = this.pose.eye;
    const dir = this.aimDir(_v, o).clone();
    const hw = raycast(g.world, o.x, o.y, o.z, dir.x, dir.y, dir.z, 300);
    let t = hw ? hw.t : 300;
    let tgt: Hero | null = null;
    for (const e of this.enemies()) {
      const h = e.body.rayHit(o.x, o.y, o.z, dir.x, dir.y, dir.z, t);
      if (h) { t = h.t; tgt = e; }
    }
    this.beamO.copy(o);
    this.beamE.copy(o).addScaledVector(dir, t);
    this.beamHero = !!tgt;
    const E = this.beamE;
    this.beamTick -= dt; this.carveTick -= dt;
    if (tgt && this.beamTick <= 0) {
      this.beamTick = 0.08;
      this.a.hit(tgt, this, 3.4, dir, 3.5, 0, E, 'raio');
      g.fx.sparks(E.x, E.y, E.z, 4, -dir.x, -dir.y, -dir.z, 10, 1);
    } else if (!tgt && hw && this.carveTick <= 0) {
      this.carveTick = 0.035;
      const res = carve(g, E.x, E.y, E.z, 1.35, { speed: 7, scorch: 220, noise: 0.3, pChance: 0.3, maxP: 24, filter: (m) => KIND[m] !== K_BEDROCK });
      g.stats.destroyed += res.count;
      if (Math.random() < 0.12) g.fire.igniteSphere(E.x, E.y, E.z, 2, 0.3, 6);
      if (Math.random() < 0.5) g.fx.sparks(E.x, E.y, E.z, 3, -dir.x, -dir.y, -dir.z, 12, 1);
    }
  }

  private sonic() {
    const p = this.pos;
    this.a.ring(p.x, p.y, p.z, 9, 0xeaf4ff, 0.45);
    this.g.sfx.cannon();
    this.a.shake(0.35, p.x, p.y, p.z);
    // a onda do estrondo estilhaça vidro em volta
    carve(this.g, p.x, p.y, p.z, 9, { filter: (m) => !!GLASSY[m], speed: 10, pChance: 0.4, quiet: true });
  }

  private clap() {
    const g = this.g, c = this.chest.clone().addScaledVector(this.aimDir(_v), 2 * this.sc);
    const R = 26;
    for (const e of this.enemies()) {
      e.closest(c, _w);
      const to = _w.clone().sub(c), d = to.length();
      if (d > R) continue;
      to.normalize(); to.y += 0.25; to.normalize();
      this.a.hit(e, this, 10 + 8 * (1 - d / R), to, 14 + 46 * (1 - d / R), 1, _w, 'estrondo');
    }
    const res = carve(g, c.x, c.y, c.z, 20, { filter: (m) => !!GLASSY[m], speed: 22, pChance: 0.6, quiet: true });
    carve(g, c.x, c.y, c.z, 3.2, { speed: 20, pChance: 0.6, noise: 0.4, filter: (m) => KIND[m] !== K_BEDROCK });
    g.stats.destroyed += res.count;
    g.debris.impulse(c.x, c.y, c.z, 22, 40);
    g.bodies.blast(c.x, c.y, c.z, 14, 30);
    g.critters.blast(c.x, c.y, c.z, 24, 30);
    this.a.ring(c.x, c.y, c.z, R, 0xeaf4ff, 0.6);
    this.a.ring(c.x, c.y, c.z, R * 0.6, 0xffffff, 0.4);
    const dd = this.a.dist(c.x, c.y, c.z);
    g.sfx.explosion(2.2, dd); g.sfx.cannon();
    this.a.shake(0.7, c.x, c.y, c.z);
    this.a.impact(1.3, c.x, c.y, c.z);
  }

  private stomp() {
    const f = this.pose.foot[1];
    this.impact(f.x, this.feet, f.z, 40, 2.2 * this.sc, 'pisão');
  }
  /** Rubro: salta alto na direção da mira e cai como bomba. */
  private leap() {
    const c = this.chest, ad = this.aimDir(_v, c).clone();
    let dist = 40;
    if (this.aimAt) dist = Math.hypot(this.aimAt.x - c.x, this.aimAt.z - c.z);
    ad.y = 0; if (ad.lengthSq() < 1e-4) ad.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); ad.normalize();
    const T = 1.65, h = clamp(dist / T, 12, 62);
    this.vel.set(ad.x * h, 45, ad.z * h);
    this.grounded = false; this.leaping = true;
    this.pos.y += 0.3;
    const g = this.g, dd = this.a.dist(this.pos.x, this.pos.y, this.pos.z);
    g.sfx.thud(1.3, dd); g.sfx.whoosh();
    this.a.ring(this.pos.x, this.feet + 0.3, this.pos.z, 7, 0xd8c8b0, 0.4);
    g.fx.dust(this.pos.x, this.feet + 0.5, this.pos.z, 0.65, 0.6, 0.55, 6, 4, 6);
  }
  /** Rubro: fúria (mais força, mais rápido, aguenta mais). */
  private rage() {
    this.rageT = 7;
    this.body.eyeGlow = 5; this.body.bandGlow = 2.5; this.body.parts[PT.HEAD].dirty = true;
    const g = this.g, dd = this.a.dist(this.pos.x, this.pos.y, this.pos.z);
    g.sfx.quakeBoom(0.8, dd); g.sfx.explosion(1.2, dd);
    this.a.ring(this.pos.x, this.pos.y, this.pos.z, 14, 0xff4a2a, 0.5);
    this.a.shake(0.5, this.pos.x, this.pos.y, this.pos.z);
    // o grito empurra quem está perto
    for (const e of this.enemies()) {
      const d = e.pos.distanceTo(this.pos);
      if (d < 14) this.a.hit(e, this, 4, _w.subVectors(e.pos, this.pos).setY(0.5).normalize(), 30 * (1 - d / 14) + 8, 1, e.pos, 'grito');
    }
  }
  /** Pancada no chão: cratera, rachaduras em volta e quem está perto voa. */
  impact(x: number, y: number, z: number, R: number, cr: number, how: string) {
    const g = this.g;
    const res = carve(g, x, y, z, cr, { speed: 16, noise: 0.45, pChance: 0.55, maxP: 500, dust: 20, filter: (m) => KIND[m] !== K_BEDROCK });
    let n = res.count;
    // rachaduras em volta
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.3, rr = 9 + Math.random() * 16;
      const cx = x + Math.cos(a) * rr, cz = z + Math.sin(a) * rr;
      n += carve(g, cx, y - 0.5, cz, 1.6 + Math.random() * 1.4, { speed: 14, noise: 0.5, pChance: 0.5, maxP: 60, filter: (m) => KIND[m] !== K_BEDROCK }).count;
    }
    g.stats.destroyed += n;
    for (const e of this.enemies()) {
      const d = Math.hypot(e.pos.x - x, e.pos.z - z), dy = e.feet - y;
      if (d > R || dy > 14) continue;
      const k = 1 - d / R;
      this.a.hit(e, this, (8 + 16 * k) * (this.rageT > 0 ? 1.5 : 1), _v.set((e.pos.x - x) / (d + 0.1) * 0.35, 1, (e.pos.z - z) / (d + 0.1) * 0.35).normalize(), 22 + 40 * k, 1, e.pos, how);
    }
    g.debris.impulse(x, y, z, R * 0.7, 26);
    g.bodies.blast(x, y, z, R * 0.5, 24);
    g.critters.blast(x, y, z, R, 30);
    this.a.ring(x, y + 0.5, z, R, 0xd8c8b0, 0.8);
    this.a.ring(x, y + 0.5, z, R * 0.5, 0xfff0d8, 0.5);
    g.fx.dust(x, y + 1, z, 0.65, 0.6, 0.55, 14, 12, 10);
    const dd = this.a.dist(x, y, z);
    g.sfx.quakeBoom(1.3, dd); g.sfx.explosion(3, dd);
    this.a.shake(1.2, x, y, z);
    this.a.impact(1.8, x, y, z);
  }

  private grabRock() {
    const g = this.g, w = g.world;
    const o = this.pose.eye, dir = this.aimDir(_v, o);
    const h = raycast(w, o.x, o.y, o.z, dir.x, dir.y, dir.z, 46);
    // sem nada na mira: arranca o chão na frente dos pés
    const p = h ? new THREE.Vector3(h.x + 0.5, h.y + 0.5, h.z + 0.5) : new THREE.Vector3(this.pos.x - Math.sin(this.yaw) * 7 * this.sc / 4, this.feet - 1, this.pos.z - Math.cos(this.yaw) * 7 * this.sc / 4);
    const R = 3.6, cells: number[] = [];
    for (let y = Math.floor(p.y - R); y <= p.y + R; y++) for (let z = Math.floor(p.z - R); z <= p.z + R; z++) for (let x = Math.floor(p.x - R); x <= p.x + R; x++) {
      if ((x + .5 - p.x) ** 2 + (y + .5 - p.y) ** 2 + (z + .5 - p.z) ** 2 > R * R) continue;
      const m = w.get(x, y, z);
      if (!m || KIND[m] === K_BEDROCK || !w.solid(x, y, z)) continue;
      cells.push(x + DZ * z + DY * y);
    }
    if (cells.length < 12) return;
    const n0 = g.bodies.list.length;
    g.bodies.fromWorld(cells, cells.length, { vx: 0, vy: 12, vz: 0, spin: 0.5 });
    if (g.bodies.list.length > n0) {
      this.rockB = g.bodies.list[g.bodies.list.length - 1];
      g.sfx.crack(1, this.a.dist(p.x, p.y, p.z));
      g.fx.dust(p.x, p.y, p.z, 0.6, 0.56, 0.5, 6, 3, 5);
    }
  }
  private holdRock() {
    const b = this.rockB;
    if (!b || !b.pos) { this.rockB = null; return; }
    const f0 = this.pose.fist[0], f1 = this.pose.fist[1];
    _w.set((f0.x + f1.x) / 2, Math.max(f0.y, f1.y) + b.radius * 0.7, (f0.z + f1.z) / 2);
    // puxa até as mãos (forte, mas sem teletransporte)
    _v.subVectors(_w, b.pos);
    b.vel.copy(_v.multiplyScalar(Math.min(60, 9 / Math.max(0.016, 1 / 60))).clampLength(0, 90));
  }
  private release() {
    const b = this.rockB;
    if (!b) return;
    const dir = this.aimDir(_v, b.pos);
    b.vel.copy(dir).multiplyScalar(85).add(_w.set(0, 5, 0));
    b.ang?.set?.((Math.random() - .5) * 4, (Math.random() - .5) * 4, (Math.random() - .5) * 4);
    this.a.rock(b, this);
    this.rockB = null;
    this.g.sfx.whoosh();
  }
  private dropRock() { this.rockB = null; this.lifted = false; if (this.throwT >= 0) this.throwT = -1; }

  // ================= golpe final =================
  private startFin() {
    const c = this.chest.clone();
    const fw = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    let best: Hero | null = null, bs = 1e9;
    for (const e of this.enemies()) {
      if (e.remote || e.caught || e.shield > 0) continue;
      e.closest(c, _w);
      const to = _w.sub(c), d = to.length();
      if (d > 32 + 4 * this.sc) continue;
      const s = d * (1.6 - to.dot(fw) / Math.max(0.1, d));   // prefere quem está na frente
      if (s < bs) { bs = s; best = e; }
    }
    if (!best) return;
    this.letGo(); best.letGo();
    if (best.fin) { best.fin.tgt.caught = null; best.fin = null; }
    this.meter = 0;
    best.caught = this; best.punchT = -1; best.charge = 0; best.beam = false; best.launched = false; best.dropRock();
    this.beam = false; this.punchT = -1; this.charge = 0; this.dashT = this.stompT = this.throwT = this.clapT = -1;
    const dir = best.pos.clone().sub(this.pos).setY(0);
    if (dir.lengthSq() < 0.01) dir.copy(fw);
    dir.normalize();
    this.fin = { t: 0, tgt: best, n: 0, done: false, dir };
    this.a.finisher?.(this, best);
    this.g.sfx.whoosh(); this.g.sfx.thunder(this.a.dist(this.pos.x, this.pos.y, this.pos.z) + 30);
  }
  /** Quem levou o golpe final fica parado no ar, só balançando com as pancadas. */
  private caughtUpdate(dt: number) {
    const by = this.caught!;
    if (!by.alive || by.fin?.tgt !== this) { this.caught = null; return; }
    this.vel.set(0, 0, 0); this.stun = Math.max(this.stun, 0.2);
    this.flying = false;
    this.orient(dt); this.poseUpdate(dt);
    this.body.update(dt, this.g);
    this.cape?.update(this.body.pts, this.sc, this.vel, dt, this.body.group.visible);
  }
  private finUpdate(dt: number) {
    const F = this.fin!, e = F.tgt, g = this.g, id = this.def.id;
    if (!e.alive) { this.fin = null; e.caught = null; return; }
    F.t += dt;
    const sc = this.sc;
    const gap = id === 'corisco' ? 0.075 : id === 'colosso' ? 0.3 : 0.2;
    const HITS0 = 0.32, FINAL = 1.75, END = 2.3;
    // onde ficar: colado na frente do alvo (Corisco dá a volta nele a cada golpe)
    const ang = id === 'corisco' ? F.n * 2.4 : 0;
    const d = new THREE.Vector3(F.dir.x * Math.cos(ang) - F.dir.z * Math.sin(ang), 0, F.dir.x * Math.sin(ang) + F.dir.z * Math.cos(ang));
    const spot = e.pos.clone().addScaledVector(d, -(this.rad + e.rad) * 0.95);
    spot.y = e.pos.y + (this.sc > 2 ? (FEET * this.sc - FEET * e.sc) * 0.6 : 0);
    if (F.t < HITS0) {
      const k = 1 - Math.exp(-dt * 14);
      const from = this.chest.clone();
      this.pos.lerp(spot, k);
      this.a.streak(from, this.chest.clone(), this.def.glow, 0.3);
    } else if (id === 'corisco') {
      const from = this.chest.clone();
      this.pos.copy(spot);
      this.a.streak(from, this.chest.clone(), 0x9af4ff, 0.22);
    } else this.pos.lerp(spot, 1 - Math.exp(-dt * 10));
    this.vel.set(0, 0, 0);
    this.yaw = this.faceYaw = Math.atan2(-d.x, -d.z);
    // sequência de golpes
    if (F.t >= HITS0 && F.t < FINAL && F.t - HITS0 >= F.n * gap) {
      F.n++;
      this.punchSide = F.n & 1; this.punchKind = F.n % 3 === 0 ? 1 : 0; this.punchT = 0; this.struck = true; this.lunge = null;
      const hp = e.chest.clone().addScaledVector(d, -e.rad * 0.6);
      this.a.hit(e, this, (id === 'corisco' ? 1.6 : 4) * this.might, d.clone(), 0, 0, hp, 'soco curto');
      g.fx.sparks(hp.x, hp.y, hp.z, 8, -d.x, -d.y, -d.z, 18, 1);
      this.a.ring(hp.x, hp.y, hp.z, 1.2 + 0.4 * sc, id === 'brasa' ? 0xff8a3a : 0xffffff, 0.15);
      g.sfx.thud(0.9, this.a.dist(hp.x, hp.y, hp.z));
      this.a.shake(0.12, hp.x, hp.y, hp.z);
      if (id === 'brasa') g.fx.fireTrail(hp.x, hp.y, hp.z, 1.5);
    }
    // golpe que encerra
    if (F.t >= FINAL && !F.done) {
      F.done = true;
      this.punchKind = 2; this.punchT = 0; this.punchSide = 1; this.struck = true;
      e.caught = null;
      const p = e.pos.clone(), hp = e.chest.clone();
      const dmg = e.maxVigor * 0.22 + 16 * this.might;
      let dir = d.clone().setY(0.35).normalize(), kb = 140;
      if (id === 'aurora') { dir = d.clone().setY(2.2).normalize(); kb = 150; this.a.ring(hp.x, hp.y, hp.z, 14, 0xfff4c0, 0.6); g.render.flash(hp.x, hp.y, hp.z, 700, 0.5); }
      else if (id === 'colosso' || id === 'rubro' || id === 'kolapso') {
        dir = d.clone().setY(-1.5).normalize(); kb = 110;
        this.impact(p.x, e.feet, p.z, 30 + 8 * sc, 6 + sc * 1.5, 'golpe final');
      } else if (id === 'corisco') { this.a.bolt(p.x, p.z, this); dir = d.clone().setY(0.6).normalize(); kb = 160; }
      else if (id === 'brasa') {
        const sh = this.shield; this.shield = 9;
        const res = carve(g, hp.x, hp.y, hp.z, 6, { speed: 30, scorch: 230, noise: 0.35, pChance: 0.6, maxP: 500, dust: 10, filter: (m) => KIND[m] !== K_BEDROCK });
        g.stats.destroyed += res.count;
        g.fx.explosion(hp.x, hp.y, hp.z, 8); g.fire.igniteSphere(hp.x, hp.y, hp.z, 12, 0.35, 160);
        g.render.flash(hp.x, hp.y, hp.z, 1000, 0.7);
        this.a.ring(hp.x, hp.y, hp.z, 22, 0xff8a3a, 0.7);
        this.shield = sh;
      }
      this.a.hit(e, this, dmg, dir, kb, 2, hp, 'golpe final');
      this.a.ring(hp.x, hp.y, hp.z, 6 * Math.max(1, sc * 0.6), 0xffffff, 0.35);
      g.sfx.explosion(2.5, this.a.dist(hp.x, hp.y, hp.z));
      this.a.shake(1.2, hp.x, hp.y, hp.z);
      this.a.impact(2.2, hp.x, hp.y, hp.z);
      this.a.hitStop(0.45);
    }
    if (F.t >= END) { this.fin = null; this.shield = Math.max(this.shield, 0.3); }
    if (this.punchT >= 0) { this.punchT += dt / 0.22; if (this.punchT >= 1) this.punchT = -1; }
    this.orient(dt); this.poseUpdate(dt);
    this.body.update(dt, g);
    this.cape?.update(this.body.pts, sc, this.vel, dt, this.body.group.visible);
  }

  // ================= agarrar =================
  /** Solta tudo (sem arremessar). */
  letGo() {
    const h = this.held;
    if (h) { h.heldBy = null; h.stun = Math.max(h.stun, 0.3); this.held = null; }
    if (this.heldBy) { if (this.heldBy.held === this) this.heldBy.held = null; this.heldBy = null; }
    this.car = null;
    if (this.lifted) { this.rockB = null; this.lifted = false; }
  }
  private grabLogic(free: boolean) {
    if (this.held && (!this.held.alive || this.held.heldBy !== this)) this.held = null;
    if (this.car?.dead) this.car = null;
    if (this.lifted && !this.rockB) this.lifted = false;
    if (this.car) this.holdCar();
    if (this.lifted && this.rockB) this.holdRock();
    if (this.held) this.carryHero();
    if (!this.in.grab || !free || this.punchT >= 0 || this.throwT >= 0 || this.stompT >= 0 || this.dashT >= 0) return;
    if (this.held || this.car || this.lifted) { this.throwHeld(); return; }
    const c = this.chest.clone(), ad = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    // 1) o inimigo ao alcance (o gigante só um gigante segura)
    let best: Hero | null = null, bd = 1e9;
    for (const e of this.enemies()) {
      if (e.remote || e.heldBy || e.shield > 0 || e.kit || (e.sc > 2 && this.sc <= 2)) continue;
      e.closest(c, _w);
      const d = _w.distanceTo(c);
      // de costas também vale, desde que bem perto
      if (d > this.reach() + e.rad + 0.8 || (_w.sub(c).dot(ad) < -0.2 * d && d > this.reach() * 0.8)) continue;
      if (d < bd) { bd = d; best = e; }
    }
    if (best) {
      this.held = best; best.heldBy = this; best.gripT = 0; best.escape = 0;
      best.punchT = -1; best.charge = 0; best.beam = false; best.launched = false; best.dropRock(); best.letGoOwn();
      this.g.sfx.thud(0.8, this.a.dist(c.x, c.y, c.z));
      this.a.ring(_w.x, _w.y, _w.z, 1.5, 0xffffff, 0.2);
      return;
    }
    // 2) um carro por perto
    const V = this.g.vehicles;
    let car: Car | null = null; bd = 1e9;
    for (const k of V.list) {
      if (k.dead || k.m.mount) continue;
      const d = k.pos.distanceTo(c) - k.radius;
      if (d < Math.max(2.6, this.reach() * 0.9) && d < bd) { bd = d; car = k; }
    }
    if (car) { this.car = car; V.grab(car); this.g.sfx.crack(0.7, this.a.dist(c.x, c.y, c.z)); return; }
    // 3) arranca um pedaço do que estiver na frente
    this.grabRock();
    if (this.rockB) this.lifted = true;
  }
  /** Solta só o que estava nas próprias mãos (quando é agarrado). */
  letGoOwn() { if (this.held) { this.held.heldBy = null; this.held = null; } this.car = null; if (this.lifted) { this.rockB = null; this.lifted = false; } }
  private overhead(out: THREE.Vector3, lift: number) {
    const f0 = this.pose.fist[0], f1 = this.pose.fist[1];
    return out.set((f0.x + f1.x) / 2, Math.max(f0.y, f1.y) + lift, (f0.z + f1.z) / 2);
  }
  private holdCar() {
    const car = this.car!;
    this.overhead(_w, car.half.y * 0.9);
    _v.subVectors(_w, car.pos);
    car.vel.copy(_v.multiplyScalar(14).clampLength(0, 120)).add(this.vel);
    car.ang.multiplyScalar(0.6);
    car.ang.y += (this.yaw - Math.atan2(-car.quat.y, car.quat.w) * 2) * 0.02;
    car.still = 0;
  }
  /** Leva o agarrado na frente do peito (e voando, ele vai abrindo caminho no que bater). */
  private carryHero() {
    const e = this.held!;
    const cp = this.flying ? Math.cos(this.pitch) : 1;
    const fwd = new THREE.Vector3(-Math.sin(this.yaw) * cp, this.flying ? Math.sin(this.pitch) : 0, -Math.cos(this.yaw) * cp);
    e.pos.copy(this.chest).addScaledVector(fwd, this.rad + e.rad * 0.9);
    if (!this.flying) e.pos.y = Math.max(e.pos.y, this.feet + FEET * e.sc);
    e.vel.copy(this.vel);
    e.faceYaw = e.yaw = this.yaw + Math.PI;
    const sp = this.vel.length();
    if (sp > 14) {
      const before = e.plowed;
      e.plow(sp);
      const n = e.plowed - before;
      // o freio da parede vale para os dois
      if (n > 0) this.vel.copy(e.vel);
      // jogado contra a parede: dói
      if (n > 0 && !e.remote) {
        e.vigor -= Math.min(6, n * 0.03) * this.might; e.hurtT = 0;
        if (n > 25) { this.a.shake(Math.min(0.6, n / 250), e.pos.x, e.pos.y, e.pos.z); this.g.fx.sparks(e.pos.x, e.pos.y, e.pos.z, 8, -fwd.x, -fwd.y, -fwd.z, 16, 1); }
        if (e.vigor <= 0) { this.held = null; e.heldBy = null; e.die(this); }
      }
    }
  }
  /** Enquanto agarrado: vai junto e pode se soltar apertando soco várias vezes. */
  private heldUpdate(dt: number) {
    const by = this.heldBy!;
    this.gripT += dt;
    const p = this.in.punch;
    const jab = (p && !this.wasPunchHeld) || (!this.isPlayer && Math.random() < dt * 2.2);
    if (p && !this.wasPunchHeld) this.escape += 0.17;
    if (!this.isPlayer) this.escape += dt * 0.38;
    // agarrado, ainda dá soco curto na cara de quem segura (a briga continua no ar)
    if (jab && by.alive) {
      const hp = by.chest.clone().lerp(this.chest, 0.35);
      const dir = _v.subVectors(by.pos, this.pos).normalize();
      this.punchSide = 1 - this.punchSide; this.punchKind = 0; this.punchT = 0.2; this.struck = true;
      this.a.hit(by, this, 4 * this.might, dir.clone(), 0, 0, hp, 'soco curto');
      this.g.fx.sparks(hp.x, hp.y, hp.z, 6, -dir.x, -dir.y, -dir.z, 12, 1);
      this.g.sfx.thud(0.7, this.a.dist(hp.x, hp.y, hp.z));
      this.a.shake(0.08, hp.x, hp.y, hp.z);
    }
    if (this.punchT >= 0) { this.punchT += dt / 0.3; if (this.punchT >= 1) this.punchT = -1; }
    this.wasPunchHeld = p;
    if (!by.alive || by.held !== this || this.gripT > 3.2 || this.escape >= 1) {
      this.heldBy = null; if (by.held === this) by.held = null;
      // se solta empurrando
      _v.subVectors(this.pos, by.pos).setY(0).normalize();
      this.vel.addScaledVector(_v, 18); this.vel.y += 6;
      by.stun = Math.max(by.stun, 0.35);
      this.shield = Math.max(this.shield, 0.4);
    } else this.stun = Math.max(this.stun, 0.1);
    this.flying = false; this.grounded = false;
    this.orient(dt);
    this.poseUpdate(dt);
    this.body.update(dt, this.g);
    this.cape?.update(this.body.pts, this.sc, this.vel, dt, this.body.group.visible);
  }
  private throwHeld() {
    const ad = this.aimDir(_v, this.chest).clone();
    ad.y += 0.12; ad.normalize();
    this.punchSide = 1; this.punchKind = 2; this.punchT = 0.3; this.struck = true; this.lunge = null;
    const dd = this.a.dist(this.pos.x, this.pos.y, this.pos.z);
    this.g.sfx.whoosh();
    if (this.held) {
      const e = this.held; this.held = null; e.heldBy = null;
      e.shield = 0;
      const kb = Math.min(150, (70 + 40 * this.might) / Math.sqrt(Math.max(0.3, e.mass) / Math.max(0.3, this.mass * 0.6)));
      this.a.hit(e, this, 12 * this.might, ad, Math.max(60, kb), 2, e.chest.clone(), 'arremesso');
      this.a.shake(0.3, e.pos.x, e.pos.y, e.pos.z);
    } else if (this.car) {
      const car = this.car; this.car = null;
      car.vel.copy(ad).multiplyScalar(70 + 25 * this.might).add(this.vel);
      car.ang.set((Math.random() - .5) * 5, (Math.random() - .5) * 3, (Math.random() - .5) * 5);
      this.a.thrown(car, this);
    } else if (this.rockB) {
      this.release(); this.lifted = false;
    }
    this.g.sfx.thud(0.6, dd);
  }

  private startDash() {
    const ad = this.aimDir(_v, this.chest);
    this.dashDir.set(ad.x, clamp(ad.y, -0.45, 0.45), ad.z).normalize();
    this.dashT = 0; this.dashHit.clear();
    this.g.sfx.thunder(this.a.dist(this.pos.x, this.pos.y, this.pos.z) + 40);
  }
  private dashUpdate(dt: number) {
    const corisco = this.def.id === 'corisco', big = this.def.id === 'colosso';
    const dur = corisco ? 0.26 : big ? 1.15 : 0.8, spd = corisco ? 190 : big ? 34 : 56;
    const from = this.chest.clone();
    this.dashT += dt;
    this.vel.copy(this.dashDir).multiplyScalar(spd);
    if (!corisco) this.vel.y = -8;
    // quem estiver no caminho
    for (const e of this.enemies()) {
      if (this.dashHit.has(e.id)) continue;
      e.closest(from, _w);
      if (_w.distanceTo(from) > (corisco ? 3.2 + spd * dt : this.reach() + e.rad)) continue;
      this.dashHit.add(e.id);
      const dir = this.dashDir.clone(); dir.y += 0.35; dir.normalize();
      this.a.hit(e, this, corisco ? 15 : 24, dir, corisco ? 46 : Math.min(120, 70 / Math.sqrt(e.mass) * 3), 2, _w.clone(), corisco ? 'rajada' : 'investida');
      this.a.impact(1.1, _w.x, _w.y, _w.z);
      this.a.ring(_w.x, _w.y, _w.z, 4, corisco ? 0x9af4ff : 0xfff0d8, 0.3);
    }
    if (corisco) this.a.streak(from, _a.copy(from).addScaledVector(this.dashDir, -spd * dt * 1.4), 0x9af4ff, 0.35);
    if (this.dashT >= dur) { this.dashT = -1; this.vel.multiplyScalar(corisco ? 0.12 : 0.3); }
  }

  private storm() {
    const g = this.g, o = this.pose.eye, dir = this.aimDir(_v, o);
    const h = raycast(g.world, o.x, o.y, o.z, dir.x, dir.y, dir.z, 160);
    const p = h ? _w.set(h.x, h.y, h.z) : _w.copy(o).addScaledVector(dir, 60);
    // o primeiro raio procura um inimigo perto da mira
    let first: Hero | null = null, bd = 18;
    for (const e of this.enemies()) { const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z); if (d < bd) { bd = d; first = e; } }
    const px = p.x, pz = p.z;
    for (let i = 0; i < 6; i++) {
      setTimeout(() => {
        if (!this.a.heroes.includes(this)) return;
        const tgt = i === 0 && first ? first : i % 2 === 1 ? this.enemies().find((e) => Math.hypot(e.pos.x - px, e.pos.z - pz) < 26) ?? null : null;
        const x = tgt ? tgt.pos.x + (Math.random() - .5) * 2 : px + (Math.random() - .5) * 18, z = tgt ? tgt.pos.z + (Math.random() - .5) * 2 : pz + (Math.random() - .5) * 18;
        this.a.bolt(x, z, this);
      }, i * 190);
    }
  }

  private erupt() {
    const g = this.g, p = this.pos.clone();
    const R = 18;
    for (const e of this.enemies()) {
      e.closest(p, _w);
      const to = _w.clone().sub(p), d = to.length();
      if (d > R) continue;
      to.normalize(); to.y += 0.4; to.normalize();
      this.a.hit(e, this, 12 + 18 * (1 - d / R), to, 20 + 40 * (1 - d / R), 1, _w, 'erupção');
    }
    const sh = this.shield; this.shield = 1;
    const res = carve(g, p.x, p.y, p.z, 5, { speed: 30, scorch: 230, noise: 0.35, pChance: 0.6, maxP: 400, dust: 10, filter: (m) => KIND[m] !== K_BEDROCK });
    g.stats.destroyed += res.count;
    g.fx.explosion(p.x, p.y, p.z, 6);
    g.fire.igniteSphere(p.x, p.y, p.z, 12, 0.35, 160);
    g.render.flash(p.x, p.y + 2, p.z, 900, 0.6);
    g.debris.impulse(p.x, p.y, p.z, 16, 40);
    g.bodies.blast(p.x, p.y, p.z, 10, 30);
    this.a.ring(p.x, p.y, p.z, R, 0xff8a3a, 0.6);
    g.sfx.explosion(3.5, this.a.dist(p.x, p.y, p.z));
    this.a.shake(0.8, p.x, p.y, p.z);
    this.shield = sh;
  }

  dispose() {
    this.kit?.dispose();
    this.body.dispose();
    this.cape?.dispose();
  }
}
