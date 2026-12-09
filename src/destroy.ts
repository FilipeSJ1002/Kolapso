import { SX, SY, SZ, DY, DZ } from './config';
import { HARD, KIND, K_BEDROCK, SOUND, LEAFY, GLASSY, WATERY, INVIS, hash3, voxelColorLinear } from './materials';
import { P_NOSETTLE } from './debris';
import type { Game } from './game';

export interface CarveOpts {
  speed?: number;           // velocidade dos cacos para fora
  push?: [number, number, number]; // empurrão extra (direção do golpe)
  pChance?: number;         // fração de voxels que vira caco
  maxP?: number;
  noise?: number;           // irregularidade do buraco
  hardScale?: number;       // materiais duros resistem
  scorch?: number;          // tom queimado na borda
  filter?: (m: number) => boolean;
  collect?: boolean;        // cacos somem (pá)
  sizeMin?: number; sizeMax?: number;
  dust?: number;            // nuvens de poeira
  quiet?: boolean;          // não espanta os bichinhos (o buraco negro cuida deles)
  yMin?: number;            // não cava abaixo desta altura (herói passando rente ao chão)
}

export interface CarveResult { count: number; sounds: Float32Array; mats: Map<number, number>; cx: number; cy: number; cz: number }

const _col = new Float32Array(3);

export function carve(g: Game, cx: number, cy: number, cz: number, r: number, o: CarveOpts = {}): CarveResult {
  const w = g.world, mat = w.mat;
  const sounds = new Float32Array(8);
  const mats = new Map<number, number>();
  const res: CarveResult = { count: 0, sounds, mats, cx, cy, cz };
  const rr = r + (o.scorch ? 2.5 : 0) + 1;
  const x0 = Math.max(0, Math.floor(cx - rr)), x1 = Math.min(SX - 1, Math.floor(cx + rr));
  const y0 = Math.max(0, Math.floor(cy - rr)), y1 = Math.min(SY - 1, Math.floor(cy + rr));
  const z0 = Math.max(0, Math.floor(cz - rr)), z1 = Math.min(SZ - 1, Math.floor(cz + rr));
  const noise = o.noise ?? 0.15, hardScale = o.hardScale ?? 0;
  const speed = o.speed ?? 8;
  let pChance = o.pChance ?? 1;
  const vol = (4 / 3) * Math.PI * r * r * r;
  if (o.maxP) pChance = Math.min(pChance, o.maxP / Math.max(1, vol));
  pChance = Math.min(pChance, (g.debris.free - 500) / Math.max(1, vol));
  const sMin = o.sizeMin ?? 0.55, sMax = o.sizeMax ?? 0.95;
  const removed: number[] = [];
  const veh: number[] = [];
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const i = x + DZ * z + DY * y;
    const m = mat[i];
    if (!m || KIND[m] === K_BEDROCK || (o.yMin != null && y < o.yMin)) continue;
    const dx = x + .5 - cx, dy = y + .5 - cy, dz = z + .5 - cz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const re = r * (1 + (hash3(x, y, z, 99) - .5) * 2 * noise) * (1 - HARD[m] * hardScale);
    if (d > re) {
      if (o.scorch && d < re + 2.5) w.setTint(x, y, z, Math.round(o.scorch * (1 - (d - re) / 2.5)));
      continue;
    }
    if (o.filter && !o.filter(m)) continue;
    // fantasma de veículo: sai do caminho, mas o estrago fino (e os cacos) quem faz é o próprio carro
    if (INVIS[m]) { veh.push(i); continue; }
    removed.push(i, m, w.tint[i]);
    mats.set(m, (mats.get(m) ?? 0) + 1);
    sounds[SOUND[m]]++;
  }
  // remove primeiro, depois solta os cacos
  for (let k = 0; k < removed.length; k += 3) {
    const i = removed[k];
    w.set(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ, 0);
  }
  if (veh.length) {
    g.vehicles.carving = true;
    for (const i of veh) w.set(i % SX, (i / DY) | 0, ((i / SX) | 0) % SZ, 0);
    g.vehicles.carving = false;
  }
  res.count = removed.length / 3;
  // bichinhos pertinho voam, os de longe fogem; barcos e carros perto levam o golpe também
  if (!o.quiet) {
    g.critters.blast(cx, cy, cz, r * 0.9 + 0.5, speed * 1.2, !!o.scorch);
    if (g.boats.any) res.count += g.boats.hit(cx, cy, cz, r, speed, !!o.scorch, res);
  }
  if (g.vehicles.any && (!o.quiet || veh.length)) res.count += g.vehicles.hit(cx, cy, cz, r, speed, !!o.scorch, res, o.push, !!o.collect);
  const push = o.push;
  let dustN = 0;
  for (let k = 0; k < removed.length; k += 3) {
    const i = removed[k], m = removed[k + 1], t = removed[k + 2];
    const x = i % SX, y = (i / DY) | 0, z = ((i / SX) | 0) % SZ;
    if (Math.random() > pChance) {
      if (o.dust && dustN < o.dust && Math.random() < 0.08) {
        voxelColorLinear(m, x, y, z, t, _col, 0);
        g.fx.dust(x + .5, y + .5, z + .5, Math.sqrt(_col[0]) * 1.1, Math.sqrt(_col[1]) * 1.1, Math.sqrt(_col[2]) * 1.1, 1, 1, 2.5 + r * 0.2);
        dustN++;
      }
      continue;
    }
    const dx = x + .5 - cx, dy = y + .5 - cy, dz = z + .5 - cz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.3;
    const f = speed * (0.45 + Math.random() * 0.9) * (1.15 - Math.min(1, d / (r + 0.5))) / d;
    let vx = dx * f + (Math.random() - .5) * speed * 0.35;
    let vy = dy * f + Math.random() * speed * 0.45 + 2;
    let vz = dz * f + (Math.random() - .5) * speed * 0.35;
    if (push) { vx += push[0]; vy += push[1]; vz += push[2]; }
    let flags = o.collect ? P_NOSETTLE : 0;
    if (GLASSY[m]) flags |= P_NOSETTLE;
    let size = sMin + Math.random() * (sMax - sMin);
    if (GLASSY[m]) size *= 0.55;
    if (WATERY[m]) { size *= 0.5; vy += 3; }
    if (LEAFY[m]) size *= 0.8;
    g.debris.spawn(x + .5, y + .5, z + .5, vx, vy, vz, m, t, size, flags, x, y, z);
  }
  return res;
}

export function dominant(res: CarveResult) {
  let best = 0;
  for (let i = 1; i < 7; i++) if (res.sounds[i] > res.sounds[best]) best = i;
  return best;
}

export function explode(g: Game, x: number, y: number, z: number, r: number) {
  const power = 16 + r * 3.2;
  g.bodies.blast(x, y, z, r, power);
  g.debris.impulse(x, y, z, r * 2.4, power * 0.9);
  const res = carve(g, x, y, z, r, {
    speed: power, noise: 0.28, hardScale: 0.3, scorch: 175, maxP: 2600, dust: 30, sizeMin: 0.6, sizeMax: 1.0,
  });
  g.fx.explosion(x, y, z, r);
  g.seaBurst(x, y, z, r);
  g.fire.igniteSphere(x, y, z, r + 2.5, 0.22, 50);
  g.render.flash(x, y + 2, z, 110 * r, 0.5);
  const dist = g.render.camera.position.distanceTo({ x, y, z } as any);
  g.sfx.explosion(r, dist);
  g.render.shake = Math.max(g.render.shake, Math.min(1.6, (r * 0.09) * (1 - Math.min(1, dist / 260)) + 0.15));
  g.stats.destroyed += res.count;
  g.stats.explosions++;
  if (g.slowmo) g.ach.unlock('cinema');
  return res;
}
