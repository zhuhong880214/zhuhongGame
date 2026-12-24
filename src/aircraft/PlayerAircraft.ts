import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { createPlayerAircraftRig, disposeObject3D, type AircraftRig } from '../core/AssetManager';
import { FlightModel, type FlightInput } from './FlightModel';

export class PlayerAircraft {
  readonly flight = new FlightModel();
  readonly rig: AircraftRig;

  hp: number = BALANCE.PLAYER.maxHp;
  readonly maxHp: number = BALANCE.PLAYER.maxHp;
  alive = true;

  private invulnTimer = 0;
  private smokeTimer = 0;
  private flashTimer = 0;
  private aileronAngle = 0;
  private elevatorAngle = 0;
  private rudderAngle = 0;
  private readonly tmpWorldMuzzle = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.rig = createPlayerAircraftRig();
    this.syncMesh();
    scene.add(this.rig.root);
  }

  get mesh(): THREE.Group {
    return this.rig.root;
  }

  reset(): void {
    this.flight.reset(BALANCE.PLAYER.spawnPosition, BALANCE.PLAYER.spawnYaw);
    this.hp = this.maxHp;
    this.alive = true;
    this.invulnTimer = 0;
    this.smokeTimer = 0;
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
    emitSmoke: (pos: THREE.Vector3, dark: boolean) => void,
    emergencyGlide = false
  ): void {
    if (!this.alive) return;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.hideMuzzleFlashes();
    }

    this.flight.update(dt, input, boundaryTurnBias, emergencyGlide);
    this.syncMesh();

    // Smoothly deflect ailerons, elevator, and rudder to match player input
    const ctrlAlpha = 1 - Math.exp(-14 * dt);
    this.aileronAngle += (input.turn * 0.34 - this.aileronAngle) * ctrlAlpha;
    this.elevatorAngle += (-input.pitch * 0.32 - this.elevatorAngle) * ctrlAlpha;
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

    // Smoke trail when damaged (< 40% HP)
    if (this.hp / this.maxHp <= BALANCE.PLAYER.damagedSmokeThreshold) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.08;
        emitSmoke(this.flight.position, true);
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
