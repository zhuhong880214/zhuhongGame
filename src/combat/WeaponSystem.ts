import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool, type Poolable } from '../core/ObjectPool';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
import { DamageSystem } from './DamageSystem';
import type { EffectsSystem } from './EffectsSystem';
import { computeLeadPoint } from './LeadCalculator';
import { MachineGun } from './MachineGun';
import { createProjectileMesh, type ProjectileFaction, type ProjectileItem } from './Projectile';
import { RocketLauncher } from './Rocket';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ROCKET_SPEED = 240; // m/s relative to shooter (strictly unguided)

interface ActiveRocket extends Poolable {
  active: boolean;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  smokeTimer: number;
}

function createRocketMesh(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.34, 4.2, 8),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.5 })
  );
  g.add(body);

  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.3, 1.3, 8),
    new THREE.MeshBasicMaterial({ color: 0xf25f5c })
  );
  nose.position.y = 2.65;
  g.add(nose);

  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.5, 2.8, 7),
    new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.92 })
  );
  flame.rotation.x = Math.PI;
  flame.position.y = -3.2;
  g.add(flame);

  g.visible = false;
  return g;
}

/**
 * Coordinates player machine gun, unguided rockets, pooled tracer bolts,
 * ship/aircraft damage detection, and ballistic lead target lock.
 */
export class WeaponSystem {
  readonly machineGun = new MachineGun();
  readonly rocketLauncher = new RocketLauncher();
  readonly damage = new DamageSystem();
  readonly leadWorldPoint = new THREE.Vector3();

  lockedEnemy: EnemyAircraft | null = null;
  hasValidLead = false;

  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<ProjectileItem>;
  private readonly rocketPool: ObjectPool<ActiveRocket>;
  private readonly projGeo: THREE.CylinderGeometry;
  private readonly playerMat: THREE.MeshBasicMaterial;
  private readonly enemyMat: THREE.MeshBasicMaterial;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpVelDir = new THREE.Vector3();
  private readonly tmpToEnemy = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.projGeo = new THREE.CylinderGeometry(0.16, 0.16, 7.5, 5);
    this.playerMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    this.enemyMat = new THREE.MeshBasicMaterial({ color: 0xff5a5a });

    this.pool = new ObjectPool<ProjectileItem>(BALANCE.WEAPONS.MACHINE_GUN.poolSize + 40, () => {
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

    this.rocketPool = new ObjectPool<ActiveRocket>(12, () => {
      const mesh = createRocketMesh();
      this.scene.add(mesh);
      return {
        active: false,
        mesh,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        smokeTimer: 0,
      };
    });
  }

  get activeProjectileCount(): number {
    return this.pool.activeCount + this.rocketPool.activeCount;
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

  fireShipAA(origin: THREE.Vector3, dir: THREE.Vector3, zeroVel: THREE.Vector3): void {
    this.spawnProjectile('enemy', origin, dir, zeroVel, 290, 6, 1100 / 290);
  }

  update(
    dt: number,
    gunTriggerHeld: boolean,
    rocketTriggerHeld: boolean,
    emergencyGlide: boolean,
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus
  ): void {
    const gunCfg = BALANCE.WEAPONS.MACHINE_GUN;
    const rocketCfg = BALANCE.WEAPONS.ROCKET;

    // Player machine gun (fire rate halved during 0-fuel emergency glide per V3 §6.2)
    if (player.alive) {
      const effectiveDt = emergencyGlide ? dt * 0.5 : dt;
      const muzzleIdx = this.machineGun.update(effectiveDt, gunTriggerHeld);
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

      // Player unguided rocket launch
      const wingIdx = this.rocketLauncher.update(dt, rocketTriggerHeld);
      if (wingIdx >= 0) {
        player.getMuzzleWorldPosition(wingIdx, this.tmpOrigin);
        this.tmpOrigin.y -= 0.7;
        this.spawnRocket(this.tmpOrigin, player.flight.forward, player.flight.velocity);
        this.damage.shotsFired++;
      }
    }

    // Update tracer bullets & check collisions
    this.pool.forEachActive((proj) => {
      proj.prevPos.copy(proj.pos);
      proj.pos.addScaledVector(proj.vel, dt);
      proj.life += dt;

      if (proj.life >= proj.maxLife || proj.pos.y <= 0) {
        proj.mesh.visible = false;
        this.pool.release(proj);
        return;
      }

      if (this.damage.checkProjectileHit(proj, player, enemies, ships, effects, events)) {
        proj.mesh.visible = false;
        this.pool.release(proj);
        return;
      }

      proj.mesh.position.copy(proj.pos);
    });

    // Update unguided rockets (NO homing/auto-tracking)
    this.rocketPool.forEachActive((rk) => {
      rk.prevPos.copy(rk.pos);
      rk.pos.addScaledVector(rk.vel, dt);
      rk.life += dt;

      rk.smokeTimer -= dt;
      if (rk.smokeTimer <= 0) {
        rk.smokeTimer = 0.045;
        effects.spawnSmoke(rk.pos, false, 1.45);
      }

      let impact = rk.life >= rk.maxLife || rk.pos.y <= 1;

      if (!impact) {
        // Direct hit vs enemy aircraft
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (!e.alive) continue;
          if (e.position.distanceToSquared(rk.pos) <= 13 * 13) {
            impact = true;
            break;
          }
        }
      }

      if (!impact) {
        // Direct hit vs ship hull
        for (let i = 0; i < ships.length; i++) {
          const s = ships[i];
          if (!s.alive) continue;
          if (s.containsPoint(rk.pos, 5)) {
            impact = true;
            break;
          }
        }
      }

      if (impact) {
        this.damage.applyRocketBlast(
          rk.pos,
          rocketCfg.damage,
          rocketCfg.blastRadius,
          enemies,
          ships,
          effects,
          events
        );
        rk.mesh.visible = false;
        this.rocketPool.release(rk);
        return;
      }

      rk.mesh.position.copy(rk.pos);
    });

    // Update locked enemy & ballistic lead point
    this.updateLeadTarget(player, enemies);
  }

  private spawnRocket(origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3): void {
    const rk = this.rocketPool.acquire();
    if (!rk) return;
    rk.pos.copy(origin);
    rk.prevPos.copy(origin);
    rk.vel.copy(shooterVel).addScaledVector(dir, ROCKET_SPEED);
    rk.life = 0;
    rk.maxLife = BALANCE.WEAPONS.ROCKET.range / ROCKET_SPEED;
    rk.smokeTimer = 0;

    rk.mesh.position.copy(origin);
    this.tmpVelDir.copy(rk.vel).normalize();
    rk.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.tmpVelDir);
    rk.mesh.visible = true;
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
    this.rocketLauncher.reset();
    this.damage.resetStats();
    this.lockedEnemy = null;
    this.hasValidLead = false;
    this.pool.releaseAll((p) => {
      p.mesh.visible = false;
    });
    this.rocketPool.releaseAll((rk) => {
      rk.mesh.visible = false;
    });
  }

  dispose(): void {
    for (const p of this.pool.getAll()) {
      this.scene.remove(p.mesh);
    }
    for (const rk of this.rocketPool.getAll()) {
      this.scene.remove(rk.mesh);
      rk.mesh.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material && !Array.isArray(mesh.material)) mesh.material.dispose();
      });
    }
    this.projGeo.dispose();
    this.playerMat.dispose();
    this.enemyMat.dispose();
  }
}
