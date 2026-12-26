import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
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
 * Swept segment-to-sphere collision for aircraft and OBB check for ships,
 * plus rocket blast radius area damage.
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
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus
  ): boolean {
    if (proj.faction === 'player' || proj.faction === 'ally') {
      const isAlly = proj.faction === 'ally';
      const scoreMult = isAlly ? BALANCE.SUPPORT.allyKillScoreMultiplier : 1;
      const hitRadius = BALANCE.ENEMIES.FIGHTER.hitRadius + BALANCE.WEAPONS.MACHINE_GUN.hitRadiusBonus;
      const hitRadiusSq = hitRadius * hitRadius;

      // Vs enemy fighters
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!enemy.alive) continue;

        if (distSqPointToSegment(enemy.position, proj.prevPos, proj.pos) <= hitRadiusSq) {
          if (!isAlly) this.shotsHit++;
          effects.spawnHitSparks(proj.pos, isAlly ? 4 : 6);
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
              score: Math.round(BALANCE.ENEMIES.FIGHTER.score * scoreMult),
              worldX: enemy.position.x,
              worldY: enemy.position.y,
              worldZ: enemy.position.z,
              byAlly: isAlly,
            });
          }
          return true;
        }
      }

      // Vs naval fleet hulls
      for (let i = 0; i < ships.length; i++) {
        const ship = ships[i];
        if (!ship.alive) continue;
        if (ship.containsPoint(proj.pos, 3.0)) {
          if (!isAlly) this.shotsHit++;
          effects.spawnHitSparks(proj.pos, isAlly ? 4 : 6);
          const sunk = ship.applyDamage(proj.damage);
          events.emit('shipHit', {
            shipId: ship.id,
            damage: proj.damage,
            remainingHp: ship.hp,
            worldX: proj.pos.x,
            worldY: proj.pos.y,
            worldZ: proj.pos.z,
          });
          if (sunk) {
            effects.spawnExplosion(ship.position, ship.kind === 'carrier' ? 3.2 : 2.2);
            events.emit('shipSunk', {
              shipId: ship.id,
              shipName: ship.name,
              score: Math.round(ship.score * scoreMult),
              worldX: ship.position.x,
              worldY: ship.position.y,
              worldZ: ship.position.z,
              byAlly: isAlly,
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
          events.emit('sortieEnd', { victory: false, reason: 'hp' });
        }
      }
      return true;
    }
    return false;
  }

  applyRocketBlast(
    pos: THREE.Vector3,
    damage: number,
    blastRadius: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus,
    isAlly = false
  ): void {
    const scoreMult = isAlly ? BALANCE.SUPPORT.allyKillScoreMultiplier : 1;
    effects.spawnExplosion(pos, 2.0);
    const radiusSq = blastRadius * blastRadius;
    let hitAny = false;

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.alive) continue;
      if (enemy.position.distanceToSquared(pos) <= radiusSq) {
        hitAny = true;
        const destroyed = enemy.applyDamage(damage);
        events.emit('enemyHit', {
          enemyId: enemy.id,
          damage,
          remainingHp: enemy.hp,
          worldX: enemy.position.x,
          worldY: enemy.position.y,
          worldZ: enemy.position.z,
        });
        if (destroyed) {
          effects.spawnExplosion(enemy.position, 1.5);
          events.emit('enemyDestroyed', {
            enemyId: enemy.id,
            score: Math.round(BALANCE.ENEMIES.FIGHTER.score * scoreMult),
            worldX: enemy.position.x,
            worldY: enemy.position.y,
            worldZ: enemy.position.z,
            byAlly: isAlly,
          });
        }
      }
    }

    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship.alive) continue;
      if (ship.containsPoint(pos, blastRadius)) {
        hitAny = true;
        const sunk = ship.applyDamage(damage);
        events.emit('shipHit', {
          shipId: ship.id,
          damage,
          remainingHp: ship.hp,
          worldX: pos.x,
          worldY: pos.y,
          worldZ: pos.z,
        });
        if (sunk) {
          effects.spawnExplosion(ship.position, ship.kind === 'carrier' ? 3.5 : 2.3);
          events.emit('shipSunk', {
            shipId: ship.id,
            shipName: ship.name,
            score: Math.round(ship.score * scoreMult),
            worldX: ship.position.x,
            worldY: ship.position.y,
            worldZ: ship.position.z,
            byAlly: isAlly,
          });
        }
      }
    }

    if (hitAny && !isAlly) {
      this.shotsHit++;
    }
  }
}
