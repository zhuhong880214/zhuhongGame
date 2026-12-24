import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { PlayerAircraft } from './PlayerAircraft';

/**
 * Spring-damped third-person chase camera framing the player aircraft
 * in the lower-center third of the viewport (matching storyboard framing).
 * Never mutates aircraft physics state.
 */
export class AircraftCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly currentPos = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly desiredUp = new THREE.Vector3();
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private shakeIntensity = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(BALANCE.CAMERA.baseFov, aspect, 1.0, 6200);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  addShake(intensity: number): void {
    this.shakeIntensity = Math.min(1.6, this.shakeIntensity + intensity);
  }

  snapToTarget(player: PlayerAircraft): void {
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

    // Frame-rate-independent exponential smoothing
    const posAlpha = 1 - Math.exp(-dt / cfg.posDampingTau);
    const lookAlpha = 1 - Math.exp(-dt / cfg.lookDampingTau);
    const fovAlpha = 1 - Math.exp(-dt / cfg.fovDampingTau);

    this.currentPos.lerp(this.desiredPos, posAlpha);
    this.currentLook.lerp(this.desiredLook, lookAlpha);

    // Subtle roll follow keeps turns tactile while maintaining horizon readability
    this.desiredUp.copy(this.worldUp).lerp(player.flight.up, cfg.rollFollowFactor).normalize();
    this.currentUp.lerp(this.desiredUp, lookAlpha).normalize();

    // Prevent camera from dipping below sea surface
    if (this.currentPos.y < 8) {
      this.currentPos.y = 8;
    }

    // Dynamic FOV punch on boost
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

    // Behind & slightly above aircraft so plane sits comfortably in lower-center third
    this.desiredPos
      .copy(f.position)
      .addScaledVector(f.forward, -cfg.followDistance)
      .addScaledVector(this.worldUp, cfg.followHeight * 0.72)
      .addScaledVector(f.up, cfg.followHeight * 0.34);

    // Look ahead and slightly above nose so forward combat space stays open
    this.desiredLook
      .copy(f.position)
      .addScaledVector(f.forward, cfg.lookAheadDistance)
      .addScaledVector(this.worldUp, cfg.lookHeightOffset);
  }
}
