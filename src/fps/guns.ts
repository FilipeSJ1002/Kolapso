// Armas: dados de cada uma (Arsenal) e os modelos de voxel (voxel de 7,5 mm: detalhe de verdade,
// metal e polímero com brilho diferente, quina gasta). O pente tem uma janelinha: dá para ver quantas
// balas sobram olhando para a arma (não existe contador na tela). Aqui também ficam as mãos de luva
// e as mangas da primeira pessoa.
import * as THREE from 'three';
import type { Look } from './body';

/** Tamanho de um voxel da arma (unidades do mundo; 1 unidade ≈ 30 cm). */
export const G = 0.025;

export interface GunDef {
  id: string; name: string; desc: string;
  kind: number;           // som (0 fuzil, 1 smg, 2 escopeta, 3 precisão, 4 pistola)
  slot: 0 | 1;            // 0 principal, 1 secundária
  mag: number; reserve: number;
  rpm: number; auto: boolean;
  pellets: number;
  energy: number;         // atravessa corpo/parede
  r0: number;             // raio do ferimento
  carve: number;          // raio do buraco na parede
  spreadHip: number; spreadAds: number;
  kick: number;           // coice (rad)
  reload: number;         // s
  shellReload?: number;   // escopeta: s por cartucho
  cycle?: number;         // bomba/ferrolho entre tiros (s)
  adsFov: number;
  hold: 1 | 2;            // pose: arma longa ou pistola
  /** posição da arma na mão (primeira pessoa) */
  hip: [number, number, number]; ads: [number, number, number];
  muzzle: number;         // z da boca do cano (voxels da arma)
  sightY: number;         // altura da linha de mira (voxels)
  scope?: boolean;
}

export const GUNS: GunDef[] = [
  { id: 'fuzil', name: 'Fuzil', desc: 'Automático, 30 tiros. Atravessa madeira e gente.', kind: 0, slot: 0, mag: 30, reserve: 120, rpm: 660, auto: true, pellets: 1, energy: 22, r0: 0.9, carve: 0.75,
    spreadHip: 0.03, spreadAds: 0.0035, kick: 0.02, reload: 2.3, adsFov: 52, hold: 1, hip: [0.33, -0.5, -1.08], ads: [0, 0, -0.62], muzzle: -94, sightY: 19 },
  { id: 'smg', name: 'Submetralhadora', desc: 'Rápida e leve, 32 tiros. Para lugares apertados.', kind: 1, slot: 0, mag: 32, reserve: 160, rpm: 920, auto: true, pellets: 1, energy: 13, r0: 0.78, carve: 0.6,
    spreadHip: 0.04, spreadAds: 0.011, kick: 0.012, reload: 1.9, adsFov: 58, hold: 1, hip: [0.31, -0.49, -0.98], ads: [0, 0, -0.58], muzzle: -58, sightY: 16.5 },
  { id: 'escopeta', name: 'Escopeta', desc: '9 bagos por tiro. Abre buraco em parede.', kind: 2, slot: 0, mag: 6, reserve: 30, rpm: 70, auto: false, pellets: 9, energy: 7, r0: 0.65, carve: 0.7,
    spreadHip: 0.075, spreadAds: 0.055, kick: 0.075, reload: 0, shellReload: 0.48, cycle: 0.62, adsFov: 60, hold: 1, hip: [0.31, -0.47, -1.04], ads: [0, 0, -0.62], muzzle: -92, sightY: 12.5 },
  { id: 'precisao', name: 'Rifle de precisão', desc: 'Ferrolho, 5 tiros. Um tiro basta; atravessa paredes.', kind: 3, slot: 0, mag: 5, reserve: 25, rpm: 60, auto: false, pellets: 1, energy: 48, r0: 1.25, carve: 1.05,
    spreadHip: 0.06, spreadAds: 0.0004, kick: 0.095, reload: 2.8, cycle: 1.05, adsFov: 16, hold: 1, hip: [0.33, -0.52, -1.08], ads: [0, 0, -0.75], muzzle: -116, sightY: 16, scope: true },
  { id: 'pistola', name: 'Pistola', desc: 'Semiautomática, 12 tiros. Sempre com você.', kind: 4, slot: 1, mag: 12, reserve: 48, rpm: 420, auto: false, pellets: 1, energy: 11, r0: 0.75, carve: 0.55,
    spreadHip: 0.03, spreadAds: 0.008, kick: 0.035, reload: 1.6, adsFov: 62, hold: 2, hip: [0.24, -0.39, -0.86], ads: [0, 0, -0.95], muzzle: -18, sightY: 9.5 },
];
export const gunById = (id: string) => GUNS.find((g) => g.id === id) ?? GUNS[0];

export const GUN_COLORS = [
  { id: 'preta', name: 'Preta', body: 0x26272b, poly: 0x1a1b1e },
  { id: 'areia', name: 'Areia', body: 0x2b2b2e, poly: 0xa08a66 },
  { id: 'oliva', name: 'Oliva', body: 0x282a2c, poly: 0x525a3c },
  { id: 'cinza', name: 'Cinza', body: 0x45474d, poly: 0x5e6168 },
];

// ---------------- voxels ----------------
type Vox = Map<number, number>;
const K = (x: number, y: number, z: number) => ((x + 128) << 16) | ((y + 128) << 8) | (z + 128);
const UK = (k: number): [number, number, number] => [(k >> 16) - 128, ((k >> 8) & 255) - 128, (k & 255) - 128];

function vox() {
  const m: Vox = new Map();
  const set = (x: number, y: number, z: number, c: number) => { m.set(K(x, y, z), c); };
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number) => {
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) m.set(K(x, y, z), c);
  };
  const cut = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) m.delete(K(x, y, z));
  };
  /** troca a cor do que já existe */
  const paint = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number) => {
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) { const k = K(x, y, z); if (m.has(k)) m.set(k, c); }
  };
  /** caixa com as quinas ao longo de Z chanfradas (seção octogonal) */
  const oct = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number, ch = 1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (Math.min(x - x0, x1 - 1 - x) + Math.min(y - y0, y1 - 1 - y) < ch) continue;
      for (let z = z0; z < z1; z++) m.set(K(x, y, z), c);
    }
  };
  /** cilindro ao longo de Z (centro cx, cy em coordenadas de grade) */
  const cylZ = (cx: number, cy: number, r: number, z0: number, z1: number, c: number) => {
    const R = Math.ceil(r) + 1;
    for (let y = Math.floor(cy - R); y < cy + R; y++) for (let x = Math.floor(cx - R); x < cx + R; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy > r * r) continue;
      for (let z = z0; z < z1; z++) m.set(K(x, y, z), c);
    }
  };
  return { m, set, box, cut, paint, oct, cylZ };
}

// ---------------- materiais (por cor) ----------------
const METAL = 0x34363b, DARK = 0x16171a, BLACK = 0x0b0b0c, STEEL = 0x6a6d73, BRASS = 0xc99a3e, BRASS2 = 0xa87d2e, FOLLOW = 0xff7a1a,
  SHELL = 0xa3201b, LENS = 0xcfc8b6, WIN = 0x0d0d0f, GLASSB = 0x10202c, TRIT = 0x9cff5a, BEAD = 0xe6dcc6, BLOOD = 0x5a0d0d, BLOOD2 = 0x3a0808;
/** [aspereza, metal, brilho próprio, desgaste] — o acabamento (anodizado, fosfato, tinta) não é metal puro;
 *  nas quinas gastas aparece o metal claro por baixo. */
type Mat = [number, number, number, number];
const MATS = new Map<number, Mat>([
  [METAL, [0.4, 0.15, 0, 1]], [DARK, [0.5, 0.1, 0, 0.6]], [BLACK, [0.75, 0, 0, 0]], [STEEL, [0.3, 0.9, 0, 0]],
  [BRASS, [0.25, 1, 0, 0]], [BRASS2, [0.3, 1, 0, 0]], [FOLLOW, [0.6, 0, 0.15, 0]], [SHELL, [0.45, 0, 0, 0]], [LENS, [0.08, 0.2, 0, 0]],
  [WIN, [0.15, 0.1, 0, 0]], [GLASSB, [0.05, 0.6, 0, 0]], [TRIT, [0.3, 0, 1.1, 0]], [BEAD, [0.3, 0.5, 0.4, 0]], [BLOOD, [0.3, 0, 0, 0]], [BLOOD2, [0.25, 0, 0, 0]],
]);
const DEF_MAT: Mat = [0.88, 0, 0, 0];
function reg(c: number, rough: number, metal: number, wear = 0) { if (!MATS.has(c)) MATS.set(c, [rough, metal, 0, wear]); return c; }
const EDGE = new THREE.Color(0x8e9096);
/** cor mais escura/clara com o mesmo material */
function tone(c: number, k: number) {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k)), g = Math.min(255, Math.round(((c >> 8) & 255) * k)), b = Math.min(255, Math.round((c & 255) * k));
  const t = (r << 16) | (g << 8) | b;
  const m = MATS.get(c);
  if (m && !MATS.has(t)) MATS.set(t, m);
  return t;
}

const FACES: [number, number, number, number[][]][] = [
  [1, 0, 0, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
  [-1, 0, 0, [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]],
  [0, 1, 0, [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]],
  [0, -1, 0, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [0, 0, 1, [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]]],
  [0, 0, -1, [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
];
const AOK = [1, 0.8, 0.66, 0.56];
const _col = new THREE.Color();

/** Malha de voxels com quina arredondada na luz, oclusão nos cantos, desgaste nas arestas e material por cor. */
function meshVox(v: Vox, scale = G) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], emi: number[] = [], rm: number[] = [], idx: number[] = [];
  const has = (x: number, y: number, z: number) => v.has(K(x, y, z));
  for (const [k, c] of v) {
    const [x, y, z] = UK(k);
    const j = 1 + ((((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0) % 100 / 100 - 0.5) * 0.07;
    _col.setHex(c);
    const mt = MATS.get(c) ?? DEF_MAT;
    for (const [dx, dy, dz, cs] of FACES) {
      if (has(x + dx, y + dy, z + dz)) continue;
      const b = pos.length / 3;
      const na = dx ? 0 : dy ? 1 : 2, ua = (na + 1) % 3, va = (na + 2) % 3;
      const cc = [x, y, z], n = [dx, dy, dz];
      for (const q of cs) {
        pos.push((x + q[0]) * scale, (y + q[1]) * scale, (z + q[2]) * scale);
        const su = q[ua] ? 1 : -1, sv = q[va] ? 1 : -1;
        // aresta exposta: a luz dobra (parece arredondado) e a tinta gasta
        const p = [cc[0], cc[1], cc[2]];
        p[ua] += su; const eu = !has(p[0], p[1], p[2]); p[ua] -= su;
        p[va] += sv; const ev = !has(p[0], p[1], p[2]); p[va] -= sv;
        const nn = [n[0], n[1], n[2]];
        if (eu) nn[ua] += su * 0.55;
        if (ev) nn[va] += sv * 0.55;
        const l = Math.hypot(nn[0], nn[1], nn[2]);
        nor.push(nn[0] / l, nn[1] / l, nn[2] / l);
        // oclusão: os três vizinhos na camada da frente
        const f = [cc[0] + dx, cc[1] + dy, cc[2] + dz];
        f[ua] += su; const s1 = has(f[0], f[1], f[2]) ? 1 : 0;
        f[va] += sv; const c1 = has(f[0], f[1], f[2]) ? 1 : 0;
        f[ua] -= su; const s2 = has(f[0], f[1], f[2]) ? 1 : 0;
        const ao = AOK[s1 && s2 ? 3 : s1 + s2 + c1];
        const wear = (eu ? 1 : 0) + (ev ? 1 : 0);
        let r = _col.r, gg = _col.g, bb = _col.b, rough = mt[0], metal = mt[1];
        if (wear && mt[3] > 0) {
          // quina gasta: o metal aparece
          const w = wear * 0.13 * mt[3];
          r += (EDGE.r - r) * w; gg += (EDGE.g - gg) * w; bb += (EDGE.b - bb) * w;
          metal += wear * 0.28 * mt[3]; rough -= wear * 0.07 * mt[3];
        } else if (wear) { const wk = 1 + wear * 0.06; r *= wk; gg *= wk; bb *= wk; }
        col.push(r * j * ao, gg * j * ao, bb * j * ao);
        emi.push(mt[2]);
        rm.push(rough, metal);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('emi', new THREE.Float32BufferAttribute(emi, 1));
  g.setAttribute('rm', new THREE.Float32BufferAttribute(rm, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Metade da resolução (para as armas vistas de longe, na mão dos outros). */
function down(v: Vox): Vox {
  const cells = new Map<number, number[]>();
  for (const [k, c] of v) {
    const [x, y, z] = UK(k);
    const kk = K(x >> 1, y >> 1, z >> 1);
    const a = cells.get(kk);
    if (a) a.push(c); else cells.set(kk, [c]);
  }
  const out: Vox = new Map();
  for (const [kk, a] of cells) {
    if (a.length < 2) continue;
    let best = a[0], bn = 0;
    for (const c of a) {
      let n = 0;
      for (const d of a) if (d === c) n++;
      if ((MATS.get(c)?.[2] ?? 0) > 1) n += 4; // lente acesa ganha
      if (n > bn) { bn = n; best = c; }
    }
    out.set(kk, best);
  }
  return out;
}

/** Material das armas e das mãos: cor, aspereza e metal por vértice; lente e trítio brilham. */
export const gunMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
gunMat.onBeforeCompile = (sh) => {
  sh.vertexShader = 'attribute float emi; attribute vec2 rm; varying float vEmi; varying vec2 vRM;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmi = emi; vRM = rm;');
  sh.fragmentShader = 'varying float vEmi; varying vec2 vRM;\n' + sh.fragmentShader
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vRM.x, 0.04, 1.0);')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vRM.y, 0.0, 1.0);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vEmi;');
};

/** Retículo projetado: ponto (e anel, na holográfica), vermelho aceso que brilha um pouco. */
function reticleMat(ring: boolean) {
  const n = 64, cv = document.createElement('canvas'); cv.width = cv.height = n;
  const x = cv.getContext('2d')!;
  x.fillStyle = '#fff'; x.strokeStyle = '#fff';
  x.beginPath(); x.arc(n / 2, n / 2, ring ? 2.6 : 7, 0, Math.PI * 2); x.fill();
  if (ring) { x.lineWidth = 1.8; x.beginPath(); x.arc(n / 2, n / 2, n * 0.4, 0, Math.PI * 2); x.stroke(); }
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), color: new THREE.Color(6, 0.16, 0.1), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
}
const reticleRing = reticleMat(true), reticleDot = reticleMat(false);
const sightGlassMat = new THREE.MeshStandardMaterial({ color: 0x1d3a40, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, envMapIntensity: 2.5 });
const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 4.1, 3.4), toneMapped: false });

export interface GunModel {
  group: THREE.Group;
  body: THREE.Mesh;
  mag: THREE.Mesh | null;
  /** onde o pente encaixa (para animar a troca) */
  magHome: THREE.Vector3;
  slide: THREE.Mesh | null;
  pump: THREE.Mesh | null;
  /** ponta do cano (local, unidades) */
  muzzle: THREE.Vector3;
  /** mão esquerda (local): embaixo do guarda-mão */
  fore: THREE.Vector3;
  /** meia largura e altura do guarda-mão (voxels), para a mão esquerda abraçar */
  foreHW: number; foreHH: number;
  /** punho: topo do punho (local) e inclinação (rad, em X) */
  grip: THREE.Vector3; gripTilt: number;
  lens: THREE.Vector3;
  /** ponto vermelho da mira (só aparece de perto) */
  dot: THREE.Mesh | null;
  /** vidro da lanterna aceso */
  lensGlow: THREE.Mesh | null;
  def: GunDef;
  setAmmo: (n: number) => void;
  dispose: () => void;
}

/** Pente com janelinha à esquerda: as balas aparecem fileira por fileira; o seguidor laranja marca o fim. */
function magVox(rows: number, cap: number, ammo: number, hw: number, zf: number, zb: number, curve: number, shells = false) {
  const { m, box, set } = vox();
  for (let r = 0; r < rows; r++) {
    const y = -r - 1, sh = -Math.floor(r * curve);
    box(-hw, y, zf + sh, hw, y + 1, zb + sh, DARK);
  }
  // janelinha da fileira 2 em diante (as de cima ficam dentro do encaixe)
  const r0 = 2, n = rows - 2 - r0;
  const filled = Math.ceil((ammo / cap) * n);
  for (let r = r0; r < rows - 2; r++) {
    const y = -r - 1, sh = -Math.floor(r * curve), k = r - r0;
    const c = k < filled ? (shells ? SHELL : (r & 1 ? BRASS : BRASS2)) : k === filled ? FOLLOW : WIN;
    for (let z = zf + sh + 1; z < zb + sh - 1; z++) set(-hw - 1, y, z, c);
  }
  const sb = -Math.floor((rows - 1) * curve);
  box(-hw - 1, -rows - 1, zf + sb - 1, hw + 1, -rows, zb + sb + 1, METAL); // fundo
  return m;
}

/** Punho inclinado com ranhuras (comum às armas longas). */
function pistolGrip(b: ReturnType<typeof vox>, POLY: number, z0 = 1, len = 16) {
  const P2 = tone(POLY, 0.72);
  for (let y = -1; y >= -len; y--) {
    const z = z0 + Math.floor(-y / 2.6);
    b.box(-2, y, z, 2, y + 1, z + 7, POLY);
    if ((-y) % 4 === 2) b.box(-2, y, z, 2, y + 1, z + 1, P2); // apoio dos dedos
    if ((-y) % 3 === 0) { b.set(-2, y, z + 3, P2); b.set(1, y, z + 4, P2); } // textura
  }
  const zb = z0 + Math.floor(len / 2.6);
  b.box(-2, -len - 1, zb, 2, -len, zb + 8, tone(POLY, 0.6));
  b.box(-2, -2, z0 + 6, 2, 0, z0 + 10, POLY); // rabo de castor
}

function triggerGroup(b: ReturnType<typeof vox>, POLY: number, zf = -12, zb = -1) {
  b.box(-1, -5, zf, 1, -4, zb, POLY);
  b.box(-1, -4, zf, 1, 0, zf + 1, POLY);
  b.box(-1, -4, -7, 1, -1, -6, STEEL);
}

export function buildGun(def: GunDef, colorIdx = 0, lod = 0): GunModel {
  const C = GUN_COLORS[colorIdx] ?? GUN_COLORS[0];
  const mesh = (v: Vox) => (lod ? meshVox(down(v), 2 * G) : meshVox(v));
  const BODY = reg(C.body, 0.42, 0.12, 1), POLY = reg(C.poly, 0.8, 0);
  const b = vox();
  const { box, cut, paint, oct, cylZ, set } = b;
  const group = new THREE.Group();
  let mag: THREE.Mesh | null = null, slide: THREE.Mesh | null = null, pump: THREE.Mesh | null = null;
  const magHome = new THREE.Vector3();
  const fore = new THREE.Vector3(), lens = new THREE.Vector3(), grip = new THREE.Vector3(0, 0, 4.5 * G);
  let foreHW = 4, foreHH = 7, gripTilt = -0.37;
  let dotPos: THREE.Vector3 | null = null;
  /** vidro da mira: largura, altura, centro x, y, z (em voxels) */
  let glassWin: number[] | null = null;
  let makeMag: ((n: number) => Vox) | null = null;
  let pumpVox: Vox | null = null, slideVox: Vox | null = null;
  // origem = topo do punho (onde a mão direita segura); cano para -Z; +X é a direita
  if (def.id === 'fuzil') {
    oct(-2, 0, -22, 2, 5, 10, BODY, 1);                               // caixa de baixo
    box(-3, -4, -22, 3, 0, -10, BODY); box(-3, -5, -23, 3, -4, -9, BODY); // poço do pente
    triggerGroup(b, POLY);
    pistolGrip(b, POLY);
    oct(-2, 5, -24, 2, 11, 10, BODY, 1);                              // caixa de cima
    paint(1, 6, -12, 2, 9, -3, BLACK);                                // janela de ejeção (direita)
    box(2, 7, 2, 4, 10, 6, BODY); box(2, 7, -1, 3, 11, 2, BODY);      // ferrolho auxiliar, defletor
    box(-3, 2, -9, -2, 5, -6, DARK);                                  // retém do ferrolho (esquerda)
    box(-3, 3, 2, -2, 4, 6, STEEL);                                   // seletor
    set(-3, 2, 8, STEEL); set(-3, 2, -19, STEEL);                     // pinos
    box(-2, 11, 9, 2, 12, 12, DARK); box(-4, 11, 11, 4, 12, 13, DARK); // alavanca de manejo
    box(-2, 11, -66, 2, 12, 9, DARK);                                 // trilho
    for (let z = -66; z < 9; z++) if (((z % 3) + 3) % 3 !== 0 && (z < -17 || z > -1)) box(-2, 12, z, 2, 13, z + 1, DARK);
    oct(-4, 4, -66, 4, 11, -24, BODY, 2);                             // guarda-mão
    for (let k = 0; k < 5; k++) { const z = -63 + k * 8; cut(-4, 7, z, -3, 8, z + 5); paint(-3, 7, z, -2, 8, z + 5, BLACK); }
    for (let k = 0; k < 6; k++) { const z = -62 + k * 6; paint(-2, 4, z, 2, 5, z + 3, BLACK); }
    box(-1, 7, -86, 1, 9, -66, METAL);                                // cano
    box(-2, 6, -70, 2, 10, -66, DARK);                                // bloco de gases
    oct(-2, 6, -94, 2, 10, -86, DARK, 1);                             // quebra-chama
    paint(-2, 7, -92, -1, 9, -89, BLACK); paint(1, 7, -92, 2, 9, -89, BLACK);
    box(-2, 13, -64, 2, 15, -60, DARK); box(-2, 13, 4, 2, 15, 8, DARK); // miras de ferro rebatidas
    cylZ(0, 8, 2.05, 10, 40, DARK); cylZ(0, 8, 2.6, 10, 12, DARK);    // tubo da coronha
    for (let z = 24; z < 46; z++) {
      const yb = Math.round(5 - (z - 24) * 0.36);
      box(-3, yb, z, 3, 12, z + 1, POLY);
      if (z >= 29 && z < 42) cut(-3, yb + 2, z, 3, 5, z + 1);         // vão (fica só a moldura)
    }
    box(-2, 2, 24, 2, 4, 32, DARK);                                    // trava
    box(-3, -5, 45, 3, 12, 48, BLACK);                                 // soleira de borracha
    // lanterna do lado esquerdo
    cylZ(-6, 8, 2.05, -58, -46, DARK); cylZ(-6, 8, 2.5, -61, -57, DARK); cylZ(-6, 8, 1.6, -62, -61, LENS);
    box(-5, 6, -52, -4, 10, -49, DARK); box(-7, 10, -48, -5, 11, -46, STEEL);
    lens.set(-6 * G, 8 * G, -62 * G);
    // mira holográfica
    box(-4, 13, -16, 4, 15, -2, DARK);
    box(-4, 15, -16, -3, 22, -4, DARK); box(3, 15, -16, 4, 22, -4, DARK); box(-4, 22, -16, 4, 23, -4, DARK);
    box(-4, 15, -4, 4, 16, -2, DARK); set(-2, 14, -2, STEEL); set(1, 14, -2, STEEL);
    paint(-4, 15, -16, -3, 22, -15, tone(DARK, 1.5)); paint(3, 15, -16, 4, 22, -15, tone(DARK, 1.5));
    dotPos = new THREE.Vector3(0, 19 * G, -15.5 * G);
    glassWin = [6, 7, 0, 18.5, -15.8];
    fore.set(0, 4 * G, -46 * G); foreHW = 4; foreHH = 7;
    magHome.set(0, -3 * G, -17 * G);
    makeMag = (n) => magVox(26, def.mag, n, 2, -4, 5, 1 / 3);
  } else if (def.id === 'smg') {
    oct(-2, 0, -26, 2, 10, 8, BODY, 1);
    box(-3, -4, -20, 3, 0, -10, BODY); box(-3, -5, -21, 3, -4, -9, BODY);
    triggerGroup(b, POLY, -11);
    pistolGrip(b, POLY);
    paint(1, 5, -14, 2, 8, -6, BLACK);
    box(-3, 6, -22, -2, 8, -12, DARK); box(-4, 6, -24, -2, 7, -22, STEEL); // alavanca de manejo (esquerda)
    box(-3, 3, 1, -2, 4, 5, STEEL);
    box(-2, 10, -24, 2, 11, 7, DARK);
    for (let z = -24; z < 7; z++) if (((z % 3) + 3) % 3 !== 0 && (z < -12 || z > -2)) box(-2, 11, z, 2, 12, z + 1, DARK);
    oct(-3, 2, -46, 3, 10, -26, POLY, 1);
    for (let k = 0; k < 3; k++) { const z = -44 + k * 6; cut(-3, 5, z, -2, 7, z + 4); paint(-2, 5, z, -1, 7, z + 4, BLACK); }
    box(-1, 5, -54, 1, 7, -46, METAL);
    oct(-2, 4, -58, 2, 8, -54, DARK, 1);
    cylZ(-5, 6, 1.6, -44, -34, DARK); cylZ(-5, 6, 2.05, -46, -43, DARK); cylZ(-5, 6, 1.3, -47, -46, LENS);
    lens.set(-5 * G, 6 * G, -47 * G);
    // coronha dobrável de arame
    box(-2, 6, 8, -1, 8, 31, METAL); box(1, 6, 8, 2, 8, 31, METAL); box(-2, 0, 18, 2, 2, 31, METAL);
    box(-3, -2, 30, 3, 10, 33, BLACK);
    // ponto vermelho compacto
    box(-3, 12, -12, 3, 14, -2, DARK);
    box(-3, 14, -12, -2, 19, -6, DARK); box(2, 14, -12, 3, 19, -6, DARK); box(-3, 19, -12, 3, 20, -6, DARK);
    dotPos = new THREE.Vector3(0, 16.5 * G, -11.5 * G);
    glassWin = [4, 5, 0, 16.5, -11.8];
    fore.set(0, 2 * G, -36 * G); foreHW = 3; foreHH = 8;
    magHome.set(0, -3 * G, -15 * G);
    makeMag = (n) => magVox(24, def.mag, n, 2, -3, 3, 0);
  } else if (def.id === 'escopeta') {
    oct(-2, 0, -20, 2, 12, 8, BODY, 1);
    triggerGroup(b, POLY, -11);
    pistolGrip(b, POLY);
    paint(1, 6, -14, 2, 10, -5, BLACK);
    cylZ(0, 9, 2.05, -92, -20, METAL);                                // cano
    box(-1, 11, -90, 1, 12, -20, DARK);                               // fita ventilada
    for (let z = -88; z < -22; z += 5) paint(-1, 11, z, 1, 12, z + 2, BLACK);
    box(-1, 12, -91, 1, 13, -90, BEAD);
    cylZ(0, 4, 1.8, -80, -20, DARK); cylZ(0, 4, 2.05, -82, -80, DARK); // tubo do carregador
    box(-3, 2, -74, 3, 11, -71, DARK);                                // braçadeira
    cylZ(-5, 7, 1.6, -76, -68, DARK); cylZ(-5, 7, 2.05, -78, -75, DARK); cylZ(-5, 7, 1.3, -79, -78, LENS);
    lens.set(-5 * G, 7 * G, -79 * G);
    for (let z = 8; z < 49; z++) {
      const t = (z - 8) / 41, hw = z < 20 ? 2 : 3; // fino perto da caixa, mais largo na soleira
      box(-hw, Math.round(4 - t * 12), z, hw, Math.round(11 - t * 2.5), z + 1, POLY);
    }
    box(-3, -9, 48, 3, 9, 51, BLACK);
    // a bomba (desliza)
    const p = vox();
    p.oct(-4, 1, -62, 4, 8, -40, POLY, 1);
    for (let z = -61; z < -41; z += 3) p.paint(-4, 2, z, 4, 8, z + 1, tone(POLY, 0.65));
    pumpVox = p.m;
    fore.set(0, 1 * G, -51 * G); foreHW = 4; foreHH = 7;
  } else if (def.id === 'precisao') {
    cylZ(0, 8, 2.6, -26, 10, BODY);                                   // caixa da culatra
    cylZ(0, 8, 2.0, 10, 14, STEEL);                                   // traseira do ferrolho
    cylZ(0, 8, 1.6, -108, -26, METAL);                                // cano
    oct(-3, 5, -116, 3, 11, -108, DARK, 1);                           // freio de boca
    for (const z of [-114, -111]) { paint(-3, 6, z, -2, 10, z + 2, BLACK); paint(2, 6, z, 3, 10, z + 2, BLACK); }
    oct(-3, 1, -58, 3, 7, -26, POLY, 1);                              // telha
    box(-3, 1, -26, 3, 6, 12, POLY);                                  // berço
    pistolGrip(b, POLY, 2);
    triggerGroup(b, POLY, -10, 1);
    for (let z = 12; z < 50; z++) { const yb = Math.round(1 - (z - 12) * 0.3); box(-3, yb, z, 3, 10, z + 1, POLY); }
    box(-3, 10, 20, 3, 12, 42, POLY);                                 // apoio do rosto
    cut(-3, 2, 24, 3, 6, 38); box(-2, 2, 24, 2, 6, 38, DARK);
    box(-3, -11, 49, 3, 12, 52, BLACK);
    // luneta
    box(-3, 10, -20, 3, 14, -17, DARK); box(-3, 10, 0, 3, 14, 3, DARK);
    cylZ(0, 16, 2.6, -32, 8, DARK); cylZ(0, 16, 3.6, -40, -32, DARK); cylZ(0, 16, 3.3, 8, 15, DARK);
    cylZ(0, 16, 3.0, -41, -40, GLASSB); cylZ(0, 16, 2.6, 15, 16, GLASSB);
    box(-2, 19, -14, 2, 22, -10, DARK); box(3, 14, -14, 6, 18, -10, DARK);
    // ferrolho (direita)
    box(2, 6, 4, 7, 8, 6, STEEL); box(6, 4, 3, 9, 7, 7, STEEL);
    // bipé dobrado
    box(-2, -1, -56, -1, 1, -36, STEEL); box(1, -1, -56, 2, 1, -36, STEEL);
    cylZ(-6, 4, 1.6, -54, -44, DARK); cylZ(-6, 4, 2.05, -56, -53, DARK); cylZ(-6, 4, 1.3, -57, -56, LENS);
    lens.set(-6 * G, 4 * G, -57 * G);
    box(-3, -2, -18, 3, 1, -6, POLY);
    fore.set(0, 1 * G, -40 * G); foreHW = 3; foreHH = 6;
    magHome.set(0, -1 * G, -12 * G);
    makeMag = (n) => magVox(9, def.mag, n, 2, -5, 5, 0);
  } else { // pistola
    box(-2, -2, -17, 2, 3, 3, POLY);                                  // armação
    box(-2, -6, -16, 2, -2, -7, DARK); box(-2, -6, -17, 2, -2, -16, LENS); // lanterna embaixo
    box(-1, -6, -8, 1, -5, -1, POLY); box(-1, -5, -8, 1, -2, -7, POLY); // guarda-mato
    box(0, -5, -5, 1, -2, -4, DARK);                                  // gatilho
    for (let y = -2; y >= -19; y--) {
      const z = -1 + Math.floor((-y - 2) / 4.5);
      box(-2, y, z, 2, y + 1, z + 7, POLY);
      if ((-y) % 2 === 0) { set(-2, y, z + 2 + ((-y) % 4 === 0 ? 1 : 0), tone(POLY, 0.7)); set(1, y, z + 3, tone(POLY, 0.7)); }
    }
    // fresta no lado esquerdo do punho: a janelinha do pente aparece por ela
    for (let r = 2; r < 15; r++) { const sh = -Math.floor(r * -0.22); cut(-2, -r - 3, sh, -1, -r - 2, sh + 3); }
    box(-2, -2, 3, 2, 0, 6, POLY);
    lens.set(0, -4 * G, -17 * G);
    // ferrolho (anda para trás no tiro; trava atrás quando acaba)
    const s = vox();
    s.box(-2, 3, -18, 2, 9, 4, BODY);
    s.cut(-2, 8, -18, -1, 9, 4); s.cut(1, 8, -18, 2, 9, 4);
    for (let z = -1; z < 4; z += 2) s.paint(-2, 4, z, 2, 8, z + 1, DARK);
    s.paint(-1, 8, -10, 1, 9, -3, STEEL);
    s.box(-2, 9, 1, -1, 10, 3, DARK); s.box(1, 9, 1, 2, 10, 3, DARK);
    s.box(-1, 9, -17, 1, 10, -16, TRIT);
    s.set(-2, 9, 2, TRIT); s.set(1, 9, 2, TRIT);
    slideVox = s.m;
    fore.set(-5 * G, -8 * G, 5 * G); foreHW = 5; foreHH = 12; // mão de apoio por fora da mão direita
    grip.set(0, -1 * G, 2.5 * G); gripTilt = -0.22;
    magHome.set(0, -2 * G, 2 * G);
    makeMag = (n) => magVox(17, def.mag, n, 1, -3, 2, -0.22);
  }
  const body = new THREE.Mesh(mesh(b.m), gunMat);
  body.castShadow = true;
  group.add(body);
  if (slideVox) { slide = new THREE.Mesh(mesh(slideVox), gunMat); slide.castShadow = true; group.add(slide); }
  if (pumpVox) { pump = new THREE.Mesh(mesh(pumpVox), gunMat); pump.castShadow = true; group.add(pump); }
  let dot: THREE.Mesh | null = null, lensGlow: THREE.Mesh | null = null;
  if (glassWin && !lod) {
    // vidro tratado da mira (puxa para o verde-azulado e reflete o céu)
    const gw = new THREE.Mesh(new THREE.BoxGeometry(glassWin[0] * G, glassWin[1] * G, 0.15 * G), sightGlassMat);
    gw.position.set(glassWin[2] * G, glassWin[3] * G, glassWin[4] * G);
    gw.renderOrder = 2;
    group.add(gw);
  }
  if (dotPos && !lod) {
    const ring = def.id === 'fuzil', sz = (ring ? 3.6 : 1.6) * G;
    dot = new THREE.Mesh(new THREE.PlaneGeometry(sz, sz), ring ? reticleRing : reticleDot);
    dot.renderOrder = 3;
    dot.position.copy(dotPos);
    dot.visible = false; // só a primeira pessoa liga, olhando pela mira
    group.add(dot);
  }
  if (!lod) {
    // vidro da lanterna aceso (só com a lanterna ligada)
    const lr = (def.id === 'pistola' ? 3.6 : def.id === 'fuzil' ? 2.9 : 2.3) * G;
    lensGlow = new THREE.Mesh(new THREE.BoxGeometry(lr, lr, 0.3 * G), glowMat);
    lensGlow.position.copy(lens).add(new THREE.Vector3(0, 0, -0.2 * G));
    lensGlow.visible = false;
    group.add(lensGlow);
  }
  let tubeMesh: THREE.Mesh | null = null;
  const setAmmo = (n: number) => {
    if (makeMag) {
      const g = mesh(makeMag(n));
      if (mag) { mag.geometry.dispose(); mag.geometry = g; }
      else { mag = new THREE.Mesh(g, gunMat); mag.position.copy(magHome); mag.castShadow = true; group.add(mag); }
    }
    if (def.id === 'escopeta') {
      // cartuchos no tubo (janelinha do lado esquerdo)
      const t = vox();
      for (let i = 0; i < def.mag; i++) {
        const z = -22 - i * 3;
        t.box(-3, 3, z - 2, -2, 5, z, i < n ? SHELL : WIN);
        t.box(-3, 3, z, -2, 5, z + 1, i < n ? BRASS : WIN);
      }
      const g = mesh(t.m);
      if (tubeMesh) { tubeMesh.geometry.dispose(); tubeMesh.geometry = g; }
      else { tubeMesh = new THREE.Mesh(g, gunMat); group.add(tubeMesh); }
    }
    if (slide) slide.position.z = n > 0 ? 0 : 8 * G;
  };
  setAmmo(def.mag);
  const my = def.id === 'pistola' ? 6 : def.id === 'escopeta' ? 9 : def.id === 'smg' ? 6 : 8;
  const muzzle = new THREE.Vector3(0, my * G, def.muzzle * G);
  return {
    group, body, mag, magHome, slide, pump, muzzle, fore, foreHW, foreHH, grip, gripTilt, lens, lensGlow, dot, def,
    setAmmo,
    dispose: () => {
      group.traverse((o) => {
        const ms = o as THREE.Mesh;
        if (ms.geometry) ms.geometry.dispose();
      });
    },
  } as GunModel;
}

// ---------------- mãos e mangas (primeira pessoa) ----------------
/** Tira as quinas (voxel exposto em três eixos): pontas de dedo e juntas ficam redondas. */
function rounded(v: Vox): Vox {
  const out: Vox = new Map(v);
  for (const [k] of v) {
    const [x, y, z] = UK(k);
    const ex = !v.has(K(x + 1, y, z)) || !v.has(K(x - 1, y, z));
    const ey = !v.has(K(x, y + 1, z)) || !v.has(K(x, y - 1, z));
    const ez = !v.has(K(x, y, z + 1)) || !v.has(K(x, y, z - 1));
    if (ex && ey && ez) out.delete(k);
  }
  return out;
}
/** luva marrom-coiote (contrasta com a arma preta, como as de verdade) */
export const GLOVE = 0x6a5a45;
reg(GLOVE, 0.9, 0);

/** Mão direita fechada no punho (eixo do punho = -Y; o punho ocupa x∈[-2,2), z∈[-4,4)). */
export function buildHandR(glove = GLOVE) {
  const { m, box } = vox();
  const GL = glove, GD = tone(glove, 0.72), ST = tone(glove, 0.55), GH = tone(glove, 1.18);
  box(-2, -14, 3, 5, 0, 7, GL);                 // palma atrás do punho
  box(2, -14, -4, 6, 1, 7, GL);                 // lado de fora da mão (direita)
  box(5, -13, -5, 7, -3, -1, GD);               // nós dos dedos
  box(6, -12, 0, 7, -4, 5, GH);                 // protetor das costas da mão
  const bands: [number, number][] = [[-7, -4], [-10, -7], [-13, -10]];
  for (const [y0, y1] of bands) {
    box(-3, y0, -7, 6, y1, -3, GL);             // dedos na frente do punho
    box(-5, y0, -6, -2, y1, -1, GL);            // pontas do lado esquerdo
    box(-3, y0, -7, 6, y0 + 1, -6, GD);         // vinco entre os dedos
    box(-5, y0, -6, -4, y0 + 1, -1, GD);
  }
  box(1, 0, -11, 4, 2, -3, GL);                 // indicador ao longo da arma
  box(-1, 0, -12, 1, 2, -10, GL);               // ponta no gatilho
  box(-5, -3, 1, -2, 0, 6, GL);                 // base do polegar (esquerda)
  box(-5, -1, -6, -2, 2, 1, GL);                // polegar
  box(-5, 1, -6, -4, 2, -3, GH);
  box(-1, -1, 3, 4, 1, 7, GL);                  // dorso sobre o rabo de castor
  box(-1, -16, 6, 6, -6, 11, GL);               // pulso
  box(-1, -16, 9, 6, -6, 11, ST);               // velcro
  return { geo: meshVox(rounded(m)), wrist: new THREE.Vector3(2.5 * G, -11 * G, 10 * G) };
}

/** Mão esquerda segurando o guarda-mão por baixo (guarda-mão: x∈[-hw,hw), y∈[0,hh), eixo Z). */
export function buildHandL(hw: number, hh: number, glove = GLOVE) {
  const { m, box } = vox();
  const GL = glove, GD = tone(glove, 0.72), ST = tone(glove, 0.55), GH = tone(glove, 1.18);
  const mid = Math.round(hh * 0.45), top = Math.round(hh * 0.68);
  box(-hw - 1, -3, -6, hw, 0, 6, GL);           // palma embaixo
  box(-hw - 4, -3, -6, -hw, mid, 6, GL);        // costas da mão (lado esquerdo)
  box(-hw - 5, -1, -4, -hw - 4, mid - 1, 3, GH); // protetor
  for (let k = 0; k < 4; k++) {
    const z0 = -6 + k * 3;
    box(hw, -2, z0, hw + 3, top, z0 + 3, GL);   // dedos subindo pelo lado direito
    box(hw, -2, z0, hw + 3, top, z0 + 1, GD);
  }
  box(-hw - 3, mid, -12, -hw, mid + 3, -2, GL);  // polegar para a frente
  box(-hw - 3, mid + 2, -12, -hw - 2, mid + 3, -8, GH);
  box(-hw - 5, -5, 4, -hw + 2, 1, 10, GL);      // pulso
  box(-hw - 5, -5, 8, -hw + 2, 1, 10, ST);
  return { geo: meshVox(rounded(m)), wrist: new THREE.Vector3((-hw - 1.5) * G, -2 * G, 9 * G) };
}

function hash3(x: number, y: number, z: number, s: number) {
  let h = Math.imul(x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177, 1597334677);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smoothNoise(x: number, y: number, z: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  let r = 0;
  for (let k = 0; k < 8; k++) {
    const a = k & 1, bb = (k >> 1) & 1, c = (k >> 2) & 1;
    r += hash3(xi + a, yi + bb, zi + c, s) * (a ? u : 1 - u) * (bb ? v : 1 - v) * (c ? w : 1 - w);
  }
  return r;
}

/** Manga do antebraço (origem no pulso, +Y até o cotovelo). `wound` 0..1 = quanto sangue. */
export function buildSleeve(look: Look, wound: number, seed: number, glove = GLOVE) {
  const { m, set } = vox();
  const L = 44;
  const cuff = tone(look.top, 0.62);
  const blood = wound > 0.02;
  for (let y = 0; y < L; y++) {
    const t = y / L;
    const rx = 4.1 + t * 2.4, rz = 4.5 + t * 2.5;
    for (let z = -8; z < 8; z++) for (let x = -8; x < 8; x++) {
      const ex = (x + 0.5) / rx, ez = (z + 0.5) / rz;
      if (ex * ex + ez * ez > 1) continue;
      let c: number;
      if (y < 3) c = glove;
      else if (y < 6) c = cuff;
      else {
        let k = 1;
        if (look.camo === 2) k = hash3(Math.floor(x / 2), Math.floor(y / 2), Math.floor(z / 2), 3) < 0.36 ? 0.55 : hash3(Math.floor(x / 2), Math.floor(y / 2), Math.floor(z / 2), 4) > 0.66 ? 1.3 : 1;
        else if (look.camo > 0) { const v = smoothNoise(x * 0.16, y * 0.1, z * 0.16, look.camo) * 0.7 + smoothNoise(x * 0.4, y * 0.4, z * 0.4, 9) * 0.3; k = v < 0.38 ? 0.55 : v > 0.62 ? 1.32 : 1; }
        const fold = (y % 9 === 0 || y === L - 1) ? 0.82 : 1;  // dobrinhas do tecido
        c = tone(look.top, k * fold * (0.96 + hash3(x, y, z, 1) * 0.08));
        if (look.camo === 3) { const g = Math.round((((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255)) / 3); c = (g << 16) | (g << 8) | g; }
        if (blood) {
          const bn = smoothNoise(x * 0.35 + seed, y * 0.22, z * 0.35, 77);
          if (bn > 1 - wound * 0.9) c = bn > 1 - wound * 0.45 ? BLOOD2 : BLOOD;
        }
      }
      set(x, y, z, c);
    }
  }
  return meshVox(m);
}

/** Granada (modelinho). */
export function buildGrenade() {
  const { m, box } = vox();
  box(-2, -2, -2, 2, 3, 2, 0x3d4630); box(-1, -3, -1, 1, 4, 1, 0x3d4630);
  box(-1, 3, -1, 1, 5, 1, STEEL); box(1, 2, -1, 2, 5, 0, STEEL);
  for (const y of [-1, 1]) box(-2, y, -2, 2, y + 1, 2, 0x2c3324);
  return meshVox(m, 0.06);
}

/** Estojo de bala (para cair da arma). */
export const BRASS_LIN = new THREE.Color(BRASS);
