// Asfalto liso da pista: uma malha contínua por cima dos blocos, inclinada de verdade nas curvas
// (sem degraus). As rodas rodam nesta mesma altura (gen_track.surfH). Onde o chão de blocos embaixo
// é destruído (explosão, carro capotando), o pedaço de asfalto some junto e o buraco aparece.
import * as THREE from 'three';
import { SX, SZ, CS, CX } from './config';
import type { Circuit } from './circuit';
import type { Game } from './game';

const TILE = CS;
const NT = SX / TILE;
const C_ASPH = new THREE.Color(0x34363b), C_ASPH2 = new THREE.Color(0x2c2e32), C_RUB = new THREE.Color(0x1e1f22);
const C_WHITE = new THREE.Color(0xe8e8e4), C_YEL = new THREE.Color(0xe0b020), C_DARK = new THREE.Color(0x1a1b1e);
const _c = new THREE.Color();

const C_DIRT = new THREE.Color(0x8a5a3a), C_DIRT2 = new THREE.Color(0x7a4c30), C_PACK = new THREE.Color(0xa47452), C_MUD = new THREE.Color(0x3b2b20);

/** cor do piso num canto (x,z): as faixas pintadas misturam nas bordas (sem serrilhado) */
function colAt(C: Circuit, x: number, z: number) {
  const { hw } = C;
  const r = C.locate(x, z), s = r.lat, a = r.s;
  const n = ((x * 73856093) ^ (z * 19349663)) >>> 0;
  const band = (d: number, w: number) => Math.max(0, Math.min(1, (w - d) / 0.7 + 0.5));
  if (C.look === 'dirt') {
    _c.copy(C_DIRT).lerp(C_DIRT2, (n % 100) / 100);
    // terra batida onde os carros passam, lama nas poças
    _c.lerp(C_PACK, Math.max(0, 1 - Math.abs(s) / (hw * 0.6)) * 0.45);
    const m = C.mud ? C.mud(x, z) : 0;
    if (m > 0) _c.lerp(C_MUD, Math.min(1, m * 1.4));
  } else {
    _c.copy(C_ASPH).lerp(C_ASPH2, (n % 100) / 100 * 0.7);
    // linha de borracha: por onde os carros passam
    const groove = Math.max(0, 1 - Math.abs(s - (C.look === 'oval' ? 2 : 0)) / 6) * 0.35;
    if (groove) _c.lerp(C_RUB, groove);
    if (C.look === 'oval') {
      const wy = band(Math.abs(s - (-hw + 1.2)), 0.6);
      if (wy > 0) _c.lerp(C_YEL, wy);
    } else {
      const wl = band(hw - 0.8 + s, 0);
      if (wl > 0) _c.lerp(C_WHITE, wl);
    }
    const ww = band(hw - 0.8 - s, 0);
    if (ww > 0) _c.lerp(C_WHITE, ww);
  }
  const da = Math.abs(((a - C.start) % C.lap + C.lap * 1.5) % C.lap - C.lap / 2);
  if (da <= 1.6 && Math.abs(s) <= hw) _c.copy(((Math.floor(a) + Math.floor(s / 1.5)) & 1) ? C_WHITE : C_DARK);
}

export class TrackSkin {
  private group = new THREE.Group();
  private tiles: (THREE.Mesh | null)[] = new Array(NT * NT).fill(null);
  private dirtyT = new Set<number>();
  private mat: THREE.MeshStandardMaterial;

  constructor(private g: Game, private top: Int16Array, private C: Circuit) {
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: C.look === 'dirt' ? 0.97 : 0.86, metalness: 0 });
    this.group.name = 'trackskin';
    g.render.scene.add(this.group);
    for (let t = 0; t < NT * NT; t++) this.build(t);
  }

  /** um chunk do mundo foi refeito: refaz os pedaços de asfalto em cima dele */
  chunk(c: number) {
    const cx = c % CX, cz = Math.floor(c / CX) % (SZ / CS);
    this.dirtyT.add(cx + NT * cz);
  }

  update() {
    if (!this.dirtyT.size) return;
    for (const t of this.dirtyT) this.build(t);
    this.dirtyT.clear();
  }

  private build(t: number) {
    const old = this.tiles[t];
    if (old) { this.group.remove(old); old.geometry.dispose(); this.tiles[t] = null; }
    const tx = (t % NT) * TILE, tz = Math.floor(t / NT) * TILE;
    const w = this.g.world, C = this.C, HW = C.hw;
    const pos: number[] = [], nrm: number[] = [], col: number[] = [], idx: number[] = [];
    const h = (x: number, z: number) => C.surfH(x, z) + 0.03;
    for (let z = tz; z < tz + TILE; z++) for (let x = tx; x < tx + TILE; x++) {
      const s = C.lat(x + 0.5, z + 0.5);
      if (s < (C.look === 'oval' ? -HW : -HW - 1.2) || s > HW + 1.2) continue;
      // chão de blocos embaixo arrancado: sem asfalto aqui
      const base = this.top[x + SX * z] - 1;
      if (!w.solid(x, base, z)) continue;
      const h00 = h(x, z), h10 = h(x + 1, z), h01 = h(x, z + 1), h11 = h(x + 1, z + 1);
      if (isNaN(h00 + h10 + h01 + h11)) continue;
      // normal da célula (pela inclinação)
      const nx = -((h10 - h00) + (h11 - h01)) / 2, nz = -((h01 - h00) + (h11 - h10)) / 2;
      const nl = Math.hypot(nx, 1, nz);
      const v = pos.length / 3;
      pos.push(x, h00, z, x + 1, h10, z, x + 1, h11, z + 1, x, h01, z + 1);
      for (const [cx, cz] of [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]]) { nrm.push(nx / nl, 1 / nl, nz / nl); colAt(C, cx, cz); col.push(_c.r, _c.g, _c.b); }
      idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, this.mat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    this.group.add(m);
    this.tiles[t] = m;
  }

  dispose() {
    for (const m of this.tiles) if (m) m.geometry.dispose();
    this.g.render.scene.remove(this.group);
    this.mat.dispose();
  }
}
