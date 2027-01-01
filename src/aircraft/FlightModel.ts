import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { AIRCRAFT_PRESETS, type AircraftFlightMultipliers, type PlayerAircraftId } from '../config/aircraft';

export interface FlightInput {
  pitch: number; // [-1, 1] +1 = climb (W), -1 = dive (S)
  turn: number; // [-1, 1] -1 = left (A), +1 = right (D)
  boost: boolean;
  levelOff?: boolean; // one-tap autopilot level-off (F / double-tap joystick)
}

const DEG2RAD = Math.PI / 180;

/**
 * Semi-realistic arcade flight model (V3 §3.1 / §3.2, Scheme A):
 * - Roll auto-levels when turn input is neutral.
 * - Pitch uses instant brake damping and holds combat attitude on release.
 * - Directional ±7° horizon magnetic snap engages when pushing back toward level.
 * - One-tap levelOff (F / double-tap joystick) smoothly levels pitch and roll to 0°.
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
  autoLevelActive = false;
  horizonLatchActive = false;

  private bounceRecoveryTimer = 0;
  private wasPitchActive = false;
  private cmdStartPitch = 0;
  private lastPitchCmdSign = 0;

  private readonly maxRoll = BALANCE.PLAYER.maxRollDeg * DEG2RAD;
  private readonly maxPitch = BALANCE.PLAYER.maxPitchDeg * DEG2RAD;
  private readonly horizonSnapRad = BALANCE.PLAYER.horizonSnapDeg * DEG2RAD;
  private readonly horizonOvershootRad = BALANCE.PLAYER.horizonOvershootDeg * DEG2RAD;
  private readonly horizonIdleSnapRad = BALANCE.PLAYER.horizonIdleSnapDeg * DEG2RAD;

  /** Per-aircraft agility/speed multipliers. All 1.0 keeps Scheme A physics bit-identical. */
  private mults: AircraftFlightMultipliers = AIRCRAFT_PRESETS.f4f.flight;

  constructor(aircraftId: PlayerAircraftId = 'f4f') {
    this.mults = AIRCRAFT_PRESETS[aircraftId].flight;
    this.reset(BALANCE.PLAYER.spawnPosition, BALANCE.PLAYER.spawnYaw);
  }

  /** Switch multipliers without recreating the model (used by PlayerAircraft.setVariant). */
  setAircraftMultipliers(aircraftId: PlayerAircraftId): void {
    this.mults = AIRCRAFT_PRESETS[aircraftId].flight;
    this.speed = BALANCE.PLAYER.cruiseSpeed * this.mults.cruiseSpeedMul;
    this.syncBasis();
    this.velocity.copy(this.forward).multiplyScalar(this.speed);
  }

  get cruiseSpeed(): number {
    return BALANCE.PLAYER.cruiseSpeed * this.mults.cruiseSpeedMul;
  }

  get isTrimmingLevel(): boolean {
    return this.autoLevelActive || this.horizonLatchActive;
  }

  triggerAutoLevel(): boolean {
    if (this.bounceRecoveryTimer > 0) return false;
    const wasActive = this.autoLevelActive;
    this.autoLevelActive = true;
    this.horizonLatchActive = false;
    this.lastPitchCmdSign = 0;
    return !wasActive;
  }

  reset(pos: readonly [number, number, number], yaw: number): void {
    this.position.set(pos[0], pos[1], pos[2]);
    this.yaw = yaw;
    this.pitch = 0;
    this.roll = 0;
    this.pitchRate = 0;
    this.bounceRecoveryTimer = 0;
    this.autoLevelActive = false;
    this.horizonLatchActive = false;
    this.wasPitchActive = false;
    this.cmdStartPitch = 0;
    this.lastPitchCmdSign = 0;
    this.speed = this.cruiseSpeed;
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

    const manualSteer = Math.abs(input.pitch) > 0.08 || Math.abs(input.turn) > 0.08;
    if (manualSteer || emergencyGlide) {
      this.autoLevelActive = false;
    } else if (input.levelOff && this.bounceRecoveryTimer <= 0) {
      this.triggerAutoLevel();
    }

    // Combine player turn with gentle battlefield return assist if out of bounds
    const combinedTurn = Math.max(-1, Math.min(1, input.turn + boundaryTurnBias));

    // Roll banking & auto-leveling (faster during one-tap autopilot level-off)
    const targetRoll = this.autoLevelActive ? 0 : -combinedTurn * this.maxRoll;
    const rollLerpRate = this.autoLevelActive
      ? cfg.autoLevelRate
      : (Math.abs(combinedTurn) > 0.05 ? cfg.rollAccel : cfg.rollReturnRate) * this.mults.rollRateMul;
    const rollAlpha = 1 - Math.exp(-rollLerpRate * dt);
    this.roll += (targetRoll - this.roll) * rollAlpha;

    // Speed factor gently dampens agility at low speed without stalling irreversibly
    const speedAuthority = Math.max(0.65, Math.min(1.15, this.speed / this.cruiseSpeed));

    // Coordinated yaw from bank angle + subtle direct rudder
    const bankTurnRate = Math.sin(this.roll) * cfg.yawFromRollRate * speedAuthority;
    const directRudder = -combinedTurn * cfg.directYawRate * speedAuthority;
    this.yaw += (bankTurnRate + directRudder) * dt;

    // Pitch control: instant brake + attitude hold + directional horizon magnetic snap
    let pitchCmd = input.pitch;
    if (this.position.y > cfg.softCeilingStart && pitchCmd > 0) {
      const ceilingRatio = Math.min(
        1,
        (this.position.y - cfg.softCeilingStart) / (cfg.maxAltitude - cfg.softCeilingStart)
      );
      pitchCmd *= 1 - ceilingRatio;
    }

    if (Math.abs(pitchCmd) > 0.05) {
      const cmdSign = pitchCmd > 0 ? 1 : -1;
      if (!this.wasPitchActive || cmdSign !== this.lastPitchCmdSign) {
        this.cmdStartPitch = this.pitch;
        this.lastPitchCmdSign = cmdSign;
      }
      this.wasPitchActive = true;
      this.horizonLatchActive = false;
      this.autoLevelActive = false;
      this.bounceRecoveryTimer = 0;

      const effectivePitchCmd = emergencyGlide && pitchCmd > 0 ? pitchCmd * 0.55 : pitchCmd;
      const targetPitchRate = effectivePitchCmd * cfg.maxPitchRate * this.mults.pitchRateMul * speedAuthority;
      const pitchAlpha = 1 - Math.exp(-cfg.pitchAccel * this.mults.pitchRateMul * dt);
      this.pitchRate += (targetPitchRate - this.pitchRate) * pitchAlpha;
      this.pitch += this.pitchRate * dt;
    } else {
      if (this.wasPitchActive) {
        this.wasPitchActive = false;
        this.pitchRate *= 0.15; // immediate rate cut so stop travel stays < 0.5°

        const pushedDownFromClimb =
          this.lastPitchCmdSign < 0 &&
          this.cmdStartPitch > this.horizonIdleSnapRad &&
          this.pitch <= this.horizonSnapRad &&
          this.pitch >= -this.horizonOvershootRad;
        const pushedUpFromDive =
          this.lastPitchCmdSign > 0 &&
          this.cmdStartPitch < -this.horizonIdleSnapRad &&
          this.pitch >= -this.horizonSnapRad &&
          this.pitch <= this.horizonOvershootRad;

        if (pushedDownFromClimb || pushedUpFromDive || Math.abs(this.pitch) <= this.horizonIdleSnapRad) {
          this.horizonLatchActive = true;
        }
      }

      if (this.bounceRecoveryTimer > 0) {
        // Preserve soft nose-up follow-through during collision recovery bounce
        const dampAlpha = 1 - Math.exp(-cfg.pitchDamping * dt);
        this.pitchRate *= 1 - dampAlpha;
        this.pitch += this.pitchRate * dt;
      } else {
        // Instant brake damping arrests angular velocity without yanking attitude
        const brakeAlpha = 1 - Math.exp(-cfg.pitchBrakeDamping * dt);
        this.pitchRate *= 1 - brakeAlpha;
        if (Math.abs(this.pitchRate) < 0.003) {
          this.pitchRate = 0;
        }
        this.pitch += this.pitchRate * dt;

        if (emergencyGlide) {
          if (this.pitch > -0.06) {
            const glideAlpha = 1 - Math.exp(-1.5 * dt);
            this.pitch += (-0.06 - this.pitch) * glideAlpha;
          }
        } else if (this.autoLevelActive) {
          const levelAlpha = 1 - Math.exp(-cfg.autoLevelRate * dt);
          this.pitch += (0 - this.pitch) * levelAlpha;
          if (Math.abs(this.pitch) < 0.0015 && Math.abs(this.roll) < 0.004) {
            this.pitch = 0;
            this.roll = 0;
            this.pitchRate = 0;
            this.autoLevelActive = false;
          }
        } else if (this.horizonLatchActive || Math.abs(this.pitch) <= this.horizonIdleSnapRad) {
          const snapAlpha = 1 - Math.exp(-cfg.horizonSnapRate * dt);
          this.pitch += (0 - this.pitch) * snapAlpha;
          if (Math.abs(this.pitch) < 0.0012) {
            this.pitch = 0;
            this.pitchRate = 0;
            this.horizonLatchActive = false;
            this.lastPitchCmdSign = 0;
          }
        }
        // Else: Combat Attitude Hold — keep this.pitch steady!
      }
    }

    // Softly level nose down at hard ceiling
    if (this.position.y >= cfg.maxAltitude && this.pitch > 0) {
      this.pitch *= Math.exp(-4.0 * dt);
      if (this.pitch <= this.horizonSnapRad && !this.wasPitchActive) {
        this.horizonLatchActive = true;
      }
    }

    // Clamp pitch within arcade flight envelope
    if (this.pitch > this.maxPitch) {
      this.pitch = this.maxPitch;
      this.pitchRate = Math.min(0, this.pitchRate);
    } else if (this.pitch < -this.maxPitch) {
      this.pitch = -this.maxPitch;
      this.pitchRate = Math.max(0, this.pitchRate);
    }

    // Speed response: cruise/boost target + dive acceleration / climb deceleration
    const targetSpeed = emergencyGlide
      ? this.cruiseSpeed * 0.78
      : this.isBoosting
        ? cfg.boostSpeed * this.mults.boostSpeedMul
        : this.cruiseSpeed;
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
    this.autoLevelActive = false;
    this.horizonLatchActive = false;
    this.wasPitchActive = false;
    this.lastPitchCmdSign = 0;
    this.roll *= 0.3;
    this.speed = Math.max(this.speed * 0.85, this.cruiseSpeed * 0.75);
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
