// Ondas: a mesma conta no shader da água e no jogo (barcos boiando, coisas caindo no mar).
// Três ondulações longas vindas do oceano (oeste) + anéis que se abrem onde algo grande cai na água.
import * as THREE from 'three';

/** comprimento de onda, direção (x,z), amplitude relativa, fase */
const SW = [
  { l: 46, dx: 0.97, dz: 0.24, a: 0.55, p: 0.0 },
  { l: 27, dx: 0.77, dz: -0.64, a: 0.3, p: 1.3 },
  { l: 15, dx: 0.28, dz: 0.96, a: 0.15, p: 2.1 },
];
const G = 9.8; // 1 voxel ≈ 1 m neste mapa: período da onda longa ≈ 5 s
const K = SW.map((s) => (2 * Math.PI) / s.l);
const OM = K.map((k) => Math.sqrt(G * k));

export const MAX_RIP = 8;
/** Uniforms compartilhados com o material da água. */
export const SEA_U = {
  uSwell: { value: 0 },     // altura da ondulação (voxels); 0 = lago parado
  uSea: { value: 0 },       // 1 = mar aberto: água funda escura, espuma nas cristas
  uRip: { value: Array.from({ length: MAX_RIP }, () => new THREE.Vector4(0, 0, -100, 0)) },
  /** cor própria da água (rgb linear) e quanto ela manda (w): rio barrento, lago esverdeado... */
  uWaterCol: { value: new THREE.Vector4(0, 0, 0, 0) },
};

const RING_C = 13, RING_W = 4.5;

/** Altura da superfície (relativa ao nível parado) em (x, z) no instante t. */
export function seaH(x: number, z: number, t: number): number {
  let h = 0;
  const A = SEA_U.uSwell.value;
  if (A > 0) for (let i = 0; i < 3; i++) {
    const s = SW[i];
    h += A * s.a * Math.sin(K[i] * (s.dx * x + s.dz * z) - OM[i] * t + s.p);
  }
  for (const r of SEA_U.uRip.value) {
    const age = t - r.z;
    if (age <= 0 || age > 7 || r.w <= 0) continue;
    const d = Math.hypot(x - r.x, z - r.y), f = d - age * RING_C;
    h += r.w * Math.exp(-age * 0.55) * Math.exp(-(f / RING_W) * (f / RING_W)) * Math.cos(f * 1.15);
  }
  return h;
}

/** Inclinação da superfície (para os barcos jogarem com a onda). */
export function seaSlope(x: number, z: number, t: number, out: { x: number; z: number }) {
  const e = 1.5;
  out.x = (seaH(x + e, z, t) - seaH(x - e, z, t)) / (2 * e);
  out.z = (seaH(x, z + e, t) - seaH(x, z - e, t)) / (2 * e);
  return out;
}

let ripN = 0;
/** Anel de onda saindo de (x, z): amp em voxels (respingo grande ≈ 1). */
export function addRipple(x: number, z: number, amp: number, t: number) {
  const r = SEA_U.uRip.value[ripN++ % MAX_RIP];
  r.set(x, z, t, Math.min(1.8, amp));
}
export function clearRipples() { for (const r of SEA_U.uRip.value) r.set(0, 0, -100, 0); }

/** GLSL equivalente (usa uTime). */
export const SEA_GLSL = /* glsl */`
uniform float uSwell; uniform float uSea; uniform vec4 uRip[${MAX_RIP}]; uniform vec4 uWaterCol;
float seaH(vec2 p, float t) {
  float h = 0.0;
  if (uSwell > 0.0) {
    ${SW.map((s, i) => `h += uSwell * ${s.a.toFixed(3)} * sin(${K[i].toFixed(5)} * dot(vec2(${s.dx.toFixed(3)}, ${s.dz.toFixed(3)}), p) - ${OM[i].toFixed(5)} * t + ${s.p.toFixed(3)});`).join('\n    ')}
  }
  for (int i = 0; i < ${MAX_RIP}; i++) {
    vec4 r = uRip[i];
    float age = t - r.z;
    if (age <= 0.0 || age > 7.0 || r.w <= 0.0) continue;
    float f = distance(p, r.xy) - age * ${RING_C.toFixed(1)};
    h += r.w * exp(-age * 0.55) * exp(-(f / ${RING_W.toFixed(1)}) * (f / ${RING_W.toFixed(1)})) * cos(f * 1.15);
  }
  return h;
}
`;
