import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { createEnemyAircraftRig, disposeObject3D, type AircraftRig } from '../core/AssetManager';
import type { EnemyAIState } from './EnemyAI';

export interface EnemyFireCallback {
  (origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3): void;
}

/**
 * Enemy Zero-style fighter with explicit 8-state FSM:
 * PATROL -> DETECT -> INTERCEPT -> ATTACK -> DOGFIGHT -> DISENGAGE -> DAMAGED -> DESTROYED.
 * Obeys strict turn-rate, pitch-rate, speed, and altitude limits (no snapping/teleporting).
 */
export class EnemyAircraft {
  readonly id: string;
  readonly rig: AircraftRig;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly quaternion = new THREE.Quaternion();
  readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  maxHp: number;
  hp: number;
  aiState: EnemyAIState = 'PATROL';
  alive = true;

  private readonly defaultMaxHp: number;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private speed: number = BALANCE.ENEMIES.FIGHTER.cruiseSpeed;

  private stateTimer = 0;
  private fireCooldown = 0;
  private smokeTimer = 0;
  private patrolAngle = 0;
  private patrolCenterX = 0;
  private patrolCenterZ = 0;
  private patrolRadius = 700;
  private patrolAltitude = 160;
  private evadeSign = 1;

  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpToTarget = new THREE.Vector3();
  private readonly tmpFireDir = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    id: string,
    index: number,
    maxHp: number = BALANCE.ENEMIES.FIGHTER.maxHp
  ) {
    this.id = id;
    this.defaultMaxHp = maxHp;
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.rig = createEnemyAircraftRig();
    this.resetForIndex(index);
    scene.add(this.rig.root);
  }

  get mesh(): THREE.Group {
    return this.rig.root;
  }

  resetForIndex(index: number): void {
    const angle = (index / BALANCE.ENEMIES.FIGHTER.stage1Count) * Math.PI * 2 + 0.35;
    const dist = 620 + (index % 3) * 210;
    const alt = 135 + (index % 3) * 42;

    // Place initial squadron ahead of player in visible formation arc
    const arcAngles = [-0.42, -0.18, 0.0, 0.22, 0.45];
    const spawnArc = arcAngles[index % arcAngles.length];
    const spawnDist = 420 + (index % 2) * 140;

    this.position.set(
      Math.sin(spawnArc) * spawnDist,
      alt,
      -Math.cos(spawnArc) * spawnDist + 140
    );
    // Face loosely across or toward the player so initial combat starts quickly
    this.yaw = Math.PI + (index % 2 === 0 ? 0.35 : -0.35);
    this.pitch = 0;
    this.roll = 0;
    this.speed = BALANCE.ENEMIES.FIGHTER.cruiseSpeed;
    this.maxHp = this.defaultMaxHp;
    this.hp = this.maxHp;
    this.alive = true;
    this.aiState = 'PATROL';
    this.stateTimer = 0.6 + index * 0.25;
    this.fireCooldown = 1.2 + index * 0.4;
    this.smokeTimer = 0;
    this.patrolAngle = angle;
    this.patrolCenterX = 0;
    this.patrolCenterZ = 0;
    this.patrolRadius = Math.min(950, dist);
    this.patrolAltitude = alt;
    this.evadeSign = index % 2 === 0 ? 1 : -1;

    this.rig.root.visible = true;
    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    this.syncMesh();
  }

  spawnAt(
    x: number,
    y: number,
    z: number,
    yaw: number,
    patrolCenterX = 0,
    patrolCenterZ = 0,
    patrolRadius = 720,
    maxHpOverride?: number
  ): void {
    this.position.set(x, y, z);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.speed = BALANCE.ENEMIES.FIGHTER.cruiseSpeed;
    this.maxHp = maxHpOverride ?? this.defaultMaxHp;
    this.hp = this.maxHp;
    this.alive = true;
    this.aiState = 'PATROL';
    this.stateTimer = 0.4 + Math.random() * 0.4;
    this.fireCooldown = 1.0 + Math.random() * 0.6;
    this.smokeTimer = 0;
    this.patrolAngle = Math.atan2(z - patrolCenterZ, x - patrolCenterX);
    this.patrolCenterX = patrolCenterX;
    this.patrolCenterZ = patrolCenterZ;
    this.patrolRadius = patrolRadius;
    this.patrolAltitude = Math.max(BALANCE.ENEMIES.FIGHTER.minAltitude + 45, y);
    this.evadeSign = Math.random() > 0.5 ? 1 : -1;
    this.rig.root.visible = true;
    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    this.syncMesh();
  }

  deactivate(): void {
    this.alive = false;
    this.aiState = 'DESTROYED';
    this.rig.root.visible = false;
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    onFire: EnemyFireCallback,
    onEmitSmoke: (pos: THREE.Vector3, dark: boolean) => void,
    getTerrainHeight?: (x: number, z: number) => number
  ): void {
    if (!this.alive) return;

    const cfg = BALANCE.ENEMIES.FIGHTER;
    this.stateTimer += dt;
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    const toPlayerDist = this.position.distanceTo(playerPos);
    const isDamaged = this.hp / this.maxHp <= cfg.damagedHpRatio;

    // Emit dark smoke when damaged
    if (isDamaged) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.1;
        onEmitSmoke(this.position, true);
      }
    }

    // Explicit FSM transitions
    if (!playerAlive) {
      this.aiState = 'PATROL';
    } else if (isDamaged && this.aiState !== 'DAMAGED' && this.aiState !== 'DISENGAGE') {
      this.aiState = 'DAMAGED';
      this.stateTimer = 0;
    } else {
      switch (this.aiState) {
        case 'PATROL':
          if (toPlayerDist <= cfg.detectRange) {
            this.aiState = 'DETECT';
            this.stateTimer = 0;
          }
          break;
        case 'DETECT':
          if (this.stateTimer >= 0.45) {
            this.aiState = 'INTERCEPT';
            this.stateTimer = 0;
          }
          break;
        case 'INTERCEPT':
          if (toPlayerDist <= cfg.attackRange) {
            this.aiState = 'ATTACK';
            this.stateTimer = 0;
          } else if (toPlayerDist > cfg.detectRange * 1.25) {
            this.aiState = 'PATROL';
            this.stateTimer = 0;
          }
          break;
        case 'ATTACK':
          if (toPlayerDist < cfg.disengageDistance) {
            this.aiState = 'DISENGAGE';
            this.stateTimer = 0;
            this.evadeSign = Math.random() > 0.5 ? 1 : -1;
          } else if (this.stateTimer >= 4.5) {
            this.aiState = 'DOGFIGHT';
            this.stateTimer = 0;
            this.evadeSign = Math.random() > 0.5 ? 1 : -1;
          } else if (toPlayerDist > cfg.attackRange * 1.35) {
            this.aiState = 'INTERCEPT';
            this.stateTimer = 0;
          }
          break;
        case 'DOGFIGHT':
          if (this.stateTimer >= cfg.dogfightSwitchSec) {
            this.aiState = toPlayerDist <= cfg.attackRange ? 'ATTACK' : 'INTERCEPT';
            this.stateTimer = 0;
          }
          break;
        case 'DISENGAGE':
          if (this.stateTimer >= cfg.disengageDurationSec || toPlayerDist > cfg.attackRange * 0.9) {
            this.aiState = 'INTERCEPT';
            this.stateTimer = 0;
          }
          break;
        case 'DAMAGED':
          // Damaged aircraft alternates cautious evasion and wide passes
          if (toPlayerDist < cfg.disengageDistance * 1.5 && this.stateTimer > 2.2) {
            this.aiState = 'DISENGAGE';
            this.stateTimer = 0;
          }
          break;
        case 'DESTROYED':
          return;
      }
    }

    // Choose desired target point by state
    let targetSpeed: number = cfg.cruiseSpeed;
    let mayFire = false;

    const arenaDist = Math.hypot(this.position.x, this.position.z);
    if (arenaDist > cfg.patrolRadius) {
      // Soft return toward battlefield center
      this.tmpTarget.set(0, Math.max(cfg.minAltitude + 40, this.patrolAltitude), 0);
    } else if (this.aiState === 'PATROL' || this.aiState === 'DETECT') {
      this.patrolAngle += dt * 0.16 * this.evadeSign;
      this.tmpTarget.set(
        this.patrolCenterX + Math.cos(this.patrolAngle) * this.patrolRadius,
        this.patrolAltitude + Math.sin(this.patrolAngle * 2) * 28,
        this.patrolCenterZ + Math.sin(this.patrolAngle) * this.patrolRadius
      );
      targetSpeed = cfg.cruiseSpeed;
    } else if (this.aiState === 'INTERCEPT') {
      this.tmpTarget.copy(playerPos);
      targetSpeed = cfg.combatSpeed;
    } else if (this.aiState === 'ATTACK') {
      this.tmpTarget.copy(playerPos);
      targetSpeed = cfg.combatSpeed * 0.94;
      mayFire = true;
    } else if (this.aiState === 'DOGFIGHT') {
      // Lateral weaving climb/dive maneuver around player
      this.tmpTarget.set(
        playerPos.x + Math.cos(this.stateTimer * 0.9 + this.evadeSign) * 280 * this.evadeSign,
        Math.min(cfg.maxAltitude - 40, Math.max(cfg.minAltitude + 45, playerPos.y + Math.sin(this.stateTimer * 1.1) * 90)),
        playerPos.z + Math.sin(this.stateTimer * 0.9) * 280
      );
      targetSpeed = cfg.combatSpeed;
    } else if (this.aiState === 'DISENGAGE' || this.aiState === 'DAMAGED') {
      // Pull away and bank wide
      const awayX = this.position.x - playerPos.x;
      const awayZ = this.position.z - playerPos.z;
      const awayLen = Math.hypot(awayX, awayZ) || 1;
      const perpX = (-awayZ / awayLen) * this.evadeSign;
      const perpZ = (awayX / awayLen) * this.evadeSign;
      this.tmpTarget.set(
        this.position.x + (awayX / awayLen) * 320 + perpX * 220,
        Math.min(cfg.maxAltitude - 50, Math.max(cfg.minAltitude + 60, this.position.y + 35)),
        this.position.z + (awayZ / awayLen) * 320 + perpZ * 220
      );
      targetSpeed = this.aiState === 'DAMAGED' ? cfg.cruiseSpeed : cfg.combatSpeed * 1.04;
    }

    // Clamp target altitude safely above sea and terrain ridges ahead
    const groundMax = getTerrainHeight
      ? Math.max(
          0,
          getTerrainHeight(this.position.x, this.position.z),
          getTerrainHeight(this.position.x + this.forward.x * 90, this.position.z + this.forward.z * 90)
        )
      : 0;
    const minSafeAlt = Math.max(cfg.minAltitude, groundMax + 28);
    this.tmpTarget.y = Math.max(minSafeAlt, Math.min(cfg.maxAltitude, this.tmpTarget.y));

    // Apply bounded turn & pitch rates toward tmpTarget
    const agilityScale = isDamaged ? cfg.damagedTurnFactor : 1;
    const speedScale = isDamaged ? cfg.damagedSpeedFactor : 1;

    this.tmpToTarget.subVectors(this.tmpTarget, this.position);
    const flatDist = Math.hypot(this.tmpToTarget.x, this.tmpToTarget.z) || 1;

    // Facing -Z means desired yaw = atan2(-dx, -dz)
    const desiredYaw = Math.atan2(-this.tmpToTarget.x, -this.tmpToTarget.z);
    let yawDiff = desiredYaw - this.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    const maxYawStep = cfg.maxTurnRate * agilityScale * dt;
    const yawStep = Math.max(-maxYawStep, Math.min(maxYawStep, yawDiff));
    this.yaw += yawStep;

    // Desired pitch clamped safely
    const desiredPitch = Math.max(-0.68, Math.min(0.68, Math.atan2(this.tmpToTarget.y, flatDist)));
    const maxPitchStep = cfg.maxPitchRate * agilityScale * dt;
    const pitchDiff = desiredPitch - this.pitch;
    this.pitch += Math.max(-maxPitchStep, Math.min(maxPitchStep, pitchDiff));

    // Visual banking corresponding to yaw rate
    const targetRoll = Math.max(-0.92, Math.min(0.92, (yawStep / Math.max(dt, 0.001)) * 0.78));
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-5.0 * dt));

    // Smooth speed transition
    const desiredFinalSpeed = Math.max(cfg.minSpeed, targetSpeed * speedScale);
    this.speed += (desiredFinalSpeed - this.speed) * (1 - Math.exp(-2.2 * dt));

    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, dt);

    // Keep above ocean floor & terrain ridges safely
    if (this.position.y < cfg.minAltitude) {
      this.position.y = cfg.minAltitude;
      this.pitch = Math.max(this.pitch, 0.15);
    }
    if (getTerrainHeight && this.position.y < groundMax + 18) {
      this.position.y = groundMax + 18;
      this.pitch = Math.max(this.pitch, 0.22);
    }

    this.rig.propeller.rotation.z += 42 * dt;
    this.syncMesh();

    // Attack firing check with cone & spread inaccuracy
    if (mayFire && playerAlive && this.fireCooldown <= 0 && toPlayerDist <= cfg.attackRange) {
      this.tmpToTarget.subVectors(playerPos, this.position).normalize();
      const cosAngle = this.forward.dot(this.tmpToTarget);
      const minCos = Math.cos((cfg.attackConeDeg * Math.PI) / 180);
      if (cosAngle >= minCos) {
        this.fireCooldown = 1 / cfg.fireRate + Math.random() * 0.18;
        this.tmpFireDir.copy(this.tmpToTarget);
        const spread = cfg.accuracySpreadRad;
        this.tmpFireDir.x += (Math.random() - 0.5) * spread * 2;
        this.tmpFireDir.y += (Math.random() - 0.5) * spread * 2;
        this.tmpFireDir.z += (Math.random() - 0.5) * spread * 2;
        this.tmpFireDir.normalize();

        this.tmpMuzzle.copy(this.position).addScaledVector(this.forward, 2.8);
        onFire(this.tmpMuzzle, this.tmpFireDir, this.velocity);
      }
    }
  }

  /**
   * Apply damage. Returns true if the aircraft was destroyed by this hit.
   */
  applyDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.alive = false;
      this.aiState = 'DESTROYED';
      this.rig.root.visible = false;
      return true;
    }
    return false;
  }

  private syncBasis(): void {
    this.euler.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.quaternion.setFromEuler(this.euler);
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
  }

  private syncMesh(): void {
    this.rig.root.position.copy(this.position);
    this.rig.root.quaternion.copy(this.quaternion);
  }

  /** Remove this enemy from the scene; shared Zero assets stay cached until global teardown. */
  dispose(scene: THREE.Scene): void {
    scene.remove(this.rig.root);
    disposeObject3D(this.rig.root);
  }
}
