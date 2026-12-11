import { fastBounds } from './mesher';
// Malha dos veículos de voxel fino: faces vizinhas iguais viram um retângulo só (malha gulosa), com
// oclusão de ambiente nos cantos e normal "lisa" (o gradiente da ocupação borrada): o para-brisa em degraus
// reflete como um vidro inclinado só, mas o contorno continua feito de cubinhos.
// A variação de cor de cada voxelzinho e o brilho de pintura, cromo e vidro ficam no shader; a cor da
// pintura é um uniforme do material (a mesma malha serve para um carro de qualquer cor).
import * as THREE from 'three';
import { VS, type VModel, type PalE } from './vehmodel';
import { U, CLOUD_GLSL, quakeify } from './render';

const DIRT = [0x6a, 0x61, 0x56], CHAR = [0x17, 0x13, 0x10];

/** Cor fixa (sRGB 0..255), material e peso da pintura de um voxel com sombreado (sujeira < 128, queimado >= 128). */
function shadeOf(p: PalE, sh: number, out: Float32Array) {
  const pw = p.pw ?? 0;
  let r = pw ? 0 : (p.c >> 16) & 255, g = pw ? 0 : (p.c >> 8) & 255, b = pw ? 0 : p.c & 255;
  let rough = p.r, metal = p.m, emi = p.e, w = pw;
  if (sh > 0 && sh < 128) {
    const k = (sh / 127) * 0.45;
    r += (DIRT[0] - r) * k; g += (DIRT[1] - g) * k; b += (DIRT[2] - b) * k; w *= 1 - k;
    rough += (0.9 - rough) * k * 0.8;
  } else if (sh >= 128) {
    const k = 0.5 + ((sh - 128) / 127) * 0.47;
    r += (CHAR[0] - r) * k; g += (CHAR[1] - g) * k; b += (CHAR[2] - b) * k; w *= 1 - k;
    rough = 0.95; metal = 0.05; emi = 0;
  }
  out[0] = r; out[1] = g; out[2] = b; out[3] = rough; out[4] = metal; out[5] = emi; out[6] = w;
}

/** Buffers que crescem (sem arrays de número no meio do caminho). */
class Out {
  nv = 0; ni = 0; cap = 0;
  pos = new Float32Array(0); nrm = new Int8Array(0); fn = new Int8Array(0); col = new Uint8Array(0); mat = new Uint8Array(0);
  idx = new Uint32Array(0);
  quad() {
    if (this.nv + 4 > this.cap) {
      const c = Math.max(1024, this.cap * 2);
      const g = <T extends Float32Array | Int8Array | Uint8Array>(a: T, k: number, C: new (n: number) => T) => { const b = new C(c * k); b.set(a); return b; };
      this.pos = g(this.pos, 3, Float32Array); this.nrm = g(this.nrm, 3, Int8Array); this.fn = g(this.fn, 3, Int8Array);
      this.col = g(this.col, 4, Uint8Array); this.mat = g(this.mat, 4, Uint8Array);
      const ni = new Uint32Array(c * 1.5); ni.set(this.idx); this.idx = ni;
      this.cap = c;
    }
  }
  geo() {
    const g = new THREE.BufferGeometry(), n = this.nv;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, n * 3), 3, true));
    g.setAttribute('fnrm', new THREE.BufferAttribute(this.fn.slice(0, n * 3), 3, true));
    g.setAttribute('vcol', new THREE.BufferAttribute(this.col.slice(0, n * 4), 4, true));
    g.setAttribute('vmat', new THREE.BufferAttribute(this.mat.slice(0, n * 4), 4, true));
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? this.idx.slice(0, this.ni) : Uint16Array.from(this.idx.subarray(0, this.ni)), 1));
    fastBounds(g);
    return g;
  }
}

const AO_L = [0.42 * 255, 0.62 * 255, 0.82 * 255, 255];
const NQ = 12;

/** Malha gulosa de um modelo: [opaca, vidro, nº de retângulos].
 *  xr: só as faces dos voxels com x em [xr[0], xr[1]) (fatia de um modelo grande: os vizinhos de fora da
 *  fatia ainda tapam faces e entram na oclusão e na normal lisa).
 *  opt.faceW: quanto a normal lisa puxa para a da face (menos = curva mais lisa; barco grande usa menos).
 *  opt.minDot: a normal lisa só vale se concordar com a face pelo menos isso (casco: quase 0, para o
 *  degrau de uma curva suave não virar uma face lisa de frente).
 *  opt.softAO: oclusão tirada da ocupação borrada (degrau de 1 não escurece; canto de parede escurece
 *  em 2–3 voxels) em vez dos 3 vizinhos do canto. */
export interface MeshOpt { faceW?: number; minDot?: number; softAO?: boolean }
export function meshVehicle(m: VModel, xr?: [number, number], opt: MeshOpt = {}): [THREE.BufferGeometry, THREE.BufferGeometry, number] {
  const { nx, ny, nz, vox, shade, pal } = m;
  const faceW = opt.faceW ?? 0.6, minDot = opt.minDot ?? 0.2, softAO = !!opt.softAO;
  const xlo = xr ? xr[0] : 0, xhi = xr ? xr[1] : nx;
  // grade com borda de 1 (sem conferir limites no laço)
  const PX = nx + 2, PZ = nz + 2, PY = ny + 2, SYp = PX * PZ, NP = SYp * PY;
  const P = new Uint8Array(NP), SH = new Uint8Array(NP);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
    const o = nx * (z + nz * y), po = 1 + PX * (z + 1) + SYp * (y + 1);
    P.set(vox.subarray(o, o + nx), po);
    SH.set(shade.subarray(o, o + nx), po);
  }
  const OPQ = new Uint8Array(256), GLS = new Uint8Array(256);
  for (let k = 1; k < pal.length; k++) if (pal[k]) { GLS[k] = pal[k].glass ? 1 : 0; OPQ[k] = pal[k].glass ? 0 : 1; }
  // ocupação borrada (caixa de 5, duas vezes por eixo)
  let F = new Float32Array(NP), T = new Float32Array(NP);
  for (let i = 0; i < NP; i++) F[i] = P[i] ? 1 : 0;
  const blur = (st: number, len: number, bases: Int32Array) => {
    for (let b = 0; b < bases.length; b++) {
      const base = bases[b];
      let acc = F[base] + (len > 1 ? F[base + st] : 0) + (len > 2 ? F[base + 2 * st] : 0);
      for (let k = 0; k < len; k++) {
        T[base + k * st] = acc * 0.2;
        if (k + 3 < len) acc += F[base + (k + 3) * st];
        if (k - 2 >= 0) acc -= F[base + (k - 2) * st];
      }
    }
    const t = F; F = T; T = t;
  };
  const bx = new Int32Array(PY * PZ), bz = new Int32Array(PY * PX), by = new Int32Array(PZ * PX);
  { let n = 0; for (let y = 0; y < PY; y++) for (let z = 0; z < PZ; z++) bx[n++] = PX * z + SYp * y; }
  { let n = 0; for (let y = 0; y < PY; y++) for (let x = 0; x < PX; x++) bz[n++] = x + SYp * y; }
  { let n = 0; for (let z = 0; z < PZ; z++) for (let x = 0; x < PX; x++) by[n++] = x + PX * z; }
  for (let r = 0; r < 2; r++) { blur(1, PX, bx); blur(PX, PZ, bz); blur(SYp, PY, by); }

  const bo = new Out(), bg = new Out();
  const dims = [nx, ny, nz], st = [1, SYp, PX];
  const sv = new Float32Array(7);
  let quads = 0;
  for (let a = 0; a < 3; a++) {
    const ua = (a + 1) % 3, va = (a + 2) % 3;
    const nu = dims[ua], nv = dims[va], nq = dims[a];
    const sa = st[a], su = st[ua], sV = st[va];
    const mask = new Int32Array(nu * nv), nmask = new Int32Array(nu * nv);
    for (let s = -1; s <= 1; s += 2) {
      const fo = s * sa;
      for (let q = 0; q < nq; q++) {
        if (a === 0 && (q < xlo || q >= xhi)) continue;
        let anyF = false;
        const iq = (q + 1) * sa + su + sV;
        // (a máscara volta zerada da junção; as células de fora da fatia nem são escritas)
        const u0 = a === 2 ? xlo : 0, u1 = a === 2 ? xhi : nu;
        for (let v = 0; v < nv; v++) {
          if (a === 1 && (v < xlo || v >= xhi)) continue;
          let i = iq + v * sV + u0 * su, mi = nu * v + u0;
          for (let u = u0; u < u1; u++, i += su, mi++) {
            const c = P[i];
            let key = 0;
            if (c) {
              const j = i + fo, nb = P[j], g = GLS[c];
              if (nb === 0 || (!g && GLS[nb])) {
                // oclusão nos 4 cantos (camada de fora da face)
                let ao = 0, uni = true, a0 = -1;
                if (!g) {
                  for (let k = 0; k < 4; k++) {
                    const du = k === 1 || k === 2 ? su : -su, dv = k >= 2 ? sV : -sV;
                    let l: number;
                    if (softAO) {
                      // ocupação borrada no canto (média das 4 células da camada de fora): chão liso dá 0.4
                      const fa = (F[j] + F[j + du] + F[j + dv] + F[j + du + dv]) * 0.25;
                      l = 3 - Math.round(Math.min(1, Math.max(0, (fa - 0.5) * 5)) * 3);
                    } else {
                      const s1 = OPQ[P[j + du]], s2 = OPQ[P[j + dv]], cc = OPQ[P[j + du + dv]];
                      l = s1 && s2 ? 0 : 3 - s1 - s2 - cc;
                    }
                    ao |= l << (k * 2);
                    if (a0 < 0) a0 = l; else if (l !== a0) uni = false;
                  }
                } else ao = 255;
                key = 1 + (c | ((SH[i] >> 4) << 5) | (ao << 9));
                // canto com oclusão desigual: não junta com vizinho (senão a sombra espicha)
                if (!uni) key |= (1 << 20) + (((u * 7 + v * 13) & 1023) << 21);
                // normal lisa (gradiente da ocupação borrada), puxada um pouco para a da face
                let gx = F[i - 1] - F[i + 1], gy = F[i - SYp] - F[i + SYp], gz = F[i - PX] - F[i + PX];
                const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
                const ga = a === 0 ? gx : a === 1 ? gy : gz;
                let qx = 0, qy = 0, qz = 0;
                if (gl > 0.03 && ga * s > minDot * gl) {
                  const fw = g ? 0.25 : faceW, inv = 1 / gl;
                  gx *= inv; gy *= inv; gz *= inv;
                  if (a === 0) gx += s * fw; else if (a === 1) gy += s * fw; else gz += s * fw;
                  const l2 = NQ / Math.sqrt(gx * gx + gy * gy + gz * gz);
                  qx = Math.round(gx * l2); qy = Math.round(gy * l2); qz = Math.round(gz * l2);
                } else if (a === 0) qx = s * NQ; else if (a === 1) qy = s * NQ; else qz = s * NQ;
                nmask[mi] = (qx + 16) | ((qy + 16) << 5) | ((qz + 16) << 10);
                anyF = true;
              }
            }
            mask[mi] = key;
          }
        }
        if (!anyF) continue;
        // junta retângulos iguais
        const qq = s > 0 ? q + 1 : q;
        for (let v = 0; v < nv; v++) for (let u = 0; u < nu;) {
          const key = mask[u + nu * v], nk = nmask[u + nu * v];
          if (!key) { u++; continue; }
          let w = 1;
          while (u + w < nu && mask[u + w + nu * v] === key && nmask[u + w + nu * v] === nk) w++;
          let h = 1;
          outer: while (v + h < nv) {
            const row = nu * (v + h);
            for (let k = 0; k < w; k++) if (mask[u + k + row] !== key || nmask[u + k + row] !== nk) break outer;
            h++;
          }
          for (let dv = 0; dv < h; dv++) mask.fill(0, u + nu * (v + dv), u + w + nu * (v + dv));
          // emite
          const kk = key - 1;
          const c = kk & 31, shq = (kk >> 5) & 15, ao = (kk >> 9) & 255;
          const p = pal[c];
          shadeOf(p, shq ? (shq << 4) + 8 : 0, sv);
          const buf = p.glass ? bg : bo;
          buf.quad();
          const base = buf.nv;
          const nqx = (nk & 31) - 16, nqy = ((nk >> 5) & 31) - 16, nqz = ((nk >> 10) & 31) - 16;
          const nl = 127 / (Math.sqrt(nqx * nqx + nqy * nqy + nqz * nqz) || 1);
          const NX = Math.round(nqx * nl), NY = Math.round(nqy * nl), NZ = Math.round(nqz * nl);
          const fx = a === 0 ? s * 127 : 0, fy = a === 1 ? s * 127 : 0, fz = a === 2 ? s * 127 : 0;
          // arredonda: o Uint8Array corta (0.07 × 255 = 17.85 viraria 17 e a janela 0.07 não seria reconhecida)
          const r = sv[0], gg = sv[1], b = sv[2], m0 = Math.round(sv[3] * 255), m1 = Math.round(sv[4] * 255), m2 = Math.round(sv[5] * 255), m3 = Math.round(sv[6] * 255);
          const a0 = ao & 3, a1 = (ao >> 2) & 3, a2 = (ao >> 4) & 3, a3 = (ao >> 6) & 3;
          // cantos: 0 (u,v) 1 (u+w,v) 2 (u+w,v+h) 3 (u,v+h); s<0 inverte a ordem
          for (let t = 0; t < 4; t++) {
            const oi = s > 0 ? t : (4 - t) & 3;
            const cu = oi === 1 || oi === 2 ? u + w : u, cv = oi >= 2 ? v + h : v;
            const o3 = buf.nv * 3, o4 = buf.nv * 4;
            const px = a === 0 ? qq : ua === 0 ? cu : cv;
            const py = a === 1 ? qq : ua === 1 ? cu : cv;
            const pz = a === 2 ? qq : ua === 2 ? cu : cv;
            buf.pos[o3] = px * VS; buf.pos[o3 + 1] = py * VS; buf.pos[o3 + 2] = pz * VS;
            buf.nrm[o3] = NX; buf.nrm[o3 + 1] = NY; buf.nrm[o3 + 2] = NZ;
            buf.fn[o3] = fx; buf.fn[o3 + 1] = fy; buf.fn[o3 + 2] = fz;
            const aoc = oi === 0 ? a0 : oi === 1 ? a1 : oi === 2 ? a2 : a3;
            buf.col[o4] = r; buf.col[o4 + 1] = gg; buf.col[o4 + 2] = b; buf.col[o4 + 3] = AO_L[aoc];
            buf.mat[o4] = m0; buf.mat[o4 + 1] = m1; buf.mat[o4 + 2] = m2; buf.mat[o4 + 3] = m3;
            buf.nv++;
          }
          // diagonal pela oclusão (evita o "x" de sombra)
          const A0 = s > 0 ? a0 : a0, A1 = s > 0 ? a1 : a3, A2 = a2, A3 = s > 0 ? a3 : a1;
          const ix = buf.idx;
          let n = buf.ni;
          if (A0 + A2 < A1 + A3) { ix[n++] = base + 1; ix[n++] = base + 2; ix[n++] = base + 3; ix[n++] = base + 1; ix[n++] = base + 3; ix[n++] = base; }
          else { ix[n++] = base; ix[n++] = base + 1; ix[n++] = base + 2; ix[n++] = base; ix[n++] = base + 2; ix[n++] = base + 3; }
          buf.ni = n;
          quads++;
          u += w;
        }
      }
    }
  }
  return [bo.geo(), bg.geo(), quads];
}

/** Material dos veículos: cor por vértice (sRGB) + pintura (uniforme), brilho/metal/emissão por vértice,
 *  variação por voxel e sombra de nuvem. */
export function makeVehMaterial(glass: boolean, paint = 0xffffff) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, metalness: 1,
    transparent: glass, opacity: glass ? 0.62 : 1, depthWrite: !glass,
  });
  const uPaint = { value: new THREE.Color().setHex(paint, THREE.NoColorSpace) };
  mat.userData.paint = uPaint;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLamp = U.uLamp; sh.uniforms.uTime = U.uTime; sh.uniforms.uCloud = U.uCloud;
    sh.uniforms.uSunDir = U.uSunDir; sh.uniforms.uWind = U.uWind;
    sh.uniforms.uCarLights = U.uCarLights;
    sh.uniforms.uVS = { value: VS };
    sh.uniforms.uPaint = uPaint;
    sh.vertexShader = 'attribute vec4 vcol; attribute vec4 vmat; attribute vec3 fnrm; uniform float uVS; uniform vec3 uPaint; varying vec4 vCol; varying vec4 vMat; varying vec3 vLoc; varying vec3 vLN; varying vec3 vWP2;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vCol = vec4(pow(clamp(vcol.rgb + uPaint * vmat.w, 0.0, 1.0), vec3(2.2)), vcol.a); vMat = vmat;
        vLoc = position / uVS; vLN = fnrm;
        vWP2 = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = 'uniform float uLamp; uniform float uCarLights; varying vec4 vCol; varying vec4 vMat; varying vec3 vLoc; varying vec3 vLN; varying vec3 vWP2;\n' + CLOUD_GLSL +
      `float vHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }\n` +
      sh.fragmentShader
        .replace('#include <color_fragment>', `
          vec3 cell = floor(vLoc - vLN * 0.5);
          float hv = vHash(cell);
          // pintura varia bem pouco; borracha, plástico e queimado variam mais
          float amp = mix(0.035, 0.11, clamp(vMat.x * 1.2 - 0.25, 0.0, 1.0));
          diffuseColor.rgb *= vCol.rgb * (1.0 + (hv - 0.5) * amp * 2.0);
          // quina de cada voxelzinho um tiquinho mais clara (dá para ver que é feito de cubinhos)
          vec3 fr = fract(vLoc);
          vec3 an = abs(vLN);
          vec2 uv = an.x > 0.5 ? fr.yz : an.y > 0.5 ? fr.xz : fr.xy;
          vec2 e2 = min(uv, 1.0 - uv);
          float edge = 1.0 - smoothstep(0.0, 0.09, min(e2.x, e2.y));
          diffuseColor.rgb *= 1.0 + edge * 0.05;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(vMat.x + (hv - 0.5) * 0.08, 0.03, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vMat.y;')
        .replace('#include <emissivemap_fragment>', `
          float eK = vMat.z * (0.04 + uLamp * 1.2);
          // à noite: farol (0.05) e lanterna (0.06) acesos; giroflex (1.0) pisca vermelho/azul em dobro
          float isHead = 1.0 - step(0.003, abs(vMat.z - 0.05)), isTail = 1.0 - step(0.003, abs(vMat.z - 0.06));
          eK += uCarLights * (isHead * 5.0 + isTail * 2.4);
          if (vMat.z > 0.995) {
            float ph = fract(uTime * 1.1);
            float on = vCol.r > vCol.b ? step(ph, 0.1) + step(0.2, ph) * step(ph, 0.3) : step(0.5, ph) * step(ph, 0.6) + step(0.7, ph) * step(ph, 0.8);
            eK *= mix(0.12, 2.6 + uCarLights * 3.0, on);
          }
          totalEmissiveRadiance += vCol.rgb * eK;
          // janela de navio (0.07): vidro escuro de dia, luz morna de lâmpada à noite
          float isWin = 1.0 - step(0.003, abs(vMat.z - 0.07));
          totalEmissiveRadiance += isWin * uCarLights * vec3(1.0, 0.7, 0.36) * (1.5 + vHash(floor(vLoc / 3.0)) * 1.2);`)
        .replace('#include <aomap_fragment>', `
          float aoV = vCol.a * vCol.a;
          float cs = cloudShadow(vWP2);
          reflectedLight.directDiffuse *= mix(1.0, aoV, 0.4) * cs;
          reflectedLight.directSpecular *= cs * aoV;
          reflectedLight.indirectDiffuse *= aoV;
          reflectedLight.indirectSpecular *= mix(0.35, 1.0, aoV);`);
  };
  return quakeify(mat);
}
