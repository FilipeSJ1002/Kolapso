// Vitrine 3D do menu (Arsenal e Vestiário): a arma ou o soldado girando devagar à direita,
// desenhados por cima do jogo que continua rodando atrás.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Render } from '../render';
import { buildGun, gunById, type GunModel } from './guns';
import { Body, type Look } from './body';

function backdropTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(4,6,9,0.62)');
  gr.addColorStop(0.55, 'rgba(4,6,9,0.42)');
  gr.addColorStop(1, 'rgba(4,6,9,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Preview {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  private gun: GunModel | null = null;
  private pivot = new THREE.Group();
  private gunKey = '';
  private body: Body | null = null;
  private lookKey = '';
  private yaw = 0;
  /** tamanho da arma (maior lado), para enquadrar pistola e fuzil do mesmo jeito */
  private gunLen = 3;
  private kind: 'gun' | 'body' | null = null;
  private backdrop: THREE.Mesh;
  /** arrastar com o mouse gira */
  spin = 0;

  constructor(private r: Render) {
    // luz de estúdio: chave quente, recorte frio bem de leve, sem tingir de azul
    const hemi = new THREE.HemisphereLight(0xf4f0ea, 0x2c2622, 1.2);
    const key = new THREE.DirectionalLight(0xfff1e0, 3.4);
    key.position.set(-3, 5, 6);
    const rim = new THREE.DirectionalLight(0xd6e2ff, 1.9);
    rim.position.set(4, 3, -6);
    const fill = new THREE.PointLight(0xffd2a0, 5, 30, 1.5);
    fill.position.set(1, -2, 2);
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: backdropTex(), transparent: true, depthWrite: false, toneMapped: false }));
    this.backdrop.renderOrder = -1;
    this.scene.add(hemi, key, rim, fill, this.backdrop, this.pivot);
  }

  showGun(id: string, color: number) {
    const key = id + ':' + color;
    if (key !== this.gunKey) {
      if (this.gun) { this.gun.group.removeFromParent(); this.gun.dispose(); }
      this.gun = buildGun(gunById(id), color);
      this.gun.setAmmo(this.gun.def.mag);
      // gira em volta do meio da arma, não do punho
      const box = new THREE.Box3().setFromObject(this.gun.group);
      const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
      this.gun.group.position.copy(c).negate();
      this.gunLen = Math.max(sz.x, sz.y, sz.z);
      this.pivot.add(this.gun.group);
      this.gunKey = key;
    }
    this.setKind('gun');
  }

  showBody(look: Look) {
    const key = JSON.stringify(look);
    if (!this.body) {
      this.body = new Body(look, 0);
      this.body.remeshBudget = 99;
      this.scene.add(this.body.group);
    } else if (key !== this.lookKey) this.body.setLook(look, 0);
    this.lookKey = key;
    this.setKind('body');
  }

  private setKind(k: 'gun' | 'body') {
    if (k !== this.kind) this.yaw = k === 'gun' ? Math.PI / 2 - 0.5 : -0.5; // arma de lado, boneco de frente
    this.kind = k;
    this.envOnce();
    this.pivot.visible = k === 'gun';
    if (this.body) this.body.group.visible = k === 'body';
    this.r.overlay = { scene: this.scene, camera: this.camera };
  }

  /** reflexo de estúdio para o metal da arma brilhar como metal */
  private envOnce() {
    if (this.scene.environment) return;
    const pm = new THREE.PMREMGenerator(this.r.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pm.dispose();
  }

  hide() {
    this.kind = null;
    if (this.r.overlay?.scene === this.scene) this.r.overlay = null;
  }

  get on() { return this.kind !== null; }

  update(dt: number) {
    if (!this.kind) return;
    const cam = this.camera, main = this.r.camera;
    if (cam.aspect !== main.aspect) { cam.aspect = main.aspect; cam.updateProjectionMatrix(); }
    this.yaw += dt * 0.35 + this.spin;
    this.spin *= Math.exp(-dt * 5);
    // fica do lado direito da tela, longe do texto
    const half = Math.tan((cam.fov * Math.PI) / 360);
    const wide = Math.min(1.9, cam.aspect);
    if (this.kind === 'gun' && this.gun) {
      // a arma ocupa uns 40% da largura da tela, seja pistola ou fuzil
      const d = Math.max(3.8, this.gunLen / (0.8 * half * wide)), x = half * wide * d * 0.46;
      this.pivot.position.set(x, -0.04 * d, -d);
      this.pivot.rotation.set(0.12, this.yaw, 0, 'YXZ');
      this.placeBackdrop(x, 0, d, d * 0.85);
    } else if (this.kind === 'body' && this.body) {
      const d = 17, x = half * wide * d * 0.46;
      this.body.restPose(x, -3.45, -d, this.yaw);
      this.body.update(0, null);
      this.placeBackdrop(x, 0, d, 11);
    }
  }

  private placeBackdrop(x: number, y: number, d: number, s: number) {
    const b = this.backdrop;
    b.position.set(x * 1.35, y, -d * 1.35);
    b.scale.set(s * 1.35, s * 1.35, 1);
  }

  dispose() {
    this.hide();
    this.scene.environment?.dispose();
    this.gun?.dispose();
    this.body?.dispose();
  }
}
