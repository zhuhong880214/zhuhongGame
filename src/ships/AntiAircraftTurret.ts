import * as THREE from 'three';

/**
 * Independent rotating ship-mounted anti-aircraft turret.
 * Visually tracks the player aircraft and fires periodic tracer bursts when in range.
 */
export class AntiAircraftTurret {
  readonly group: THREE.Group;
  readonly localOffset: THREE.Vector3;

  private readonly barrelPivot: THREE.Group;
  private readonly range: number;
  private readonly fireIntervalSec: number;
  private fireTimer: number;

  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpToPlayer = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly zeroVel = new THREE.Vector3();

  constructor(localOffset: THREE.Vector3, range: number, fireIntervalSec: number) {
    this.localOffset = localOffset.clone();
    this.range = range;
    this.fireIntervalSec = fireIntervalSec;
    this.fireTimer = 1.0 + Math.random() * fireIntervalSec;

    this.group = new THREE.Group();
    this.group.position.copy(localOffset);

    const mountMat = new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.65, metalness: 0.35 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 1.6, 8), mountMat);
    base.position.y = 0.8;
    this.group.add(base);

    this.barrelPivot = new THREE.Group();
    this.barrelPivot.position.y = 1.6;
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1e252e, roughness: 0.45, metalness: 0.6 });
    for (const bx of [-0.45, 0.45]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 4.2, 6), gunMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0.4, -1.9);
      this.barrelPivot.add(barrel);
    }
    this.group.add(this.barrelPivot);
  }

  reset(): void {
    this.fireTimer = 1.0 + Math.random() * this.fireIntervalSec;
    this.group.rotation.y = 0;
    this.barrelPivot.rotation.x = 0;
  }

  update(
    dt: number,
    shipPos: THREE.Vector3,
    shipYaw: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    onFire: (origin: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3) => void
  ): void {
    this.group.getWorldPosition(this.tmpWorldPos);
    this.tmpToPlayer.subVectors(playerPos, this.tmpWorldPos);
    const dist = this.tmpToPlayer.length();

    if (!playerAlive || dist > this.range || dist < 1) {
      return;
    }

    // Track player azimuth & elevation smoothly in local ship coordinates
    const worldYaw = Math.atan2(-this.tmpToPlayer.x, -this.tmpToPlayer.z);
    this.group.rotation.y = worldYaw - shipYaw;

    const flatDist = Math.hypot(this.tmpToPlayer.x, this.tmpToPlayer.z) || 1;
    const elev = Math.max(0.05, Math.min(1.15, Math.atan2(this.tmpToPlayer.y, flatDist)));
    this.barrelPivot.rotation.x = elev;

    this.fireTimer -= dt;
    if (this.fireTimer <= 0 && shipPos.y >= -2) {
      this.fireTimer = this.fireIntervalSec * (0.85 + Math.random() * 0.35);
      this.tmpDir.copy(this.tmpToPlayer).multiplyScalar(1 / dist);
      // Slight arcade inaccuracy so players can dodge by maneuvering
      const spread = 0.08;
      this.tmpDir.x += (Math.random() - 0.5) * spread * 2;
      this.tmpDir.y += (Math.random() - 0.5) * spread * 2;
      this.tmpDir.z += (Math.random() - 0.5) * spread * 2;
      this.tmpDir.normalize();
      this.tmpWorldPos.y += 2.2;
      onFire(this.tmpWorldPos, this.tmpDir, this.zeroVel);
    }
  }
}
