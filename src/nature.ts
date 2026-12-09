// Poderes da natureza: Tornado (funil que anda sozinho, arranca telhados e levanta carros),
// Terremoto (o chão ondula, racha e derruba prédios) e Tsunami (onda gigante que varre o mapa).
import * as THREE from 'three';
import { SX, SY, SZ, DY, DZ } from './config';
import { KIND, K_TERRAIN, K_GRANULAR, K_STRUCT, K_BEDROCK, K_LIQUID, K_VEH, LEAFY, GLASSY, HARD, SOUND, M, voxelColorLinear } from './materials';
import { P_NOSETTLE } from './debris';
import { GRP_SHIFT, type World } from './world';
import { QUAKE_U, U } from './render';
import { addRipple, SEA_U } from './waves';
import type { Game } from './game';
import { BR } from './gen_bridge';

/** Campo de vento/água: escreve em `out` a velocidade que o fluxo quer dar a quem está em (x,y,z) e devolve
 *  o quanto ele "pega" (1/s; 0 = fora do alcance). Cacos, pedaços, carros, bichos e poeira seguem o mesmo campo. */
export type Flow = (x: number, y: number, z: number, out: THREE.Vector3) => number;

const _f = new THREE.Vector3(), _c2 = new THREE.Vector2(), _col = new Float32Array(3);
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrapA = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

/** Altura do chão (sem contar construções) na coluna: topo do terreno, areia, rocha ou água. */
export function groundAt(w: World, x: number, z: number): number {
  const xi = Math.max(0, Math.min(SX - 1, Math.floor(x))), zi = Math.max(0, Math.min(SZ - 1, Math.floor(z)));
  const mat = w.mat, o = xi + DZ * zi;
  for (let y = SY - 1; y >= 0; y--) {
    const m = mat[o + DY * y];
    if (!m) continue;
    const k = KIND[m];
    if (k === K_TERRAIN || k === K_BEDROCK || k === K_GRANULAR || k === K_LIQUID) return y + 1;
  }
  return 0;
}

// ruído periódico em x (o funil é um cilindro: a costura em u = 0/1 não pode aparecer)
const PNOISE = /* glsl */`
  float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float pn(vec2 p, float P){
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = mod(i.x, P), b = mod(i.x + 1.0, P);
    return mix(mix(th(vec2(a, i.y)), th(vec2(b, i.y)), f.x), mix(th(vec2(a, i.y + 1.0)), th(vec2(b, i.y + 1.0)), f.x), f.y);
  }`;

// centro do funil em cada altura h (0 chão, 1 nuvem): inclinado para trás e serpenteando (igual no JS: centerAt)
const CENTER = /* glsl */`
  vec2 cAt(float h){ return uLean * h * h + vec2(sin(h * 5.0 + uTime * 0.9), cos(h * 4.3 + uTime * 0.7)) * uSway * h * (1.0 - h) * 4.0; }`;

const funnelVS = /* glsl */`
  #include <common>
  #include <fog_pars_vertex>
  uniform vec3 uBase; uniform float uTop, uBot, uRb, uRt, uTime, uSway, uLump; uniform vec2 uLean;
  varying vec2 vUV; varying vec3 vN; varying vec3 vWP; varying float vV;
  ${CENTER}
  void main(){
    float u = position.x + 0.5, v = position.y + 0.5;
    float ang = u * 6.2831853;
    float y = mix(uBot, uTop, v);
    float H = max(1.0, uTop - uBase.y);
    float h = clamp((y - uBase.y) / H, 0.0, 1.0);
    float R = mix(uRb, uRt, pow(h, 1.8));
    // calombos subindo pelo funil (o ar girando não é um tubo liso)
    R *= 1.0 + uLump * (0.09 * sin(h * 23.0 - uTime * 3.1 + ang * 2.0) + 0.05 * sin(h * 47.0 + uTime * 5.3 - ang * 3.0));
    vec2 c = cAt(h);
    vec3 p = vec3(uBase.x + c.x + cos(ang) * R, y, uBase.z + c.y + sin(ang) * R);
    vN = normalize(vec3(cos(ang), -(uRt - uRb) / H, sin(ang)));
    vUV = vec2(u, h); vWP = p; vV = v;
    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const funnelFS = /* glsl */`
  #include <common>
  #include <fog_pars_fragment>
  uniform float uTime, uK, uSpin, uAlpha, uTwist, uScale, uProfB, uProfT;
  uniform vec3 uSunDir, uSun, uAmb, uCol, uCol2;
  varying vec2 vUV; varying vec3 vN; varying vec3 vWP; varying float vV;
  ${PNOISE}
  void main(){
    float h = vUV.y;
    // faixas girando (mais rápido embaixo) e torcidas em hélice
    float sh = (-uTime * uSpin * (1.5 - h * 0.7) + h * uTwist) / 6.2831853;
    float P1 = 9.0 * uScale, P2 = 19.0 * uScale, P3 = 41.0 * uScale;
    float s1 = pn(vec2(vUV.x * P1 + sh * P1, h * 3.0 - uTime * 0.55), P1);
    float s2 = pn(vec2(vUV.x * P2 + sh * P2, h * 9.0 - uTime * 1.2), P2);
    float s3 = pn(vec2(vUV.x * P3 + sh * P3, h * 25.0 - uTime * 2.3), P3);
    float n = s1 * 0.55 + s2 * 0.3 + s3 * 0.15;
    vec3 V = normalize(cameraPosition - vWP);
    vec3 N = normalize(vN);
    float ndv = abs(dot(N, V));
    // de lado o olhar atravessa mais ar: a borda fica mais densa que o meio
    float dens = (0.3 + 0.95 * n) * (0.72 + 0.65 * pow(1.0 - ndv, 1.3));
    dens *= mix(uProfB, uProfT, smoothstep(0.0, 0.35, h));
    dens *= smoothstep(0.0, 0.035, vV) * (1.0 - smoothstep(0.9, 1.0, vV));
    float a = clamp(dens * uAlpha * uK, 0.0, 0.97);
    if (a < 0.003) discard;
    vec3 col = mix(uCol2, uCol, smoothstep(0.02, 0.32, h)) * (0.7 + 0.6 * n);
    float wrap = clamp((dot(N, uSunDir) + 0.65) / 1.65, 0.0, 1.0);
    col *= uAmb + uSun * wrap;
    gl_FragColor = vec4(col, a);
    #include <fog_fragment>
  }`;

// nuvem-parede: tufos macios e escuros girando em volta do topo do funil (mais baixos perto dele)
const PUFFS = 150;
const puffVS = /* glsl */`
  #include <common>
  #include <fog_pars_vertex>
  attribute vec3 iP; attribute vec3 iS;   // posição; tamanho, alfa, semente
  varying vec2 vUv; varying float vA; varying float vSeed;
  void main(){
    vUv = uv; vA = iS.y; vSeed = iS.z;
    vec4 mvPosition = viewMatrix * vec4(iP, 1.0);
    float c = cos(iS.z * 6.2831), s = sin(iS.z * 6.2831);
    mvPosition.xy += mat2(c, -s, s, c) * position.xy * iS.x;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const puffFS = /* glsl */`
  #include <common>
  #include <fog_pars_fragment>
  uniform vec3 uSun, uAmb, uCol;
  varying vec2 vUv; varying float vA; varying float vSeed;
  float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
  void main(){
    vec2 q = vUv - 0.5;
    float r = length(q) * 2.0;
    float n = vn(q * 3.2 + vSeed * 17.0) * 0.6 + vn(q * 7.5 + vSeed * 5.0) * 0.4;
    float a = (1.0 - smoothstep(0.2, 1.0, r + (n - 0.5) * 0.55)) * vA;
    if (a < 0.004) discard;
    // embaixo é mais escuro (a luz vem de cima)
    vec3 col = uCol * (0.72 + 0.5 * n) * (uAmb * (0.85 + q.y * 0.5) + uSun * 0.2 * (0.4 + q.y));
    gl_FragColor = vec4(col, a);
    #include <fog_fragment>
  }`;

function funnelMat(layer: number) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uBase: { value: new THREE.Vector3() }, uTop: { value: 100 }, uBot: { value: 20 }, uRb: { value: 5 }, uRt: { value: 16 },
      uTime: { value: 0 }, uSway: { value: 3 }, uLean: { value: new THREE.Vector2() }, uLump: { value: 1 },
      uK: { value: 0 }, uSpin: { value: 4 }, uAlpha: { value: layer ? 0.55 : 1.3 }, uTwist: { value: layer ? 4 : 7 }, uScale: { value: layer ? 0.7 : 1 },
      // a casca de fora é a nuvem de detritos: grossa embaixo, rala no alto
      uProfB: { value: layer ? 1.7 : 1.0 }, uProfT: { value: layer ? 0.4 : 1.0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
      uCol: { value: new THREE.Color(0.42, 0.42, 0.45) }, uCol2: { value: new THREE.Color(0.4, 0.34, 0.27) },
    }]),
    vertexShader: funnelVS, fragmentShader: funnelFS,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
}

// ====================================================================== Tornado
export class Tornado {
  on = false;
  /** base do funil (no chão) e para onde está andando */
  x = 0; z = 0; gy = 20; head = 0; vx = 0; vz = 0;
  t = 0; life = 20; s = 7;
  /** força do vento (0..1): sobe quando o funil encosta no chão, cai quando ele se desfaz */
  k = 0;
  /** tempo desde que começou a se desfazer (-1 = vivo) */
  dying = -1;
  Rc = 6; V = 40; Vup = 54; top = 110;
  removed = 0;
  private headT = 0; private wanderT = 0;
  private steer = new THREE.Vector2(); private steerT = 0;
  private lean = new THREE.Vector2(); private leanT = new THREE.Vector2(); private sway = 3;
  private sndT = 0; private snd = new Float32Array(8); private scareT = 0; private achT = 0; private dustT = 0;
  private dustCol = [0.5, 0.45, 0.38];
  private group = new THREE.Group();
  private core: THREE.Mesh; private shell: THREE.Mesh; private wall: THREE.Mesh;
  private mCore: THREE.ShaderMaterial; private mShell: THREE.ShaderMaterial; private mWall: THREE.ShaderMaterial;
  private pGeo: THREE.InstancedBufferGeometry; private pP: THREE.InstancedBufferAttribute; private pS: THREE.InstancedBufferAttribute;
  /** tufos da nuvem-parede: ângulo, raio (0..1), altura, semente */
  private puffs = new Float32Array(PUFFS * 4);
  /** o campo de vento (para cacos, pedaços, carros, bichos e poeira) */
  flow: Flow;

  constructor(public g: Game) {
    const geo = new THREE.PlaneGeometry(1, 1, 56, 72);
    this.mCore = funnelMat(0); this.mShell = funnelMat(1);
    this.core = new THREE.Mesh(geo, this.mCore); this.shell = new THREE.Mesh(geo, this.mShell);
    this.mWall = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uSun: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() }, uCol: { value: new THREE.Color(0.5, 0.52, 0.56) },
      }]),
      vertexShader: puffVS, fragmentShader: puffFS, transparent: true, depthWrite: false, fog: true,
    });
    const pg = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    pg.index = q.index; pg.attributes.position = q.attributes.position; pg.attributes.uv = q.attributes.uv;
    this.pP = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.pS = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    pg.setAttribute('iP', this.pP); pg.setAttribute('iS', this.pS);
    pg.instanceCount = PUFFS;
    this.pGeo = pg;
    this.wall = new THREE.Mesh(pg, this.mWall);
    for (const [m, o] of [[this.wall, 1], [this.shell, 2], [this.core, 3]] as const) { m.frustumCulled = false; m.renderOrder = o; this.group.add(m); }
    this.group.visible = false;
    g.render.scene.add(this.group);
    this.flow = (x, y, z, out) => this.flowAt(x, y, z, out);
  }

  get busy() { return this.on; }

  /** Centro do funil na altura h (0 chão, 1 nuvem), relativo à base. */
  centerAt(h: number, out: THREE.Vector2) {
    const T = this.t;
    const w = this.sway * h * (1 - h) * 4;
    return out.set(this.lean.x * h * h + Math.sin(h * 5 + T * 0.9) * w, this.lean.y * h * h + Math.cos(h * 4.3 + T * 0.7) * w);
  }

  /** Chão sob o funil: média do centro e de quatro pontos em volta (o funil não afunda num buraco). */
  private baseHeight() {
    const w = this.g.world, r = this.Rc;
    let s = groundAt(w, this.x, this.z) * 2, n = 2;
    for (let i = 0; i < 4; i++) { s += groundAt(w, this.x + Math.cos(i * 1.57) * r, this.z + Math.sin(i * 1.57) * r); n++; }
    return s / n;
  }

  spawn(x: number, z: number, size: number) {
    const g = this.g;
    this.on = true; this.t = 0; this.dying = -1; this.s = size; this.removed = 0; this.k = 0;
    this.x = Math.max(12, Math.min(SX - 12, x)); this.z = Math.max(12, Math.min(SZ - 12, z));
    this.Rc = 2.2 + size * 0.55; this.V = 26 + size * 2.2; this.Vup = 40 + size * 2;
    this.life = 16 + size * 0.8;
    this.gy = this.baseHeight();
    this.top = this.gy + 72 + size * 2;
    // sai andando mais ou menos para o meio do mapa (e nunca direto para a câmera)
    this.head = Math.atan2(SZ / 2 - this.z, SX / 2 - this.x) + (Math.random() - 0.5) * 1.6;
    this.headT = this.head; this.wanderT = 2;
    this.lean.set(0, 0); this.leanT.set(0, 0); this.sway = 3; this.steerT = 0;
    const pf = this.puffs;
    for (let i = 0; i < PUFFS; i++) {
      pf[i * 4] = Math.random() * 6.2832; pf[i * 4 + 1] = 0.1 + 0.9 * Math.pow(Math.random(), 0.75);
      pf[i * 4 + 2] = Math.random(); pf[i * 4 + 3] = Math.random();
    }
    this.group.visible = true;
    const cam = g.render.camera.position;
    g.sfx.thunder(Math.hypot(cam.x - this.x, cam.z - this.z) + 160);
    // a cor da poeira na base vem do chão
    this.sampleDust();
  }

  /** Clique enquanto o tornado existe: ele vai na direção do ponto (por um tempo). */
  steerTo(x: number, z: number, hold = 1.2) { this.steer.set(x, z); this.steerT = hold; }

  /** Botão direito: o funil afina, sobe e some. */
  dissipate() { if (this.on && this.dying < 0) this.dying = 0; }

  private sampleDust() {
    const w = this.g.world, y = Math.floor(this.gy) - 1;
    const m = w.get(Math.floor(this.x), y, Math.floor(this.z)) || M.DIRT;
    if (KIND[m] === K_LIQUID) { this.dustCol = [0.86, 0.9, 0.94]; return; }
    voxelColorLinear(m, 0, 0, 0, 0, _col, 0);
    // poeira é o chão clareado e acinzentado
    const l = 0.55;
    this.dustCol = [Math.sqrt(_col[0]) * l + 0.2, Math.sqrt(_col[1]) * l + 0.19, Math.sqrt(_col[2]) * l + 0.18];
  }

  /** O vento do tornado em (x,y,z). */
  flowAt(x: number, y: number, z: number, out: THREE.Vector3): number {
    if (!this.on || this.k <= 0.001) return 0;
    const H = this.top - this.gy;
    const h = (y - this.gy) / H;
    if (h < -0.08 || h > 1.12) return 0;
    // corte rápido: longe demais da base (conta a inclinação máxima)
    const dx0 = x - this.x, dz0 = z - this.z;
    const Rbig = this.Rc * 9.5 + Math.abs(this.lean.x) + Math.abs(this.lean.y) + this.sway * 1.2;
    if (dx0 * dx0 + dz0 * dz0 > Rbig * Rbig) return 0;
    const hc = Math.max(0, Math.min(1, h));
    this.centerAt(hc, _c2);
    const dx = dx0 - _c2.x, dz = dz0 - _c2.y;
    const r = Math.sqrt(dx * dx + dz * dz) + 1e-3;
    const Rcore = this.Rc * (1 + 1.2 * hc);
    const Ri = Rcore * 4;
    if (r > Ri) return 0;
    const ux = dx / r, uz = dz / r, q = r / Rcore;
    // giro (vórtice de Rankine: cresce até a borda do miolo e cai devagar fora dele)
    const vt = this.V * (q < 1 ? q : Math.pow(q, -0.7));
    // entrada rente ao chão, saída no alto
    let vr = -this.V * 0.55 * (q < 1 ? q : Math.pow(q, -0.5)) * Math.max(0, 1 - hc / 0.18);
    vr += this.V * 0.6 * smooth(0.75, 1.0, h);
    // subida forte no miolo, fraca em volta; acima da nuvem não sobe mais
    let vy = this.Vup * (Math.exp(-q * q * 0.7) + (q < 2.5 ? 0.12 : 0)) * Math.min(1, 0.5 + (h * H) / 4);
    vy *= 1 - smooth(0.85, 1.1, h);
    const tr = q < 1.5 ? 1 : 0.6;
    out.set(ux * vr - uz * vt + this.vx * tr, vy, uz * vr + ux * vt + this.vz * tr);
    return this.k * 7 * (q < 1 ? 1 : Math.pow(q, -1.2)) * (1 - smooth(0.7, 1, r / Ri));
  }

  update(dt: number) {
    if (!this.on || dt <= 0) return;
    const g = this.g, s = this.s;
    this.t += dt;
    let vis = Math.min(1, this.t / 0.7);
    let k = smooth(0.9, 2.1, this.t);
    if (this.dying < 0 && this.t > this.life) this.dying = 0;
    let d = 0;
    if (this.dying >= 0) {
      this.dying += dt;
      d = this.dying / 2.6;
      if (d >= 1) { this.end(); return; }
      k *= Math.max(0, 1 - d * 1.6); vis *= 1 - d * d;
    }
    this.k = k;
    // anda: passeia sozinho; segurando o clique, vai para onde você mira; nunca sai do mapa
    const sp = 4.5 + s * 0.3;
    this.wanderT -= dt;
    if (this.wanderT <= 0) { this.wanderT = 1.5 + Math.random() * 2.5; this.headT = this.head + (Math.random() - 0.5) * 1.3; }
    let turn = 0.8;
    if (this.steerT > 0) {
      this.steerT -= dt;
      const ddx = this.steer.x - this.x, ddz = this.steer.y - this.z;
      if (ddx * ddx + ddz * ddz > 4) { this.headT = Math.atan2(ddz, ddx); turn = 2.2; }
    }
    const M0 = 22;
    if (this.x < M0 || this.x > SX - M0 || this.z < M0 || this.z > SZ - M0) { this.headT = Math.atan2(SZ / 2 - this.z, SX / 2 - this.x); turn = Math.max(turn, 1.4); }
    const dh = wrapA(this.headT - this.head);
    this.head += Math.max(-turn * dt, Math.min(turn * dt, dh));
    const speed = sp * (this.steerT > 0 ? 1.35 : 1) * (0.4 + 0.6 * k);
    this.vx = Math.cos(this.head) * speed; this.vz = Math.sin(this.head) * speed;
    this.x = Math.max(4, Math.min(SX - 4, this.x + this.vx * dt)); this.z = Math.max(4, Math.min(SZ - 4, this.z + this.vz * dt));
    this.gy += (this.baseHeight() - this.gy) * Math.min(1, dt * 1.5);
    // o topo fica para trás de quem anda; desfazendo, o funil vira uma corda que se contorce
    this.leanT.set(-this.vx * 2.4 + Math.sin(this.t * 0.37) * 6, -this.vz * 2.4 + Math.cos(this.t * 0.29) * 6);
    this.lean.lerp(this.leanT, Math.min(1, dt * 0.6));
    this.sway = 3 + d * 10;
    this.visuals(vis, d);
    if (k > 0.02) this.act(dt);
    // som, tremida, céu fechado, bichos fugindo
    const cam = g.render.camera.position;
    const dist = Math.max(0, Math.hypot(cam.x - this.x, cam.z - this.z) - this.Rc);
    g.sfx.twister(true, Math.max(vis * 0.35, k), dist);
    g.render.shake = Math.max(g.render.shake, 0.1 * k * Math.max(0, 1 - dist / 70));
    g.render.gloom = 1;
    if ((this.scareT -= dt) <= 0) { this.scareT = 0.5; g.critters.scare(this.x, this.gy, this.z, this.Rc * 7 + 24, 2.5); }
  }

  private visuals(vis: number, d: number) {
    const g = this.g, r = g.render;
    const H = this.top - this.gy;
    const bot = d > 0 ? this.gy - 1.5 + (H * 0.75) * d * d : this.gy - 1.5;
    // descendo da nuvem no começo
    const drop = smooth(0, 1.6, this.t);
    const yb = this.top + (bot - this.top) * drop;
    const sun = _sunC.copy(r.sun.color).multiplyScalar(r.sun.intensity * 0.16);
    const amb = _ambC.copy(r.hemi.color).multiplyScalar(r.hemi.intensity * 0.85).add(_tmpC.copy(r.hemi.groundColor).multiplyScalar(r.hemi.intensity * 0.35));
    const thin = 1 - 0.65 * d;
    const Rb = this.Rc * 1.1 * thin, Rt = (this.Rc * 3.1 + 6) * (1 - 0.35 * d);
    const spin = this.V / this.Rc * 0.55;
    for (const [m, sc] of [[this.mCore, 1], [this.mShell, 1.32]] as const) {
      const u = m.uniforms;
      u.uBase.value.set(this.x, this.gy, this.z); u.uTop.value = this.top + 2; u.uBot.value = yb;
      u.uRb.value = Rb * sc; u.uRt.value = Rt * sc; u.uTime.value = this.t; u.uSway.value = this.sway;
      u.uLean.value.copy(this.lean); u.uK.value = vis; u.uSpin.value = spin / sc;
      u.uSunDir.value.copy(r.sun.position).sub(r.sun.target.position).normalize();
      u.uSun.value.copy(sun); u.uAmb.value.copy(amb);
      u.uCol2.value.setRGB(this.dustCol[0] * 0.8, this.dustCol[1] * 0.8, this.dustCol[2] * 0.8);
    }
    const w = this.mWall.uniforms;
    w.uSun.value.copy(sun); w.uAmb.value.copy(amb);
    // tufos da nuvem-parede: giram em volta do topo do funil, os de dentro mais baixos e mais rápidos
    const Rw = 70 + this.s * 5, vk = Math.min(1, this.t / 1.4) * (1 - d);
    this.centerAt(1, _c2);
    const P = this.pP.array as Float32Array, S = this.pS.array as Float32Array, pf = this.puffs;
    const wv = spin * 0.09;
    for (let i = 0; i < PUFFS; i++) {
      const a0 = pf[i * 4], rr = pf[i * 4 + 1], hh = pf[i * 4 + 2], sd = pf[i * 4 + 3];
      const ang = a0 + this.t * wv / (0.25 + rr);
      const r = rr * Rw, cx = this.x + _c2.x * (1 - rr * 0.6), cz = this.z + _c2.y * (1 - rr * 0.6);
      P[i * 3] = cx + Math.cos(ang) * r;
      P[i * 3 + 1] = this.top + 1 + rr * 12 + hh * 6 - (1 - rr) * 4 + Math.sin(this.t * 0.4 + sd * 20) * 1.2;
      P[i * 3 + 2] = cz + Math.sin(ang) * r;
      S[i * 3] = (20 + rr * 38) * (0.8 + hh * 0.45); S[i * 3 + 1] = 0.6 * (1 - rr * rr * 0.9) * vk; S[i * 3 + 2] = sd;
    }
    this.pP.needsUpdate = true; this.pS.needsUpdate = true;
  }

  /** O vento agindo: arranca o que está de fora, carrega cacos/pedaços/carros/bichos, levanta poeira. */
  private act(dt: number) {
    const g = this.g, f = this.flow, k = this.k;
    g.debris.flow(f, dt);
    if (g.bodies.active) g.bodies.flow(f, dt);
    if (g.vehicles.any) g.vehicles.flow(f, dt);
    g.critters.flow(f, dt);
    g.fx.flow = f;
    if (g.boats.any) {
      const R = this.Rc * 1.4;
      g.boats.wreckIf((b) => k > 0.6 && Math.hypot(b.pos.x - this.x, b.pos.z - this.z) < R + b.radius * 0.4);
    }
    this.strip(dt);
    // nuvem de poeira girando na base
    const nd = dt * 46 * k;
    let n = Math.floor(nd) + (Math.random() < nd % 1 ? 1 : 0);
    this.centerAt(0.02, _c2);
    const cx = this.x + _c2.x, cz = this.z + _c2.y;
    const [dr, dg, db] = this.dustCol;
    while (n-- > 0) {
      const a = Math.random() * 6.2832, rr = this.Rc * (0.7 + Math.random() * 1.9);
      const px = cx + Math.cos(a) * rr, pz = cz + Math.sin(a) * rr, py = this.gy + Math.random() * 2.5;
      const vt = this.V * 0.45;
      const l = 0.85 + Math.random() * 0.3;
      g.fx.cloud(px, py, pz, -Math.sin(a) * vt + this.vx, 3 + Math.random() * 7, Math.cos(a) * vt + this.vz,
        2.5 + Math.random() * 3 + this.s * 0.2, 1.5 + Math.random() * 1.5, dr * l, dg * l, db * l, 0.5, 2.6);
    }
    if ((this.dustT -= dt) <= 0) { this.dustT = 1; this.sampleDust(); }
    // conquista: um carro inteiro rodando lá no alto
    if ((this.achT -= dt) <= 0) {
      this.achT = 0.3;
      for (const c of g.vehicles.list) if (!c.dead && c.awake && !c.m.prop && c.pos.y > this.gy + 14 && Math.hypot(c.pos.x - this.x, c.pos.z - this.z) < this.Rc * 6) { g.ach.unlock('redemoinho'); break; }
    }
  }

  /** Arranca voxels de fora (folha e vidro primeiro, depois telha, madeira e reboco; tijolo e concreto só nos fortes). */
  private strip(dt: number) {
    const g = this.g, w = g.world, mat = w.mat, s = this.s, k = this.k;
    const want = dt * (2600 + s * 500) * k;
    let N = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    let budget = g.debris.free - 1500;
    const Rs = this.Rc * 1.6;
    const thr = 0.72 + 0.12 * (s - 7) / 5;
    this.centerAt(0.03, _c2);
    const cx = this.x + _c2.x, cz = this.z + _c2.y;
    const yMax = Math.min(SY - 2, Math.floor(this.gy + 64));
    const y0 = Math.max(1, Math.floor(this.gy - 1));
    let removed = 0;
    for (let n = 0; n < N; n++) {
      const a = Math.random() * 6.2832, rr = Rs * Math.sqrt(Math.random());
      const x = Math.floor(cx + Math.cos(a) * rr), z = Math.floor(cz + Math.sin(a) * rr);
      if (x < 1 || z < 1 || x >= SX - 1 || z >= SZ - 1) continue;
      const fall = 1 - smooth(this.Rc * 0.7, Rs, rr);
      let y: number;
      const top = (n & 1) === 1;
      if (top) { y = w.topY(x, z); if (y < 1) continue; }
      else y = y0 + Math.floor(Math.random() * (yMax - y0 + 1));
      if (y >= SY - 1) continue;
      const i = x + DZ * z + DY * y;
      const m = mat[i];
      if (!m) continue;
      const kd = KIND[m];
      if (kd === K_VEH || kd === K_BEDROCK) continue;
      // só o que encosta no ar (o vento não entra na parede)
      if (!top && mat[i + 1] && mat[i - 1] && mat[i + DZ] && mat[i - DZ] && mat[i + DY] && mat[i - DY]) continue;
      if (kd === K_LIQUID) { if (top && Math.random() < 0.35 * fall) this.spray(x, y, z); continue; }
      let p: number;
      if (LEAFY[m] || GLASSY[m]) p = 1;
      else if (kd === K_GRANULAR) p = 0.6;
      else if (kd === K_TERRAIN) p = top && HARD[m] <= 0.3 ? 0.02 + 0.008 * (s - 4) : 0;
      else { const q = (thr - HARD[m]) / 0.6; p = q <= 0 ? 0 : Math.pow(Math.min(1, q), 1.4); }
      p *= fall;
      if (p <= 0 || Math.random() >= p) continue;
      const leaf = LEAFY[m] === 1, glass = GLASSY[m] === 1;
      if (budget <= 0 && !leaf && !glass) continue;
      // poste, caixote, árvore pequena: às vezes sai inteiro e vai rodando
      if (kd === K_STRUCT && (w.flags[i] >> GRP_SHIFT) && Math.random() < 0.05) {
        this.flowAt(x + .5, y + .5, z + .5, _f);
        if (g.topple(x, y, z, _f.x, _f.z, 30) > 0) continue;
      }
      const t = w.tint[i];
      w.set(x, y, z, 0);
      removed++;
      this.snd[SOUND[m]]++;
      if (budget > 0) {
        this.flowAt(x + .5, y + .5, z + .5, _f);
        const sz = leaf ? 0.4 + Math.random() * 0.35 : glass ? (0.5 + Math.random() * 0.4) * 0.55 : 0.5 + Math.random() * 0.45;
        g.debris.spawn(x + .5, y + .5, z + .5, _f.x * 0.55 + (Math.random() - .5) * 4, _f.y * 0.4 + 3 + Math.random() * 5, _f.z * 0.55 + (Math.random() - .5) * 4,
          m, t, sz, glass ? P_NOSETTLE : 0, x, y, z);
        budget--;
      }
    }
    if (removed) { g.stats.destroyed += removed; this.removed += removed; }
    // barulho do que está sendo arrancado (de vez em quando, o som que mais apareceu)
    if ((this.sndT -= dt) <= 0) {
      this.sndT = 0.11;
      let best = 0, tot = 0;
      for (let c = 0; c < 8; c++) { tot += this.snd[c]; if (this.snd[c] > this.snd[best]) best = c; }
      if (tot > 0) {
        const cam = g.render.camera.position;
        g.sfx.hit(best, Math.min(1.1, 0.25 + tot / 50), Math.hypot(cam.x - this.x, cam.z - this.z) * 0.5);
        this.snd.fill(0);
      }
    }
  }

  /** Sobre a água: tromba d'água (gotas subindo girando e névoa). */
  private spray(x: number, y: number, z: number) {
    const g = this.g;
    this.flowAt(x + .5, y + 1, z + .5, _f);
    if (g.debris.free > 2000) g.debris.spawn(x + .5, y + 1.3, z + .5, _f.x * 0.5, 8 + Math.random() * 12, _f.z * 0.5, M.WATER, 0, 0.4 + Math.random() * 0.3, 0, x, y, z);
    if (Math.random() < 0.3) g.fx.cloud(x + .5, y + 1.5, z + .5, _f.x * 0.4, 4 + Math.random() * 5, _f.z * 0.4, 2 + Math.random() * 2, 1 + Math.random(), 0.9, 0.94, 0.98, 0.35, 2.2);
  }

  private end() {
    this.on = false; this.k = 0; this.group.visible = false;
    this.g.sfx.twister(false);
    this.g.fx.flow = null;
  }

  clear() { if (this.on) this.end(); }
}

const _sunC = new THREE.Color(), _ambC = new THREE.Color(), _tmpC = new THREE.Color();

// ====================================================================== Terremoto
/** Rachadura correndo pelo chão: ponta (x, z), direção, quanto falta, largura, profundidade, velocidade. */
interface Crack { x: number; z: number; dir: number; left: number; len: number; w: number; d: number; sp: number; acc: number; sndT: number; side: number }

/** velocidade da frente de onda (voxels/s) e número de onda do chão ondulando (iguais no shader) */
const QC = 46, QK = 0.17;

/** inverso do smoothstep em 0..1 (para emendar um tremor secundário no outro sem pulo) */
function unsmooth(y: number) {
  let lo = 0, hi = 1;
  for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (m * m * (3 - 2 * m) < y) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** Construção comum (casa, farol, quiosque, torre) que um poder pode derrubar inteira. */
export interface HouseObj {
  seeds: Int32Array; gr: number; cx: number; cz: number; n: number; vul: number; dmg: number; lim: number;
  /** base, altura e dureza média (para a água saber se ela aguenta) */
  y0: number; h: number; hd: number;
}
type DropFn = (x: number, y: number, z: number, i: number, m: number, spawn: boolean, vx: number, vz: number) => void;

/** Acha as construções comuns num círculo (sem árvores, prédios da cidade, ponte nem monumentos gigantes). */
function scanHouses(g: Game, px: number, pz: number, R: number, yLo: number, yHi: number, max: number): HouseObj[] {
  const out: HouseObj[] = [], it = scanHousesIter(g, px, pz, R, yLo, yHi, max, out);
  while (!it.next().done);
  return out;
}

/** O mesmo, aos poucos (pausa a cada `rows` linhas): para não travar o quadro do clique. */
function* scanHousesIter(g: Game, px: number, pz: number, R: number, yLo: number, yHi: number, max: number, out: HouseObj[], rows = 1e9, ox = 0, oz = 1): Generator<void> {
  const w = g.world, mat = w.mat, flags = w.flags, st = g.structure;
  const R2 = R * R;
  const seen = new Set<number>(), big = new Uint8Array(64);
  // linhas na ordem de (ox, oz): quem chega primeiro na frente da onda é achado primeiro
  const xs: number[] = [], zs: number[] = [];
  for (let x = Math.max(1, Math.floor(px - R)); x < Math.min(SX - 1, px + R); x += 2) xs.push(x);
  for (let z = Math.max(1, Math.floor(pz - R)); z < Math.min(SZ - 1, pz + R); z += 2) zs.push(z);
  const zOut = Math.abs(oz) >= Math.abs(ox);
  const outer = zOut ? zs : xs, inner = zOut ? xs : zs;
  if ((zOut ? oz : ox) < 0) outer.reverse();
  let rw = 0;
  for (const A of outer) {
    if (++rw % rows === 0) yield;
    for (const B of inner) {
      const x = zOut ? B : A, z = zOut ? A : B;
      if ((x - px) * (x - px) + (z - pz) * (z - pz) > R2) continue;
      for (let y = yLo; y <= yHi; y += 2) {
        const i = x + DZ * z + DY * y, m = mat[i];
        if (!m || KIND[m] !== K_STRUCT) continue;
        if (seen.has(st.stamp[i])) continue;
        const gr = flags[i] >> GRP_SHIFT;
        if (!gr || gr === 63 || big[gr] >= 3 || g.city.isBuildingGroup(gr) || g.bridge.isBridgeGroup(gr)) continue;
        const n = st.collectGroup(i, gr, 40000);
        seen.add(st.comp);
        // gigante (monumento): não entra, e não fica varrendo o mesmo de novo
        if (!n) { big[gr]++; continue; }
        if (n < 60 || out.length >= max) continue;
        const vis = st.vis;
        let tree = 0, cx = 0, cz = 0, y0 = SY, y1 = 0, hd = 0;
        for (let k = 0; k < n; k++) {
          const j = vis[k], mj = mat[j], yj = (j / DY) | 0;
          if (mj === M.LOG || LEAFY[mj]) tree++;
          cx += j % SX; cz += ((j / SX) | 0) % SZ;
          if (yj < y0) y0 = yj; if (yj > y1) y1 = yj;
          hd += HARD[mj];
        }
        if (tree > n * 0.25) continue;
        const seeds = new Int32Array(12);
        for (let k = 0; k < 12; k++) seeds[k] = vis[(Math.random() * n) | 0];
        out.push({ seeds, gr, cx: cx / n + .5, cz: cz / n + .5, n, vul: 0.6 + Math.random() * 0.8, dmg: 0, lim: 0.9 + Math.random() * 0.8, y0, h: y1 - y0 + 1, hd: hd / n });
      }
    }
  }
}

/** Derruba uma construção comum. A base cede logo acima do chão; torre (alta e fina) tomba inteira para (dx, dz);
 *  casa vira castelo de cartas: as paredes caem para fora e o telhado despenca no meio. Com `push` (a água),
 *  tudo vai para (dx, dz): as paredes tombam para lá e o telhado sai boiando. */
function collapseHouse(g: Game, o: { seeds: Int32Array; gr: number; cx: number; cz: number }, dx: number, dz: number, push: boolean, drop: DropFn): boolean {
  const w = g.world, mat = w.mat, flags = w.flags, st = g.structure;
  let seed = -1;
  for (const j of o.seeds) if (mat[j] && KIND[mat[j]] === K_STRUCT && (flags[j] >> GRP_SHIFT) === o.gr) { seed = j; break; }
  if (seed < 0) return false;
  const n = st.collectGroup(seed, o.gr, 60000);
  if (n < 40) return false;
  const cells = Int32Array.from(st.vis.subarray(0, n));
  let y0 = SY, y1 = 0, x0 = SX, x1 = 0, z0 = SZ, z1 = 0;
  for (let k = 0; k < n; k++) {
    const i = cells[k], y = (i / DY) | 0, x = i % SX, z = ((i / SX) | 0) % SZ;
    if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const h = y1 - y0 + 1, ex = x1 - x0 + 1, ez = z1 - z0 + 1;
  if (h < 5) return false;
  const tall = h >= 1.3 * Math.max(ex, ez) || n < 800 || Math.min(ex, ez) < 7;
  // a base cede logo acima do chão em volta (não na fundação enterrada)
  const xc = (x0 + x1) >> 1, zc = (z0 + z1) >> 1;
  const gl = Math.max(groundAt(w, x0 - 1, zc), groundAt(w, x1 + 1, zc), groundAt(w, xc, z0 - 1), groundAt(w, xc, z1 + 1));
  const b0 = Math.min(y1 - 4, Math.max(y0 + 1, gl) + (h > 12 ? Math.floor(Math.random() * 2) : 0));
  const b1 = Math.min(y1 - 2, b0 + 1);
  if (b1 < b0 || b0 <= y0) return false;
  const dm = mat[cells[(n / 2) | 0]];
  g.bodies.lastDir.set(dx, 0, dz); g.bodies.lastDirT = g.bodies.time;
  let budget = g.debris.free - 2500, cnt = 0;
  // casa: a planta das paredes é o contorno que mais se repete nos andares de baixo (sem cerca, floreira,
  // degrau nem beiral); elas sobem até a laje do teto ou até o beiral
  let wx0 = x0, wx1 = x1, wz0 = z0, wz1 = z1, yR = y1;
  if (!tall) {
    const L = h, cn = new Int32Array(L), ax0 = new Int32Array(L).fill(SX), ax1 = new Int32Array(L).fill(-1);
    const az0 = new Int32Array(L).fill(SZ), az1 = new Int32Array(L).fill(-1);
    for (let k = 0; k < n; k++) {
      const i = cells[k], l = ((i / DY) | 0) - y0, x = i % SX, z = ((i / SX) | 0) % SZ;
      cn[l]++;
      if (x < ax0[l]) ax0[l] = x; if (x > ax1[l]) ax1[l] = x; if (z < az0[l]) az0[l] = z; if (z > az1[l]) az1[l] = z;
    }
    const freq = new Map<number, number>();
    let best = -1, bc = 0;
    for (let y = b1 + 1; y <= b1 + Math.max(3, (y1 - b1) * 0.6); y++) {
      const l = y - y0;
      if (!cn[l]) continue;
      const key = ((ax0[l] * 256 + ax1[l]) * 256 + az0[l]) * 256 + az1[l], c = (freq.get(key) || 0) + 1;
      freq.set(key, c);
      if (c > bc) { bc = c; best = l; }
    }
    if (best >= 0) { wx0 = ax0[best]; wx1 = ax1[best]; wz0 = az0[best]; wz1 = az1[best]; }
    const full = 0.8 * (wx1 - wx0 + 1) * (wz1 - wz0 + 1);
    yR = b1;
    for (let y = b1 + 1; y <= y1; y++) {
      const l = y - y0;
      if (!cn[l] || cn[l] > full || ax0[l] < wx0 - 1 || ax1[l] > wx1 + 1 || az0[l] < wz0 - 1 || az1[l] > wz1 + 1) break;
      yR = y;
    }
    if (yR - b1 < 4) yR = b1 + Math.max(2, Math.round((y1 - b1) * 0.5));
  }
  const parts: number[][] = [[], [], [], [], []]; // paredes oeste, leste, norte, sul; telhado
  for (let k = 0; k < n; k++) {
    const i = cells[k], y = (i / DY) | 0;
    if (y < b0) continue;
    const m = mat[i];
    if (!m || (flags[i] >> GRP_SHIFT) !== o.gr) continue;
    const x = i % SX, z = ((i / SX) | 0) % SZ;
    if (y > b1) {
      if (tall) continue;
      if (y > yR) { parts[4].push(i); continue; }
      const dW = x - wx0, dE = wx1 - x, dN = z - wz0, dS = wz1 - z, mn = Math.min(dW, dE, dN, dS);
      if (mn >= -1 && mn < 2) parts[mn === dW ? 0 : mn === dE ? 1 : mn === dN ? 2 : 3].push(i);
      // laje do teto e beiral baixo vão com o telhado; o resto (móveis, cerca do quintal) fica, e o que
      // perder apoio cai sozinho
      else if (y > yR - 3) parts[4].push(i);
      continue;
    }
    if (push) drop(x, y, z, i, m, budget-- > 0 && Math.random() < 0.4, dx * (3 + Math.random() * 6), dz * (3 + Math.random() * 6));
    else {
      const ox = x + .5 - o.cx, oz = z + .5 - o.cz, l = Math.hypot(ox, oz) || 1;
      drop(x, y, z, i, m, budget-- > 0 && Math.random() < 0.4, ox / l * (1 + Math.random() * 3), oz / l * (1 + Math.random() * 3));
    }
    cnt++;
  }
  if (!tall) {
    const B = g.bodies, out = [-1, 0, 1, 0, 0, -1, 0, 1];
    for (let s = 0; s < 4; s++) {
      const p = parts[s];
      if (p.length < 6) continue;
      // cada parede tomba para fora (um pouco torta, cada uma no seu ritmo); na água, todas para o mesmo lado
      const ya = (Math.random() - .5) * 0.35, c = Math.cos(ya), sn = Math.sin(ya), ux = push ? dx : out[s * 2], uz = push ? dz : out[s * 2 + 1];
      B.nextDir = new THREE.Vector3(ux * c - uz * sn, 0, ux * sn + uz * c);
      B.nextOmega = push ? 0.6 + Math.random() * 0.8 : 0.2 + Math.random() * 0.7;
      B.fromWorld(p, p.length);
      B.nextDir = null; B.nextOmega = 0;
    }
    const r = parts[4];
    if (r.length >= 6) B.fromWorld(r, r.length, push
      ? { vx: dx * (5 + Math.random() * 4), vy: 1 + Math.random() * 2, vz: dz * (5 + Math.random() * 4), spin: 0.5 }
      : { vx: (Math.random() - .5) * 1.2, vy: 0, vz: (Math.random() - .5) * 1.2, spin: 0.35 });
  }
  if (!cnt) return true;
  // poeira saindo da base em volta (na água: borrifo branco)
  let dr = 0.9, dg = 0.93, db = 0.95;
  if (!push) {
    voxelColorLinear(dm || M.PLASTER_W, 0, 0, 0, 0, _col, 0);
    dr = Math.sqrt(_col[0]) * 0.5 + 0.3; dg = Math.sqrt(_col[1]) * 0.5 + 0.28; db = Math.sqrt(_col[2]) * 0.5 + 0.26;
  }
  const nd = Math.min(40, 8 + cnt / 8);
  for (let k = 0; k < nd; k++) {
    const i = cells[(Math.random() * n) | 0], x = i % SX, z = ((i / SX) | 0) % SZ;
    const ox = x + .5 - o.cx, oz = z + .5 - o.cz, l = Math.hypot(ox, oz) || 1, sp = 3 + Math.random() * 7;
    const vx = push ? dx * sp * 1.5 + ox / l * 2 : ox / l * sp, vz = push ? dz * sp * 1.5 + oz / l * 2 : oz / l * sp;
    g.fx.cloud(x + .5, b0 + Math.random() * (b1 - b0 + 2), z + .5, vx, 0.5 + Math.random() * 2, vz, 3 + Math.random() * 3, 4 + Math.random() * 3, dr, dg, db, 0.45, 2);
  }
  const cp = g.render.camera.position, dist = Math.hypot(cp.x - o.cx, cp.z - o.cz);
  g.sfx.collapse(Math.min(1.2, 0.3 + n / 8000), dist);
  return true;
}

export class Quake {
  on = false;
  /** epicentro, tempo desde o começo, tamanho escolhido */
  x = 0; z = 0; t = 0; s = 7;
  /** magnitude (0..1), raio do estrago forte, duração do tremor principal */
  mag = 0.66; R = 72; dur = 10;
  /** quando começou o tremor secundário (-1 = nenhum) */
  tb = -1;
  removed = 0;
  /** câmera tremendo junto (desligar só para testes) */
  camFx = true;
  private endT = 10; private fade = 1;
  private gy = 20;
  private cracks: Crack[] = [];
  private crackN = 0; private crackT = 0;
  /** por prédio da cidade: o quanto sofre, o lado mais fraco (0,0 = por igual) e os apoios que já estão para ceder */
  private vul = new Float32Array(64); private sdx = new Float32Array(64); private sdz = new Float32Array(64); private chip = new Float32Array(64);
  /** casas, torres e quiosques (fora da cidade): quanto aguentam e quanto já sofreram */
  private objs: HouseObj[] = [];
  /** cabos principais da ponte: estrago acumulado e quanto cada um aguenta */
  private brD = new Float32Array(0); private brL = new Float32Array(0);
  private downs0 = 0; private watchT = 0;
  private scareT = 0; private ripT = 0; private sndT = 0; private groanT = 1; private dustT = 0;
  private snd = new Float32Array(8);
  /** quanto o chão treme em (x, z) agora: 0..1 (para cacos, pedaços e carros) */
  readonly jolt: (x: number, z: number) => number;

  constructor(public g: Game) { this.jolt = (x, z) => this.Iat(x, z); }

  get busy() { return this.on; }

  /** Envelope do tremor no tempo local t (0 = a frente acabou de chegar). Igual ao shader (qEnv). */
  private env(t: number) {
    let e = 0;
    if (t > 0) e = (0.18 * smooth(0, 0.3, t) + 0.82 * smooth(1, 2, t)) * (1 - smooth(this.dur * 0.55, this.dur, t));
    if (this.tb >= 0) { const u = t - this.tb; if (u > 0) e = Math.max(e, 0.75 * smooth(0, 0.4, u) * (1 - smooth(1.5, 4.5, u))); }
    return e;
  }

  /** Quanto o chão está tremendo agora em (x, z): 0..1, já com a magnitude e a distância. */
  Iat(x: number, z: number) {
    if (!this.on) return 0;
    const r = Math.hypot(x - this.x, z - this.z), rr = r / this.R;
    return this.mag * this.fade * this.env(this.t - r / QC) / (1 + rr * rr * 1.5);
  }

  /** a frente de onda leva um tempo para atravessar o mapa: até onde ainda vale a pena esperar */
  private reach() {
    let rm = 0;
    for (const [cx, cz] of [[0, 0], [SX, 0], [0, SZ], [SX, SZ]]) rm = Math.max(rm, Math.hypot(cx - this.x, cz - this.z));
    return Math.min(rm, this.R * 2.5) / QC;
  }

  spawn(x: number, z: number, size: number) {
    const g = this.g;
    if (this.on) this.end();
    this.on = true; this.t = 0; this.tb = -1; this.s = size; this.removed = 0; this.fade = 1;
    this.x = Math.max(2, Math.min(SX - 2, x)); this.z = Math.max(2, Math.min(SZ - 2, z));
    this.mag = 0.45 + 0.55 * (size - 4) / 8;
    this.R = 30 + size * 6;
    this.dur = 7 + size * 0.4;
    this.endT = this.dur + this.reach() + 0.4;
    this.gy = g.render.volY0;
    this.cracks.length = 0;
    this.crackN = Math.round(1 + this.mag * 5); this.crackT = 1.1;
    // cada prédio da cidade: alto e pesado sofre mais; mais da metade tem um lado fraco (tomba para lá)
    const L = g.city.list;
    if (this.vul.length < L.length) for (const k of ['vul', 'sdx', 'sdz', 'chip'] as const) this[k] = new Float32Array(L.length + 8);
    for (const st of L) {
      const F = st.b.ys.length - 1, i = st.i;
      this.vul[i] = 0.55 + Math.random() * 0.6 + 0.3 * Math.min(1, F / 20);
      this.sdx[i] = 0; this.sdz[i] = 0; this.chip[i] = 0;
      if (Math.random() < 0.6) { const sg = Math.random() < 0.5 ? -1 : 1; if (Math.random() < 0.5) this.sdx[i] = sg; else this.sdz[i] = sg; }
    }
    this.scanObjects();
    const nr = g.bridge.runs.length;
    this.brD = new Float32Array(nr); this.brL = Float32Array.from({ length: nr }, () => 0.45 + Math.random() * 0.6);
    this.downs0 = g.city.downs; this.watchT = this.endT + 16;
    this.scareT = 0; this.ripT = 0.6; this.groanT = 1.5;
    const cam = g.render.camera.position;
    g.sfx.quakeBoom(this.mag, Math.hypot(cam.x - this.x, cam.z - this.z));
    this.uniforms();
  }

  /** Tremor secundário (botão direito): uma onda nova sai do mesmo epicentro. */
  aftershock(): boolean {
    if (!this.on) return false;
    const now = this.t;
    if (this.tb >= 0) {
      const u = now - this.tb;
      if (u < 1.2) return true;   // ainda subindo / no auge: nada a fazer
      // emenda: começa do nível em que o anterior está (sem pulo no balanço)
      const e = u >= 4.5 ? 0 : 1 - smooth(1.5, 4.5, u);
      this.tb = now - unsmooth(e) * 0.4;
    } else this.tb = now;
    this.endT = Math.max(this.endT, now + 4.6 + this.reach());
    this.crackN += 2; this.crackT = Math.min(this.crackT, now + 0.5);
    const cam = this.g.render.camera.position;
    this.g.sfx.quakeBoom(this.mag * 0.7, Math.hypot(cam.x - this.x, cam.z - this.z));
    return true;
  }

  private uniforms() {
    QUAKE_U.uQuake.value.set(this.x, this.z, this.t, this.on ? 0.85 * this.mag * this.fade : 0);
    QUAKE_U.uQuakeB.value.set(QC, QK, this.R, this.gy);
    QUAKE_U.uQuakeC.value.set(this.dur, this.tb, 0, 0);
  }

  update(dt: number) {
    const g = this.g;
    if (this.watchT > 0) {
      this.watchT -= dt;
      if (g.city.downs > this.downs0) { g.ach.unlock('terremoto'); this.watchT = 0; }
    }
    if (!this.on || dt <= 0) return;
    this.t += dt;
    if (this.t >= this.endT) { this.end(); return; }
    this.fade = 1 - smooth(this.endT - 0.6, this.endT, this.t);
    this.uniforms();
    const I0 = this.Iat(this.x, this.z);
    // câmera: tremida rápida, balanço e um tanto de giro (quem está voando alto sente menos)
    const cam = g.render.camera, cp = cam.position;
    const Ic = this.Iat(cp.x, cp.z) / (1 + Math.max(0, cp.y - this.gy - 25) / 90);
    if (Ic > 0.004 && this.camFx) {
      g.render.shake = Math.max(g.render.shake, 0.38 * Ic);
      const T = this.t, A = 0.3 * Ic;
      cp.x += (Math.sin(T * 7.3) * 0.6 + Math.sin(T * 17.9 + 1) * 0.4) * A;
      cp.y += (Math.sin(T * 9.1 + 2) * 0.5 + Math.sin(T * 21.3) * 0.3) * A;
      cp.z += (Math.sin(T * 6.7 + 4) * 0.6 + Math.sin(T * 15.1 + 3) * 0.4) * A;
      cam.rotateZ(Math.sin(T * 5.3) * 0.014 * Ic);
    }
    g.sfx.quake(true, Math.min(1.2, 0.1 * this.fade * Math.min(1, this.t / 0.8) + Ic * 1.4), 0);
    // tudo o que está solto pula
    g.debris.jolt(this.jolt, dt);
    if (g.bodies.active) g.bodies.jolt(this.jolt, dt);
    if (g.vehicles.any) g.vehicles.jolt(this.jolt, dt);
    if (g.city.any) this.buildings(dt);
    if (this.objs.length) this.objects(dt);
    if (g.bridge.any) this.bridgeCables(dt);
    this.loosen(dt);
    this.crackStep(dt);
    this.groundDust(dt, I0);
    if ((this.scareT -= dt) <= 0) { this.scareT = 0.5; if (I0 > 0.06) g.critters.scare(this.x, this.gy, this.z, this.R * 1.5, 3); }
    // no mar: anéis de onda saindo de onde o fundo sacode
    if (g.world.seaLevel >= 0 && (this.ripT -= dt) <= 0) {
      this.ripT = 0.3;
      for (let k = 0; k < 5; k++) {
        const a = Math.random() * 6.2832, rr = this.R * 1.4 * Math.sqrt(Math.random());
        const x = this.x + Math.cos(a) * rr, z = this.z + Math.sin(a) * rr;
        const I = this.Iat(x, z);
        if (I < 0.15 || g.world.get(Math.floor(x), g.world.seaLevel, Math.floor(z)) !== M.WATER) continue;
        addRipple(x, z, 0.2 + 0.55 * I, U.uTime.value);
        break;
      }
    }
    // barulho do que está caindo (o som que mais apareceu)
    if ((this.sndT -= dt) <= 0) {
      this.sndT = 0.12;
      let best = 0, tot = 0;
      for (let c = 0; c < 8; c++) { tot += this.snd[c]; if (this.snd[c] > this.snd[best]) best = c; }
      if (tot > 0) { g.sfx.hit(best, Math.min(1, 0.2 + tot / 40), Math.hypot(cp.x - this.x, cp.z - this.z) * 0.5); this.snd.fill(0); }
    }
    // conquista fora da cidade: uma construção grande inteira caindo
    if (g.bodies.active) for (const b of g.bodies.list) if (b.count >= 2500) { g.ach.unlock('terremoto'); break; }
  }

  /** Tira um voxel (cai como caco). */
  private drop(x: number, y: number, z: number, i: number, m: number, spawn: boolean, vx = 0, vz = 0) {
    const g = this.g, w = g.world, t = w.tint[i];
    w.set(x, y, z, 0);
    this.removed++; g.stats.destroyed++;
    this.snd[SOUND[m]]++;
    if (!spawn) return;
    const glass = GLASSY[m] === 1, leaf = LEAFY[m] === 1;
    const sz = leaf ? 0.4 + Math.random() * 0.3 : glass ? (0.5 + Math.random() * 0.4) * 0.55 : 0.5 + Math.random() * 0.45;
    g.debris.spawn(x + .5, y + .5, z + .5, vx + (Math.random() - .5) * 2, Math.random() * 2, vz + (Math.random() - .5) * 2, m, t, sz, glass ? P_NOSETTLE : 0, x, y, z);
  }

  /** Prédios da cidade: janelas estourando, reboco caindo e os apoios de baixo cedendo (o vigia derruba). */
  private buildings(dt: number) {
    const g = this.g, w = g.world, mat = w.mat, flags = w.flags;
    let budget = g.debris.free - 3000;
    const cp = g.render.camera.position;
    let worst = 0, wx = 0, wz = 0;
    for (const st of g.city.list) {
      if (st.busy || st.down) continue;
      const b = st.b, i = st.i;
      const I = this.Iat(st.cx, st.cz);
      if (I < 0.06) continue;
      // fachada: amostras em volta do prédio, andando para dentro até achar a parede
      const nx = b.x1 - b.x0 + 1, nz = b.z1 - b.z0 + 1, H = Math.max(4, b.top - b.ys[0]);
      const want = dt * 0.035 * (nx + nz) * 2 * H * I;
      let N = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
      while (N-- > 0) {
        let x: number, z: number, dx = 0, dz = 0;
        if (Math.random() * (nx + nz) < nx) { x = b.x0 + Math.floor(Math.random() * nx); const lo = Math.random() < 0.5; z = lo ? b.z0 : b.z1; dz = lo ? 1 : -1; }
        else { z = b.z0 + Math.floor(Math.random() * nz); const lo = Math.random() < 0.5; x = lo ? b.x0 : b.x1; dx = lo ? 1 : -1; }
        const y = b.ys[0] + 1 + Math.floor(Math.random() * H);
        if (y >= SY - 1) continue;
        let j = -1;
        for (let k = 0; k < 9; k++) {
          const xx = x + dx * k, zz = z + dz * k;
          if (xx < b.x0 || xx > b.x1 || zz < b.z0 || zz > b.z1) break;
          const q = xx + DZ * zz + DY * y;
          if (mat[q]) { if ((flags[q] >> GRP_SHIFT) === b.g) j = q; x = xx; z = zz; break; }
        }
        if (j < 0) continue;
        const m = mat[j];
        if (GLASSY[m]) { if (Math.random() < 0.6 * I) this.drop(x, y, z, j, m, budget-- > 0, -dx * (1 + Math.random() * 4), -dz * (1 + Math.random() * 4)); }
        else if (HARD[m] <= 0.65 && Math.random() < 0.06 * I * I) this.drop(x, y, z, j, m, budget-- > 0, -dx * Math.random() * 2, -dz * Math.random() * 2);
      }
      // apoios do térreo (e às vezes do 1º andar) cedendo; com lado fraco, só os daquele lado
      const rate = Math.max(0, I * this.vul[i] - 0.22);
      if (rate <= 0) continue;
      if (rate > worst) { worst = rate; wx = st.cx; wz = st.cz; }
      this.chip[i] += dt * 0.35 * rate * b.sup[0].length;
      let guard = 0;
      while (this.chip[i] >= 1 && guard++ < 40) {
        this.chip[i] -= 1;
        const sup = b.sup[st.floors > 2 && Math.random() < 0.3 ? 1 : 0];
        if (!sup || !sup.length) continue;
        for (let tries = 0; tries < 8; tries++) {
          const j = sup[(Math.random() * sup.length) | 0];
          if (!mat[j] || (flags[j] >> GRP_SHIFT) !== b.g) continue;
          const x = j % SX, z = ((j / SX) | 0) % SZ, y = (j / DY) | 0;
          if ((this.sdx[i] || this.sdz[i]) && (x + .5 - st.cx) * this.sdx[i] + (z + .5 - st.cz) * this.sdz[i] < 0) continue;
          this.drop(x, y, z, j, mat[j], budget-- > 0 && Math.random() < 0.3);
          if (Math.random() < 0.3) this.puff(b, x, y, z);
          break;
        }
      }
    }
    // o prédio mais castigado range (de vez em quando)
    if (worst > 0 && (this.groanT -= dt) <= 0) {
      this.groanT = 1.2 + Math.random() * 1.5;
      this.g.sfx.groan(Math.min(1, worst), Math.hypot(cp.x - wx, cp.z - wz));
    }
  }

  /** Poeira saindo pela fachada mais perto do apoio que cedeu. */
  private puff(b: { x0: number; x1: number; z0: number; z1: number; dust: [number, number, number] }, x: number, y: number, z: number) {
    const dl = x - b.x0, dr = b.x1 - x, dn = z - b.z0, df = b.z1 - z, mn = Math.min(dl, dr, dn, df);
    let px = x + .5, pz = z + .5, ux = 0, uz = 0;
    if (mn === dl) { px = b.x0 - .5; ux = -1; } else if (mn === dr) { px = b.x1 + 1.5; ux = 1; } else if (mn === dn) { pz = b.z0 - .5; uz = -1; } else { pz = b.z1 + 1.5; uz = 1; }
    const [r, gg, bb] = b.dust, k = 0.88 + Math.random() * 0.22, sp = 3 + Math.random() * 6;
    this.g.fx.cloud(px, y + Math.random() * 2, pz, ux * sp, 0.5 + Math.random() * 2, uz * sp, 2.5 + Math.random() * 2.5, 3 + Math.random() * 3, r * k, gg * k, bb * k, 0.45, 1.5);
  }

  /** Ponte: tremor forte perto de um cabo principal vai cansando o aço; passou do limite, ele arrebenta no
   *  trecho mais sacudido (o vigia da ponte cuida do resto: zíper, pendurais, tabuleiro caindo no mar). */
  private bridgeCables(dt: number) {
    const br = this.g.bridge;
    for (let k = 0; k < br.runs.length && k < this.brD.length; k++) {
      const rs = br.runs[k];
      if (rs.snapped) continue;
      const r = rs.r, px = Math.max(r.x0, Math.min(r.x1, this.x)), pz = r.side ? 140.5 : 115.5;
      this.brD[k] += dt * Math.max(0, this.Iat(px, pz) - 0.5) * 0.7;
      if (this.brD[k] < this.brL[k]) continue;
      br.snap(rs, Math.max(0, Math.min(rs.len - 1, Math.round(px - r.x0 + (Math.random() - .5) * 16))), true);
    }
  }

  /** Acha as construções comuns no alcance (casa, farol, quiosque, torre): cada uma vira um "objeto" que vai
   *  acumulando estrago; árvores ficam de fora (balançam, mas não caem). */
  private scanObjects() {
    this.objs = scanHouses(this.g, this.x, this.z, Math.min(this.R * 1.5, 190), Math.max(1, Math.floor(this.gy - 8)), Math.min(SY - 1, Math.floor(this.gy + 56)), 160);
  }

  /** Estrago nas construções comuns: passou do limite, a base das paredes cede e o resto vem abaixo
   *  (às vezes reto, esmagando; às vezes tombando para um lado). */
  private objects(dt: number) {
    for (let k = 0; k < this.objs.length; k++) {
      const o = this.objs[k];
      const I = this.Iat(o.cx, o.cz);
      o.dmg += dt * Math.max(0, I * o.vul - 0.3) * (1 + Math.min(1, o.n / 6000) * 0.5);
      if (o.dmg < o.lim) continue;
      this.objs.splice(k--, 1);
      this.collapseObj(o);
    }
  }

  private collapseObj(o: HouseObj) {
    // tomba para longe do epicentro (com um tanto de acaso)
    let dx = o.cx - this.x, dz = o.cz - this.z;
    const dl = Math.hypot(dx, dz) || 1, ra = (Math.random() - .5) * 1.4, ca = Math.cos(ra), sa = Math.sin(ra);
    dx /= dl; dz /= dl;
    collapseHouse(this.g, o, dx * ca - dz * sa, dx * sa + dz * ca, false, this.dropFn);
  }
  private dropFn: DropFn = (x, y, z, i, m, spawn, vx, vz) => this.drop(x, y, z, i, m, spawn, vx, vz);

  /** Fora dos prédios da cidade: vidro e telha soltando, folhas caindo, poste e caixote tombando. */
  private loosen(dt: number) {
    const g = this.g, w = g.world, mat = w.mat;
    const Rs = Math.min(this.R * 1.8, 220);
    const want = dt * (900 + 220 * this.s) * Math.min(1, this.mag * 1.3) * Math.min(1, this.env(this.t) * 2);
    let N = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    let budget = g.debris.free - 2500;
    const yMax = Math.min(SY - 2, Math.floor(this.gy + 70)), y0 = Math.max(1, Math.floor(this.gy - 2));
    for (let n = 0; n < N; n++) {
      const a = Math.random() * 6.2832, rr = Rs * Math.sqrt(Math.random());
      const x = Math.floor(this.x + Math.cos(a) * rr), z = Math.floor(this.z + Math.sin(a) * rr);
      if (x < 1 || z < 1 || x >= SX - 1 || z >= SZ - 1) continue;
      const I = this.Iat(x + .5, z + .5);
      if (I < 0.12) continue;
      let y: number;
      if ((n & 1) === 1) { y = w.topY(x, z); if (y < 1) continue; }
      else y = y0 + Math.floor(Math.random() * (yMax - y0 + 1));
      if (y >= SY - 1) continue;
      const i = x + DZ * z + DY * y, m = mat[i];
      if (!m || KIND[m] !== K_STRUCT) continue;
      if (mat[i + 1] && mat[i - 1] && mat[i + DZ] && mat[i - DZ] && mat[i + DY] && mat[i - DY]) continue;
      const gr = w.flags[i] >> GRP_SHIFT;
      if (g.city.isBuildingGroup(gr) || g.bridge.isBridgeGroup(gr)) continue;
      // poste, caixote, estátua, dominó: tomba inteiro (árvore balança, mas fica)
      if (gr && !LEAFY[m] && m !== M.LOG && Math.random() < 0.05 * I * I) {
        const dx = x + .5 - this.x, dz = z + .5 - this.z, l = Math.hypot(dx, dz) || 1;
        if (g.topple(x, y, z, dx / l + (Math.random() - .5), dz / l + (Math.random() - .5), 8 + 10 * I) > 0) continue;
      }
      let p: number;
      if (LEAFY[m]) p = 0.05 * I;
      else if (GLASSY[m]) p = 0.5 * I;
      else { const q = (0.6 + 0.2 * this.mag - HARD[m]) / 0.5; p = q <= 0 ? 0 : 0.22 * I * I * Math.min(1, q); }
      if (p <= 0 || Math.random() >= p) continue;
      this.drop(x, y, z, i, m, budget-- > 0);
    }
  }

  /** Rachaduras: nascem perto do epicentro e correm pelo chão, tortas, às vezes abrindo um galho. */
  private crackStep(dt: number) {
    const g = this.g, cp = g.render.camera.position;
    if (this.crackN > 0 && this.t >= this.crackT && this.env(this.t) > 0.5) {
      this.crackN--; this.crackT = this.t + 0.25 + Math.random() * 0.7;
      const a = Math.random() * 6.2832, r0 = Math.random() * this.R * 0.25;
      const len = (20 + Math.random() * 30) * (0.5 + this.mag);
      this.cracks.push({ x: this.x + Math.cos(a) * r0, z: this.z + Math.sin(a) * r0, dir: a + (Math.random() - .5) * 0.9, left: len, len,
        w: this.mag > 0.75 ? 3 : this.mag > 0.5 ? 2 : 1, d: Math.round(2 + this.mag * 4), sp: 16 + Math.random() * 14, acc: 0, sndT: 0, side: Math.random() < 0.5 ? -1 : 1 });
    }
    for (let k = 0; k < this.cracks.length; k++) {
      const c = this.cracks[k];
      c.acc += c.sp * dt; c.sndT -= dt;
      while (c.acc >= 1 && c.left > 0) {
        c.acc -= 1; c.left -= 1;
        c.dir += (Math.random() - .5) * 0.55;
        c.x += Math.cos(c.dir); c.z += Math.sin(c.dir);
        if (c.x < 2 || c.z < 2 || c.x > SX - 3 || c.z > SZ - 3) { c.left = 0; break; }
        const f = c.left / c.len;
        const depth = Math.max(1, Math.round(c.d * (0.35 + 0.65 * f)));
        // largura: mais larga no começo, fina na ponta; perpendicular à direção
        const w = f > 0.55 ? c.w : f > 0.2 ? Math.min(2, c.w) : 1;
        const nx = -Math.sin(c.dir), nz = Math.cos(c.dir);
        for (let k = 0; k < w; k++) {
          const o = k - (w - 1) / 2;
          this.carveCol(Math.floor(c.x + nx * o), Math.floor(c.z + nz * o), k === 0 || k === w - 1 ? depth - (w > 2 ? 1 : 0) : depth);
        }
        // um lado da rachadura sobe um degrau (o chão desencontrado)
        if (f > 0.15 && Math.random() < 0.65) {
          const o = c.side * ((w + 1) / 2);
          this.lip(Math.floor(c.x + nx * o), Math.floor(c.z + nz * o));
        }
        if (Math.random() < 0.05 && this.cracks.length < 40 && c.left > 8) {
          const sg = Math.random() < 0.5 ? -1 : 1, L2 = c.left * 0.5;
          this.cracks.push({ x: c.x, z: c.z, dir: c.dir + sg * (0.5 + Math.random() * 0.6), left: L2, len: L2, w: Math.max(1, c.w - 1), d: Math.max(2, c.d - 2), sp: c.sp * 0.9, acc: 0, sndT: 0.2, side: c.side });
        }
      }
      if (c.sndT <= 0 && c.left > 0) { c.sndT = 0.3 + Math.random() * 0.2; g.sfx.crack(0.5 + this.mag * 0.5, Math.hypot(cp.x - c.x, cp.z - c.z)); }
      if (c.left <= 0) this.cracks.splice(k--, 1);
    }
  }

  /** Abre a rachadura numa coluna: tira o chão de cima (asfalto, calçada, terra), sem mexer em prédio nem árvore. */
  private carveCol(x: number, z: number, depth: number) {
    const g = this.g, w = g.world, mat = w.mat;
    if (x < 1 || z < 1 || x >= SX - 1 || z >= SZ - 1 || depth <= 0) return;
    const yT = w.topY(x, z);
    if (yT < 2) return;
    const mT = mat[x + DZ * z + DY * yT], kT = KIND[mT];
    if (kT !== K_TERRAIN && kT !== K_GRANULAR) return;
    let budget = g.debris.free - 2500, n = 0;
    for (let k = 0; k < depth; k++) {
      const y = yT - k;
      if (y < 1) break;
      const i = x + DZ * z + DY * y, m = mat[i];
      if (!m) continue;
      const kd = KIND[m];
      if (kd === K_BEDROCK || kd === K_LIQUID || kd === K_STRUCT || kd === K_VEH) break;
      const t = w.tint[i];
      w.set(x, y, z, 0);
      n++;
      this.snd[SOUND[m]] += 0.3;
      if (budget-- > 0 && Math.random() < 0.35)
        g.debris.spawn(x + .5, y + .5, z + .5, (Math.random() - .5) * 3, 2 + Math.random() * 5, (Math.random() - .5) * 3, m, t, 0.45 + Math.random() * 0.4, P_NOSETTLE, x, y, z);
    }
    if (!n) return;
    this.removed += n; g.stats.destroyed += n;
    if (Math.random() < 0.45) {
      voxelColorLinear(mT, 0, 0, 0, 0, _col, 0);
      const l = 0.6, r = Math.sqrt(_col[0]) * l + 0.22, gg = Math.sqrt(_col[1]) * l + 0.2, b = Math.sqrt(_col[2]) * l + 0.18;
      g.fx.cloud(x + .5, yT + 1, z + .5, (Math.random() - .5) * 3, 1.5 + Math.random() * 3, (Math.random() - .5) * 3, 2 + Math.random() * 2.5, 2.5 + Math.random() * 2.5, r, gg, b, 0.45, 1.6);
    }
  }

  /** Borda levantada: o voxel do chão ao lado da rachadura sobe um degrau (se tiver ar em cima). */
  private lip(x: number, z: number) {
    const w = this.g.world, mat = w.mat;
    if (x < 1 || z < 1 || x >= SX - 1 || z >= SZ - 1) return;
    const y = w.topY(x, z);
    if (y < 1 || y >= SY - 2) return;
    const i = x + DZ * z + DY * y, m = mat[i];
    if (KIND[m] !== K_TERRAIN || mat[i + DY]) return;
    w.place(x, y + 1, z, m, false, w.tint[i]);
  }

  /** Poeira levantando do chão onde ele mais sacode. */
  private groundDust(dt: number, I0: number) {
    const g = this.g, w = g.world;
    if (I0 < 0.15 || g.fx.smoke.n > 2200) return;
    this.dustT += dt * 22 * I0;
    while (this.dustT >= 1) {
      this.dustT -= 1;
      const a = Math.random() * 6.2832, rr = this.R * 1.1 * Math.sqrt(Math.random());
      const x = Math.floor(this.x + Math.cos(a) * rr), z = Math.floor(this.z + Math.sin(a) * rr);
      const I = this.Iat(x + .5, z + .5);
      if (I < 0.2 || Math.random() > I) continue;
      const y = w.topY(x, z);
      if (y < 1) continue;
      const m = w.mat[x + DZ * z + DY * y], kd = KIND[m];
      if (kd !== K_TERRAIN && kd !== K_GRANULAR) continue;
      voxelColorLinear(m, 0, 0, 0, 0, _col, 0);
      const l = 0.55, r = Math.sqrt(_col[0]) * l + 0.24, gg = Math.sqrt(_col[1]) * l + 0.22, b = Math.sqrt(_col[2]) * l + 0.2;
      g.fx.cloud(x + .5, y + 1.2, z + .5, (Math.random() - .5) * 2, 0.6 + Math.random() * 1.5, (Math.random() - .5) * 2, 3 + Math.random() * 3, 3 + Math.random() * 3, r, gg, b, 0.32, 2.2);
    }
  }

  private end() {
    this.on = false; this.fade = 0; this.cracks.length = 0;
    this.uniforms();
    this.g.sfx.quake(false);
  }

  clear() { if (this.on) this.end(); this.watchT = 0; this.objs.length = 0; }
}

// ====================================================================== Tsunami
// A onda é uma faixa comprida que anda numa direção T (do horizonte para a câmera). Para um ponto p:
// s = p·T (onde ele está ao longo da onda), b = p·T⊥ (de lado) e a = frente − s (quanto a frente já passou dele).
// A água sobe na parede da frente (a de −4 a 0), fica cheia até TF1 e escoa até TF2. A altura é a enchente até o
// chão típico do mapa mais a onda por cima dele (mais alta no ponto mirado e cansando conforme atravessa).
/** TR: largura do pé da onda (a parede sobe de a = −TR até a crista em a = 0) */
const TR = 12, TA0 = -TR - 2, TA1 = 186, TF1 = 120, TF2 = 180;

const TS_GLSL = /* glsl */`
uniform vec2 uTd;
uniform vec4 uTs;   // frente (s), base (y), enchente até o chão, onda acima do chão
uniform vec4 uTs2;  // centro lateral da onda, fôlego (1 → 0.6), k (0..1), meia largura da malha
uniform vec4 uTs3;  // centro lateral do mapa, fim lateral, avanço da crista, recorte no mapa (0/1)
float tsS(float a, float b, float x){ float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float tsRise(float a){ return pow(tsS(-${TR}.0, 0.0, a), 1.8); }
float tsFill(float a){ if (a < -${TR}.0) return 0.0; if (a < 0.0) return tsRise(a); return 1.0 - tsS(${TF1}.0, ${TF2}.0, a); }
float tsProf(float a){ if (a < -${TR}.0) return 0.0; if (a < 0.0) return tsRise(a); return (0.45 + 0.55 * exp(-a / 22.0)) * (1.0 - tsS(${TF1 - 30}.0, ${TF2}.0, a)); }
float tsH(float a, float b){
  float q = (b - uTs2.x) / 90.0;
  float lat = 0.75 + 0.25 * exp(-q * q);
  float edge = 1.0 - tsS(uTs3.y * 0.8, uTs3.y, abs(b - uTs3.x));
  return (uTs.z * tsFill(a) + uTs.w * lat * uTs2.y * tsProf(a)) * edge * uTs2.z;
}
float tsLip(float a){ return tsS(-${TR * 0.6}, -1.0, a) * (1.0 - tsS(0.5, 10.0, a)); }
// ponto da superfície: a crista avança por cima da própria base (a onda quebrando)
vec3 tsP(float a, float b){
  float h = tsH(a, b);
  float s = uTs.x - a + uTs3.z * tsH(0.0, b) * tsLip(a);
  vec2 xz = uTd * s + vec2(-uTd.y, uTd.x) * b;
  return vec3(xz.x, uTs.y + h - 1.5 * (1.0 - tsS(0.0, 0.6, h)), xz.y);
}
`;

const tsVS = /* glsl */`
  #include <common>
  #include <fog_pars_vertex>
  ${TS_GLSL}
  #ifdef CURTAIN
  attribute float gb;
  #endif
  varying vec3 vWP; varying vec3 vN; varying float vA; varying float vB; varying float vH; varying float vSt;
  void main(){
  #ifdef CURTAIN
    // parede de água na borda do mapa (maquete cortada): do chão da borda até a superfície
    vec2 xz = position.xy;
    float b = dot(xz, vec2(-uTd.y, uTd.x)), a = uTs.x - dot(xz, uTd);
    float hh = tsH(a, b), top = uTs.y + hh;
    vec3 p = vec3(xz.x, position.z > 0.5 ? max(gb, top) : gb, xz.y);
    // sem onda passando, a borda fica seca (mesmo onde o chão da borda é mais baixo que o mar)
    vN = normal; vA = a; vB = b; vH = hh > 0.3 ? top - gb : -1.0; vSt = position.z;
  #else
    float a = mix(${TA0}.0, ${TA1}.0, pow(position.x, 1.6));
    float b = uTs3.x + (position.y * 2.0 - 1.0) * uTs2.w;
    vec3 p = tsP(a, b);
    float ea = 0.35 + 0.015 * abs(a);
    vec3 n = normalize(cross(tsP(a + ea, b) - tsP(a - ea, b), tsP(a, b + 2.0) - tsP(a, b - 2.0)));
    vN = n; vA = a; vB = b; vH = tsH(a, b); vSt = 1.0 - abs(n.y);
  #endif
    vWP = p;
    vec4 mvPosition = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const tsFS = /* glsl */`
  #include <common>
  #include <fog_pars_fragment>
  uniform vec4 uTs3;
  uniform float uTime;
  uniform vec3 uSunDir, uSun, uAmb, uSky, uDeep, uLit, uFoam;
  varying vec3 vWP; varying vec3 vN; varying float vA; varying float vB; varying float vH; varying float vSt;
  float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
  float fbm(vec2 p){ return vn(p) * 0.5 + vn(p * 2.03 + 3.1) * 0.3 + vn(p * 4.1 + 7.7) * 0.2; }
  void main(){
    if (vH < 0.05) discard;
    if (uTs3.w > 0.5 && (vWP.x < -0.3 || vWP.z < -0.3 || vWP.x > ${SX}.3 || vWP.z > ${SZ}.3)) discard;
    vec3 N = normalize(vN);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(cameraPosition - vWP);
    // marolas e redemoinhos que andam junto com a água
    vec2 q = vec2(vA * 0.3, vB * 0.3);
    float n1 = fbm(q + vec2(uTime * 1.3, 0.0)), n2 = fbm(q * 1.7 + vec2(4.0, -uTime * 0.9));
    N = normalize(N + vec3(n1 - 0.5, 0.0, n2 - 0.5) * 0.45);
    // espuma: faixa da crista quebrando, riscos descendo pela parede, o pé da onda revirando o chão,
    // manchas compridas na enchente atrás e pintas soltas
    float lipF = smoothstep(-2.2, -0.6, vA) * (1.0 - smoothstep(1.0, 7.0, vA));
    float face = smoothstep(0.5, 0.75, fbm(vec2(vA * 0.45 - uTime * 0.9, vB * 0.16))) * smoothstep(-9.0, -2.0, vA) * (1.0 - step(0.0, vA));
    float streak = fbm(vec2(vA * 0.07 - uTime * 0.04, vB * 0.11));
    float fl = vn(vec2(vA * 0.9 + uTime * 2.0, vB * 0.9));
    float toe = 1.0 - smoothstep(0.4, 3.0, vH);
    float foam = lipF * (0.65 + 0.5 * n1) + face * 0.55 + smoothstep(0.56, 0.8, streak) * exp(-max(vA, 0.0) / 60.0) * 0.8
      + toe * 0.9 + smoothstep(0.82, 0.95, fl) * 0.4 * step(0.0, vA);
  #ifdef CURTAIN
    foam = max(toe * 0.85, smoothstep(0.82, 1.0, vSt) * (0.6 + 0.4 * n1));
  #endif
    foam = clamp(foam, 0.0, 1.0);
    vec3 L = normalize(uSunDir);
    float dif = max(dot(N, L), 0.0);
    // contra a luz, a parede fina fica verde-clara (o sol atravessando a água)
    float back = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * (0.3 + vSt);
    float thin = smoothstep(-4.5, -1.0, vA) * (1.0 - smoothstep(0.0, 4.0, vA));
    vec3 water = mix(uDeep, uLit, clamp(back * 1.4 + thin * 0.55, 0.0, 1.0));
    vec3 col = water * (uAmb * 2.0 + uSun * dif * 2.0);
    float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col = mix(col, uSky, fr * 0.35);
    vec3 R = reflect(-V, N);
    col += uSun * pow(max(dot(R, L), 0.0), 120.0) * 3.0 * (1.0 - foam);
    vec3 fc = uFoam * (uAmb * 2.0 + uSun * (0.6 + 1.4 * dif));
    col = mix(col, fc, foam);
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }`;

const tsRise = (a: number) => Math.pow(smooth(-TR, 0, a), 1.8);
const tsFill = (a: number) => a < -TR ? 0 : a < 0 ? tsRise(a) : 1 - smooth(TF1, TF2, a);
const tsProf = (a: number) => a < -TR ? 0 : a < 0 ? tsRise(a) : (0.45 + 0.55 * Math.exp(-a / 22)) * (1 - smooth(TF1 - 30, TF2, a));
/** quanto a crista avança por cima da base, por voxel de altura (igual no shader: uTs3.z) */
const TS_LIP = 0.3;

export class Tsunami {
  on = false;
  t = 0; s = 8;
  /** direção em que anda (unitária), frente (posição ao longo dela) e velocidade */
  tx = 0; tz = 1; f = 0; c = 30;
  /** de onde a água sai (mar ou chão), enchente até o chão típico e a onda por cima dele */
  base = 20; Hf = 0; Hs = 20;
  /** centro lateral da onda (ponto mirado) e do mapa; fim lateral; fôlego; força (0..1) */
  bP = 0; bC = 0; W = 520; D = 1; k = 0;
  /** mapa sem mar em volta: a onda é cortada na borda (maquete) */
  clip = false;
  removed = 0;
  private sMin = 0; private sMax = 256;
  private order = new Int32Array(SX * SZ); private sKey = new Float32Array(SX * SZ); private ptr = 0;
  private crossed = false;
  private budget = 0;
  private mesh: THREE.Mesh; private curtain: THREE.Mesh;
  private U = {
    uTd: { value: new THREE.Vector2(1, 0) },
    uTs: { value: new THREE.Vector4() }, uTs2: { value: new THREE.Vector4() }, uTs3: { value: new THREE.Vector4() },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
    uSky: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color(0.025, 0.07, 0.065) }, uLit: { value: new THREE.Color(0.07, 0.22, 0.19) },
    uFoam: { value: new THREE.Color(0.9, 0.93, 0.95) },
  };
  /** prédios da cidade: o quanto sofrem e os apoios que já estão para ceder */
  private vul = new Float32Array(64); private chip = new Float32Array(64);
  private sprayT = 0; private sndT = 0; private snd = new Float32Array(8); private surgeT = 0; private hitN = 0;
  private douseT = 0; private scareT = 0; private boatT = 0;
  /** acalmando (botão direito): segundos até sumir; −1 = não */
  private calmT = -1;
  /** casas, faróis e quiosques no caminho: a crista chega e, se for forte para eles, vão inteiros correnteza abaixo */
  private houses: HouseObj[] = [];
  private scanIt: Generator<void> | null = null;
  /** a correnteza (para cacos, pedaços, carros, bichos e poeira) */
  flow: Flow;
  /** o ponto está debaixo d'água da onda? (câmera submersa) */
  readonly under: (x: number, y: number, z: number) => boolean;

  constructor(public g: Game) {
    const mk = (curtain: boolean) => new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.U },
      vertexShader: tsVS, fragmentShader: tsFS, fog: true, side: THREE.DoubleSide,
      defines: curtain ? { CURTAIN: 1 } : {},
    });
    // malha da onda: u ao longo (mais densa na frente), v de lado
    const NU = 160, NV = 200;
    const pos = new Float32Array((NU + 1) * (NV + 1) * 3), idx: number[] = [];
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const k = (j * (NU + 1) + i) * 3; pos[k] = i / NU; pos[k + 1] = j / NV; }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, mk(false));
    this.curtain = new THREE.Mesh(new THREE.BufferGeometry(), mk(true));
    for (const m of [this.mesh, this.curtain]) { m.frustumCulled = false; m.visible = false; g.render.scene.add(m); }
    this.flow = (x, y, z, out) => this.flowAt(x, y, z, out);
    this.under = (x, y, z) => this.on && y < this.surfAt(x, z) - 0.2;
  }

  get busy() { return this.on; }

  /** Botão direito: o mar se acalma (a onda baixa em ~2 s e a água escoa). */
  calm() { if (this.on && this.calmT < 0) this.calmT = 2; }

  /** posição lateral (ao longo da frente) de (x, z) */
  private lat(x: number, z: number) { return z * this.tx - x * this.tz; }

  /** altura da água acima da base para (a, b) */
  H(a: number, b: number) {
    if (a < -TR || a > TF2) return 0;
    const q = (b - this.bP) / 90;
    const lat = 0.75 + 0.25 * Math.exp(-q * q);
    const edge = 1 - smooth(this.W * 0.8, this.W, Math.abs(b - this.bC));
    return (this.Hf * tsFill(a) + this.Hs * lat * this.D * tsProf(a)) * edge * this.k;
  }

  /** altura da superfície em (x, z) agora (-1 = seco) */
  surfAt(x: number, z: number) {
    if (!this.on) return -1;
    const h = this.H(this.f - (x * this.tx + z * this.tz), this.lat(x, z));
    return h > 0.3 ? this.base + h : -1;
  }

  /** Nível de onde a onda sai: o mar; sem mar, a água na borda do mapa (ilha) ou um pouco abaixo do chão. */
  private levels() {
    const w = this.g.world, land: number[] = [], edgeW: number[] = [];
    let edgeN = 0;
    for (let z = 2; z < SZ; z += 4) for (let x = 2; x < SX; x += 4) {
      const gy = groundAt(w, x, z);
      if (gy <= 0) continue;
      const edge = x < 8 || z < 8 || x > SX - 9 || z > SZ - 9;
      if (edge) edgeN++;
      if (KIND[w.mat[x + DZ * z + DY * (gy - 1)]] === K_LIQUID) { if (edge) edgeW.push(gy); }
      else land.push(gy);
    }
    land.sort((a, b) => a - b);
    const gl = land.length ? land[Math.floor(land.length * 0.4)] : this.g.render.volY0;
    // o mapa é uma maquete solta no ar: a onda nasce na borda de lá e é cortada nas bordas (vê-se o corte da água)
    this.clip = true;
    if (w.seaLevel >= 0) this.base = w.seaLevel + 1;
    else if (edgeW.length > edgeN * 0.4) { edgeW.sort((a, b) => a - b); this.base = edgeW[edgeW.length >> 1]; }
    else this.base = gl - 1;
    this.Hf = Math.max(0, gl - this.base);
  }

  spawn(px: number, pz: number, size: number) {
    const g = this.g, cam = g.render.camera;
    if (this.on) this.end();
    // vem do horizonte em direção à câmera (olhando reto para baixo: do alto da tela para baixo)
    cam.getWorldDirection(_f);
    let tx = -_f.x, tz = -_f.z, l = Math.hypot(tx, tz);
    if (l < 0.15) { _f.set(0, 1, 0).applyQuaternion(cam.quaternion); tx = -_f.x; tz = -_f.z; l = Math.hypot(tx, tz) || 1; }
    this.tx = tx / l; this.tz = tz / l;
    let s0 = 1e9, s1 = -1e9;
    for (const [x, z] of [[0, 0], [SX, 0], [0, SZ], [SX, SZ]]) { const s = x * this.tx + z * this.tz; s0 = Math.min(s0, s); s1 = Math.max(s1, s); }
    this.sMin = s0; this.sMax = s1;
    this.levels();
    this.s = size; this.c = 22 + 1.2 * size; this.Hs = 12 + 5 * size;
    // onda pequena só sobe parte do caminho até o chão típico (costão alto segura); a grande passa por cima de tudo
    this.Hf *= 0.35 + 0.65 * Math.min(1, Math.max(0, (size - 4) / 8));
    this.bP = this.lat(px, pz); this.bC = this.lat(SX / 2, SZ / 2);
    this.W = this.clip ? 1e5 : 520;
    // no mar ela aparece lá longe; sem mar, nasce na borda de lá do mapa
    this.f = this.clip ? s0 - 6 : s0 - 110;
    this.t = 0; this.k = 0; this.D = 1; this.removed = 0; this.crossed = false; this.on = true;
    this.sprayT = 0; this.sndT = 0; this.surgeT = 0; this.hitN = 0; this.douseT = 0; this.scareT = 0; this.boatT = 0; this.calmT = -1;
    const L = g.city.list;
    if (this.vul.length < L.length) { this.vul = new Float32Array(L.length + 8); this.chip = new Float32Array(L.length + 8); }
    for (const st of L) { this.vul[st.i] = 0.6 + Math.random() * 0.8; this.chip[st.i] = 0; }
    this.sortCols();
    this.houses = [];
    this.scanIt = scanHousesIter(g, SX / 2, SZ / 2, 182, Math.max(1, Math.floor(this.base - 10)), Math.min(SY - 1, Math.floor(this.base + this.Hf + this.Hs + 4)), 220, this.houses, 6, this.tx, this.tz);
    this.buildCurtain();
    this.mesh.visible = true; this.curtain.visible = this.clip;
    g.waterAt = this.under;
    this.waterColors();
    this.uniforms();
    g.sfx.surge(0.7, 160);
  }

  /** Colunas do mapa em ordem de chegada da frente (a varredura anda por essa lista). */
  private sortCols() {
    const key = this.sKey, ord = this.order, n = SX * SZ;
    const B = Math.ceil((this.sMax - this.sMin) * 2) + 2;
    const cnt = new Int32Array(B + 1);
    for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
      const s = (x + .5) * this.tx + (z + .5) * this.tz;
      key[x + SX * z] = s;
      cnt[Math.floor((s - this.sMin) * 2) + 1]++;
    }
    for (let b = 1; b <= B; b++) cnt[b] += cnt[b - 1];
    for (let c = 0; c < n; c++) ord[cnt[Math.floor((key[c] - this.sMin) * 2)]++] = c;
    this.ptr = 0;
  }

  /** Paredes d'água nas bordas do mapa (só sem mar): do chão da borda até a superfície. */
  private buildCurtain() {
    if (!this.clip) return;
    const w = this.g.world, P: number[] = [], Nn: number[] = [], G: number[] = [], I: number[] = [];
    const side = (x0: number, z0: number, dx: number, dz: number, n: number, nx: number, nz: number) => {
      const v0 = P.length / 3;
      for (let k = 0; k <= n; k++) {
        const x = x0 + dx * k, z = z0 + dz * k;
        const gx = Math.max(0, Math.min(SX - 1, Math.floor(x - (nx > 0 ? 0.5 : 0) + (nx < 0 ? 0.5 : 0))));
        const gz = Math.max(0, Math.min(SZ - 1, Math.floor(z - (nz > 0 ? 0.5 : 0) + (nz < 0 ? 0.5 : 0))));
        const gb = groundAt(w, gx, gz);
        for (let t = 0; t < 2; t++) { P.push(x + nx * 0.05, z + nz * 0.05, t); Nn.push(nx, 0, nz); G.push(gb); }
        if (k < n) { const a = v0 + k * 2; I.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
      }
    };
    const st = 2;
    side(0, 0, st, 0, SX / st, 0, -1);
    side(SX, 0, 0, st, SZ / st, 1, 0);
    side(SX, SZ, -st, 0, SX / st, 0, 1);
    side(0, SZ, 0, -st, SZ / st, -1, 0);
    const geo = this.curtain.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
    geo.setAttribute('gb', new THREE.Float32BufferAttribute(G, 1));
    geo.setIndex(I);
  }

  private uniforms() {
    const u = this.U, r = this.g.render;
    u.uTd.value.set(this.tx, this.tz);
    u.uTs.value.set(this.f, this.base, this.Hf, this.Hs);
    u.uTs2.value.set(this.bP, this.D, this.k, this.clip ? 200 : 560);
    u.uTs3.value.set(this.bC, this.W, TS_LIP, this.clip ? 1 : 0);
    u.uTime.value = this.t;
    u.uSunDir.value.copy(r.sun.position).sub(r.sun.target.position).normalize();
    u.uSun.value.copy(r.sun.color).multiplyScalar(r.sun.intensity * 0.16);
    u.uAmb.value.copy(r.hemi.color).multiplyScalar(r.hemi.intensity * 0.85).add(_tmpC.copy(r.hemi.groundColor).multiplyScalar(r.hemi.intensity * 0.35));
    u.uSky.value.copy(r.hemi.color).multiplyScalar(r.hemi.intensity * 1.8);
  }

  /** Cor da água igual à do mapa: a da água dos voxels, mais funda no mar; barrenta se o rio for barrento. */
  private waterColors() {
    const wl = _col, U = this.U, sea = SEA_U.uSea.value, wc = SEA_U.uWaterCol.value;
    voxelColorLinear(M.WATER, 0, 0, 0, 0, wl, 0);
    const tr = 0.28 + (0.13 - 0.28) * sea, tg = 0.5 + (0.31 - 0.5) * sea, tb = 0.78 + (0.5 - 0.78) * sea;
    U.uDeep.value.setRGB(wl[0] * tr * 0.5, wl[1] * tg * 0.5, wl[2] * tb * 0.5);
    U.uLit.value.setRGB(wl[0] * 0.32, wl[1] * 0.68, wl[2] * 0.52);
    // rio barrento: a onda vem do mar, então só puxa um pouco da cor dele
    if (wc.w > 0) {
      U.uDeep.value.lerp(_tmpC.setRGB(wc.x * 0.5, wc.y * 0.5, wc.z * 0.5), wc.w * 0.4);
      U.uLit.value.lerp(_tmpC.setRGB(wc.x, wc.y, wc.z), wc.w * 0.4);
    }
  }

  /** A correnteza em (x,y,z): leva tudo para a frente (e de volta no fim, quando escoa) e faz boiar. */
  flowAt(x: number, y: number, z: number, out: THREE.Vector3): number {
    if (!this.on || this.k <= 0.01) return 0;
    if (this.clip && (x < 0 || z < 0 || x > SX || z > SZ)) return 0;
    const a = this.f - (x * this.tx + z * this.tz);
    if (a < -TR - 0.5 || a > TF2) return 0;
    const h = this.H(a, this.lat(x, z));
    if (h < 0.3) return 0;
    const dep = this.base + h - y;
    if (dep < -1) return 0;
    const fr = Math.exp(-Math.max(0, a) / 30);
    const u = this.c * (0.3 + 0.7 * fr) - this.c * 0.55 * smooth(TF1 - 40, TF2, a);
    // boia: o que afundou sobe até a superfície e fica nela (sem ser jogado para o alto)
    out.set(this.tx * u, dep < 0 ? -1 : Math.min(7, 1 + dep * 0.9), this.tz * u);
    return (a < 8 ? 6 : 3.5) * this.k;
  }

  update(dt: number) {
    if (!this.on || dt <= 0) return;
    const g = this.g;
    this.t += dt;
    this.f += this.c * dt;
    this.D = 1 - 0.4 * Math.max(0, Math.min(1, (this.f - this.sMin) / (this.sMax - this.sMin)));
    const endF = this.sMax + TF2 + (this.clip ? 4 : 40);
    this.k = smooth(0, 1.2, this.t) * (1 - smooth(endF - 30, endF, this.f));
    if (this.f >= endF) { this.end(); return; }
    if (this.calmT >= 0) {
      this.calmT -= dt;
      if (this.calmT <= 0) { this.end(); return; }
      this.k *= smooth(0, 2, this.calmT);
    }
    if (!this.crossed && this.f > this.sMax) { this.crossed = true; g.ach.unlock('maremoto'); }
    this.uniforms();
    this.budget = g.debris.free - 2500;
    // acha as casas aos poucos (a onda ainda está longe nos primeiros quadros)
    if (this.scanIt) {
      const t0 = performance.now();
      while (performance.now() - t0 < 4) if (this.scanIt.next().done) { this.scanIt = null; break; }
    }
    this.sweep();
    if (this.houses.length) this.houseHits();
    if (g.bridge.any) this.bridgeHit();
    if (g.city.any) this.buildings(dt);
    // tudo o que está solto vai junto
    g.debris.flow(this.flow, dt);
    if (g.bodies.active) g.bodies.flow(this.flow, dt);
    if (g.vehicles.any) g.vehicles.flow(this.flow, dt);
    g.critters.flow(this.flow, dt);
    g.fx.flow = this.flow;
    this.extras(dt);
  }

  /** A frente passando: cada coluna leva a pancada uma vez, do chão até a crista. */
  private sweep() {
    const ord = this.order, key = this.sKey, lead = this.f + TR * 0.7;
    let guard = 0;
    while (this.ptr < ord.length && key[ord[this.ptr]] <= lead && guard++ < 20000) {
      const c = ord[this.ptr++];
      this.hitCol(c % SX, (c / SX) | 0);
    }
  }

  private hitCol(x: number, z: number) {
    const g = this.g, w = g.world, mat = w.mat;
    const crest = this.H(0, this.lat(x + .5, z + .5));
    if (crest < 1) return;
    const top = this.base + crest;
    const yHi = Math.min(SY - 2, Math.floor(top)), yLo = Math.max(1, Math.floor(this.base) - 2);
    const ux = this.tx > 0.25 ? -1 : this.tx < -0.25 ? 1 : 0, uz = this.tz > 0.25 ? -1 : this.tz < -0.25 ? 1 : 0;
    const sx = ux !== 0 && x + ux >= 0 && x + ux < SX, sz = uz !== 0 && z + uz >= 0 && z + uz < SZ;
    const thr = 0.55 + 0.03 * (this.s - 4);
    const open = (j: number) => { const mm = mat[j]; return !mm || KIND[mm] === K_LIQUID; };
    for (let y = yLo; y <= yHi; y++) {
      const i = x + DZ * z + DY * y, m = mat[i];
      if (!m) continue;
      const kd = KIND[m];
      if (kd === K_LIQUID || kd === K_VEH || kd === K_BEDROCK) continue;
      // só o que a água alcança: aberto do lado de onde ela vem, ou por cima
      const up = open(i + DY);
      if (!up && !(sx && open(i + ux)) && !(sz && open(i + uz * DZ))) continue;
      let p: number;
      if (LEAFY[m] || GLASSY[m]) p = 0.85;
      else if (kd === K_GRANULAR) p = up ? 0.35 : 0.1;
      else if (kd === K_TERRAIN) p = up && HARD[m] <= 0.35 ? 0.05 : 0;
      else { const q = (thr - HARD[m]) / 0.25; p = q <= 0 ? 0 : 0.7 * Math.pow(Math.min(1, q), 1.3); }
      p *= Math.min(1, (top - y) / 4) * this.k;
      if (p <= 0 || Math.random() >= p) continue;
      // poste, cerca, árvore pequena: às vezes vai inteiro, rolando na correnteza
      if (kd === K_STRUCT && (w.flags[i] >> GRP_SHIFT) && Math.random() < 0.12 && g.topple(x, y, z, this.tx * this.c, this.tz * this.c, 30) > 0) continue;
      this.knock(x, y, z, i, m);
    }
  }

  /** A crista passando pela ponte acima do tabuleiro arrebenta o cabo ali (e o resto vem em cascata). */
  private bridgeHit() {
    const br = this.g.bridge;
    for (const rs of br.runs) {
      if (rs.snapped) continue;
      const r = rs.r, z = BR.ZC + (r.side ? 12.5 : -12.5);
      for (let x = r.x0; x <= r.x1; x += 6) {
        const a = this.f - (x * this.tx + z * this.tz);
        if (a < 0 || a > 6 || this.base + this.H(a, this.lat(x, z)) < BR.DECK - 2) continue;
        br.snap(rs, Math.max(0, Math.min(rs.len - 1, Math.round(x - r.x0 + (Math.random() - .5) * 8))), true);
        break;
      }
    }
  }

  /** A crista chegando em cada construção: se a água passa da altura dela (pesando o material), ela vai inteira:
   *  paredes tombando correnteza abaixo e o telhado saindo boiando. Senão fica, e a varredura vai roendo. */
  private houseHits() {
    const thr = 0.55 + 0.03 * (this.s - 4);
    for (let k = 0; k < this.houses.length; k++) {
      const o = this.houses[k];
      const a = this.f - (o.cx * this.tx + o.cz * this.tz);
      if (a < -TR * 0.6 + o.lim * 4 || this.k < 0.9) continue;
      this.houses.splice(k--, 1);
      const dep = this.base + this.H(0, this.lat(o.cx, o.cz)) - o.y0;
      const force = dep / Math.max(8, o.h) * thr / Math.max(0.3, o.hd);
      if (force < 0.55 + o.vul * 0.3) continue;
      const ja = (Math.random() - .5) * 0.5, c = Math.cos(ja), sn = Math.sin(ja);
      collapseHouse(this.g, o, this.tx * c - this.tz * sn, this.tx * sn + this.tz * c, true, this.dropFn);
    }
  }

  private dropFn: DropFn = (x, y, z, i, m, spawn, vx, vz) => {
    const g = this.g, w = g.world, t = w.tint[i];
    w.set(x, y, z, 0);
    this.removed++; this.hitN++; g.stats.destroyed++;
    this.snd[SOUND[m]]++;
    if (!spawn) return;
    const glass = GLASSY[m] === 1;
    g.debris.spawn(x + .5, y + .5, z + .5, vx + (Math.random() - .5) * 2, 1 + Math.random() * 3, vz + (Math.random() - .5) * 2, m, t,
      glass ? (0.5 + Math.random() * 0.4) * 0.55 : 0.5 + Math.random() * 0.45, glass ? P_NOSETTLE : 0, x, y, z);
  };

  /** Arranca o voxel e joga o caco na correnteza (com os cacos no limite, ele some debaixo d'água). */
  private knock(x: number, y: number, z: number, i: number, m: number) {
    const g = this.g, w = g.world, t = w.tint[i];
    w.set(x, y, z, 0);
    this.removed++; this.hitN++; g.stats.destroyed++;
    this.snd[SOUND[m]]++;
    if (this.budget-- <= 0) return;
    const leaf = LEAFY[m] === 1, glass = GLASSY[m] === 1;
    const sz = leaf ? 0.4 + Math.random() * 0.35 : glass ? (0.5 + Math.random() * 0.4) * 0.55 : 0.5 + Math.random() * 0.45;
    g.debris.spawn(x + .5, y + .5, z + .5, this.tx * this.c * 0.6 + (Math.random() - .5) * 5, 2 + Math.random() * 5,
      this.tz * this.c * 0.6 + (Math.random() - .5) * 5, m, t, sz, glass ? P_NOSETTLE : 0, x, y, z);
  }

  /** Prédios da cidade com água funda: a base do lado de baixo da correnteza vai cedendo e ele tomba para lá. */
  private buildings(dt: number) {
    const g = this.g, w = g.world, mat = w.mat, flags = w.flags;
    for (const st of g.city.list) {
      if (st.busy || st.down) continue;
      const a = this.f - (st.cx * this.tx + st.cz * this.tz);
      if (a < 0 || a > TF2) continue;
      const b = st.b, sup = b.sup[0];
      if (!sup || !sup.length) continue;
      const depth = this.base + this.H(a, this.lat(st.cx, st.cz)) - b.ys[0];
      if (depth < 3) continue;
      const i = st.i;
      this.chip[i] += dt * 0.3 * (depth - 3) / 12 * (a < 25 ? 1.5 : 1) * this.vul[i] * sup.length * Math.pow(Math.max(0.2, (this.s - 2) / 8), 1.5);
      let guard = 0;
      while (this.chip[i] >= 1 && guard++ < 40) {
        this.chip[i] -= 1;
        for (let tries = 0; tries < 8; tries++) {
          const j = sup[(Math.random() * sup.length) | 0];
          if (!mat[j] || (flags[j] >> GRP_SHIFT) !== b.g) continue;
          const x = j % SX, z = ((j / SX) | 0) % SZ, y = (j / DY) | 0;
          if ((x + .5 - st.cx) * this.tx + (z + .5 - st.cz) * this.tz < 0) continue;
          this.knock(x, y, z, j, mat[j]);
          break;
        }
      }
    }
  }

  /** Borrifo na crista, fogo apagando, barcos virando, bichos fugindo, som e tremida. */
  private extras(dt: number) {
    const g = this.g, cam = g.render.camera.position;
    // névoa saindo da crista
    this.sprayT += dt * 70 * this.k;
    const Lb = this.clip ? 185 : 320;
    while (this.sprayT >= 1) {
      this.sprayT -= 1;
      if (g.fx.smoke.n > 2600) { this.sprayT = 0; break; }
      const b = this.bC + (Math.random() * 2 - 1) * Lb, hC = this.H(0, b);
      if (hC < 2) continue;
      const s = this.f + TS_LIP * hC * 0.9 + (Math.random() - .5) * 3;
      const x = this.tx * s - this.tz * b, z = this.tz * s + this.tx * b;
      if (this.clip && (x < 0 || z < 0 || x > SX || z > SZ)) continue;
      const v = this.c * (0.6 + Math.random() * 0.3);
      g.fx.cloud(x, this.base + hC + (Math.random() - .3) * 2, z, this.tx * v, 2 + Math.random() * 6, this.tz * v,
        3 + Math.random() * 4, 1.2 + Math.random() * 1.2, 0.93, 0.95, 0.97, 0.5, 2);
    }
    // a frente apaga o fogo por onde passa
    if (g.fire.n > 0 && (this.douseT -= dt) <= 0) {
      this.douseT = 0.2;
      for (let b = this.bC - 190; b <= this.bC + 190; b += 12) {
        const h = this.H(2, b);
        if (h < 1) continue;
        const s = this.f - 2, x = this.tx * s - this.tz * b, z = this.tz * s + this.tx * b;
        if (x < -8 || z < -8 || x > SX + 8 || z > SZ + 8) continue;
        g.fire.douse(x, this.base + h * 0.5, z, Math.max(10, h * 0.7));
      }
    }
    // barcos pegos pela parede d'água viram destroço
    if (g.boats.any && (this.boatT -= dt) <= 0) {
      this.boatT = 0.1;
      g.boats.wreckIf((bt) => {
        const a = this.f - (bt.pos.x * this.tx + bt.pos.z * this.tz);
        return a > -TR && a < 4 && this.H(0, this.lat(bt.pos.x, bt.pos.z)) > 5;
      });
    }
    // bichos fogem da frente
    if ((this.scareT -= dt) <= 0) {
      this.scareT = 0.5;
      const s = this.f + 40, x = this.tx * s - this.tz * this.bC, z = this.tz * s + this.tx * this.bC;
      g.critters.scare(x, this.base + this.Hf, z, 200, 2.5);
    }
    // som: o rugido cresce com a frente chegando; pancadas do que está sendo arrancado
    const ac = this.f - (cam.x * this.tx + cam.z * this.tz);
    const near = Math.max(0, 1 - Math.abs(ac + 4) / 140) * (1 / (1 + Math.max(0, cam.y - this.base - this.Hf - this.Hs) / 120));
    g.sfx.surf(true, this.k * (0.3 + 0.7 * near), near);
    g.render.shake = Math.max(g.render.shake, 0.2 * near * near * this.k);
    if ((this.sndT -= dt) <= 0) {
      this.sndT = 0.11;
      let best = 0, tot = 0;
      for (let c = 0; c < 8; c++) { tot += this.snd[c]; if (this.snd[c] > this.snd[best]) best = c; }
      if (tot > 0) { g.sfx.hit(best, Math.min(1.1, 0.25 + tot / 60), Math.abs(ac) * 0.6); this.snd.fill(0); }
    }
    if ((this.surgeT -= dt) <= 0) {
      this.surgeT = 0.35;
      if (this.hitN > 50) g.sfx.surge(Math.min(1.2, this.hitN / 300), Math.abs(ac));
      this.hitN = 0;
    }
  }

  private end() {
    this.on = false; this.k = 0;
    this.mesh.visible = false; this.curtain.visible = false;
    const g = this.g;
    g.sfx.surf(false);
    if (g.fx.flow === this.flow) g.fx.flow = null;
    if (g.waterAt === this.under) g.waterAt = null;
  }

  clear() { if (this.on) this.end(); this.houses.length = 0; this.scanIt = null; }
}
