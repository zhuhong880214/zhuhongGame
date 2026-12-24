import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool, type Poolable } from '../core/ObjectPool';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
import type { EffectsSystem } from './EffectsSystem';

interface FlakBurst extends Poolable {
  active: boolean;
  warningMesh: THREE.Mesh;
  pos: THREE.Vector3;
  timer: number;
  warnSec: number;
}

const MAX_ACTIVE_FLAK = 8;
const ENGAGE_RANGE = 1480;

/**
 * Ship-triggered Flak anti-aircraft burst system (V3 §8.3 & §14):
 * - Spawns warned bursts ahead of the player's path (never silently inside player)
 * - 0.8s visible translucent warning sphere before detonating
 * - 22m blast radius, 10 damage on detonation
 */
export class FlakSystem {
  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<FlakBurst>;
  private readonly warnGeo: THREE.SphereGeometry;
  private readonly warnMat: THREE.MeshBasicMaterial;
  private spawnTimer = 1.6;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.warnGeo = new THREE.SphereGeometry(BALANCE.FLAK.blastRadius * 0.65, 12, 10);
    this.warnMat = new THREE.MeshBasicMaterial({
      color: 0xff9f43,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    this.pool = new ObjectPool<FlakBurst>(MAX_ACTIVE_FLAK, () => {
      const warningMesh = new THREE.Mesh(this.warnGeo, this.warnMat.clone());
      warningMesh.visible = false;
      this.scene.add(warningMesh);
      return {
        active: false,
        warningMesh,
        pos: new THREE.Vector3(),
        timer: 0,
        warnSec: BALANCE.FLAK.warningSec,
      };
    });
  }

  reset(): void {
    this.spawnTimer = 1.6;
    this.pool.releaseAll((b) => {
      b.warningMesh.visible = false;
    });
  }

  update(
    dt: number,
    player: PlayerAircraft,
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus
  ): void {
    const cfg = BALANCE.FLAK;

    // Count alive ships within engagement range
    let threateningShips = 0;
    if (player.alive) {
      for (const s of ships) {
        if (s.alive && s.position.distanceTo(player.flight.position) <= ENGAGE_RANGE) {
          threateningShips++;
        }
      }
    }

    if (threateningShips > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const range = cfg.intervalMaxSec - cfg.intervalMinSec;
        const baseInterval = cfg.intervalMinSec + Math.random() * range;
        this.spawnTimer = Math.max(1.2, baseInterval - Math.min(0.5, (threateningShips - 1) * 0.16));
        this.spawnAhead(player);
      }
    }

    // Tick warning spheres & detonate
    const radiusSq = cfg.blastRadius * cfg.blastRadius;
    this.pool.forEachActive((burst) => {
      burst.timer += dt;
      const t = Math.min(1, burst.timer / burst.warnSec);

      // Pulse/shrink warning reticle toward detonation
      const scale = 1.35 - t * 0.55;
      burst.warningMesh.scale.setScalar(scale);
      const mat = burst.warningMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.25 + t * 0.6;
      mat.color.setHex(t > 0.65 ? 0xff4d4d : 0xffaa44);

      if (burst.timer >= burst.warnSec) {
        burst.warningMesh.visible = false;
        this.pool.release(burst);

        effects.spawnExplosion(burst.pos, 0.9);
        effects.spawnSmoke(burst.pos, true, 4.8);

        if (player.alive && player.flight.position.distanceToSquared(burst.pos) <= radiusSq) {
          const applied = player.applyDamage(cfg.damage, false);
          if (applied) {
            events.emit('playerDamaged', {
              damage: cfg.damage,
              remainingHp: player.hp,
              reason: 'flak',
            });
            if (!player.alive) {
              effects.spawnExplosion(player.flight.position, 1.5);
              events.emit('sortieEnd', { victory: false, reason: 'hp' });
            }
          }
        }
      }
    });
  }

  private spawnAhead(player: PlayerAircraft): void {
    const b = this.pool.acquire();
    if (!b) return;

    // Predict slightly ahead with random offset so flak never spawns inside player model
    const leadSec = 0.65 + Math.random() * 0.45;
    b.pos.copy(player.flight.position).addScaledVector(player.flight.velocity, leadSec);
    const offsetAngle = Math.random() * Math.PI * 2;
    const offsetDist = 26 + Math.random() * 32; // guarantees outside 22m player model radius
    b.pos.x += Math.cos(offsetAngle) * offsetDist;
    b.pos.y += (Math.random() - 0.5) * 28;
    b.pos.z += Math.sin(offsetAngle) * offsetDist;
    b.pos.y = Math.max(22, Math.min(BALANCE.PLAYER.maxAltitude - 20, b.pos.y));

    b.timer = 0;
    b.warnSec = BALANCE.FLAK.warningSec;
    b.warningMesh.position.copy(b.pos);
    b.warningMesh.scale.setScalar(1.35);
    b.warningMesh.visible = true;
  }

  get activeCount(): number {
    return this.pool.activeCount;
  }

  dispose(): void {
    for (const b of this.pool.getAll()) {
      this.scene.remove(b.warningMesh);
      (b.warningMesh.material as THREE.Material).dispose();
    }
    this.warnGeo.dispose();
    this.warnMat.dispose();
  }
}
