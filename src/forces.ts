// Forças da natureza: o Raio (procura o ponto mais alto perto da mira, como raio de verdade) e o
// Buraco negro (engole o cenário em espiral e some num estalo de luz).
import * as THREE from 'three';
import { SX, SY, SZ } from './config';
import { carve } from './destroy';
import type { Game } from './game';

const rnd = () => Math.random() * 2 - 1;
const _v = new THREE.Vector3();

// ---------- Raio ----------
const MAX_SEG = 3200;
const SEG = 8; // a(xyz) b(xyz) meia-largura do brilho, posição ao longo do canal (0 céu, 1 chão)
const LEAD = 0.055; // líder descendo antes da descarga

interface Bolt {
  seg: Float32Array; n: number; t: number; life: number;
  x: number; y: number; z: number; size: number; w0: number;
  hit: boolean; pulses: number[]; flashed: number;
}

// fita virada para a câmera: miolo branco-azulado e um halo macio
const ribbonVS = /* glsl */`
  attribute vec3 iA; attribute vec3 iB; attribute vec2 iW;
  varying vec2 vUv; varying float vI;
  void main() {
    vec3 d = iB - iA; float L = max(length(d), 1e-4); vec3 dir = d / L;
    vec3 m = mix(iA, iB, position.y);
    vec3 c = cross(dir, normalize(cameraPosition - m)); float cl = length(c);
    vec3 side = cl > 1e-4 ? c / cl : vec3(1.0, 0.0, 0.0);
    vec3 p = m + side * position.x * iW.x + dir * (position.y * 2.0 - 1.0) * iW.x * 0.14;
    vUv = position.xy; vI = iW.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
const ribbonFS = /* glsl */`
  varying vec2 vUv; varying float vI;
  void main() {
    float x = abs(vUv.x);
    float core = 1.0 - smoothstep(0.06, 0.13, x);
    float glow = exp(-x * x * 7.0) - 0.0009;
    vec3 c = vec3(0.82, 0.88, 1.0) * core * 7.5 + vec3(0.36, 0.45, 1.0) * glow * 0.75;
    gl_FragColor = vec4(c * vI, 1.0);
  }`;

export class Lightning {
  bolts: Bolt[] = [];
  queue: { t: number; x: number; z: number; size: number }[] = [];
  mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private iA: THREE.InstancedBufferAttribute; private iB: THREE.InstancedBufferAttribute; private iW: THREE.InstancedBufferAttribute;
  private recent: { x: number; z: number; t: number }[] = [];
  private time = 0;
  private stormT = 0;
  /** céu fechado do clima escolhido (chuva/temporal), mesmo sem raios */
  baseGloom = 0;

  constructor(public g: Game) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    const mk = (n: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SEG * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.iA = mk(3); this.iB = mk(3); this.iW = mk(2);
    geo.setAttribute('iA', this.iA); geo.setAttribute('iB', this.iB); geo.setAttribute('iW', this.iW);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      vertexShader: ribbonVS, fragmentShader: ribbonFS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.visible = false;
    g.render.scene.add(this.mesh);
  }

  get busy() { return this.bolts.length > 0 || this.queue.length > 0 || this.stormT > 0; }

  /** O raio procura o ponto mais alto por perto (torre, árvore, telhado). */
  target(px: number, pz: number, R: number) {
    const w = this.g.world;
    let best = -1e9, bx = 0, by = 0, bz = 0;
    const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(SX - 1, Math.floor(px + R));
    const z0 = Math.max(0, Math.floor(pz - R)), z1 = Math.min(SZ - 1, Math.floor(pz + R));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const dx = x + .5 - px, dz = z + .5 - pz, d2 = dx * dx + dz * dz;
      if (d2 > R * R) continue;
      const ty = w.topY(x, z);
      if (ty < 0) continue;
      const sc = ty - Math.sqrt(d2) * 0.35 + Math.random() * 0.25;
      if (sc > best) { best = sc; bx = x + .5; by = ty + 1; bz = z + .5; }
    }
    return best > -1e9 ? { x: bx, y: by, z: bz } : null;
  }

  /** Clique: um raio perto da mira. */
  fire(px: number, py: number, pz: number, size: number) {
    const p = this.target(px, pz, size * 2.2 + 3) ?? { x: px, y: py, z: pz };
    this.bolts.push(this.build(p.x, p.y, p.z, size));
  }

  /** Botão direito: uma tempestade de raios em volta da mira. */
  storm(px: number, pz: number, size: number) {
    const n = 7 + (Math.random() * 4 | 0);
    let t = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * size * 7 + 4;
      this.queue.push({ t, x: px + Math.cos(a) * r, z: pz + Math.sin(a) * r, size: size * (0.7 + Math.random() * 0.5) });
      t += 0.16 + Math.random() * 0.36;
    }
    this.stormT = Math.max(this.stormT, t + 1.6);
  }

  /** Linha quebrada por deslocamento de pontos médios (o zigue-zague do raio). */
  private jag(a: THREE.Vector3, b: THREE.Vector3, levels: number, rough: number) {
    let pts = [a.clone(), b.clone()];
    let off = a.distanceTo(b) * rough;
    for (let lv = 0; lv < levels; lv++) {
      const np = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i], q = pts[i + 1];
        const m = p.clone().lerp(q, 0.4 + Math.random() * 0.2);
        m.x += rnd() * off; m.y += rnd() * off * 0.3; m.z += rnd() * off;
        np.push(m, q);
      }
      pts = np; off *= 0.5;
    }
    return pts;
  }

  private build(x: number, y: number, z: number, size: number): Bolt {
    const cap = 560;
    const seg = new Float32Array(cap * SEG);
    let n = 0;
    const add = (p: THREE.Vector3, q: THREE.Vector3, w: number, o: number) => {
      if (n >= cap) return;
      const k = n++ * SEG;
      seg[k] = p.x; seg[k + 1] = p.y; seg[k + 2] = p.z; seg[k + 3] = q.x; seg[k + 4] = q.y; seg[k + 5] = q.z; seg[k + 6] = w; seg[k + 7] = o;
    };
    const w0 = (0.2 + size * 0.032) / 0.1; // o miolo ocupa ~10% da fita
    const top = new THREE.Vector3(x + rnd() * 45, Math.max(y + 120, SY + 80), z + rnd() * 45);
    const main = this.jag(top, new THREE.Vector3(x, y, z), 7, 0.16);
    const N = main.length - 1;
    for (let i = 0; i < N; i++) add(main[i], main[i + 1], w0 * (0.85 + Math.random() * 0.3), i / N);
    // galhos (e alguns galhinhos) saindo do canal principal
    const nb = 4 + (Math.random() * 6 | 0);
    for (let k = 0; k < nb; k++) {
      const i = 6 + (Math.random() * N * 0.7 | 0);
      const a = main[i];
      const L = Math.max(8, (a.y - y) * (0.2 + Math.random() * 0.35));
      const d = new THREE.Vector3(rnd(), -0.5 - Math.random() * 0.8, rnd()).normalize();
      const e = a.clone().addScaledVector(d, L);
      e.y = Math.max(e.y, y + 3 + Math.random() * 6);
      const br = this.jag(a, e, 4, 0.22), bn = br.length - 1, o0 = i / N;
      for (let j = 0; j < bn; j++) add(br[j], br[j + 1], w0 * 0.55 * (1 - 0.5 * j / bn), o0 + 0.25 * j / bn);
      if (Math.random() < 0.5 && bn > 4) {
        const j = 2 + (Math.random() * (bn - 3) | 0), c = br[j];
        const d2 = new THREE.Vector3(rnd(), -0.4 - Math.random(), rnd()).normalize();
        const e2 = c.clone().addScaledVector(d2, L * 0.4);
        e2.y = Math.max(e2.y, y + 3);
        const sb = this.jag(c, e2, 3, 0.25), sn = sb.length - 1;
        for (let q = 0; q < sn; q++) add(sb[q], sb[q + 1], w0 * 0.32, o0 + 0.25 * j / bn + 0.1 * q / sn);
      }
    }
    // descargas: o canal acende, quase apaga e reacende algumas vezes
    const pulses = [0, 1];
    let t = 0.06 + Math.random() * 0.05;
    const strokes = Math.random() < 0.25 ? 0 : 1 + (Math.random() * 3 | 0);
    for (let s = 0; s < strokes; s++) { pulses.push(t, 0.5 + Math.random() * 0.45); t += 0.05 + Math.random() * 0.09; }
    return { seg, n, t: 0, life: t + 0.4, x, y, z, size, w0, hit: false, pulses, flashed: 0 };
  }

  private level(b: Bolt, tau: number) {
    let k = 0;
    const P = b.pulses;
    for (let i = 0; i < P.length; i += 2) {
      const d = tau - P[i];
      if (d < 0) break;
      k = Math.max(k, P[i + 1] * (d < 0.03 ? 1 : Math.exp(-(d - 0.03) * 26)));
    }
    return Math.max(k, 0.1 * Math.exp(-tau * 5));
  }

  /** A descarga encostou no chão: queima, quebra, acende fogo e assusta todo mundo. */
  private impact(b: Bolt) {
    const g = this.g, { x, y, z, size: s } = b;
    const cam = g.render.camera.position;
    const dist = Math.hypot(cam.x - x, cam.y - y, cam.z - z);
    const res = carve(g, x, y - 0.6, z, s * 0.7, { speed: 15, noise: 0.35, hardScale: 0.25, scorch: 235, push: [0, 6, 0], dust: 10, maxP: 600 });
    g.stats.destroyed += res.count;
    g.fire.igniteSphere(x, y - 1, z, s + 1.5, 0.5, 90);
    g.fx.sparks(x, y, z, 34 + (s * 4 | 0), 0, 1, 0, 20 + s * 2, 1.3);
    g.debris.impulse(x, y, z, s * 2.2, 9);
    g.bodies.blast(x, y, z, s * 0.8, 10);
    g.critters.scare(x, y, z, 40 + s * 3, 3.5);
    g.render.shake = Math.max(g.render.shake, Math.min(0.7, 0.08 + 0.6 * Math.max(0, 1 - dist / 180)));
    g.sfx.thunder(dist);
    // dizem que não cai duas vezes no mesmo lugar...
    const t = this.time;
    this.recent = this.recent.filter((h) => t - h.t < 20);
    if (this.recent.some((h) => Math.hypot(h.x - x, h.z - z) < 2.5)) g.ach.unlock('duasvezes');
    this.recent.push({ x, z, t });
  }

  update(dt: number) {
    this.time += dt;
    this.stormT = Math.max(0, this.stormT - dt);
    this.g.render.gloom = this.stormT > 0 ? 1 : this.baseGloom;
    for (let i = 0; i < this.queue.length; i++) {
      const q = this.queue[i];
      q.t -= dt;
      if (q.t > 0) continue;
      this.queue.splice(i--, 1);
      const p = this.target(q.x, q.z, q.size * 1.5 + 2);
      if (p) this.bolts.push(this.build(p.x, p.y, p.z, q.size));
    }
    const r = this.g.render;
    if (!this.bolts.length) {
      if (this.mesh.visible) { this.mesh.visible = false; r.strobe = 0; }
      return;
    }
    let n = 0, strobe = 0;
    const A = this.iA.array as Float32Array, B = this.iB.array as Float32Array, W = this.iW.array as Float32Array;
    for (let bi = 0; bi < this.bolts.length; bi++) {
      const b = this.bolts[bi];
      b.t += dt;
      const tau = b.t - LEAD;
      if (tau > b.life) { this.bolts.splice(bi--, 1); continue; }
      let k: number, reveal: number;
      if (tau < 0) { k = 0.16; reveal = b.t / LEAD; }
      else {
        if (!b.hit) { b.hit = true; this.impact(b); }
        k = this.level(b, tau); reveal = 9;
        while (b.flashed * 2 < b.pulses.length && tau >= b.pulses[b.flashed * 2]) {
          r.flash(b.x, b.y + 6, b.z, (1600 + b.size * 260) * b.pulses[b.flashed * 2 + 1], 0.16, 0xc4d4ff);
          b.flashed++;
        }
        strobe = Math.max(strobe, k);
      }
      for (let s = 0; s < b.n && n < MAX_SEG; s++) {
        const o = s * SEG;
        if (b.seg[o + 7] > reveal) continue;
        A[n * 3] = b.seg[o]; A[n * 3 + 1] = b.seg[o + 1]; A[n * 3 + 2] = b.seg[o + 2];
        B[n * 3] = b.seg[o + 3]; B[n * 3 + 1] = b.seg[o + 4]; B[n * 3 + 2] = b.seg[o + 5];
        const w = b.seg[o + 6];
        W[n * 2] = w; W[n * 2 + 1] = k * Math.pow(w / b.w0, 0.7);
        n++;
      }
    }
    this.geo.instanceCount = n;
    for (const a of [this.iA, this.iB, this.iW]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
    this.mesh.visible = n > 0;
    r.strobe = strobe;
  }

  clear() {
    this.bolts.length = 0; this.queue.length = 0; this.stormT = 0;
    this.mesh.visible = false; this.geo.instanceCount = 0;
    this.g.render.strobe = 0; this.g.render.gloom = 0; this.baseGloom = 0;
  }
}

// ---------- Buraco negro ----------
const diskVS = /* glsl */`varying vec2 vP; varying vec3 vW; void main(){ vP = position.xy; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const diskFS = /* glsl */`
  uniform float uTime, uK; uniform vec3 uC; uniform float uR; varying vec2 vP; varying vec3 vW;
  float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
  void main(){
    // a parte do disco que passa na frente do horizonte some: fica o anel em volta do preto
    vec3 rd = normalize(vW - cameraPosition);
    if (length(cross(rd, uC - cameraPosition)) < uR * 1.03) discard;
    float r = length(vP);
    float u = clamp((r - 1.12) / 2.6, 0.0, 1.0);
    // gira mais rápido perto do centro (como órbita de verdade)
    float rot = uTime * (1.3 / (0.22 + u));
    float cs = cos(rot), sn = sin(rot);
    vec2 q = vec2(cs * vP.x - sn * vP.y, sn * vP.x + cs * vP.y);
    float n = n2(q * 1.9) * 0.55 + n2(q * 4.7 + 7.1) * 0.3 + n2(q * 10.0 + 3.3) * 0.15;
    float rings = 0.6 + 0.4 * sin(r * 11.0 + n * 5.0);
    float edge = smoothstep(0.0, 0.04, u) * (1.0 - smoothstep(0.3, 0.95, u));
    float heat = pow(1.0 - u, 2.2);
    vec3 col = mix(vec3(0.95, 0.16, 0.02), vec3(1.0, 0.5, 0.1), heat);
    col = mix(col, vec3(1.0, 0.86, 0.62), heat * heat * heat);
    float beam = 1.0 + 0.5 * (vP.x / max(r, 0.001)); // o lado que vem na nossa direção brilha mais
    float I = (0.4 + n * 1.1) * rings * edge * (0.6 + heat * 4.0) * beam;
    // mistura normal: as faixas cobrem o fundo com a própria cor (aditivo sobre céu claro vira branco)
    gl_FragColor = vec4(col * (0.45 + I * 0.5), clamp(I * 0.7, 0.0, 0.94) * uK);
  }`;
const haloVS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const haloFS = /* glsl */`
  uniform float uK; varying vec2 vUv;
  void main(){
    float r = length(vUv * 2.0 - 1.0) * 3.0; // em raios do horizonte
    float ring = exp(-pow((r - 1.04) * 22.0, 2.0)) * 1.5; // anel de fótons
    float glow = exp(-(r - 1.0) * 3.2) * 0.16 * step(1.0, r);
    float fade = 1.0 - smoothstep(2.4, 3.0, r);
    gl_FragColor = vec4(vec3(1.0, 0.78, 0.55) * (ring + glow) * fade * uK, 1.0);
  }`;

export class BlackHole {
  on = false;
  pos = new THREE.Vector3();
  axis = new THREE.Vector3(0, 1, 0);
  t = 0; dur = 6; size = 5; eaten = 0;
  private lastE = 0;
  /** Tempo desde que começou a colapsar (-1 = ainda comendo). */
  end = -1;
  group = new THREE.Group();
  private core: THREE.Mesh; private disk: THREE.Mesh; private halo: THREE.Mesh;
  private diskMat: THREE.ShaderMaterial; private haloMat: THREE.ShaderMaterial;

  constructor(public g: Game) {
    // horizonte: preto que "come" luz (valor negativo no buffer HDR; o grade corta em zero),
    // assim o brilho do disco não pinta o centro de laranja
    this.core = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({
      vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main(){ gl_FragColor = vec4(-0.8, -0.8, -0.8, 1.0); }',
    }));
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide };
    this.diskMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uK: { value: 0 }, uC: { value: new THREE.Vector3() }, uR: { value: 1 } }, vertexShader: diskVS, fragmentShader: diskFS, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.haloMat = new THREE.ShaderMaterial({ uniforms: { uK: { value: 0 } }, vertexShader: haloVS, fragmentShader: haloFS, ...add });
    this.disk = new THREE.Mesh(new THREE.RingGeometry(1.12, 3.72, 128, 4), this.diskMat);
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.haloMat);
    this.core.renderOrder = 3; this.disk.renderOrder = 4; this.halo.renderOrder = 5;
    this.group.add(this.core, this.disk, this.halo);
    this.group.visible = false;
    g.render.scene.add(this.group);
  }

  spawn(x: number, y: number, z: number, size: number) {
    if (this.on) return;
    this.on = true; this.t = 0; this.end = -1; this.size = size; this.eaten = 0; this.lastE = 0;
    this.pos.set(x, y, z);
    // disco meio virado para quem olha (de lado ele vira só um risco)
    const cam = this.g.render.camera.position;
    _v.copy(cam).sub(this.pos).normalize();
    this.axis.set(rnd() * 0.15, 1, rnd() * 0.15).addScaledVector(_v, 0.55).normalize();
    this.disk.quaternion.setFromUnitVectors(_v.set(0, 0, 1), this.axis);
    this.diskMat.uniforms.uTime.value = Math.random() * 10;
    this.group.visible = true;
    this.g.sfx.holeOpen(this.g.render.camera.position.distanceTo(this.pos));
  }

  collapse() { if (this.on && this.end < 0) this.end = 0; }

  update(dt: number) {
    if (!this.on) return;
    const g = this.g, s = this.size;
    this.t += dt;
    if (this.end < 0 && this.t >= this.dur) this.end = 0;
    let k: number; // tamanho visual (0..1)
    if (this.end >= 0) {
      this.end += dt;
      if (this.end >= 0.32) { this.pop(); return; }
      k = 1 - this.end / 0.32;
    } else k = 1 - Math.pow(1 - Math.min(1, this.t / 0.55), 3);
    const life = Math.min(1, this.t / this.dur);
    const Rc = s * 0.6 * (0.8 + life * 0.6) * k;
    const { x, y, z } = this.pos;
    // engole o cenário numa esfera que vai crescendo (só refaz o corte quando ela cresce um pouco)
    if (this.end < 0) {
      const E = s * (0.8 + 1.6 * (1 - (1 - life) * (1 - life))) * Math.min(1, this.t / 0.4);
      if (E > 0.8 && E - this.lastE >= 0.3) {
        this.lastE = E;
        const res = carve(g, x, y, z, E, { speed: 0.8, noise: 0.3, push: [0, 1.2, 0], sizeMin: 0.42, sizeMax: 0.85, quiet: true, dust: 2, maxP: 2400 });
        if (res.count) { this.eaten += res.count; g.stats.destroyed += res.count; }
      }
    }
    // puxa (girando) cacos, pedaços soltos e bichinhos
    const P = s * 4.5 + 10 + life * s * 2;
    const power = (26 + s * 3) * (this.end >= 0 ? 1.8 : 1) * Math.min(1, this.t / 0.5);
    const eatR = Math.max(0.6, Rc * 0.9);
    const ax = this.axis;
    this.eaten += g.debris.attract(x, y, z, P, power, dt, eatR, ax.x, ax.y, ax.z);
    g.bodies.pull(x, y, z, P, power * 0.8, dt, eatR + 1);
    g.critters.vortex(x, y, z, P * 0.8, power * 0.6, dt, eatR + 1.5);
    if (this.eaten >= 3000) g.ach.unlock('horizonte');
    // visual
    const sc = Math.max(0.001, Rc);
    this.core.scale.setScalar(sc); this.disk.scale.setScalar(sc); this.halo.scale.setScalar(sc * 3);
    this.group.position.copy(this.pos);
    this.halo.quaternion.copy(g.render.camera.quaternion);
    this.diskMat.uniforms.uTime.value += dt;
    this.diskMat.uniforms.uC.value.copy(this.pos); this.diskMat.uniforms.uR.value = sc;
    this.diskMat.uniforms.uK.value = k * (0.85 + 0.15 * Math.sin(this.t * 7));
    this.haloMat.uniforms.uK.value = k;
    g.render.sustain(x, y, z, (200 + s * 45) * k, 0xff9a55);
    g.render.lens(this.pos, Rc, k);
    const d = g.render.camera.position.distanceTo(this.pos);
    g.sfx.hole(true, k * (0.6 + 0.4 * life), d);
    g.render.shake = Math.max(g.render.shake, 0.05 * k * Math.max(0, 1 - d / 120));
  }

  /** Fim: some num estalo de luz e cospe o que ainda girava em volta. */
  private pop() {
    const g = this.g, { x, y, z } = this.pos, s = this.size;
    this.on = false; this.group.visible = false;
    g.render.lens(null, 0, 0);
    g.sfx.hole(false);
    const dist = g.render.camera.position.distanceTo(this.pos);
    g.sfx.holePop(dist);
    g.render.flash(x, y, z, 3200 + s * 300, 0.5, 0xffd2a8);
    g.debris.impulse(x, y, z, s * 5 + 8, 26);
    g.bodies.blast(x, y, z, s * 1.6, 22);
    g.critters.blast(x, y, z, s * 1.5, 18);
    g.fx.sparks(x, y, z, 120, 0, 0.2, 0, 30, 1.4);
    g.fx.dust(x, y, z, 0.6, 0.55, 0.5, 10, s * 2, 3 + s * 0.4);
    g.render.shake = Math.max(g.render.shake, 0.1 + 0.5 * Math.max(0, 1 - dist / 220));
  }

  clear() {
    if (!this.on) return;
    this.on = false; this.group.visible = false;
    this.g.render.lens(null, 0, 0);
    this.g.sfx.hole(false);
  }
}
