// Luz volumétrica: o ar ganha luz de verdade.
// Para cada pixel (em meia ou um quarto da resolução) o raio da câmera atravessa a neblina e soma a luz que ela espalha:
//  - do sol (ou da lua), consultando o mapa de sombra: onde um prédio ou uma árvore faz sombra o ar fica escuro,
//    e o que sobra entre as sombras vira raio de sol (crepuscular);
//  - da sombra das nuvens passando;
//  - dos postes, fogueiras e explosões (luz pontual: conta fechada, halo liso, sem degraus);
//  - dos fachos: lanterna, faróis, farol da ilha (luz de cone, medida passo a passo).
// A neblina é mais densa perto do chão, tem bruma rasteira e manchas que o vento leva (ruído 3D).
// Depois, a imagem é composta em resolução cheia com um filtro que respeita a profundidade (não vaza nas bordas).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const MAX_P = 8, MAX_S = 6;

/** Facho de luz (cone) só para a neblina: posição, direção, cor×intensidade, alcance, cossenos do cone. */
export interface VSpot { p: THREE.Vector3; d: THREE.Vector3; c: THREE.Color; i: number; r: number; co: number; ci: number }
export interface VPoint { p: THREE.Vector3; c: THREE.Color; i: number; r: number }

/** Parâmetros do ar (vêm do horário e do mapa). */
export interface VolParams {
  dens: number;   // densidade no chão (por voxel)
  fall: number;   // queda com a altura (1/H)
  mist: number;   // bruma rasteira (densidade extra junto ao chão)
  mistH: number;  // altura da bruma
  g: number;      // anisotropia: espalha para a frente (brilho em volta do sol)
  sunK: number;   // força dos raios de sol/lua
  ambK: number;   // luz do céu na neblina
  noise: number;  // manchas que o vento leva (0..1)
}

function makeNoise3D(n = 32) {
  // ruído de valor repetível (rede 8³ + 16³), suave: as manchas não mostram a grade
  let s = 1234567;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const lat = (m: number) => { const a = new Float32Array(m * m * m); for (let i = 0; i < a.length; i++) a[i] = rnd(); return a; };
  const L1 = lat(8), L2 = lat(16);
  const smp = (L: Float32Array, m: number, x: number, y: number, z: number) => {
    const fx = x * m, fy = y * m, fz = z * m;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
    let tx = fx - x0, ty = fy - y0, tz = fz - z0;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty); tz = tz * tz * (3 - 2 * tz);
    const g = (i: number, j: number, k: number) => L[((i % m) + m) % m + m * (((j % m) + m) % m) + m * m * (((k % m) + m) % m)];
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(g(x0, y0, z0), g(x0 + 1, y0, z0), tx), l(g(x0, y0 + 1, z0), g(x0 + 1, y0 + 1, z0), tx), ty),
      l(l(g(x0, y0, z0 + 1), g(x0 + 1, y0, z0 + 1), tx), l(g(x0, y0 + 1, z0 + 1), g(x0 + 1, y0 + 1, z0 + 1), tx), ty), tz);
  };
  const data = new Uint8Array(n * n * n);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = smp(L1, 8, x / n, y / n, z / n) * 0.66 + smp(L2, 16, x / n, y / n, z / n) * 0.34;
    data[x + n * (y + n * z)] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

const VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function marchFrag(cloudGLSL: string) {
  return /* glsl */`
  uniform sampler2D tDepth;
  uniform sampler2DShadow tShadow;
  uniform sampler3D tNoise;
  uniform mat4 uInvProj, uCamWorld, uShadowMat;
  uniform vec3 uCamPos, uSunCol, uAmb;
  uniform float uHasShadow, uDens, uFall, uY0, uMist, uMistH, uNoiseK, uG, uMaxD, uWaterY, uLightK;
  uniform int uSteps, uPN, uSN;
  uniform vec2 uSunUV; uniform float uShaft, uAspect; uniform vec3 uShaftCol;
  uniform vec4 uPPos[${MAX_P}]; uniform vec3 uPCol[${MAX_P}];
  uniform vec4 uSPos[${MAX_S}]; uniform vec4 uSDir[${MAX_S}]; uniform vec4 uSCol[${MAX_S}];
  ${cloudGLSL}
  varying vec2 vUv;
  float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  float hg(float c, float g){ float g2 = g * g; return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5)); }
  float dens(vec3 p){
    float hp = max(p.y - uY0, 0.0);
    float d = uDens * exp(-hp * uFall) + uMist * exp(-hp / uMistH);
    if (uNoiseK > 0.0) {
      vec3 q = p * vec3(0.019, 0.031, 0.019) + vec3(uWind.x, -0.35, uWind.y) * uTime * 0.0055;
      float n = texture(tNoise, q).r * 0.62 + texture(tNoise, q * 2.71 + vec3(0.31, 0.17, 0.53)).r * 0.38;
      d *= mix(1.0, smoothstep(0.2, 0.8, n) * 1.9, uNoiseK);
    }
    return d;
  }
  float sunVis(vec3 p){
    if (uHasShadow < 0.5) return 1.0;
    vec4 sc = uShadowMat * vec4(p, 1.0);
    sc.xyz /= sc.w;
    if (sc.x <= 0.0 || sc.x >= 1.0 || sc.y <= 0.0 || sc.y >= 1.0 || sc.z >= 1.0) return 1.0;
    return texture(tShadow, vec3(sc.xy, sc.z - 0.0004));
  }
  // trecho [t0, t1] do raio dentro do cone (ápice S, eixo D, cosseno cA) e da esfera de alcance r, cortado em [0, tMax]
  vec2 coneSeg(vec3 ro, vec3 rd, vec3 S, vec3 D, float cA, float r, float tMax){
    vec3 co = ro - S;
    // esfera de alcance
    float bs = dot(co, rd), cs = dot(co, co) - r * r, ds = bs * bs - cs;
    if (ds <= 0.0) return vec2(1.0, 0.0);
    ds = sqrt(ds);
    float lo = max(0.0, -bs - ds), hi = min(tMax, -bs + ds);
    if (hi <= lo) return vec2(1.0, 0.0);
    float rdD = dot(rd, D), coD = dot(co, D), c2 = cA * cA;
    float a = rdD * rdD - c2;
    float b = 2.0 * (rdD * coD - dot(rd, co) * c2);
    float c = coD * coD - dot(co, co) * c2;
    if (abs(a) < 1e-5) a = a < 0.0 ? -1e-5 : 1e-5;
    float det = b * b - 4.0 * a * c;
    float t0, t1;
    // a > 0 sempre corta o plano do ápice entre as raízes; det < 0 aí é só arredondamento (raio passando pelo ápice)
    if (det < 0.0 && a < 0.0) return vec2(1.0, 0.0);
    {
      det = sqrt(max(det, 0.0));
      float r1 = (-b - det) / (2.0 * a), r2 = (-b + det) / (2.0 * a);
      if (r1 > r2) { float tt = r1; r1 = r2; r2 = tt; }
      if (a > 0.0) {   // a direção cabe no cone: um dos lados infinitos é a folha da frente
        if (rdD > 0.0) { t0 = r2; t1 = 1e9; } else { t0 = -1e9; t1 = r1; }
      } else {         // atravessa uma folha: confere se é a da frente
        if (coD + rdD * (r1 + r2) * 0.5 <= 0.0) return vec2(1.0, 0.0);
        t0 = r1; t1 = r2;
      }
    }
    return vec2(max(t0, lo), min(t1, hi));
  }
  void main(){
    float depth = texture2D(tDepth, vUv).x;
    vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vp.xyz /= vp.w;
    vec3 wp = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
    vec3 ro = uCamPos;
    vec3 rd = normalize(wp - ro);
    float dist = depth >= 0.999999 ? min(uMaxD, 320.0) : min(length(wp - ro), uMaxD);   // o céu já tem a própria bruma
    // mar e rio: o raio para na superfície (a água não escreve profundidade)
    if (uWaterY > -0.5 && ro.y > uWaterY && rd.y < -1e-3) dist = min(dist, (uWaterY - ro.y) / rd.y);
    float jit = ign(gl_FragCoord.xy);
    float cS = dot(rd, uSunDir);
    vec3 sunL = uSunCol * mix(hg(cS, -0.25), hg(cS, uG), 0.75);
    vec3 scat = vec3(0.0); float T = 1.0, tPrev = 0.0, N = float(uSteps);
    for (int i = 0; i < 40; i++) {
      if (i >= uSteps) break;
      float f1 = (float(i) + 1.0) / N;
      float t1 = dist * f1 * f1;              // passos mais curtos perto da câmera
      float ds = t1 - tPrev;
      vec3 p = ro + rd * mix(tPrev, t1, jit);
      tPrev = t1;
      float s = dens(p);
      if (s < 1e-6) continue;
      vec3 L = uAmb;
      if (dot(sunL, sunL) > 1e-8) L += sunL * sunVis(p) * cloudShadow(p);
      float tr = exp(-s * ds);
      scat += T * L * (1.0 - tr);
      T *= tr;
      if (T < 0.004) break;
    }
    // fachos: o trecho do raio dentro do cone é medido à parte, com passos próprios (o facho fica liso)
    for (int k = 0; k < ${MAX_S}; k++) {
      if (k >= uSN) break;
      vec3 S = uSPos[k].xyz, D = uSDir[k].xyz; float r = uSPos[k].w, cO = uSDir[k].w;
      vec2 seg = coneSeg(ro, rd, S, D, cO, r, dist);
      if (seg.y <= seg.x) continue;
      float dt = (seg.y - seg.x) / 8.0;
      vec3 acc = vec3(0.0);
      for (int j = 0; j < 8; j++) {
        float t = seg.x + (float(j) + jit) * dt;
        vec3 p = ro + rd * t;
        vec3 dl = S - p; float d2 = dot(dl, dl);
        vec3 l = dl * inversesqrt(d2 + 1e-6);
        float cone = smoothstep(cO, uSCol[k].w, dot(-l, D));
        float fo = max(1.0 - d2 / (r * r), 0.0); fo *= fo;
        float sd = max(dens(p), uDens * 0.3);   // um fiapo de ar úmido até no alto (o facho do farol não some)
        acc += cone * fo / (d2 + 0.8) * (hg(dot(l, rd), 0.62) * 0.65 + 0.028) * sd * exp(-sd * t);
      }
      scat += uSCol[k].rgb * acc * dt * uLightK;
    }
    // luzes pontuais: integral fechada de 1/d² ao longo do raio (halo liso em volta do poste)
    for (int k = 0; k < ${MAX_P}; k++) {
      if (k >= uPN) break;
      vec3 Lv = uPPos[k].xyz - ro; float t0 = dot(Lv, rd);
      float h2 = max(dot(Lv, Lv) - t0 * t0, 0.0) + 0.4; float h = sqrt(h2);
      float a = (atan((dist - t0) / h) - atan(-t0 / h)) / h;
      float sl = dens(uPPos[k].xyz) + uDens * 0.25;
      float tr = exp(-sl * clamp(t0, 0.0, dist));
      scat += uPCol[k] * a * sl * 0.0796 * tr * uLightK;
    }
    // raios de sol na tela: do pixel até o sol, soma o céu que aparece perto do disco (o que tapa vira sombra)
    if (uShaft > 0.001) {
      vec2 st = (uSunUV - vUv) / 40.0;
      vec2 uv = vUv + st * jit;
      float il = 0.0, dec = 1.0;
      for (int i = 0; i < 40; i++) {
        vec2 q = (uv - uSunUV) * vec2(uAspect, 1.0);
        il += step(0.999999, texture2D(tDepth, clamp(uv, 0.001, 0.999)).x) * exp(-dot(q, q) * 11.0) * dec;
        dec *= 0.955;
        uv += st;
      }
      scat += uShaftCol * il * (uShaft * 0.3 / 40.0);
    }
    gl_FragColor = vec4(scat, T);
  }`;
}

const COMPOSITE = /* glsl */`
  uniform sampler2D tDiffuse, tVol, tDepth;
  uniform vec2 uLow; uniform float uNear, uFar, uOn;
  varying vec2 vUv;
  float lin(float d){ float z = d * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
  void main(){
    vec4 c = texture2D(tDiffuse, vUv);
    float z0 = lin(texture2D(tDepth, vUv).x);
    vec2 lp = vUv * uLow - 0.5;
    vec2 b = floor(lp), f = lp - b;
    vec4 acc = vec4(0.0); float ws = 0.0;
    for (int j = -R0; j <= R1; j++) for (int i = -R0; i <= R1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 tc = (b + o + 0.5) / uLow;
      float z = lin(texture2D(tDepth, tc).x);
      vec2 dd = o - f;
      float w = exp(-dot(dd, dd) * SPREAD) * exp(-abs(z - z0) / (0.035 * z0 + 0.25)) + 1e-5;
      acc += texture2D(tVol, tc) * w; ws += w;
    }
    vec4 v = acc / ws;
    gl_FragColor = vec4(c.rgb * v.a + v.rgb, c.a);
  }`;

export class VolumetricPass extends Pass {
  march: THREE.ShaderMaterial;
  comp: THREE.ShaderMaterial;
  quadM: FullScreenQuad;
  quadC: FullScreenQuad;
  rt: THREE.WebGLRenderTarget;
  noise = makeNoise3D();
  div = 2; steps = 16; taps = 4;
  /** fachos e luzes pontuais pedidos neste quadro (somem se ninguém pedir de novo) */
  spots: VSpot[] = [];
  points: VPoint[] = [];
  private pool: VSpot[] = []; private poolP: VPoint[] = [];
  private w = 2; private h = 2;
  depthTex: THREE.Texture | null = null;

  constructor(public camera: THREE.PerspectiveCamera, cloudGLSL: string, U: Record<string, { value: unknown }>) {
    super();
    const pv = () => Array.from({ length: MAX_P }, () => new THREE.Vector4());
    const sv = () => Array.from({ length: MAX_S }, () => new THREE.Vector4());
    this.march = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null }, tShadow: { value: null }, tNoise: { value: this.noise },
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uShadowMat: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Vector3() }, uAmb: { value: new THREE.Vector3() },
        uHasShadow: { value: 0 }, uDens: { value: 0.003 }, uFall: { value: 0.03 }, uY0: { value: 20 }, uMist: { value: 0 }, uMistH: { value: 5 },
        uNoiseK: { value: 0.5 }, uG: { value: 0.7 }, uMaxD: { value: 400 }, uWaterY: { value: -1 }, uLightK: { value: 1 },
        uSteps: { value: 16 }, uPN: { value: 0 }, uSN: { value: 0 },
        uSunUV: { value: new THREE.Vector2() }, uShaft: { value: 0 }, uAspect: { value: 1 }, uShaftCol: { value: new THREE.Vector3() },
        uPPos: { value: pv() }, uPCol: { value: Array.from({ length: MAX_P }, () => new THREE.Vector3()) },
        uSPos: { value: sv() }, uSDir: { value: sv() }, uSCol: { value: sv() },
        uTime: U.uTime, uCloud: U.uCloud, uSunDir: U.uSunDir, uWind: U.uWind,
      },
      vertexShader: VERT, fragmentShader: marchFrag(cloudGLSL), depthTest: false, depthWrite: false,
    });
    this.comp = this.makeComp(4);
    this.quadM = new FullScreenQuad(this.march);
    this.quadC = new FullScreenQuad(this.comp);
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  }

  private makeComp(taps: number) {
    const big = taps >= 16;
    return new THREE.ShaderMaterial({
      defines: { R0: big ? 1 : 0, R1: big ? 2 : 1, SPREAD: big ? '0.85' : '1.6' },
      uniforms: { tDiffuse: { value: null }, tVol: { value: null }, tDepth: { value: null }, uLow: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.3 }, uFar: { value: 4000 }, uOn: { value: 1 } },
      vertexShader: VERT, fragmentShader: COMPOSITE, depthTest: false, depthWrite: false,
    });
  }

  /** 1: um quarto da resolução, poucos passos; 2: meia, 16 passos; 3: meia, 26 passos e filtro largo */
  setQuality(q: number) {
    this.div = q >= 2 ? 2 : 4;
    this.steps = q >= 3 ? 26 : q >= 2 ? 16 : 11;
    const taps = q >= 2 ? 16 : 4;
    if (taps !== this.taps) { this.taps = taps; this.comp.dispose(); this.comp = this.makeComp(taps); this.quadC.material = this.comp; }
    this.setSize(this.w, this.h);
  }

  setSize(w: number, h: number) {
    this.w = w; this.h = h;
    this.rt.setSize(Math.max(1, Math.ceil(w / this.div)), Math.max(1, Math.ceil(h / this.div)));
  }

  /** Pede um facho neste quadro (só aparece na neblina; a luz no chão é de uma SpotLight de verdade, se houver). */
  spot(p: THREE.Vector3, d: THREE.Vector3, color: THREE.Color | number, intensity: number, range: number, angle: number, penumbra = 0.3) {
    if (this.spots.length >= MAX_S * 2) return;
    const s = this.pool[this.spots.length] ?? (this.pool[this.spots.length] = { p: new THREE.Vector3(), d: new THREE.Vector3(), c: new THREE.Color(), i: 0, r: 0, co: 0, ci: 0 });
    s.p.copy(p); s.d.copy(d).normalize(); s.c.set(color as THREE.ColorRepresentation); s.i = intensity; s.r = range;
    s.co = Math.cos(angle); s.ci = Math.cos(angle * (1 - penumbra));
    this.spots.push(s);
  }
  point(p: THREE.Vector3, color: THREE.Color | number, intensity: number, range = 60) {
    if (this.points.length >= MAX_P * 2) return;
    const s = this.poolP[this.points.length] ?? (this.poolP[this.points.length] = { p: new THREE.Vector3(), c: new THREE.Color(), i: 0, r: 0 });
    s.p.copy(p); s.c.set(color as THREE.ColorRepresentation); s.i = intensity; s.r = range;
    this.points.push(s);
  }
  /** Fachos de SpotLight de verdade (lanterna, caminhão). */
  addSpotLight(l: THREE.SpotLight, k = 1) {
    if (!l.visible || l.intensity <= 0) return;
    l.getWorldPosition(_a); l.target.getWorldPosition(_b);
    this.spot(_a, _b.sub(_a), l.color, l.intensity * k, l.distance || 120, l.angle, l.penumbra);
  }

  /** Copia a cena para os uniforms. points/spots extras vêm das listas pedidas no quadro. */
  setup(lights: THREE.PointLight[], sun: THREE.DirectionalLight, sunK: number, amb: THREE.Color, p: VolParams, haze: number, y0: number, waterY: number, maxD: number, lightK: number, shaftK: number) {
    const u = this.march.uniforms, cam = this.camera;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    const sm = sun.shadow.map;
    if (sm && sm.depthTexture && sun.castShadow) {
      u.tShadow.value = sm.depthTexture; u.uShadowMat.value.copy(sun.shadow.matrix); u.uHasShadow.value = 1;
    } else { u.tShadow.value = null; u.uHasShadow.value = 0; }
    u.uSunCol.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * sunK);
    u.uAmb.value.set(amb.r, amb.g, amb.b);
    u.uDens.value = p.dens * haze; u.uFall.value = p.fall; u.uMist.value = p.mist * haze; u.uMistH.value = p.mistH;
    u.uNoiseK.value = p.noise; u.uG.value = p.g; u.uY0.value = y0; u.uWaterY.value = waterY; u.uMaxD.value = maxD;
    u.uLightK.value = lightK; u.uSteps.value = this.steps;
    // posição do sol na tela (raios de sol): some quando o sol fica atrás ou muito fora da tela
    _a.copy(sun.position).sub(sun.target.position).normalize();
    const facing = _b.set(0, 0, -1).applyQuaternion(cam.quaternion).dot(_a);
    _b.copy(u.uCamPos.value).addScaledVector(_a, 1000).project(cam);
    const sx = _b.x * 0.5 + 0.5, sy = _b.y * 0.5 + 0.5;
    const off = Math.max(0, Math.max(-sx, sx - 1, -sy, sy - 1));
    u.uSunUV.value.set(sx, sy);
    u.uAspect.value = cam.aspect;
    u.uShaft.value = facing > 0 ? shaftK * Math.min(1, facing * 3) * Math.max(0, 1 - off * 2.2) : 0;
    u.uShaftCol.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity);
    // luzes pontuais: as que mais pesam para a câmera
    const cp = u.uCamPos.value as THREE.Vector3;
    const cand: { p: THREE.Vector3; c: THREE.Color; i: number; k: number }[] = [];
    for (const l of lights) {
      if (!l.visible || l.intensity <= 0.01) continue;
      l.getWorldPosition(_a);
      cand.push({ p: _a.clone(), c: l.color, i: l.intensity, k: l.intensity / (1 + _a.distanceToSquared(cp) * 0.01) });
    }
    for (const s of this.points) cand.push({ p: s.p, c: s.c, i: s.i, k: s.i / (1 + s.p.distanceToSquared(cp) * 0.01) });
    cand.sort((a, b) => b.k - a.k);
    const np = Math.min(MAX_P, cand.length);
    for (let i = 0; i < np; i++) {
      const c = cand[i];
      u.uPPos.value[i].set(c.p.x, c.p.y, c.p.z, 0);
      // colado na câmera o halo cobriria a tela toda (giroflex vira tela vermelha): esmaece de perto
      const near = Math.min(1, Math.max(0.2, (c.p.distanceTo(cp) - 2) / 16)), I = c.i * near;
      u.uPCol.value[i].set(c.c.r * I, c.c.g * I, c.c.b * I);
    }
    u.uPN.value = np;
    const sp = this.spots.slice().sort((a, b) => b.i / (1 + b.p.distanceToSquared(cp) * 0.01) - a.i / (1 + a.p.distanceToSquared(cp) * 0.01));
    const ns = Math.min(MAX_S, sp.length);
    for (let i = 0; i < ns; i++) {
      const s = sp[i];
      u.uSPos.value[i].set(s.p.x, s.p.y, s.p.z, s.r);
      u.uSDir.value[i].set(s.d.x, s.d.y, s.d.z, s.co);
      u.uSCol.value[i].set(s.c.r * s.i, s.c.g * s.i, s.c.b * s.i, s.ci);
    }
    u.uSN.value = ns;
    this.spots.length = 0; this.points.length = 0;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const depth = this.depthTex ?? readBuffer.depthTexture;
    this.needsSwap = !!depth;
    if (!depth) return;   // sem profundidade não dá: a imagem segue como está
    this.march.uniforms.tDepth.value = depth;
    renderer.setRenderTarget(this.rt);
    this.quadM.render(renderer);
    const cu = this.comp.uniforms;
    cu.tDiffuse.value = readBuffer.texture; cu.tVol.value = this.rt.texture; cu.tDepth.value = depth;
    cu.uLow.value.set(this.rt.width, this.rt.height);
    cu.uNear.value = this.camera.near; cu.uFar.value = this.camera.far;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quadC.render(renderer);
  }

  dispose() { this.rt.dispose(); this.march.dispose(); this.comp.dispose(); this.quadM.dispose(); this.quadC.dispose(); this.noise.dispose(); }
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
