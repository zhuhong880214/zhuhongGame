import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool } from '../core/ObjectPool';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { DamageSystem } from './DamageSystem';
import type { EffectsSystem } from './EffectsSystem';
import { computeLeadPoint } from './LeadCalculator';
import { MachineGun } from './MachineGun';
import { createProjectileMesh, type ProjectileFaction, type ProjectileItem } from './Projectile';

const UP_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Coordinates player machine gun, pooled player & enemy tracer bolts,
 * swept collision detection, and ballistic lead target lock.
 */
export class WeaponSystem {
  readonly machineGun = new MachineGun();
  readonly damage = new DamageSystem();
  readonly leadWorldPoint = new THREE.Vector3();

  lockedEnemy: EnemyAircraft | null = null;
  hasValidLead = false;

  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<ProjectileItem>;
  private readonly projGeo: THREE.CylinderGeometry;
  private readonly playerMat: THREE.MeshBasicMaterial;
  private readonly enemyMat: THREE.MeshBasicMaterial;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpVelDir = new THREE.Vector3();
  private readonly tmpToEnemy = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Elongated tracer bolt aligned along local +Y for fast quaternion.setFromUnitVectors
    this.projGeo = new THREE.CylinderGeometry(0.16, 0.16, 7.5, 5);
    this.playerMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.enemyMat = new THREE.MeshBasicMaterial({ color: 0xff5a5a });

    this.pool = new ObjectPool<ProjectileItem>(BALANCE.WEAPONS.MACHINE_GUN.poolSize, () => {
      const mesh = createProjectileMesh(this.projGeo, this.playerMat, this.enemyMat);
      this.scene.add(mesh);
      return {
        active: false,
        mesh,
        faction: 'player',
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        damage: 0,
        life: 0,
        maxLife: 1,
      };
    });
  }

  get activeProjectileCount(): number {
    return this.pool.activeCount;
  }

  fireEnemyBullet(origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3): void {
    const cfg = BALANCE.ENEMIES.FIGHTER;
    this.spawnProjectile(
      'enemy',
      origin,
      dir,
      shooterVel,
      cfg.bulletSpeed,
      cfg.bulletDamage,
      cfg.bulletRange / cfg.bulletSpeed
    );
  }

  update(
    dt: number,
    triggerHeld: boolean,
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    effects: EffectsSystem,
    events: EventBus
  ): void {
    const gunCfg = BALANCE.WEAPONS.MACHINE_GUN;

    // Player machine gun update
    if (player.alive) {
      const muzzleIdx = this.machineGun.update(dt, triggerHeld);
      if (muzzleIdx >= 0) {
        player.getMuzzleWorldPosition(muzzleIdx, this.tmpOrigin);
        this.tmpDir.copy(player.flight.forward);
        this.tmpDir.x += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.y += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.z += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.normalize();

        this.spawnProjectile(
          'player',
          this.tmpOrigin,
          this.tmpDir,
          player.flight.velocity,
          gunCfg.projectileSpeed,
          gunCfg.damage,
          gunCfg.range / gunCfg.projectileSpeed
        );
        this.damage.shotsFired++;
        player.triggerMuzzleFlash(muzzleIdx);
      }
    }

    // Update active projectiles & check swept collisions
    this.pool.forEachActive((proj) => {
      proj.prevPos.copy(proj.pos);
      proj.pos.addScaledVector(proj.vel, dt);
      proj.life += dt;

      if (proj.life >= proj.maxLife || proj.pos.y <= 0) {
        proj.mesh.visible = false;
        this.pool.release(proj);
        return;
      }

      if (this.damage.checkProjectileHit(proj, player, enemies, effects, events)) {
        proj.mesh.visible = false;
        this.pool.release(proj);
        return;
      }

      proj.mesh.position.copy(proj.pos);
    });

    // Update locked enemy & ballistic lead point
    this.updateLeadTarget(player, enemies);
  }

  private spawnProjectile(
    faction: ProjectileFaction,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    shooterVel: THREE.Vector3,
    speed: number,
    damage: number,
    maxLife: number
  ): void {
    const p = this.pool.acquire();
    if (!p) return;

    p.faction = faction;
    p.pos.copy(origin);
    p.prevPos.copy(origin);
    p.vel.copy(shooterVel).addScaledVector(dir, speed);
    p.damage = damage;
    p.life = 0;
    p.maxLife = maxLife;

    p.mesh.material = faction === 'player' ? this.playerMat : this.enemyMat;
    p.mesh.position.copy(origin);
    this.tmpVelDir.copy(p.vel).normalize();
    p.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.tmpVelDir);
    p.mesh.scale.setScalar(faction === 'player' ? 1.0 : 0.85);
    p.mesh.visible = true;
  }

  private updateLeadTarget(player: PlayerAircraft, enemies: readonly EnemyAircraft[]): void {
    this.lockedEnemy = null;
    this.hasValidLead = false;
    if (!player.alive) return;

    const gunCfg = BALANCE.WEAPONS.MACHINE_GUN;
    const minCos = Math.cos((55 * Math.PI) / 180);
    let bestScore = Infinity;
    let bestEnemy: EnemyAircraft | null = null;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      this.tmpToEnemy.subVectors(e.position, player.flight.position);
      const dist = this.tmpToEnemy.length();
      if (dist > gunCfg.range || dist < 5) continue;

      this.tmpToEnemy.multiplyScalar(1 / dist);
      const alignment = player.flight.forward.dot(this.tmpToEnemy);
      if (alignment < minCos) continue;

      // Favor targets closer to center gunsight and within range
      const score = dist * (1.35 - alignment);
      if (score < bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }

    if (!bestEnemy) return;
    this.lockedEnemy = bestEnemy;
    this.hasValidLead = computeLeadPoint(
      player.flight.position,
      player.flight.velocity,
      bestEnemy.position,
      bestEnemy.velocity,
      gunCfg.projectileSpeed,
      gunCfg.range,
      this.leadWorldPoint
    );
  }

  reset(): void {
    this.machineGun.reset();
    this.damage.resetStats();
    this.lockedEnemy = null;
    this.hasValidLead = false;
    this.pool.releaseAll((p) => {
      p.mesh.visible = false;
    });
  }

  dispose(): void {
    for (const p of this.pool.getAll()) {
      this.scene.remove(p.mesh);
    }
    this.projGeo.dispose();
    this.playerMat.dispose();
    this.enemyMat.dispose();
  }
}
