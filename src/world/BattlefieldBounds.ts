import * as THREE from 'three';
import { BALANCE } from '../config/balance';

export interface BoundsStatus {
  outOfBounds: boolean;
  distanceFromCenter: number;
  graceRemaining: number;
  turnBias: number; // [-1, 1] gentle steering toward arena center (negative = left, positive = right)
}

export class BattlefieldBounds {
  private readonly radius = BALANCE.WORLD.battlefieldRadius;
  private readonly maxGrace = BALANCE.WORLD.boundaryGraceSec;
  private outTimer = 0;

  reset(): void {
    this.outTimer = 0;
  }

  evaluate(dt: number, pos: THREE.Vector3, forward: THREE.Vector3): BoundsStatus {
    const dist = Math.hypot(pos.x, pos.z);
    if (dist <= this.radius) {
      this.outTimer = Math.max(0, this.outTimer - dt * 2);
      return {
        outOfBounds: false,
        distanceFromCenter: dist,
        graceRemaining: this.maxGrace,
        turnBias: 0,
      };
    }

    this.outTimer += dt;
    const graceRemaining = Math.max(0, this.maxGrace - this.outTimer);

    // Direction toward world center (0, 0) in XZ plane
    const toCenterX = -pos.x / dist;
    const toCenterZ = -pos.z / dist;
    const fwdLen = Math.hypot(forward.x, forward.z) || 1;
    const fx = forward.x / fwdLen;
    const fz = forward.z / fwdLen;

    // 2D cross product (right-handed XZ): fy*cz - fz*cx => sign tells left vs right turn
    // With +Y up, right vector is (-fz, fx). Dot(toCenter, right) > 0 => turn right (+1)
    const rightX = -fz;
    const rightZ = fx;
    const dotRight = toCenterX * rightX + toCenterZ * rightZ;
    const dotForward = toCenterX * fx + toCenterZ * fz;

    let turnBias = 0;
    if (dotForward < 0.92) {
      turnBias = dotRight >= 0 ? 1 : -1;
      // Stronger steer once grace expires (still smooth, never teleports)
      const urgency = graceRemaining <= 0 ? 1.0 : BALANCE.WORLD.boundarySteerStrength * 0.55;
      turnBias *= urgency;
    }

    return {
      outOfBounds: true,
      distanceFromCenter: dist,
      graceRemaining,
      turnBias,
    };
  }
}
