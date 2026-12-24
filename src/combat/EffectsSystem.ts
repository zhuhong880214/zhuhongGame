import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { ObjectPool, type Poolable } from '../core/ObjectPool';

interface Particle extends Poolable {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  gravity: number;
}

/**
 * Pooled lightweight particle system for hit sparks, smoke trails, explosions, and debris.
 * Zero per-frame mesh allocations.
 */
export class EffectsSystem {
  private readonly scene: THREE.Scene;
  private readonly sparks: ObjectPool<Particle>;
  private readonly smoke: ObjectPool<Particle>;
  private readonly explosions: ObjectPool<Particle>;
  private readonly debris: ObjectPool<Particle>;

  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly smokeGeo: THREE.IcosahedronGeometry;
  private readonly explosionGeo: THREE.SphereGeometry;
  private readonly debrisGeo: THREE.BoxGeometry;

  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly lightSmokeMat: THREE.MeshBasicMaterial;
  private readonly darkSmokeMat: THREE.MeshBasicMaterial;
  private readonly explosionMat: THREE.MeshBasicMaterial;
  private readonly debrisMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.sparkGeo = new THREE.BoxGeometry(0.45, 0.45, 1.6);
    this.smokeGeo = new THREE.IcosahedronGeometry(1.0, 0);
    this.explosionGeo = new THREE.SphereGeometry(1.0, 10, 8);
    this.debrisGeo = new THREE.BoxGeometry(0.9, 0.25, 1.4);

    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
    this.lightSmokeMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.darkSmokeMat = new THREE.MeshBasicMaterial({
      color: 0x333942,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.explosionMat = new THREE.MeshBasicMaterial({
      color: 0xff7b29,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.debrisMat = new THREE.MeshBasicMaterial({ color: 0x2f3b32 });

    this.sparks = this.makePool(BALANCE.EFFECTS.maxSparks, this.sparkGeo, this.sparkMat);
    this.smoke = this.makePool(BALANCE.EFFECTS.maxSmoke, this.smokeGeo, this.darkSmokeMat);
    this.explosions = this.makePool(BALANCE.EFFECTS.maxExplosions, this.explosionGeo, this.explosionMat);
    this.debris = this.makePool(BALANCE.EFFECTS.maxDebris, this.debrisGeo, this.debrisMat);
  }

  private makePool(count: number, geo: THREE.BufferGeometry, mat: THREE.Material): ObjectPool<Particle> {
    return new ObjectPool<Particle>(count, () => {
      const mesh = new THREE.Mesh(geo, mat.clone());
      mesh.visible = false;
      this.scene.add(mesh);
      return {
        active: false,
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        startScale: 1,
        endScale: 0,
        gravity: 0,
      };
    });
  }

  spawnHitSparks(pos: THREE.Vector3, count = 6): void {
    for (let i = 0; i < count; i++) {
      const p = this.sparks.acquire();
      if (!p) break;
      p.mesh.position.copy(pos);
      p.vel.set(
        (Math.random() - 0.5) * 65,
        (Math.random() - 0.5) * 65,
        (Math.random() - 0.5) * 65
      );
      p.life = 0;
      p.maxLife = 0.22 + Math.random() * 0.16;
      p.startScale = 1.2;
      p.endScale = 0.1;
      p.gravity = 18;
      p.mesh.scale.setScalar(p.startScale);
      p.mesh.visible = true;
    }
  }

  spawnSmoke(pos: THREE.Vector3, dark = true, scale = 2.0): void {
    const p = this.smoke.acquire();
    if (!p) return;
    p.mesh.position.copy(pos);
    p.vel.set((Math.random() - 0.5) * 8, 5 + Math.random() * 8, (Math.random() - 0.5) * 8);
    p.life = 0;
    p.maxLife = 0.9 + Math.random() * 0.5;
    p.startScale = scale;
    p.endScale = scale * 3.4;
    p.gravity = -2;
    const mat = p.mesh.material as THREE.MeshBasicMaterial;
    mat.color.copy(dark ? this.darkSmokeMat.color : this.lightSmokeMat.color);
    mat.opacity = dark ? 0.65 : 0.45;
    p.mesh.scale.setScalar(p.startScale);
    p.mesh.visible = true;
  }

  spawnExplosion(pos: THREE.Vector3, scale = 1.0): void {
    // Core fireball
    const core = this.explosions.acquire();
    if (core) {
      core.mesh.position.copy(pos);
      core.vel.set(0, 6, 0);
      core.life = 0;
      core.maxLife = 0.55;
      core.startScale = 2.6 * scale;
      core.endScale = 18.0 * scale;
      core.gravity = 0;
      const mat = core.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(0xff8c2b);
      mat.opacity = 0.95;
      core.mesh.scale.setScalar(core.startScale);
      core.mesh.visible = true;
    }

    // Smoke puffs
    for (let i = 0; i < 6; i++) {
      const s = this.smoke.acquire();
      if (!s) break;
      s.mesh.position.set(
        pos.x + (Math.random() - 0.5) * 8 * scale,
        pos.y + (Math.random() - 0.5) * 6 * scale,
        pos.z + (Math.random() - 0.5) * 8 * scale
      );
      s.vel.set(
        (Math.random() - 0.5) * 28,
        10 + Math.random() * 20,
        (Math.random() - 0.5) * 28
      );
      s.life = 0;
      s.maxLife = 1.3 + Math.random() * 0.7;
      s.startScale = 3.2 * scale;
      s.endScale = 11.0 * scale;
      s.gravity = -3;
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(i < 2 ? 0x52392b : 0x2f353d);
      mat.opacity = 0.72;
      s.mesh.scale.setScalar(s.startScale);
      s.mesh.visible = true;
    }

    // Falling debris chunks
    for (let i = 0; i < 10; i++) {
      const d = this.debris.acquire();
      if (!d) break;
      d.mesh.position.copy(pos);
      d.vel.set(
        (Math.random() - 0.5) * 75,
        (Math.random() - 0.25) * 60,
        (Math.random() - 0.5) * 75
      );
      d.life = 0;
      d.maxLife = 1.2 + Math.random() * 0.7;
      d.startScale = 1.4 * scale;
      d.endScale = 0.6 * scale;
      d.gravity = 38;
      d.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.mesh.scale.setScalar(d.startScale);
      d.mesh.visible = true;
    }
  }

  update(dt: number): void {
    this.updatePool(this.sparks, dt, false, false);
    this.updatePool(this.smoke, dt, true, false);
    this.updatePool(this.explosions, dt, true, false);
    this.updatePool(this.debris, dt, false, true);
  }

  private updatePool(pool: ObjectPool<Particle>, dt: number, fade: boolean, spin: boolean): void {
    pool.forEachActive((p) => {
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.mesh.visible = false;
        pool.release(p);
        return;
      }
      const t = p.life / p.maxLife;
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(scale);

      if (spin) {
        p.mesh.rotation.x += dt * 5.2;
        p.mesh.rotation.y += dt * 4.1;
      }
      if (fade) {
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.max(0, (1 - t) * 0.85);
      }
    });
  }

  reset(): void {
    const hide = (p: Particle): void => {
      p.mesh.visible = false;
    };
    this.sparks.releaseAll(hide);
    this.smoke.releaseAll(hide);
    this.explosions.releaseAll(hide);
    this.debris.releaseAll(hide);
  }

  dispose(): void {
    const cleanPool = (pool: ObjectPool<Particle>): void => {
      for (const p of pool.getAll()) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
    };
    cleanPool(this.sparks);
    cleanPool(this.smoke);
    cleanPool(this.explosions);
    cleanPool(this.debris);

    this.sparkGeo.dispose();
    this.smokeGeo.dispose();
    this.explosionGeo.dispose();
    this.debrisGeo.dispose();
    this.sparkMat.dispose();
    this.lightSmokeMat.dispose();
    this.darkSmokeMat.dispose();
    this.explosionMat.dispose();
    this.debrisMat.dispose();
  }
}
