import { perf } from './perf';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { N8AOPass } from 'n8ao';
import { SX, SY, SZ, CS, CX, CY, CZ, NCHUNKS, DY, DZ } from './config';
import { M } from './materials';
import { meshPadded, MeshBuf } from './mesher';
import type { World } from './world';
import { SEA_U, SEA_GLSL } from './waves';
import { VolumetricPass, type VolParams } from './volumetric';

export const U = {
  uLamp: { value: 0.15 },
  uTime: { value: 0 },
  uCloud: { value: 0.45 },
  uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3).normalize() },
  uWind: { value: new THREE.Vector2(3, 1.4) },
  /** 1 = acabamento realista (modo combate): textura de pixel por material, quinas chanfradas, asfalto molhado */
  uDetail: { value: 0 },
  /** 0..1: faróis e lanternas dos carros acesos (à noite, fora do combate) */
  uCarLights: { value: 0 },
  /** 0..1: superfícies molhadas pela chuva (mais escuras e espelhadas, poças no chão) */
  uWet: { value: 0 },
};

/** Terremoto: (x, z) do epicentro, tempo desde o começo, amplitude em voxels (0 = parado) ·
 *  velocidade da frente, nº de onda, raio, chão · duração, início do tremor secundário (-1 = nenhum). */
export const QUAKE_U = {
  uQuake: { value: new THREE.Vector4(0, 0, 0, 0) },
  uQuakeB: { value: new THREE.Vector4(46, 0.17, 70, 20) },
  uQuakeC: { value: new THREE.Vector4(10, -1, 0, 0) },
};
/** O chão ondulando (igual no JS: Quake.envAt). Os prédios balançam mais lá em cima. */
export const QUAKE_GLSL = /* glsl */`
uniform vec4 uQuake, uQuakeB, uQuakeC;
float qEnv(float t){
  float e = 0.0;
  if (t > 0.0) e = (0.18 * smoothstep(0.0, 0.3, t) + 0.82 * smoothstep(1.0, 2.0, t)) * (1.0 - smoothstep(uQuakeC.x * 0.55, uQuakeC.x, t));
  float u = t - uQuakeC.y;
  if (uQuakeC.y >= 0.0 && u > 0.0) e = max(e, 0.75 * smoothstep(0.0, 0.4, u) * (1.0 - smoothstep(1.5, 4.5, u)));
  return e;
}
vec3 quakeOff(vec3 wp){
  vec2 d = wp.xz - uQuake.xy;
  float r = length(d) + 0.001, rr = r / uQuakeB.z;
  float a = uQuake.w * qEnv(uQuake.z - r / uQuakeB.x) / (1.0 + rr * rr * 1.5);
  if (a < 0.002) return vec3(0.0);
  vec2 u = d / r;
  float t = uQuake.z, ph = r * uQuakeB.y - t * 11.0;
  float hk = 1.0 + max(0.0, wp.y - uQuakeB.w) * 0.03;
  float j1 = sin(t * 31.0 + wp.x * 0.21 + wp.z * 0.05), j2 = cos(t * 27.0 + wp.z * 0.19 - wp.x * 0.04);
  vec2 hz = (u * sin(ph) + vec2(j1, j2) * 0.3) * hk;
  return vec3(hz.x, cos(ph) * 0.7 + j2 * 0.12, hz.y) * a;
}
`;

/** Malhas que não são do mundo de voxels (carros, bichos, barcos) tremem junto com o chão. */
export function quakeify<T extends THREE.Material>(mat: T): T {
  const prev = mat.onBeforeCompile, key = prev.toString() + '|quake';
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    Object.assign(sh.uniforms, QUAKE_U);
    sh.vertexShader = QUAKE_GLSL + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      if (uQuake.w > 0.0) {
        #ifdef USE_INSTANCING
          vec3 qw = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vec3 qw = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        mvPosition.xyz += (viewMatrix * vec4(quakeOff(qw), 0.0)).xyz;
        gl_Position = projectionMatrix * mvPosition;
      }`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Sombra de quem treme junto com o chão (a sombra da malha parada descolaria do chão ondulando). */
export function makeQuakeDepth() {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, QUAKE_U);
    sh.vertexShader = QUAKE_GLSL + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      if (uQuake.w > 0.0) transformed += quakeOff((modelMatrix * vec4(transformed, 1.0)).xyz);`);
  };
  return m;
}

export const CLOUD_GLSL = /* glsl */`
uniform float uTime; uniform float uCloud; uniform vec3 uSunDir; uniform vec2 uWind;
float fHash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float fNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  float a=fHash12(i), b=fHash12(i+vec2(1,0)), c=fHash12(i+vec2(0,1)), d=fHash12(i+vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }
float cloudShadow(vec3 wp){
  float k = (190.0 - wp.y) / max(uSunDir.y, 0.15);
  vec2 p = (wp.xz + uSunDir.xz * k) * 0.0105 + uWind * uTime * 0.004;
  float n = fNoise(p) * 0.6 + fNoise(p * 2.13 + 7.1) * 0.28 + fNoise(p * 4.7 + 3.3) * 0.12;
  return 1.0 - smoothstep(0.5, 0.72, n) * uCloud;
}
`;

const DETAIL_GLSL = /* glsl */`
uniform float uDetail; uniform float uWet; varying vec2 vMI; varying vec3 vObj; varying vec3 vON;
float dh(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
`;
const DETAIL_COLOR = /* glsl */`diffuseColor.rgb *= vCol;
        vec3 dN = vec3(0.0); float dRough = 0.0; float dMetal = 0.0;
        if (uDetail > 0.5) {
          vec3 an = abs(vON);
          vec3 cell = floor(vObj - vON * 0.5);
          vec3 fr = clamp(vObj - cell, 0.0, 1.0);
          vec2 uv; vec3 U; vec3 V; float fid;
          if (an.x > 0.5) { uv = fr.zy; U = vec3(0.0, 0.0, 1.0); V = vec3(0.0, 1.0, 0.0); fid = 1.0 + step(0.0, vON.x); }
          else if (an.y > 0.5) { uv = fr.xz; U = vec3(1.0, 0.0, 0.0); V = vec3(0.0, 0.0, 1.0); fid = 3.0 + step(0.0, vON.y); }
          else { uv = fr.xy; U = vec3(1.0, 0.0, 0.0); V = vec3(0.0, 1.0, 0.0); fid = 5.0 + step(0.0, vON.z); }
          vec2 pw = vec2(dot(vWP, U), dot(vWP, V));
          float pat = floor(vMI.x + 0.5); float eb = floor(vMI.y + 0.5);
          float vert = 1.0 - an.y, top = step(0.5, vON.y);
          float g16 = dh(vec3(floor(pw * 16.0), fid)), g8 = dh(vec3(floor(pw * 8.0), fid + 9.0));
          float L = fNoise(pw * 0.35 + fid * 7.0);
          float k = (g16 - 0.5) * 0.04;
          float bevK = 1.0;
          if (pat > 0.5 && pat < 1.5) {
            if (vert > 0.5) {
              vec2 b = pw * vec2(2.0, 4.0);
              float row = floor(b.y); b.x += mod(row, 2.0) * 0.5;
              vec2 bf = fract(b); vec2 bi = floor(b);
              float mortar = max(step(bf.y, 0.16), step(bf.x, 0.06));
              k = (dh(vec3(bi, 3.1)) - 0.5) * 0.24 + (g16 - 0.5) * 0.07 + (L - 0.5) * 0.12;
              if (mortar > 0.5) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33))) * vec3(1.05, 1.0, 0.92) * 1.25, 0.8); k = (g16 - 0.5) * 0.1 - 0.05; }
            } else k = (g16 - 0.5) * 0.08 + (L - 0.5) * 0.12;
          } else if (pat < 2.5) {
            k = (g16 - 0.5) * 0.07 + (L - 0.5) * 0.16 - step(0.965, dh(vec3(floor(pw * 16.0), fid + 4.0))) * 0.2;
            k += (fNoise(vec2(pw.x * 2.3, pw.y * 0.12)) - 0.5) * 0.2 * vert;
            k -= step(fract(pw.y / 3.0), 0.02) * 0.08 * vert;
          } else if (pat < 3.5) {
            k = (g16 - 0.5) * 0.13 + step(0.92, dh(vec3(floor(pw * 16.0), fid + 2.0))) * 0.15 + (L - 0.5) * 0.12;
            float pud = smoothstep(0.56, 0.66, fNoise(pw * 0.09 + 3.0)) * top;
            k -= pud * 0.28;
            dRough = -0.32 - pud * 0.5;
          } else if (pat < 4.5) {
            float along = vert > 0.5 ? pw.x : pw.x, across = vert > 0.5 ? pw.y : pw.y;
            float b = across * 3.0; float row = floor(b);
            k = (dh(vec3(row, 1.0, fid)) - 0.5) * 0.2 + (fNoise(vec2(along * 0.9 + row * 13.0, fract(b) * 7.0)) - 0.5) * 0.28;
            k -= step(fract(b), 0.07) * 0.32;
            k -= step(0.985, dh(vec3(floor(along * 2.0), row, 5.0))) * (1.0 - smoothstep(0.0, 0.25, length(vec2(fract(along * 2.0) - 0.5, fract(b) - 0.5)))) * 0.4;
          } else if (pat < 5.5) {
            k = (g16 - 0.5) * 0.03 + (fNoise(vec2(pw.x * 0.5, pw.y * 9.0)) - 0.5) * 0.05;
            dRough = -0.42; dMetal = 0.3;
          } else if (pat < 6.5) {
            k = (g8 - 0.5) * 0.18 + (g16 - 0.5) * 0.08 + (L - 0.5) * 0.14 + step(0.95, dh(vec3(floor(pw * 8.0), fid + 6.0))) * 0.16;
            bevK = 0.6;
          } else if (pat < 7.5) {
            k = (g16 - 0.5) * 0.035 + (L - 0.5) * 0.12 + (fNoise(vec2(pw.x * 2.3, pw.y * 0.12)) - 0.5) * 0.16 * vert;
            if (vert > 0.5) {
              // reboco descascado: só em poucas regiões da parede, e sempre tijolo inteiro (borda em degrau)
              vec2 b = pw * vec2(2.0, 4.0); float row = floor(b.y); b.x += mod(row, 2.0) * 0.5;
              vec2 bi = floor(b), bf = fract(b);
              vec2 bc = (bi + 0.5) / vec2(2.0, 4.0);
              float zone = smoothstep(0.6, 0.78, fNoise(bc * 0.07 + fid * 5.3));
              float n = fNoise(bc * 0.55 + fid * 3.0) * 0.8 + dh(vec3(bi, fid + 4.0)) * 0.2;
              float chip = step(0.97 - zone * 0.34, n);
              if (chip > 0.5) {
                vec3 brick = vec3(0.34, 0.15, 0.1) * (0.78 + dh(vec3(bi, 2.0)) * 0.36);
                if (max(step(bf.y, 0.16), step(bf.x, 0.06)) > 0.5) brick = vec3(0.27, 0.25, 0.22);
                diffuseColor.rgb = brick;
                k = (g16 - 0.5) * 0.08 - 0.06; // fundinho: o reboco tem espessura
              }
            }
          } else if (pat < 8.5) {
            vec2 b = vert > 0.5 ? pw * vec2(1.0, 2.0) : pw * 2.0;
            float row = floor(b.y); b.x += mod(row, 2.0) * 0.5;
            vec2 bf = fract(b);
            float gap = max(step(bf.x, 0.07), step(bf.y, 0.07 * (vert > 0.5 ? 2.0 : 1.0)));
            k = (dh(vec3(floor(b), 8.0)) - 0.5) * 0.26 + (g16 - 0.5) * 0.08 - gap * 0.38;
            dN += (U * (smoothstep(0.82, 1.0, bf.x) - (1.0 - smoothstep(0.07, 0.25, bf.x))) + V * (smoothstep(0.82, 1.0, bf.y) - (1.0 - smoothstep(0.07, 0.25, bf.y)))) * 0.35;
            dRough = -0.15 * top;
          } else if (pat < 9.5) {
            k = (mod(floor(pw.x * 24.0) + floor(pw.y * 24.0), 2.0) - 0.5) * 0.07 + (L - 0.5) * 0.14 + (g8 - 0.5) * 0.06;
            bevK = 1.6;
          } else if (pat < 10.5) {
            k = vert > 0.5 ? (fNoise(vec2(pw.x * 9.0, pw.y * 0.7)) - 0.5) * 0.4 : sin(length(fr.xz - 0.5) * 42.0) * 0.07;
          } else if (pat < 11.5) {
            k = (g8 - 0.5) * 0.32; bevK = 0.0;
          } else if (pat < 12.5) {
            float b = pw.y * 3.0; float row = floor(b);
            k = (dh(vec3(row, floor(pw.x * 3.0 + mod(row, 2.0) * 0.5), 12.0)) - 0.5) * 0.18 - step(fract(b), 0.12) * 0.28;
          } else if (pat < 13.5) {
            k = (fNoise(pw * 3.0) - 0.5) * 0.45 + (g16 - 0.5) * 0.1; dRough = 0.1;
          } else if (pat < 14.5) {
            k = (fNoise(pw * 2.5 + fid) - 0.5) * 0.24 + (g16 - 0.5) * 0.08 - step(abs(fNoise(pw * 1.3 + 9.0) - 0.5), 0.012) * 0.3;
          }
          diffuseColor.rgb *= max(0.0, 1.0 + k);
          // quinas chanfradas (só as que ficam de fora)
          float bw = 0.085;
          float e1 = mod(eb, 2.0), e2 = mod(floor(eb * 0.5), 2.0), e3 = mod(floor(eb * 0.25), 2.0), e4 = mod(floor(eb * 0.125), 2.0);
          float bpu = e1 * smoothstep(1.0 - bw, 1.0, uv.x), bmu = e2 * (1.0 - smoothstep(0.0, bw, uv.x));
          float bpv = e3 * smoothstep(1.0 - bw, 1.0, uv.y), bmv = e4 * (1.0 - smoothstep(0.0, bw, uv.y));
          dN += (U * (bpu - bmu) + V * (bpv - bmv)) * 0.9 * bevK;
          float bev = max(max(bpu, bmu), max(bpv, bmv)) * bevK;
          diffuseColor.rgb *= 1.0 + bev * (0.06 + (g16 - 0.5) * 0.1);
        }
        if (uWet > 0.0) {
          float wup = smoothstep(0.5, 0.9, vON.y);
          float pud = smoothstep(0.45, 0.62, fNoise(vWP.xz * 0.11 + 7.0)) * wup;
          float wetK = uWet * (0.4 + 0.35 * wup + 0.25 * pud);
          diffuseColor.rgb *= 1.0 - 0.32 * wetK;
          dRough -= wetK * 0.75 + pud * uWet * 0.3;
        }`;

export function makeVoxelMaterial(glass: boolean) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: glass ? 0.06 : 0.86,
    metalness: 0,
    transparent: glass,
    opacity: glass ? 0.38 : 1,
    depthWrite: !glass,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLamp = U.uLamp; sh.uniforms.uTime = U.uTime; sh.uniforms.uCloud = U.uCloud;
    sh.uniforms.uSunDir = U.uSunDir; sh.uniforms.uWind = U.uWind;
    sh.uniforms.uDetail = U.uDetail; sh.uniforms.uWet = U.uWet;
    Object.assign(sh.uniforms, QUAKE_U);
    sh.vertexShader = 'attribute vec4 col4; attribute float emi; attribute vec2 mi; varying vec3 vCol; varying float vAO; varying float vEmi; varying vec3 vWP; varying vec2 vMI; varying vec3 vObj; varying vec3 vON;\n' + QUAKE_GLSL +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vCol = pow(col4.rgb, vec3(2.2)); vAO = col4.a; vEmi = emi;
        vMI = mi; vObj = position; vON = normal;
        vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        // terremoto: a malha treme, mas a textura e as sombras de nuvem ficam presas no voxel
        if (uQuake.w > 0.0) transformed += quakeOff(vWP);`);
    sh.fragmentShader = 'varying vec3 vCol; varying float vAO; varying float vEmi; varying vec3 vWP; uniform float uLamp;\n' + CLOUD_GLSL + DETAIL_GLSL +
      sh.fragmentShader
        .replace('#include <color_fragment>', DETAIL_COLOR)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + dRough, 0.05, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = clamp(metalnessFactor + dMetal, 0.0, 1.0);')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (uDetail > 0.5 && dot(dN, dN) > 0.0) normal = normalize(normal + (viewMatrix * vec4(dN, 0.0)).xyz);')
        .replace('#include <emissivemap_fragment>', `
          // código na emissão: 244 = ferro da torre de Paris (escuro, não brilha), 247 = lâmpada de quermesse presa
          // no ferro: acende morna à noite e, de tempos em tempos, uma onda de luz sobe correndo pelas quinas
          float eCode = floor(vEmi * 255.0 + 0.5);
          float tow = 1.0 - step(0.5, min(abs(eCode - 244.0), abs(eCode - 247.0)));
          totalEmissiveRadiance += vCol * vEmi * (1.0 - tow) * uLamp;
          if (abs(eCode - 247.0) < 0.5) {
            vec3 cl = floor(vWP - vON * 0.5);
            float hh = fract(sin(dot(cl, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
            float cyc = fract(uTime / 28.0);                                 // uma subida a cada 28 s
            float front = cyc * 1.6 - 0.2;                                   // frente da onda (fração da altura)
            float yy = cl.y / 120.0;
            float wave = (1.0 - smoothstep(0.0, 0.09, abs(yy - front))) * step(cyc, 0.75);
            float glow = 0.55 + 0.08 * sin(uTime * 1.3 + hh * 6.283);       // respirando de leve
            totalEmissiveRadiance += smoothstep(0.6, 1.6, uLamp) * uLamp * vec3(1.0, 0.74, 0.42) * (glow * 2.2 + wave * 7.0);   // de dia, apagadas
          }`)
        .replace('#include <aomap_fragment>', `
          float aoV = vAO * vAO;
          float cs = cloudShadow(vWP);
          reflectedLight.directDiffuse *= mix(1.0, aoV, 0.35) * cs;
          reflectedLight.directSpecular *= cs * aoV;
          reflectedLight.indirectDiffuse *= aoV;
          reflectedLight.indirectSpecular *= aoV;`);
  };
  return mat;
}

/** Água: transparente, reflete o céu, ondinhas animadas; no mar: ondulação, espuma nas cristas, fundo escuro e anéis de onda. */
export function makeWaterMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uCloud = U.uCloud; sh.uniforms.uSunDir = U.uSunDir; sh.uniforms.uWind = U.uWind;
    sh.uniforms.uSwell = SEA_U.uSwell; sh.uniforms.uSea = SEA_U.uSea; sh.uniforms.uRip = SEA_U.uRip; sh.uniforms.uWaterCol = SEA_U.uWaterCol;
    Object.assign(sh.uniforms, QUAKE_U);
    sh.vertexShader = 'attribute vec4 col4; attribute float emi; uniform float uTime; varying vec3 vCol; varying vec3 vWP; varying vec3 vWN; varying float vDep;\n' + SEA_GLSL + QUAKE_GLSL +
      sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float wv = sin(wp0.x * 0.37 + uTime * 1.5) * 0.5 + sin(wp0.z * 0.31 - uTime * 1.2 + 1.7) * 0.5;
        transformed.y += emi * (seaH(wp0.xz, uTime) - 0.17 - wv * 0.06 * (1.0 - uSea * 0.6));
        if (uQuake.w > 0.0) transformed += quakeOff(wp0);
        vCol = pow(col4.rgb, vec3(2.2));
        vDep = col4.a;
        vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = 'varying vec3 vCol; varying vec3 vWP; varying vec3 vWN; varying float vDep;\n' + CLOUD_GLSL + SEA_GLSL.replace(/uniform float uTime;/, '') +
      sh.fragmentShader
        .replace('#include <color_fragment>', `diffuseColor.rgb *= vCol;
          // água funda fica azul-escura e menos transparente (no mar, bem mais)
          float deepK = smoothstep(0.05, 0.8, vDep) * (0.35 + 0.65 * uSea);
          diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.28, 0.5, 0.78), vec3(0.13, 0.31, 0.5), uSea), deepK);
          diffuseColor.a = mix(diffuseColor.a, 0.94, deepK * 0.85);
          // água com cor própria (rio barrento): turva, quase opaca logo abaixo da superfície
          diffuseColor.rgb = mix(diffuseColor.rgb, uWaterCol.rgb * mix(1.0, 0.62, deepK), uWaterCol.w);
          diffuseColor.a = mix(diffuseColor.a, max(diffuseColor.a, 0.9), uWaterCol.w);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (vWN.y > 0.5) {
            vec2 p = vWP.xz; float t = uTime;
            float dx = cos(p.x * 0.37 + t * 1.5) * 0.37 * 0.06 + cos(p.x * 1.3 + p.y * 0.7 + t * 2.3) * 1.3 * 0.025 + cos(dot(p, vec2(2.9, -1.7)) + t * 3.1) * 2.9 * 0.012;
            float dz = cos(p.y * 0.31 - t * 1.2 + 1.7) * 0.31 * 0.06 + cos(p.x * 1.3 + p.y * 0.7 + t * 2.3) * 0.7 * 0.025 - cos(dot(p, vec2(2.9, -1.7)) + t * 3.1) * 1.7 * 0.012;
            // ondulação e anéis: inclinação por diferença finita
            float h0 = seaH(p, t);
            float gx = (seaH(p + vec2(0.5, 0.0), t) - h0) * 2.0, gz = (seaH(p + vec2(0.0, 0.5), t) - h0) * 2.0;
            vec3 pn = normalize(vec3(-dx * 2.2 - gx, 1.0, -dz * 2.2 - gz));
            normal = normalize((viewMatrix * vec4(pn, 0.0)).xyz);
            // espuma nas cristas (e na crista dos anéis)
            float crest = smoothstep(0.62, 1.05, h0 / max(uSwell, 0.35));
            float fn = fNoise(p * 0.9 + vec2(t * 0.35, -t * 0.22)) * fNoise(p * 2.3 - vec2(t * 0.12, t * 0.3));
            float foam = crest * smoothstep(0.22, 0.46, fn) * 0.6;
            // arrebentação: espuma rente à praia e ao costão (só no mar aberto)
            float shore = (1.0 - smoothstep(0.03, 0.14, vDep)) * uSea;
            float sw = 0.5 + 0.5 * sin(dot(p, vec2(0.21, 0.05)) - t * 1.4 + fNoise(p * 0.3) * 4.0);
            foam = max(foam, shore * smoothstep(0.22, 0.5, fNoise(p * 1.6 + vec2(t * 0.4, t * 0.2)) * sw) * 0.75);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.95, 1.0), foam);
            diffuseColor.a = mix(diffuseColor.a, 0.97, foam);
            roughnessFactor = mix(roughnessFactor, 0.75, foam);
          }`)
        .replace('#include <aomap_fragment>', `
          float cs = cloudShadow(vWP);
          reflectedLight.directDiffuse *= cs;
          reflectedLight.directSpecular *= cs;
          reflectedLight.indirectSpecular *= 1.0 - uSea * 0.25;`)
        .replace('#include <opaque_fragment>', `
          float fr = pow(1.0 - clamp(abs(dot(normalize(-vViewPosition), normal)), 0.0, 1.0), 3.0);
          diffuseColor.a = mix(diffuseColor.a, 0.97, fr);
          #include <opaque_fragment>`);
  };
  return mat;
}

const _lc = new THREE.Vector3(), _lp = new THREE.Vector3(), _lr = new THREE.Vector3(), _ls = new THREE.Vector2();
const _amb = new THREE.Color();
const _vp: VolParams = { dens: 0, fall: 0, mist: 0, mistH: 5, g: 0.7, sunK: 1, ambK: 0.7, noise: 0.5 };

// ---------- Céu ----------
const skyMat = new THREE.ShaderMaterial({
  uniforms: {
    uZenith: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
    uSunDir: U.uSunDir, uSunColor: { value: new THREE.Color() }, uStars: { value: 0 }, uSunSize: { value: 0.0025 }, uMoon: { value: 0 }, uFlash: { value: 0 }, uGloom: { value: 0 },
  },
  vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
  fragmentShader: /* glsl */`
    uniform vec3 uZenith, uMid, uHorizon, uGround, uSunDir, uSunColor; uniform float uStars, uSunSize, uMoon, uFlash, uGloom; varying vec3 vDir;
    float h3(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h3(vec3(i, 1.0)), h3(vec3(i + vec2(1.0, 0.0), 1.0)), f.x), mix(h3(vec3(i + vec2(0.0, 1.0), 1.0)), h3(vec3(i + vec2(1.0, 1.0), 1.0)), f.x), f.y); }
    void main(){
      vec3 d = normalize(vDir);
      float h = d.y;
      float hh = max(h, 0.0);
      vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, hh));
      col = mix(col, uZenith, smoothstep(0.18, 0.85, hh));
      col = mix(col, uGround, 1.0 - smoothstep(-0.4, 0.0, h));
      float sd = max(dot(d, uSunDir), 0.0);
      float sunK = 1.0 - uMoon;
      col += uSunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 48.0) * 0.45) * sunK;
      col += uSunColor * smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.6, sd) * 6.0 * sunK;
      if (uStars > 0.0 && h > 0.0) {
        vec3 q = floor(d * 300.0);
        float s = h3(q);
        float tw = 0.55 + 0.45 * h3(q + 3.1);
        // menos estrelas perto da lua e do horizonte (luz e neblina)
        float hide = smoothstep(0.02, 0.3, h) * (1.0 - uMoon * pow(sd, 18.0));
        col += vec3(0.85, 0.92, 1.0) * step(0.9982, s) * uStars * tw * hide * 2.6;
      }
      if (uMoon > 0.001) {
        // lua: disco com mares escuros, borda suave e halo na neblina
        vec3 up = abs(uSunDir.y) < 0.98 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 tx = normalize(cross(up, uSunDir)), ty = cross(uSunDir, tx);
        float R = 0.034;
        vec2 mp = vec2(dot(d, tx), dot(d, ty)) / R;
        float r = length(mp);
        float front = step(0.0, dot(d, uSunDir));
        float disc = (1.0 - smoothstep(0.93, 1.0, r)) * front;
        float maria = smoothstep(0.42, 0.78, vn(mp * 2.1 + 3.7) * 0.65 + vn(mp * 4.6 + 1.3) * 0.35);
        float limb = 0.72 + 0.28 * sqrt(max(0.0, 1.0 - r * r));
        vec3 mc = vec3(0.93, 0.96, 1.0) * limb * (1.0 - maria * 0.42) * 2.2;
        col = mix(col, mc, disc * uMoon);
        float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
        col += uSunColor * uMoon * (exp(-ang * 30.0) * 0.32 + exp(-ang * 7.0) * 0.07 + exp(-ang * 2.2) * 0.025) * (1.0 - disc);
      }
      // tempestade: céu fechado, cinza-chumbo; relâmpago clareia tudo
      col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))) * vec3(0.78, 0.84, 0.95), uGloom * 0.6) * (1.0 - uGloom * 0.5);
      col += vec3(0.5, 0.56, 0.78) * uFlash * (0.3 + 0.7 * smoothstep(-0.1, 0.6, h));
      gl_FragColor = vec4(col, 1.0);
    }`,
  side: THREE.BackSide, depthWrite: false, fog: false,
});

// ---------- Horários ----------
export interface Tod {
  name: string; elev: number; az: number; sun: number; sunI: number;
  zen: number; mid: number; hor: number; gnd: number; hemiS: number; hemiG: number; hemiI: number;
  env: number; fog: number; exp: number; lamp: number; stars: number; cloud: number; cloudCol: number; ao: number;
  /** 1 = noite: a lua no lugar do sol e a vista noturna (cor some no escuro) */
  moon?: number;
  /** ar com luz: [densidade no chão, queda com a altura, bruma rasteira, altura da bruma, anisotropia, força do sol, luz do céu, manchas] */
  vol?: [number, number, number, number, number, number, number, number];
  /** força dos raios de sol na tela */
  shafts?: number;
}
export const TODS: Tod[] = [
  { name: 'Manhã dourada', elev: 33, az: 128, sun: 0xffdcb0, sunI: 4.6, zen: 0x3f86ee, mid: 0x9fcdff, hor: 0xffe0c4, gnd: 0xd8b49c, hemiS: 0x8fb8ff, hemiG: 0x8a6748, hemiI: 0.42, env: 0.42, fog: 0xf6dccb, exp: 0.95, lamp: 0.1, stars: 0, cloud: 0.42, cloudCol: 0xfff4ea, ao: 0x1a2650, vol: [0.0024, 0.016, 0.0075, 5, 0.6, 1.15, 0.6, 0.65], shafts: 0.45 },
  { name: 'Meio-dia', elev: 63, az: 160, sun: 0xfff3e0, sunI: 5.6, zen: 0x2f7cf2, mid: 0x8cc6ff, hor: 0xd4ecff, gnd: 0xb4c4d4, hemiS: 0x9cc6ff, hemiG: 0x87705a, hemiI: 0.45, env: 0.45, fog: 0xd3e8ff, exp: 0.95, lamp: 0.06, stars: 0, cloud: 0.5, cloudCol: 0xffffff, ao: 0x16234a, vol: [0.0016, 0.014, 0.0, 4, 0.6, 1.3, 0.6, 0.35], shafts: 0.35 },
  { name: 'Pôr do sol', elev: 9, az: 250, sun: 0xff8a45, sunI: 4.6, zen: 0x323f97, mid: 0xb184c4, hor: 0xffa070, gnd: 0x7a4f6a, hemiS: 0x7d7fd0, hemiG: 0x6e4232, hemiI: 0.38, env: 0.4, fog: 0xe99a82, exp: 1.08, lamp: 0.6, stars: 0.05, cloud: 0.35, cloudCol: 0xffb48c, ao: 0x2a1640, vol: [0.0028, 0.013, 0.006, 6, 0.66, 1.9, 0.55, 0.5], shafts: 0.7 },
  { name: 'Noite', elev: 40, az: 300, sun: 0x9cb4ff, sunI: 1.0, zen: 0x050920, mid: 0x0e1640, hor: 0x24306a, gnd: 0x0b0e22, hemiS: 0x31408a, hemiG: 0x1a1426, hemiI: 0.3, env: 0.28, fog: 0x141c40, exp: 1.3, lamp: 1.0, stars: 1, cloud: 0.25, cloudCol: 0x343f6c, ao: 0x04050e, moon: 0.6, vol: [0.0055, 0.03, 0.012, 5, 0.55, 1.1, 0.6, 0.6], shafts: 0.5 },
  // modo combate: noite fechada com neblina (fora do ciclo da tecla T). Lua baixa a leste:
  // contraluz nas ruínas, sombras compridas na rua e o disco à vista de quem avança.
  { name: 'Breu', elev: 24, az: 18, sun: 0xa4b8e6, sunI: 0.85, zen: 0x04060b, mid: 0x0a0e17, hor: 0x1b2230, gnd: 0x06070a, hemiS: 0x34446a, hemiG: 0x18161a, hemiI: 0.23, env: 0.12, fog: 0x161c28, exp: 1.35, lamp: 1.0, stars: 0.3, cloud: 0.2, cloudCol: 0x2a3142, ao: 0x020306, moon: 1, vol: [0.0085, 0.02, 0.0065, 5, 0.6, 1.6, 0.7, 0.85], shafts: 0.4 },
];

/** Desenha a cena da primeira pessoa (arma, mãos) por cima da cena, dentro do pós-processamento:
 *  assim a arma ganha brilho, neblina de dor e o mesmo tom de cor do resto. */
class OverlayPass extends Pass {
  constructor(private r: Render) { super(); this.needsSwap = false; }
  render(renderer: THREE.WebGLRenderer, _w: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const o = this.r.overlay;
    if (!o) return;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(o.scene, o.camera);
    renderer.autoClear = ac;
  }
}

/** Luz que "apaga" sem sumir da cena: o three recompila TODOS os materiais quando o número de luzes muda,
 *  então visible fica sempre true para ele e apagar vira intensidade zero (userData.on guarda o estado). */
export function steadyLight<T extends THREE.Light>(l: T): T {
  let base = l.intensity;
  l.userData.on = l.visible;
  Object.defineProperty(l, 'intensity', { get() { return this.userData.on ? base : 0; }, set(v: number) { base = v; }, configurable: true });
  Object.defineProperty(l, 'visible', { get() { return true; }, set(v: boolean) { this.userData.on = v; }, configurable: true });
  return l;
}

export class Render {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer!: EffectComposer;
  ao: any = null;
  bloom!: UnrealBloomPass;
  smaa!: SMAAPass;
  grade!: ShaderPass;
  finish!: ShaderPass;
  /** noite mais fechada do mapa (0–1) */
  dark = 0;
  /** óculos de visão noturna (0–1, sobe e desce suave) */
  nvg = 0;
  /** lente de câmera corporal (0–1): olho de peixe, cor de vídeo e borda escura */
  setCamLook(k: number) { if (this.finish && this.finish.uniforms.uCam.value !== k) { this.finish.uniforms.uCam.value = k; this.finish.enabled = this.quality > 0 || this.nvg > 0.001 || k > 0.001; } }
  setNvg(k: number) { this.nvg = k; if (this.finish) { this.finish.uniforms.uNvg.value = k; this.finish.enabled = this.quality > 0 || k > 0.001; } }
  renderPass!: RenderPass;
  sun = new THREE.DirectionalLight(0xffffff, 3);
  hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.5);
  sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 16), skyMat);
  skyScene = new THREE.Scene();
  pmrem: THREE.PMREMGenerator;
  envRT: THREE.WebGLRenderTarget | null = null;
  matOpaque = makeVoxelMaterial(false);
  matGlass = makeVoxelMaterial(true);
  matWater = makeWaterMaterial();
  /** sombra dos chunks (treme junto no terremoto) */
  matDepthQ = makeQuakeDepth();
  chunkMesh: (THREE.Mesh | null)[] = new Array(NCHUNKS).fill(null);
  chunkGlass: (THREE.Mesh | null)[] = new Array(NCHUNKS).fill(null);
  chunkWater: (THREE.Mesh | null)[] = new Array(NCHUNKS).fill(null);
  bufW = new MeshBuf(2048);
  chunkGroup = new THREE.Group();
  buf = new MeshBuf(16384); bufG = new MeshBuf(2048);
  padM = new Uint8Array((CS + 2) ** 3); padT = new Uint8Array((CS + 2) ** 3); padS = new Uint8Array((CS + 2) ** 3);
  clouds!: THREE.InstancedMesh;
  cloudData: { x: number; y: number; z: number; boxes: number[][] }[] = [];
  lampLights: THREE.PointLight[] = [];
  flashLights: { l: THREE.PointLight; t: number; i0: number; dur: number }[] = [];
  quality = 2; // 0 mínima, 1 leve, 2 média, 3 alta
  /** Clarão do relâmpago (0..1): ilumina o céu e a cena inteira por um instante. */
  strobe = 0; private strobeOn = false;
  /** Tempestade (0 ou 1): o céu fecha devagar e reabre quando passa. */
  gloom = 0; private gloomK = 0;
  lensPass!: ShaderPass;
  /** luz volumétrica (raios de sol, neblina, fachos) */
  vol!: VolumetricPass;
  /** densidade do ar no mapa (1 = normal) e altura do chão / da água, para a neblina deitar no lugar certo */
  haze = 1; volY0 = 20; volWaterY = -1;
  /** carros acendem os faróis à noite (no combate a cidade está às escuras) */
  carLights = true;
  private volLights: THREE.PointLight[] = [];
  private fogBase: [number, number] = [380, 1600];
  private fogVolNF: [number, number] | null = null;
  tod = 0; todT = 1; todFrom: any; todCur: any; envTimer = 0;
  shake = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    // conferir erro de shader trava o jogo esperando a compilação: só no desenvolvimento
    this.renderer.debug.checkShaderErrors = !!(import.meta as any).env?.DEV;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.3, 4000);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    const s = this.scene;
    s.add(this.chunkGroup);
    this.sky.frustumCulled = false; this.sky.renderOrder = -10;
    s.add(this.sky);
    this.skyScene.add(new THREE.Mesh(this.sky.geometry, skyMat));
    s.fog = new THREE.Fog(0xffffff, 380, 1600);

    const sun = this.sun;
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.45;
    sun.shadow.radius = 1.6;
    sun.target.position.set(SX / 2, 40, SZ / 2);
    s.add(sun, sun.target, this.hemi);

    for (let i = 0; i < 6; i++) {
      const l = steadyLight(new THREE.PointLight(0xffc77a, 0, 60, 1.6));
      l.castShadow = false; s.add(l); this.lampLights.push(l);
    }
    for (let i = 0; i < 4; i++) {
      const l = steadyLight(new THREE.PointLight(0xffa04a, 0, 140, 1.4));
      s.add(l); this.flashLights.push({ l, t: 1, i0: 0, dur: 1 });
    }
    this.makeClouds();
    this.todCur = this.todValues(TODS[0]);
    this.todFrom = this.todCur;
    this.applyTod(this.todCur, true);
    this.setupComposer();
  }

  setupComposer() {
    const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight);
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    rt.depthTexture = new THREE.DepthTexture(w, h);   // a luz volumétrica lê a profundidade
    this.composer = new EffectComposer(this.renderer, rt);
    try {
      this.ao = new N8AOPass(this.scene, this.camera, w, h);
      const c = this.ao.configuration;
      c.gammaCorrection = false;
      c.aoRadius = 3.2; c.distanceFalloff = 1.0; c.intensity = 2.4;
      c.halfRes = true;
      this.ao.setQualityMode('Low');
      this.composer.addPass(this.ao);
    } catch (e) {
      console.warn('AO indisponível', e);
      this.ao = null;
    }
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.renderPass.enabled = !this.ao;
    this.composer.insertPass(this.renderPass, 0);
    // lente gravitacional do buraco negro (só liga quando existe um)
    this.lensPass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uC: { value: new THREE.Vector2(0.5, 0.5) }, uR: { value: 0.05 }, uAspect: { value: 1 }, uK: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform vec2 uC; uniform float uR, uAspect, uK; varying vec2 vUv;
        void main(){
          vec2 asp = vec2(uAspect, 1.0);
          vec2 d = (vUv - uC) * asp; float r = length(d);
          vec2 uv = vUv;
          if (r > uR) {
            // a luz de trás contorna o horizonte (sem imagem invertida: a sombra fica preta e contínua)
            float fade = (1.0 - smoothstep(uR * 3.5, uR * 8.0, r)) * uK;
            float Re = uR * 0.78;
            float f = 1.0 - Re * Re / (r * r) * fade;
            float tw = 0.6 * fade * uR * uR / (r * r); // arrasto: o fundo gira em volta
            float c = cos(tw), sn = sin(tw);
            uv = uC + vec2(c * d.x - sn * d.y, sn * d.x + c * d.y) * f / asp;
          }
          gl_FragColor = texture2D(tDiffuse, uv);
        }`,
    });
    this.lensPass.enabled = false;
    this.vol = new VolumetricPass(this.camera, CLOUD_GLSL, U as unknown as Record<string, { value: unknown }>);
    this.volLights = [...this.lampLights, ...this.flashLights.map((f) => f.l)];
    this.composer.addPass(this.vol);
    this.composer.addPass(this.lensPass);
    this.composer.addPass(new OverlayPass(this));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.55, 1.25);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uSat: { value: 1.0 }, uVig: { value: 0.32 }, uWater: { value: 0 }, uRed: { value: 0 }, uRedDir: { value: new THREE.Vector2() }, uBlur: { value: 0 }, uDark: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uSat, uVig, uWater, uRed, uBlur, uDark; uniform vec2 uRedDir; varying vec2 vUv;
        void main(){ vec2 uv = vUv;
          if (uWater > 0.0) uv += vec2(sin(uv.y * 30.0 + uVig * 0.0), cos(uv.x * 26.0)) * 0.002 * uWater;
          vec4 c = texture2D(tDiffuse, uv);
          c.rgb = max(c.rgb, 0.0); // o buraco negro escreve luz negativa para o brilho não invadir o horizonte
          if (uBlur > 0.002) {
            // borrão radial barato (tontura, perda de sangue)
            vec2 o = (vUv - 0.5) * 0.035 * uBlur;
            c = (c + texture2D(tDiffuse, uv - o) + texture2D(tDiffuse, uv - o * 2.0) + texture2D(tDiffuse, uv + vec2(o.y, -o.x) * 1.6) + texture2D(tDiffuse, uv + o)) * 0.2;
          }
          float l = dot(c.rgb, vec3(0.2126,0.7152,0.0722));
          c.rgb = max(mix(vec3(l), c.rgb, uSat), 0.0);
          c.rgb = mix(c.rgb, c.rgb * vec3(0.38, 0.72, 0.95) + vec3(0.0, 0.05, 0.11), uWater);
          vec2 q = vUv - 0.5; float v = 1.0 - dot(q, q) * uVig * 2.2; c.rgb *= v;
          if (uRed > 0.001) {
            // borda vermelha, mais forte do lado de onde veio o tiro
            float d = length(q * vec2(1.25, 1.0));
            float side = dot(normalize(q + 1e-5), uRedDir);
            float e = smoothstep(0.18, 0.62, d + side * 0.16 * length(uRedDir));
            c.rgb = mix(c.rgb, vec3(0.30, 0.0, 0.015) + c.rgb * 0.25, clamp(uRed * e, 0.0, 0.92));
          }
          if (uDark > 0.001) { float d2 = length(q); c.rgb *= 1.0 - uDark * smoothstep(0.1, 0.75, d2); }
          gl_FragColor = c; }`,
    });
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.smaa = new SMAAPass();
    this.composer.addPass(this.smaa);
    // acabamento de imagem (já em cor de tela): visão noturna, curva de filme, tons divididos, grão
    this.finish = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uNight: { value: this.todCur?.moon ?? 0 }, uLook: { value: this.look }, uGrain: { value: 1 }, uNvg: { value: 0 }, uCam: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uTime, uNight, uLook, uGrain, uNvg, uCam; varying vec2 vUv;
        float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        void main(){
          vec2 q = vUv - 0.5;
          vec2 uv = vUv;
          if (uCam > 0.001) {
            // olho de peixe da câmera corporal: o centro cresce, a borda encurva
            float r2 = dot(q * vec2(1.6, 1.0), q * vec2(1.6, 1.0));
            uv = 0.5 + q * (1.0 - uCam * 0.42 * (0.55 - r2));
          }
          // aberração de lente bem leve, só nos cantos (forte na câmera corporal)
          vec2 ca = q * dot(q, q) * (0.0045 * uLook + 0.03 * uCam);
          vec3 c = vec3(texture2D(tDiffuse, uv - ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv + ca).b);
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          // visão noturna: no escuro o olho perde a cor e puxa para o azul; a luz dos postes continua quente
          float nk = uNight * (1.0 - smoothstep(0.05, 0.42, l));
          c = mix(c, vec3(l) * vec3(0.8, 0.94, 1.22), nk * 0.62);
          // curva de filme suave e tons divididos (sombra fria, luz quente)
          vec3 s = c * c * (3.0 - 2.0 * c);
          c = mix(c, s, 0.16 * uLook);
          float hi = smoothstep(0.35, 0.95, l), lo = 1.0 - smoothstep(0.0, 0.32, l);
          c += (vec3(0.022, 0.008, -0.018) * hi + vec3(-0.008, 0.002, 0.016) * lo) * uLook;
          // preto levemente levantado (fosco), nunca preto chapado
          c = c * (1.0 - 0.018 * uLook) + vec3(0.010, 0.013, 0.018) * uLook;
          // grão de filme, mais visível nos tons médios
          float g = hash(gl_FragCoord.xy + fract(uTime * 13.7) * 917.0) - 0.5;
          c += g * uGrain * mix(0.008, 0.028, smoothstep(0.5, 1.0, uLook)) * (0.35 + 0.65 * (1.0 - abs(l * 2.0 - 1.0)));
          if (uCam > 0.001) {
            // vídeo de câmera barata: menos cor, contraste duro, luz estourando, borda escura e ruído de compressão
            float lc = dot(c, vec3(0.2126, 0.7152, 0.0722));
            vec3 v = mix(vec3(lc), c, 0.72);
            v = pow(max(v, 0.0), vec3(0.78)) * 1.04 + vec3(0.0, 0.006, 0.012); // ganho automático: o escuro clareia e chia
            float bl = hash(floor(gl_FragCoord.xy / 3.0) + floor(uTime * 30.0)) - 0.5;
            v += bl * 0.03;
            v *= 1.0 - smoothstep(0.32, 0.78, length(q * vec2(1.25, 1.0))) * 0.75;
            c = mix(c, v, uCam);
          }
          if (uNvg > 0.001) {
            // óculos de visão noturna: amplifica a pouca luz, fósforo verde, chiado, tubo redondo e luz forte estourando
            float a = 1.0 - exp(-l * 11.0);
            a = a * 0.92 + smoothstep(0.55, 1.0, l) * 0.35;
            float n = hash(gl_FragCoord.xy * 0.71 + fract(uTime * 23.1) * 613.0) - 0.5;
            a += n * 0.16 * (1.0 - a * 0.6);
            a *= 0.94 + 0.06 * sin(gl_FragCoord.y * 1.7 + uTime * 40.0);
            vec3 nv = vec3(0.32, 1.0, 0.42) * a * 0.95 + vec3(0.02, 0.05, 0.02);
            nv = mix(nv, vec3(0.85, 1.0, 0.85), smoothstep(0.82, 1.0, a) * 0.6);
            vec2 t = q * vec2(1.0, 0.72);
            float r = length(t);
            nv *= 1.0 - smoothstep(0.36, 0.43, r);
            nv *= 1.0 - r * 0.9;
            c = mix(c, nv, uNvg);
          }
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`,
    });
    this.composer.addPass(this.finish);
    this.setQuality(this.quality);
  }

  /** 1 = combate (curva de filme, tons divididos, grão), 0.5 = destruição (mais leve e colorido) */
  look = 0.5;
  setLook(k: number) { this.look = k; if (this.finish) this.finish.uniforms.uLook.value = k; }

  /** ajustes finos do jogador por cima da qualidade: resolução, sombras, neblina, oclusão, brilho */
  ovr = { res: 1, shadows: true, vol: true, ao: true, bloom: true };
  setOverrides(o: Partial<{ res: number; shadows: boolean; vol: boolean; ao: boolean; bloom: boolean }>) {
    const before = JSON.stringify(this.ovr);
    Object.assign(this.ovr, o);
    if (JSON.stringify(this.ovr) !== before) this.setQuality(this.quality);
  }
  setQuality(q: number) {
    q = Math.max(0, Math.min(3, q | 0));
    this.quality = q;
    perf.lite = q === 0 ? 2 : q === 1 ? 1 : 0;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const pr = [0.55, Math.min(dpr, 1) * 0.8, Math.min(dpr, 1.25), dpr][q] * this.ovr.res;
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    if (this.ao) {
      this.ao.enabled = q > 1 && this.ovr.ao;
      this.renderPass.enabled = !this.ao.enabled;
      this.ao.configuration.halfRes = q < 3;
    }
    this.smaa.enabled = q > 1;
    this.bloom.enabled = q > 0 && this.ovr.bloom;
    this.vol.enabled = q > 0 && this.ovr.vol;
    // na mínima, sem sombra do sol (é o que mais pesa)
    const sh = this.ovr.shadows && q > 0;
    if (this.sun.castShadow !== sh) this.sun.castShadow = sh;
    this.vol.setQuality(q);
    this.applyFog();
    this.finish.enabled = q > 0 || this.nvg > 0.001;
    const ms = q === 1 ? 1024 : q === 2 ? 2048 : 4096;
    if (this.sun.shadow.mapSize.x !== ms) {
      this.sun.shadow.mapSize.set(ms, ms);
      this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null;
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
  }

  resize() {
    const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight);
    this.renderer.setSize(w, h, false);
    // tela dividida: o pós-processamento trabalha no tamanho de uma metade
    this.composer.setSize(w / this.splitN, h);
    this.camera.aspect = w / this.splitN / h;
    this.camera.updateProjectionMatrix();
  }

  /** quantas câmeras dividem a tela (1 = tela inteira) */
  splitN = 1;
  setSplit(n: number) {
    if (n === this.splitN) return;
    this.splitN = n;
    this.resize();
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, Math.max(2, innerWidth), Math.max(2, innerHeight));
  }
  /** Tela dividida: desenha cada câmera numa faixa vertical da tela, com todo o pós-processamento. */
  renderViews(views: { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number }[]) {
    const n = views.length;
    this.setSplit(n);
    const W = Math.max(2, innerWidth), H = Math.max(2, innerHeight), w = W / n;
    const cam = this.camera, r = this.renderer;
    r.setScissorTest(true);
    for (let i = 0; i < n; i++) {
      const v = views[i];
      cam.position.copy(v.pos); cam.quaternion.copy(v.quat);
      cam.fov = v.fov; cam.aspect = w / H; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      r.setViewport(i * w, 0, w, H); r.setScissor(i * w, 0, w, H);
      this.render();
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, W, H);
  }

  makeClouds() {
    const r = (a: number, b: number) => a + Math.random() * (b - a);
    const boxes: number[][] = [];
    for (let c = 0; c < 9; c++) {
      const cx = r(-300, SX + 300), cz = r(-300, SZ + 300), cy = r(200, 250);
      const list: number[][] = [];
      const n = 4 + (Math.random() * 5) | 0;
      for (let i = 0; i < n; i++) {
        const w = r(14, 34), h = r(6, 13), d = r(12, 28);
        list.push([r(-30, 30), r(-2, 6), r(-18, 18), w, h, d]);
      }
      this.cloudData.push({ x: cx, y: cy, z: cz, boxes: list });
      boxes.push(...list);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.12, transparent: true, opacity: 0.88 });
    this.clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, boxes.length);
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);
  }

  updateClouds(dt: number) {
    const m = new THREE.Matrix4(); let k = 0;
    const wind = U.uWind.value;
    for (const c of this.cloudData) {
      c.x += wind.x * dt * 0.8; c.z += wind.y * dt * 0.8;
      if (c.x > SX + 360) c.x -= SX + 720;
      if (c.z > SZ + 360) c.z -= SZ + 720;
      for (const b of c.boxes) {
        m.makeScale(b[3], b[4], b[5]).setPosition(c.x + b[0], c.y + b[1], c.z + b[2]);
        this.clouds.setMatrixAt(k++, m);
      }
    }
    this.clouds.instanceMatrix.needsUpdate = true;
  }

  // ---------- Chunks ----------
  /** avisado a cada chunk refeito (o asfalto liso da pista acompanha os buracos) */
  onChunk: ((c: number) => void) | null = null;
  rebuildChunk(world: World, c: number) {
    this.onChunk?.(c);
    const cx = c % CX, cz = ((c / CX) | 0) % CZ, cy = (c / (CX * CZ)) | 0;
    const P = CS + 2;
    const x0 = cx * CS - 1, y0 = cy * CS - 1, z0 = cz * CS - 1;
    const pm = this.padM, pt = this.padT, ps = this.padS;
    let solid = 0;
    const mat = world.mat, tint = world.tint, stain = world.stain;
    for (let y = 0; y < P; y++) {
      const wy = y0 + y;
      for (let z = 0; z < P; z++) {
        const wz = z0 + z;
        let o = P * (z + P * y);
        if (wy < 0) { pm.fill(M.BEDROCK, o, o + P); pt.fill(0, o, o + P); ps.fill(0, o, o + P); continue; }
        if (wy >= SY || wz < 0 || wz >= SZ) { pm.fill(0, o, o + P); continue; }
        const rowBase = DZ * wz + DY * wy;
        for (let x = 0; x < P; x++, o++) {
          const wx = x0 + x;
          if (wx < 0 || wx >= SX) { pm[o] = 0; continue; }
          const v = mat[rowBase + wx];
          pm[o] = v; pt[o] = tint[rowBase + wx]; ps[o] = stain[rowBase + wx];
          if (v && x > 0 && x < P - 1 && y > 0 && y < P - 1 && z > 0 && z < P - 1) solid++;
        }
      }
    }
    const old = this.chunkMesh[c], oldG = this.chunkGlass[c], oldW = this.chunkWater[c];
    if (old) { this.chunkGroup.remove(old); old.geometry.dispose(); this.chunkMesh[c] = null; }
    if (oldG) { this.chunkGroup.remove(oldG); oldG.geometry.dispose(); this.chunkGlass[c] = null; }
    if (oldW) { this.chunkGroup.remove(oldW); oldW.geometry.dispose(); this.chunkWater[c] = null; }
    if (!solid) return;
    meshPadded(pm, pt, P, P, P, x0 + 1, y0 + 1, z0 + 1, this.buf, this.bufG, this.bufW, ps);
    const geoW = this.bufW.toGeometry();
    if (geoW) {
      const mesh = new THREE.Mesh(geoW, this.matWater);
      mesh.position.set(x0 + 1, y0 + 1, z0 + 1);
      mesh.receiveShadow = true; mesh.renderOrder = 1;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.chunkGroup.add(mesh); this.chunkWater[c] = mesh;
    }
    const geo = this.buf.toGeometry();
    if (geo) {
      const mesh = new THREE.Mesh(geo, this.matOpaque);
      mesh.position.set(x0 + 1, y0 + 1, z0 + 1);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.customDepthMaterial = this.matDepthQ;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.chunkGroup.add(mesh); this.chunkMesh[c] = mesh;
    }
    const geoG = this.bufG.toGeometry();
    if (geoG) {
      const mesh = new THREE.Mesh(geoG, this.matGlass);
      mesh.position.set(x0 + 1, y0 + 1, z0 + 1);
      mesh.receiveShadow = true; mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.chunkGroup.add(mesh); this.chunkGlass[c] = mesh;
    }
  }

  /** Refaz chunks sujos dentro de um orçamento de tempo (ms). */
  processDirty(world: World, budgetMs: number) {
    if (!world.dirtyList.length) return 0;
    const t0 = performance.now();
    const cam = this.camera.position;
    // os mais próximos primeiro
    if (world.dirtyList.length > 1) {
      world.dirtyList.sort((a, b) => this.chunkDist(b, cam) - this.chunkDist(a, cam));
    }
    let n = 0, shadow = false;
    while (world.dirtyList.length) {
      const c = world.dirtyList.pop()!;
      world.dirty[c] = 0;
      if (world.dirtyOpq[c]) { shadow = true; world.dirtyOpq[c] = 0; }
      this.rebuildChunk(world, c);
      n++;
      if (performance.now() - t0 > budgetMs) break;
    }
    if (shadow) this.renderer.shadowMap.needsUpdate = true;
    return n;
  }

  chunkDist(c: number, p: THREE.Vector3) {
    const cx = c % CX, cz = ((c / CX) | 0) % CZ, cy = (c / (CX * CZ)) | 0;
    const dx = (cx + 0.5) * CS - p.x, dy = (cy + 0.5) * CS - p.y, dz = (cz + 0.5) * CS - p.z;
    return dx * dx + dy * dy + dz * dz;
  }

  // ---------- Hora do dia ----------
  todValues(t: Tod) {
    const c = (h: number) => new THREE.Color(h);
    return {
      elev: t.elev, az: t.az, sun: c(t.sun), sunI: t.sunI, zen: c(t.zen), mid: c(t.mid), hor: c(t.hor), gnd: c(t.gnd),
      hemiS: c(t.hemiS), hemiG: c(t.hemiG), hemiI: t.hemiI, env: t.env, fog: c(t.fog), exp: t.exp,
      lamp: t.lamp, stars: t.stars, cloud: t.cloud, cloudCol: c(t.cloudCol), ao: c(t.ao), moon: t.moon ?? 0,
      vd: t.vol?.[0] ?? 0.003, vf: t.vol?.[1] ?? 0.03, vm: t.vol?.[2] ?? 0, vmh: t.vol?.[3] ?? 5, vg: t.vol?.[4] ?? 0.7,
      vs: t.vol?.[5] ?? 1, va: t.vol?.[6] ?? 0.7, vn: t.vol?.[7] ?? 0.5, vsh: t.shafts ?? 0.5,
    };
  }

  setTod(i: number) {
    this.tod = (i + TODS.length) % TODS.length;
    this.todFrom = this.cloneTod(this.todCur);
    this.todT = 0;
  }

  cloneTod(v: any) {
    const o: any = {};
    for (const k in v) o[k] = v[k] instanceof THREE.Color ? v[k].clone() : v[k];
    return o;
  }

  applyTod(v: any, regenEnv: boolean) {
    const el = THREE.MathUtils.degToRad(v.elev), az = THREE.MathUtils.degToRad(v.az);
    const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
    U.uSunDir.value.copy(dir);
    const center = new THREE.Vector3(SX / 2, 40, SZ / 2);
    this.sun.position.copy(center).addScaledVector(dir, 420);
    const dk = this.dark;
    this.sun.color.copy(v.sun); this.sun.intensity = v.sunI * (1 - 0.6 * dk);
    this.hemi.color.copy(v.hemiS); this.hemi.groundColor.copy(v.hemiG); this.hemi.intensity = v.hemiI * (1 - 0.65 * dk);
    const su = skyMat.uniforms;
    su.uZenith.value.copy(v.zen); su.uMid.value.copy(v.mid); su.uHorizon.value.copy(v.hor); su.uGround.value.copy(v.gnd);
    su.uSunColor.value.copy(v.sun); su.uStars.value = v.stars; su.uMoon.value = v.moon;
    su.uSunSize.value = v.stars > 0.5 ? 0.0012 : 0.0025;
    if (this.finish) this.finish.uniforms.uNight.value = v.moon;
    (this.scene.fog as THREE.Fog).color.copy(v.fog);
    this.renderer.toneMappingExposure = v.exp * (1 - 0.22 * dk);
    U.uLamp.value = v.lamp * 3.2;
    U.uCloud.value = v.cloud;
    const cm = this.clouds.material as THREE.MeshStandardMaterial;
    cm.color.copy(v.cloudCol); cm.emissive.copy(v.cloudCol);
    this.matOpaque.envMapIntensity = v.env; this.matGlass.envMapIntensity = v.env * 1.4; this.matWater.envMapIntensity = v.env * 2.2;
    if (this.ao) this.ao.configuration.color = v.ao.clone();
    for (const l of this.lampLights) l.intensity = Math.max(0, v.lamp - 0.3) * 260;
    this.fitShadow(dir);
    if (regenEnv) this.regenEnv();
    this.renderer.shadowMap.needsUpdate = true;
  }

  regenEnv() {
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.skyScene, 0.02, 0.1, 3000);
    this.scene.environment = this.envRT.texture;
    old?.dispose();
  }

  fitShadow(dir: THREE.Vector3) {
    const cam = this.sun.shadow.camera as THREE.OrthographicCamera;
    cam.position.copy(this.sun.position);
    cam.lookAt(this.sun.target.position);
    cam.updateMatrixWorld();
    const inv = cam.matrixWorldInverse;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
    const v = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? SX + 8 : -8, i & 2 ? 120 : -2, i & 4 ? SZ + 8 : -8).applyMatrix4(inv);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
    }
    cam.left = x0; cam.right = x1; cam.bottom = y0; cam.top = y1;
    cam.near = Math.max(0.5, -z1 - 60); cam.far = -z0 + 20;
    cam.updateProjectionMatrix();
    void dir;
  }

  updateTod(dt: number) {
    if (this.todT >= 1) return;
    this.todT = Math.min(1, this.todT + dt / 2.2);
    const t = this.todT * this.todT * (3 - 2 * this.todT);
    const a = this.todFrom, b: any = this.todValues(TODS[this.tod]);
    const v: any = {};
    for (const k in b) {
      if (b[k] instanceof THREE.Color) v[k] = a[k].clone().lerp(b[k], t);
      else if (k === 'az') {
        let d = b.az - a.az; if (d > 180) d -= 360; if (d < -180) d += 360;
        v.az = a.az + d * t;
      } else v[k] = a[k] + (b[k] - a[k]) * t;
    }
    this.todCur = v;
    this.envTimer -= dt;
    const regen = this.todT >= 1 || this.envTimer <= 0;
    if (regen) this.envTimer = 0.25;
    this.applyTod(v, regen);
  }

  flash(x: number, y: number, z: number, intensity: number, dur: number, color = 0xffa04a) {
    let best = this.flashLights[0];
    for (const f of this.flashLights) if (f.t >= 1) { best = f; break; }
    best.l.position.set(x, y, z); best.l.color.set(color);
    best.t = 0; best.i0 = intensity; best.dur = dur;
  }

  /** Luz que fica acesa enquanto é chamada todo quadro (usa a última do conjunto, que flash() só pega se faltar). */
  sustain(x: number, y: number, z: number, intensity: number, color: number) {
    const f = this.flashLights[this.flashLights.length - 1];
    f.l.position.set(x, y, z); f.l.color.set(color);
    f.t = 0; f.i0 = intensity; f.dur = 0.25;
  }

  /** Lente gravitacional em volta de um ponto (raio R do horizonte, em voxels). null desliga. */
  lens(p: THREE.Vector3 | null, R: number, k: number) {
    const L = this.lensPass;
    if (!L) return;
    if (!p || k <= 0.001) { L.enabled = false; return; }
    _lc.copy(p).applyMatrix4(this.camera.matrixWorldInverse);
    if (_lc.z > -R * 1.2) { L.enabled = false; return; } // atrás (ou em volta) da câmera
    _lp.copy(p).project(this.camera);
    _lr.setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(R).add(p).project(this.camera);
    const sz = this.renderer.getSize(_ls);
    const aspect = sz.x / Math.max(1, sz.y);
    const u = L.uniforms;
    u.uC.value.set(_lp.x * 0.5 + 0.5, _lp.y * 0.5 + 0.5);
    u.uR.value = Math.hypot((_lr.x - _lp.x) * 0.5 * aspect, (_lr.y - _lp.y) * 0.5);
    u.uAspect.value = aspect; u.uK.value = k;
    L.enabled = true;
  }

  updateFlashes(dt: number) {
    for (const f of this.flashLights) {
      if (f.t >= 1) { f.l.intensity = 0; continue; }
      f.t = Math.min(1, f.t + dt / f.dur);
      f.l.intensity = f.i0 * (1 - f.t) * (1 - f.t);
    }
  }

  underwater = 0;
  /** Cena desenhada por cima de tudo (arma em primeira pessoa), sem atravessar paredes. */
  overlay: { scene: THREE.Scene; camera: THREE.Camera } | null = null;
  render() {
    const gu = this.grade.uniforms.uWater;
    gu.value += (this.underwater - gu.value) * 0.25;
    this.finish.uniforms.uTime.value = performance.now() / 1000;
    const k = this.strobe > 0.003 ? Math.min(1, this.strobe) : 0;
    this.gloomK += (this.gloom - this.gloomK) * 0.035;
    if (this.gloom === 0 && this.gloomK < 0.003) this.gloomK = 0;
    const active = k > 0 || this.gloomK > 0;
    if (active || this.strobeOn) {
      const v = this.todCur, gk = this.gloomK;
      this.strobeOn = active;
      this.renderer.toneMappingExposure = v.exp * (1 + k * 0.55) * (1 - gk * 0.3);
      this.hemi.intensity = v.hemiI * (1 + k * 2.4) * (1 - gk * 0.35);
      this.sun.intensity = v.sunI * (1 - gk * 0.65);
      skyMat.uniforms.uFlash.value = k; skyMat.uniforms.uGloom.value = gk;
    }
    U.uCarLights.value = this.carLights ? THREE.MathUtils.smoothstep(this.todCur.lamp, 0.3, 0.8) : 0;
    this.updateVol();
    // sombra do sol: na qualidade alta todo quadro; abaixo, no máximo 30 (média) ou 15 (leve) vezes por segundo
    const sm = this.renderer.shadowMap;
    let defer = false;
    if (sm.needsUpdate && this.quality < 3) {
      const now = performance.now();
      if (now - this.shT < (this.quality <= 1 ? 62 : 30)) { defer = true; sm.needsUpdate = false; } else this.shT = now;
    }
    this.composer.render();
    if (defer) sm.needsUpdate = true;
  }
  private shT = 0;

  /** Compila de uma vez todos os shaders (inclusive dos efeitos que ainda vão aparecer e de todas as qualidades),
   *  por trás da tela de carregamento: assim nada trava na primeira explosão. */
  async warmup(full = true) {
    const sc = this.scene, r = this.renderer;
    const shown: THREE.Object3D[] = [], culled: THREE.Object3D[] = [];
    sc.traverse((o) => {
      if ((o as THREE.Light).isLight) return;
      if (!o.visible) { shown.push(o); o.visible = true; }
      if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
    });
    const q = this.quality, ovr = { ...this.ovr }, lens = this.lensPass.enabled;
    const frame = () => new Promise<void>((res) => requestAnimationFrame(() => res()));
    try {
      // tudo ligado (sombra, oclusão, neblina, brilho): troca de qualidade depois não recompila nada
      if (full) {
        this.ovr = { ...this.ovr, shadows: true, vol: true, ao: true, bloom: true };
        this.setQuality(3); this.lensPass.enabled = true;
        await r.compileAsync(sc, this.camera);
        r.shadowMap.needsUpdate = true; this.shT = 0;
        this.composer.render();
        await frame();
      }
      if (q < 3 || !full) {
        this.ovr = ovr; this.setQuality(q); this.lensPass.enabled = lens;
        await r.compileAsync(sc, this.camera);
        r.shadowMap.needsUpdate = true; this.shT = 0;
        this.composer.render();
        await frame();
      }
    } catch (e) { console.warn('warmup', e); }
    for (const o of shown) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    this.ovr = ovr; this.setQuality(q); this.lensPass.enabled = lens;
    r.shadowMap.needsUpdate = true;
  }

  /** Luz volumétrica do quadro: ar do horário × névoa do mapa, sombra do sol, postes, clarões e fachos pedidos. */
  private updateVol() {
    const vp = this.vol;
    const on = this.quality > 0 && this.underwater < 0.5;
    if (vp.enabled !== on) { vp.enabled = on; this.applyFog(); }
    if (!on) { vp.spots.length = 0; vp.points.length = 0; return; }
    vp.depthTex = this.ao && this.ao.enabled ? (this.ao.beautyRenderTarget?.depthTexture ?? null) : null;
    this.camera.updateMatrixWorld();   // a câmera deste quadro (senão a neblina fica um quadro atrasada)
    const v = this.todCur, gk = this.gloomK;
    _amb.copy(v.fog).multiplyScalar(this.hemi.intensity * v.va * (1 - gk * 0.35));
    _vp.dens = v.vd * (1 + gk * 1.2); _vp.fall = v.vf; _vp.mist = v.vm; _vp.mistH = v.vmh; _vp.g = v.vg;
    _vp.sunK = v.vs; _vp.ambK = v.va; _vp.noise = v.vn;
    const far = (this.scene.fog as THREE.Fog).far;
    vp.setup(this.volLights, this.sun, v.vs * (1 - gk * 0.6), _amb, _vp, this.haze, this.volY0, this.volWaterY, Math.min(far, 560), 1, v.vsh * (1 - gk));
  }

  /** Neblina: começa em `near` e fecha tudo em `far`. Com a luz volumétrica ligada, usa `vol` (a neblina perto vem do ar). */
  setFog(near: number, far: number, vol?: [number, number]) {
    this.fogBase = [near, far];
    this.fogVolNF = vol ?? null;
    this.applyFog();
  }
  private applyFog() {
    const f = this.scene.fog as THREE.Fog;
    const nf = this.vol?.enabled && this.fogVolNF ? this.fogVolNF : this.fogBase;
    f.near = nf[0]; f.far = nf[1];
  }

  /** Troca o horário na hora, sem transição (troca de mapa). */
  setTodNow(i: number) {
    this.tod = (i + TODS.length) % TODS.length;
    this.todCur = this.todValues(TODS[this.tod]);
    this.todFrom = this.cloneTod(this.todCur);
    this.todT = 1;
    this.applyTod(this.todCur, true);
  }
}
