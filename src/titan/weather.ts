// Clima e horário da luta dos Titãs: escolhidos no menu (ou sorteados). Chuva com céu fechado,
// temporal com raios caindo em volta da briga, e o horário (de noite a cidade acende).
import type * as THREE from 'three';
import type { Game } from '../game';
import type { Lightning } from '../forces';
import { Rain } from '../rain';
import { U } from '../render';

export const TOD_T = ['Do mapa', 'Manhã', 'Meio-dia', 'Pôr do sol', 'Noite', 'Sorteado'];
export const WEATHER_T = ['Limpo', 'Chuva', 'Temporal', 'Sorteado'];

interface Pos { pos: THREE.Vector3; alive: boolean }

export class Weather {
  kind: number;
  private rain: Rain | null = null;
  private todSet = false;
  private boltT = 4;
  constructor(private g: Game, private sky: Lightning, tod: number, w: number) {
    if (tod === 4) tod = (Math.random() * 4) | 0;
    if (w === 3) w = Math.random() < 0.45 ? 0 : Math.random() < 0.55 ? 1 : 2;
    this.kind = w;
    if (tod >= 0 && tod <= 3) { g.render.setTodNow(tod); this.todSet = true; }
    if (w > 0) {
      this.rain = new Rain(g.render.scene, w === 2);
      sky.baseGloom = w === 2 ? 1 : 0.55;
      const f = g.map.fog, v = g.map.fogVol;
      const k = w === 2 ? 0.55 : 0.72;
      g.render.setFog(f[0] * k, f[1] * k, v ? [v[0] * k, v[1] * k] : undefined);
      g.sfx.rain?.(w);
      U.uWet.value = w === 2 ? 1 : 0.7;
    }
  }
  /** só a chuva caindo (durante as conversas o resto para) */
  rainOnly(dt: number, cam: THREE.Vector3) { this.rain?.update(dt, cam); }
  update(dt: number, heroes: Pos[], cam: THREE.Vector3) {
    this.rain?.update(dt, cam);
    if (this.kind !== 2) return;
    // temporal: um raio de tempos em tempos perto da luta (às vezes bem em cima de alguém)
    this.boltT -= dt;
    if (this.boltT > 0) return;
    this.boltT = 2.5 + Math.random() * 5;
    const alive = heroes.filter((h) => h.alive);
    const c = alive[(Math.random() * alive.length) | 0]?.pos ?? cam;
    const a = Math.random() * 6.28, r = Math.random() < 0.25 ? Math.random() * 8 : 18 + Math.random() * 60;
    this.sky.fire(c.x + Math.cos(a) * r, 200, c.z + Math.sin(a) * r, 1 + Math.random() * 0.8);
  }
  dispose() {
    this.rain?.dispose(); this.rain = null;
    if (this.kind > 0) {
      this.g.sfx.rain?.(0); U.uWet.value = 0;
      this.sky.baseGloom = 0; this.g.render.gloom = 0;
      this.g.render.setFog(this.g.map.fog[0], this.g.map.fog[1], this.g.map.fogVol);
    }
    if (this.todSet) this.g.render.setTodNow(this.g.map.tod);
  }
}
