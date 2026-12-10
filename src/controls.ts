import * as THREE from 'three';
import { SX, SZ } from './config';
import type { World } from './world';

/** Câmera voadora: WASD + mouse. Com pointer lock mira no centro; sem ele, mira no cursor e gira com botão direito. */
export class Controls {
  yaw = 0; pitch = -0.35;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  keys = new Set<string>();
  locked = false;
  rightDrag = false;
  mouse = new THREE.Vector2(0, 0);
  enabled = false;
  sens = 0.0022;
  skipMove = 0;
  /** Modo toque: mira no centro e anda pelo joystick virtual. */
  touch = false;
  stick = new THREE.Vector2();
  /** Toque rápido: mira no ponto tocado (coordenadas de -1 a 1) enquanto a ferramenta dispara. */
  tapAim: THREE.Vector2 | null = null;
  onLockChange: ((locked: boolean) => void) | null = null;
  /** Dirigindo: quem posiciona a câmera é o caminhão (WASD não voa). */
  follow = false;
  /** Última vez que a pessoa girou a câmera (para a câmera do caminhão não brigar com ela). */
  lastLook = 0;
  /** Menu rápido aberto: o mouse escolhe a ferramenta em vez de girar a câmera. */
  lookFrozen = false;
  /** Combate sem trava do mouse (a página não deixou): o movimento do mouse gira a câmera assim mesmo. */
  freeLook = false;
  /** Analógico esquerdo do controle (x: direita, y: para baixo; de -1 a 1). */
  padMove = new THREE.Vector2();
  /** Jogando no controle: mira no centro, sem precisar travar o mouse. */
  padPlay = false;

  constructor(public canvas: HTMLCanvasElement, public camera: THREE.PerspectiveCamera, public world: World) {
    addEventListener('keydown', (e) => { if (!e.repeat) this.keys.add(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.rightDrag = false; });
    addEventListener('mousemove', (e) => {
      // travado = jogando (sandbox ou combate; o combate não liga `enabled`, que é da câmera voadora)
      if (!this.enabled && !this.locked && !this.freeLook) return;
      const r = canvas.getBoundingClientRect();
      this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (this.locked || this.rightDrag || this.freeLook) {
        // ignora o primeiro movimento depois de travar e saltos absurdos (bug de alguns navegadores)
        if (this.skipMove > 0) { this.skipMove--; return; }
        if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
        if (this.lookFrozen) return;
        if (e.movementX || e.movementY) this.lastLook = performance.now();
        this.yaw -= e.movementX * this.sens;
        this.pitch -= e.movementY * this.sens;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.skipMove = 1;
      this.onLockChange?.(this.locked);
    });
  }

  async lock(): Promise<boolean> {
    try {
      const p = (this.canvas.requestPointerLock as any)({ unadjustedMovement: false });
      if (p && typeof p.then === 'function') await p;
      return true;
    } catch {
      try { const p2 = this.canvas.requestPointerLock() as any; if (p2?.then) await p2; return true; } catch { return false; }
    }
  }

  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  /** Raio de mira: centro da tela (travado) ou cursor. */
  aim(origin: THREE.Vector3, dir: THREE.Vector3) {
    origin.copy(this.camera.position);
    if (this.tapAim) { dir.set(this.tapAim.x, this.tapAim.y, 0.5).unproject(this.camera).sub(origin).normalize(); return; }
    if (this.locked || this.touch || this.padPlay) { this.forward(dir); return; }
    dir.set(this.mouse.x, this.mouse.y, 0.5).unproject(this.camera).sub(origin).normalize();
  }

  lookAt(target: THREE.Vector3) {
    const d = target.clone().sub(this.pos).normalize();
    this.pitch = Math.asin(d.y);
    this.yaw = Math.atan2(-d.x, -d.z);
  }

  update(dt: number) {
    if (this.follow) {
      this.camera.position.copy(this.pos);
      this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      return;
    }
    const k = this.keys;
    const f = this.forward(new THREE.Vector3());
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const want = new THREE.Vector3();
    if (this.enabled) {
      if (k.has('KeyW') || k.has('ArrowUp')) want.add(f);
      if (k.has('KeyS') || k.has('ArrowDown')) want.sub(f);
      if (k.has('KeyD') || k.has('ArrowRight')) want.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) want.sub(right);
      if (k.has('Space')) want.y += 1;
      if (k.has('KeyC') || k.has('ControlLeft')) want.y -= 1;
    }
    let speed = k.has('ShiftLeft') || k.has('ShiftRight') ? 75 : 26;
    if (want.lengthSq() > 0) want.normalize().multiplyScalar(speed);
    // joystick: inclinação controla a velocidade (empurrar até a borda corre)
    const st = this.stick.lengthSq() >= this.padMove.lengthSq() ? this.stick : this.padMove;
    const sl = st.length();
    if (this.enabled && sl > 0.08) {
      speed = k.has('ShiftLeft') ? 75 : sl > 0.95 ? 60 : 26 * Math.min(1, sl / 0.8);
      const fh = new THREE.Vector3(f.x, f.y, f.z);
      want.addScaledVector(fh, -st.y * speed / Math.max(1, sl)).addScaledVector(right, st.x * speed / Math.max(1, sl));
    }
    this.vel.lerp(want, 1 - Math.exp(-dt * 9));
    // colisão simples com os voxels, eixo por eixo
    const p = this.pos, w = this.world, r = 0.9;
    const blocked = (x: number, y: number, z: number) =>
      w.solid(Math.floor(x), Math.floor(y), Math.floor(z)) || w.solid(Math.floor(x), Math.floor(y - r), Math.floor(z));
    for (let a = 0; a < 3; a++) {
      const d = this.vel.getComponent(a) * dt;
      if (!d) continue;
      const np = p.clone(); np.setComponent(a, np.getComponent(a) + d + Math.sign(d) * r);
      if (blocked(np.x, np.y, np.z)) { this.vel.setComponent(a, 0); continue; }
      p.setComponent(a, p.getComponent(a) + d);
    }
    p.x = Math.max(-220, Math.min(SX + 220, p.x));
    p.z = Math.max(-220, Math.min(SZ + 220, p.z));
    p.y = Math.max(-60, Math.min(360, p.y));
    this.camera.position.copy(p);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }
}
