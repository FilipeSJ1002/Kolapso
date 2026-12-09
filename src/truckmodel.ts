// Caminhão-monstro de voxel fino (1/8 do voxel do mundo). A carroceria é a mesma receita de picape dos
// carros, só que lá no alto, em cima de um chassi à mostra: longarinas, eixos rígidos com diferencial,
// molas helicoidais amarelas em volta de amortecedores cromados, braços de ligação e cardã cromado.
// Por cima: para-lamas largos sobre os pneus, barra de luz no teto, escapamentos cromados atrás da cabine,
// blower no capô e chamas pintadas na lataria. As rodas são malhas à parte (giram e esterçam): pneu de
// cravos em V com relevo de verdade (até no ombro) e aro amarelo com beadlock de parafusos.
import {
  buildVehicle, basePalette, finish, rng, pe, type VModel,
  PAINT, PAINT2, TRIM, CHROME, GRILLE, TIRE, TREAD, RIM, RIMD, UNDER, ENGINE, HEAD,
} from './vehmodel';

/** Medidas em voxels finos: comprimento da carroceria, eixos (a partir da traseira), centro das rodas, bitola, raio e largura do pneu. */
export const MT = { L: 72, AXF: 57.76, AXR: 14.24, WY: 13.6, TRACK: 25.8, R: 13.6, TW: 11 };
/** laranja das chamas (entrada a mais da paleta) */
export const FLAME = 27;

export interface Monster {
  body: VModel;
  wheel: VModel;
  /** centro da carroceria (x no comprimento, z na largura), em voxels do modelo */
  cx: number; cz: number;
  /** faróis, barra de luz e lanternas (voxels do modelo) */
  heads: [number, number, number][];
  bar: [number, number, number];
  tails: [number, number, number][];
}

export function buildMonster(paint = 0xd3242c, paint2 = 0xf5c022): Monster {
  const b = buildVehicle('monster', { paint, paint2, seed: 5, raw: true, seats: 0x2b2a2e });
  const PX = 3;                                    // folga na frente e atrás (para-choques de tubo)
  const nx = b.nx + PX * 2, ny = b.ny + 4, nz = 66;
  const oz = Math.floor((nz - b.nz) / 2);
  const N = nx * ny * nz;
  const vox = new Uint8Array(N), shade = new Uint8Array(N);
  const idx = (x: number, y: number, z: number) => x + nx * (z + nz * y);
  for (let y = 0; y < b.ny; y++) for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
    const c = b.vox[x + b.nx * (z + b.nz * y)];
    if (c) vox[idx(x + PX, y, z + oz)] = c;
  }
  const pal = b.pal;
  pal[FLAME] = pe(0xf26419, 0.3, 0.2);
  const X0 = PX + 1;                               // x do modelo onde começa o perfil (MX = 1 em buildVehicle)
  const zc = nz / 2, WY = MT.WY, L = MT.L;
  const inb = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz;
  const get = (x: number, y: number, z: number) => (inb(x, y, z) ? vox[idx(x, y, z)] : 0);
  const put = (x: number, y: number, z: number, c: number, force = false) => {
    if (inb(x, y, z) && (force || !vox[idx(x, y, z)])) vox[idx(x, y, z)] = c;
  };
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number, force = false) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) put(x, y, z, c, force);
  };
  /** cilindro de raio r entre dois pontos (centros em coordenadas contínuas) */
  const tube = (a: number[], e: number[], r: number, c: number, force = false) => {
    const [ax, ay, az] = a, [bx, by, bz] = e;
    const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dy * dy + dz * dz || 1;
    for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.ceil(Math.max(ay, by) + r); y++)
      for (let z = Math.floor(Math.min(az, bz) - r); z <= Math.ceil(Math.max(az, bz) + r); z++)
        for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.ceil(Math.max(ax, bx) + r); x++) {
          const px = x + .5 - ax, py = y + .5 - ay, pz = z + .5 - az;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / L2));
          const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t;
          if (qx * qx + qy * qy + qz * qz <= r * r) put(x, y, z, c, force);
        }
  };

  // ---------- chamas na lataria (antes das outras peças: só pinta a casca da carroceria) ----------
  const tongues = [
    { y0: 29.2, len: 31, w: 2.3, ph: 0.0 },
    { y0: 31.8, len: 45, w: 2.8, ph: 1.7 },
    { y0: 34.4, len: 37, w: 2.5, ph: 3.1 },
    { y0: 36.6, len: 25, w: 1.9, ph: 4.4 },
  ];
  const flame = (px: number, yc: number) => {
    const t = L - px;
    let best = 0;
    for (const g of tongues) {
      if (t < 0 || t > g.len) continue;
      const u = t / g.len;
      const cy = g.y0 + u * 1.6 + Math.sin(t * 0.2 + g.ph) * 1.1 * u;
      const w = g.w * Math.pow(1 - u, 0.75) + 0.3;
      const d = Math.abs(yc - cy);
      if (d < w * 0.48) return 2;
      if (d < w) best = 1;
    }
    return best;
  };
  for (let y = 26; y < 40; y++) for (let z = 0; z < nz; z++) for (let x = X0; x < X0 + L; x++) {
    const i = idx(x, y, z);
    if (vox[i] !== PAINT) continue;
    const so = z + .5 > zc ? 1 : -1;
    if (get(x, y, z + so)) continue;                 // só a pele virada para o lado
    const f = flame(x - X0 + .5, y + .5);
    if (f) vox[i] = f === 2 ? FLAME : PAINT2;
  }

  // ---------- chassi ----------
  const yF0 = 21, yF1 = 25;
  box(X0 + 2, yF0, zc - 10, X0 + L - 3, yF1, zc - 8, ENGINE);           // longarinas
  box(X0 + 2, yF0, zc + 7, X0 + L - 3, yF1, zc + 9, ENGINE);
  for (const xm of [X0 + 6, X0 + 29, X0 + 47, X0 + 66]) box(xm, yF0 + 1, zc - 8, xm + 1, yF1 - 1, zc + 7, ENGINE);
  // motor/câmbio embaixo do capô e caixa de transferência no meio
  box(X0 + 47, 19, zc - 5, X0 + 66, 25, zc + 4, ENGINE);
  const tcX = X0 + 40;
  box(tcX - 4, 18, zc - 3, tcX + 4, 24, zc + 2, ENGINE);
  // eixos rígidos, diferencial, cubos, braços, molas
  for (const ax of [X0 + MT.AXR, X0 + MT.AXF]) {
    const toC = ax < X0 + L / 2 ? 1 : -1;          // para o meio do caminhão
    tube([ax, WY, zc - 21], [ax, WY, zc + 21], 2.3, UNDER);
    tube([ax, WY + 0.3, zc + 2.5], [ax, WY + 0.3, zc + 2.5], 5, ENGINE);                // abóbora
    tube([ax + toC * 4.2, WY + 0.3, zc + 2.5], [ax + toC * 5.1, WY + 0.3, zc + 2.5], 3.3, CHROME, true);   // tampa cromada
    for (const s of [-1, 1]) {
      tube([ax, WY, zc + s * 16.5], [ax, WY, zc + s * 20.6], 3.4, UNDER);             // cubo / manga
      tube([ax, WY - 1.2, zc + s * 11], [ax + toC * 17, yF0 + 0.6, zc + s * 8.5], 0.95, ENGINE);   // braço de baixo
      tube([ax, WY + 2.6, zc + s * 5.5], [ax + toC * 13, yF0 + 1.5, zc + s * 4.5], 0.85, ENGINE);  // braço de cima
      // torre do amortecedor presa na longarina
      box(Math.floor(ax - 7), yF1 - 1, s < 0 ? zc - 17 : zc + 9, Math.ceil(ax + 7), yF1, s < 0 ? zc - 10 : zc + 16, ENGINE);
      // dois conjuntos mola + amortecedor por roda
      for (const ox of [-4.5, 4.5]) {
        const cx = ax + ox, cz = zc + s * 13.5, y0 = Math.ceil(WY + 2), y1 = yF1 - 2;
        for (let y = y0; y <= y1; y++) for (let z = Math.floor(cz - 3.2); z <= cz + 3.2; z++) for (let x = Math.floor(cx - 3.2); x <= cx + 3.2; x++) {
          const dx = x + .5 - cx, dz = z + .5 - cz, r = Math.hypot(dx, dz);
          if (r < 1.25) put(x, y, z, y < (y0 + y1) / 2 ? UNDER : CHROME);
          else if (r >= 1.7 && r <= 3.0) {
            const a = Math.atan2(dz, dx), ph = (y + .5) * (Math.PI * 2 / 3.4);
            if (Math.cos(a - ph) > 0.3) put(x, y, z, PAINT2);
          }
        }
      }
    }
  }
  // cardã cromado
  tube([X0 + MT.AXR + 5, WY + 0.6, zc + 2.5], [tcX - 4, 20.5, zc], 1.15, CHROME);
  tube([tcX + 4, 20.5, zc], [X0 + MT.AXF - 5, WY + 0.6, zc + 2.5], 1.15, CHROME);

  // ---------- para-lamas largos sobre os pneus ----------
  for (const ax of [X0 + MT.AXR, X0 + MT.AXF]) {
    const R0 = MT.R + 1.6, R1 = MT.R + 4.3;
    for (let y = Math.floor(WY + 5); y < ny; y++) for (let x = Math.floor(ax - R1 - 1); x <= ax + R1 + 1; x++) {
      const r = Math.hypot(x + .5 - ax, y + .5 - WY);
      if (r < R0 || r > R1) continue;
      for (let k = 17; k <= 30; k++) for (const s of [-1, 1]) {
        const z = s < 0 ? zc - 1 - k : zc + k;
        const c = k >= 29 || r < R0 + 0.9 ? TRIM : PAINT;
        put(x, y, z, c);
      }
    }
  }

  // ---------- para-choques de tubo (frente e trás), presos no chassi ----------
  for (const [xb, xf] of [[X0 + L + 1.2, X0 + L - 2], [X0 - 1.6, X0 + 2]]) {
    tube([xb, 27.2, zc - 17], [xb, 27.2, zc + 17], 1.6, CHROME);
    for (const s of [-1, 1]) {
      tube([xb, 27.2, zc + s * 17], [xf, 23, zc + s * 18.5], 1.2, CHROME);
      tube([xb, 27.2, zc + s * 8.5], [xf, 23, zc + s * 8.5], 1.1, ENGINE);
    }
  }

  // ---------- barra de luz no teto ----------
  const barX = X0 + 41, barY = 50;
  box(barX - 1, barY, zc - 15, barX + 1, barY + 2, zc + 14, TRIM, true);
  box(barX - 1, barY - 1, zc - 13, barX, barY - 1, zc - 12, TRIM);
  box(barX - 1, barY - 1, zc + 11, barX, barY - 1, zc + 12, TRIM);
  for (const cc of [-12, -6, 0, 6, 12]) for (let z = 0; z < nz; z++) for (let y = barY; y <= barY + 1; y++)
    if (Math.abs(z + .5 - (zc + cc)) < 2.15) put(barX + 1, y, z, HEAD, true);

  // ---------- escapamentos cromados atrás da cabine ----------
  for (const s of [-1, 1]) {
    const ez = zc + s * 15.5, ex = X0 + 28.5;
    tube([ex, 33, ez], [ex, ny - 3.6, ez], 1.45, CHROME);
    tube([ex, ny - 3.4, ez], [ex, ny - 2.6, ez], 1.45, TRIM, true);
  }

  // ---------- blower no capô ----------
  {
    const x0 = X0 + 55, x1 = X0 + 64;
    let hy = 0;
    for (let x = x0; x <= x1; x++) for (let y = ny - 1; y > 0; y--) if (get(x, y, Math.floor(zc))) { hy = Math.max(hy, y); break; }
    const y0 = hy + 1;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y0 + 3; y++) for (let z = zc - 5; z <= zc + 4; z++)
      put(x, y, z, (z === zc - 5 || z === zc + 4) && (x & 1) ? GRILLE : CHROME, true);    // caixa com aletas
    for (let x = x0 + 1; x <= x1 - 2; x++) for (let y = y0 + 4; y <= y0 + 7; y++) for (let z = zc - 4; z <= zc + 3; z++) {
      const front = x === x1 - 2;
      const inner = z > zc - 4 && z < zc + 3 && y > y0 + 4 && y < y0 + 7;
      put(x, y, z, front ? (inner ? ((y & 1) ? GRILLE : TRIM) : CHROME) : PAINT, true);   // tomada de ar
    }
  }

  const body: VModel = { kind: 'monster', nx, ny, nz, vox, shade, pal, count: 0, wheels: [], floorY: 0 };
  finish(body, rng(5), false);
  const cz = zc, cx = X0 + L / 2;
  return {
    body, wheel: buildMonsterWheel(paint, paint2), cx, cz,
    heads: [[X0 + L - 0.5, 36.4, zc - 14.3], [X0 + L - 0.5, 36.4, zc + 14.3]],
    bar: [barX + 2, barY + 1.5, zc],
    tails: [[X0 + 0.5, 37.3, zc - 17.3], [X0 + 0.5, 37.3, zc + 17.3]],
  };
}

/** Roda do monstro: x é o eixo (x = nx-1 é o lado de fora), círculo em y/z, centro no meio da grade. */
export function buildMonsterWheel(paint = 0xd3242c, paint2 = 0xf5c022): VModel {
  const pal = basePalette(paint, paint2, 0x2b2a2e);
  const R = MT.R, TW = MT.TW, n = 30, c = n / 2;
  const nx = TW, ny = n, nz = n;
  const N = nx * ny * nz, vox = new Uint8Array(N), shade = new Uint8Array(N);
  const idx = (x: number, y: number, z: number) => x + nx * (z + nz * y);
  const NL = 16, RR = 6.6, OUT = nx - 1;
  const R2 = rng(29);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
    const dy = y + .5 - c, dz = z + .5 - c, r = Math.hypot(dy, dz), a = Math.atan2(dy, dz);
    if (r > R + 0.05) continue;
    for (let x = 0; x < nx; x++) {
      const u = ((x + .5) / nx) * 2 - 1, au = Math.abs(u);
      const side = x === 0 || x === OUT;
      let col = 0;
      if (r >= RR) {
        // pneu: carcaça com ombro arredondado, cravos em V (sulco no meio) que descem pelo flanco
        const rC = R - 1.8 - (au > 0.6 ? (au - 0.6) * 2.4 : 0);
        const ph = (a / (Math.PI * 2)) * NL + 0.32 * au;
        const lug = ((ph % 1) + 1) % 1 < 0.47 && au > 0.1;
        if (!side) {
          if (r <= rC) col = TIRE;
          else if (lug && r <= R - (au > 0.75 ? (au - 0.75) * 3 : 0)) col = TREAD;
        } else if (lug && r > R - 4.3 && r <= R - 0.8) col = TREAD;
        // aro: borda (beadlock) cobrindo o talão do lado de fora, com parafusos
        if (x >= OUT - 2 && r < RR + 0.45) col = x === OUT ? 0 : RIM;
      } else {
        if (x === OUT) {
          // parafusos do beadlock e o miolo cromado saltado
          const bolt = (((a / (Math.PI * 2)) * 18 % 1) + 1) % 1 < 0.34 && Math.abs(r - (RR - 0.55)) < 0.6;
          if (bolt) col = CHROME;
          else if (r < 1.6) col = CHROME;
        } else if (x === OUT - 1 || x === OUT - 2) {
          if (r >= RR - 1.15) col = RIM;                           // lábio do aro
          else if (r < 2.1) col = CHROME;                          // tampa do cubo
          else if (x === OUT - 2) {
            const nut = (((a / (Math.PI * 2)) * 8 + 0.5) % 1 + 1) % 1 < 0.32 && Math.abs(r - 2.9) < 0.75;
            if (nut) col = RIMD;
          }
        } else if (x === OUT - 3) {
          // disco amarelo com 8 furos
          const k = Math.round((a / (Math.PI * 2)) * 8), ha = (k / 8) * Math.PI * 2;
          const hx = Math.cos(ha) * 4.1, hy = Math.sin(ha) * 4.1;
          const hole = Math.hypot(dz - hx, dy - hy) < 1.3;
          col = hole ? 0 : PAINT2;
        } else if (x === OUT - 4) col = RIMD;                    // fundo escuro (aparece pelos furos)
        else if (x === 1 && r >= RR - 1.2) col = RIMD;           // lado de dentro
        else if (x === 2) col = RIMD;
      }
      if (col) vox[idx(x, y, z)] = col;
    }
  }
  let cnt = 0;
  for (let i = 0; i < N; i++) {
    const v = vox[i];
    if (!v) continue;
    cnt++;
    if (v === TIRE || v === TREAD) shade[i] = 20 + Math.floor(R2() * 45);   // poeira no pneu
  }
  return { kind: 'monster', nx, ny, nz, vox, shade, pal, count: cnt, wheels: [], floorY: 0 };
}
