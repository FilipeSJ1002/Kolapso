import * as THREE from 'three';
import { GRAVITY, SX, SY, SZ, DY, DZ } from './config';
import { M, SOLID, LEAFY, KIND, K_TERRAIN, K_GRANULAR } from './materials';
import type { Game } from './game';
import { model, meshVox, key } from './voxmodel';
import type { Flow } from './nature';
import { quakeify } from './render';

const _fv = new THREE.Vector3();

/**
 * Bichinhos de voxel: galinhas, ovelhas, coelhos e patos. Passeiam, fogem da bagunça,
 * voam longe quando acertados (sempre caem inteiros, tontinhos) e depois voltam a passear.
 */

const S = 0.42; // tamanho de um voxel do bicho, em unidades do mundo
const CAP = 40;  // máximo de bichos por espécie

interface Leg { x: number; y: number; z: number; len: number; w: number; pair: number }
export interface Species {
  id: string; kind: number; geo: THREE.BufferGeometry; legGeo: THREE.BufferGeometry; legs: Leg[];
  r: number; h: number; walk: number; flee: number; hop: number; bob: number;
  float: number; swimmer: boolean; idle: number; flap: boolean; base: number;
}

const ST_IDLE = 0, ST_WALK = 1, ST_FLEE = 2, ST_AIR = 3, ST_DIZZY = 4, ST_GONE = 5;

export interface Critter {
  sp: Species; pos: THREE.Vector3; vel: THREE.Vector3; yaw: number; tyaw: number;
  home: THREE.Vector3; homeR: number; target: THREE.Vector3;
  state: number; t: number; phase: number; tilt: number; lift: number;
  spin: THREE.Quaternion; spinAxis: THREE.Vector3; spinRate: number; launched: boolean; bounces: number;
  scale: number; tint: THREE.Color; singe: number; swim: boolean; ground: number;
  from: THREE.Vector3; voiceT: number; fxT: number; hitCd: number; fireT: number; leader: Critter | null; off: THREE.Vector3;
}

export interface Mover { p: THREE.Vector3; v: THREE.Vector3; r: number }

const _col = new THREE.Color();
function legGeo(w: number, len: number, c: number) {
  const g = new THREE.BoxGeometry(w * S, len * S, w * S).translate(0, -len * S / 2, 0);
  _col.setHex(c);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _col.r; a[i * 3 + 1] = _col.g; a[i * 3 + 2] = _col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

const WHITE = 0xf8f4ec, CREAM = 0xebe3d3, BLACK = 0x231d24, ORANGE = 0xffa21f, RED = 0xe8433a, PINK = 0xff9fb4;

function chicken(): Species {
  const { m, box, round, put } = model();
  box(-3, 3, -4, 2, 7, 3, WHITE); round(-3, 3, -4, 2, 7, 3);
  box(-4, 4, -2, -4, 6, 2, CREAM); box(3, 4, -2, 3, 6, 2, CREAM); // asas
  box(-2, 7, -5, 1, 9, -4, WHITE); // rabinho
  box(-2, 7, 1, 1, 11, 4, WHITE); // cabeça
  box(-1, 12, 1, 0, 12, 3, RED); put(-1, 13, 2, RED); // crista
  box(-1, 9, 5, 0, 9, 5, ORANGE); put(-1, 8, 5, RED); // bico e barbela
  put(-2, 10, 3, BLACK); put(1, 10, 3, BLACK); // olhos
  return {
    id: 'galinha', kind: 0, geo: meshVox(m, S), legGeo: legGeo(0.8, 3, ORANGE),
    legs: [{ x: -1, y: 3, z: 0.5, len: 3, w: 0.8, pair: 0 }, { x: 1, y: 3, z: 0.5, len: 3, w: 0.8, pair: 1 }],
    r: 1.25, h: 5.2, walk: 4.2, flee: 13, hop: 0, bob: 0.18, float: 1.6, swimmer: false, idle: 0, flap: true, base: 0.62,
  };
}

function sheep(): Species {
  const { m, box, round, put } = model();
  // lã fofinha com tufos
  for (let y = 4; y <= 10; y++) for (let z = -5; z <= 4; z++) for (let x = -4; x <= 3; x++) {
    const h = ((x * 7 + y * 13 + z * 5) & 3) === 0;
    m.set(key(x, y, z), h ? CREAM : WHITE);
  }
  round(-4, 4, -5, 3, 10, 4);
  for (const [x, y, z] of [[-5, 7, -1], [4, 8, 1], [-1, 11, -2], [1, 11, 2], [-2, 11, 1], [0, 7, -6]]) put(x, y, z, WHITE);
  box(-2, 6, 5, 1, 10, 8, 0x4a3f46); round(-2, 6, 5, 1, 10, 8); // cara
  box(-2, 10, 5, 1, 11, 6, WHITE); // topete
  put(-3, 9, 6, 0x4a3f46); put(2, 9, 6, 0x4a3f46); // orelhas
  put(-2, 9, 8, 0xffffff); put(1, 9, 8, 0xffffff); // olhinhos
  put(-1, 7, 9, 0x2e272c); put(0, 7, 9, 0x2e272c); // focinho
  const L = 0x3a3238;
  return {
    id: 'ovelha', kind: 1, geo: meshVox(m, S), legGeo: legGeo(1.4, 4, L),
    legs: [{ x: -2.4, y: 4.3, z: 2.8, len: 4.3, w: 1.4, pair: 0 }, { x: 2.4, y: 4.3, z: 2.8, len: 4.3, w: 1.4, pair: 1 },
      { x: -2.4, y: 4.3, z: -3.6, len: 4.3, w: 1.4, pair: 1 }, { x: 2.4, y: 4.3, z: -3.6, len: 4.3, w: 1.4, pair: 0 }],
    r: 2.1, h: 5, walk: 3, flee: 10.5, hop: 0, bob: 0.1, float: 2.2, swimmer: false, idle: 1, flap: false, base: 0.92,
  };
}

function bunny(): Species {
  const { m, box, round, put } = model();
  box(-3, 2, -4, 2, 6, 2, WHITE); round(-3, 2, -4, 2, 6, 2);
  box(-2, 5, 2, 1, 9, 5, WHITE); round(-2, 5, 2, 1, 9, 5); // cabeça
  box(-2, 10, 3, -2, 14, 3, WHITE); box(1, 10, 3, 1, 14, 3, WHITE); // orelhas
  put(-2, 10, 4, PINK); put(1, 10, 4, PINK);
  put(-1, 7, 6, PINK); put(0, 7, 6, PINK); // narizinho
  put(-2, 8, 5, BLACK); put(1, 8, 5, BLACK); // olhos
  box(-1, 4, -5, 0, 5, -5, 0xffffff); // pompom
  return {
    id: 'coelho', kind: 2, geo: meshVox(m, S), legGeo: legGeo(1.2, 2, 0xf1ebe2),
    legs: [{ x: -1.3, y: 2.2, z: 1.5, len: 2.2, w: 1.1, pair: 0 }, { x: 1.3, y: 2.2, z: 1.5, len: 2.2, w: 1.1, pair: 0 },
      { x: -1.8, y: 2.2, z: -2.6, len: 2.2, w: 1.5, pair: 1 }, { x: 1.8, y: 2.2, z: -2.6, len: 2.2, w: 1.5, pair: 1 }],
    r: 1.2, h: 4.2, walk: 3.2, flee: 17, hop: 1.1, bob: 0, float: 1.2, swimmer: false, idle: 2, flap: false, base: 0.66,
  };
}

function duck(): Species {
  const { m, box, round, put } = model();
  box(-3, 2, -4, 2, 6, 3, WHITE); round(-3, 2, -4, 2, 6, 3);
  box(-2, 6, -5, 1, 7, -4, WHITE); // rabinho
  box(-4, 3, -2, -4, 5, 2, CREAM); box(3, 3, -2, 3, 5, 2, CREAM); // asas
  box(-2, 6, 2, 1, 10, 5, WHITE); round(-2, 6, 2, 1, 10, 5);
  box(-2, 7, 6, 1, 7, 7, ORANGE); // bico largo
  put(-2, 9, 4, BLACK); put(1, 9, 4, BLACK);
  return {
    id: 'pato', kind: 3, geo: meshVox(m, S), legGeo: legGeo(0.9, 2, ORANGE),
    legs: [{ x: -1, y: 2.2, z: 0, len: 2.2, w: 0.9, pair: 0 }, { x: 1, y: 2.2, z: 0, len: 2.2, w: 0.9, pair: 1 }],
    r: 1.25, h: 4.4, walk: 3, flee: 9, hop: 0, bob: 0.12, float: 1.15, swimmer: true, idle: 3, flap: true, base: 0.72,
  };
}

/** Gente da cidade (só nas lutas dos Titãs): corre da briga, voa longe quando pega e levanta tonta. */
function person(kind: number, shirt: number, pants: number, skin: number, hair: number): Species {
  const { m, box, put } = model();
  box(-2, 4, -1, 1, 8, 0, shirt);           // tronco
  box(-3, 5, -1, -3, 8, 0, shirt); box(2, 5, -1, 2, 8, 0, shirt); // braços
  put(-3, 4, -1, skin); put(-3, 4, 0, skin); put(2, 4, -1, skin); put(2, 4, 0, skin); // mãos
  box(-2, 4, -1, 1, 4, 0, pants);           // cinto/quadril
  box(-1, 9, -1, 0, 9, 0, skin);            // pescoço
  box(-2, 10, -1, 1, 12, 1, skin);          // cabeça
  box(-2, 13, -1, 1, 13, 1, hair); box(-2, 11, -1, 1, 12, -1, hair); // cabelo
  put(-2, 11, 1, 0x1c1a1f); put(1, 11, 1, 0x1c1a1f); // olhos
  return {
    id: 'pessoa', kind, geo: meshVox(m, S), legGeo: legGeo(1.6, 4, pants),
    legs: [{ x: -1, y: 4, z: 0, len: 4, w: 1.6, pair: 0 }, { x: 1, y: 4, z: 0, len: 4, w: 1.6, pair: 1 }],
    r: 1.1, h: 5.8, walk: 3.6, flee: 12, hop: 0, bob: 0.14, float: 2, swimmer: false, idle: 2, flap: false, base: 0.68,
  };
}

// ---------- temporários ----------
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const _Y = new THREE.Vector3(0, 1, 0), _X = new THREE.Vector3(1, 0, 0), _Z = new THREE.Vector3(0, 0, 1);
const _c = new THREE.Color();

export class Critters {
  species: Species[];
  list: Critter[] = [];
  mat = quakeify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }));
  bodies: THREE.InstancedMesh[] = [];
  legs: THREE.InstancedMesh[] = [];
  shadow: THREE.InstancedMesh;
  launchWin: number[] = [];
  private wet = false;
  private time = 0;
  private spat = new WeakMap<Critter, number>();

  constructor(public g: Game) {
    this.species = [chicken(), sheep(), bunny(), duck(),
      person(4, 0x3a6fd8, 0x2a2f3a, 0xe0b48e, 0x2b1d14), person(5, 0xd84a3a, 0x3b3f4a, 0x8d5a3b, 0x161213),
      person(6, 0xf1efe8, 0x22324f, 0xc58c64, 0x5a3a1e), person(7, 0x3d9a5a, 0x4a3b2c, 0x6b432c, 0x0e0c0c)];
    const scene = g.render.scene;
    for (const sp of this.species) {
      const b = new THREE.InstancedMesh(sp.geo, this.mat, CAP);
      const l = new THREE.InstancedMesh(sp.legGeo, this.mat, CAP * sp.legs.length);
      for (const im of [b, l]) {
        im.frustumCulled = false; im.receiveShadow = true; im.castShadow = false; im.count = 0;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(im);
      }
      b.setColorAt(0, new THREE.Color(1, 1, 1));
      l.setColorAt(0, new THREE.Color(1, 1, 1));
      this.bodies.push(b); this.legs.push(l);
    }
    // sombrinha redonda embaixo de cada bicho (barata e fofa)
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const cx = cv.getContext('2d')!;
    const gr = cx.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    const sm = quakeify(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -4, fog: true }));
    this.shadow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), sm, 260);
    this.shadow.frustumCulled = false; this.shadow.count = 0; this.shadow.renderOrder = 3;
    scene.add(this.shadow);
  }

  // ---------- chão ----------
  /** Altura do chão (topo do primeiro sólido ou da água) sob (x,z), procurando a partir de perto de y. */
  groundAt(x: number, z: number, y: number): number {
    this.wet = false;
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= SX || iz >= SZ) return NaN;
    const mat = this.g.world.mat;
    const top = Math.min(SY - 1, Math.floor(y + 1.4)), bot = Math.max(0, Math.floor(y - 14));
    for (let yy = top; yy >= bot; yy--) {
      const m = mat[ix + DZ * iz + DY * yy];
      if (!m) continue;
      if (m === M.WATER) { this.wet = true; return yy + 1; }
      if (SOLID[m] && !LEAFY[m]) return yy + 1;
    }
    return NaN;
  }

  private solidAt(x: number, y: number, z: number) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= SX || iz >= SZ || iy >= SY) return false;
    if (iy < 0) return true;
    const m = this.g.world.mat[ix + DZ * iz + DY * iy];
    return SOLID[m] === 1 && !LEAFY[m];
  }

  /** Lugar bom para um bicho ficar (chão firme e espaço livre em cima). */
  private okSpot(x: number, z: number, water: boolean): number {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 2 || iz < 2 || ix >= SX - 2 || iz >= SZ - 2) return NaN;
    let top = this.g.world.topY(ix, iz);
    const mat = this.g.world.mat;
    // desce pelas folhas e plantinhas até o chão de verdade
    while (top >= 0) { const mm = mat[ix + DZ * iz + DY * top]; if (mm === M.WATER || (SOLID[mm] && !LEAFY[mm])) break; top--; }
    if (top < 0) return NaN;
    const m = mat[ix + DZ * iz + DY * top];
    if (water !== (m === M.WATER)) return NaN;
    if (!water && KIND[m] !== K_TERRAIN && KIND[m] !== K_GRANULAR) return NaN; // nada de nascer em telhado
    if (!water) {
      for (let y = top + 1; y <= top + 6; y++) for (const [dx, dz] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
        const mm = this.g.world.get(ix + dx, y, iz + dz);
        if (mm && SOLID[mm] && !LEAFY[mm]) return NaN;
      }
    }
    return top + 1;
  }

  // ---------- nascer ----------
  clear() { this.list.length = 0; for (const b of this.bodies) b.count = 0; for (const l of this.legs) l.count = 0; this.shadow.count = 0; }

  spawnAll() {
    this.clear();
    const [ch, sh, bn, dk] = this.species;
    const R = Math.random;
    const area = (sp: Species, n: number, x0: number, z0: number, x1: number, z1: number, homeR: number, water = false, tint?: number, scale = 1) => {
      const made: Critter[] = [];
      for (let k = 0, tries = 0; k < n && tries < 400; tries++) {
        const x = x0 + R() * (x1 - x0), z = z0 + R() * (z1 - z0);
        const y = this.okSpot(x, z, water);
        if (isNaN(y)) continue;
        made.push(this.add(sp, x, water ? y - sp.float * sp.base * scale : y, z, homeR, tint, scale));
        k++;
      }
      return made;
    };
    const custom = this.g.gen?.critters;
    if (custom) {
      for (const c of custom) {
        const sp = this.species[c.sp], [x0, z0, x1, z1] = c.box;
        const made = area(sp, c.n, x0, z0, x1, z1, c.homeR, !!c.water, c.tint, c.scale ?? 1);
        if (sp === dk) this.ducklings(made);
      }
      return;
    }
    // fazenda (cercada) e a pracinha
    area(ch, 6, 108, 223, 192, 240, 26);
    area(ch, 4, 104, 138, 142, 166, 18, false, 0xffe2b8);
    area(sh, 4, 110, 224, 190, 240, 30);
    area(sh, 1, 110, 224, 190, 240, 30, false, 0x5a5560); // a ovelha negra
    area(sh, 3, 150, 190, 205, 212, 22);
    // coelhinhos nos bosques e campinas
    area(bn, 3, 12, 218, 92, 250, 26, false, 0xcfae8c);
    area(bn, 2, 12, 20, 48, 86, 24, false, 0xbfb6aa);
    area(bn, 2, 160, 100, 230, 120, 20);
    // patos na lagoa, com patinhos atrás da mamãe
    this.ducklings(area(dk, 2, 18, 186, 44, 220, 16, true));
  }

  /** Povo na rua: gente espalhada no chão mais baixo (as ruas), longe dos telhados. */
  crowd(n: number, x0 = 20, z0 = 20, x1 = SX - 20, z1 = SZ - 20) {
    const w = this.g.world, R = Math.random, tops: number[] = [];
    for (let i = 0; i < 300; i++) { const t = w.topY(Math.floor(x0 + R() * (x1 - x0)), Math.floor(z0 + R() * (z1 - z0))); if (t > 0) tops.push(t); }
    if (!tops.length) return;
    tops.sort((a, b) => a - b);
    const street = tops[Math.floor(tops.length * 0.15)];
    for (let k = 0, tries = 0; k < n && tries < n * 60; tries++) {
      const x = x0 + R() * (x1 - x0), z = z0 + R() * (z1 - z0);
      const ix = Math.floor(x), iz = Math.floor(z), t = w.topY(ix, iz);
      if (t < 0 || Math.abs(t - street) > 1 || w.get(ix, t, iz) === M.WATER) continue;
      let clear = true;
      for (let y = t + 1; y <= t + 5 && clear; y++) if (w.solid(ix, y, iz)) clear = false;
      if (!clear) continue;
      const sp = this.species[4 + (k % 4)];
      const c = this.add(sp, x, t + 1, z, 40, 0xffffff, 0.92 + R() * 0.16);
      c.state = ST_WALK;
      k++;
    }
  }

  /** patinhos atrás da mamãe */
  private ducklings(moms: Critter[]) {
    const dk = this.species[3];
    for (const mom of moms) {
      for (let i = 0; i < 3; i++) {
        const c = this.add(dk, mom.pos.x - 2 - i * 1.8, mom.pos.y + dk.float * 0.4, mom.pos.z - 1 + i, 14, 0xffd84a, 0.6);
        c.leader = i === 0 ? mom : this.list[this.list.length - 2];
        c.off.set(0, 0, -2.2);
        c.pos.y = mom.pos.y + dk.float * dk.base * 0.4;
      }
    }
  }

  add(sp: Species, x: number, y: number, z: number, homeR: number, tint = 0xffffff, scale = 1): Critter {
    const c: Critter = {
      sp, pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), yaw: Math.random() * 6.28, tyaw: 0,
      home: new THREE.Vector3(x, y, z), homeR, target: new THREE.Vector3(x, y, z),
      state: ST_IDLE, t: Math.random() * 3, phase: Math.random() * 10, tilt: 0, lift: 0,
      spin: new THREE.Quaternion(), spinAxis: new THREE.Vector3(1, 0, 0), spinRate: 0, launched: false, bounces: 0,
      scale: scale * sp.base, tint: new THREE.Color(tint), singe: 0, swim: false, ground: y,
      from: new THREE.Vector3(), voiceT: 2 + Math.random() * 8, fxT: 0, hitCd: 0, fireT: Math.random() * 0.3, leader: null, off: new THREE.Vector3(),
    };
    c.tyaw = c.yaw;
    this.list.push(c);
    return c;
  }

  // ---------- reações ----------
  private dist(c: Critter) { return this.g.render.camera.position.distanceTo(c.pos); }

  private voice(c: Critter, mood: number) {
    if (c.voiceT > 0 && mood < 2) return;
    c.voiceT = 1.2 + Math.random() * 1.5;
    this.g.sfx.critter(c.sp.kind, mood, this.dist(c), c.scale < 0.8);
  }

  /** Assusta: foge do ponto por um tempinho. */
  scare(x: number, y: number, z: number, r: number, time = 2.5) {
    for (const c of this.list) {
      if (c.state >= ST_AIR) continue;
      const d = Math.hypot(c.pos.x - x, c.pos.y - y, c.pos.z - z);
      if (d > r) continue;
      this.flee(c, x, z, time * (0.7 + Math.random() * 0.6));
    }
  }

  private flee(c: Critter, x: number, z: number, time: number) {
    c.from.set(x, c.pos.y, z);
    if (c.state !== ST_FLEE) this.voice(c, 1);
    c.state = ST_FLEE; c.t = Math.max(c.t, time);
    if (c.sp.flap && Math.random() < 0.5) c.lift = Math.max(c.lift, 0.9);
  }

  /** Lança pelos ares (sempre de forma fofa: ele cai, fica tonto e volta). */
  launch(c: Critter, vx: number, vy: number, vz: number) {
    if (c.state === ST_GONE || c.hitCd > 0) return;
    const wasAir = c.state === ST_AIR;
    c.vel.set(vx, vy, vz);
    const sp = c.vel.length();
    if (sp > 60) c.vel.multiplyScalar(60 / sp);
    c.state = ST_AIR; c.launched = true; c.bounces = 0; c.hitCd = 0.35;
    c.spinAxis.set(Math.random() - .5, Math.random() * 0.4, Math.random() - .5).normalize();
    c.spinRate = 6 + Math.random() * 8;
    c.swim = false;
    this.voice(c, 2);
    this.g.sfx.boing(this.dist(c));
    if (c.sp.kind < 4) this.g.fx.feathers(c.pos.x, c.pos.y + c.sp.h * 0.5 * c.scale, c.pos.z, c.sp.kind === 1 ? 10 : 5, c.sp.kind === 2 ? 0.9 : 1, c.sp.kind === 2 ? 0.82 : 1, c.sp.kind === 2 ? 0.72 : 1);
    if (!wasAir) {
      this.g.stats.launched++;
      this.launchWin.push(this.time);
      this.g.ach.unlock('voa');
      while (this.launchWin.length && this.time - this.launchWin[0] > 1.2) this.launchWin.shift();
      if (this.launchWin.length >= 5) this.g.ach.unlock('strike');
    }
  }

  /** Explosão/pancada: quem está perto voa, quem está um pouco mais longe foge. */
  blast(x: number, y: number, z: number, r: number, power: number, scorch = false) {
    for (const c of this.list) {
      if (c.state === ST_GONE) continue;
      const cy = c.pos.y + c.sp.h * 0.5 * c.scale;
      const dx = c.pos.x - x, dy = cy - y, dz = c.pos.z - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const reach = r + c.sp.r * c.scale;
      if (d < reach) {
        const k = Math.max(0.25, 1.1 - d / reach) * power;
        const inv = d > 0.05 ? 1 / d : 0;
        const nx = d > 0.05 ? dx * inv : Math.random() - .5, nz = d > 0.05 ? dz * inv : Math.random() - .5;
        const sp = Math.min(48, 7 + k * 0.85);
        this.launch(c, nx * sp, Math.max(9, sp * 0.75 + (d > 0.05 ? dy * inv : 0) * sp * 0.3), nz * sp);
        if (scorch) this.singe(c);
      } else if (d < r * 3 + 12 && c.state < ST_AIR) this.flee(c, x, z, 2 + r * 0.15);
    }
  }

  /** Buraco negro: quem está perto é sugado girando e, chegando no meio, é cuspido longe (inteiro e tonto). */
  vortex(x: number, y: number, z: number, r: number, power: number, dt: number, eatR: number) {
    for (const c of this.list) {
      if (c.state === ST_GONE) continue;
      const cy = c.pos.y + c.sp.h * 0.5 * c.scale;
      const dx = x - c.pos.x, dy = y - cy, dz = z - c.pos.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-4;
      if (d > r) { if (d < r * 2.2 && c.state < ST_AIR) this.flee(c, x, z, 1.5); continue; }
      if ((this.spat.get(c) ?? -1) > this.time) continue; // acabou de ser cuspido
      if (c.state !== ST_AIR) { if (c.hitCd <= 0) this.launch(c, dx / d * 6, 9, dz / d * 6); continue; }
      if (d < eatR + c.sp.r * c.scale) {
        const a = Math.random() * 6.28;
        c.hitCd = 0;
        this.launch(c, Math.cos(a) * 26, 30 + Math.random() * 12, Math.sin(a) * 26);
        this.spat.set(c, this.time + 1.6);
        this.g.fx.poof(c.pos.x, cy, c.pos.z);
        continue;
      }
      const k = power * (0.3 + (1 - d / r));
      const tx = dz / d, tz = -dx / d; // giro em volta do eixo vertical
      c.vel.x += (dx / d * k + tx * k * 0.8) * dt;
      c.vel.y += (dy / d * k + GRAVITY * 0.66) * dt; // no ar eles caem com 0,7 g
      c.vel.z += (dz / d * k + tz * k * 0.8) * dt;
      c.vel.multiplyScalar(Math.max(0, 1 - dt * 1.2));
      c.spinRate = Math.max(c.spinRate, 10);
    }
  }

  /** Vento/água: no chão, quem o fluxo pega forte sai voando; no ar, vai junto com ele (e cai inteiro, tonto). */
  flow(f: Flow, dt: number) {
    for (const c of this.list) {
      if (c.state === ST_GONE) continue;
      const cy = c.pos.y + c.sp.h * 0.5 * c.scale;
      const rate = f(c.pos.x, cy, c.pos.z, _fv);
      if (rate <= 0) continue;
      if (c.state !== ST_AIR) {
        if (rate > 1.6 && Math.hypot(_fv.x, _fv.z) > 13 && c.hitCd <= 0) this.launch(c, _fv.x * 0.5, Math.max(10, _fv.y * 0.5 + 6), _fv.z * 0.5);
        continue;
      }
      const a = 1 - Math.exp(-rate * 0.8 * dt);
      c.vel.x += (_fv.x - c.vel.x) * a; c.vel.y += (_fv.y - c.vel.y) * a; c.vel.z += (_fv.z - c.vel.z) * a;
      c.spinRate = Math.max(c.spinRate, 10);
    }
  }

  /** Pancada direta (marreta, carrinho): voa na direção do golpe. */
  bonk(c: Critter, dir: THREE.Vector3, power: number) {
    this.launch(c, dir.x * power, Math.max(10, dir.y * power + power * 0.55), dir.z * power);
  }

  singe(c: Critter) {
    if (c.singe < 0.5) this.g.ach.unlock('tostado');
    c.singe = 1;
    c.fxT = 0;
    if (c.state < ST_AIR) this.flee(c, c.pos.x - Math.sin(c.yaw), c.pos.z - Math.cos(c.yaw), 4);
    this.voice(c, 1);
  }

  /** Raio contra os bichos (para a mira acertar um deles). */
  rayHit(o: THREE.Vector3, d: THREE.Vector3, maxT: number): { c: Critter; t: number } | null {
    let best: Critter | null = null, bt = maxT;
    for (const c of this.list) {
      if (c.state === ST_GONE) continue;
      const r = c.sp.r * c.scale * 1.25 + 0.3;
      _v.set(c.pos.x, c.pos.y + c.sp.h * 0.45 * c.scale, c.pos.z).sub(o);
      const tc = _v.dot(d);
      if (tc < 0 || tc - r > bt) continue;
      const d2 = _v.lengthSq() - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bt) { bt = t; best = c; }
    }
    return best ? { c: best, t: bt } : null;
  }

  // ---------- simulação ----------
  update(dt: number, movers: Mover[]) {
    this.time += dt;
    if (dt <= 0) { this.draw(); return; }
    const g = this.g, cam = g.render.camera.position;
    const fire = g.fire;
    for (const c of this.list) {
      const sp = c.sp;
      c.voiceT -= dt; c.hitCd -= dt; c.phase += dt;
      if (c.state === ST_GONE) {
        c.t -= dt;
        if (c.t <= 0 && c.sp.kind < 4) this.respawn(c);
        continue;
      }
      // pancadas de coisas voando (bola de canhão, bola de demolição, carrinho)
      const cy = c.pos.y + sp.h * 0.5 * c.scale;
      for (const mv of movers) {
        const sp2 = mv.v.lengthSq();
        if (sp2 < 25) continue;
        const dx = c.pos.x - mv.p.x, dy = cy - mv.p.y, dz = c.pos.z - mv.p.z;
        const rr = mv.r + sp.r * c.scale;
        if (dx * dx + dy * dy + dz * dz > rr * rr) continue;
        const v = Math.sqrt(sp2);
        _v.set(dx, 0, dz).normalize();
        this.launch(c, mv.v.x * 0.75 + _v.x * 7, Math.max(12, Math.abs(mv.v.y) * 0.3 + v * 0.45), mv.v.z * 0.75 + _v.z * 7);
      }
      // fogo perto: chamusca e sai correndo
      c.fireT -= dt;
      if (c.fireT <= 0 && fire.n > 0) {
        c.fireT = 0.25;
        if (this.nearFire(c)) this.singe(c);
      }
      if (c.singe > 0) {
        c.singe = Math.max(0, c.singe - dt * (c.swim ? 1.5 : 0.04));
        c.fxT -= dt;
        if (c.singe > 0.35 && c.fxT <= 0) { c.fxT = 0.18; g.fx.fireSmoke(c.pos.x, c.pos.y + sp.h * 0.6 * c.scale, c.pos.z, 0.9); }
      }
      // câmera muito perto: dá um pulinho e se afasta
      if (c.state < ST_FLEE && cam.distanceToSquared(c.pos) < 30 && !c.leader) this.flee(c, cam.x, cam.z, 1.4);

      if (c.state === ST_AIR) this.air(c, dt);
      else this.walk(c, dt);

      if (c.pos.y < -30 || c.pos.x < -120 || c.pos.z < -120 || c.pos.x > SX + 120 || c.pos.z > SZ + 120) {
        c.state = ST_GONE; c.t = 4 + Math.random() * 3;
      }
      // ocasionalmente faz barulhinho
      if (c.voiceT <= -6 && c.state < ST_AIR && this.dist(c) < 50 && Math.random() < dt * 0.4) this.voice(c, 0);
    }
    this.draw();
  }

  private nearFire(c: Critter) {
    const on = this.g.fire.on;
    const x0 = Math.floor(c.pos.x), y0 = Math.floor(c.pos.y), z0 = Math.floor(c.pos.z);
    for (let y = y0 - 1; y <= y0 + 3; y++) for (let z = z0 - 2; z <= z0 + 2; z++) for (let x = x0 - 2; x <= x0 + 2; x++) {
      if (x < 0 || y < 0 || z < 0 || x >= SX || y >= SY || z >= SZ) continue;
      if (on[x + DZ * z + DY * y]) return true;
    }
    return false;
  }

  private respawn(c: Critter) {
    const water = c.sp.swimmer;
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * 6.28, r = Math.random() * c.homeR;
      const x = c.home.x + Math.cos(a) * r, z = c.home.z + Math.sin(a) * r;
      const y = this.okSpot(x, z, water);
      if (isNaN(y)) continue;
      c.pos.set(x, water ? y - c.sp.float * c.scale : y, z);
      c.vel.set(0, 0, 0); c.spin.identity(); c.state = ST_IDLE; c.t = 1; c.singe = 0; c.launched = false;
      this.g.fx.poof(x, c.pos.y + 1.5, z);
      return;
    }
    // não achou lugar (ilha muito destruída): tenta de novo depois
    c.t = 3;
  }

  /** Andar no chão (ou nadar). */
  private walk(c: Critter, dt: number) {
    const sp = c.sp, sc = c.scale;
    c.t -= dt;
    let speed = 0;
    if (c.leader && c.state !== ST_FLEE && c.state !== ST_DIZZY && c.leader.state !== ST_GONE) {
      // patinhos seguem a mãe em fila
      const L = c.leader;
      _w.set(-Math.sin(L.yaw) * 2.4, 0, -Math.cos(L.yaw) * 2.4).add(L.pos);
      const dx = _w.x - c.pos.x, dz = _w.z - c.pos.z, d = Math.hypot(dx, dz);
      if (d > 0.6) { c.tyaw = Math.atan2(dx, dz); speed = Math.min(sp.flee * 0.8, d * 2.2); c.state = ST_WALK; } else c.state = ST_IDLE;
      c.t = 1;
    } else if (c.state === ST_IDLE) {
      if (c.t <= 0) this.pickTarget(c);
    } else if (c.state === ST_WALK) {
      const dx = c.target.x - c.pos.x, dz = c.target.z - c.pos.z;
      if (Math.hypot(dx, dz) < 1 || c.t <= 0) { c.state = ST_IDLE; c.t = 1 + Math.random() * 4; }
      else { c.tyaw = Math.atan2(dx, dz); speed = sp.walk; }
    } else if (c.state === ST_FLEE) {
      const dx = c.pos.x - c.from.x, dz = c.pos.z - c.from.z;
      c.tyaw = Math.atan2(dx, dz) + Math.sin(c.phase * 3.1) * 0.5;
      speed = sp.flee * (c.singe > 0.3 ? 1.25 : 1);
      if (c.t <= 0) { c.state = ST_IDLE; c.t = 0.6 + Math.random() * 1.5; }
    } else if (c.state === ST_DIZZY) {
      c.tyaw += dt * 5; // gira tontinho no lugar
      if (Math.random() < dt * 6) this.g.fx.star(c.pos.x + (Math.random() - .5) * 1.4, c.pos.y + sp.h * sc + 0.4, c.pos.z + (Math.random() - .5) * 1.4);
      if (c.t <= 0) { this.flee(c, c.pos.x + Math.random() - .5, c.pos.z + Math.random() - .5, 1.5); }
    }
    if (c.swim) speed *= sp.swimmer ? 0.9 : 0.45;
    // vira suavemente
    let da = c.tyaw - c.yaw;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    c.yaw += da * Math.min(1, dt * (c.state === ST_FLEE ? 9 : 5));
    // anda
    if (speed > 0) {
      const step = speed * sc ** 0.5 * dt;
      const dx = Math.sin(c.yaw) * step, dz = Math.cos(c.yaw) * step;
      const moved = this.tryMove(c, dx, dz, c.state === ST_FLEE);
      if (!moved) {
        if (c.state === ST_WALK) { c.state = ST_IDLE; c.t = 0.3; }
        else if (c.state === ST_FLEE) c.from.set(c.pos.x + Math.sin(c.yaw) * 3 + (Math.random() - .5) * 4, c.pos.y, c.pos.z + Math.cos(c.yaw) * 3 + (Math.random() - .5) * 4);
      }
    }
    // gruda no chão / cai
    const gr = this.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.5);
    const wet = this.wet;
    if (isNaN(gr)) { this.startFall(c); return; }
    const gy = wet ? gr - sp.float * sc : gr;
    if (gy < c.pos.y - 1.6) { this.startFall(c); return; }
    if (wet && !c.swim && !sp.swimmer) { this.g.fx.splash(c.pos.x, gr, c.pos.z, 8); this.voice(c, 1); }
    c.swim = wet;
    c.pos.y += (gy - c.pos.y) * Math.min(1, dt * 14);
    c.ground = gr;
    // pulinho de quem bate as asas fugindo
    c.lift = Math.max(0, c.lift - dt * 2.4);
    // inclinação (bicar, pastar)
    let tilt = 0;
    if (c.state === ST_IDLE && !c.swim) {
      const p = c.phase * (sp.idle === 0 ? 2.2 : 0.7);
      if (sp.idle === 0) tilt = Math.max(0, Math.sin(p) * 1.6 - 0.9) * 0.9;
      else if (sp.idle === 1) tilt = 0.18 + Math.sin(p) * 0.06;
      else if (sp.idle === 3) tilt = Math.max(0, Math.sin(p * 1.3) - 0.7) * 0.8;
    }
    if (c.state === ST_FLEE) tilt = -0.12;
    c.tilt += (tilt - c.tilt) * Math.min(1, dt * 10);
    c.spin.slerp(_q.identity(), Math.min(1, dt * 6));
  }

  private tryMove(c: Critter, dx: number, dz: number, allowDrop: boolean) {
    const nx = c.pos.x + dx, nz = c.pos.z + dz;
    const r = c.sp.r * c.scale * 0.8;
    // ponta da frente
    const fx = nx + Math.sign(dx) * r * Math.abs(Math.sin(c.yaw)), fz = nz + Math.sign(dz) * r * Math.abs(Math.cos(c.yaw));
    const g = this.groundAt(fx, fz, c.pos.y + 0.5);
    const wet = this.wet;
    if (isNaN(g)) {
      if (!allowDrop) return false;
    } else {
      const base = c.swim ? c.ground : c.pos.y;
      if (g - base > 1.3) return false;
      if (!allowDrop && base - g > 2.6) return false;
      // bicho calmo não entra na água à toa; pato calmo não sai dela
      if (!allowDrop && !c.sp.swimmer && wet && !c.swim) return false;
      if (!allowDrop && c.sp.swimmer && c.swim && !wet) return false;
      // espaço livre para o corpo
      const hh = c.sp.h * c.scale;
      for (let y = Math.max(g, c.pos.y) + 0.6; y < Math.max(g, c.pos.y) + hh; y += 1) if (this.solidAt(fx, y, fz)) return false;
    }
    c.pos.x = nx; c.pos.z = nz;
    return true;
  }

  private startFall(c: Critter) {
    c.state = ST_AIR; c.launched = false; c.bounces = 0;
    c.vel.set(Math.sin(c.yaw) * 3, 0, Math.cos(c.yaw) * 3);
    c.spinRate = 0;
  }

  private pickTarget(c: Critter) {
    for (let k = 0; k < 8; k++) {
      // quanto mais longe de casa, mais puxa de volta
      const toHome = c.pos.distanceTo(c.home) > c.homeR;
      const base = toHome ? c.home : c.pos;
      const a = Math.random() * 6.28, r = 3 + Math.random() * (toHome ? c.homeR * 0.5 : 12);
      const x = base.x + Math.cos(a) * r, z = base.z + Math.sin(a) * r;
      const g = this.groundAt(x, z, c.pos.y + 3);
      if (isNaN(g)) continue;
      if (c.sp.swimmer !== this.wet && !toHome) continue;
      if (Math.abs(g - c.pos.y) > 4 && !toHome) continue;
      c.target.set(x, g, z);
      c.state = ST_WALK; c.t = 3 + Math.random() * 4;
      return;
    }
    c.t = 1;
  }

  /** Voando (lançado ou caindo). */
  private air(c: Critter, dt: number) {
    const sp = c.sp, sc = c.scale;
    c.vel.y -= GRAVITY * 0.7 * dt;
    if (c.spinRate > 0) {
      _q.setFromAxisAngle(c.spinAxis, c.spinRate * dt);
      c.spin.premultiply(_q);
    }
    const steps = Math.max(1, Math.ceil(c.vel.length() * dt / 0.35));
    const h = dt / steps, hh = sp.h * sc;
    for (let s = 0; s < steps; s++) {
      // de lado
      const nx = c.pos.x + c.vel.x * h, nz = c.pos.z + c.vel.z * h;
      if (this.solidAt(nx, c.pos.y + hh * 0.5, c.pos.z)) c.vel.x *= -0.45; else c.pos.x = nx;
      if (this.solidAt(c.pos.x, c.pos.y + hh * 0.5, nz)) c.vel.z *= -0.45; else c.pos.z = nz;
      // vertical
      const ny = c.pos.y + c.vel.y * h;
      if (c.vel.y > 0) {
        if (this.solidAt(c.pos.x, ny + hh, c.pos.z)) c.vel.y *= -0.3; else c.pos.y = ny;
        continue;
      }
      const gr = this.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.2);
      const wet = this.wet;
      const gy = isNaN(gr) ? -Infinity : (wet ? gr - sp.float * sc : gr);
      if (ny > gy) { c.pos.y = ny; continue; }
      // tocou o chão / a água
      c.pos.y = gy;
      const v = c.vel.length();
      if (wet) {
        this.g.fx.splash(c.pos.x, gr, c.pos.z, Math.min(30, v));
        this.g.sfx.hit(7, Math.min(1, v / 30), this.dist(c));
        c.vel.set(0, 0, 0);
        this.land(c, true);
        return;
      }
      if (v > 13 && c.bounces < 2 && c.launched) {
        c.bounces++;
        c.vel.y = -c.vel.y * 0.42; c.vel.x *= 0.6; c.vel.z *= 0.6;
        c.spinRate *= 0.6;
        this.g.sfx.thud(Math.min(0.5, v / 60), this.dist(c));
        this.g.fx.dust(c.pos.x, c.pos.y + 0.4, c.pos.z, 0.85, 0.8, 0.72, 2, 1.5, 2);
        continue;
      }
      this.land(c, false);
      return;
    }
  }

  private land(c: Critter, wet: boolean) {
    c.vel.set(0, 0, 0);
    c.spinRate = 0;
    c.swim = wet;
    // o giro acaba de pé: guarda o rumo e endireita aos poucos
    _e.setFromQuaternion(c.spin, 'YXZ');
    c.yaw += _e.y;
    c.spin.setFromEuler(_e.set(_e.x, 0, _e.z, 'YXZ'));
    if (c.launched) { c.state = ST_DIZZY; c.t = 1.8 + Math.random(); this.voice(c, 1); }
    else { c.state = ST_IDLE; c.t = 0.5; }
    c.launched = false;
  }

  // ---------- desenho ----------
  private draw() {
    const counts = this.species.map(() => 0), lcounts = this.species.map(() => 0);
    let ns = 0;
    const env = this.g.render.matOpaque.envMapIntensity;
    this.mat.envMapIntensity = env;
    for (const c of this.list) {
      if (c.state === ST_GONE) continue;
      const sp = c.sp, k = sp.kind, sc = c.scale;
      const moving = c.state === ST_WALK || c.state === ST_FLEE || (c.leader != null && c.state !== ST_IDLE);
      const fast = c.state === ST_FLEE;
      const freq = fast ? 16 : 9;
      let bob = 0;
      if (moving && c.state !== ST_AIR) {
        if (sp.hop > 0) bob = Math.abs(Math.sin(c.phase * (fast ? 9 : 5))) * sp.hop * (fast ? 1.7 : 1);
        else bob = Math.abs(Math.sin(c.phase * freq)) * sp.bob * (fast ? 2 : 1);
      }
      if (c.swim) bob = Math.sin(c.phase * 2.3) * 0.08;
      bob += Math.sin(Math.min(1, c.lift) * Math.PI) * 1.4;
      // corpo: posição → rumo → giro do voo → inclinação → escala
      _q.setFromAxisAngle(_Y, c.yaw);
      _q.multiply(c.spin);
      if (c.state === ST_DIZZY) _q.multiply(_q2.setFromAxisAngle(_Z, Math.sin(c.phase * 9) * 0.18));
      _q.multiply(_q2.setFromAxisAngle(_X, c.tilt));
      _m.compose(_v.set(c.pos.x, c.pos.y + bob * sc, c.pos.z), _q, _s.set(sc, sc, sc));
      if (counts[k] >= CAP) continue;
      const bi = counts[k]++;
      const body = this.bodies[k];
      body.setMatrixAt(bi, _m);
      _c.copy(c.tint);
      if (c.singe > 0) _c.multiplyScalar(1 - Math.min(1, c.singe * 1.4) * 0.72);
      body.setColorAt(bi, _c);
      // perninhas
      const lm = this.legs[k];
      for (let li = 0; li < sp.legs.length; li++) {
        const L = sp.legs[li];
        let sw = 0;
        if (c.state === ST_AIR) sw = Math.sin(c.phase * 22 + li) * 0.9; // pedalando no ar
        else if (moving && !c.swim) {
          if (sp.hop > 0) sw = (L.pair ? -1 : 1) * Math.sin(c.phase * (fast ? 9 : 5)) * 0.7;
          else sw = Math.sin(c.phase * freq + (L.pair ? Math.PI : 0)) * (fast ? 0.9 : 0.55);
        } else if (c.swim) sw = Math.sin(c.phase * 6 + (L.pair ? Math.PI : 0)) * 0.6;
        _m2.compose(_v.set(L.x * S, L.y * S, L.z * S), _q2.setFromAxisAngle(_X, sw), _s.set(1, 1, 1));
        _m2.premultiply(_m);
        const ii = lcounts[k]++;
        lm.setMatrixAt(ii, _m2);
        lm.setColorAt(ii, _c);
      }
      // sombrinha
      if (!c.swim && ns < 260) {
        const gy = c.state === ST_AIR ? this.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.3) : c.ground;
        if (!isNaN(gy)) {
          const hgt = Math.max(0, c.pos.y - gy);
          const s = sp.r * sc * 2.3 * Math.max(0.25, 1 - hgt / 14);
          _m.compose(_v.set(c.pos.x, gy + 0.03, c.pos.z), _q.identity(), _s.set(s, 1, s));
          this.shadow.setMatrixAt(ns++, _m);
        }
      }
    }
    for (let k = 0; k < this.species.length; k++) {
      const b = this.bodies[k], l = this.legs[k];
      b.count = counts[k]; l.count = lcounts[k];
      b.instanceMatrix.needsUpdate = true; l.instanceMatrix.needsUpdate = true;
      if (b.instanceColor) b.instanceColor.needsUpdate = true;
      if (l.instanceColor) l.instanceColor.needsUpdate = true;
    }
    this.shadow.count = ns;
    this.shadow.instanceMatrix.needsUpdate = true;
  }
}
