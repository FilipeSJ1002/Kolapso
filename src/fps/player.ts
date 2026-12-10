// Jogador em primeira pessoa: controle, câmera, arma na mão (com o pente à vista), lanterna,
// dor (sem barra de vida: o corpo avisa), cura parando para repor os quadradinhos e inspeção do corpo.
import * as THREE from 'three';
import type { Game } from '../game';
import type { Controls } from '../controls';
import { Soldier, coneGeo, coneMat, type Loadout } from './soldier';
import { fade } from '../ui';
import { L_DYN, flashTex, type Combat, type PlayerLike } from './combat';
import { PT, P, PARTS, type Look, type ShotResult } from './body';
import { buildGun, buildHandR, buildHandL, buildSleeve, gunMat, G, type GunModel } from './guns';
import { raycast } from '../raycast';
import { store } from '../store';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion();
const _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _sm = new THREE.Matrix4();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _m = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Q_ID = new THREE.Quaternion();
/** Mão de apoio na pistola: palma para a direita, dedos abraçando a frente da mão direita. */
const Q_PISTOL_L = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0)));
// direção do cotovelo (espaço da arma)
const EL_R = new THREE.Vector3(0.28, -0.62, 0.73).normalize(), EL_L = new THREE.Vector3(-0.5, -0.55, 0.67).normalize();
const EL_RP = new THREE.Vector3(0.15, -0.72, 0.68).normalize(), EL_LP = new THREE.Vector3(-0.42, -0.7, 0.58).normalize();
const EL_RM = new THREE.Vector3(-0.28, -0.62, 0.73).normalize();
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Facho da lanterna: núcleo quente e borda bem macia (em vez de um disco chapado). Valores lineares. */
const beamCookie = (() => {
  const n = 128, cv = document.createElement('canvas'); cv.width = cv.height = n;
  const x = cv.getContext('2d')!, img = x.createImageData(n, n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n * 2 - 1, v = (j + 0.5) / n * 2 - 1, r = Math.hypot(u, v);
    let k = 0.5 * Math.exp(-r * r * 9) + 0.5 * (1 - smooth(0.15, 1.0, r));
    k *= 0.97 + 0.03 * Math.sin(Math.atan2(v, u) * 9 + r * 14); // riscos do refletor
    const o = (j * n + i) * 4, b = Math.min(255, k * 255);
    img.data[o] = b; img.data[o + 1] = b * 0.97; img.data[o + 2] = b * 0.9; img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv);
})();
const FP_HIDE = [PT.HEAD, PT.TORSO, PT.UARML, PT.UARMR, PT.FARML, PT.FARMR];
const approach = (v: number, to: number, d: number) => (v < to ? Math.min(to, v + d) : Math.max(to, v - d));
const angDiff = (a: number, b: number) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

export interface PlayerOpts { fov: number; sens: number }

export class Player implements PlayerLike {
  s: Soldier;
  thirdPerson = false;
  mouseL = false; mouseR = false;
  private edge = new Set<string>();
  private crouchT = false;
  // ---- arma na mão (cena própria, desenhada por cima) ----
  vscene = new THREE.Scene();
  vcam = new THREE.PerspectiveCamera(60, 1, 0.02, 40);
  holder = new THREE.Group();
  vgun: GunModel | null = null;
  private vgunKey = '';
  /** mãos de luva e mangas (filhas da arma) */
  private handR: THREE.Mesh; private handL: THREE.Mesh;
  private sleeveR: THREE.Mesh; private sleeveL: THREE.Mesh;
  private wristR = new THREE.Vector3(); private wristL = new THREE.Vector3();
  private handLKey = '';
  private sleeveKey = ['', ''];
  private qL = new THREE.Quaternion();
  vflash: THREE.Sprite;
  private vflashT = 1;
  private vHemi = new THREE.HemisphereLight(0xffffff, 0x222222, 0.5);
  private vSun = new THREE.DirectionalLight(0xffffff, 1);
  private vMuz = new THREE.PointLight(0xffb45a, 0, 6, 1.5);
  private vSpill = new THREE.PointLight(0xfff0d8, 0, 3, 1.2);
  /** luz da lanterna voltando da parede: parede perto clareia a arma e as mãos */
  private vBounce = new THREE.PointLight(0xffeedd, 0, 9, 1.4);
  private bounceK = 0;
  /** distância até onde a lanterna bate (suavizada) */
  private lightHitT = 26;
  private vLamps: THREE.PointLight[] = [];
  spot: THREE.SpotLight;
  beam: THREE.Mesh;
  // ---- estado da vista ----
  adsK = 0; sprintK = 0; lowerK = 0; magK = 0;
  private kickZ = 0; private kickZV = 0; private kickR = 0; private kickRV = 0; private slideK = 0;
  private swayX = 0; private swayY = 0; private lastYaw = 0; private lastPitch = 0;
  private eyeY = NaN;
  shake = 0;
  private roll = 0;
  baseFov = 75; baseSens = 0.0022;
  scoped = false;
  private shownAmmo = -1;
  // ---- dor ----
  red = 0; redDir = new THREE.Vector2(); blur = 0; muffle = 0; tin = 0; supp = 0; stamina = 1;
  private gaspCool = 0;
  private time = 0;
  // ---- morte ----
  deadT = -1; killer = ''; how = '';
  // ---- inspeção e cura ----
  inspK = 0;
  private savedYaw = 0; private savedPitch = 0; private wasTP = false;
  healLook = 0;
  private healLeg = false;
  private healYaw = 0; private healPitch = 0;
  onMsg: ((txt: string, sub: string) => void) | null = null;

  constructor(public g: Game, public c: Combat, public ctl: Controls, look: Look, loadout: Loadout, team: number, name: string, opts: PlayerOpts) {
    this.baseFov = opts.fov; this.baseSens = opts.sens;
    this.s = new Soldier(g, { team, name, bot: false, look, loadout });
    this.s.isPlayer = true;
    c.player = this;
    c.add(this.s);
    // cena da arma
    this.vscene.add(this.holder, this.vHemi, this.vSun, this.vSun.target, this.vMuz, this.vSpill, this.vBounce);
    for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xffc27a, 0, 12, 1.5); this.vLamps.push(l); this.vscene.add(l); }
    const hr = buildHandR();
    this.handR = new THREE.Mesh(hr.geo, gunMat); this.wristR.copy(hr.wrist);
    this.handL = new THREE.Mesh(undefined, gunMat);
    this.sleeveR = new THREE.Mesh(undefined, gunMat); this.sleeveL = new THREE.Mesh(undefined, gunMat);
    for (const m of [this.handR, this.handL, this.sleeveR, this.sleeveL]) { m.frustumCulled = false; this.holder.add(m); }
    this.vflash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, color: new THREE.Color(4, 2.8, 1.5), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.vflash.visible = false;
    this.vscene.add(this.vflash);
    // lanterna de verdade (com sombra: soldados projetam sombra na parede)
    this.spot = new THREE.SpotLight(0xfff1dc, 0, 80, 0.46, 0.3, 1.5);
    this.spot.map = beamCookie;
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.camera.near = 0.4; this.spot.shadow.camera.far = 80;
    this.spot.shadow.bias = -0.0004; this.spot.shadow.normalBias = 0.35;
    this.spot.shadow.camera.layers.enable(L_DYN);
    g.render.scene.add(this.spot, this.spot.target);
    this.beam = new THREE.Mesh(coneGeo, coneMat.clone());
    (this.beam.material as THREE.MeshBasicMaterial).opacity = 0.035;
    this.beam.renderOrder = 5;
    g.render.scene.add(this.beam);
    g.render.overlay = { scene: this.vscene, camera: this.vcam };
    this.ctl.sens = this.baseSens;
  }

  // ---------- entrada ----------
  keyDown(code: string) { this.edge.add(code); }
  mouseDown(b: number) {
    if (b === 0 && this.deadT > 1.4 && !this.c.over) { fade(420, 40); this.c.respawn(this.s); return; }
    if (b === 0) this.mouseL = true;
    if (b === 2) this.mouseR = true;
  }
  mouseUp(b: number) { if (b === 0) this.mouseL = false; if (b === 2) this.mouseR = false; }
  wheel(dy: number) { if (this.s.alive) this.s.switchTo(dy > 0 ? (this.s.cur + 1) % this.s.arms.length : (this.s.cur + this.s.arms.length - 1) % this.s.arms.length); }
  releaseAll() { this.mouseL = this.mouseR = false; }

  control(dt: number) {
    const s = this.s, k = this.ctl.keys, I = s.in;
    const busy = this.deadT >= 0 || this.c.over;
    // inspecionar o corpo (segura I): a câmera sai e gira em volta
    const tp = k.has('KeyI') && !busy;
    if (tp && !this.wasTP) { this.savedYaw = this.ctl.yaw; this.savedPitch = this.ctl.pitch; this.ctl.yaw = s.yaw + Math.PI * 0.85; this.ctl.pitch = -0.25; }
    if (!tp && this.wasTP) { this.ctl.yaw = this.savedYaw; this.ctl.pitch = this.savedPitch; }
    this.wasTP = tp; this.thirdPerson = tp;
    if (!tp) {
      this.ctl.pitch = clamp(this.ctl.pitch, -1.45, 1.45);
      s.yaw = this.ctl.yaw; s.pitch = this.ctl.pitch;
    }
    let f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let r = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    // controle: o analógico manda (inclinar pouco anda devagar)
    const pm = this.ctl.padMove;
    if (!f && !r && (pm.x || pm.y)) { f = -pm.y; r = pm.x; }
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    const free = !tp && !busy;
    I.mx = free ? -sy * f + cy * r : 0; I.mz = free ? -cy * f - sy * r : 0;
    I.sprint = (k.has('ShiftLeft') || k.has('ShiftRight')) && f > 0.3 && this.stamina > 0.08;
    I.jump = free && k.has('Space');
    if (this.edge.has('KeyC')) this.crouchT = !this.crouchT;
    if (I.sprint && f > 0) this.crouchT = false;
    I.crouch = this.crouchT; // Ctrl não: Ctrl+W fecha a aba do navegador
    I.aim = this.mouseR && free;
    I.fire = this.mouseL && free;
    I.heal = k.has('KeyX') && !busy;
    I.lean = approach(I.lean, free ? (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0) : 0, dt * 5);
    I.throw = free && this.edge.has('KeyG');
    if (free) {
      if (this.edge.has('KeyR')) s.startReload();
      if (this.edge.has('Digit1')) s.switchTo(0);
      if (this.edge.has('Digit2')) s.switchTo(1);
      if (this.edge.has('KeyF')) { s.light = !s.light; this.g.sfx.mech(6, 0); }
      if (this.edge.has('KeyV')) { this.bodycam = !this.bodycam; store.set('bodycam', this.bodycam); this.g.sfx.mech(5, 0); }
      if (this.edge.has('KeyN')) { this.nvgOn = !this.nvgOn; this.g.sfx.mech(4, 0); this.nvgT = 0; }
    }
    // óculos de visão noturna: liga com um piscar, desliga suave
    this.nvgT += dt;
    const nk = this.nvgOn ? (this.nvgT < 0.18 ? (Math.sin(this.nvgT * 90) > 0 ? 0.9 : 0.2) : approach(this.g.render.nvg, 1, dt * 6)) : approach(this.g.render.nvg, 0, dt * 5);
    if (nk !== this.g.render.nvg) this.g.render.setNvg(nk);
    this.magK = approach(this.magK, k.has('KeyB') && free && s.reloadT < 0 ? 1 : 0, dt * 4);
    this.edge.clear();
    // raio do tiro: do olho, para onde a câmera olha
    s.aimO.copy(tp ? s.rig.eye : this.g.render.camera.position);
    s.aimD.set(-Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch));
  }

  // ---------- depois da física: câmera, arma, luz, dor ----------
  after(dt: number) {
    const s = this.s, r = this.g.render, cam = r.camera;
    this.time += dt;
    this.effects(dt);
    this.vcam.aspect = cam.aspect; this.vcam.updateProjectionMatrix();
    if (!s.alive) { this.deathCam(dt); this.hideView(); return; }
    this.inspK = approach(this.inspK, this.thirdPerson ? 1 : 0, dt * 3.5);
    if (s.sprinting) this.stamina = Math.max(0, this.stamina - dt * 0.11); else this.stamina = Math.min(1, this.stamina + dt * (s.in.mx || s.in.mz ? 0.1 : 0.2));
    const fp = this.inspK < 0.5;
    const healing = s.healing;
    // partes do próprio corpo à mostra: em 1ª pessoa, sem cabeça e sem braços (a arma na mão substitui)
    const b = s.body;
    b.setVisible(PT.HEAD, !fp);
    for (const k of [PT.UARML, PT.UARMR, PT.FARML, PT.FARMR]) b.setVisible(k, !fp || healing);
    // olho
    const eye = s.rig.eye;
    if (Number.isNaN(this.eyeY)) this.eyeY = eye.y;
    this.eyeY += (eye.y - this.eyeY) * (1 - Math.exp(-dt * 20));
    // olhar: na cura, a cabeça vira para a ferida
    this.healLook = approach(this.healLook, healing && b.healPart >= 0 && b.healPart !== PT.HEAD ? 1 : 0, dt * 2.5);
    if (healing && b.healPart >= 0) this.healLeg = b.healPart >= PT.THIGHL;
    // olhando para a perna, o próprio tronco tampa a vista: some enquanto a cabeça está abaixada
    b.setVisible(PT.TORSO, !(fp && this.healLeg && this.healLook > 0.3));
    let yaw = s.yaw, pitch = s.pitch;
    if (this.healLook > 0) {
      // mira a partir da cabeça já inclinada (ver abaixo)
      const lk = smooth(0, 1, this.healLook) * (this.healLeg ? 0.48 : 0.22);
      _v.copy(s.healPos).sub(eye);
      _v.x += Math.sin(this.healYaw) * lk; _v.z += Math.cos(this.healYaw) * lk; _v.y += 0.16 * lk / 0.48;
      const ty = Math.atan2(-_v.x, -_v.z), tpch = Math.atan2(_v.y, Math.hypot(_v.x, _v.z));
      if (healing) { this.healYaw = ty; this.healPitch = clamp(tpch, -1.4, 0.4); }
      const k = smooth(0, 1, this.healLook);
      yaw = s.yaw + angDiff(this.healYaw, s.yaw) * k;
      pitch = pitch + (this.healPitch - pitch) * k;
    }
    // tremidas
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const sk = this.shake * this.shake;
    const lowB = smooth(0.85, 0.25, b.blood);
    this.roll += (-s.in.lean * 0.12 + s.rig.flY * 0.5 - this.roll) * (1 - Math.exp(-dt * 10));
    const wob = Math.sin(this.time * 0.9) * 0.03 * lowB;
    const fpPos = _a.set(eye.x, this.eyeY, eye.z);
    if (this.healLook > 0) {
      // curando: a cabeça se inclina por cima da ferida (sai de dentro do peito e enxerga o membro)
      const lk = smooth(0, 1, this.healLook) * (this.healLeg ? 0.48 : 0.22);
      fpPos.x += -Math.sin(this.healYaw) * lk;
      fpPos.z += -Math.cos(this.healYaw) * lk;
      fpPos.y -= 0.16 * lk / 0.48;
    }
    const fpPitch = pitch + s.rig.flP * 0.35 + this.kickR * 0.15 + (Math.random() - .5) * sk * 0.05;
    const fpYaw = yaw + (Math.random() - .5) * sk * 0.05 + Math.sin(this.time * 0.7) * 0.02 * lowB;
    if (this.inspK > 0.001) {
      // câmera em volta do corpo
      const oy = this.ctl.yaw, op = clamp(this.ctl.pitch, -1.2, 0.9);
      this.ctl.pitch = op;
      const pts = b.pts;
      const cx = (pts[P.WAIST * 3] + pts[P.NECK * 3]) / 2, cyy = (pts[P.WAIST * 3 + 1] + pts[P.NECK * 3 + 1]) / 2, cz = (pts[P.WAIST * 3 + 2] + pts[P.NECK * 3 + 2]) / 2;
      const fx = -Math.sin(oy) * Math.cos(op), fyv = Math.sin(op), fz = -Math.cos(oy) * Math.cos(op);
      let dist = 3.6;
      const h = raycast(this.g.world, cx, cyy, cz, -fx, -fyv, -fz, dist + 0.4);
      if (h) dist = Math.max(0.8, h.t - 0.4);
      const k = smooth(0, 1, this.inspK);
      cam.position.set(cx - fx * dist, cyy - fyv * dist, cz - fz * dist).lerp(fpPos, 1 - k);
      _e.set(op * k + fpPitch * (1 - k), fpYaw + angDiff(oy, fpYaw) * k, this.roll * (1 - k));
      cam.quaternion.setFromEuler(_e);
    } else if (this.bodycamK > 0.01) {
      // câmera corporal: presa no ombro direito, segue o corpo com atraso e balança com o passo
      const k = this.bodycamK, t = this.time;
      this.bcYaw += angDiff(fpYaw, this.bcYaw) * Math.min(1, dt * 14);
      this.bcPitch += (fpPitch * 0.9 - this.bcPitch) * Math.min(1, dt * 11);
      const sy = Math.sin(fpYaw), cy = Math.cos(fpYaw);
      cam.position.set(fpPos.x + cy * 0.42 * k, fpPos.y - 0.5 * k + Math.abs(Math.sin(t * 5.2)) * 0.05 * k * this.bcStep, fpPos.z - sy * 0.42 * k);
      _e.set(fpPitch + (this.bcPitch - fpPitch) * k, fpYaw + angDiff(this.bcYaw, fpYaw) * k, this.roll + wob + (Math.sin(t * 2.6) * 0.012 + Math.sin(t * 5.2) * 0.01 * this.bcStep) * k);
      cam.quaternion.setFromEuler(_e);
    } else {
      cam.position.copy(fpPos);
      _e.set(fpPitch, fpYaw, this.roll + wob);
      cam.quaternion.setFromEuler(_e);
    }
    this.bodycamK = approach(this.bodycamK, this.bodycam && fp ? 1 : 0, dt * 4);
    this.bcStep += ((Math.hypot(s.mover.vel.x, s.mover.vel.z) > 3 ? (s.sprinting ? 1.6 : 1) : 0.15) - this.bcStep) * Math.min(1, dt * 4);
    this.g.render.setCamLook(this.bodycamK);
    this.camHud(this.bodycamK > 0.5);
    cam.updateMatrixWorld();
    // zoom (mira)
    const def = s.def;
    const wantAds = s.in.aim && !s.sprinting && !healing && s.reloadT < 0 && s.throwT < 0 && fp ? 1 : 0;
    this.adsK = approach(this.adsK, wantAds, dt * (def.scope ? 4.5 : 7));
    const ak = smooth(0, 1, this.adsK);
    const fov = this.baseFov + 20 * this.bodycamK * (1 - ak) + (def.adsFov - this.baseFov) * (def.scope ? smooth(0.6, 1, this.adsK) : ak);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this.ctl.sens = this.baseSens * fov / this.baseFov;
    this.scoped = !!def.scope && this.adsK > 0.9 && fp;
    // arma
    this.viewmodel(dt, fp && !this.scoped);
    // em primeira pessoa o próprio corpo não pode tapar a câmera: cabeça e braços somem (as mãos da arma fazem o papel)
    const hideK = fp && this.inspK < 0.5;
    for (const k of FP_HIDE) { const m = s.body.parts[k].mesh; if (m.visible === hideK) m.visible = !hideK; }
    this.flashlight(fp);
    this.overlayLights();
  }

  private hideView() {
    this.holder.visible = false; this.vflash.visible = false;
    this.spot.intensity = 0; this.beam.visible = false; this.spot.shadow.autoUpdate = false;
    this.scoped = false;
  }

  // ---------- arma na mão ----------
  private viewmodel(dt: number, show: boolean) {
    const s = this.s, def = s.def;
    const key = def.id + ':' + s.loadout.color;
    if (key !== this.vgunKey) {
      if (this.vgun) { this.vgun.group.removeFromParent(); this.vgun.dispose(); }
      this.vgun = buildGun(def, s.loadout.color);
      this.holder.add(this.vgun.group);
      this.vgunKey = key; this.shownAmmo = -1;
      const hk = this.vgun.foreHW + 'x' + this.vgun.foreHH;
      if (hk !== this.handLKey) {
        const h = buildHandL(this.vgun.foreHW, this.vgun.foreHH);
        this.handL.geometry.dispose(); this.handL.geometry = h.geo; this.wristL.copy(h.wrist);
        this.handLKey = hk;
      }
      this.qL.copy(def.hold === 2 ? this.pistolQ(this.vgun) : Q_ID);
    }
    const vg = this.vgun!;
    // munição que aparece na janelinha (o pente novo entra cheio)
    let shown = s.arm.ammo;
    if (s.reloadT >= 0.45 && s.reloadT < 0.72 && !def.shellReload) shown = Math.min(def.mag, s.arm.ammo + s.arm.reserve);
    if (shown !== this.shownAmmo) { vg.setAmmo(shown); this.shownAmmo = shown; }
    const b = s.body;
    const armR = b.arm(1), armL = b.arm(0);
    const noHands = armR < 0.2 && armL < 0.2;
    const leftOnly = armR < 0.2 && !noHands;
    this.sprintK = approach(this.sprintK, s.sprinting ? 1 : 0, dt * 5);
    const lowerT = !show || s.healing || noHands ? 1 : s.switchT > 0 ? Math.min(1, s.switchT / 0.22) : s.throwT >= 0 ? (s.throwT < 0.85 ? 1 : 0) : 0;
    this.lowerK = approach(this.lowerK, lowerT, dt * (lowerT > this.lowerK ? 7 : 4));
    const vis = this.lowerK < 0.98;
    this.holder.visible = vis;
    if (!vis) { this.vflash.visible = false; return; }
    const ak = smooth(0, 1, this.adsK);
    // posição: quadril → mira
    const hx = leftOnly ? -def.hip[0] : def.hip[0];
    let x = hx + (0 - hx) * ak, y = def.hip[1] + (-def.sightY * G - def.hip[1]) * ak, z = def.hip[2] + (def.ads[2] - def.hip[2]) * ak;
    let rx = 0, ry = 0.045 * (1 - ak) * (leftOnly ? -1 : 1), rz = 0;
    // balanço do passo
    const mv = s.mover;
    const spd = Math.min(1.4, Math.hypot(mv.vel.x, mv.vel.z) / 9) * (mv.grounded ? 1 : 0.2);
    const ph = s.rig.phase;
    const bk = spd * (1 - ak * 0.85) * (1 + this.sprintK);
    x += Math.sin(ph) * 0.016 * bk; y += -Math.abs(Math.cos(ph)) * 0.014 * bk; rz += Math.sin(ph) * 0.02 * bk;
    // respiração parada
    const br = 1 - ak * 0.8;
    y += Math.sin(this.time * 1.6) * 0.004 * br; rx += Math.sin(this.time * 1.6 + 1) * 0.006 * br;
    // inércia do mouse
    const dyaw = angDiff(s.yaw, this.lastYaw), dp = s.pitch - this.lastPitch;
    this.lastYaw = s.yaw; this.lastPitch = s.pitch;
    this.swayX += (clamp(-dyaw * 2.2, -0.12, 0.12) - this.swayX) * (1 - Math.exp(-dt * 9));
    this.swayY += (clamp(-dp * 2.2, -0.12, 0.12) - this.swayY) * (1 - Math.exp(-dt * 9));
    const swk = 1 - ak * 0.7;
    x += this.swayX * 0.6 * swk; y += this.swayY * 0.5 * swk; ry += this.swayX * 1.2 * swk; rx += this.swayY * 1.0 * swk;
    // braço ferido treme
    const shakeArm = (1 - Math.min(armR, def.hold === 1 ? armL : 1)) * 0.012 + Math.max(0, 0.6 - b.blood) * 0.02;
    x += (Math.random() - .5) * shakeArm; y += (Math.random() - .5) * shakeArm;
    // coice (mola)
    this.kickZV += (-this.kickZ * 260 - this.kickZV * 22) * dt; this.kickZ += this.kickZV * dt;
    this.kickRV += (-this.kickR * 220 - this.kickRV * 20) * dt; this.kickR += this.kickRV * dt;
    z += this.kickZ; rx += this.kickR;
    // correndo: arma de lado
    const spk = smooth(0, 1, this.sprintK);
    x += -0.08 * spk; y += -0.08 * spk; z += 0.06 * spk; ry += 0.75 * spk; rx += -0.2 * spk; rz += 0.25 * spk;
    // conferir o pente (B): vira o lado da janelinha para você
    const mk = smooth(0, 1, this.magK);
    x += (-0.1 - x * 0.6) * mk; y += 0.06 * mk; z += 0.12 * mk; ry += 1.05 * mk; rz += -0.35 * mk; rx += 0.15 * mk;
    // recarregar: inclina e abaixa
    let rl = 0;
    if (s.reloadT >= 0) {
      const t = s.reloadT;
      rl = def.shellReload ? 0.6 : Math.sin(Math.min(1, t * 1.15) * Math.PI);
      rz += 0.55 * rl; rx += 0.18 * rl; y -= 0.05 * rl; x -= 0.04 * rl;
    }
    // ferrolho / bomba
    let cyc = 0;
    if (def.cycle && s.cycleT > 0) { cyc = Math.sin((1 - s.cycleT / def.cycle) * Math.PI); rz += (def.scope ? 0.3 : 0.08) * cyc; rx += 0.06 * cyc; }
    if (vg.pump) vg.pump.position.z = cyc * 12 * G;
    // pistola: ferrolho volta no tiro
    this.slideK = Math.max(0, this.slideK - dt * 14);
    if (vg.slide && s.arm.ammo > 0) vg.slide.position.z = this.slideK * 8 * G;
    // ponto vermelho: só olhando pela mira
    if (vg.dot) vg.dot.visible = ak > 0.4;
    // abaixar (cura, troca, granada)
    const lk = smooth(0, 1, this.lowerK);
    y -= 0.5 * lk; rx -= 0.7 * lk;
    this.holder.position.set(x, y, z);
    this.holder.rotation.set(rx, ry, rz, 'YXZ');
    this.holder.updateMatrix(); this.holder.updateMatrixWorld();
    // pente saindo e entrando
    if (vg.mag) {
      vg.mag.position.copy(vg.magHome);
      if (s.reloadT >= 0 && !def.shellReload) {
        const t = s.reloadT;
        if (t >= 0.22 && t < 0.45) vg.mag.position.y -= ((t - 0.22) / 0.23) ** 2 * 0.9;
        else if (t >= 0.45 && t < 0.72) vg.mag.position.y -= (1 - (t - 0.45) / 0.27) * 0.5;
      }
    }
    this.hands(dt, vg, cyc, leftOnly, armL >= 0.2);
    const M = this.holder.matrix;
    // clarão
    this.vflashT += dt / 0.05;
    if (this.vflashT < 1) {
      this.vflash.visible = true;
      this.vflash.position.copy(vg.muzzle).applyMatrix4(M);
      this.vflash.material.opacity = 1 - this.vflashT;
      this.vMuz.position.copy(this.vflash.position);
      this.vMuz.intensity = 14 * (1 - this.vflashT);
    } else { this.vflash.visible = false; this.vMuz.intensity = 0; }
  }

  private pistolQ(vg: GunModel) {
    return new THREE.Quaternion().setFromAxisAngle(X_AXIS, vg.gripTilt).multiply(Q_PISTOL_L);
  }

  /** Mão direita no punho, esquerda no guarda-mão (ou no pente, recarregando), mangas até sair da tela. */
  private hands(dt: number, vg: GunModel, cyc: number, leftOnly: boolean, leftOk: boolean) {
    const s = this.s, def = s.def, b = s.body;
    // mangas: refeitas quando o antebraço machuca (o sangue aparece no tecido)
    for (let side = 0; side < 2; side++) {
      const p = b.parts[side ? PT.FARMR : PT.FARML];
      const miss = p.total ? 1 - p.count / p.total : 0;
      const bucket = Math.min(4, Math.ceil(miss * 14));
      const lk = b.look;
      const key = `${lk.top}:${lk.camo}:${bucket}`;
      if (key !== this.sleeveKey[side]) {
        this.sleeveKey[side] = key;
        const m = side ? this.sleeveR : this.sleeveL;
        m.geometry.dispose();
        m.geometry = buildSleeve(lk, bucket / 4, side * 7 + 3);
      }
    }
    // mão do punho (a direita; sem o braço direito, a esquerda espelhada)
    const hr = this.handR;
    hr.visible = true;
    hr.position.copy(vg.grip);
    hr.rotation.set(vg.gripTilt, 0, 0);
    hr.scale.set(leftOnly ? -1 : 1, 1, 1);
    if (def.id === 'precisao' && cyc > 0) {
      // ferrolho: a mão vai até a alavanca e volta
      hr.position.lerp(_s1.set(5 * G, 4 * G, 6 * G), smooth(0, 0.5, cyc));
      hr.rotation.x += -0.5 * cyc; hr.rotation.z += -0.4 * cyc;
    }
    // mão de apoio
    const hl = this.handL;
    const support = !leftOnly && leftOk;
    hl.visible = support;
    if (support) {
      const t = s.reloadT;
      const target = def.hold === 2 && t < 0 ? this.qL : Q_ID;
      hl.quaternion.slerp(target, 1 - Math.exp(-dt * 14));
      hl.position.copy(vg.fore);
      if (vg.pump) hl.position.z += vg.pump.position.z;
      if (t >= 0 && !def.shellReload) {
        // pega o pente de baixo, leva até o bolso, traz o novo
        const mp = vg.mag ? vg.mag.position : vg.magHome;
        let low = -0.3;
        if (vg.mag) { if (!vg.mag.geometry.boundingBox) vg.mag.geometry.computeBoundingBox(); low = vg.mag.geometry.boundingBox!.min.y; }
        const well = _s1.set(mp.x, mp.y + low + 0.17, mp.z + 0.05);
        const pouch = _s2.copy(vg.magHome).add(_s3.set(-0.2, -1.1, 0.4));
        const from = t < 0.22 ? vg.fore : t < 0.45 ? well : t < 0.72 ? pouch : well;
        const to = t < 0.22 ? well : t < 0.45 ? pouch : t < 0.72 ? well : vg.fore;
        const seg = t < 0.22 ? t / 0.22 : t < 0.45 ? (t - 0.22) / 0.23 : t < 0.72 ? (t - 0.45) / 0.27 : (t - 0.72) / 0.28;
        hl.position.copy(from).lerp(to, smooth(0, 1, seg));
      } else if (def.shellReload && t >= 0) {
        // escopeta: cartucho por cartucho na janela de baixo
        const k = Math.abs(Math.sin(t * Math.PI * 2.2));
        hl.position.lerp(_s1.set(0, -0.12, -0.42), smooth(0, 1, Math.min(1, t * 6)) * (0.55 + 0.45 * k));
        hl.rotation.z = 0.3 * k;
      }
    }
    // mangas: do pulso até o cotovelo (sai da tela)
    const pistol = def.hold === 2;
    this.sleeveR.visible = !leftOnly;
    if (!leftOnly) this.placeSleeve(this.sleeveR, this.wristR, hr, pistol ? EL_RP : EL_R);
    this.sleeveL.visible = leftOnly || support;
    if (leftOnly) this.placeSleeve(this.sleeveL, this.wristR, hr, EL_RM);
    else if (support) this.placeSleeve(this.sleeveL, this.wristL, hl, pistol && s.reloadT < 0 ? EL_LP : EL_L);
  }

  private placeSleeve(m: THREE.Mesh, wrist: THREE.Vector3, hand: THREE.Object3D, dir: THREE.Vector3) {
    hand.updateMatrix();
    m.position.copy(wrist).applyMatrix4(hand.matrix);
    const y = dir;
    const x = _s1.copy(X_AXIS).addScaledVector(y, -X_AXIS.dot(y)).normalize();
    const z = _s2.crossVectors(x, y);
    _sm.makeBasis(x, y, z);
    m.quaternion.setFromRotationMatrix(_sm);
  }

  /** Ponto da arma (espaço da câmera da arma) → mundo, alinhado com o que aparece na tela. */
  private viewToWorld(pLocal: THREE.Vector3, out: THREE.Vector3) {
    const cam = this.g.render.camera;
    _v.copy(pLocal).applyMatrix4(this.holder.matrix);
    const d = _v.length();
    _v.applyMatrix4(this.vcam.projectionMatrix);
    out.set(_v.x, _v.y, 0.5).unproject(cam).sub(cam.position).normalize().multiplyScalar(d).add(cam.position);
    return out;
  }

  muzzle(out: THREE.Vector3) {
    if (!this.vgun || !this.holder.visible) return out.copy(this.g.render.camera.position).addScaledVector(this.s.aimD, 1.2);
    return this.viewToWorld(this.vgun.muzzle, out);
  }

  fired() {
    const def = this.s.def;
    const ak = this.adsK;
    const kick = def.kick * (0.75 + Math.random() * 0.5) * (1 - ak * 0.35);
    this.ctl.pitch += kick;
    this.ctl.yaw += (Math.random() - 0.5) * kick * 0.7;
    this.kickZV += 0.9 + def.kick * 25;
    this.kickRV += 2 + def.kick * 40;
    this.shake = Math.max(this.shake, def.kick * 3);
    this.vflashT = 0;
    this.slideK = 1;
  }

  eject(shell: boolean) {
    if (!this.vgun) return;
    const cam = this.g.render.camera;
    const p = this.viewToWorld(_a.set(0.07, 0.19, -0.2), new THREE.Vector3());
    _w.set(1, 0, 0).applyQuaternion(cam.quaternion);
    this.c.casing(p, _w.x * 4 + (Math.random() - .5), 3 + Math.random() * 1.5, _w.z * 4 + (Math.random() - .5), shell);
  }

  // ---------- lanterna ----------
  private flashlight(fp: boolean) {
    const s = this.s;
    const on = s.light && s.alive;
    // o vidro aceso da lanterna fica escondido na primeira pessoa (o brilho virava uma bola na mão)
    if (this.vgun?.lensGlow) this.vgun.lensGlow.visible = false;
    this.spot.shadow.autoUpdate = on;
    if (!on) { this.spot.intensity = 0; this.beam.visible = false; this.vSpill.intensity = 0; return; }
    const cam = this.g.render.camera;
    if (fp && this.vgun && this.holder.visible) {
      const lens = this.viewToWorld(this.vgun.lens, _a);
      this.spot.position.copy(lens);
      _w.set(0, 0, -1).transformDirection(this.holder.matrix).applyQuaternion(cam.quaternion);
      this.vSpill.position.copy(this.vgun.lens).applyMatrix4(this.holder.matrix).add(_v.set(0, 0.05, 0.1));
      this.vSpill.intensity = 0.6;
    } else {
      const m = s.rig.gunMat;
      this.spot.position.copy(s.arm.m3p.lens).applyMatrix4(m);
      _w.setFromMatrixColumn(m, 2).negate();
      this.vSpill.intensity = 0;
    }
    this.spot.target.position.copy(this.spot.position).addScaledVector(_w, 20);
    this.spot.target.updateMatrixWorld();
    this.spot.intensity = 70 * clamp(Math.pow(this.lightHitT / 14, 1.1), 0.3, 1);
    // com a luz volumétrica o facho aparece na própria neblina (e é cortado pelas paredes); sem ela, o cone de sempre
    const vol = this.g.render.vol;
    if (vol.enabled) vol.addSpotLight(this.spot, 3.6);
    this.beam.visible = !vol.enabled;
    this.beam.position.copy(this.spot.position);
    this.beam.quaternion.setFromUnitVectors(_v.set(0, 0, -1), _w);
  }

  /** A arma na mão recebe a luz da lua, dos postes perto e do próprio tiro. */
  private overlayLights() {
    const r = this.g.render, cam = r.camera;
    this.vHemi.color.copy(r.hemi.color); this.vHemi.groundColor.copy(r.hemi.groundColor); this.vHemi.intensity = r.hemi.intensity * 2.3;
    // lanterna batendo numa parede perto: a luz volta e clareia a arma
    let want = 0;
    if (this.s.light && this.s.alive) {
      const d = this.s.aimD, p = cam.position;
      const h = raycast(this.g.world, p.x, p.y, p.z, d.x, d.y, d.z, 26);
      const t = h ? h.t : 26;
      this.lightHitT += (t - this.lightHitT) * 0.25;
      want = 0.2 + 1.5 * Math.pow(Math.max(0, 1 - t / 24), 1.6);
    }
    this.bounceK += (want - this.bounceK) * 0.15;
    this.vBounce.position.set(0.1, 0.25, -2.2);
    this.vBounce.intensity = this.bounceK;
    this.vSun.color.copy(r.sun.color); this.vSun.intensity = r.sun.intensity * 1.15;
    // direção do sol no espaço da câmera
    _q.copy(cam.quaternion).invert();
    this.vSun.position.copy(r.sun.position).sub(r.sun.target.position).normalize().applyQuaternion(_q).multiplyScalar(5);
    this.vSun.target.position.set(0, 0, 0);
    this.vscene.environment = r.scene.environment;
    // os dois postes/fogos mais fortes daqui
    const ls = r.lampLights.filter((l) => l.intensity > 1).map((l) => ({ l, k: l.intensity / (1 + l.position.distanceToSquared(cam.position) * 0.02) })).sort((a, b) => b.k - a.k);
    for (let i = 0; i < this.vLamps.length; i++) {
      const v = this.vLamps[i], o = ls[i];
      if (!o) { v.intensity = 0; continue; }
      _v.copy(o.l.position).sub(cam.position);
      const d = _v.length();
      _v.normalize().applyQuaternion(_q).multiplyScalar(3);
      v.position.copy(_v);
      v.color.copy(o.l.color);
      v.intensity = o.l.intensity * Math.max(0, 1 - d / o.l.distance) ** 1.6 * 0.065;
    }
  }

  // ---------- dor ----------
  hurt(part: number, res: ShotResult | null, dx: number, dy: number, dz: number, _by: Soldier | null, power: number) {
    const absorbed = !!res && res.stopped && res.flesh === 0;
    const k = clamp(power / 25 + (res ? res.flesh / 30 : 0), 0.15, 1.4) * (absorbed ? 0.4 : 1);
    this.red = Math.min(1.2, this.red + 0.3 + k * 0.5);
    const yaw = this.s.yaw;
    const fx = -dx, fz = -dz;
    const rx = fx * Math.cos(yaw) - fz * Math.sin(yaw), fw = -fx * Math.sin(yaw) - fz * Math.cos(yaw);
    if (Math.hypot(rx, fw) > 0.01) this.redDir.set(rx, fw).normalize();
    void dy;
    this.shake = Math.max(this.shake, 0.18 + k * 0.3);
    this.ctl.pitch += (0.015 + k * 0.035) * (Math.random() < 0.7 ? 1 : -1);
    this.ctl.yaw += (Math.random() - .5) * 0.06 * k;
    this.blur = Math.max(this.blur, 0.25 * k + (part === PT.HEAD ? 0.7 : 0));
    this.muffle = Math.max(this.muffle, 0.3 + 0.35 * k);
    if (part === PT.HEAD) this.tin = Math.max(this.tin, absorbed ? 0.8 : 0.45);
    if (this.gaspCool <= 0) { this.g.sfx.gasp(Math.min(1, 0.45 + k * 0.5)); this.gaspCool = 0.35; }
    this.kickRV -= 2 * k;
  }

  whiz(power: number) {
    this.g.sfx.whiz(power);
    this.supp = Math.min(1, this.supp + 0.22 * power);
    this.shake = Math.max(this.shake, 0.06 * power);
  }

  blastNear(dist: number) {
    if (dist > 45) return;
    const k = 1 - dist / 45;
    this.tin = Math.max(this.tin, k * 1.1);
    this.muffle = Math.max(this.muffle, k * 0.95);
    this.shake = Math.max(this.shake, k * 1.3);
    this.blur = Math.max(this.blur, k * 0.8);
  }

  private effects(dt: number) {
    const s = this.s, b = s.body, r = this.g.render, sfx = this.g.sfx;
    this.gaspCool -= dt;
    this.red = Math.max(0, this.red - dt * 0.5);
    this.blur = Math.max(0, this.blur - dt * 0.9);
    this.supp = Math.max(0, this.supp - dt * 0.45);
    this.muffle = Math.max(0, this.muffle - dt * 0.3);
    this.tin = Math.max(0, this.tin - dt * 0.09);
    this.redDir.multiplyScalar(Math.exp(-dt * 0.8));
    const alive = s.alive;
    const lowB = alive ? smooth(0.85, 0.25, b.blood) : 1;
    const bleeding = alive && b.bleedRate > 0.004;
    const pulse = bleeding ? 0.5 + 0.5 * Math.sin(this.time * 6.5) : 0;
    const dead = this.deadT >= 0 ? smooth(0, 2.2, this.deadT) : 0;
    const U = r.grade.uniforms;
    U.uRed.value = Math.min(0.95, this.red * 0.85 + lowB * 0.25 + pulse * 0.1 * Math.min(1, b.bleedRate * 25) + dead * 0.3);
    U.uRedDir.value.copy(this.redDir);
    U.uBlur.value = Math.max(this.blur, lowB * 0.55 * (0.6 + 0.4 * Math.sin(this.time * 1.7)), this.supp * 0.25, dead * 0.6);
    U.uDark.value = Math.max(lowB * 0.75, dead * 0.85, this.scoped ? 0 : 0);
    U.uSat.value = Math.max(0.1, 1 - lowB * 0.7 - this.supp * 0.15 - dead * 0.6);
    sfx.setMuffle(Math.max(this.muffle, lowB * 0.55, dead * 0.8));
    sfx.setTinnitus(this.tin);
    if (alive) {
      const bpm = 72 + (1 - b.blood) * 85 + this.supp * 40 + (s.sprinting ? 25 : 0);
      sfx.heart(dt, bpm, clamp(lowB + this.red * 0.5 + this.supp * 0.3, 0, 1));
      sfx.breath(dt, 16 + (1 - this.stamina) * 22 + (1 - b.blood) * 14, clamp((1 - this.stamina) * 0.8 + lowB * 0.7, 0, 1));
      sfx.healLoop(s.healing);
    } else sfx.healLoop(false);
  }

  // ---------- morte ----------
  died(by: Soldier | null, how: string) {
    this.deadT = 0;
    this.killer = by && by !== this.s ? by.name : '';
    this.how = how;
    this.releaseAll();
    const HOW: Record<string, string> = { cabeça: 'tiro na cabeça', coração: 'coração', coluna: 'coluna', sangue: 'perdeu sangue demais', tronco: 'tronco', granada: 'granada', queda: 'queda', tiro: 'tiro' };
    this.onMsg?.(this.killer ? `${this.killer} te pegou` : 'Você caiu', HOW[how] ?? how);
  }

  private deathCam(dt: number) {
    this.deadT += dt;
    const cam = this.g.render.camera, pts = this.s.body.pts;
    const rx = pts[P.ROOT * 3], ry = pts[P.ROOT * 3 + 1], rz = pts[P.ROOT * 3 + 2];
    const a = this.s.yaw + this.deadT * 0.12;
    const k = smooth(0, 2.5, this.deadT);
    let dist = 2.5 + k * 3;
    const ux = Math.sin(a) * 0.6, uy = 0.75, uz = Math.cos(a) * 0.6;
    const l = Math.hypot(ux, uy, uz);
    const h = raycast(this.g.world, rx, ry + 0.5, rz, ux / l, uy / l, uz / l, dist + 0.5);
    if (h) dist = Math.max(0.6, h.t - 0.4);
    _v.set(rx + ux / l * dist, ry + 0.5 + uy / l * dist, rz + uz / l * dist);
    cam.position.lerp(_v, 1 - Math.exp(-dt * 2.5));
    _m.lookAt(cam.position, _w.set(rx, ry, rz), _a.set(0, 1, 0));
    _q.setFromRotationMatrix(_m);
    cam.quaternion.slerp(_q, 1 - Math.exp(-dt * 4));
    if (Math.abs(cam.fov - this.baseFov) > 0.01) { cam.fov = this.baseFov; cam.updateProjectionMatrix(); }
    for (const k2 of [PT.HEAD, PT.TORSO, PT.UARML, PT.UARMR, PT.FARML, PT.FARMR]) this.s.body.setVisible(k2, true);
    if (this.deadT > 9 && !this.c.over) this.c.respawn(this.s);
  }

  spawned() {
    this.deadT = -1;
    this.red = 0; this.blur = 0; this.supp = 0; this.muffle = 0; this.tin = 0; this.stamina = 1;
    this.eyeY = NaN; this.adsK = 0; this.lowerK = 1;
    this.lastYaw = this.s.yaw; this.lastPitch = 0;
    this.ctl.yaw = this.s.yaw; this.ctl.pitch = 0;
    this.shownAmmo = -1;
    this.onMsg?.('', '');
  }

  /** Lista curta das feridas (só aparece inspecionando). */
  wounds(): { label: string; state: string; k: number }[] {
    const out: { label: string; state: string; k: number }[] = [];
    const b = this.s.body;
    for (const p of b.parts) {
      const miss = p.total ? 1 - p.count / p.total : 0;
      if (!p.attached) { out.push({ label: PARTS[p.id].label, state: 'perdido', k: 1 }); continue; }
      if (miss < 0.005) continue;
      const bone = p.boneTotal ? 1 - p.boneCount / p.boneTotal : 0;
      const state = miss < 0.04 ? 'arranhão' : bone > 0.3 ? 'osso quebrado' : miss < 0.15 ? 'ferido' : 'grave';
      out.push({ label: PARTS[p.id].label, state, k: Math.min(1, miss * 3 + bone) });
    }
    return out.sort((a, c) => c.k - a.k);
  }

  /** câmera corporal (V) */
  bodycam = store.get<boolean>('bodycam') ?? false;
  private bodycamK = 0; private bcYaw = 0; private bcPitch = 0; private bcStep = 0;
  private camEl: HTMLElement | null = null; private camSec = -1;
  /** marcação de gravação no canto: REC, data e hora correndo */
  private camHud(on: boolean) {
    if (!on) { if (this.camEl) this.camEl.hidden = true; return; }
    if (!this.camEl) { this.camEl = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'bodycam' })); }
    this.camEl.hidden = false;
    const d = new Date(), sec = d.getSeconds();
    if (sec === this.camSec) return;
    this.camSec = sec;
    const p = (n: number) => String(n).padStart(2, '0');
    this.camEl.innerHTML = `<b>● REC</b><span>${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(sec)}</span><span>CAM 07 · UNIDADE 3</span>`;
  }
  /** óculos de visão noturna */
  nvgOn = false; private nvgT = 9;

  dispose() {
    this.g.render.setNvg(0); this.g.render.setCamLook(0); if (this.camEl) this.camEl.hidden = true;
    const r = this.g.render;
    r.overlay = null;
    this.spot.removeFromParent(); this.spot.target.removeFromParent(); this.spot.dispose();
    this.beam.removeFromParent(); (this.beam.material as THREE.Material).dispose();
    this.vgun?.dispose();
    this.vflash.material.dispose();
    const U = r.grade.uniforms;
    U.uRed.value = 0; U.uBlur.value = 0; U.uDark.value = 0; U.uSat.value = 1; U.uRedDir.value.set(0, 0);
    const cam = r.camera;
    cam.fov = 70; cam.updateProjectionMatrix();
    this.ctl.sens = this.baseSens;
  }
}
