import * as THREE from 'three';
import { GRAVITY, SX, SY, SZ, DY, DZ } from './config';
import { M, SOLID, LEAFY, KIND, HARD, GLASSY, SOUND, WATERY, K_TERRAIN, K_GRANULAR, K_BEDROCK } from './materials';
import { meshVehicle, makeVehMaterial } from './vmesh';
import { VS } from './vehmodel';
import { buildMonster } from './truckmodel';
import { U, steadyLight } from './render';
import type { Game } from './game';
import type { Controls } from './controls';

/**
 * Caminhãozinho-monstro: rodas enormes, carinha no para-brisa e para-choque que derruba
 * o que estiver na frente (quanto mais rápido, mais coisa ele atravessa).
 */

const S = 0.34;          // tamanho de um voxel do modelo
const WX = 9.5 * S, WZ = 8 * S, WR = 5 * S; // rodas: posição lateral, frente/trás, raio
const HALF_W = 11.5 * S, HALF_L = 13 * S, HEIGHT = 19 * S;

const PAINT_RED = 0xd3242c;
/** voxel do modelo (comprimento x, altura y, largura z) -> espaço do caminhão (x lateral, y, z para a frente) */
function toLocal(m: { cx: number; cz: number }, p: [number, number, number], out: THREE.Vector3) {
  return out.set(-(p[2] - m.cz) * VS, p[1] * VS, (p[0] - m.cx) * VS);
}

const _dir = new THREE.Vector3();
const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _t = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);

export class Truck {
  group = new THREE.Group();
  tilt = new THREE.Group();
  wheels: THREE.Mesh[] = [];
  /** voxel fino, o mesmo material dos carros (pintura vermelha no uniforme) */
  matV = makeVehMaterial(false, PAINT_RED);
  matG = makeVehMaterial(true);
  lamp: THREE.SpotLight;
  /** faróis e barra de luz no espaço do caminhão (fachos na neblina) */
  private heads: THREE.Vector3[] = [];
  private bar = new THREE.Vector3();
  private built = false;
  on = false; driving = false;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  heading = 0; speed = 0; vy = 0; air = false; airT = 0;
  scale = 1; steer = 0; wheelRot = 0; pitch = 0; roll = 0;
  home = new THREE.Vector3();
  honkT = 0; bumpT = 0; dustT = 0;
  smashed = 0;
  throttle = 0;

  constructor(public g: Game, public ctl: Controls) {
    this.lamp = steadyLight(new THREE.SpotLight(0xfff1cc, 0, 70, 0.6, 0.5, 1.4));
    this.lamp.position.set(0, 4.55, 4.5);
    this.lamp.target.position.set(0, 1.5, 40);
    this.tilt.add(this.lamp, this.lamp.target);
    this.group.add(this.tilt);
    this.group.visible = false;
    g.render.scene.add(this.group);
  }

  /** Monta as malhas de voxel fino na primeira vez que o caminhão aparece. */
  private build() {
    if (this.built) return;
    this.built = true;
    const mon = buildMonster(PAINT_RED);
    const fix = (geo: THREE.BufferGeometry) => { geo.translate(-mon.cx * VS, 0, -mon.cz * VS); geo.rotateY(-Math.PI / 2); return geo; };
    const [go, gg] = meshVehicle(mon.body);
    const body = new THREE.Mesh(fix(go), this.matV);
    body.castShadow = true; body.receiveShadow = true;
    const glass = new THREE.Mesh(fix(gg), this.matG);
    glass.renderOrder = 2;
    this.tilt.add(body, glass);
    const [wo] = meshVehicle(mon.wheel);
    wo.translate(-mon.wheel.nx / 2 * VS, -mon.wheel.ny / 2 * VS, -mon.wheel.nz / 2 * VS);
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const w = new THREE.Mesh(wo, this.matV);
      w.position.set(x * WX, WR, z * WZ);
      w.castShadow = true; w.receiveShadow = true;
      if (x < 0) w.rotation.y = Math.PI;
      w.rotation.order = 'YXZ';
      this.tilt.add(w); this.wheels.push(w);
    }
    this.heads = mon.heads.map((h) => toLocal(mon, h, new THREE.Vector3()));
    toLocal(mon, mon.bar, this.bar);
    const mid = this.heads[0].clone().add(this.heads[1]).multiplyScalar(0.5);
    this.lamp.position.copy(mid);
    this.lamp.target.position.set(mid.x, mid.y - 3, mid.z + 40);
  }

  get forward() { return _f.set(-Math.sin(this.heading), 0, -Math.cos(this.heading)); }

  /** Põe o caminhão no ponto (virado para onde a câmera olha) e entra nele. */
  place(x: number, y: number, z: number, heading: number) {
    this.build();
    this.on = true;
    this.pos.set(x, y, z);
    this.home.copy(this.pos);
    this.heading = heading; this.speed = 0; this.vy = 0; this.air = true; this.airT = 0;
    this.group.visible = true;
    this.g.fx.poof(x, y + 2, z);
  }

  enter() {
    if (!this.on) return;
    this.driving = true;
    this.ctl.follow = true;
    this.ctl.yaw = this.heading;
    this.ctl.pitch = -0.28;
  }

  exit() {
    if (!this.driving) return;
    this.driving = false;
    this.ctl.follow = false;
    this.throttle = 0;
    this.g.sfx.engine(false);
  }

  remove() {
    this.exit();
    this.on = false;
    this.group.visible = false;
    this.lamp.intensity = 0;
  }

  honk() {
    if (this.honkT > 0) return;
    this.honkT = 0.45;
    this.g.sfx.honk();
    const f = this.forward;
    this.g.critters.scare(this.pos.x + f.x * 8, this.pos.y, this.pos.z + f.z * 8, 30, 2.5);
  }

  jump() {
    if (this.air || !this.on) return;
    this.vy = 21 * Math.sqrt(this.scale);
    this.air = true;
    this.g.sfx.whoosh();
  }

  /** Altura do chão alcançável (até um degrau acima de y). */
  private ground(x: number, z: number, y: number) {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= SX || iz >= SZ) return NaN;
    const mat = this.g.world.mat;
    const top = Math.min(SY - 1, Math.floor(y)), bot = Math.max(0, Math.floor(y - 24));
    for (let yy = top; yy >= bot; yy--) {
      const m = mat[ix + DZ * iz + DY * yy];
      if (!m) continue;
      if (WATERY[m] || (SOLID[m] && !LEAFY[m])) return yy + 1;
    }
    return NaN;
  }

  private breakSpeed(m: number) {
    if (KIND[m] === K_BEDROCK) return 1e9;
    if (LEAFY[m] || GLASSY[m] || HARD[m] <= 0.12) return 2;
    if (KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR) return 20;
    return 6 + HARD[m] * 8;
  }

  /**
   * Para-choque: tudo o que estiver na faixa da frente (acima do degrau que as rodas sobem)
   * e for fraco o bastante para a velocidade, voa longe. Devolve true se bateu em algo duro.
   */
  private plow(px: number, pz: number, dir: number, h: number): boolean {
    const g = this.g, w = g.world, mat = w.mat;
    const s = this.scale, sp = Math.abs(this.speed);
    const f = this.forward, rx = -f.z, rz = f.x;
    const y0 = this.pos.y + 1.7 * s, y1 = this.pos.y + HEIGHT * s * 0.92;
    const d0 = HALF_L * s, d1 = d0 + Math.max(0.9, sp * h + 0.6);
    const cells = new Set<number>();
    const hw = HALF_W * s - 0.3;
    for (let d = d0; d <= d1; d += 0.7) for (let l = -hw; l <= hw; l += 0.7) for (let y = y0; y <= y1; y += 0.8) {
      const x = Math.floor(px + f.x * d * dir + rx * l), z = Math.floor(pz + f.z * d * dir + rz * l), yy = Math.floor(y);
      if (x < 0 || z < 0 || x >= SX || z >= SZ || yy < 0 || yy >= SY) continue;
      const i = x + DZ * z + DY * yy;
      const m = mat[i];
      if (!m || WATERY[m] || m === M.VEH) continue; // carro: quem cuida é o ram() (empurra e amassa)
      cells.add(i);
    }
    if (g.vehicles.any && sp > 1) {
      const fx = px + f.x * d0 * dir, fz = pz + f.z * d0 * dir;
      if (g.vehicles.ram(fx, (y0 + y1) / 2, fz, f.x * dir * sp, 0, f.z * dir * sp, hw + 0.9, 70 * s * s * s)) {
        this.speed *= 0.8;
        g.render.shake = Math.max(g.render.shake, Math.min(0.5, sp * 0.02));
        g.stats.trucked += 40;
      }
    }
    if (!cells.size) return false;
    let hard = 0, cost = 0;
    const take: number[] = [];
    for (const i of cells) {
      const m = mat[i];
      if (sp > this.breakSpeed(m)) { take.push(i); cost += LEAFY[m] ? 0.5 : 3 + HARD[m] * 34 * ((KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR) ? 1.6 : 1); }
      else if (!LEAFY[m]) hard++;
    }
    // folhinha e flor não seguram ninguém
    if (hard > 1) {
      if (sp > 4) {
        g.sfx.thud(Math.min(1, sp / 25), 0);
        g.render.shake = Math.max(g.render.shake, Math.min(0.5, sp * 0.02));
        // mesmo batendo, amassa o que é fraquinho
        this.smash(take, dir);
      }
      this.speed = -this.speed * 0.25;
      return true;
    }
    if (take.length) {
      this.smash(take, dir);
      const mass = 70 * s * s * s;
      const v2 = Math.max(0, this.speed * this.speed - 2 * cost / mass);
      this.speed = Math.sign(this.speed) * Math.sqrt(v2);
    }
    return false;
  }

  /** Arranca os voxels e joga os cacos para frente. */
  private smash(cells: number[], dir: number) {
    if (!cells.length) return;
    const g = this.g, w = g.world, mat = w.mat;
    const f = this.forward, sp = Math.abs(this.speed);
    const sounds = new Float32Array(8);
    const pChance = Math.min(1, (g.debris.free - 400) / Math.max(1, cells.length));
    for (const i of cells) {
      const m = mat[i], t = w.tint[i];
      const x = i % SX, y = (i / DY) | 0, z = ((i / SX) | 0) % SZ;
      w.set(x, y, z, 0);
      sounds[SOUND[m]]++;
      if (Math.random() < pChance)
        g.debris.spawn(x + .5, y + .5, z + .5,
          f.x * dir * sp * (0.6 + Math.random() * 0.6) + (Math.random() - .5) * 8, 3 + Math.random() * 6 + sp * 0.15,
          f.z * dir * sp * (0.6 + Math.random() * 0.6) + (Math.random() - .5) * 8,
          m, t, (LEAFY[m] ? 0.45 : 0.6) + Math.random() * 0.35, 0, x, y, z);
    }
    g.stats.destroyed += cells.length;
    this.smashed += cells.length;
    g.stats.trucked += cells.length;
    if (this.smashed >= 500) g.ach.unlock('trator');
    let best = 0; for (let k = 1; k < 7; k++) if (sounds[k] > sounds[best]) best = k;
    if (this.bumpT <= 0) {
      this.bumpT = 0.07;
      g.sfx.hit(best, Math.min(1.2, 0.3 + cells.length / 40), 4);
    }
    g.critters.blast(this.pos.x + f.x * dir * HALF_L * this.scale, this.pos.y + 2, this.pos.z + f.z * dir * HALF_L * this.scale, 3 * this.scale, sp);
  }

  /** Caiu de alto em cima de algo: amassa o que estiver embaixo (telhado, carro, caixote...). */
  private crush(power: number) {
    const g = this.g, w = g.world, mat = w.mat, s = this.scale;
    const take: number[] = [];
    const cx = this.pos.x, cz = this.pos.z, yb = Math.floor(this.pos.y);
    const r = HALF_W * s;
    const depth = Math.min(7, 1 + Math.floor(power / 8));
    for (let y = yb - depth; y <= yb + 1; y++) for (let z = Math.floor(cz - r); z <= cz + r; z++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if (x < 0 || z < 0 || x >= SX || z >= SZ || y < 0 || y >= SY) continue;
      if ((x + .5 - cx) ** 2 + (z + .5 - cz) ** 2 > r * r) continue;
      const i = x + DZ * z + DY * y, m = mat[i];
      if (!m || WATERY[m] || m === M.VEH || KIND[m] === K_TERRAIN || KIND[m] === K_GRANULAR || KIND[m] === K_BEDROCK) continue;
      take.push(i);
    }
    // caiu em cima de um carro: amassa o teto
    if (g.vehicles.any) g.vehicles.hit(cx, yb - 0.5, cz, Math.min(3, r), Math.min(20, power * 0.5), false, undefined, [0, -power * 0.5, 0]);
    if (take.length) {
      const sp0 = this.speed; this.speed = power * 0.4;
      this.smash(take, 1);
      this.speed = sp0;
    }
  }

  update(dt: number) {
    const g = this.g;
    this.honkT -= dt; this.bumpT -= dt;
    if (!this.on) return;
    const s = this.scale;
    const k = this.ctl.keys;
    // controles
    let thr = 0, st = 0, turbo = false;
    if (this.driving && this.ctl.enabled) {
      thr = ((k.has('KeyW') || k.has('ArrowUp')) ? 1 : 0) - ((k.has('KeyS') || k.has('ArrowDown')) ? 1 : 0) - (this.ctl.stick.y || this.ctl.padMove.y);
      st = ((k.has('KeyA') || k.has('ArrowLeft')) ? 1 : 0) - ((k.has('KeyD') || k.has('ArrowRight')) ? 1 : 0) - (this.ctl.stick.x || this.ctl.padMove.x);
      turbo = k.has('ShiftLeft') || k.has('ShiftRight') || this.ctl.stick.length() > 0.95;
      if (k.has('Space')) this.jump();
      thr = Math.max(-1, Math.min(1, thr)); st = Math.max(-1, Math.min(1, st));
    }
    this.throttle = thr;
    const max = (turbo ? 46 : 30) * Math.sqrt(s);
    if (dt > 0) {
      if (!this.air) {
        if (thr !== 0) {
          if (thr * this.speed >= 0) this.speed += thr * (turbo ? 44 : 32) * dt;
          else this.speed += thr * 70 * dt; // freio
        } else this.speed *= Math.exp(-dt * 1.3);
        if (Math.abs(this.speed) > max) this.speed *= Math.exp(-dt * 3);
        if (thr < 0 && this.speed < -max * 0.5) this.speed = -max * 0.5;
      }
      this.steer += (st - this.steer) * Math.min(1, dt * 7);
      const grip = this.air ? 0.35 : 1;
      // dá para manobrar devagarinho mesmo encostado em algo
      const turn = Math.min(1, (Math.abs(this.speed) + Math.abs(thr) * 3) / 9);
      this.heading += this.steer * 1.9 * turn * (this.speed < -0.5 ? -1 : 1) * grip * dt;
    }
    // anda (com o para-choque testando o caminho)
    const f = this.forward;
    const dir = Math.sign(this.speed) || 1;
    const steps = Math.max(1, Math.ceil(Math.abs(this.speed) * dt / 0.45));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const nx = this.pos.x + f.x * this.speed * h, nz = this.pos.z + f.z * this.speed * h;
      if (Math.abs(this.speed) > 0.3 && this.plow(nx, nz, dir, h)) break;
      this.pos.x = nx; this.pos.z = nz;
    }
    // chão sob as quatro rodas
    const hd = this.heading + Math.PI;
    const gs: number[] = [];
    const up = this.pos.y + 1.9 * s;
    let gMax = -Infinity, gSum = 0, gN = 0, wet = false;
    for (const [lx, lz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      _v.set(lx * WX * s, 0, lz * WZ * s).applyAxisAngle(_Y, hd);
      const gy = this.ground(this.pos.x + _v.x, this.pos.z + _v.z, up);
      if (!isNaN(gy)) {
        const ix = Math.floor(this.pos.x + _v.x), iz = Math.floor(this.pos.z + _v.z);
        if (g.world.get(ix, gy - 1, iz) === M.WATER) wet = true;
      }
      gs.push(gy);
      if (!isNaN(gy)) { gMax = Math.max(gMax, gy); gSum += gy; gN++; }
    }
    const gy = gN ? (gMax + gSum / gN) / 2 : -Infinity;
    const prevY = this.pos.y;
    if (this.air || this.pos.y > gy + 0.25) {
      if (!this.air) { this.air = true; this.airT = 0; }
      this.vy -= GRAVITY * 0.9 * dt;
      this.pos.y += this.vy * dt;
      this.airT += dt;
      if (this.airT > 2.2) g.ach.unlock('rampa');
      if (this.driving && this.airT > g.stats.airMax) g.stats.airMax = this.airT;
      if (this.pos.y <= gy) {
        // pousou
        const impact = -this.vy;
        this.pos.y = gy; this.air = false;
        if (impact > 15) {
          this.crush(impact);
          g.sfx.thud(Math.min(1.2, impact / 30), 0);
          g.render.shake = Math.max(g.render.shake, Math.min(0.8, impact * 0.025));
          g.fx.dust(this.pos.x, this.pos.y + 0.5, this.pos.z, 0.82, 0.76, 0.68, 8, 5 * s, 4);
          g.debris.impulse(this.pos.x, this.pos.y, this.pos.z, 8 * s, impact * 0.5);
          g.critters.blast(this.pos.x, this.pos.y + 1, this.pos.z, 6 * s, impact);
        }
        this.vy = 0;
      }
    } else {
      // encostado no chão: sobe a rampa e guarda o embalo para pular no topo
      const ny = this.pos.y + (gy - this.pos.y) * Math.min(1, dt * 18);
      this.vy = dt > 0 ? Math.min(28, Math.max(-5, (ny - prevY) / dt)) : 0;
      this.pos.y = ny;
    }
    if (wet && !this.air) {
      this.speed *= Math.exp(-dt * 0.8);
      this.dustT -= dt;
      if (this.dustT <= 0 && Math.abs(this.speed) > 3) { this.dustT = 0.06; g.fx.splash(this.pos.x - f.x * HALF_L * s, this.pos.y, this.pos.z - f.z * HALF_L * s, Math.abs(this.speed)); }
    } else if (!this.air && Math.abs(this.speed) > 14) {
      this.dustT -= dt;
      if (this.dustT <= 0) { this.dustT = 0.09; g.fx.dust(this.pos.x - f.x * HALF_L * s, this.pos.y + 0.4, this.pos.z - f.z * HALF_L * s, 0.8, 0.72, 0.6, 1, 2, 2.2); }
    }
    // inclinação pelo relevo
    if (!this.air) {
      const [fl, fr, rl, rr] = gs.map((v) => (isNaN(v) ? gy : v));
      const tp = Math.atan2((fl + fr) / 2 - (rl + rr) / 2, 2 * WZ * s);
      const tr = Math.atan2((fl + rl) / 2 - (fr + rr) / 2, 2 * WX * s);
      this.pitch += (tp - this.pitch) * Math.min(1, dt * 10);
      this.roll += (tr - this.roll) * Math.min(1, dt * 10);
    } else {
      this.pitch += (Math.max(-0.5, Math.min(0.5, this.vy * 0.02)) - this.pitch) * Math.min(1, dt * 3);
    }
    // empurra cacos e derruba bichos
    this.vel.set(f.x * this.speed, this.vy, f.z * this.speed);
    if (Math.abs(this.speed) > 4 && g.debris.n > 0) g.debris.impulse(this.pos.x + f.x * dir * HALF_L * s, this.pos.y + 1.5, this.pos.z + f.z * dir * HALF_L * s, 4 * s, Math.abs(this.speed) * 0.5);
    g.movers.push({ p: _t.set(this.pos.x, this.pos.y + 2.5 * s, this.pos.z).clone(), v: this.vel.clone(), r: 4.2 * s });
    // caiu da ilha: volta ao último lugar bom
    if (this.pos.y < -40) {
      this.pos.copy(this.home); this.speed = 0; this.vy = 0; this.air = true;
      g.fx.poof(this.pos.x, this.pos.y + 2, this.pos.z);
    }
    this.draw(dt);
    if (this.driving) {
      this.chase(dt);
      g.sfx.engine(true, Math.abs(this.speed), Math.abs(thr));
    }
  }

  private draw(dt: number) {
    const s = this.scale;
    this.group.position.copy(this.pos);
    this.group.rotation.set(0, this.heading + Math.PI, 0);
    this.group.scale.setScalar(s);
    this.tilt.rotation.set(-this.pitch, 0, this.roll, 'YXZ');
    this.wheelRot += this.speed * dt / (WR * s);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const front = i < 2, left = i % 2 === 1;
      w.rotation.y = (left ? Math.PI : 0) + (front ? this.steer * 0.45 : 0);
      w.rotation.x = left ? -this.wheelRot : this.wheelRot;
    }
    // suspensão balançando
    this.tilt.position.y = this.air ? 0 : Math.sin(this.wheelRot * 0.7) * 0.05 * Math.min(1, Math.abs(this.speed) / 10);
    const r = this.g.render, env = r.matOpaque.envMapIntensity;
    this.matV.envMapIntensity = env * 1.1; this.matG.envMapIntensity = env * 1.6;
    const k = U.uCarLights.value as number;
    this.lamp.intensity = 900 * k * s;
    // fachos na neblina: os dois faróis e a barra de luz do teto
    const vol = r.vol;
    if (vol.enabled && k > 0.02 && this.heads.length) {
      this.group.updateMatrixWorld(true);
      const mw = this.tilt.matrixWorld;
      _dir.set(0, -0.07, 1).transformDirection(mw);
      for (const h of this.heads) vol.spot(_t.copy(h).applyMatrix4(mw), _dir, 0xfff0d8, 900 * k * s, 70 * s, 0.42, 0.55);
      _dir.set(0, -0.16, 1).transformDirection(mw);
      vol.spot(_t.copy(this.bar).applyMatrix4(mw), _dir, 0xf2f5ff, 950 * k * s, 80 * s, 0.5, 0.6);
    }
  }

  /** Câmera atrás do caminhão; o mouse gira em volta e ela volta sozinha para trás dele. */
  private chase(dt: number) {
    const c = this.ctl, s = this.scale;
    if (performance.now() - c.lastLook > 900 && Math.abs(this.speed) > 3) {
      let da = this.heading - c.yaw;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      c.yaw += da * Math.min(1, dt * 2.5);
      c.pitch += (-0.3 - c.pitch) * Math.min(1, dt * 1.5);
    }
    c.pitch = Math.max(-1.1, Math.min(0.3, c.pitch));
    const fw = c.forward(_r);
    let dist = (13 + Math.abs(this.speed) * 0.1) * s;
    const tx = this.pos.x, ty = this.pos.y + 4.5 * s, tz = this.pos.z;
    // não deixa a câmera entrar no morro
    for (let t = 2; t < dist; t += 0.5) {
      if (this.g.world.solid(Math.floor(tx - fw.x * t), Math.floor(ty - fw.y * t), Math.floor(tz - fw.z * t))) { dist = Math.max(2.5, t - 0.8); break; }
    }
    c.pos.set(tx - fw.x * dist, ty - fw.y * dist + 1.2 * s, tz - fw.z * dist);
    c.update(0);
  }

  get busy() { return this.on && (Math.abs(this.speed) > 0.2 || this.air); }
}
