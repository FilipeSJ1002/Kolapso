// Caixa de colisão de quem anda (jogador e bots): gravidade, pulo, agachar, subir degrau de 1 voxel.
import * as THREE from 'three';
import type { World } from '../world';

export const STAND_H = 5.9, CROUCH_H = 4.0, HALF_W = 0.68;

export class Mover {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  grounded = false;
  crouch = 0;
  h = STAND_H;
  /** degrau que acabou de subir/descer (a câmera alisa) */
  stepY = 0;
  /** velocidade da última queda ao tocar o chão (para o dano de queda) */
  landV = 0;
  airT = 0;
  wasGrounded = false;
  constructor(public w: World) {}

  blocked(x: number, y: number, z: number, h: number) {
    const w = this.w;
    const x0 = Math.floor(x - HALF_W), x1 = Math.floor(x + HALF_W - 1e-4);
    const z0 = Math.floor(z - HALF_W), z1 = Math.floor(z + HALF_W - 1e-4);
    const y0 = Math.floor(y + 1e-4), y1 = Math.floor(y + h - 1e-4);
    for (let yy = y0; yy <= y1; yy++) for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++)
      if (w.solid(xx, yy, zz)) return true;
    return false;
  }

  /** wish = velocidade horizontal desejada (x,z). */
  move(dt: number, wx: number, wz: number, jump: boolean, wantCrouch: boolean) {
    dt = Math.min(dt, 1 / 30);
    const p = this.pos, v = this.vel;
    this.landV = 0;
    // agachar (só levanta se couber)
    const target = wantCrouch ? 1 : 0;
    if (target < this.crouch) {
      const nh = STAND_H - (STAND_H - CROUCH_H) * Math.max(0, this.crouch - dt * 6);
      if (!this.blocked(p.x, p.y, p.z, nh)) this.crouch = Math.max(0, this.crouch - dt * 6);
    } else this.crouch = Math.min(target, this.crouch + dt * 7);
    this.h = STAND_H - (STAND_H - CROUCH_H) * this.crouch;
    // aceleração
    const k = this.grounded ? 12 : 2.2;
    const a = 1 - Math.exp(-k * dt);
    v.x += (wx - v.x) * a; v.z += (wz - v.z) * a;
    if (jump && this.grounded) { v.y = 13.5; this.grounded = false; }
    v.y = Math.max(-90, v.y - 55 * dt);
    // Y
    const ny = p.y + v.y * dt;
    this.wasGrounded = this.grounded;
    if (v.y <= 0) {
      if (this.blocked(p.x, ny, p.z, this.h)) {
        // pousa no topo do voxel mais alto embaixo
        let top = Math.floor(ny + 1e-4);
        while (top < p.y + 1 && this.blocked(p.x, top, p.z, this.h)) top++;
        if (!this.grounded && v.y < -4) this.landV = -v.y;
        p.y = top; v.y = 0; this.grounded = true;
      } else {
        p.y = ny;
        // descendo escada: gruda no chão se estava no chão e o degrau é baixo
        if (this.grounded && !this.blocked(p.x, p.y - 1.05, p.z, this.h)) this.grounded = false;
        else if (this.grounded) {
          const down = Math.floor(p.y) - (this.blocked(p.x, Math.floor(p.y) - 1, p.z, 1) ? 0 : 1);
          if (down < p.y - 0.01 && !this.blocked(p.x, down, p.z, this.h)) { this.stepY += p.y - down; p.y = down; v.y = 0; }
        } else this.grounded = false;
      }
    } else {
      if (this.blocked(p.x, ny, p.z, this.h)) v.y = 0; else p.y = ny;
      this.grounded = false;
    }
    if (!this.grounded) this.airT += dt; else this.airT = 0;
    // X e Z, com degrau
    for (let ax = 0; ax < 2; ax++) {
      const d = (ax ? v.z : v.x) * dt;
      if (!d) continue;
      const nx = ax ? p.x : p.x + d, nz = ax ? p.z + d : p.z;
      if (!this.blocked(nx, p.y, nz, this.h)) { p.x = nx; p.z = nz; continue; }
      if ((this.grounded || this.airT < 0.15) && !this.blocked(nx, p.y + 1, nz, this.h) && !this.blocked(p.x, p.y + 1, p.z, this.h)) {
        p.y += 1; this.stepY -= 1; p.x = nx; p.z = nz;
        continue;
      }
      if (ax) v.z = 0; else v.x = 0;
    }
    this.stepY *= Math.exp(-dt * 14);
    if (Math.abs(this.stepY) < 0.01) this.stepY = 0;
  }

  /** Material do chão sob os pés. */
  floor() { return this.w.get(Math.floor(this.pos.x), Math.floor(this.pos.y - 0.5), Math.floor(this.pos.z)); }
}
