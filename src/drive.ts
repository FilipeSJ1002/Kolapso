// Dirigir os carros de voxel fino: suspensão em cada roda, pneu com aderência (derrapa, escorrega, capota),
// rodas que giram e esterçam, lataria que amassa nas batidas, roda que solta, motor que solta fumaça e pega fogo.
// A física do corpo (contatos com o mundo, capotar, quicar) é a mesma dos carros soltos (vehicles.ts):
// aqui só entram as forças das rodas a cada passo da simulação.
import * as THREE from 'three';
import { GRAVITY, SX, SZ, SY, DY, DZ } from './config';
import { SOLID, LEAFY, WATERY, M } from './materials';
import { VS, TIRE, TREAD, RIM, RIMD, CHROME, type VModel, type VKind } from './vehmodel';
import { meshVehicle, makeVehMaterial } from './vmesh';
import type { Car, DriveHook } from './vehicles';
import type { Game } from './game';
import type { Controls } from './controls';
import { Gearbox, engineOf, type MotorState, type EngineProf } from './engine_audio';

/** gravidade do carro dirigido (a do mundo é exagerada para os cacos; carro precisa de peso de carro) */
const G_CAR = 27;
const TRAVEL = 0.5;      // curso da suspensão (unidades do mundo)
const MU = 1.25;         // aderência do pneu no asfalto
const WHEEL_PAL = new Set([TIRE, TREAD, RIM, RIMD, CHROME]);
const MAT_W = makeVehMaterial(false, 0x222222);

interface WheelSt {
  /** centro da roda no modelo (voxels) e raio (mundo) */
  mx: number; my: number; mz: number; r: number;
  front: boolean; side: number;
  obj: THREE.Group; vox: { i: number; c: number }[];
  len: number; spin: number; spinV: number; contact: boolean; load: number; slip: number;
  lost: boolean;
}

interface Loose { obj: THREE.Object3D; pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Vector3; spin: THREE.Vector3; r: number; t: number }

/** carros que dá para dirigir (os de enfeite não têm rodas) */
export const DRIVE_KINDS: VKind[] = ['sedan', 'hatch', 'suv', 'pickup', 'taxi', 'police', 'van', 'cab', 'bus'];
export const KIND_NAME: Partial<Record<VKind, string>> = { sedan: 'Sedã', hatch: 'Hatch', suv: 'Utilitário', pickup: 'Picape', taxi: 'Táxi', police: 'Viatura', van: 'Van', cab: 'Táxi preto', bus: 'Ônibus' };

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _r = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _sd = new THREE.Vector3(), _wf = new THREE.Vector3(), _ws = new THREE.Vector3();
const _M = new THREE.Vector3(), _C = new THREE.Vector3(), _J = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);

export class Drive implements DriveHook {
  car: Car | null = null;
  wheels: WheelSt[] = [];
  /** -1..1 */
  thr = 0; steer = 0; hand = false;
  hp = 100;
  fwd = 1;
  speed = 0;
  private loose: Loose[] = [];
  private smokeT = 0; private skidT = 0; private scrapeT = 0; private crashT = 0; private honkT = 0;
  private resetHeld = 0;
  /** carros já dirigidos guardam o estrago */
  private hpOf = new WeakMap<Car, number>();
  /** dentro do carro: câmera atrás */
  get driving() { return !!this.car; }
  /** velocidade máxima fixa (corrida: todos iguais); 0 = a do modelo */
  top = 0;
  /** piloto automático: preenche thr/steer/hand a cada quadro (sem câmera nem som de motor) */
  ai: ((d: Drive, dt: number) => void) | null = null;
  /** câmbio e giro do motor (som) */
  box: Gearbox | null = null;
  /** batida forte (para o replay marcar o lance) */
  onCrash: ((v: number) => void) | null = null;
  /** motor próprio (corrida); null = o do modelo */
  engine: EngineProf | null = null;
  private vtop = 56;

  constructor(public g: Game, public ctl: Controls, public bot = false) {}

  // ------------------------------------------------------------------ entrar / sair
  enter(car: Car) {
    if (this.car) this.exit();
    if (car.dead || !car.m.wheels.length || car.m.prop) return false;
    const V = this.g.vehicles;
    V.own(car);
    this.car = car;
    this.hp = this.hpOf.get(car) ?? 100;
    this.fwd = V.lampsOf(car).fwd;
    const m = car.m;
    const xs = m.wheels.map((w) => w.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.wheels = [];
    for (const wh of m.wheels) {
      const st = this.pullWheel(car, wh, mid);
      if (st) this.wheels.push(st);
    }
    car.drive = this;
    V.wake(car);
    car.dirty = true;   // refaz a malha sem as rodas (e os pontos de contato sem a parte de baixo)
    if (!this.bot) {
      this.ctl.follow = true;
      this.ctl.yaw = this.heading();
      this.ctl.pitch = -0.25;
    }
    this.thr = this.steer = 0;
    return true;
  }

  exit() {
    const car = this.car;
    if (!car) return;
    this.hpOf.set(car, this.hp);
    // as rodas que sobraram voltam para o modelo (o carro parado fica apoiado nelas)
    const vox = car.m.vox;
    for (const w of this.wheels) {
      car.root.remove(w.obj);
      if (w.lost) continue;
      for (const v of w.vox) if (!vox[v.i]) vox[v.i] = v.c;
    }
    this.wheels = [];
    car.drive = undefined;
    car.dirty = true;
    this.car = null;
    if (!this.bot) { this.ctl.follow = false; this.g.sfx.motor(null); }
  }

  /** Tira os voxels da roda do modelo e monta uma malha só dela (gira e esterça). */
  private pullWheel(car: Car, wh: VModel['wheels'][number], mid: number): WheelSt | null {
    const m = car.m, { nx, ny, nz, vox } = m;
    const s = wh.z < nz / 2 ? -1 : 1;
    const R = wh.r + 0.6, x0 = Math.max(0, Math.floor(wh.x - R)), x1 = Math.min(nx - 1, Math.ceil(wh.x + R));
    const y0 = Math.max(0, Math.floor(wh.y - R)), y1 = Math.min(ny - 1, Math.ceil(wh.y + R));
    const got: { i: number; c: number; x: number; y: number; z: number }[] = [];
    let zIn = wh.z;
    for (let k = 0; k < 9; k++) {
      const z = wh.z - s * k;
      if (z < 0 || z >= nz) break;
      let n = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = x + nx * (z + nz * y), c = vox[i];
        if (!c || !WHEEL_PAL.has(c) || Math.hypot(x + .5 - wh.x, y + .5 - wh.y) > R) continue;
        got.push({ i, c, x, y, z }); n++;
      }
      if (!n && k > 1) break;
      if (n) zIn = z;
    }
    if (got.length < 10) return null;
    const z0 = Math.min(wh.z, zIn), z1 = Math.max(wh.z, zIn);
    const wnx = x1 - x0 + 1, wny = y1 - y0 + 1, wnz = z1 - z0 + 1;
    const wm: VModel = { kind: m.kind, nx: wnx, ny: wny, nz: wnz, vox: new Uint8Array(wnx * wny * wnz), shade: new Uint8Array(wnx * wny * wnz), pal: m.pal, count: got.length, wheels: [], floorY: 0 };
    for (const v of got) {
      wm.vox[(v.x - x0) + wnx * ((v.z - z0) + wnz * (v.y - y0))] = v.c;
      vox[v.i] = 0;
    }
    const [geo] = meshVehicle(wm);
    const zc = (z0 + z1 + 1) / 2;
    geo.translate(-(wh.x - x0) * VS, -(wh.y - y0) * VS, -(zc - z0) * VS);
    const mesh = new THREE.Mesh(geo, MAT_W);
    mesh.castShadow = true; mesh.receiveShadow = true;
    const obj = new THREE.Group();
    obj.rotation.order = 'YXZ';
    obj.add(mesh);
    car.root.add(obj);
    const front = this.fwd > 0 ? wh.x > mid : wh.x < mid;
    return { mx: wh.x, my: wh.y, mz: zc, r: wh.r * VS, front, side: s, obj, vox: got.map((v) => ({ i: v.i, c: v.c })), len: TRAVEL * 0.6, spin: 0, spinV: 0, contact: false, load: 0, slip: 0, lost: false };
  }

  /** só os pontos de contato do corpo que não são roda nem a barriga do carro */
  keep(x: number, y: number, _z: number) {
    if (!this.car) return true;
    let floor = 1e9;
    for (const w of this.wheels) {
      if (w.lost) continue;
      floor = Math.min(floor, w.my);
      if (Math.hypot(x - w.mx, y - w.my) < w.r / VS + 2.5 && Math.abs(_z - w.mz) < 6) return false;
    }
    // barriga: abaixo do meio da roda quem segura é a suspensão (o mundo é de cubos de 1 m: a lataria enroscaria em cada degrau)
    return floor > 1e8 || y > floor + 2.5;
  }

  heading() {
    const car = this.car;
    if (!car) return 0;
    _fw.set(this.fwd, 0, 0).applyQuaternion(car.quat);
    return Math.atan2(-_fw.x, -_fw.z);
  }

  // ------------------------------------------------------------------ chão sob a roda
  /** altura do chão suavizada (bilinear entre colunas): degrau de 1 m vira rampa, não parede */
  private colTop(x: number, z: number, y: number) {
    if (x < 0 || z < 0 || x >= SX || z >= SZ) return NaN;
    const mat = this.g.world.mat;
    const top = Math.min(SY - 1, Math.floor(y)), bot = Math.max(0, top - 5);
    // sólido já na altura da suspensão: é parede (quem segura é a lataria), não chão
    const t0 = mat[x + DZ * z + DY * top];
    if (t0 && !LEAFY[t0] && SOLID[t0]) return Infinity;
    for (let yy = top; yy >= bot; yy--) {
      const mm = mat[x + DZ * z + DY * yy];
      if (!mm || LEAFY[mm]) continue;
      if (SOLID[mm] || WATERY[mm]) return yy + 1;
    }
    return NaN;
  }
  /** topo suavizado de uma coluna: média das colunas vizinhas (rampa de degraus vira rampa lisa); parede não entra */
  private smoothTop(ix: number, iz: number, y: number) {
    let sum = 0, n = 0, mx = -1e9, holes = 0;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const t = this.colTop(ix + dx, iz + dz, y);
      if (t === Infinity) continue;
      if (isNaN(t)) { holes++; continue; }
      const wgt = (3 - Math.abs(dx)) * (3 - Math.abs(dz));
      sum += t * wgt; n += wgt; if (t > mx) mx = t;
    }
    if (!n) return NaN;
    // buraco (beira de penhasco): conta como bem mais baixo
    return (sum + holes * (mx - 3) * 2) / (n + holes * 2);
  }
  ground(x: number, z: number, y: number) {
    const fx = x - 0.5, fz = z - 0.5, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const yy = y + 0.25;
    // pista: chão liso pronto (enquanto as quatro colunas estão intactas)
    const G = this.g.gen?.ground;
    if (G && ix >= 0 && iz >= 0 && ix < SX - 1 && iz < SZ - 1) {
      const i = ix + SX * iz;
      if (this.colTop(ix, iz, yy) === G.h[i] && this.colTop(ix + 1, iz, yy) === G.h[i + 1] && this.colTop(ix, iz + 1, yy) === G.h[i + SX] && this.colTop(ix + 1, iz + 1, yy) === G.h[i + SX + 1]) {
        const f = G.f;
        return (f[i] * (1 - tx) + f[i + 1] * tx) * (1 - tz) + (f[i + SX] * (1 - tx) + f[i + SX + 1] * tx) * tz;
      }
    }
    // a própria coluna é parede alta: não é chão
    const a = this.smoothTop(ix, iz, yy), b = this.smoothTop(ix + 1, iz, yy), c = this.smoothTop(ix, iz + 1, yy), d = this.smoothTop(ix + 1, iz + 1, yy);
    const f = (v: number) => (isFinite(v) ? v : -1e9);
    const mx = Math.max(f(a), f(b), f(c), f(d));
    if (mx < -1e8) return NaN;
    const fix = (v: number) => (isFinite(v) ? v : mx);
    return (fix(a) * (1 - tx) + fix(b) * tx) * (1 - tz) + (fix(c) * (1 - tx) + fix(d) * tx) * tz;
  }

  /** massa efetiva no ponto r (relativo ao centro) na direção d */
  private effMass(car: Car, r: THREE.Vector3, d: THREE.Vector3) {
    _a.crossVectors(r, d);
    this.g.vehicles.invI(car, _a, _a);
    _b.crossVectors(_a, r);
    return 1 / (1 / car.mass + d.dot(_b));
  }

  // ------------------------------------------------------------------ física (a cada passo)
  step(h: number) {
    const car = this.car;
    if (!car) return;
    const V = this.g.vehicles;
    const q = car.quat;
    // peso de carro: tira parte da gravidade exagerada do mundo
    car.vel.y += (GRAVITY - G_CAR) * h;
    _up.set(0, 1, 0).applyQuaternion(q);
    _fw.set(this.fwd, 0, 0).applyQuaternion(q);
    this.speed = car.vel.dot(_fw);
    const live = this.wheels.filter((w) => !w.lost);
    const nDrive = Math.max(1, live.length);
    const k = car.mass * G_CAR / Math.max(2, live.length) / (TRAVEL * 0.42);
    const cdamp = 2 * 0.45 * Math.sqrt(k * car.mass / Math.max(2, live.length));
    const power = 0.45 + 0.55 * Math.max(0, this.hp) / 100;
    this.vtop = this.top || (car.m.kind === 'bus' ? 34 : car.m.kind === 'police' ? 64 : 56);
    const vmax = this.vtop * power;
    const sp = Math.abs(this.speed);
    let grounded = 0;
    for (const w of live) {
      // ponto de cima da suspensão (no mundo)
      _r.set(w.mx * VS - car.com.x, w.my * VS - car.com.y + TRAVEL * 0.6, w.mz * VS - car.com.z).applyQuaternion(q);
      _M.copy(car.pos).add(_r);
      w.contact = false; w.load = 0;
      if (_up.y < 0.3) { w.len = TRAVEL; continue; }
      const gh = this.ground(_M.x, _M.z, _M.y);
      if (isNaN(gh)) { w.len = TRAVEL; continue; }
      const dist = (_M.y - gh) / _up.y, s = dist - w.r;
      if (s > TRAVEL) { w.len = TRAVEL; continue; }
      grounded++;
      w.contact = true;
      w.len = Math.max(0, s);
      // mola + amortecedor (+ batente no fim do curso)
      _v.crossVectors(car.ang, _r).add(car.vel);
      const vu = _v.dot(_up);
      let F = k * (TRAVEL - s) - cdamp * vu;
      if (s < 0.04) { F += k * 10 * (0.04 - s); if (vu < 0) F -= vu * car.mass * 4; }
      F = Math.max(0, F);
      w.load = F;
      V.impulse(car, _r, _J.copy(_up).multiplyScalar(F * h));
      // pneu: no ponto de contato
      _C.copy(_M).addScaledVector(_up, -(Math.max(0, s) + w.r));
      _r.subVectors(_C, car.pos);
      _wf.copy(_fw);
      if (w.front) _wf.applyAxisAngle(_up, this.steer * this.steerMax());
      _ws.crossVectors(_up, _wf).normalize();
      _v.crossVectors(car.ang, _r).add(car.vel);
      const vl = _v.dot(_wf), vs = _v.dot(_ws);
      let mu = MU * (car.wet ? 0.6 : 1) * this.grip(_C.x, _C.y, _C.z);
      const rear = !w.front;
      if (this.hand && rear) mu *= 0.5;
      const maxJ = mu * F * h;
      // lateral: segura o carro na curva (até a aderência acabar: aí derrapa)
      let jl = -vs * this.effMass(car, _r, _ws) * 0.9;
      // longitudinal: motor, freio, freio de mão e resistência ao rolamento
      let jf = 0;
      const want = this.thr;
      if (this.hand && rear) jf = -vl * this.effMass(car, _r, _wf) * 0.9;
      else if (want !== 0 && (Math.sign(want) === Math.sign(this.speed) || sp < 1.5)) {
        // acelerando (para frente ou de ré)
        const top = want > 0 ? vmax : vmax * 0.35;
        const acc = (want > 0 ? 30 : 16) * Math.max(0, 1 - sp / top) * power;
        jf = want * acc * car.mass * h / nDrive;
      } else if (want !== 0) {
        // pisou no contrário: freio
        jf = -Math.sign(vl) * Math.min(Math.abs(vl) * this.effMass(car, _r, _wf), 70 * car.mass * h / nDrive);
      } else if (Math.abs(vl) < 0.6) jf = -vl * this.effMass(car, _r, _wf) * 0.5;   // parado: fica parado
      else jf = -vl * Math.min(1, 0.1 * h) * car.mass / nDrive - Math.sign(vl) * Math.min(Math.abs(vl), 1.2 * h) * car.mass / nDrive;
      const tot = Math.hypot(jl, jf);
      w.slip = 0;
      if (tot > maxJ && tot > 1e-6) { const kk = maxJ / tot; jl *= kk; jf *= kk; w.slip = Math.min(1, (tot - maxJ) / (maxJ + 1e-6)); }
      V.impulse(car, _r, _J.copy(_ws).multiplyScalar(jl).addScaledVector(_wf, jf));
      // giro da roda: rola com o chão (travada no freio de mão; patina se acelerou demais)
      w.spinV = this.hand && rear ? 0 : vl / w.r + (w.slip > 0.3 && Math.abs(want) > 0.5 && Math.abs(jf) > 0 ? want * 30 * w.slip : 0);
    }
    // no ar: dá para girar um pouco o carro (manobra) e o chão não segura
    if (!grounded) {
      _sd.set(0, 0, 1).applyQuaternion(q);
      const air = 2.2 * h;
      car.ang.addScaledVector(_up, this.steer * air * 1.2);
      car.ang.addScaledVector(_sd, -this.thr * air * this.fwd);
    }
    // ar: arrasto aerodinâmico
    car.vel.multiplyScalar(1 - Math.min(0.5, 0.0009 * car.vel.length() * h));
    // para o carro não "dormir" nem morrer de tanto voar
    car.still = 0;
  }

  /** aderência do chão: asfalto segura, grama e terra escorregam, brita e areia mais ainda */
  private grip(x: number, y: number, z: number) {
    const W = this.g.world, ix = Math.floor(x), iz = Math.floor(z);
    const m = W.get(ix, Math.floor(y - 0.3), iz) || W.get(ix, Math.floor(y - 1.3), iz);   // piso liso por cima: o bloco é o de baixo
    if (m === M.GRASS || m === M.GRASS2 || m === M.DIRT || m === M.TOPSOIL || m === M.DEADGRASS) return 0.72;
    if (m === M.GRAVEL || m === M.SAND || m === M.MUD) return 0.55;
    if (m === M.VEH || m === M.METAL || m === M.METAL_DARK) return 0.8;
    return 1;
  }

  steerMax() { return 0.62 / (1 + Math.abs(this.speed) / 22); }

  // ------------------------------------------------------------------ batidas
  crash(v: number, X: number, Y: number, Z: number, n: THREE.Vector3) {
    const car = this.car;
    if (!car) return;
    const g = this.g;
    const dmg = Math.max(0, v - 10) * 1.2;
    this.hp -= dmg;
    this.onCrash?.(v);
    const dist = this.bot ? g.render.camera.position.distanceTo(car.pos) : 0;
    if (dist < 60) g.render.shake = Math.max(g.render.shake, Math.min(0.9, v * 0.03) * (1 - dist / 60));
    if (v > 12) g.fx.sparks(X, Y, Z, Math.min(30, (v - 8) | 0), n.x, n.y, n.z, 10 + v * 0.4, 1);
    if (v > 16 && this.crashT <= 0) { this.crashT = 0.25; g.sfx.explosion(Math.min(1.2, v / 50), dist); }
    // capotando no asfalto a toda: arranca pedaço da pista
    if (v > 26 && n.y > 0.7 && Math.random() < 0.5) {
      const w = g.world, x = Math.floor(X), y = Math.floor(Y - 0.5), z = Math.floor(Z);
      if (w.solid(x, y, z)) { g.world.set(x, y, z, 0); g.fx.dust(X, Y, Z, 0.25, 0.25, 0.27, 4, 1, 2); }
    }
    // roda perto da pancada: pode soltar
    if (v > 17) for (const w of this.wheels) {
      if (w.lost) continue;
      this.g.vehicles.toWorld(car, w.mx * VS, w.my * VS, w.mz * VS, _w);
      const d = _w.distanceTo(_v.set(X, Y, Z));
      if (d < w.r * 2.6 + 0.8 && Math.random() < (v - 17) / 16) this.loseWheel(w);
    }
    // muito forte: pedaços da lataria voam
    if (v > 24) {
      const lp = this.g.vehicles.toModel(car, X, Y, Z, new THREE.Vector3());
      const [rm] = this.g.vehicles.cut(car, lp, 2 + Math.min(5, (v - 24) * 0.25), 4 + v * 0.1, 6, v * 0.5, X, Y, Z, 1.4);
      if (rm) car.dirty = true;
    }
    if (this.hp <= 0 && car.burn <= 0) { this.g.vehicles.ignite(car, false); this.hp = 0; }
  }

  scrape(vt: number, X: number, Y: number, Z: number) {
    if (this.scrapeT > 0) return;
    this.scrapeT = 0.06;
    const g = this.g;
    g.fx.sparks(X, Y, Z, 3 + Math.min(8, vt * 0.3) | 0, 0, 1, 0, 6 + vt * 0.3, 1);
    if (Math.random() < 0.3) g.sfx.hit(1, Math.min(0.6, vt / 40), this.bot ? g.render.camera.position.distanceTo(this.car!.pos) : 2);
  }

  private loseWheel(w: WheelSt) {
    const car = this.car!;
    w.lost = true;
    car.root.remove(w.obj);
    const g = this.g;
    w.obj.getWorldPosition(_w);
    car.root.updateMatrixWorld();
    const p = new THREE.Vector3();
    w.obj.updateMatrixWorld(); w.obj.getWorldPosition(p);
    const obj = w.obj;
    obj.position.copy(p);
    obj.quaternion.copy(car.quat);
    g.render.scene.add(obj);
    _sd.set(0, 0, w.side).applyQuaternion(car.quat);
    const vel = car.vel.clone().addScaledVector(_sd, 6 + Math.random() * 6).add(_v.set(0, 5 + Math.random() * 6, 0));
    this.loose.push({ obj, pos: p, vel, rot: new THREE.Vector3(), spin: new THREE.Vector3((Math.random() - .5) * 8, (Math.random() - .5) * 4, w.spinV * 0.5 + (Math.random() - .5) * 10), r: w.r, t: 0 });
    g.sfx.hit(1, 0.9, 2);
    g.fx.sparks(p.x, p.y, p.z, 20, 0, 1, 0, 12, 1);
    this.hp -= 8;
    car.dirty = true;   // pontos de contato: o canto sem roda arrasta no chão
  }

  /** desvira: põe o carro em pé de novo onde está */
  reset() {
    const car = this.car;
    if (!car) return;
    const hd = this.heading();
    car.quat.setFromAxisAngle(_Y, hd + (this.fwd > 0 ? Math.PI / 2 : -Math.PI / 2));
    // procura o chão em cima
    const x = car.pos.x, z = car.pos.z;
    let y = Math.min(SY - 2, Math.floor(car.pos.y) + 1);
    const w = this.g.world;
    while (y < SY - 3 && (w.solid(Math.floor(x), y, Math.floor(z)) || w.solid(Math.floor(x), y + 1, Math.floor(z)))) y++;
    car.pos.set(x, y + 2.2, z);
    car.vel.set(0, 0, 0); car.ang.set(0, 0, 0);
    this.g.fx.poof(x, y + 1, z);
  }

  // ------------------------------------------------------------------ quadro a quadro
  update(dt: number) {
    this.updateLoose(dt);
    const car = this.car;
    if (!car) return;
    if (car.dead) { this.car = null; this.wheels = []; if (!this.bot) { this.ctl.follow = false; this.g.sfx.motor(null); } return; }
    this.smokeT -= dt; this.skidT -= dt; this.scrapeT -= dt; this.crashT -= dt; this.honkT -= dt;
    if (this.bot) { this.ai?.(this, dt); this.gearbox(car, dt); this.visuals(car, dt); return; }
    const k = this.ctl.keys, c = this.ctl;
    let thr = ((k.has('KeyW') || k.has('ArrowUp')) ? 1 : 0) - ((k.has('KeyS') || k.has('ArrowDown')) ? 1 : 0) - (c.stick.y || c.padMove.y);
    let st = ((k.has('KeyA') || k.has('ArrowLeft')) ? 1 : 0) - ((k.has('KeyD') || k.has('ArrowRight')) ? 1 : 0) - (c.stick.x || c.padMove.x);
    thr = Math.max(-1, Math.min(1, thr)); st = Math.max(-1, Math.min(1, st));
    this.thr = thr;
    this.steer += (st - this.steer) * Math.min(1, dt * (Math.abs(st) > Math.abs(this.steer) ? 5 : 8));
    this.hand = k.has('Space');
    // R: desvirar (segurando um instante)
    if (k.has('KeyR')) { this.resetHeld += dt; if (this.resetHeld > 0.35) { this.resetHeld = -1e9; this.reset(); } } else this.resetHeld = 0;
    if (k.has('KeyH') && this.honkT <= 0) { this.honkT = 0.5; this.g.sfx.honk(); }
    // som do motor
    this.gearbox(car, dt);
    this.g.sfx.motor(this.hp > 0 || car.burn <= 0 ? this.motorState(1, 0, 1, 0) : null);
    this.visuals(car, dt);
    this.chase(dt);
  }

  /** giro e marcha: o câmbio acompanha a velocidade das rodas */
  private gearbox(car: Car, dt: number) {
    const prof = this.engine ?? engineOf(car.m.kind);
    if (!this.box || this.box.prof !== prof) this.box = new Gearbox(prof);
    let slip = 0, on = 0;
    for (const w of this.wheels) if (!w.lost && w.contact) { on++; slip = Math.max(slip, w.slip); }
    const moving = Math.abs(this.speed) > 1.5;
    const eff = moving ? this.thr * Math.sign(this.speed) : Math.abs(this.thr);
    this.box.update(dt, this.speed, this.vtop, eff, slip, on === 0);
  }
  /** estado do motor para o som (volume, lado, Doppler, distância de quem ouve) */
  motorState(gain: number, pan: number, dop: number, dist: number): MotorState {
    const b = this.box!;
    return { prof: b.prof, rpm: b.rpm, load: b.load, gain, pan, dop, dist, pop: b.pop, lift: b.lift };
  }

  /** rodas, fumaça de pneu e de motor */
  private visuals(car: Car, dt: number) {
    const far = this.bot && this.g.render.camera.position.distanceToSquared(car.pos) > 140 * 140;
    // rodas: posição da suspensão, esterço e giro
    for (const w of this.wheels) {
      if (w.lost) continue;
      w.spin += w.spinV * dt;
      w.obj.position.set(w.mx * VS - car.com.x, w.my * VS - car.com.y + TRAVEL * 0.6 - w.len, w.mz * VS - car.com.z);
      w.obj.rotation.set(0, w.front ? this.steer * this.steerMax() * (this.fwd > 0 ? 1 : 1) : 0, -w.spin * this.fwd);
    }
    const sp = Math.abs(this.speed);
    if (far) return;
    // derrapagem: fumaça de pneu e chiado
    let slip = 0;
    for (const w of this.wheels) if (w.contact && !w.lost) slip = Math.max(slip, w.slip + (this.hand && !w.front && sp > 6 ? 0.6 : 0));
    if (slip > 0.25 && sp > 4 && this.skidT <= 0) {
      this.skidT = 0.05;
      for (const w of this.wheels) {
        if (!w.contact || w.lost || (w.slip < 0.2 && !(this.hand && !w.front))) continue;
        w.obj.getWorldPosition(_w);
        this.g.fx.cloud(_w.x, _w.y - w.r * 0.7, _w.z, (Math.random() - .5) * 2, 1 + Math.random(), (Math.random() - .5) * 2, 1.6, 1.6, 0.82, 0.82, 0.84, 0.35, 2.5);
      }
      if (!this.bot && Math.random() < 0.35) this.g.sfx.hit(4, Math.min(0.5, slip * 0.4), 3);
    }
    // motor machucado: fumaça (branca, depois preta)
    if (this.hp < 55 && this.smokeT <= 0) {
      this.smokeT = this.hp < 25 ? 0.05 : 0.12;
      this.g.vehicles.toWorld(car, (this.fwd > 0 ? car.m.nx * 0.85 : car.m.nx * 0.15) * VS, car.m.ny * 0.55 * VS, car.m.nz * 0.5 * VS, _w);
      const dark = this.hp < 25 ? 0.12 : 0.6;
      this.g.fx.cloud(_w.x, _w.y, _w.z, (Math.random() - .5), 2 + Math.random() * 2, (Math.random() - .5), 1.2, 2.2, dark, dark, dark, 0.45, 3);
    }
  }

  private updateLoose(dt: number) {
    const L = this.loose;
    for (let i = L.length - 1; i >= 0; i--) {
      const o = L[i];
      o.t += dt;
      o.vel.y -= G_CAR * dt;
      o.pos.addScaledVector(o.vel, dt);
      const gh = this.ground(o.pos.x, o.pos.z, o.pos.y + 1);
      if (!isNaN(gh) && o.pos.y - o.r < gh) {
        o.pos.y = gh + o.r;
        if (o.vel.y < -3) { o.vel.y *= -0.35; this.g.sfx.hit(1, Math.min(0.5, -o.vel.y / 20), 3); } else o.vel.y = 0;
        o.vel.x *= 1 - Math.min(1, dt * 0.8); o.vel.z *= 1 - Math.min(1, dt * 0.8);
        o.spin.multiplyScalar(1 - Math.min(1, dt * 1.5));
      }
      const wx = Math.floor(o.pos.x + Math.sign(o.vel.x) * o.r), wz = Math.floor(o.pos.z + Math.sign(o.vel.z) * o.r);
      if (this.g.world.solid(wx, Math.floor(o.pos.y), Math.floor(o.pos.z))) o.vel.x *= -0.4;
      if (this.g.world.solid(Math.floor(o.pos.x), Math.floor(o.pos.y), wz)) o.vel.z *= -0.4;
      o.rot.addScaledVector(o.spin, dt);
      o.obj.position.copy(o.pos);
      o.obj.rotation.set(o.rot.x, o.rot.y, o.rot.z);
      if (o.t > 40 || o.pos.y < -20) { this.g.render.scene.remove(o.obj); L.splice(i, 1); }
    }
  }

  clear() {
    this.exit();
    for (const o of this.loose) this.g.render.scene.remove(o.obj);
    this.loose = [];
  }

  /** Câmera atrás do carro; o mouse gira em volta e ela volta sozinha para trás dele. */
  private chase(dt: number) {
    const c = this.ctl, car = this.car!;
    const big = car.m.kind === 'bus' ? 1.5 : 1;
    if (performance.now() - c.lastLook > 900 && Math.abs(this.speed) > 3) {
      // atrás do movimento (dando ré, continua atrás do carro)
      let hd = this.heading();
      if (this.speed > 3 && car.vel.lengthSq() > 9) { const vh = Math.atan2(-car.vel.x, -car.vel.z); hd = vh; }
      let da = hd - c.yaw;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      c.yaw += da * Math.min(1, dt * 3);
      c.pitch += (-0.22 - c.pitch) * Math.min(1, dt * 1.5);
    }
    c.pitch = Math.max(-1.1, Math.min(0.3, c.pitch));
    const fw = c.forward(_r);
    let dist = (11 + Math.abs(this.speed) * 0.06) * big;
    const tx = car.pos.x, ty = car.pos.y + 2.2 * big, tz = car.pos.z;
    for (let t = 2; t < dist; t += 0.5) {
      if (this.g.world.solid(Math.floor(tx - fw.x * t), Math.floor(ty - fw.y * t), Math.floor(tz - fw.z * t))) { dist = Math.max(2.5, t - 0.8); break; }
    }
    c.pos.set(tx - fw.x * dist, ty - fw.y * dist + 1.4 * big, tz - fw.z * dist);
    c.update(0);
  }

  get busy() { return !!this.car && (Math.abs(this.speed) > 0.3); }
}

