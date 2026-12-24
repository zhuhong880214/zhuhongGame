import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool, type Poolable } from '../core/ObjectPool';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
import type { EffectsSystem } from './EffectsSystem';

interface FlakBurst extends Poolable {
  active: boolean;
  warningMesh: THREE.Group;
  outerRing: THREE.Mesh;
  corePuff: THREE.Mesh;
  pos: THREE.Vector3;
  timer: number;
  warnSec: number;
}

const MAX_ACTIVE_FLAK = 8;
const ENGAGE_RANGE = 1480;

/**
 * Ship-triggered Flak anti-aircraft burst system (V3 §8.3 & §14):
 * - Spawns warned bursts ahead of the player's path (never silently inside player)
 * - Uses soft translucent flak-smoke rings (NO wireframe debug spheres)
 * - 0.8s warning lead-in, 22m blast radius, 10 damage on detonation
 */
export class FlakSystem {
  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<FlakBurst>;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly puffGeo: THREE.SphereGeometry;
  private spawnTimer = 1.6;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const r = BALANCE.FLAK.blastRadius * 0.52;
    this.ringGeo = new THREE.RingGeometry(r * 0.72, r, 28);
    this.puffGeo = new THREE.SphereGeometry(r * 0.42, 12, 10);

    this.pool = new ObjectPool<FlakBurst>(MAX_ACTIVE_FLAK, () => {
      const warningMesh = new THREE.Group();
      const outerRing = new THREE.Mesh(
        this.ringGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffb366,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const corePuff = new THREE.Mesh(
        this.puffGeo,
        new THREE.MeshBasicMaterial({
          color: 0x3b2c24,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
        })
      );
      warningMesh.add(outerRing);
      warningMesh.add(corePuff);
      warningMesh.visible = false;
      this.scene.add(warningMesh);
      return {
        active: false,
        warningMesh,
        outerRing,
        corePuff,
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

    const radiusSq = cfg.blastRadius * cfg.blastRadius;
    this.pool.forEachActive((burst) => {
      burst.timer += dt;
      const t = Math.min(1, burst.timer / burst.warnSec);

      // Billboard soft flak telegraph ring toward player aircraft
      burst.warningMesh.lookAt(player.flight.position);
      const ringScale = 1.25 - t * 0.55;
      burst.outerRing.scale.setScalar(ringScale);
      const ringMat = burst.outerRing.material as THREE.MeshBasicMaterial;
      ringMat.opacity = 0.22 + t * 0.45;
      ringMat.color.setHex(t > 0.65 ? 0xff6b57 : 0xffb366);

      burst.corePuff.scale.setScalar(0.55 + t * 0.85);
      const puffMat = burst.corePuff.material as THREE.MeshBasicMaterial;
      puffMat.opacity = 0.12 + t * 0.28;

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

    const leadSec = 0.65 + Math.random() * 0.45;
    b.pos.copy(player.flight.position).addScaledVector(player.flight.velocity, leadSec);
    const offsetAngle = Math.random() * Math.PI * 2;
    const offsetDist = 26 + Math.random() * 32;
    b.pos.x += Math.cos(offsetAngle) * offsetDist;
    b.pos.y += (Math.random() - 0.5) * 28;
    b.pos.z += Math.sin(offsetAngle) * offsetDist;
    b.pos.y = Math.max(22, Math.min(BALANCE.PLAYER.maxAltitude - 20, b.pos.y));

    b.timer = 0;
    b.warnSec = BALANCE.FLAK.warningSec;
    b.warningMesh.position.copy(b.pos);
    b.outerRing.scale.setScalar(1.25);
    b.corePuff.scale.setScalar(0.55);
    b.warningMesh.visible = true;
  }

  get activeCount(): number {
    return this.pool.activeCount;
  }

  dispose(): void {
    for (const b of this.pool.getAll()) {
      this.scene.remove(b.warningMesh);
      (b.outerRing.material as THREE.Material).dispose();
      (b.corePuff.material as THREE.Material).dispose();
    }
    this.ringGeo.dispose();
    this.puffGeo.dispose();
  }
}
