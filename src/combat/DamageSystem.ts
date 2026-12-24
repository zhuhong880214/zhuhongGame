import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { EffectsSystem } from './EffectsSystem';
import type { ProjectileItem } from './Projectile';

const tmpAB = new THREE.Vector3();
const tmpAP = new THREE.Vector3();
const tmpClosest = new THREE.Vector3();

function distSqPointToSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3
): number {
  tmpAB.subVectors(b, a);
  const abLenSq = tmpAB.lengthSq();
  if (abLenSq < 1e-6) {
    return p.distanceToSquared(a);
  }
  tmpAP.subVectors(p, a);
  const t = Math.max(0, Math.min(1, tmpAP.dot(tmpAB) / abLenSq));
  tmpClosest.copy(a).addScaledVector(tmpAB, t);
  return p.distanceToSquared(tmpClosest);
}

/**
 * Swept segment-to-sphere collision matching visual tracer paths exactly.
 */
export class DamageSystem {
  shotsFired = 0;
  shotsHit = 0;

  resetStats(): void {
    this.shotsFired = 0;
    this.shotsHit = 0;
  }

  get accuracyPct(): number {
    if (this.shotsFired === 0) return 0;
    return Math.round((this.shotsHit / this.shotsFired) * 100);
  }

  checkProjectileHit(
    proj: ProjectileItem,
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    effects: EffectsSystem,
    events: EventBus
  ): boolean {
    if (proj.faction === 'player') {
      const hitRadius = BALANCE.ENEMIES.FIGHTER.hitRadius + BALANCE.WEAPONS.MACHINE_GUN.hitRadiusBonus;
      const hitRadiusSq = hitRadius * hitRadius;

      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!enemy.alive) continue;

        if (distSqPointToSegment(enemy.position, proj.prevPos, proj.pos) <= hitRadiusSq) {
          this.shotsHit++;
          effects.spawnHitSparks(proj.pos, 6);
          const destroyed = enemy.applyDamage(proj.damage);
          events.emit('enemyHit', {
            enemyId: enemy.id,
            damage: proj.damage,
            remainingHp: enemy.hp,
            worldX: enemy.position.x,
            worldY: enemy.position.y,
            worldZ: enemy.position.z,
          });
          if (destroyed) {
            effects.spawnExplosion(enemy.position, 1.35);
            events.emit('enemyDestroyed', {
              enemyId: enemy.id,
              score: BALANCE.ENEMIES.FIGHTER.score,
              worldX: enemy.position.x,
              worldY: enemy.position.y,
              worldZ: enemy.position.z,
            });
          }
          return true;
        }
      }
      return false;
    }

    // Enemy projectile vs player
    if (!player.alive) return false;
    const playerRadiusSq = BALANCE.PLAYER.hitRadius * BALANCE.PLAYER.hitRadius;
    if (distSqPointToSegment(player.flight.position, proj.prevPos, proj.pos) <= playerRadiusSq) {
      effects.spawnHitSparks(proj.pos, 4);
      const applied = player.applyDamage(proj.damage, false);
      if (applied) {
        events.emit('playerDamaged', {
          damage: proj.damage,
          remainingHp: player.hp,
          reason: 'bullet',
        });
        if (!player.alive) {
          effects.spawnExplosion(player.flight.position, 1.5);
          events.emit('sortieEnd', { victory: false });
        }
      }
      return true;
    }
    return false;
  }
}
