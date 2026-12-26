import * as THREE from 'three';
import { BALANCE } from '../config/balance';

export interface FlightInput {
  pitch: number; // [-1, 1] +1 = climb (W), -1 = dive (S)
  turn: number; // [-1, 1] -1 = left (A), +1 = right (D)
  boost: boolean;
}

const DEG2RAD = Math.PI / 180;

/**
 * Semi-realistic arcade flight model (V3 §3.1 / §3.2).
 * Right-handed world (+Y up); aircraft nose faces local -Z.
 * Euler order 'YXZ':
 *   pitch > 0 => nose UP
 *   yaw > 0   => turn LEFT
 *   roll > 0  => bank LEFT (left wing down, right wing up)
 */
export class FlightModel {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly right = new THREE.Vector3(1, 0, 0);
  readonly quaternion = new THREE.Quaternion();
  readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  speed: number = BALANCE.PLAYER.cruiseSpeed;
  pitch = 0; // radians
  yaw = 0; // radians
  roll = 0; // radians
  pitchRate = 0; // rad/s
  isBoosting = false;

  private bounceRecoveryTimer = 0;

  private readonly maxRoll = BALANCE.PLAYER.maxRollDeg * DEG2RAD;
  private readonly maxPitch = BALANCE.PLAYER.maxPitchDeg * DEG2RAD;

  constructor() {
    this.reset(BALANCE.PLAYER.spawnPosition, BALANCE.PLAYER.spawnYaw);
  }

  reset(pos: readonly [number, number, number], yaw: number): void {
    this.position.set(pos[0], pos[1], pos[2]);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.bounceRecoveryTimer = 0;
    this.speed = BALANCE.PLAYER.cruiseSpeed;
    this.isBoosting = false;
    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
  }

  update(dt: number, input: FlightInput, boundaryTurnBias = 0, emergencyGlide = false): void {
    const cfg = BALANCE.PLAYER;
    const effectiveBoost = input.boost && !emergencyGlide;
    this.isBoosting = effectiveBoost;

    if (this.bounceRecoveryTimer > 0) {
      this.bounceRecoveryTimer = Math.max(0, this.bounceRecoveryTimer - dt);
    }

    // Combine player turn with gentle battlefield return assist if out of bounds
    const combinedTurn = Math.max(-1, Math.min(1, input.turn + boundaryTurnBias));

    // Roll banking & auto-leveling
    const targetRoll = -combinedTurn * this.maxRoll;
    const rollLerpRate = Math.abs(combinedTurn) > 0.05 ? cfg.rollAccel : cfg.rollReturnRate;
    const rollAlpha = 1 - Math.exp(-rollLerpRate * dt);
    this.roll += (targetRoll - this.roll) * rollAlpha;

    // Speed factor gently dampens agility at low speed without stalling irreversibly
    const speedAuthority = Math.max(0.65, Math.min(1.15, this.speed / cfg.cruiseSpeed));

    // Coordinated yaw from bank angle + subtle direct rudder
    const bankTurnRate = Math.sin(this.roll) * cfg.yawFromRollRate * speedAuthority;
    const directRudder = -combinedTurn * cfg.directYawRate * speedAuthority;
    this.yaw += (bankTurnRate + directRudder) * dt;

    // Pitch inertia, damping, auto-trim & soft ceiling limiter near 600m
    let pitchCmd = input.pitch;
    if (this.position.y > cfg.softCeilingStart && pitchCmd > 0) {
      const ceilingRatio = Math.min(
        1,
        (this.position.y - cfg.softCeilingStart) / (cfg.maxAltitude - cfg.softCeilingStart)
      );
      pitchCmd *= 1 - ceilingRatio;
    }

    if (Math.abs(pitchCmd) > 0.05) {
      this.bounceRecoveryTimer = 0;
      const effectivePitchCmd = emergencyGlide && pitchCmd > 0 ? pitchCmd * 0.55 : pitchCmd;
      const targetPitchRate = effectivePitchCmd * cfg.maxPitchRate * speedAuthority;
      const pitchAlpha = 1 - Math.exp(-cfg.pitchAccel * dt);
      this.pitchRate += (targetPitchRate - this.pitchRate) * pitchAlpha;
      this.pitch += this.pitchRate * dt;
    } else {
      // Neutral stick: rapidly damp angular velocity AND smoothly auto-trim pitch to level flight
      const dampAlpha = 1 - Math.exp(-cfg.pitchDamping * 1.65 * dt);
      this.pitchRate *= 1 - dampAlpha;
      this.pitch += this.pitchRate * dt;

      if (this.bounceRecoveryTimer <= 0) {
        const trimTarget = emergencyGlide ? -0.06 : 0;
        const trimAlpha = 1 - Math.exp(-cfg.pitchReturnRate * dt);
        this.pitch += (trimTarget - this.pitch) * trimAlpha;
        if (Math.abs(this.pitch - trimTarget) < 0.0012 && Math.abs(this.pitchRate) < 0.004) {
          this.pitch = trimTarget;
          this.pitchRate = 0;
        }
      }
    }

    // Softly level nose down at hard ceiling
    if (this.position.y >= cfg.maxAltitude && this.pitch > 0) {
      this.pitch *= Math.exp(-4.0 * dt);
    }

    // Clamp pitch and smoothly level off gently when no pitch input near extremes
    if (this.pitch > this.maxPitch) {
      this.pitch = this.maxPitch;
      this.pitchRate = Math.min(0, this.pitchRate);
    } else if (this.pitch < -this.maxPitch) {
      this.pitch = -this.maxPitch;
      this.pitchRate = Math.max(0, this.pitchRate);
    }

    // Speed response: cruise/boost target + dive acceleration / climb deceleration
    const targetSpeed = emergencyGlide
      ? cfg.cruiseSpeed * 0.78
      : this.isBoosting
        ? cfg.boostSpeed
        : cfg.cruiseSpeed;
    const speedAlpha = 1 - Math.exp(-cfg.speedResponse * dt);
    this.speed += (targetSpeed - this.speed) * speedAlpha;

    const pitchSin = Math.sin(this.pitch);
    if (pitchSin < -0.05) {
      // Diving builds speed
      this.speed += -pitchSin * cfg.diveAccel * dt;
    } else if (pitchSin > 0.05) {
      // Climbing bleeds speed
      this.speed -= pitchSin * cfg.climbDecel * dt;
    }

    const maxAllowedSpeed = this.isBoosting ? cfg.maxDiveSpeed + 6 : cfg.maxDiveSpeed;
    this.speed = Math.max(cfg.minSpeed, Math.min(maxAllowedSpeed, this.speed));

    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
    this.position.addScaledVector(this.velocity, dt);
    if (emergencyGlide) {
      this.position.y -= 3.2 * dt;
    }

    if (this.position.y > cfg.maxAltitude) {
      this.position.y = cfg.maxAltitude;
    }
  }

  /**
   * Apply upward recovery bounce after ocean or island collision.
   */
  applyBounce(minAltitude: number): void {
    this.position.y = Math.max(this.position.y, minAltitude);
    this.pitch = Math.max(this.pitch, 0.32); // lift nose ~18 deg upward
    this.pitchRate = 0.25;
    this.bounceRecoveryTimer = BALANCE.PLAYER.bounceTrimHoldSec;
    this.roll *= 0.3;
    this.speed = Math.max(this.speed * 0.85, BALANCE.PLAYER.cruiseSpeed * 0.75);
    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
  }

  private syncBasis(): void {
    this.euler.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.quaternion.setFromEuler(this.euler);
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion).normalize();
    this.right.set(1, 0, 0).applyQuaternion(this.quaternion).normalize();
  }
}
