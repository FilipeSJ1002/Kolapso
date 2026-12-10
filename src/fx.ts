import * as THREE from 'three';
import { liteK } from './perf';
import { GRAVITY } from './config';
import type { Flow } from './nature';

const _fv = new THREE.Vector3();

// Partículas de efeito (fumaça, poeira, fogo, faíscas) — quads instanciados virados para a câmera.
const T_SMOKE = 0, T_FIRE = 1, T_SPARK = 2, T_DUST = 3, T_SPRAY = 4, T_CLOUD = 5;

class SpriteSet {
  max: number; n = 0;
  pos: Float32Array; col: Float32Array; siz: Float32Array; rot: Float32Array;
  vel: Float32Array; life: Float32Array; maxLife: Float32Array; type: Uint8Array; grow: Float32Array;
  base: Float32Array; // cor base rgb + alfa inicial
  mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry;
  aPos: THREE.InstancedBufferAttribute; aCol: THREE.InstancedBufferAttribute; aSiz: THREE.InstancedBufferAttribute; aRot: THREE.InstancedBufferAttribute;

  constructor(scene: THREE.Scene, max: number, additive: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.siz = new Float32Array(max);
    this.rot = new Float32Array(max); this.vel = new Float32Array(max * 3); this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max); this.type = new Uint8Array(max); this.grow = new Float32Array(max);
    this.base = new Float32Array(max * 4);
    const g = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    g.index = q.index; g.attributes.position = q.attributes.position; g.attributes.uv = q.attributes.uv;
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSiz = new THREE.InstancedBufferAttribute(this.siz, 1).setUsage(THREE.DynamicDrawUsage);
    this.aRot = new THREE.InstancedBufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iCol', this.aCol);
    g.setAttribute('iSiz', this.aSiz); g.setAttribute('iRot', this.aRot);
    g.instanceCount = 0;
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`
        attribute vec3 iPos; attribute vec4 iCol; attribute float iSiz; attribute float iRot;
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vLump;
        void main(){
          vUv = uv; vCol = iCol; vSeed = iRot;
          vLump = smoothstep(0.18, 0.3, iSiz) * 0.12;   // faísca miúda é um pontinho redondo; fumaça e fogo têm borda irregular
          vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
          float c = cos(iRot), s = sin(iRot);
          vec2 p = mat2(c, -s, s, c) * position.xy * iSiz;
          mv.xy += p;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vLump;
        void main(){
          vec2 q = vUv - 0.5;
          float r = length(q) * 2.0;
          float lump = vLump * sin(atan(q.y, q.x) * 5.0 + vSeed * 3.0);
          float a = (1.0 - smoothstep(0.35, 1.0, r + lump)) * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
        }`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 4 : 3;
    scene.add(this.mesh);
  }

  spawn(type: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, r: number, g: number, b: number, a: number, grow = 1) {
    let i = this.n;
    const cap = (this.max * liteK()) | 0;
    if (i >= cap) i = (Math.random() * cap) | 0; else this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.siz[i] = size; this.rot[i] = Math.random() * 6.28;
    this.life[i] = 0; this.maxLife[i] = life; this.type[i] = type; this.grow[i] = grow;
    this.base[i * 4] = r; this.base[i * 4 + 1] = g; this.base[i * 4 + 2] = b; this.base[i * 4 + 3] = a;
  }

  kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] = this.pos[j * 3 + k]; this.vel[i * 3 + k] = this.vel[j * 3 + k]; }
    for (let k = 0; k < 4; k++) this.base[i * 4 + k] = this.base[j * 4 + k];
    this.siz[i] = this.siz[j]; this.rot[i] = this.rot[j]; this.life[i] = this.life[j];
    this.maxLife[i] = this.maxLife[j]; this.type[i] = this.type[j]; this.grow[i] = this.grow[j];
  }

  update(dt: number, light: THREE.Color, flow: Flow | null = null) {
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      if (t >= 1) { this.kill(i); i--; continue; }
      const ty = this.type[i];
      const v = i * 3;
      // tornado: poeira e fumaça por perto entram no giro
      if (flow && ty !== T_SPARK && ty !== T_FIRE) {
        const rate = flow(this.pos[v], this.pos[v + 1], this.pos[v + 2], _fv);
        if (rate > 0) {
          const a = 1 - Math.exp(-rate * dt * 0.8);
          this.vel[v] += (_fv.x - this.vel[v]) * a; this.vel[v + 1] += (_fv.y * 0.6 - this.vel[v + 1]) * a; this.vel[v + 2] += (_fv.z - this.vel[v + 2]) * a;
        }
      }
      if (ty === T_SPARK) { this.vel[v + 1] -= GRAVITY * 0.6 * dt; }
      else if (ty === T_SMOKE) { this.vel[v + 1] += 3.2 * dt; const k = 1 - 1.6 * dt; this.vel[v] *= k; this.vel[v + 1] *= k; this.vel[v + 2] *= k; }
      else if (ty === T_FIRE) { this.vel[v + 1] += 6 * dt; const k = 1 - 3.0 * dt; this.vel[v] *= k; this.vel[v + 1] *= k; this.vel[v + 2] *= k; }
      else if (ty === T_CLOUD) { this.vel[v + 1] += 0.35 * dt; const k = 1 - 0.85 * dt; this.vel[v] *= k; this.vel[v + 1] *= k; this.vel[v + 2] *= k; }
      else if (ty === T_SPRAY) { this.vel[v + 1] -= GRAVITY * 0.45 * dt; const k = 1 - 0.7 * dt; this.vel[v] *= k; this.vel[v + 1] *= k; this.vel[v + 2] *= k; }
      else { this.vel[v + 1] += 0.6 * dt; const k = 1 - 2.2 * dt; this.vel[v] *= k; this.vel[v + 1] *= k; this.vel[v + 2] *= k; }
      this.pos[v] += this.vel[v] * dt; this.pos[v + 1] += this.vel[v + 1] * dt; this.pos[v + 2] += this.vel[v + 2] * dt;
      this.siz[i] = Math.max(0, this.siz[i] + this.grow[i] * dt);
      this.rot[i] += dt * 0.4;
      const c = i * 4;
      let r = this.base[c], g = this.base[c + 1], b = this.base[c + 2], a = this.base[c + 3];
      if (ty === T_FIRE) {
        // amarelo -> laranja -> fumaça escura
        const k = Math.min(1, t * 1.6);
        r = r * (1 - k) + 0.25 * k; g = g * Math.max(0, 1 - k * 1.2) + 0.08 * k; b = b * Math.max(0, 1 - k * 1.4) + 0.05 * k;
        a *= (1 - t) * (1 - t);
      } else if (ty === T_SPARK) {
        a *= 1 - t;
      } else if (ty === T_CLOUD) {
        r *= light.r; g *= light.g; b *= light.b;
        a *= t < 0.08 ? t / 0.08 : t < 0.55 ? 1 : Math.pow((1 - t) / 0.45, 1.6);
      } else {
        r *= light.r; g *= light.g; b *= light.b;
        a *= t < 0.15 ? t / 0.15 : (1 - t) * (1 - t) / 0.7225;
      }
      this.col[c] = r; this.col[c + 1] = g; this.col[c + 2] = b; this.col[c + 3] = a;
    }
    this.geo.instanceCount = this.n;
    for (const at of [this.aPos, this.aCol, this.aSiz, this.aRot]) {
      at.clearUpdateRanges(); at.addUpdateRange(0, this.n * at.itemSize); at.needsUpdate = true;
    }
  }
}

export class FX {
  smoke: SpriteSet; glow: SpriteSet;
  light = new THREE.Color(1, 1, 1);
  constructor(scene: THREE.Scene) {
    this.smoke = new SpriteSet(scene, 4000, false);
    this.glow = new SpriteSet(scene, 3000, true);
  }
  get busy() { return this.smoke.n + this.glow.n > 0; }

  dust(x: number, y: number, z: number, r: number, g: number, b: number, n: number, spread = 2, size = 3) {
    for (let i = 0; i < n; i++) {
      this.smoke.spawn(T_DUST, x + (Math.random() - .5) * spread, y + (Math.random() - .5) * spread, z + (Math.random() - .5) * spread,
        (Math.random() - .5) * 6, Math.random() * 4, (Math.random() - .5) * 6,
        size * (0.6 + Math.random() * 0.8), 1.2 + Math.random() * 1.4, r, g, b, 0.45, size * 1.2);
    }
  }

  /** Nuvem de desabamento: grande, lenta, demora a sumir e rola pela rua. */
  cloud(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, r: number, g: number, b: number, a = 0.5, grow = 2) {
    this.smoke.spawn(T_CLOUD, x, y, z, vx, vy, vz, size, life, r, g, b, a, grow);
  }

  /** Penas/tufos de lã soltando quando um bicho leva um susto. */
  feathers(x: number, y: number, z: number, n: number, r = 1, g = 1, b = 1) {
    for (let i = 0; i < n; i++) {
      this.smoke.spawn(T_DUST, x + (Math.random() - .5) * 1.5, y + (Math.random() - .5) * 1.5, z + (Math.random() - .5) * 1.5,
        (Math.random() - .5) * 7, 2 + Math.random() * 4, (Math.random() - .5) * 7,
        0.35 + Math.random() * 0.35, 0.9 + Math.random() * 0.9, r * 0.98, g * 0.97, b * 0.94, 0.9, 0.2);
    }
  }

  /** Estrelinha amarela de quem ficou tonto. */
  star(x: number, y: number, z: number) {
    this.glow.spawn(T_SPARK, x, y, z, (Math.random() - .5) * 1.6, 2.5 + Math.random() * 1.5, (Math.random() - .5) * 1.6,
      0.32 + Math.random() * 0.15, 0.55 + Math.random() * 0.3, 3.4, 2.8, 0.5, 1, -0.1);
  }

  /** Brilhinho quente e leve (farelo voltando para o lugar). */
  glint(x: number, y: number, z: number) {
    this.glow.spawn(T_SPARK, x, y, z, (Math.random() - .5) * 1.2, 1.5 + Math.random() * 1.5, (Math.random() - .5) * 1.2,
      0.16 + Math.random() * 0.12, 0.4 + Math.random() * 0.4, 2.6, 2.3, 1.6, 1, -0.15);
  }

  /** Puf! (bichinho voltando para casa) */
  poof(x: number, y: number, z: number) {
    this.dust(x, y, z, 0.98, 0.97, 0.95, 8, 2, 2.4);
    for (let i = 0; i < 5; i++) this.star(x + (Math.random() - .5) * 2, y + Math.random(), z + (Math.random() - .5) * 2);
  }

  /** Borrifo branquinho quando algo cai na água. */
  splash(x: number, y: number, z: number, power: number) {
    const n = Math.min(10, 2 + (power / 6) | 0);
    for (let i = 0; i < n; i++) {
      this.smoke.spawn(T_DUST, x + (Math.random() - .5) * 1.2, y + 0.2, z + (Math.random() - .5) * 1.2,
        (Math.random() - .5) * 5, 3 + Math.random() * power * 0.25, (Math.random() - .5) * 5,
        0.7 + Math.random() * 0.8, 0.5 + Math.random() * 0.5, 0.92, 0.97, 1.0, 0.55, 2.2);
    }
  }

  /** Espuma da esteira de um barco: rente à água, abre devagar e some. */
  wake(x: number, y: number, z: number, size: number, vx = 0, vz = 0) {
    this.smoke.spawn(T_DUST, x, y, z, vx + (Math.random() - .5) * 1.2, -0.2, vz + (Math.random() - .5) * 1.2,
      size * (0.55 + Math.random() * 0.5), 1.6 + Math.random() * 1.4, 0.93, 0.97, 1.0, 0.42, size * 0.7);
  }

  /** Coroa de água: algo grande caiu no mar (power ≈ velocidade × peso). */
  bigSplash(x: number, y: number, z: number, power: number, width = 3) {
    const n = Math.min(110, 18 + power * 1.1) | 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, rr = width * (0.4 + Math.random() * 0.8);
      const s = 3 + Math.random() * (2 + power * 0.12), up = 6 + Math.random() * Math.min(42, 6 + power * 0.5);
      this.smoke.spawn(T_SPRAY, x + Math.cos(a) * rr, y + Math.random(), z + Math.sin(a) * rr,
        Math.cos(a) * s, up, Math.sin(a) * s,
        1.1 + Math.random() * 1.6, 1.3 + Math.random() * 1.3, 0.93, 0.97, 1.0, 0.75, 1.4);
    }
    // coluna no meio
    for (let i = 0; i < Math.min(16, 3 + power * 0.15); i++)
      this.smoke.spawn(T_SPRAY, x + (Math.random() - .5) * width, y, z + (Math.random() - .5) * width,
        (Math.random() - .5) * 2, 14 + Math.random() * Math.min(50, power * 0.7), (Math.random() - .5) * 2,
        1.6 + Math.random() * 1.6, 1.6 + Math.random(), 0.95, 0.98, 1.0, 0.7, 1.8);
    // névoa baixa
    for (let i = 0; i < Math.min(30, 6 + power * 0.3); i++) {
      const a = Math.random() * 6.283, rr = width * (0.8 + Math.random() * 1.8);
      this.smoke.spawn(T_DUST, x + Math.cos(a) * rr, y + 0.5 + Math.random() * 2, z + Math.sin(a) * rr,
        Math.cos(a) * 4, 1 + Math.random() * 2, Math.sin(a) * 4,
        3 + Math.random() * 3, 2 + Math.random() * 2, 0.94, 0.97, 1.0, 0.4, 2.5);
    }
  }

  sparks(x: number, y: number, z: number, n: number, nx = 0, ny = 1, nz = 0, speed = 18, hot = 1) {
    for (let i = 0; i < n; i++) {
      const vx = nx * speed * Math.random() + (Math.random() - .5) * speed;
      const vy = ny * speed * Math.random() + (Math.random() - .5) * speed + 4;
      const vz = nz * speed * Math.random() + (Math.random() - .5) * speed;
      this.glow.spawn(T_SPARK, x, y, z, vx, vy, vz, 0.09 + Math.random() * 0.09, 0.25 + Math.random() * 0.45,
        7 * hot, 3.6 * hot, 1.1 * hot, 1, -0.12);
    }
  }

  explosion(x: number, y: number, z: number, r: number) {
    const n = Math.min(60, 10 + r * 3) | 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 2 - 0.3, s = r * (1.2 + Math.random() * 2.2);
      this.glow.spawn(T_FIRE, x, y, z, Math.cos(a) * s * Math.cos(e), Math.abs(Math.sin(e)) * s + 3, Math.sin(a) * s * Math.cos(e),
        r * (0.5 + Math.random() * 0.6), 0.45 + Math.random() * 0.5, 9, 5.5, 2.2, 1, r * 0.9);
    }
    const ns = Math.min(80, 16 + r * 4) | 0;
    for (let i = 0; i < ns; i++) {
      const a = Math.random() * 6.28, s = r * (0.4 + Math.random() * 1.4);
      const g = 0.28 + Math.random() * 0.18;
      this.smoke.spawn(T_SMOKE, x + (Math.random() - .5) * r, y + Math.random() * r * 0.6, z + (Math.random() - .5) * r,
        Math.cos(a) * s, 2 + Math.random() * r * 0.7, Math.sin(a) * s,
        r * (0.7 + Math.random() * 0.9), 2.5 + Math.random() * 3.5, g, g * 0.95, g * 0.92, 0.6, r * 0.45);
    }
    this.sparks(x, y, z, Math.min(160, r * 9) | 0, 0, 0.6, 0, r * 4, 1.3);
  }

  fireTrail(x: number, y: number, z: number, size: number) {
    this.glow.spawn(T_FIRE, x + (Math.random() - .5), y + (Math.random() - .5), z + (Math.random() - .5),
      (Math.random() - .5) * 3, Math.random() * 2, (Math.random() - .5) * 3, size, 0.35 + Math.random() * 0.25, 8, 4.4, 1.6, 1, size * 1.5);
    if (Math.random() < 0.5)
      this.smoke.spawn(T_SMOKE, x, y, z, (Math.random() - .5) * 2, 1, (Math.random() - .5) * 2, size * 1.2, 1.8, 0.3, 0.28, 0.27, 0.45, size * 0.8);
  }

  /** Labareda de um voxel em chamas. */
  flame(x: number, y: number, z: number, s: number) {
    this.glow.spawn(T_FIRE, x + (Math.random() - .5) * 0.8, y + Math.random() * 0.5, z + (Math.random() - .5) * 0.8,
      (Math.random() - .5) * 1.2, 2 + Math.random() * 2.5, (Math.random() - .5) * 1.2,
      s * (0.7 + Math.random() * 0.6), 0.45 + Math.random() * 0.35, 4.2, 1.7, 0.4, 0.8, -s * 0.9);
  }

  /** Fumaça escura de incêndio, sobe devagar e se espalha. */
  fireSmoke(x: number, y: number, z: number, s: number) {
    const g = 0.16 + Math.random() * 0.12;
    this.smoke.spawn(T_SMOKE, x + (Math.random() - .5) * 2, y + 1, z + (Math.random() - .5) * 2,
      (Math.random() - .5) * 1.5, 2.5 + Math.random() * 2, (Math.random() - .5) * 1.5,
      s * (0.8 + Math.random() * 0.6), 3 + Math.random() * 3, g, g * 0.95, g * 0.9, 0.42, s * 0.7);
  }

  /** Vapor branquinho quando a água apaga o fogo. */
  steam(x: number, y: number, z: number) {
    for (let i = 0; i < 3; i++)
      this.smoke.spawn(T_SMOKE, x + (Math.random() - .5), y + 0.5, z + (Math.random() - .5),
        (Math.random() - .5) * 2, 3 + Math.random() * 3, (Math.random() - .5) * 2,
        1.2 + Math.random(), 1.4 + Math.random(), 0.95, 0.96, 0.98, 0.5, 2.4);
  }

  /** Brasa que sobe quando um voxel termina de queimar. */
  ember(x: number, y: number, z: number) {
    this.glow.spawn(T_SPARK, x, y, z, (Math.random() - .5) * 3, 4 + Math.random() * 5, (Math.random() - .5) * 3,
      0.25 + Math.random() * 0.2, 0.8 + Math.random() * 0.8, 5, 2, 0.5, 1, -0.15);
  }

  /** Vento que carrega a poeira e a fumaça (tornado); null = ar parado. */
  flow: Flow | null = null;

  update(dt: number) {
    this.smoke.update(dt, this.light, this.flow);
    this.glow.update(dt, this.light);
  }

  clear() { this.smoke.n = 0; this.glow.n = 0; this.smoke.geo.instanceCount = 0; this.glow.geo.instanceCount = 0; this.flow = null; }
}
