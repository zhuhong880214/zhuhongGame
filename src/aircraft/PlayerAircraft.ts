import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { AIRCRAFT_PRESETS, type PlayerAircraftId } from '../config/aircraft';
import { createPlayerAircraftRig, disposeObject3D, type AircraftRig } from '../core/AssetManager';
import { FlightModel, type FlightInput } from './FlightModel';

export class PlayerAircraft {
  readonly flight: FlightModel;
  rig: AircraftRig;

  hp: number = BALANCE.PLAYER.maxHp;
  maxHp: number = BALANCE.PLAYER.maxHp;
  aircraftId: PlayerAircraftId = 'f4f';
  alive = true;

  private invulnTimer = 0;
  private smokeTimer = 0;
  private hitSmokeTimer = 0;
  private smokeTickToggle = false;
  private flashTimer = 0;
  private aileronAngle = 0;
  private elevatorAngle = 0;
  private rudderAngle = 0;
  private readonly tmpWorldMuzzle = new THREE.Vector3();
  private readonly tmpExhaustPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, aircraftId: PlayerAircraftId = 'f4f') {
    this.aircraftId = aircraftId;
    this.flight = new FlightModel(aircraftId);
    this.maxHp = AIRCRAFT_PRESETS[aircraftId].maxHp;
    this.hp = this.maxHp;
    this.rig = createPlayerAircraftRig(aircraftId);
    this.syncMesh();
    scene.add(this.rig.root);
  }

  /**
   * Cleanly swap the aircraft rig, airframe livery, flight multipliers and max HP.
   * The old rig is removed from the scene and released through disposeObject3D so no
   * geometry/material/texture leaks and no shared Zero/Allied/Naval cache is touched.
   */
  setVariant(scene: THREE.Scene, aircraftId: PlayerAircraftId): void {
    if (aircraftId === this.aircraftId) return;
    const nextRig = createPlayerAircraftRig(aircraftId);
    const oldRig = this.rig;
    scene.remove(oldRig.root);
    disposeObject3D(oldRig.root);
    this.rig = nextRig;
    scene.add(nextRig.root);
    this.aircraftId = aircraftId;
    this.maxHp = AIRCRAFT_PRESETS[aircraftId].maxHp;
    this.hp = this.maxHp;
    this.flight.setAircraftMultipliers(aircraftId);
    this.aileronAngle = 0;
    this.elevatorAngle = 0;
    this.rudderAngle = 0;
    this.applyControlSurfaces();
    if (nextRig.trailMeshes) {
      for (const trail of nextRig.trailMeshes) {
        (trail.material as THREE.MeshBasicMaterial).opacity = 0;
        trail.visible = false;
      }
    }
    this.hideMuzzleFlashes();
    nextRig.root.visible = this.alive;
    this.syncMesh();
  }

  get mesh(): THREE.Group {
    return this.rig.root;
  }

  reset(
    spawnPos: readonly [number, number, number] = BALANCE.PLAYER.spawnPosition,
    spawnYaw: number = BALANCE.PLAYER.spawnYaw
  ): void {
    this.flight.reset(spawnPos, spawnYaw);
    this.hp = this.maxHp;
    this.alive = true;
    this.invulnTimer = 0;
    this.smokeTimer = 0;
    this.hitSmokeTimer = 0;
    this.smokeTickToggle = false;
    this.flashTimer = 0;
    this.aileronAngle = 0;
    this.elevatorAngle = 0;
    this.rudderAngle = 0;
    this.applyControlSurfaces();
    if (this.rig.trailMeshes) {
      for (const trail of this.rig.trailMeshes) {
        (trail.material as THREE.MeshBasicMaterial).opacity = 0;
        trail.visible = false;
      }
    }
    this.rig.root.visible = true;
    this.hideMuzzleFlashes();
    this.syncMesh();
  }

  update(
    dt: number,
    input: FlightInput,
    boundaryTurnBias: number,
    onEmitEngineSmoke: (
      worldPos: THREE.Vector3,
      forward: THREE.Vector3,
      up: THREE.Vector3,
      right: THREE.Vector3,
      speed: number,
      sideSign: number,
      severity01: number
    ) => void,
    emergencyGlide = false
  ): void {
    if (!this.alive) return;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.hitSmokeTimer > 0) this.hitSmokeTimer = Math.max(0, this.hitSmokeTimer - dt);
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.hideMuzzleFlashes();
    }

    this.flight.update(dt, input, boundaryTurnBias, emergencyGlide);
    this.syncMesh();

    // Smoothly deflect ailerons, elevator, and rudder to match player input and active leveling trim
    const ctrlAlpha = 1 - Math.exp(-14 * dt);
    const elevCmd =
      Math.abs(input.pitch) > 0.05
        ? input.pitch
        : this.flight.isTrimmingLevel
          ? Math.max(-0.35, Math.min(0.35, -this.flight.pitch * 1.4))
          : 0;
    this.aileronAngle += (input.turn * 0.34 - this.aileronAngle) * ctrlAlpha;
    this.elevatorAngle += (-elevCmd * 0.32 - this.elevatorAngle) * ctrlAlpha;
    this.rudderAngle += (input.turn * 0.28 - this.rudderAngle) * ctrlAlpha;
    this.applyControlSurfaces();

    // Spin propeller proportional to speed / boost
    const spinRate = (this.flight.isBoosting ? 58 : 38) + this.flight.speed * 0.1;
    this.rig.propeller.rotation.z += spinRate * dt;

    // Wingtip vapor trails fade in on boost or steep bank (hidden when idle for 0 Draw Calls)
    const bankIntensity = Math.abs(this.flight.roll) / ((BALANCE.PLAYER.maxRollDeg * Math.PI) / 180);
    const targetTrailOpacity = this.flight.isBoosting
      ? 0.48
      : bankIntensity > 0.45
        ? (bankIntensity - 0.45) * 0.55
        : 0;
    if (this.rig.trailMeshes) {
      for (const trail of this.rig.trailMeshes) {
        const mat = trail.material as THREE.MeshBasicMaterial;
        mat.opacity += (targetTrailOpacity - mat.opacity) * Math.min(1, dt * 8);
        trail.visible = mat.opacity > 0.015;
        trail.scale.y = this.flight.isBoosting ? 1.55 : 1.0;
      }
    }

    // Fine cowling-exhaust damage smoke ribbon (persistent <= 40% HP, brief wisp on any hit)
    const hpRatio = this.hp / this.maxHp;
    const threshold = BALANCE.PLAYER.damagedSmokeThreshold;
    if (hpRatio <= threshold || this.hitSmokeTimer > 0) {
      const severity01 =
        hpRatio <= threshold
          ? Math.min(1, (threshold - hpRatio) / Math.max(0.01, threshold - 0.08))
          : 0.18 * (this.hitSmokeTimer / 0.55);
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.032;
        this.tmpExhaustPos
          .set(0.68, -0.32, -1.48)
          .applyQuaternion(this.flight.quaternion)
          .add(this.flight.position);
        onEmitEngineSmoke(
          this.tmpExhaustPos,
          this.flight.forward,
          this.flight.up,
          this.flight.right,
          this.flight.speed,
          1,
          severity01
        );

        if (severity01 > 0.52) {
          this.smokeTickToggle = !this.smokeTickToggle;
          if (this.smokeTickToggle) {
            this.tmpExhaustPos
              .set(-0.68, -0.32, -1.48)
              .applyQuaternion(this.flight.quaternion)
              .add(this.flight.position);
            onEmitEngineSmoke(
              this.tmpExhaustPos,
              this.flight.forward,
              this.flight.up,
              this.flight.right,
              this.flight.speed,
              -1,
              severity01 * 0.6
            );
          }
        }
      }
    }
  }

  private applyControlSurfaces(): void {
    const cs = this.rig.controlSurfaces;
    if (!cs) return;
    cs.aileronR.rotation.x = this.aileronAngle;
    cs.aileronL.rotation.x = -this.aileronAngle;
    cs.elevator.rotation.x = this.elevatorAngle;
    cs.rudder.rotation.y = this.rudderAngle;
  }

  triggerMuzzleFlash(muzzleIndex: number): void {
    if (!this.rig.muzzleFlashes) return;
    const flash = this.rig.muzzleFlashes[muzzleIndex];
    if (flash) {
      flash.visible = true;
      flash.rotation.z = Math.random() * Math.PI * 2;
      this.flashTimer = 0.045;
    }
  }

  getMuzzleWorldPosition(muzzleIndex: number, out: THREE.Vector3): THREE.Vector3 {
    const local = this.rig.muzzles[muzzleIndex % this.rig.muzzles.length];
    this.tmpWorldMuzzle.copy(local).applyQuaternion(this.flight.quaternion).add(this.flight.position);
    return out.copy(this.tmpWorldMuzzle);
  }

  /**
   * Apply damage. Returns true if damage was applied (respecting collision invulnerability).
   */
  applyDamage(amount: number, isCollision: boolean): boolean {
    if (!this.alive) return false;
    if (isCollision && this.invulnTimer > 0) return false;

    this.hp = Math.max(0, this.hp - amount);
    if (this.hp > 0) {
      this.hitSmokeTimer = 0.55;
    }
    if (isCollision) {
      this.invulnTimer = BALANCE.PLAYER.collisionInvulnSec;
      this.flight.applyBounce(BALANCE.PLAYER.collisionBounceAltitude);
      this.syncMesh();
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.rig.root.visible = false;
    }
    return true;
  }

  private hideMuzzleFlashes(): void {
    if (!this.rig.muzzleFlashes) return;
    for (const flash of this.rig.muzzleFlashes) {
      flash.visible = false;
    }
  }

  private syncMesh(): void {
    this.rig.root.position.copy(this.flight.position);
    this.rig.root.quaternion.copy(this.flight.quaternion);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.rig.root);
    disposeObject3D(this.rig.root);
  }
}
