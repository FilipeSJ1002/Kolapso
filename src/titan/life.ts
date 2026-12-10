// A cidade reage à briga dos Titãs: gente correndo e gritando, sirenes que crescem com o estrago
// e um helicóptero de reportagem rodeando a luta (que cai rodando se alguém acertar).
import { perf } from '../perf';
import * as THREE from 'three';
import type { Game } from '../game';
import type { Hero } from './hero';
import { model, meshVox } from '../voxmodel';
import { explode } from '../destroy';
import { SX, SZ } from '../config';
import { Skyline } from './skyline';
import { CITY } from '../gen_city';

const _v = new THREE.Vector3();

function heliMesh() {
  const { m, box, round, put } = model();
  const BODY = 0x2f5fa8, WHITE = 0xf1f1ea, GLASS = 0x9cc8e8, DARK = 0x2a2a30;
  box(-3, 0, -6, 3, 5, 5, BODY); round(-3, 0, -6, 3, 5, 5);
  box(-2, 2, 3, 2, 5, 6, GLASS); round(-2, 2, 3, 2, 5, 6);   // cabine de vidro na frente (+z)
  box(-3, 1, -2, 3, 1, 2, WHITE);                             // faixa
  box(-1, 3, -16, 1, 4, -7, BODY);                            // cauda
  box(0, 4, -17, 0, 8, -15, WHITE);                           // leme
  box(-4, -2, -5, -4, -2, 4, DARK); box(4, -2, -5, 4, -2, 4, DARK); // esquis
  put(-4, -1, -3, DARK); put(-4, -1, 2, DARK); put(4, -1, -3, DARK); put(4, -1, 2, DARK);
  box(0, 6, 0, 0, 6, 0, DARK);
  const body = meshVox(m, 0.5);
  const r = model();
  r.box(-22, 0, 0, 22, 0, 1, DARK); r.box(0, 0, -22, 1, 0, 22, DARK);
  const rotor = meshVox(r.m, 0.5);
  return { body, rotor };
}

export class CityLife {
  heli: THREE.Group | null = null;
  private rotor: THREE.Mesh | null = null;
  private ang = Math.random() * 6.28;
  private heliPos = new THREE.Vector3();
  private heliVel = new THREE.Vector3();
  private down = false; private downT = 0;
  private heliT = 8;
  private scareT = 0;
  private mat: THREE.Material | null = null;
  /** estrago acumulado (puxa as sirenes) */
  private heat = 0;
  private lastDestroyed = 0;

  private sky: Skyline | null = null;
  constructor(public g: Game, urban: boolean) {
    this.lastDestroyed = g.stats.destroyed;
    if (urban) g.critters.crowd([70, 36, 14][perf.lite]);
    // na cidade grande, a metrópole continua até o horizonte
    if (g.map.id === 'cidade' && perf.lite < 2) this.sky = new Skyline(g.render.scene, CITY.GY + 1);
  }

  update(dt: number, heroes: Hero[], listener: THREE.Vector3) {
    const g = this.g;
    // heróis empurram e assustam quem estiver perto
    g.movers.length = 0;
    for (const h of heroes) if (h.alive) g.movers.push({ p: h.chest.clone(), v: h.vel.clone(), r: 1.6 * h.sc + 0.8 });
    this.scareT -= dt;
    if (this.scareT <= 0) {
      this.scareT = 0.35;
      for (const h of heroes) if (h.alive) g.critters.scare(h.pos.x, h.pos.y, h.pos.z, 30 + 10 * h.sc, 3);
    }
    // estrago → sirenes
    const d = g.stats.destroyed - this.lastDestroyed; this.lastDestroyed = g.stats.destroyed;
    this.heat = Math.min(1, this.heat * Math.exp(-dt / 40) + d / 6000);
    g.sfx.siren(this.heat > 0.08 ? Math.min(1, this.heat * 1.6) : 0);
    // helicóptero de reportagem chega quando a briga esquenta
    this.heliT -= dt;
    if (!this.heli && this.heliT <= 0 && this.heat > 0.05) this.spawnHeli(heroes);
    if (this.heli) this.flyHeli(dt, heroes, listener);
  }

  private center(heroes: Hero[], out: THREE.Vector3) {
    out.set(0, 0, 0); let n = 0;
    for (const h of heroes) if (h.alive) { out.add(h.pos); n++; }
    return n ? out.multiplyScalar(1 / n) : out.set(SX / 2, 60, SZ / 2);
  }

  private spawnHeli(heroes: Hero[]) {
    const { body, rotor } = heliMesh();
    this.mat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2 });
    const G = new THREE.Group();
    const b = new THREE.Mesh(body, this.mat); b.castShadow = true;
    const r = new THREE.Mesh(rotor, this.mat); r.position.y = 3.6;
    G.add(b, r);
    this.g.render.scene.add(G);
    this.heli = G; this.rotor = r; this.down = false;
    const c = this.center(heroes, _v);
    this.heliPos.set(c.x + 180, c.y + 70, c.z + 40);
    this.heliVel.set(0, 0, 0);
  }

  private flyHeli(dt: number, heroes: Hero[], listener: THREE.Vector3) {
    const G = this.heli!, p = this.heliPos, v = this.heliVel, g = this.g;
    this.rotor!.rotation.y += dt * (this.down ? 14 : 28);
    if (!this.down) {
      this.ang += dt * 0.12;
      const c = this.center(heroes, _v);
      const R = 70, tx = c.x + Math.cos(this.ang) * R, tz = c.z + Math.sin(this.ang) * R;
      const ty = Math.max(c.y + 38, g.world.topY(Math.floor(Math.min(SX - 1, Math.max(0, tx))), Math.floor(Math.min(SZ - 1, Math.max(0, tz)))) + 25);
      v.lerp(_v.set(tx - p.x, ty - p.y, tz - p.z).multiplyScalar(0.6).clampLength(0, 40), 1 - Math.exp(-dt * 1.5));
      p.addScaledVector(v, dt);
      // sempre olhando para a briga, inclinado no sentido em que anda
      G.rotation.set(0, Math.atan2(c.x - p.x, c.z - p.z), 0);
      G.rotateX(Math.min(0.3, v.length() * 0.008));
      // alguém (ou algo) bateu nele: cai rodando
      for (const h of heroes) {
        if (!h.alive) continue;
        const hit = h.chest.distanceTo(p) < 5 + h.rad || (h.beam && segDist(h.beamO, h.beamE, p) < 4);
        if (hit) { this.down = true; this.downT = 0; v.add(_v.copy(h.vel).multiplyScalar(0.5)); g.sfx.explosion(0.8, listener.distanceTo(p)); g.fx.fireSmoke(p.x, p.y, p.z, 2); break; }
      }
    } else {
      this.downT += dt;
      v.y -= 22 * dt;
      G.rotation.y += dt * 5;
      p.addScaledVector(v, dt);
      if (Math.random() < 0.6) g.fx.fireSmoke(p.x, p.y + 1, p.z, 1.4);
      const ix = Math.floor(p.x), iz = Math.floor(p.z), iy = Math.floor(p.y);
      if (this.downT > 8 || p.y < 1 || g.world.solid(ix, iy - 1, iz)) {
        explode(g, p.x, p.y, p.z, 6);
        this.removeHeli();
        this.heliT = 40;
        return;
      }
    }
    G.position.copy(p);
    g.sfx.heli(Math.max(0, 1 - listener.distanceTo(p) / 260));
  }

  private removeHeli() {
    if (!this.heli) return;
    this.heli.removeFromParent();
    this.heli.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    this.heli = null; this.rotor = null;
    this.g.sfx.heli(0);
  }

  dispose() {
    this.sky?.dispose(); this.sky = null;
    this.removeHeli();
    this.g.sfx.siren(0);
    this.g.movers.length = 0;
    this.mat?.dispose();
  }
}

function segDist(a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3) {
  const ab = _v.subVectors(b, a), t = Math.max(0, Math.min(1, new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(1e-6, ab.lengthSq())));
  return new THREE.Vector3().copy(a).addScaledVector(ab, t).distanceTo(p);
}
