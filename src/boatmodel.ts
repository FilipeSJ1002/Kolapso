// Barcos de voxel fino. Cargueiro e balsa: 4 voxels finos por voxel do mundo; veleiro, pesqueiro e lancha: 8
// (como os carros). O casco é uma chapa oca: tinta de fundo, faixa da linha d'água, costado e convés por fora e,
// por dentro, o primer escuro que aparece quando abre um rombo. Proa afinada (com bulbo no cargueiro), popa de
// espelho, borda falsa e balaustradas; superestrutura com fileiras de janelas (algumas acendem à noite), luzes de
// navegação (vermelha a bombordo, verde a boreste, branca no mastro) e o nome pintado no costado.
// Cada cor da paleta diz também em que material do mundo ela vira (cacos, destroço no fundo) e quanto aguenta.
import { M, S_METAL, S_GLASS, S_STONE, S_WOOD, S_LEAF, S_SAND, hash3 } from './materials';
import { pe, type VModel, type PalE } from './vehmodel';

export type BoatKind = 'cargo' | 'ferry' | 'sail' | 'fish' | 'speed' | 'tour' | 'barge';

/** luz de navegação (voxels finos do modelo): cor e força do brilho na neblina à noite */
export interface BoatLight { x: number; y: number; z: number; c: number; k: number }

export interface BoatModel {
  m: VModel;
  /** voxels finos por voxel do mundo */
  F: number;
  /** comprimento, altura e boca (voxels do mundo) e a linha d'água (a partir do fundo da grade) */
  L: number; H: number; W: number; wl: number;
  /** material do mundo e resistência (0..1) de cada cor da paleta */
  wm: Uint8Array; hard: Float32Array;
  lights: BoatLight[];
}

class Kit {
  nx: number; ny: number; nz: number;
  vox: Uint8Array; shade: Uint8Array;
  pal: PalE[] = [pe(0, 1)]; wm: number[] = [0]; hd: number[] = [0];
  lights: BoatLight[] = [];
  constructor(public L: number, public H: number, public W: number, public F: number, public wl: number) {
    this.nx = L * F; this.ny = H * F; this.nz = W * F;
    this.vox = new Uint8Array(this.nx * this.ny * this.nz);
    this.shade = new Uint8Array(this.vox.length);
  }
  /** cor da paleta: cor, aspereza, metal, emissão, material do mundo, resistência, som, vidro */
  c(col: number, r: number, m: number, e: number, w: number, hard: number, s = S_METAL, glass = false) {
    if (this.pal.length >= 32) throw new Error('paleta do barco cheia');
    this.pal.push(pe(col, r, m, e, glass, s)); this.wm.push(w); this.hd.push(hard);
    return this.pal.length - 1;
  }
  ok(x: number, y: number, z: number) { return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz; }
  i(x: number, y: number, z: number) { return x + this.nx * (z + this.nz * y); }
  get(x: number, y: number, z: number) { return this.ok(x, y, z) ? this.vox[this.i(x, y, z)] : 0; }
  set(x: number, y: number, z: number, c: number) { if (this.ok(x, y, z)) this.vox[this.i(x, y, z)] = c; }
  put(x: number, y: number, z: number, c: number) { if (this.ok(x, y, z) && !this.vox[this.i(x, y, z)]) this.vox[this.i(x, y, z)] = c; }
  /** sujeira (1..127) ou queimado (128..255); só aumenta */
  dirt(x: number, y: number, z: number, v: number) {
    if (!this.ok(x, y, z)) return;
    const i = this.i(x, y, z);
    if (this.vox[i]) this.shade[i] = Math.max(this.shade[i], Math.min(127, Math.round(v)));
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number, only = false) {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (only) this.put(x, y, z, c); else this.set(x, y, z, c);
    }
  }
  /** cilindro de raio r entre dois pontos (centros contínuos), pontas arredondadas */
  tube(a: number[], b: number[], r: number, c: number, only = false) {
    const [ax, ay, az] = a, [bx, by, bz] = b;
    const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dy * dy + dz * dz || 1;
    for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.ceil(Math.max(ay, by) + r); y++)
      for (let z = Math.floor(Math.min(az, bz) - r); z <= Math.ceil(Math.max(az, bz) + r); z++)
        for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.ceil(Math.max(ax, bx) + r); x++) {
          const px = x + .5 - ax, py = y + .5 - ay, pz = z + .5 - az;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / L2));
          const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t;
          if (qx * qx + qy * qy + qz * qz <= r * r) { if (only) this.put(x, y, z, c); else this.set(x, y, z, c); }
        }
  }
  /** cilindro de pontas retas no eixo ax (0 = x, 1 = y, 2 = z), de a0 a a1; (p, q) = centro nos outros dois eixos, em ordem */
  cyl(ax: 0 | 1 | 2, a0: number, a1: number, p: number, q: number, r: number, c: number, only = false) {
    for (let a = a0; a <= a1; a++)
      for (let u = Math.floor(p - r); u <= Math.ceil(p + r); u++)
        for (let v = Math.floor(q - r); v <= Math.ceil(q + r); v++) {
          if (Math.hypot(u + .5 - p, v + .5 - q) > r) continue;
          const x = ax === 0 ? a : u, y = ax === 1 ? a : ax === 0 ? u : v, z = ax === 2 ? a : v;
          if (only) this.put(x, y, z, c); else this.set(x, y, z, c);
        }
  }
  /** fio de 1 voxel (estais, cabos) */
  line(a: number[], b: number[], c: number) {
    const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2]))) + 1;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      this.put(Math.floor(a[0] + (b[0] - a[0]) * t), Math.floor(a[1] + (b[1] - a[1]) * t), Math.floor(a[2] + (b[2] - a[2]) * t), c);
    }
  }
  ell(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, c: number, only = false) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++)
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          if (((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 + ((z + .5 - cz) / rz) ** 2 > 1) continue;
          if (only) this.put(x, y, z, c); else this.set(x, y, z, c);
        }
  }
  light(x: number, y: number, z: number, c: number, k: number) { this.lights.push({ x, y, z, c, k }); }
  done(): BoatModel {
    let n = 0;
    for (let i = 0; i < this.vox.length; i++) if (this.vox[i]) n++;
    const m: VModel = { kind: 'boat', nx: this.nx, ny: this.ny, nz: this.nz, vox: this.vox, shade: this.shade, pal: this.pal, count: n, wheels: [], floorY: 0 };
    return { m, F: this.F, L: this.L, H: this.H, W: this.W, wl: this.wl, wm: Uint8Array.from(this.wm), hard: Float32Array.from(this.hd), lights: this.lights };
  }
}

/** ruído suave 2D (0..1) */
function vn(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const a = hash3(xi, yi, 0, s), b = hash3(xi + 1, yi, 0, s), c = hash3(xi, yi + 1, 0, s), d = hash3(xi + 1, yi + 1, 0, s);
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

// ---------- casco ----------
interface HullSpec {
  x0: number; L: number;          // começo (popa) e comprimento
  zc: number; B: number;          // linha de centro e boca
  y0: number; D: number;          // quilha e pontal (altura do convés a meia-nau)
  bow: number; stern: number; sternW: number;   // afinamento da proa e da popa (frações) e largura do espelho
  sheer: number; fc?: [number, number];         // tosamento (o convés sobe na proa) e castelo de proa [de t, altura]
  vee: number; bilge: number; flare: number;    // fundo em V (0..1), raio do bojo, abertura da proa
  forefoot: number; sternRise: number;          // quanto a quilha sobe na proa e na popa (frações do pontal)
  T: number;                                    // espessura da chapa
  bulb?: [number, number, number];              // bulbo de proa (raios)
}
interface HullInfo {
  /** y do convés em cada x (-1: sem casco) */
  yt: Int16Array;
  /** anel da beirada do convés (x + nx·z): 1 = coluna de fora, 2 = a de dentro, 3 = miolo */
  ring: Uint8Array;
}

/** Casco oco. paint(x, y, z, camada (1 = de fora), é o convés, y do convés) devolve a cor de cada voxel da chapa. */
function hull(k: Kit, s: HullSpec, paint: (x: number, y: number, z: number, lay: number, deck: boolean, yt: number) => number): HullInfo {
  const { nx, ny, nz } = k, SL = nx * nz, N = SL * ny;
  const ins = new Uint8Array(N);
  const yt = new Int16Array(nx).fill(-1);
  for (let xi = 0; xi < s.L; xi++) {
    const x = s.x0 + xi;
    if (x < 0 || x >= nx) continue;
    const t = (xi + 0.5) / s.L;
    let pw = 1, bw = 0;
    if (t > 1 - s.bow) { bw = (t - (1 - s.bow)) / s.bow; pw = Math.pow(Math.max(0, 1 - Math.pow(bw, 1.9)), 0.6); }
    else if (t < s.stern) { const u = 1 - t / s.stern; pw = 1 - (1 - s.sternW) * u * u; }
    const top = s.y0 + s.D + s.sheer * Math.max(0, (t - 0.6) / 0.4) ** 2 + (s.fc && t >= s.fc[0] ? s.fc[1] : 0);
    let keel = s.y0;
    const ff = s.bow * 0.8, sr = s.stern * 1.8;
    if (t > 1 - ff) keel += s.D * s.forefoot * ((t - (1 - ff)) / ff) ** 2;
    if (t < sr) keel += s.D * s.sternRise * (1 - t / sr) ** 1.5;
    const hb = (s.B / 2) * pw;
    const ytop = Math.min(ny - 1, Math.round(top) - 1);
    yt[x] = ytop;
    const vv = Math.min(1, s.vee + bw * 0.7);
    for (let y = Math.max(0, Math.floor(keel)); y <= ytop; y++) {
      const h = y + 0.5 - s.y0, u = Math.min(1, h / s.D);
      const rb = Math.min(s.bilge, hb);
      const wr = h < rb ? hb - rb + Math.sqrt(Math.max(0, rb * rb - (rb - h) * (rb - h))) : hb;
      const wv = hb * Math.min(1, Math.pow(Math.max(0, h) / (s.D * 0.8), 0.8));
      const w = (wr + (wv - wr) * vv) * (1 - s.flare * bw * (1 - u));
      if (w < 0.35) continue;
      const za = Math.max(0, Math.ceil(s.zc - w - 0.5)), zb = Math.min(nz - 1, Math.floor(s.zc + w - 0.5));
      for (let z = za; z <= zb; z++) ins[x + nx * z + SL * y] = 1;
    }
  }
  if (s.bulb) {
    const [rx, ry, rz] = s.bulb;
    const cx = s.x0 + s.L - rx * 0.85, cy = s.y0 + ry * 1.15;
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(ny - 1, Math.ceil(cy + ry)); y++)
      for (let z = Math.max(0, Math.floor(s.zc - rz)); z <= Math.min(nz - 1, Math.ceil(s.zc + rz)); z++)
        for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(nx - 1, s.x0 + s.L - 1); x++)
          if (((x + .5 - cx) / rx) ** 2 + ((y + .5 - cy) / ry) ** 2 + ((z + .5 - s.zc) / rz) ** 2 <= 1) ins[x + nx * z + SL * y] = 1;
  }
  // camadas da chapa: 1 = encosta no lado de fora, 2 = encosta na 1, ...
  const lay = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (ins[i]) lay[i] = 255;
  for (let p = 1; p <= s.T; p++) {
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const i = x + nx * z + SL * y;
      if (lay[i] !== 255) continue;
      let edge: boolean;
      if (p === 1) edge = x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1 ||
        !ins[i - 1] || !ins[i + 1] || !ins[i - nx] || !ins[i + nx] || !ins[i - SL] || !ins[i + SL];
      else {
        const q = p - 1;
        edge = lay[i - 1] === q || lay[i + 1] === q || lay[i - nx] === q || lay[i + nx] === q || lay[i - SL] === q || lay[i + SL] === q;
      }
      if (edge) lay[i] = p;
    }
  }
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = x + nx * z + SL * y, l = lay[i];
    if (!l || l === 255) continue;
    const up = y + 1 < ny ? ins[i + SL] : 0;
    const deck = !up && x > 0 && x < nx - 1 && z > 0 && z < nz - 1 && !!ins[i - 1] && !!ins[i + 1] && !!ins[i - nx] && !!ins[i + nx];
    k.vox[i] = paint(x, y, z, l, deck, yt[x]);
  }
  // anel da beirada do convés (para borda falsa e balaustrada)
  const fp = new Uint8Array(SL), ring = new Uint8Array(SL);
  for (let x = 0; x < nx; x++) if (yt[x] >= 0) for (let z = 0; z < nz; z++) if (ins[x + nx * z + SL * yt[x]]) fp[x + nx * z] = 1;
  const on = (x: number, z: number) => x >= 0 && z >= 0 && x < nx && z < nz && fp[x + nx * z] === 1;
  for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
    if (!fp[x + nx * z]) continue;
    ring[x + nx * z] = !on(x - 1, z) || !on(x + 1, z) || !on(x, z - 1) || !on(x, z + 1) ? 1 : 3;
  }
  const r1 = (x: number, z: number) => x >= 0 && z >= 0 && x < nx && z < nz && ring[x + nx * z] === 1;
  const second: number[] = [];
  for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
    if (ring[x + nx * z] !== 3 || !(r1(x - 1, z) || r1(x + 1, z) || r1(x, z - 1) || r1(x, z + 1))) continue;
    // encostada na diagonal no lado de fora (degrau da proa): conta como coluna de fora (senão a cor de dentro aparece)
    const diag = !on(x - 1, z - 1) || !on(x + 1, z - 1) || !on(x - 1, z + 1) || !on(x + 1, z + 1);
    second.push(x + nx * z, diag ? 1 : 2);
  }
  for (let i = 0; i < second.length; i += 2) ring[second[i]] = second[i + 1];
  return { yt, ring };
}

/** borda falsa: parede de h na beirada do convés (thick colunas); c por fora, ci por dentro, cap no topo */
function bulwark(k: Kit, info: HullInfo, xa: number, xb: number, h: number, c: number, ci: number, cap: number, thick = 2) {
  for (let x = Math.max(0, xa); x <= Math.min(k.nx - 1, xb); x++) {
    const y0 = info.yt[x];
    if (y0 < 0) continue;
    for (let z = 0; z < k.nz; z++) {
      const d = info.ring[x + k.nx * z];
      if (!d || d > thick) continue;
      for (let y = y0 + 1; y <= y0 + h; y++) k.set(x, y, z, y === y0 + h ? cap : d === 1 ? c : ci);
    }
  }
}

/** balaustrada: corrimão e travessa no meio, colunas a cada `every` */
function rail(k: Kit, info: HullInfo, xa: number, xb: number, h: number, c: number, every: number) {
  for (let x = Math.max(0, xa); x <= Math.min(k.nx - 1, xb); x++) {
    const y0 = info.yt[x];
    if (y0 < 0) continue;
    for (let z = 0; z < k.nz; z++) {
      if (info.ring[x + k.nx * z] !== 1) continue;
      k.put(x, y0 + h, z, c);
      k.put(x, y0 + Math.ceil(h / 2), z, c);
      if ((x + z) % every === 0) for (let y = y0 + 1; y < y0 + h; y++) k.put(x, y, z, c);
    }
  }
}

/** z do voxel de fora do costado em (x, y), olhando do lado (−1 = bombordo, +1 = boreste) */
function skinZ(k: Kit, x: number, y: number, side: number) {
  if (x < 0 || y < 0 || x >= k.nx || y >= k.ny) return -1;
  if (side < 0) { for (let z = 0; z < k.nz; z++) if (k.vox[k.i(x, y, z)]) return z; }
  else for (let z = k.nz - 1; z >= 0; z--) if (k.vox[k.i(x, y, z)]) return z;
  return -1;
}
function skin(k: Kit, x: number, y: number, side: number, c: number, allow: number[]) {
  const z = skinZ(k, x, y, side);
  if (z >= 0 && allow.includes(k.vox[k.i(x, y, z)])) k.vox[k.i(x, y, z)] = c;
}
function skinDirt(k: Kit, x: number, y: number, side: number, v: number) {
  const z = skinZ(k, x, y, side);
  if (z >= 0) k.dirt(x, y, z, v);
}
/** escorrido de ferrugem/sujeira descendo pelo costado */
function streak(k: Kit, x: number, yTop: number, side: number, len: number, amt: number) {
  for (let j = 0; j < len; j++) skinDirt(k, x, yTop - j, side, 6 + amt * (1 - j / len));
}

// letras de 3×5 (linha de cima primeiro)
const FONT: Record<string, string> = {
  A: '010101111101101', B: '110101110101110', E: '111100110100111', F: '111100110100100', I: '111010010010111',
  L: '100100100100111', O: '111101101101111', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  V: '101101101101010',
};
/** nome no costado, perto da proa: em bombordo lê da proa para a popa, em boreste da popa para a proa */
function name(k: Kit, s: string, xb: number, yTop: number, c: number, allow: number[]) {
  const n = s.length * 4 - 1;
  for (let i = 0; i < s.length; i++) {
    const g = FONT[s[i]];
    if (!g) continue;
    for (let r = 0; r < 5; r++) for (let col = 0; col < 3; col++) {
      if (g[r * 3 + col] !== '1') continue;
      const o = i * 4 + col;
      skin(k, xb - o, yTop - r, -1, c, allow);
      skin(k, xb - n + o, yTop - r, 1, c, allow);
    }
  }
}
/** nome no espelho de popa (olhando de trás: lê de bombordo para boreste) */
function sternName(k: Kit, s: string, zc: number, yTop: number, c: number, allow: number[]) {
  const n = s.length * 4 - 1, z0 = Math.round(zc - n / 2);
  for (let i = 0; i < s.length; i++) {
    const g = FONT[s[i]];
    if (!g) continue;
    for (let r = 0; r < 5; r++) for (let col = 0; col < 3; col++) {
      if (g[r * 3 + col] !== '1') continue;
      const y = yTop - r, z = z0 + i * 4 + col;
      for (let x = 0; x < k.nx; x++) {
        const v = k.get(x, y, z);
        if (!v) continue;
        if (allow.includes(v)) k.set(x, y, z, c);
        break;
      }
    }
  }
}
/** encardido em manchas nas cores dadas */
function weather(k: Kit, cols: number[], amt: number, seed: number) {
  const { nx, ny, nz, vox } = k;
  const want = new Uint8Array(32);
  for (const c of cols) want[c] = 1;
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const c = vox[k.i(x, y, z)];
    if (!want[c]) continue;
    const p = hash3(x >> 2, y >> 2, z >> 2, seed), q = hash3(x, y, z, seed + 1);
    if (p > 0.55) k.dirt(x, y, z, (p - 0.55) * 2.2 * amt + q * amt * 0.25);
  }
}
/** linha d'água encardida (limo) nos dois bordos */
function grime(k: Kit, WL: number) {
  for (let x = 0; x < k.nx; x++) for (const s of [-1, 1]) for (let y = WL - 2; y <= WL + 1; y++)
    skinDirt(k, x, y, s, 10 + hash3(x >> 1, y, s, 41) * 26);
}

// paleta comum
const lights = (k: Kit) => ({
  RED: k.c(0xff2a22, 0.2, 0, 0.9, M.LAMP_RED, 0.1, S_GLASS),
  GREEN: k.c(0x2bff6a, 0.2, 0, 0.9, M.LAMP, 0.1, S_GLASS),
  LAMP: k.c(0xfff4dc, 0.2, 0, 0.9, M.LAMP, 0.1, S_GLASS),
});
const windows = (k: Kit) => ({
  WIN: k.c(0x18222c, 0.06, 0.35, 0, M.GLASS, 0.05, S_GLASS),
  WINL: k.c(0x18222c, 0.06, 0.35, 0.07, M.GLASS, 0.05, S_GLASS),   // acende à noite (luz morna)
});
const C_RED = 0xff3a2e, C_GREEN = 0x36ff74, C_WHITE = 0xfff1d6;

// ---------- cargueiro (porta-contêineres) ----------
function container(k: Kit, x0: number, y0: number, z0: number, c: number, dark: number, doorFwd: boolean) {
  const X1 = x0 + 18, Y1 = y0 + 7, Z1 = z0 + 6;
  k.box(x0, y0, z0, X1, Y1, Z1, c);
  // chapa ondulada nas laterais compridas
  for (let x = x0 + 1; x < X1; x++) {
    if (!((x - x0) & 1)) continue;
    for (let y = y0 + 1; y < Y1; y++) { k.set(x, y, z0, 0); k.set(x, y, Z1, 0); k.dirt(x, y, z0 + 1, 22); k.dirt(x, y, Z1 - 1, 22); }
  }
  // porta: emenda no meio e quatro barras de trava
  const xd = doorFwd ? X1 : x0;
  for (let y = y0 + 1; y < Y1; y++) {
    k.dirt(xd, y, z0 + 3, 50);
    for (const z of [z0 + 1, z0 + 2, z0 + 4, z0 + 5]) if (y > y0 + 1 && y < Y1 - 1) k.set(xd, y, z, dark);
  }
  // emenda com o de baixo, cantoneiras e encardido
  for (let z = z0; z <= Z1; z++) for (let x = x0; x <= X1; x++) k.dirt(x, y0, z, 30);
  for (const x of [x0, X1]) for (const y of [y0, Y1]) for (const z of [z0, Z1]) k.dirt(x, y, z, 70);
  for (let z = z0; z <= Z1; z++) for (let x = x0; x <= X1; x++) k.dirt(x, Y1, z, hash3(x >> 1, z >> 1, y0, 17) * 26);
}

function cargo(): BoatModel {
  const k = new Kit(46, 21, 10, 4, 3);                    // 184 × 84 × 40
  const nx = k.nx, nz = k.nz, zc = nz / 2, WL = 12;
  const TOP = k.c(0x1c3150, 0.5, 0.3, 0, M.HULL_NAVY, 0.7);
  const BOT = k.c(0x7a2620, 0.72, 0.15, 0, M.HULL_RED, 0.7);
  const BOOT = k.c(0xe8e6de, 0.55, 0.1, 0, M.WHITE, 0.7);
  const DECK = k.c(0x58695c, 0.78, 0.3, 0, M.METAL_DARK, 0.6);
  const HATCH = k.c(0x41504a, 0.7, 0.35, 0, M.METAL_DARK, 0.6);
  const INNER = k.c(0x3b3631, 0.9, 0.2, 0, M.METAL_DARK, 0.6);
  const WHITE = k.c(0xedede7, 0.55, 0.05, 0, M.WHITE, 0.45, S_STONE);
  const WHITE2 = k.c(0xbcc0bf, 0.6, 0.1, 0, M.WHITE, 0.45, S_STONE);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const STEEL = k.c(0x8e959b, 0.42, 0.75, 0, M.METAL, 0.8);
  const DARK = k.c(0x33383e, 0.55, 0.6, 0, M.METAL_DARK, 0.8);
  const FUN = k.c(0x2c5da6, 0.45, 0.2, 0, M.BOX_BLUE, 0.6);
  const FUNT = k.c(0x16181b, 0.75, 0.2, 0, M.METAL_DARK, 0.6);
  const ORANGE = k.c(0xf2661b, 0.5, 0.05, 0, M.BOX_ORANGE, 0.4);
  const CW = [M.BOX_ORANGE, M.BOX_BLUE, M.BOX_TEAL, M.BOX_RED, M.CAR_YELLOW, M.WHITE, M.BOX_TEAL, M.BOX_RED];
  const CONT = [0xc4581f, 0x2a5a96, 0x23807a, 0xa12f2a, 0xd09a1e, 0xb9bfc1, 0x3d6e3b, 0x6a2a35].map((c, i) => k.c(c, 0.62, 0.35, 0, CW[i], 0.4));

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 40, y0: 0, D: 24, bow: 0.2, stern: 0.1, sternW: 0.84, sheer: 3, fc: [0.84, 5],
    vee: 0.04, bilge: 7, flare: 0.3, forefoot: 0.55, sternRise: 0.32, T: 2, bulb: [12, 5.5, 5],
  }, (_x, y, _z, l, deck) => (l > 1 ? INNER : deck ? DECK : y <= WL ? BOT : y <= WL + 2 ? BOOT : TOP));
  const fy = (x: number) => info.yt[x] + 1;
  // anteparo do castelo de proa (branco, com porta)
  for (let y = 25; y <= 31; y++) for (let z = 2; z <= nz - 3; z++) if (k.get(155, y, z) === TOP) k.set(155, y, z, WHITE);
  k.box(155, 25, 18, 155, 28, 21, DARK);
  bulwark(k, info, 155, nx - 1, 4, TOP, WHITE2, WHITE2);
  rail(k, info, 1, 154, 4, STEEL, 6);

  // tampas dos porões e contêineres: 5 baias × 4 fileiras × 1 a 3 andares
  for (let bay = 0; bay < 5; bay++) {
    const x0 = 44 + bay * 20;
    k.box(x0 - 1, 24, 2, x0 + 18, 25, nz - 3, HATCH);
    for (let row = 0; row < 4; row++) {
      const tiers = 2 + (hash3(bay, row, 1, 911) > 0.45 ? 1 : 0) - (hash3(bay, row, 2, 911) > 0.9 ? 1 : 0);
      for (let tr = 0; tr < tiers; tr++)
        container(k, x0, 26 + tr * 8, 4 + row * 8, CONT[(hash3(bay, row, tr + 5, 911) * CONT.length) | 0], DARK, hash3(bay, row, tr, 77) > 0.5);
    }
  }
  // quebra-mar na frente da carga
  for (let z = 2; z <= nz - 3; z++) {
    const xb = 146 + Math.round((zc - Math.abs(z + 0.5 - zc)) * 0.3);
    k.box(xb, 24, z, xb + 1, 29, z, WHITE);
  }

  // acomodações na popa: 4 andares de 9 (os dois de cima recuados), janelas em fileira
  const AX1 = 34, AZ0 = 6, AZ1 = 33;
  for (let f = 0; f < 4; f++) {
    const y0 = 24 + f * 9, y1 = y0 + 8, ax0 = f < 2 ? 13 : 16;
    k.box(ax0, y0, AZ0, AX1, y1, AZ1, WHITE);
    for (let x = ax0; x <= AX1; x++) { k.set(x, y0, AZ0, WHITE2); k.set(x, y0, AZ1, WHITE2); }
    for (let z = AZ0; z <= AZ1; z++) { k.set(AX1, y0, z, WHITE2); k.set(ax0, y0, z, WHITE2); }
    const w = (a: number, b: number) => (hash3(a, b, f, 313) < 0.42 ? WINL : WIN);
    for (let z = AZ0 + 2; z + 1 <= AZ1 - 2; z += 4) k.box(AX1, y0 + 3, z, AX1, y0 + 5, z + 1, w(z, 1));
    for (let x = ax0 + 2; x + 1 <= AX1 - 2; x += 4) { k.box(x, y0 + 3, AZ0, x + 1, y0 + 5, AZ0, w(x, 2)); k.box(x, y0 + 3, AZ1, x + 1, y0 + 5, AZ1, w(x, 3)); }
    for (let z = AZ0 + 4; z + 1 <= AZ1 - 4; z += 6) k.box(ax0, y0 + 3, z, ax0, y0 + 5, z + 1, w(z, 4));
  }
  // varanda no degrau dos andares recuados
  for (let z = AZ0; z <= AZ1; z++) { k.put(13, 44, z, STEEL); if (z % 4 === 0) k.box(13, 42, z, 13, 43, z, STEEL, true); }
  // passadiço com as asas até a borda, teto com aba, janelão
  k.box(25, 60, 0, 35, 67, nz - 1, WHITE);
  k.box(24, 68, 0, 36, 68, nz - 1, WHITE2);
  for (let z = 1; z <= nz - 2; z++) if (z % 5) k.box(35, 63, z, 35, 65, z, WIN);
  for (const z of [0, nz - 1]) for (let x = 27; x <= 34; x++) if (x % 4) k.box(x, 63, z, x, 65, z, WIN);
  for (let z = 4; z <= nz - 6; z += 5) k.box(25, 63, z, 25, 65, z + 1, WIN);
  k.box(31, 61, 0, 32, 61, 0, RED); k.box(31, 61, nz - 1, 32, 61, nz - 1, GREEN);
  k.light(32, 61.5, -0.5, C_RED, 0.45); k.light(32, 61.5, nz + 0.5, C_GREEN, 0.45);
  // mastro do radar
  k.box(29, 69, 19, 30, 79, 20, STEEL);
  k.box(29, 75, 13, 30, 75, 26, DARK);
  k.box(28, 71, 16, 31, 71, 23, DARK);
  k.box(29, 80, 19, 30, 80, 20, LAMP); k.light(30, 81, 20, C_WHITE, 0.8);
  k.line([33, 69, 25], [33, 82, 25], STEEL);
  // chaminé: oval, inclinada para trás, faixa branca, topo preto e boca aberta
  for (let y = 60; y <= 83; y++) {
    const cx = 20.5 - (y - 60) * 0.1;
    for (let z = 12; z <= 27; z++) for (let x = 14; x <= 26; x++) {
      const d = ((x + .5 - cx) / 4.2) ** 2 + ((z + .5 - zc) / 5.6) ** 2;
      if (d > 1) continue;
      if (y >= 82 && d < 0.5) { if (y === 82) k.set(x, y, z, INNER); continue; }
      k.set(x, y, z, y >= 80 ? FUNT : y >= 72 && y <= 74 ? WHITE : FUN);
    }
  }
  k.cyl(1, 80, 83, 19, 17.5, 1.1, DARK); k.cyl(1, 80, 83, 19, 22.5, 1.1, DARK);
  // baleeira de queda livre na rampa da popa
  k.line([0, 26, zc - 4], [13, 32, zc - 4], DARK); k.line([0, 26, zc + 3], [13, 32, zc + 3], DARK);
  k.box(2, 24, zc - 4, 2, 26, zc - 4, DARK); k.box(2, 24, zc + 3, 2, 26, zc + 3, DARK);
  k.tube([2.5, 30.5, zc], [12.5, 35.5, zc], 3.6, ORANGE, true);
  for (let i = 0; i < 4; i++) {
    const t = 0.2 + i * 0.18, x = Math.round(2.5 + 10 * t), y = Math.round(30.5 + 5 * t + 2.6);
    k.set(x, y, zc - 3, WIN); k.set(x, y, zc + 2, WIN);
  }
  // bote de resgate (bombordo) e balsas salva-vidas (boreste)
  for (let x = 18; x <= 29; x++) {
    const w = x < 20 || x > 27 ? 1.3 : 2.3;
    for (let y = 38; y <= 41; y++) for (let z = 0; z <= 5; z++) if (Math.abs(z + .5 - 3) <= w + (y - 38) * 0.2) k.set(x, y, z, y === 41 ? DARK : ORANGE);
  }
  k.box(23, 42, 5, 23, 45, 5, STEEL); k.box(23, 45, 2, 23, 45, 5, STEEL);
  for (const x0 of [18, 22, 26]) { k.cyl(0, x0, x0 + 2, 43.5, 36, 1.5, WHITE); k.cyl(0, x0 + 1, x0 + 1, 43.5, 36, 1.6, DARK); }
  k.box(17, 41, 34, 29, 41, 38, STEEL);
  k.box(12, 40, 19, 12, 40, 20, LAMP); k.light(11.5, 40.5, 20, C_WHITE, 0.35);

  // castelo de proa: mastro com luz, molinetes, cabeços e âncoras
  k.box(170, fy(170), 19, 171, 50, 20, STEEL); k.box(170, 46, 16, 171, 46, 23, STEEL);
  k.box(170, 51, 19, 171, 51, 20, LAMP); k.light(171, 52, 20, C_WHITE, 1);
  for (const z0 of [8, 27]) { k.cyl(2, z0, z0 + 5, 163, fy(163) + 2, 2.4, DARK); k.box(161, fy(161), z0 - 1, 165, fy(161), z0 + 6, DARK); }
  for (const x of [158, 177]) for (const z of [5, 33]) k.box(x, fy(x), z, x + 1, fy(x) + 2, z + 1, DARK);
  for (const s of [-1, 1]) {
    for (let x = 174; x <= 177; x++) for (let y = 20; y <= 22; y++) if ((x - 175.5) ** 2 / 4 + (y - 21) ** 2 / 2 <= 1) skin(k, x, y, s, DARK, [TOP]);
    for (let y = 14; y <= 19; y++) skin(k, 175, y, s, DARK, [TOP, BOOT]);
    for (let x = 173; x <= 177; x++) skin(k, x, 14, s, DARK, [TOP, BOOT, BOT]);
  }
  // marcas de calado, disco de Plimsoll, nome e escorridos de ferrugem
  for (const x of [6, 179]) for (let y = 4; y <= 21; y += 4) for (const s of [-1, 1]) { skin(k, x, y, s, BOOT, [TOP, BOT]); skin(k, x + 1, y, s, BOOT, [TOP, BOT]); }
  for (const s of [-1, 1]) for (let x = 88; x <= 96; x++) for (let y = 15; y <= 21; y++) {
    const r = Math.hypot(x - 92, y - 18);
    if ((r > 2.2 && r < 3.3) || (y === 18 && x >= 88 && x <= 96)) skin(k, x, y, s, BOOT, [TOP]);
  }
  name(k, 'FARELO', 166, 21, BOOT, [TOP]);
  sternName(k, 'FARELO', zc, 21, BOOT, [TOP]);
  for (let i = 0; i < 16; i++) streak(k, 16 + ((hash3(i, 1, 2, 5) * 132) | 0), 22, i & 1 ? 1 : -1, 4 + ((hash3(i, 3, 4, 5) * 7) | 0), 34);
  grime(k, WL);
  weather(k, [DECK, HATCH, STEEL, FUNT], 30, 3);
  return k.done();
}

// ---------- balsa ----------
function ferry(): BoatModel {
  const k = new Kit(28, 14, 9, 4, 2);                     // 112 × 56 × 36
  const nx = k.nx, nz = k.nz, zc = nz / 2, WL = 8;
  const TOP = k.c(0x1d5a45, 0.5, 0.25, 0, M.HULL_GREEN, 0.7);
  const BOT = k.c(0x7a2620, 0.72, 0.15, 0, M.HULL_RED, 0.7);
  const WHITE = k.c(0xefefea, 0.55, 0.05, 0, M.WHITE, 0.45, S_STONE);
  const WHITE2 = k.c(0xc3c7c6, 0.6, 0.1, 0, M.WHITE, 0.45, S_STONE);
  const DECK = k.c(0x667780, 0.8, 0.25, 0, M.METAL_DARK, 0.6);
  const INNER = k.c(0x3b3631, 0.9, 0.2, 0, M.METAL_DARK, 0.6);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const STEEL = k.c(0x8e959b, 0.42, 0.75, 0, M.METAL, 0.8);
  const DARK = k.c(0x33383e, 0.55, 0.6, 0, M.METAL_DARK, 0.8);
  const ROOF = k.c(0x2c9a8e, 0.55, 0.15, 0, M.ROOF_TEAL, 0.45);
  const ORANGE = k.c(0xf2661b, 0.5, 0.05, 0, M.BOX_ORANGE, 0.3);
  const BLACK = k.c(0x1c1c1f, 0.85, 0.05, 0, M.RUBBER, 0.5);
  const WOOD = k.c(0x9a6b3f, 0.8, 0, 0, M.PLANK, 0.3, S_WOOD);

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 34, y0: 0, D: 19, bow: 0.22, stern: 0.07, sternW: 0.93, sheer: 3,
    vee: 0.12, bilge: 5, flare: 0.25, forefoot: 0.5, sternRise: 0.22, T: 2,
  }, (_x, y, _z, l, deck, yt) => (l > 1 ? INNER : deck ? DECK : y < WL ? BOT : y <= WL + 1 ? WHITE : y >= yt - 1 ? WHITE : TOP));
  const fy = (x: number) => info.yt[x] + 1;
  // defensa de borracha correndo pelo costado
  for (let x = 4; x <= nx - 8; x++) for (const s of [-1, 1]) for (const y of [12, 13]) {
    const z = skinZ(k, x, y, s);
    if (z >= 0) k.put(x, y, z + s, BLACK);
  }
  rail(k, info, 0, 98, 4, WHITE, 4);
  bulwark(k, info, 99, nx - 1, 3, TOP, WHITE, WHITE);

  // salão principal (frente chanfrada), janelões com montantes
  for (let x = 12; x <= 94; x++) {
    const ch = Math.max(0, x - 87), z0 = 4 + ch, z1 = nz - 5 - ch;
    k.box(x, 19, z0, x, 30, z1, WHITE);
    if (x >= 14 && x % 6) for (let y = 22; y <= 27; y++) {
      const c = hash3(x / 6 | 0, y > 24 ? 1 : 0, 0, 77) < 0.45 ? WINL : WIN;
      k.set(x, y, z0, c); k.set(x, y, z1, c);
    }
  }
  for (let z = 11; z <= nz - 12; z++) if (z % 4) for (let y = 22; y <= 27; y++) k.set(94, y, z, WIN);
  for (let z = 8; z <= nz - 9; z += 6) k.box(12, 22, z, 12, 27, z + 2, WIN);
  k.box(11, 26, zc - 1, 11, 26, zc, LAMP); k.light(10.5, 26.5, zc, C_WHITE, 0.3);
  // convés superior aberto com guarda-corpo
  k.box(10, 31, 3, 96, 31, nz - 4, DECK);
  for (let x = 10; x <= 96; x++) for (const z of [3, nz - 4]) { k.set(x, 31, z, WHITE2); k.put(x, 35, z, WHITE); k.put(x, 33, z, WHITE); if (x % 4 === 0) k.box(x, 32, z, x, 34, z, WHITE, true); }
  for (let z = 3; z <= nz - 4; z++) for (const x of [10, 96]) { k.set(x, 31, z, WHITE2); k.put(x, 35, z, WHITE); k.put(x, 33, z, WHITE); if (z % 4 === 0) k.box(x, 32, z, x, 34, z, WHITE, true); }
  // boias salva-vidas penduradas no guarda-corpo
  for (const x of [20, 56, 90]) for (const z of [2, nz - 3]) for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
    if (dx === 1 && dy === 1) continue;
    k.set(x + dx, 32 + dy, z, (dx + dy) & 1 ? ORANGE : WHITE);
  }
  // bancos
  for (const z of [8, nz - 10]) for (let x = 14; x <= 26; x++) { k.set(x, 32, z, WOOD); k.set(x, 32, z + 1, WOOD); if (x % 6 === 2) k.set(x, 33, z + (z < zc ? 0 : 1), WOOD); }
  // cabine de cima
  k.box(30, 32, 7, 80, 41, nz - 8, WHITE);
  for (let x = 32; x <= 78; x++) if (x % 5) for (let y = 34; y <= 38; y++) {
    const c = hash3(x / 5 | 0, 7, 0, 79) < 0.4 ? WINL : WIN;
    k.set(x, y, 7, c); k.set(x, y, nz - 8, c);
  }
  for (let z = 9; z <= nz - 10; z++) if (z % 4) for (let y = 34; y <= 38; y++) k.set(80, y, z, WIN);
  k.box(29, 42, 6, 81, 42, nz - 7, ROOF);
  // passadiço
  k.box(70, 43, 6, 84, 49, nz - 7, WHITE);
  for (let z = 7; z <= nz - 8; z++) if (z % 4) for (let y = 45; y <= 48; y++) k.set(84, y, z, WIN);
  for (let x = 72; x <= 83; x++) if (x % 4) for (let y = 45; y <= 48; y++) { k.set(x, y, 6, WIN); k.set(x, y, nz - 7, WIN); }
  k.box(69, 50, 5, 86, 50, nz - 6, ROOF);
  k.box(85, 50, 5, 86, 50, 5, RED); k.box(85, 50, nz - 6, 86, 50, nz - 6, GREEN);
  k.light(86.5, 50.5, 5, C_RED, 0.4); k.light(86.5, 50.5, nz - 5, C_GREEN, 0.4);
  // mastro e radar
  k.box(78, 51, 17, 79, 54, 18, STEEL);
  k.box(78, 53, 13, 79, 53, 22, DARK);
  k.box(78, 55, 17, 79, 55, 18, LAMP); k.light(79, 56, 18, C_WHITE, 0.8);
  // chaminé
  for (let y = 43; y <= 53; y++) for (let z = 13; z <= 23; z++) for (let x = 41; x <= 51; x++) {
    if (((x + .5 - 46) / 4) ** 2 + ((z + .5 - zc) / 3.6) ** 2 > 1) continue;
    k.set(x, y, z, y >= 52 ? DARK : y >= 48 && y <= 49 ? WHITE : TOP);
  }
  // balsas salva-vidas no convés de cima
  for (const z of [5, nz - 6]) { k.cyl(0, 84, 93, 33, z, 1.4, WHITE); k.cyl(0, 88, 88, 33, z, 1.5, DARK); }
  // proa: cabeços e molinete
  for (const z of [8, 26]) k.box(101, fy(101), z, 102, fy(101) + 2, z + 1, DARK);
  k.cyl(2, 14, 21, 106, fy(106) + 1, 1.6, DARK);
  name(k, 'TRAVESSIA', 96, 15, WHITE, [TOP]);
  sternName(k, 'BALSA', zc, 15, WHITE, [TOP]);
  for (let i = 0; i < 10; i++) streak(k, 10 + ((hash3(i, 1, 2, 9) * 90) | 0), 16, i & 1 ? 1 : -1, 3 + ((hash3(i, 3, 4, 9) * 5) | 0), 28);
  grime(k, WL);
  weather(k, [DECK, STEEL], 26, 4);
  return k.done();
}

// ---------- veleiro ----------
function sail(): BoatModel {
  const k = new Kit(11, 19, 4, 8, 1);                     // 88 × 152 × 32
  const nx = k.nx, zc = k.nz / 2, WL = 8;
  const TOP = k.c(0xf2f1ec, 0.35, 0.05, 0, M.WHITE, 0.4, S_STONE);
  const BOT = k.c(0x1b2a4b, 0.6, 0.1, 0, M.HULL_NAVY, 0.5);
  const BOOT = k.c(0xb1262c, 0.45, 0.05, 0, M.HULL_RED, 0.5);
  const TEAK = k.c(0xa8774a, 0.8, 0, 0, M.PLANK, 0.3, S_WOOD);
  const SEAM = k.c(0x4b3423, 0.85, 0, 0, M.WOOD_DARK, 0.3, S_WOOD);
  const INNER = k.c(0x9a948a, 0.9, 0, 0, M.WHITE, 0.4, S_STONE);
  const NONSKID = k.c(0xd8d7d0, 0.75, 0.02, 0, M.WHITE, 0.4, S_STONE);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const ALU = k.c(0xb9bfc6, 0.3, 0.85, 0, M.METAL, 0.6);
  const DARK = k.c(0x2c3035, 0.55, 0.5, 0, M.METAL_DARK, 0.8);
  const SAILC = k.c(0xf3efe4, 0.85, 0, 0, M.SAIL, 0.02, S_LEAF);
  const SAIL2 = k.c(0xcfc8b8, 0.85, 0, 0, M.SAIL, 0.02, S_LEAF);
  const CHROME = k.c(0xd6dbe1, 0.12, 1, 0, M.METAL, 0.6);
  const ROPE = k.c(0xcdb98e, 0.9, 0, 0, M.PLANK, 0.1, S_WOOD);
  const BLACK = k.c(0x1d1e20, 0.6, 0.3, 0, M.RUBBER, 0.5);

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 30, y0: 4, D: 19, bow: 0.42, stern: 0.28, sternW: 0.7, sheer: 3,
    vee: 0.8, bilge: 10, flare: 0.05, forefoot: 0.75, sternRise: 0.35, T: 2,
  }, (_x, y, z, l, deck) => (l > 1 ? INNER : deck ? ((z - 1) % 4 === 0 ? SEAM : TEAK) : y <= WL ? BOT : y <= WL + 1 ? BOOT : y >= 17 && y <= 18 ? BOT : TOP));
  const fy = (x: number) => info.yt[x] + 1;
  // quilha de bolina com bulbo e leme
  for (let y = 0; y <= 6; y++) { const u = 1 - y / 6; k.box(Math.round(36 + u * 3), y, 15, Math.round(50 - u * 3), y, 16, DARK, true); }
  k.ell(43, 1.3, zc, 9, 1.6, 2.4, DARK, true);
  k.box(5, 2, 15, 9, 11, 16, DARK, true);
  bulwark(k, info, 0, nx - 1, 1, TEAK, TEAK, TEAK, 1);
  // cabine (frente inclinada, laterais caindo para dentro) com janelas e gaiúta
  for (let y = 23; y <= 30; y++) {
    const xf = 60 - (y - 23), dz = Math.floor((y - 23) / 3);
    k.box(30, y, 8 + dz, xf, y, 23 - dz, y === 30 ? NONSKID : TOP);
  }
  for (const [xa, xb] of [[34, 38], [41, 47], [50, 54]]) for (let x = xa; x <= xb; x++) for (const y of [26, 27]) {
    const dz = Math.floor((y - 23) / 3), c = xa === 41 ? WINL : WIN;
    k.set(x, y, 8 + dz, c); k.set(x, y, 23 - dz, c);
  }
  for (const z of [11, 12, 19, 20]) k.set(60 - 3, 26, z, WIN);
  k.box(30, 31, 13, 36, 31, 18, TEAK); k.box(30, 31, 13, 36, 31, 13, SEAM); k.box(30, 31, 18, 36, 31, 18, SEAM);
  for (const z of [10, 21]) k.box(38, 31, z, 52, 31, z, TEAK);
  // cockpit rebaixado: piso de teca, bancos, brazolas, timão
  k.box(7, 17, 8, 28, 22, 23, 0);
  for (let z = 8; z <= 23; z++) k.box(7, 16, z, 28, 16, z, z % 4 === 0 ? SEAM : TEAK);
  k.box(7, 17, 7, 28, 24, 7, TOP); k.box(7, 17, 24, 28, 24, 24, TOP);
  k.box(6, 17, 8, 6, 22, 23, TOP); k.box(29, 17, 8, 29, 22, 23, TOP);
  k.box(7, 24, 7, 28, 24, 7, TEAK); k.box(7, 24, 24, 28, 24, 24, TEAK);
  k.box(8, 17, 8, 27, 19, 10, TOP); k.box(8, 20, 8, 27, 20, 10, TEAK);
  k.box(8, 17, 21, 27, 19, 23, TOP); k.box(8, 20, 21, 27, 20, 23, TEAK);
  for (let y = 17; y <= 29; y++) for (let z = 10; z <= 21; z++) if (Math.abs(Math.hypot(y + .5 - 23.5, z + .5 - zc) - 4.6) < 0.62) k.set(12, y, z, CHROME);
  k.box(12, 17, 15, 12, 23, 16, DARK);
  for (const z of [6, 25]) k.cyl(1, 23, 25, 24, z + .5, 1.3, BLACK);
  // mastro, cruzetas, enxárcias, estais e retranca
  k.box(50, 31, 15, 51, 149, 16, ALU);
  k.box(50, 150, 15, 51, 150, 16, LAMP); k.light(51, 151, 16, C_WHITE, 0.6);
  k.box(50, 100, 5, 51, 100, 26, ALU);
  for (const s of [-1, 1]) {
    const zcp = s < 0 ? 2.5 : 29.5, ztip = s < 0 ? 5.5 : 26.5;
    k.line([50.5, 23.5, zcp], [50.5, 100.5, ztip], ALU);
    k.line([50.5, 100.5, ztip], [50.5, 146, zc], ALU);
    k.line([50.5, 23.5, zcp], [50.5, 99.5, s < 0 ? 15 : 17], ALU);
  }
  k.line([86, 24, zc], [51.5, 140, zc], ALU);
  k.line([50, 147, zc], [1, 24, zc], ALU);
  k.tube([49, 43, zc], [14, 44, zc], 1.2, ALU);
  // vela grande (bojo para boreste, talas e costuras) e genoa
  const zrow = new Int16Array(nx).fill(-1);
  for (let y = 45; y <= 143; y++) {
    const u = (y - 45) / 98, xl = Math.round(15 + u * 33), xr = 49, depth = 3.6 - 2.2 * u;
    let pz = -1;
    for (let x = xr; x >= xl; x--) {
      const c = (xr - x) / Math.max(1, xr - xl), z = Math.round(zc - 0.5 + depth * 4 * c * (1 - c));
      const za = Math.min(z, pz < 0 ? z : pz, zrow[x] < 0 ? z : zrow[x]), zb = Math.max(z, pz < 0 ? z : pz, zrow[x] < 0 ? z : zrow[x]);
      const col = (y === 64 || y === 84 || y === 104 || y === 124) && c > 0.5 ? SAIL2 : SAILC;
      for (let zz = za; zz <= zb; zz++) { k.put(x, y, zz, col); if (y % 12 === 0) k.dirt(x, y, zz, 16); }
      pz = z; zrow[x] = z;
    }
  }
  zrow.fill(-1);
  for (let y = 25; y <= 130; y++) {
    const xl = Math.round(86 - (y - 24) * 35 / 116);
    const xr = Math.round(y >= 31 ? 52 + (y - 31) * 3 / 99 : 52 + (31 - y) * 32 / 6);
    let pz = -1;
    for (let x = xl; x >= xr; x--) {
      const c = (xl - x) / Math.max(1, xl - xr), z = Math.round(zc - 0.5 + 2.6 * 4 * c * (1 - c) * (1 - 0.6 * (y - 25) / 105));
      const za = Math.min(z, pz < 0 ? z : pz, zrow[x] < 0 ? z : zrow[x]), zb = Math.max(z, pz < 0 ? z : pz, zrow[x] < 0 ? z : zrow[x]);
      for (let zz = za; zz <= zb; zz++) { k.put(x, y, zz, SAILC); if (y % 10 === 0) k.dirt(x, y, zz, 14); }
      pz = z; zrow[x] = z;
    }
  }
  k.line([52, 31, zc + 1], [25, 25, 24], ROPE);
  // balaústres e cabo de vida, púlpito de proa
  rail(k, info, 3, 78, 8, ALU, 10);
  rail(k, info, 79, nx - 1, 7, CHROME, 4);
  k.box(78, fy(78), 3, 78, fy(78), 3, RED); k.box(78, fy(78), 28, 78, fy(78), 28, GREEN);
  k.light(78.5, fy(78) + 0.5, 2.5, C_RED, 0.2); k.light(78.5, fy(78) + 0.5, 29.5, C_GREEN, 0.2);
  k.box(1, fy(1) + 1, 15, 1, fy(1) + 1, 16, LAMP); k.light(0.5, fy(1) + 1.5, 16, C_WHITE, 0.25);
  name(k, 'BRISA', 76, 15, BOT, [TOP]);
  grime(k, WL);
  return k.done();
}

// ---------- pesqueiro (arrasto) ----------
function fish(): BoatModel {
  const k = new Kit(14, 12, 5, 8, 2);                     // 112 × 96 × 40
  const nx = k.nx, nz = k.nz, zc = nz / 2, WL = 16;
  const TOP = k.c(0x1c4e8a, 0.5, 0.15, 0, M.HULL_NAVY, 0.6);
  const BOT = k.c(0x822a20, 0.75, 0.1, 0, M.HULL_RED, 0.6);
  const WHITE = k.c(0xeeeee8, 0.55, 0.05, 0, M.WHITE, 0.4, S_STONE);
  const WHITE2 = k.c(0xc5c7c3, 0.6, 0.08, 0, M.WHITE, 0.4, S_STONE);
  const DECK = k.c(0x8a6a49, 0.85, 0, 0, M.PLANK, 0.3, S_WOOD);
  const SEAM = k.c(0x4e3a27, 0.9, 0, 0, M.WOOD_DARK, 0.3, S_WOOD);
  const INNER = k.c(0x4a4239, 0.9, 0.1, 0, M.WOOD_DARK, 0.4, S_WOOD);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const DARK = k.c(0x33373c, 0.55, 0.55, 0, M.METAL_DARK, 0.8);
  const YELLOW = k.c(0xd9a12a, 0.55, 0.3, 0, M.CAR_YELLOW, 0.7);
  const NET = k.c(0x3f6b4c, 0.95, 0, 0, M.LEAF_B, 0.05, S_LEAF);
  const NET2 = k.c(0x2c4e37, 0.95, 0, 0, M.LEAF_B, 0.05, S_LEAF);
  const FLOAT = k.c(0xf06a1c, 0.5, 0.05, 0, M.BOX_ORANGE, 0.2);
  const CRATE = k.c(0x3b86c6, 0.6, 0.05, 0, M.BOX_BLUE, 0.3);
  const BLACK = k.c(0x1b1b1d, 0.9, 0.05, 0, M.RUBBER, 0.5);
  const WOOD = k.c(0x6d462b, 0.8, 0, 0, M.WOOD_DARK, 0.4, S_WOOD);
  const PROP = k.c(0xb08d57, 0.3, 0.9, 0, M.METAL, 0.8);

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 36, y0: 4, D: 30, bow: 0.3, stern: 0.12, sternW: 0.86, sheer: 9,
    vee: 0.45, bilge: 9, flare: 0.3, forefoot: 0.55, sternRise: 0.25, T: 2,
  }, (_x, y, z, l, deck) => (l > 1 ? INNER : deck ? (z % 4 === 0 ? SEAM : DECK) : y <= WL ? BOT : y <= WL + 2 ? WHITE : TOP));
  const yt = info.yt, fy = (x: number) => yt[x] + 1;
  // quilha, leme e hélice
  k.box(12, 1, 19, 92, 4, 20, DARK, true);
  k.box(2, 3, 19, 8, 16, 20, DARK, true);
  k.box(10, 8, 15, 10, 10, 24, PROP); k.box(10, 5, 19, 10, 13, 20, PROP); k.box(9, 8, 19, 11, 10, 20, DARK);
  // borda falsa: azul por fora, branca por dentro, capa de madeira; saídas d'água com ferrugem escorrendo
  bulwark(k, info, 0, nx - 1, 6, TOP, WHITE, WOOD);
  for (const x0 of [14, 28, 42, 56]) for (let x = x0; x <= x0 + 3; x++) {
    for (let z = 0; z < nz; z++) { const d = info.ring[x + nx * z]; if (d === 1 || d === 2) for (const y of [yt[x] + 1, yt[x] + 2]) k.set(x, y, z, 0); }
    for (const s of [-1, 1]) streak(k, x, yt[x], s, 10 + (x & 3) * 2, 46);
  }
  // casaria e casa do leme (vidros inclinados para a frente)
  for (let x = 56; x <= 88; x++) k.box(x, fy(x), 8, x, 46, 31, WHITE);
  for (const x0 of [60, 68, 76, 84]) for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) {
    if ((dx === 0 || dx === 2) && (dy === 0 || dy === 2)) continue;
    const c = x0 === 68 ? WINL : WIN;
    k.set(x0 + dx, 40 + dy, 8, c); k.set(x0 + dx, 40 + dy, 31, c);
  }
  k.box(58, fy(58), 8, 61, fy(58) + 9, 8, DARK); k.box(58, fy(58), 31, 61, fy(58) + 9, 31, DARK);
  for (let y = 47; y <= 60; y++) {
    const xf = 88 + Math.floor((y - 47) / 4);
    k.box(64, y, 10, xf, y, 29, WHITE);
    if (y >= 51 && y <= 57) {
      for (let z = 11; z <= 28; z++) if (z % 5) k.set(xf, y, z, z >= 14 && z <= 16 ? WINL : WIN);
      for (let x = 68; x <= xf - 2; x++) if (x % 5) { k.set(x, y, 10, WIN); k.set(x, y, 29, WIN); }
    }
  }
  k.box(63, 61, 9, 93, 61, 30, WHITE2);
  k.box(85, 57, 9, 86, 58, 9, RED); k.box(85, 57, 30, 86, 58, 30, GREEN);
  k.light(86, 58, 8.5, C_RED, 0.35); k.light(86, 58, 31.5, C_GREEN, 0.35);
  // mastro com luzes de arrasto (verde sobre branca), radar e tangones
  k.box(76, 62, 19, 77, 91, 20, DARK);
  k.box(76, 84, 12, 77, 84, 27, DARK);
  k.box(78, 88, 19, 78, 89, 20, GREEN); k.box(78, 85, 19, 78, 86, 20, LAMP);
  k.box(76, 92, 19, 77, 92, 20, LAMP);
  k.light(78.5, 89, 20, C_GREEN, 0.35); k.light(77, 93, 20, C_WHITE, 0.7);
  k.box(70, 62, 19, 71, 66, 20, DARK); k.box(69, 67, 13, 72, 67, 26, DARK);
  k.tube([74, 62, 12], [70, 94, 2], 0.9, DARK); k.tube([74, 62, 27], [70, 94, 37], 0.9, DARK);
  k.line([70, 92, 2], [70, 80, 2], DARK); k.line([70, 92, 37], [70, 80, 37], DARK);
  // pórtico de popa (amarelo encardido), polia e cabo até o tambor
  const g0 = fy(4);
  k.tube([4, g0, 6], [9, 66, 7.5], 1.3, YELLOW); k.tube([4, g0, 33], [9, 66, 31.5], 1.3, YELLOW);
  k.tube([9, 66, 7.5], [9, 66, 31.5], 1.5, YELLOW);
  k.box(8, 60, 19, 10, 63, 20, DARK);
  k.line([9, 60, 19.5], [24, 49, 19.5], DARK);
  k.box(8, 67, 19, 9, 67, 20, LAMP); k.light(9, 68, 20, C_WHITE, 0.25);
  // tambor da rede
  k.cyl(2, 11, 28, 24, 44, 5.2, NET); k.cyl(2, 10, 10, 24, 44, 6.6, DARK); k.cyl(2, 29, 29, 24, 44, 6.6, DARK);
  for (let y = 38; y <= 50; y++) for (let z = 11; z <= 28; z++) for (let x = 18; x <= 30; x++) if (k.get(x, y, z) === NET && hash3(x, y, z, 5) < 0.4) k.set(x, y, z, NET2);
  for (const z of [9, 30]) k.box(23, fy(23), z, 25, 44, z, DARK);
  // rede amontoada com boias e caixas de peixe
  for (let x = 30; x <= 52; x++) for (let z = 8; z <= 24; z++) {
    const ex = Math.min(x - 30, 52 - x, z - 8, 24 - z) + 1;
    const h = Math.round(Math.min(ex * 0.9, 2 + vn(x * 0.22, z * 0.22, 7) * 6));
    for (let j = 1; j <= h; j++) k.put(x, yt[x] + j, z, hash3(x, j, z, 3) < 0.35 ? NET2 : NET);
  }
  for (let i = 0; i < 7; i++) {
    const x = 32 + ((hash3(i, 1, 0, 8) * 18) | 0), z = 10 + ((hash3(i, 2, 0, 8) * 12) | 0);
    let y = yt[x] + 1; while (k.get(x, y, z)) y++;
    k.ell(x + .5, y + .2, z + .5, 1.6, 1.4, 1.6, FLOAT, true);
  }
  for (const [x0, n] of [[44, 3], [51, 2], [37, 1]] as const) for (let j = 0; j < n; j++) {
    const y0 = fy(x0) + j * 3, z0 = x0 === 37 ? 27 : 27 - (j & 1);
    k.box(x0, y0, z0, x0 + 5, y0 + 2, z0 + 4, CRATE);
    for (let x = x0; x <= x0 + 5; x++) for (let z = z0; z <= z0 + 4; z++) k.dirt(x, y0 + 2, z, 34);
  }
  // pneus de defensa pendurados
  // (entre os escorridos das saídas d'água e longe do nome, que vai de x = 77 a 104)
  for (const x0 of [22, 36, 50, 64]) for (const s of [-1, 1]) {
    const z = skinZ(k, x0, 27, s);
    if (z < 0) continue;
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
      const r = Math.hypot(dx, dy);
      if (r >= 1.5 && r <= 3.1) k.put(x0 + dx, 27 + dy, z + s, BLACK);
    }
    k.line([x0 + .5, 30.5, z + s + .5], [x0 + .5, yt[x0] + 6.5, z + .5], DARK);
  }
  // proa: molinete e luz
  k.cyl(2, 15, 24, 100, fy(100) + 2, 2, DARK);
  k.box(104, fy(104), 19, 104, fy(104) + 4, 20, DARK);
  name(k, 'ESTRELA', 104, 27, WHITE, [TOP]);
  sternName(k, 'ESTRELA', zc, 27, WHITE, [TOP]);
  grime(k, WL);
  weather(k, [YELLOW, DARK, WHITE, DECK], 44, 6);
  return k.done();
}

// ---------- lancha ----------
function speedboat(): BoatModel {
  const k = new Kit(9, 5, 4, 8, 1);                       // 72 × 40 × 32
  const zc = k.nz / 2, WL = 8;
  const TOP = k.c(0xf5f5f1, 0.3, 0.05, 0, M.WHITE, 0.35, S_STONE);
  const BOT = k.c(0x14508f, 0.4, 0.1, 0, M.HULL_NAVY, 0.4);
  const STRIPE = k.c(0xc81f2a, 0.35, 0.1, 0, M.HULL_RED, 0.4);
  const STRIPE2 = k.c(0x18191b, 0.35, 0.1, 0, M.RUBBER, 0.4);
  const DECK = k.c(0xdedfd9, 0.7, 0.02, 0, M.WHITE, 0.35, S_STONE);
  const TEAK = k.c(0xa8774a, 0.8, 0, 0, M.PLANK, 0.3, S_WOOD);
  const SEAM = k.c(0x4b3423, 0.85, 0, 0, M.WOOD_DARK, 0.3, S_WOOD);
  const INNER = k.c(0x9a948a, 0.9, 0, 0, M.WHITE, 0.35, S_STONE);
  const SEAT = k.c(0xe9e1cd, 0.7, 0, 0, M.WHITE, 0.15, S_LEAF);
  const PIPE = k.c(0x8f1c22, 0.6, 0, 0, M.HULL_RED, 0.15, S_LEAF);
  const DASH = k.c(0x1f2023, 0.6, 0.1, 0, M.RUBBER, 0.4);
  const GLASS = k.c(0x2a3a44, 0.03, 0, 0, M.GLASS, 0.02, S_GLASS, true);
  const CHROME = k.c(0xd6dbe1, 0.12, 1, 0, M.METAL, 0.6);
  const { RED, GREEN, LAMP } = lights(k);
  const MOTOR = k.c(0x17181a, 0.35, 0.25, 0, M.RUBBER, 0.6);
  const MOTOR2 = k.c(0xc5c9cd, 0.3, 0.8, 0, M.METAL, 0.6);
  const DARK = k.c(0x34383d, 0.5, 0.6, 0, M.METAL_DARK, 0.8);

  const info = hull(k, {
    x0: 7, L: 65, zc, B: 30, y0: 2, D: 16, bow: 0.45, stern: 0.04, sternW: 0.96, sheer: 3,
    vee: 1, bilge: 4, flare: 0.15, forefoot: 0.65, sternRise: 0, T: 2,
  }, (x, y, _z, l, deck) => {
    if (l > 1) return INNER;
    if (deck) return DECK;
    if (y <= WL) return BOT;
    const ys = Math.round(11 + (x - 7) * 0.05);
    return y === ys - 1 ? STRIPE2 : y === ys || y === ys + 1 ? STRIPE : TOP;
  });
  const fy = (x: number) => info.yt[x] + 1;
  // cockpit: piso de teca, brazolas, banco de trás, dois bancos na frente, console com volante
  k.box(14, 12, 5, 48, 17, 26, 0);
  for (let z = 5; z <= 26; z++) k.box(14, 11, z, 48, 11, z, z % 3 === 0 ? SEAM : TEAK);
  k.box(14, 12, 4, 48, 18, 4, TOP); k.box(14, 12, 27, 48, 18, 27, TOP);
  k.box(13, 12, 5, 13, 18, 26, TOP); k.box(49, 12, 5, 49, 17, 26, DECK);
  k.box(14, 12, 5, 20, 14, 26, SEAT); k.box(14, 15, 5, 15, 18, 26, SEAT); k.box(14, 19, 5, 15, 19, 26, PIPE);
  for (const [z0, z1] of [[7, 13], [18, 24]]) {
    k.box(35, 12, z0, 40, 14, z1, SEAT); k.box(35, 15, z0, 36, 20, z1, SEAT); k.box(35, 21, z0, 36, 21, z1, PIPE);
  }
  k.box(41, 12, 17, 45, 17, 25, DASH);
  for (let y = 16; y <= 23; y++) for (let z = 17; z <= 25; z++) if (Math.abs(Math.hypot(y + .5 - 19.5, z + .5 - 21) - 2.6) < 0.6) k.set(40, y, z, DASH);
  k.set(40, 19, 20, CHROME); k.set(40, 19, 21, CHROME);
  k.box(43, 18, 24, 43, 20, 24, CHROME);
  // para-brisa envolvente com moldura cromada
  for (let y = 18; y <= 24; y++) {
    const xw = 50 - (y - 18);
    for (let z = 3; z <= 28; z++) {
      const x = xw - (z < 6 ? 6 - z : z > 25 ? z - 25 : 0);
      k.set(x, y, z, y === 24 ? CHROME : GLASS);
    }
  }
  // proa: tampa de paiol, cunho, guarda-mancebo baixo, luzes de bordo
  k.box(56, fy(56), 13, 61, fy(56), 18, DARK); k.box(57, fy(56), 14, 60, fy(56), 17, DECK);
  k.box(64, fy(64), 15, 65, fy(64), 16, CHROME);
  rail(k, info, 54, 71, 2, CHROME, 5);
  k.set(66, fy(66), 14, RED); k.set(66, fy(66), 17, GREEN);
  k.light(66.5, fy(66) + 0.5, 13.5, C_RED, 0.2); k.light(66.5, fy(66) + 0.5, 18.5, C_GREEN, 0.2);
  k.box(10, fy(10), 15, 10, 26, 16, CHROME); k.box(10, 27, 15, 10, 27, 16, LAMP); k.light(10.5, 27.5, 16, C_WHITE, 0.35);
  // motor de popa: capô arredondado com faixa prateada, rabeta, placa anticavitação e hélice
  k.box(0, 15, 12, 6, 27, 19, MOTOR);
  for (const y of [26, 27]) for (let z = 12; z <= 19; z++) for (let x = 0; x <= 6; x++) {
    const e = (x === 0 || x === 6 ? 1 : 0) + (z === 12 || z === 19 ? 1 : 0);
    if (e >= (y === 27 ? 1 : 2)) k.set(x, y, z, 0);
  }
  k.box(0, 22, 12, 6, 22, 19, MOTOR2); k.box(0, 24, 14, 0, 25, 17, STRIPE);
  k.box(6, 13, 13, 6, 17, 18, DARK);
  k.box(2, 4, 14, 4, 14, 17, DARK); k.box(0, 8, 12, 6, 8, 19, DARK); k.box(0, 3, 14, 6, 5, 17, DARK);
  k.box(0, 1, 15, 0, 7, 16, MOTOR2); k.box(0, 3, 12, 0, 5, 19, MOTOR2);
  grime(k, WL);
  return k.done();
}

// ---------- barco de passeio (rio): casco baixo e uma estufa de vidro com mesas dentro ----------
function tour(): BoatModel {
  const k = new Kit(30, 7, 7, 4, 2);                      // 120 × 28 × 28
  const nx = k.nx, nz = k.nz, zc = nz / 2, WL = 8;
  const TOP = k.c(0x1d2a40, 0.45, 0.2, 0, M.HULL_NAVY, 0.6);
  const BOT = k.c(0x5c2620, 0.75, 0.1, 0, M.HULL_RED, 0.6);
  const GOLD = k.c(0xc9a14a, 0.35, 0.6, 0, M.GILT, 0.6);
  const WHITE = k.c(0xf0efe9, 0.5, 0.05, 0, M.WHITE, 0.4, S_STONE);
  const WHITE2 = k.c(0xc9cbc7, 0.55, 0.1, 0, M.WHITE, 0.4, S_STONE);
  const DECK = k.c(0x9b7048, 0.8, 0, 0, M.PLANK, 0.3, S_WOOD);
  const SEAM = k.c(0x5a3f28, 0.85, 0, 0, M.WOOD_DARK, 0.3, S_WOOD);
  const INNER = k.c(0x3b3631, 0.9, 0.2, 0, M.METAL_DARK, 0.6);
  const GLASS = k.c(0x9cc0d0, 0.03, 0.1, 0, M.GLASS, 0.04, S_GLASS, true);
  const CARPET = k.c(0x5a2e33, 0.95, 0, 0, M.WOOD_DARK, 0.2, S_LEAF);
  const SEAT = k.c(0xb0302c, 0.8, 0, 0, M.AWNING_R, 0.15, S_LEAF);
  const TABLE = k.c(0xece7da, 0.4, 0, 0, M.WHITE, 0.3, S_STONE);
  const GLOW = k.c(0xffe0a8, 0.3, 0, 0.55, M.LAMP, 0.1, S_GLASS);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const DARK = k.c(0x33383e, 0.55, 0.6, 0, M.METAL_DARK, 0.8);
  const STEEL = k.c(0xa9afb4, 0.3, 0.8, 0, M.METAL, 0.8);
  const ORANGE = k.c(0xf2661b, 0.5, 0.05, 0, M.BOX_ORANGE, 0.3);
  const BLACK = k.c(0x1c1c1f, 0.85, 0.05, 0, M.RUBBER, 0.5);
  const FB = k.c(0x23408f, 0.8, 0, 0, M.AWNING_B, 0.05, S_LEAF);
  const FW = k.c(0xf3f2ee, 0.8, 0, 0, M.WHITE, 0.05, S_LEAF);
  const FR = k.c(0xd42a2f, 0.8, 0, 0, M.AWNING_R, 0.05, S_LEAF);

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 26, y0: 0, D: 12, bow: 0.14, stern: 0.05, sternW: 0.92, sheer: 1.5,
    vee: 0.05, bilge: 3, flare: 0.1, forefoot: 0.35, sternRise: 0.12, T: 2,
  }, (x, y, z, l, deck, yt) => (l > 1 ? INNER : deck ? (z % 4 === 1 ? SEAM : DECK) : y < WL ? BOT : y >= yt ? WHITE : y === yt - 1 ? GOLD : TOP));
  const fy = (x: number) => info.yt[x] + 1;
  // defensa preta correndo pelo costado, logo abaixo do friso dourado
  for (let x = 6; x <= nx - 14; x++) for (const s of [-1, 1]) {
    const z = skinZ(k, x, 9, s);
    if (z >= 0) k.put(x, 9, z + s, BLACK);
  }

  // estufa: mureta branca, vidro curvo dos lados e no teto, costelas brancas a cada 6
  const X0 = 14, X1 = 99, Y0 = 12, YT = 23;
  const INSET = [0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 5];       // recuo do vidro em cada y (de Y0 a YT)
  const hw = (y: number) => 11.5 - INSET[y - Y0];
  const inP = (y: number, z: number) => y >= Y0 && y <= YT && Math.abs(z + 0.5 - zc) <= hw(y);
  for (let x = X0; x <= X1; x++) {
    const rib = (x - X0) % 6 === 0 || x === X1;
    for (let y = Y0; y <= YT; y++) for (let z = 0; z < nz; z++) {
      if (!inP(y, z)) continue;
      const shell = x === X0 || x === X1 || !inP(y, z - 1) || !inP(y, z + 1) || !inP(y + 1, z);
      if (!shell) { k.set(x, y, z, y === Y0 ? CARPET : 0); continue; }
      let c = y <= Y0 + 1 ? WHITE : rib ? WHITE : GLASS;
      if (y === Y0 + 2 && c === GLASS) c = WHITE2;                       // peitoril
      if ((x === X0 || x === X1) && y > Y0 + 1 && Math.abs(z + 0.5 - zc) > 2.5 && (z + 1) % 4 !== 0) c = GLASS;   // vidro nas pontas
      k.set(x, y, z, c);
    }
  }
  // porta de popa (abertura no meio da parede de trás) e o corredor
  k.box(X0, Y0 + 1, zc - 2, X0, Y0 + 7, zc + 1, 0);
  // mesas com bancos dos dois lados (corredor no meio), luminárias penduradas no teto
  for (let x0 = X0 + 3; x0 + 6 <= X1 - 2; x0 += 8) for (const [za, zb] of [[3, 9], [nz - 10, nz - 4]]) {
    k.box(x0, Y0 + 1, za, x0 + 1, Y0 + 2, zb, SEAT); k.box(x0, Y0 + 3, za, x0, Y0 + 5, zb, SEAT);
    k.box(x0 + 5, Y0 + 1, za, x0 + 6, Y0 + 2, zb, SEAT); k.box(x0 + 6, Y0 + 3, za, x0 + 6, Y0 + 5, zb, SEAT);
    k.box(x0 + 3, Y0 + 1, (za + zb) >> 1, x0 + 3, Y0 + 2, (za + zb) >> 1, DARK);
    k.box(x0 + 2, Y0 + 3, za, x0 + 4, Y0 + 3, zb, TABLE);
  }
  for (let x = X0 + 6; x < X1 - 4; x += 12) { k.box(x, YT - 1, zc - 1, x + 1, YT - 1, zc, GLOW); k.light(x + 1, YT - 1, zc, C_WHITE, 0.12); }

  // casa do piloto na frente, um pouco mais alta, com para-brisa inclinado
  for (let x = 98; x <= 106; x++) {
    const ytop = x <= 103 ? 26 : 26 - (x - 103);
    for (let y = Y0; y <= ytop; y++) for (let z = 7; z <= nz - 8; z++) {
      const e = z === 7 || z === nz - 8 || x === 98 || y === ytop || x === 106;
      if (!e && x > 98) { k.set(x, y, z, y === Y0 ? CARPET : 0); continue; }
      let c = WHITE;
      if (y >= 19 && y <= ytop - 1 && y < 26) c = x >= 104 ? WIN : (x + z) % 5 ? WIN : WHITE;
      if (y === ytop) c = x >= 104 ? WIN : WHITE2;
      if (x === 98 && y < 24) continue;                                    // o fundo encosta na estufa
      k.set(x, y, z, c);
    }
  }
  k.box(98, 27, 6, 104, 27, nz - 7, WHITE2);
  k.box(103, 27, 6, 104, 27, 6, RED); k.box(103, 27, nz - 7, 104, 27, nz - 7, GREEN);
  k.light(104.5, 27.5, 5.5, C_RED, 0.35); k.light(104.5, 27.5, nz - 5.5, C_GREEN, 0.35);
  // proa: guarda-corpo, cabeços, mastro curto com a luz branca
  rail(k, info, 106, nx - 1, 3, STEEL, 4);
  for (const z of [6, nz - 8]) k.box(110, fy(110), z, 111, fy(110) + 1, z + 1, DARK);
  k.box(114, fy(114), zc - 1, 114, fy(114) + 9, zc, STEEL);
  k.box(114, fy(114) + 10, zc - 1, 114, fy(114) + 10, zc, LAMP); k.light(114.5, fy(114) + 11, zc, C_WHITE, 0.6);
  // popa: convés aberto com guarda-corpo, bancos, boias e a bandeira
  rail(k, info, 0, X0 - 1, 4, STEEL, 4);
  for (const z of [4, nz - 6]) for (let x = 3; x <= 10; x++) { k.set(x, fy(x), z, DECK); k.set(x, fy(x), z + 1, DECK); }
  for (const z of [zc - 6, zc + 4]) for (let dy = 0; dy < 3; dy++) for (let dz = 0; dz < 3; dz++) {
    if (dz === 1 && dy === 1) continue;
    k.set(X0 - 1, 15 + dy, z + dz, (dz + dy) & 1 ? ORANGE : WHITE);
  }
  k.box(2, fy(2), zc - 1, 2, 27, zc - 1, STEEL);
  for (let y = 22; y <= 26; y++) for (let x = 3; x <= 11; x++) k.set(x, y, zc - 1, x <= 5 ? FB : x <= 8 ? FW : FR);
  k.box(1, fy(1), zc - 2, 1, fy(1) + 3, zc + 1, DARK);
  grime(k, WL);
  weather(k, [DECK, WHITE, STEEL], 18, 12);
  return k.done();
}

// ---------- péniche: barcaça comprida de canal, porão aberto com areia e a casinha do barqueiro na popa ----------
function barge(): BoatModel {
  const k = new Kit(34, 7, 6, 4, 2);                      // 136 × 28 × 24
  const nx = k.nx, nz = k.nz, zc = nz / 2, WL = 8;
  const TOP = k.c(0x1c1d20, 0.6, 0.25, 0, M.METAL_DARK, 0.75);
  const BOT = k.c(0x4a2a22, 0.8, 0.1, 0, M.HULL_RED, 0.75);
  const STRAKE = k.c(0xa42a25, 0.6, 0.15, 0, M.HULL_RED, 0.75);
  const RIM = k.c(0xe8e6df, 0.55, 0.05, 0, M.WHITE, 0.6, S_STONE);
  const DECK = k.c(0x5c5f5a, 0.8, 0.3, 0, M.METAL_DARK, 0.7);
  const INNER = k.c(0x3a342e, 0.9, 0.2, 0, M.METAL_DARK, 0.7);
  const COAM = k.c(0x2f4a3a, 0.6, 0.2, 0, M.HULL_GREEN, 0.7);
  const SAND = k.c(0xe0be7a, 0.95, 0, 0, M.SAND, 0.03, S_SAND);
  const SAND2 = k.c(0xcfa964, 0.95, 0, 0, M.SAND, 0.03, S_SAND);
  const WHITE = k.c(0xf1efe8, 0.5, 0.05, 0, M.WHITE, 0.45, S_STONE);
  const TRIM = k.c(0x24467a, 0.5, 0.1, 0, M.HULL_NAVY, 0.5);
  const WOOD = k.c(0x8a5a33, 0.6, 0, 0, M.PLANK, 0.35, S_WOOD);
  const { WIN, WINL } = windows(k);
  const { RED, GREEN, LAMP } = lights(k);
  const DARK = k.c(0x33383e, 0.55, 0.6, 0, M.METAL_DARK, 0.8);
  const STEEL = k.c(0x8e959b, 0.42, 0.75, 0, M.METAL, 0.8);
  const POT = k.c(0xa85a3a, 0.85, 0, 0, M.BRICK, 0.3, S_STONE);
  const LEAF = k.c(0x3f8a3a, 0.9, 0, 0, M.LEAF_A, 0.02, S_LEAF);
  const BLOOM = k.c(0xd23a4a, 0.8, 0, 0, M.LEAF_PINK, 0.02, S_LEAF);
  const TYRE = k.c(0x18181a, 0.9, 0, 0, M.RUBBER, 0.5);
  const FB = k.c(0x23408f, 0.8, 0, 0, M.AWNING_B, 0.05, S_LEAF);
  const FW = k.c(0xf3f2ee, 0.8, 0, 0, M.WHITE, 0.05, S_LEAF);
  const FR = k.c(0xd42a2f, 0.8, 0, 0, M.AWNING_R, 0.05, S_LEAF);

  const info = hull(k, {
    x0: 0, L: nx, zc, B: 22, y0: 0, D: 15, bow: 0.07, stern: 0.06, sternW: 0.85, sheer: 2,
    vee: 0.02, bilge: 2, flare: 0.08, forefoot: 0.3, sternRise: 0.25, T: 2,
  }, (_x, y, _z, l, deck, yt) => (l > 1 ? INNER : deck ? DECK : y < WL ? BOT : y >= yt ? RIM : y === yt - 1 ? STRAKE : TOP));
  const yt = info.yt, fy = (x: number) => yt[x] + 1;
  // leme
  k.box(0, 2, zc - 1, 2, 11, zc, DARK, true);

  // porão aberto: tira o convés, piso lá embaixo, braçola verde em volta e a areia em dois montes
  const HX0 = 28, HX1 = 110, HZ0 = 4, HZ1 = nz - 5;
  for (let x = HX0; x <= HX1; x++) for (let z = HZ0; z <= HZ1; z++) {
    for (let y = 3; y <= yt[x]; y++) k.set(x, y, z, 0);
    k.set(x, 3, z, INNER);
  }
  for (let x = HX0 - 1; x <= HX1 + 1; x++) for (let z = HZ0 - 1; z <= HZ1 + 1; z++) {
    if (x >= HX0 && x <= HX1 && z >= HZ0 && z <= HZ1) continue;
    for (let y = 4; y <= yt[x] + 3; y++) k.set(x, y, z, y > yt[x] ? COAM : INNER);
  }
  const heap = (x: number, z: number) => {
    const a = Math.max(0, 1 - Math.hypot((x - 52) / 26, (z + 0.5 - zc) / 13));
    const b = Math.max(0, 1 - Math.hypot((x - 88) / 24, (z + 0.5 - zc) / 12));
    return 10 + Math.max(a, b) * 11 + vn(x * 0.25, z * 0.25, 3) * 1.6;
  };
  for (let x = HX0; x <= HX1; x++) for (let z = HZ0; z <= HZ1; z++) {
    const h = Math.min(k.ny - 2, Math.round(heap(x, z)));
    for (let y = 4; y <= h; y++) k.set(x, y, z, hash3(x >> 1, y, z >> 1, 17) < 0.3 ? SAND2 : SAND);
  }
  // passadiço dos dois lados do porão
  for (let x = HX0; x <= HX1; x++) for (const z of [HZ0 - 2, HZ1 + 2]) k.set(x, yt[x], z, DECK);

  // casa do barqueiro na popa: paredes brancas com friso azul, janelas, porta de madeira
  const CX0 = 6, CX1 = 25, CY0 = fy(15), CY1 = CY0 + 5;
  for (let x = CX0; x <= CX1; x++) for (let y = CY0; y <= CY1; y++) for (let z = 3; z <= nz - 4; z++) {
    const e = x === CX0 || x === CX1 || z === 3 || z === nz - 4;
    if (!e) { k.set(x, y, z, 0); continue; }
    let c = y === CY1 ? TRIM : WHITE;
    const along = z === 3 || z === nz - 4;
    if (along && y >= CY0 + 2 && y <= CY0 + 3 && x % 5 !== 0 && x > CX0 + 1 && x < CX1 - 1) c = (x / 5 | 0) % 2 ? WINL : WIN;
    if (x === CX1 && y <= CY0 + 4 && Math.abs(z + 0.5 - zc) < 2) c = WOOD;
    k.set(x, y, z, c);
  }
  k.box(CX0 - 1, CY1 + 1, 2, CX1 + 1, CY1 + 1, nz - 3, DARK);
  // casa do leme em cima, com vidro em volta
  const WY0 = CY1 + 2, WY1 = WY0 + 4;
  for (let x = 9; x <= 19; x++) for (let y = WY0; y <= WY1; y++) for (let z = 6; z <= nz - 7; z++) {
    const e = x === 9 || x === 19 || z === 6 || z === nz - 7;
    if (!e) { k.set(x, y, z, 0); continue; }
    const corner = (x === 9 || x === 19) && (z === 6 || z === nz - 7);
    k.set(x, y, z, y === WY0 || corner ? WHITE : y === WY1 ? TRIM : WIN);
  }
  k.box(8, WY1 + 1, 5, 20, WY1 + 1, nz - 6, TRIM);
  k.box(18, WY1 + 1, 5, 19, WY1 + 1, 5, RED); k.box(18, WY1 + 1, nz - 6, 19, WY1 + 1, nz - 6, GREEN);
  k.light(19.5, WY1 + 1.5, 4.5, C_RED, 0.3); k.light(19.5, WY1 + 1.5, nz - 4.5, C_GREEN, 0.3);
  // vasos de flor em volta da casa do leme
  for (let x = 6; x <= 24; x += 3) for (const z of [3, nz - 4]) {
    if (x > 20) continue;
    k.set(x, CY1 + 2, z, POT); k.set(x + 1, CY1 + 2, z, POT);
    for (let dx = 0; dx <= 1; dx++) for (let dy = 3; dy <= 4; dy++) k.set(x + dx, CY1 + dy, z, hash3(x + dx, dy, z, 4) < 0.35 ? BLOOM : LEAF);
  }
  // mastro dobrável na proa com a luz branca; cabeços e molinete; pneus pendurados no costado
  const bx = nx - 10;
  k.box(bx, fy(bx), zc - 1, bx, fy(bx) + 9, zc, STEEL);
  k.box(bx, fy(bx) + 10, zc - 1, bx, fy(bx) + 10, zc, LAMP); k.light(bx + 0.5, fy(bx) + 11, zc, C_WHITE, 0.6);
  for (const z of [4, nz - 6]) k.box(nx - 16, fy(nx - 16), z, nx - 15, fy(nx - 16) + 2, z + 1, DARK);
  k.cyl(2, zc - 4, zc + 3, nx - 6, fy(nx - 6) + 1, 1.6, DARK);
  for (const x0 of [16, 44, 72, 126]) for (const s of [-1, 1]) {
    const z = skinZ(k, x0, 11, s);
    if (z < 0) continue;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      const r = Math.hypot(dx, dy);
      if (r >= 1 && r <= 2.3) k.put(x0 + dx, 11 + dy, z + s, TYRE);
    }
  }
  // bandeira na popa
  k.box(2, fy(2), zc, 2, 27, zc, STEEL);
  for (let y = 23; y <= 26; y++) for (let x = 3; x <= 10; x++) k.set(x, y, zc, x <= 5 ? FB : x <= 7 ? FW : FR);
  name(k, 'ALBATROS', nx - 20, 12, RIM, [TOP]);
  sternName(k, 'ALBATROS', zc, 12, RIM, [TOP]);
  for (let i = 0; i < 14; i++) streak(k, 8 + ((hash3(i, 5, 2, 3) * 118) | 0), 13, i & 1 ? 1 : -1, 2 + ((hash3(i, 6, 4, 3) * 4) | 0), 40);
  grime(k, WL);
  weather(k, [DECK, COAM, TOP], 30, 21);
  return k.done();
}

export const BOAT_MAKERS: Record<BoatKind, () => BoatModel> = { cargo, ferry, sail, fish, speed: speedboat, tour, barge };
