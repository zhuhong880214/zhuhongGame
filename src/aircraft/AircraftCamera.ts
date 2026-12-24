import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { PlayerAircraft } from './PlayerAircraft';

export type CameraLookMode = 'front' | 'left' | 'right' | 'back';

/**
 * Spring-damped third-person chase camera framing the player aircraft
 * in the lower-center third of the viewport.
 * Supports temporary Look Left / Right / Back modes without mutating flight physics.
 */
export class AircraftCamera {
  readonly camera: THREE.PerspectiveCamera;

  lookMode: CameraLookMode = 'front';

  private readonly currentPos = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly desiredUp = new THREE.Vector3();
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpOrbitDir = new THREE.Vector3();
  private shakeIntensity = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(BALANCE.CAMERA.baseFov, aspect, 1.0, 6200);
  }

  setLookMode(mode: CameraLookMode): void {
    this.lookMode = mode;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  addShake(intensity: number): void {
    this.shakeIntensity = Math.min(1.8, this.shakeIntensity + intensity);
  }

  snapToTarget(player: PlayerAircraft): void {
    this.lookMode = 'front';
    this.computeTargets(player);
    this.currentPos.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.currentUp.copy(this.worldUp);
    this.shakeIntensity = 0;

    this.camera.fov = BALANCE.CAMERA.baseFov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.currentPos);
    this.camera.up.copy(this.currentUp);
    this.camera.lookAt(this.currentLook);
  }

  update(dt: number, player: PlayerAircraft): void {
    const cfg = BALANCE.CAMERA;
    this.computeTargets(player);

    // Faster orbit blend when holding look keys, smooth return to chase on release
    const tauPos = this.lookMode === 'front' ? cfg.posDampingTau : 0.085;
    const tauLook = this.lookMode === 'front' ? cfg.lookDampingTau : 0.075;
    const posAlpha = 1 - Math.exp(-dt / tauPos);
    const lookAlpha = 1 - Math.exp(-dt / tauLook);
    const fovAlpha = 1 - Math.exp(-dt / cfg.fovDampingTau);

    this.currentPos.lerp(this.desiredPos, posAlpha);
    this.currentLook.lerp(this.desiredLook, lookAlpha);

    // Subtle roll follow keeps turns tactile while maintaining horizon readability
    const rollFactor = this.lookMode === 'front' ? cfg.rollFollowFactor : 0.06;
    this.desiredUp.copy(this.worldUp).lerp(player.flight.up, rollFactor).normalize();
    this.currentUp.lerp(this.desiredUp, lookAlpha).normalize();

    if (this.currentPos.y < 8) {
      this.currentPos.y = 8;
    }

    const targetFov = player.flight.isBoosting ? cfg.boostFov : cfg.baseFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * fovAlpha;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.currentPos);
    if (this.shakeIntensity > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity *= Math.exp(-10 * dt);
    } else {
      this.shakeIntensity = 0;
    }

    this.camera.up.copy(this.currentUp);
    this.camera.lookAt(this.currentLook);
  }

  private computeTargets(player: PlayerAircraft): void {
    const cfg = BALANCE.CAMERA;
    const f = player.flight;

    if (this.lookMode === 'front') {
      // Behind & slightly above aircraft so plane sits in lower-center third
      this.desiredPos
        .copy(f.position)
        .addScaledVector(f.forward, -cfg.followDistance)
        .addScaledVector(this.worldUp, cfg.followHeight * 0.72)
        .addScaledVector(f.up, cfg.followHeight * 0.34);

      this.desiredLook
        .copy(f.position)
        .addScaledVector(f.forward, cfg.lookAheadDistance)
        .addScaledVector(this.worldUp, cfg.lookHeightOffset);
      return;
    }

    // Orbit camera direction around aircraft WITHOUT modifying aircraft state
    if (this.lookMode === 'back') {
      // Camera in front of nose looking rearward past the plane (matches storyboard img_04!)
      this.tmpOrbitDir.copy(f.forward);
    } else if (this.lookMode === 'left') {
      // Camera on right side looking left past the plane
      this.tmpOrbitDir.copy(f.right);
    } else {
      // Camera on left side looking right past the plane
      this.tmpOrbitDir.copy(f.right).negate();
    }

    const dist = this.lookMode === 'back' ? cfg.followDistance * 1.1 : cfg.followDistance * 1.18;
    this.desiredPos
      .copy(f.position)
      .addScaledVector(this.tmpOrbitDir, dist)
      .addScaledVector(this.worldUp, cfg.followHeight * 0.85);

    this.desiredLook
      .copy(f.position)
      .addScaledVector(this.tmpOrbitDir, -cfg.lookAheadDistance * 0.85)
      .addScaledVector(this.worldUp, 1.4);
  }
}
