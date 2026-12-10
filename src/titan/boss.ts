// Kolapso, o chefe final. Não é uma pessoa: é a cidade desabada montada num corpo.
// Pedra negra polida rachada em brasa, sem pescoço nem pernas inteiras: pedaços que flutuam
// alinhados (a gravidade dele segura tudo junto), punhos do tamanho de carros, uma fenda de olho só,
// coroa de lanças girando sobre a cabeça e um anel de destroços da cidade orbitando o peito.
// O esqueleto é o mesmo dos heróis (anima igual); a pele é esta.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { P } from '../fps/body';
import { carve } from '../destroy';
import { KIND, K_BEDROCK } from '../materials';
import type { Hero } from './hero';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

type Box = [number, number, number, number, number, number, number]; // centro, tamanho, cor
const STONE = [0x16121b, 0x1d1823, 0x251e2c, 0x2c2433];
const EDGE = 0x4a3d52;

/** Junta caixas numa geometria só, com cor por vértice. */
function build(boxes: Box[]) {
  const gs: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const [x, y, z, w, h, d, col] of boxes) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    c.setHex(col);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    gs.push(g);
  }
  const m = mergeGeometries(gs)!;
  gs.forEach((g) => g.dispose());
  return m;
}
const stone = () => STONE[(rnd() * STONE.length) | 0];

/** Pedaço ao longo de Y (0..1), largura w e profundidade d em fração do comprimento, afinando até `tip`. */
function shard(w: number, d: number, tip: number, n: number, glow: Box[], cracks = 3): Box[] {
  const out: Box[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, k = 1 - (1 - tip) * t;
    const bw = w * k * (0.85 + rnd() * 0.3), bd = d * k * (0.85 + rnd() * 0.3);
    out.push([(rnd() - 0.5) * 0.04, t, (rnd() - 0.5) * 0.04, bw, 1 / n * 0.92, bd, stone()]);
    // placas salientes
    if (rnd() < 0.6) out.push([(rnd() < 0.5 ? -1 : 1) * bw * 0.45, t, (rnd() - 0.5) * bd * 0.5, bw * 0.25, 1 / n * 0.7, bd * 0.7, EDGE]);
  }
  for (let i = 0; i < cracks; i++) {
    const t = 0.1 + rnd() * 0.8, k = 1 - (1 - tip) * t, side = rnd() < 0.5 ? -1 : 1;
    glow.push([side * w * k * 0.5, t, (rnd() - 0.5) * d * 0.6, 0.045, 0.16 + rnd() * 0.3, 0.06, 0]);
    glow.push([(rnd() - 0.5) * w * 0.6, t, -d * k * 0.5, 0.08 + rnd() * 0.16, 0.045, 0.04, 0]);
  }
  return out;
}

interface Seg { a: number; b: number; stone: THREE.Mesh; glow: THREE.Mesh; off?: number }

export class BossModel {
  group = new THREE.Group();
  private segs: Seg[] = [];
  private head: THREE.Group; private fists: THREE.Group[] = []; private pads: THREE.Group[] = [];
  private crown: THREE.Group; private core: THREE.Mesh; private ring: THREE.InstancedMesh;
  private orbit: { r: number; a: number; s: number; y: number; tilt: number; sz: number }[] = [];
  private stoneMat: THREE.MeshStandardMaterial; glowMat: THREE.MeshBasicMaterial;
  private t = 0;
  /** brilho das rachaduras (fases mais altas: mais quente) */
  heat = 1;
  constructor(scene: THREE.Scene) {
    seed = 7;
    this.stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.65, envMapIntensity: 1.4 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 0.55, 0.25), toneMapped: false });
    const seg = (a: number, b: number, boxes: Box[], glow: Box[], off = 0) => {
      const s = new THREE.Mesh(build(boxes), this.stoneMat), g = new THREE.Mesh(build(glow.length ? glow : [[0, 0.5, 0, 0.001, 0.001, 0.001, 0]]), this.glowMat);
      s.castShadow = true;
      const grp = new THREE.Group(); grp.add(s, g); this.group.add(grp);
      s.matrixAutoUpdate = g.matrixAutoUpdate = false;
      this.segs.push({ a, b, stone: s, glow: g, off });
      return grp;
    };
    // tronco: um bloco em V, largo em cima, com o núcleo aberto no peito
    {
      const gl: Box[] = [], bx: Box[] = [];
      for (let i = 0; i < 9; i++) {
        const t = (i + 0.5) / 9, w = 0.62 + t * 0.75;
        bx.push([-w * 0.27, t, 0, w * 0.46, 0.1, 0.52 - t * 0.06, stone()], [w * 0.27, t, 0, w * 0.46, 0.1, 0.52 - t * 0.06, stone()]);
        if (i % 2) bx.push([0, t, 0.08, 0.2, 0.1, 0.45, EDGE]);
      }
      // costas com espinhos
      for (let i = 0; i < 4; i++) bx.push([0, 0.45 + i * 0.15, 0.32 + i * 0.03, 0.1, 0.16, 0.22 + i * 0.05, EDGE]);
      // rachaduras saindo do núcleo
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.28; gl.push([Math.cos(a) * 0.3, 0.62 + Math.sin(a) * 0.22, -0.27, 0.05 + rnd() * 0.25 * Math.abs(Math.cos(a)), 0.03, 0.02, 0]); }
      gl.push([0, 0.62, -0.25, 0.26, 0.3, 0.04, 0]);
      seg(P.WAIST, P.NECK, bx, gl);
    }
    // quadril: anel de pedra quebrado
    { const gl: Box[] = []; seg(P.ROOT, P.WAIST, shard(0.9, 0.55, 0.9, 3, gl, 2), gl); }
    // braços: três pedras flutuando em linha, com vão entre elas
    for (const [a, b] of [[P.SHL, P.ELL], [P.SHR, P.ELR], [P.ELL, P.HANDL], [P.ELR, P.HANDR]]) {
      const gl: Box[] = [], bx: Box[] = [];
      for (let i = 0; i < 3; i++) { const t = 0.18 + i * 0.3, w = 0.36 - i * 0.03; bx.push([0, t, 0, w, 0.22, w * 0.9, stone()], [0, t, 0, w * 1.08, 0.04, w * 0.96, EDGE]); gl.push([0, t + 0.15, 0, w * 0.5, 0.06, w * 0.5, 0]); }
      seg(a, b, bx, gl);
    }
    // pernas: afinam até virar ponta, sem pé (ele não precisa de chão)
    for (const [a, b] of [[P.HIPL, P.KNL], [P.HIPR, P.KNR]]) { const gl: Box[] = []; seg(a, b, shard(0.4, 0.38, 0.75, 4, gl, 2), gl); }
    for (const [a, b] of [[P.KNL, P.ANKL], [P.KNR, P.ANKR]]) { const gl: Box[] = []; seg(a, b, shard(0.3, 0.3, 0.08, 6, gl, 3), gl, 0.15); }
    // punhos enormes, nós dos dedos em brasa
    for (let s = 0; s < 2; s++) {
      const g = new THREE.Group(), gl: Box[] = [], bx: Box[] = [];
      bx.push([0, 0, 0, 1, 1, 1.05, stone()], [0, 0.42, 0, 1.08, 0.2, 1.12, EDGE], [0, -0.1, -0.56, 0.9, 0.5, 0.16, stone()]);
      for (let i = 0; i < 4; i++) { bx.push([-0.36 + i * 0.24, -0.38, -0.5, 0.2, 0.3, 0.28, EDGE]); gl.push([-0.36 + i * 0.24, -0.38, -0.66, 0.12, 0.14, 0.04, 0]); }
      gl.push([0, 0.1, 0.53, 0.5, 0.06, 0.02, 0]);
      const st = new THREE.Mesh(build(bx), this.stoneMat); st.castShadow = true;
      g.add(st, new THREE.Mesh(build(gl), this.glowMat));
      this.group.add(g); this.fists.push(g);
    }
    // ombreiras soltas
    for (let s = 0; s < 2; s++) {
      const g = new THREE.Group(), gl: Box[] = [], bx: Box[] = [];
      for (let i = 0; i < 3; i++) bx.push([0, i * 0.18, 0, 1.1 - i * 0.3, 0.2, 0.9 - i * 0.2, i === 1 ? EDGE : stone()]);
      bx.push([0, 0.6, 0.1, 0.16, 0.6, 0.16, stone()]);
      gl.push([0, 0.1, -0.46, 0.7, 0.04, 0.02, 0]);
      const st = new THREE.Mesh(build(bx), this.stoneMat); st.castShadow = true;
      g.add(st, new THREE.Mesh(build(gl), this.glowMat));
      this.group.add(g); this.pads.push(g);
    }
    // cabeça: bloco anguloso, uma fenda de olho só
    {
      const g = new THREE.Group(), bx: Box[] = [], gl: Box[] = [];
      bx.push([0, 0, 0, 1, 1.1, 1, stone()], [0, -0.45, -0.25, 0.8, 0.35, 0.6, stone()], [0, 0.4, 0, 1.08, 0.3, 1.08, EDGE]);
      bx.push([-0.55, 0.1, 0, 0.14, 0.7, 0.7, EDGE], [0.55, 0.1, 0, 0.14, 0.7, 0.7, EDGE]);
      gl.push([0, 0.06, -0.51, 0.82, 0.1, 0.03, 0], [0, 0.06, -0.52, 0.3, 0.16, 0.03, 0]);
      const st = new THREE.Mesh(build(bx), this.stoneMat); st.castShadow = true;
      g.add(st, new THREE.Mesh(build(gl), this.glowMat));
      this.head = g; this.group.add(g);
    }
    // coroa: lanças pretas girando acima da cabeça
    {
      const g = new THREE.Group(), bx: Box[] = [], gl: Box[] = [];
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2, h = 0.9 + (i % 3 === 0 ? 0.7 : 0.2);
        for (let k = 0; k < 4; k++) bx.push([Math.cos(a) * 0.95, k * h / 4, Math.sin(a) * 0.95, 0.18 * (1 - k / 5), h / 4, 0.18 * (1 - k / 5), stone()]);
        gl.push([Math.cos(a) * 0.95, h + 0.05, Math.sin(a) * 0.95, 0.06, 0.12, 0.06, 0]);
      }
      g.add(new THREE.Mesh(build(bx), this.stoneMat), new THREE.Mesh(build(gl), this.glowMat));
      this.crown = g; this.group.add(g);
    }
    // núcleo: brasa viva no peito
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 1.6, 0.5), toneMapped: false }));
    this.group.add(this.core);
    // anel de destroços da cidade
    const N = 46;
    this.ring = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2 }), N);
    const cols = [0x8a8680, 0x6d6a66, 0xa0573c, 0x3f6f9a, 0xb33a2c, 0xd8d2c4, 0x4a4a50, 0x2c2c30];
    for (let i = 0; i < N; i++) {
      this.ring.setColorAt(i, new THREE.Color(cols[(rnd() * cols.length) | 0]));
      const outer = i % 3 === 0;
      this.orbit.push({ r: outer ? 3.2 + rnd() * 0.8 : 2.2 + rnd() * 0.5, a: rnd() * 6.28, s: (outer ? 0.35 : 0.6) * (0.8 + rnd() * 0.4) * (i % 2 ? 1 : -1), y: (rnd() - 0.5) * 0.6, tilt: outer ? 0.5 : -0.25, sz: 0.12 + rnd() * 0.22 });
    }
    this.ring.castShadow = true;
    this.group.add(this.ring);
    scene.add(this.group);
  }

  update(dt: number, pts: Float32Array, yaw: number, sc: number, vis: boolean) {
    this.group.visible = vis;
    if (!vis) return;
    this.t += dt;
    const pt = (i: number, out: THREE.Vector3) => out.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
    const fwd = _z.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    const flick = 0.75 + 0.25 * Math.sin(this.t * 7) * Math.sin(this.t * 3.1);
    this.glowMat.color.setRGB(4.2 * this.heat * flick, 0.55 * this.heat * flick, 0.25 * flick);
    for (const s of this.segs) {
      const a = pt(s.a, _v), b = pt(s.b, _w);
      const y = _y.subVectors(b, a); const L = y.length(); if (L < 1e-4) continue;
      y.divideScalar(L);
      // de frente para onde ele olha (a pedra não gira em volta do próprio eixo)
      const z = _x.copy(fwd).addScaledVector(y, -fwd.dot(y)); if (z.lengthSq() < 1e-4) z.set(0, 0, -1); z.normalize().negate();
      const x = new THREE.Vector3().crossVectors(y, z);
      // flutuando: um tremor de leve em cada pedaço
      const bob = Math.sin(this.t * 2.3 + s.a) * 0.03 * L;
      const ax = a.x, ay = a.y, az = a.z;
      _m.makeBasis(x, y, z).scale(_w.set(L, L, L)).setPosition(ax, ay + bob + (s.off ?? 0) * L, az);
      s.stone.matrix.copy(_m); s.glow.matrix.copy(_m);
    }
    const arm = pt(P.ELL, _v).distanceTo(pt(P.HANDL, _w));
    const fs = arm * 1.05;
    for (let i = 0; i < 2; i++) {
      const f = this.fists[i], h = pt(i ? P.HANDR : P.HANDL, _v), e = pt(i ? P.ELR : P.ELL, _w);
      const d = _y.subVectors(h, e).normalize();
      f.position.copy(h).addScaledVector(d, fs * 0.35);
      f.quaternion.setFromUnitVectors(_x.set(0, 0, -1), d);
      f.scale.setScalar(fs);
      const sh = pt(i ? P.SHR : P.SHL, _v);
      const p = this.pads[i];
      p.position.set(sh.x, sh.y + fs * 0.35 + Math.sin(this.t * 1.7 + i) * fs * 0.05, sh.z);
      p.rotation.set(0, yaw, (i ? -1 : 1) * 0.35);
      p.position.addScaledVector(_x.set(Math.cos(yaw), 0, -Math.sin(yaw)), (i ? 1 : -1) * fs * 0.3);
      p.scale.setScalar(fs * 1.25);
    }
    const head = pt(P.HEAD, _v), neck = pt(P.NECK, _w);
    const hs = neck.distanceTo(pt(P.WAIST, _y)) * 0.55;
    this.head.position.copy(head).lerp(neck, 0.2); this.head.position.y += hs * 0.25 + Math.sin(this.t * 1.3) * hs * 0.04;
    this.head.rotation.set(0, yaw, 0); this.head.scale.setScalar(hs);
    this.crown.position.copy(this.head.position); this.crown.position.y += hs * 0.75;
    this.crown.rotation.set(0.12 * Math.sin(this.t * 0.7), this.t * 0.6, 0.12 * Math.cos(this.t * 0.7)); this.crown.scale.setScalar(hs * 0.95);
    const c = _x.copy(pt(P.WAIST, _v)).lerp(pt(P.NECK, _w), 0.62).addScaledVector(fwd, hs * 0.42);
    this.core.position.copy(c); this.core.scale.setScalar(hs * (0.34 + 0.06 * Math.sin(this.t * 5)) * (0.8 + this.heat * 0.2));
    this.core.rotation.set(this.t * 1.1, this.t * 0.7, 0);
    // destroços em órbita
    const R = hs * 1.25;
    for (let i = 0; i < this.orbit.length; i++) {
      const o = this.orbit[i]; o.a += o.s * dt * (0.7 + this.heat * 0.5);
      const x = Math.cos(o.a) * o.r * R, z = Math.sin(o.a) * o.r * R, y = o.y * R + x * Math.sin(o.tilt) * 0.3;
      _m.makeRotationFromEuler(new THREE.Euler(o.a * 2, o.a * 3, 0)).scale(_v.setScalar(o.sz * R)).setPosition(c.x + x, c.y + y, c.z + z);
      this.ring.setMatrixAt(i, _m);
    }
    this.ring.instanceMatrix.needsUpdate = true;
    void sc;
  }
  dispose() {
    this.group.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    this.stoneMat.dispose(); this.glowMat.dispose();
    (this.core.material as THREE.Material).dispose(); (this.ring.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}

// ================= golpes e fases =================
interface Meteor { m: THREE.Mesh; v: THREE.Vector3; t: number; R: number }
export const PHASES = ['', 'Fase 2 · A cidade desperta', 'Fase final · Colapso'];

export class BossKit {
  model: BossModel;
  phase = 0;
  private met: Meteor[] = [];
  private metT = 5; private waveT = 8; private pullT = 14; private pull = -1;
  private rockGeo = new THREE.DodecahedronGeometry(1, 0);
  private rockMat = new THREE.MeshStandardMaterial({ color: 0x1d1822, roughness: 0.4, metalness: 0.5, emissive: 0xff3318, emissiveIntensity: 0.35 });
  constructor(public h: Hero) { this.model = new BossModel(h.g.render.scene); }

  /** depois do update do herói: pele, fases e os golpes próprios */
  /** só a pele (também durante as conversas) */
  skin(dt: number) {
    const h = this.h;
    h.body.group.visible = false;
    this.model.update(dt, h.body.pts, h.faceYaw, h.sc, h.alive || !!h.ragdoll);
  }
  tick(dt: number) {
    const h = this.h;
    this.skin(dt);
    this.meteors(dt);
    if (!h.alive) return;
    // fases: 2/3 e 1/3 da vida
    const f = h.vigor / h.maxVigor;
    const want = f < 0.34 ? 2 : f < 0.67 ? 1 : 0;
    if (want > this.phase) this.enter(want);
    this.model.heat = 1 + this.phase * 0.45;
    if (Math.random() < 0.3 + this.phase * 0.3) { const c = h.chest; h.g.fx.ember(c.x + (Math.random() - .5) * 6 * h.sc, c.y + (Math.random() - .5) * 5 * h.sc, c.z + (Math.random() - .5) * 6 * h.sc); }
    if (h.caught || h.heldBy) return;
    const foes = h.enemies();
    if (!foes.length) return;
    if (h.isPlayer) { this.pullTick(dt, foes); return; }
    // chuva de destroços em cima de quem luta
    this.metT -= dt;
    if (this.metT <= 0) {
      this.metT = [6.5, 4.2, 2.8][this.phase];
      const n = [3, 5, 7][this.phase];
      for (let i = 0; i < n; i++) { const t = foes[(Math.random() * foes.length) | 0]; this.drop(t.pos.x + (Math.random() - .5) * 22, t.pos.z + (Math.random() - .5) * 22, i * 0.12); }
      h.g.sfx.whoosh();
    }
    // onda de choque quando cercado
    this.waveT -= dt;
    const near = foes.some((e) => e.pos.distanceTo(h.pos) < 26 + 4 * h.sc);
    if (this.waveT <= 0 && near) { this.waveT = [8, 6, 4.5][this.phase]; this.wave(); }
    // gravidade: puxa todo mundo e solta numa explosão
    if (this.phase >= 1) {
      this.pullT -= dt;
      if (this.pullT <= 0 && this.pull < 0) { this.pull = 0; this.pullT = this.phase === 2 ? 11 : 15; h.a.ring(h.pos.x, h.pos.y, h.pos.z, 60, 0xff3a2a, 1.6); h.g.sfx.holeOpen?.(h.a.dist(h.pos.x, h.pos.y, h.pos.z)); }
    }
    this.pullTick(dt, foes);
  }
  private pullTick(dt: number, foes: Hero[]) {
    const h = this.h;
    if (this.pull >= 0) {
      this.pull += dt;
      for (const e of foes) {
        const d = _v.subVectors(h.chest, e.pos), l = d.length();
        if (l < 90 && l > 6) e.vel.addScaledVector(d.normalize(), (70 - Math.min(60, l * 0.5)) * dt * 2.2);
      }
      if (this.pull > 2.2) { this.pull = -1; this.wave(1.6); }
    }
  }

  /** jogador: chuva de destroços onde ele mira (em cima de quem estiver na mira) */
  rain() {
    const h = this.h, c = h.chest, ad = h.aimDir(_v.set(0, 0, 0), c).clone();
    const fx = ad.x, fz = ad.z, fl = Math.hypot(fx, fz) || 1;
    const n = [5, 7, 9][this.phase];
    const tg = h.enemies().filter((e) => { const d = _w.subVectors(e.pos, c), l = d.length(); return l < 220 && d.dot(ad) / l > 0.82; });
    const R = 45 + h.sc * 3;
    const px = c.x + fx / fl * R, pz = c.z + fz / fl * R;
    for (let i = 0; i < n; i++) {
      const t = tg[i % Math.max(1, tg.length)];
      const x = t ? t.pos.x : px, z = t ? t.pos.z : pz;
      this.drop(x + (Math.random() - .5) * 20, z + (Math.random() - .5) * 20, i * 0.1);
    }
    h.g.sfx.whoosh();
    h.a.ring(c.x, c.y, c.z, 18, 0xff3a2a, 0.6);
  }
  /** jogador: puxa todo mundo para perto e solta numa explosão */
  gravity() {
    const h = this.h;
    if (this.pull >= 0) return;
    this.pull = 0;
    h.a.ring(h.pos.x, h.pos.y, h.pos.z, 60, 0xff3a2a, 1.6); h.g.sfx.holeOpen?.(h.a.dist(h.pos.x, h.pos.y, h.pos.z));
  }

  private enter(p: number) {
    const h = this.h, g = h.g;
    this.phase = p;
    h.shield = 2.2; h.stun = 0; h.launched = false;
    const c = h.chest;
    g.sfx.quakeBoom(1.6, 0); g.sfx.explosion(3, h.a.dist(c.x, c.y, c.z));
    h.a.shake(1.6, c.x, c.y, c.z);
    h.a.ring(c.x, c.y, c.z, 40, 0xff3a2a, 1.2); h.a.ring(c.x, c.y, c.z, 22, 0xffc080, 0.7);
    g.render.flash(c.x, c.y, c.z, 1400, 0.8);
    h.a.announce?.('Kolapso', PHASES[p]);
    // a cidade em volta desmorona
    const n = p === 2 ? 14 : 8;
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = 20 + Math.random() * 50; this.drop(h.pos.x + Math.cos(a) * r, h.pos.z + Math.sin(a) * r, 0.2 + i * 0.15); }
    this.wave(p === 2 ? 1.8 : 1.3);
  }

  /** Onda de choque em volta dele: arranca o que está perto e joga longe quem estiver. */
  wave(k = 1) {
    const h = this.h, g = h.g, c = h.chest.clone(), sc = h.sc;
    const R = (26 + 3.5 * sc) * k;
    const res = carve(g, c.x, c.y - 2, c.z, (3 + sc * 0.7) * k, { speed: 30, noise: 0.5, pChance: 0.5, maxP: 600, dust: 14, filter: (m) => KIND[m] !== K_BEDROCK });
    g.stats.destroyed += res.count;
    for (const e of h.enemies()) {
      const d = e.pos.distanceTo(c);
      if (d > R) continue;
      const q = 1 - d / R;
      h.a.hit(e, h, (10 + 22 * q) * k, _v.subVectors(e.pos, c).setY(0).normalize().setY(0.55).normalize(), 40 + 70 * q, 1, e.pos, 'onda de colapso');
    }
    g.debris.impulse(c.x, c.y, c.z, R * 0.8, 40);
    g.critters.blast(c.x, c.y, c.z, R, 40);
    h.a.ring(c.x, c.y, c.z, R, 0xff5a3a, 0.8); h.a.ring(c.x, c.y, c.z, R * 0.6, 0xfff0d8, 0.5);
    const dd = h.a.dist(c.x, c.y, c.z);
    g.sfx.quakeBoom(1.4, dd); g.sfx.explosion(2.4, dd);
    h.a.shake(1.1, c.x, c.y, c.z);
  }

  /** Pedra em brasa caindo do céu num ponto. */
  private drop(x: number, z: number, delay: number) {
    const m = new THREE.Mesh(this.rockGeo, this.rockMat);
    const R = 1.6 + Math.random() * 1.8;
    m.scale.setScalar(R); m.castShadow = true;
    m.position.set(x + (Math.random() - .5) * 30, 150 + Math.random() * 30, z + (Math.random() - .5) * 30);
    const v = new THREE.Vector3(x - m.position.x, 0, z - m.position.z).multiplyScalar(1 / 1.6); v.y = -90;
    m.visible = false;
    this.h.g.render.scene.add(m);
    this.met.push({ m, v, t: -delay, R });
  }
  private meteors(dt: number) {
    const g = this.h.g, w = g.world;
    for (let i = 0; i < this.met.length; i++) {
      const o = this.met[i];
      o.t += dt;
      if (o.t < 0) continue;
      o.m.visible = true;
      o.m.position.addScaledVector(o.v, dt);
      o.m.rotation.x += dt * 3; o.m.rotation.z += dt * 2;
      const p = o.m.position;
      if (Math.random() < 0.7) g.fx.fireTrail(p.x, p.y, p.z, o.R * 0.9);
      const hitHero = this.h.enemies().find((e) => e.pos.distanceTo(p) < e.rad + o.R);
      if (hitHero || w.get(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) || p.y < 1 || o.t > 4) {
        this.h.impact(p.x, p.y, p.z, 12 + o.R * 3, 2 + o.R, 'chuva de destroços');
        g.fx.explosion(p.x, p.y, p.z, 2 + o.R);
        o.m.removeFromParent();
        this.met.splice(i--, 1);
      }
    }
  }
  dispose() {
    for (const o of this.met) o.m.removeFromParent();
    this.met = [];
    this.model.dispose(); this.rockGeo.dispose(); this.rockMat.dispose();
  }
}
