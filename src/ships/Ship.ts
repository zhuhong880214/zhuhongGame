import * as THREE from 'three';
import { disposeObject3D } from '../core/AssetManager';
import { AntiAircraftTurret } from './AntiAircraftTurret';
import { createShipVisualRig } from './ShipModels';

export type ShipKind = 'destroyer' | 'cruiser' | 'carrier';

export interface ShipConfig {
  id: string;
  name: string;
  kind: ShipKind;
  maxHp: number;
  score: number;
  length: number; // along local Z
  width: number; // along local X
  height: number; // hull height above sea
  speed: number; // m/s patrol speed
  startX: number;
  startZ: number;
  startYaw: number;
  turretOffsets: readonly [number, number, number][];
  aaRange: number;
  aaIntervalSec: number;
}

/**
 * Naval vessel entity with remodeled IJN warship silhouette, patrol navigation,
 * rotating twin AA turrets, swell-conforming V-wake, funnel smoke, and sinking animation.
 */
export class Ship {
  readonly id: string;
  readonly name: string;
  readonly kind: ShipKind;
  readonly maxHp: number;
  readonly score: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly hullHeight: number;

  readonly root = new THREE.Group();
  readonly position = new THREE.Vector3();
  readonly turrets: AntiAircraftTurret[] = [];

  hp: number;
  alive = true;
  sinking = false;
  yaw: number;

  private startX: number;
  private startZ: number;
  private startYaw: number;
  private readonly speed: number;
  private smokeTimer = 0;
  private sinkTimer = 0;
  private patrolTimer = 0;
  private funnelToggle = 0;
  private wakeMesh!: THREE.Mesh;
  private funnelTips: readonly THREE.Vector3[] = [];

  private readonly tmpLocal = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(scene: THREE.Scene, cfg: ShipConfig) {
    this.id = cfg.id;
    this.name = cfg.name;
    this.kind = cfg.kind;
    this.maxHp = cfg.maxHp;
    this.hp = cfg.maxHp;
    this.score = cfg.score;
    this.halfLength = cfg.length * 0.5;
    this.halfWidth = cfg.width * 0.5;
    this.hullHeight = cfg.height;
    this.speed = cfg.speed;
    this.startX = cfg.startX;
    this.startZ = cfg.startZ;
    this.startYaw = cfg.startYaw;
    this.yaw = cfg.startYaw;

    this.buildHull(cfg);

    for (const [tx, ty, tz] of cfg.turretOffsets) {
      const turret = new AntiAircraftTurret(
        new THREE.Vector3(tx, ty, tz),
        cfg.aaRange,
        cfg.aaIntervalSec
      );
      this.turrets.push(turret);
      this.root.add(turret.group);
    }

    this.reset();
    scene.add(this.root);
  }

  protected buildHull(cfg: ShipConfig): void {
    const rig = createShipVisualRig(cfg.kind);
    for (const mesh of rig.rootMeshes) {
      this.root.add(mesh);
    }
    this.wakeMesh = rig.wakeMesh;
    this.wakeMesh.renderOrder = 1;
    this.root.add(this.wakeMesh);
    this.funnelTips = rig.funnelTips;
  }

  reset(): void {
    this.hp = this.maxHp;
    this.alive = true;
    this.sinking = false;
    this.sinkTimer = 0;
    this.smokeTimer = 0;
    this.patrolTimer = 0;
    this.funnelToggle = 0;
    this.yaw = this.startYaw;
    this.position.set(this.startX, 0, this.startZ);
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0, 'YXZ');
    this.wakeMesh.visible = true;
    this.root.visible = true;
    for (const t of this.turrets) t.reset();
  }

  spawnAt(x: number, z: number, yaw: number): void {
    this.startX = x;
    this.startZ = z;
    this.startYaw = yaw;
    this.reset();
  }

  deactivate(): void {
    this.alive = false;
    this.sinking = false;
    this.root.visible = false;
    this.wakeMesh.visible = false;
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    onAAFire: (origin: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3) => void,
    onEmitSmoke: (pos: THREE.Vector3, dark: boolean, scale: number) => void,
    isOpenWater?: (x: number, z: number) => boolean
  ): void {
    if (this.sinking) {
      this.sinkTimer += dt;
      // Staged sinking: list sideways, pitch bow/stern, sink slowly beneath waves
      this.position.y -= dt * (this.kind === 'carrier' ? 4.2 : 5.5);
      this.root.position.copy(this.position);
      this.root.rotation.z = Math.min(0.45, this.sinkTimer * 0.09);
      this.root.rotation.x = Math.min(0.22, this.sinkTimer * 0.04);
      this.wakeMesh.visible = this.position.y > -0.45 && this.sinkTimer < 1.2;

      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.14;
        this.tmpLocal.set(
          this.position.x + (Math.random() - 0.5) * this.halfWidth * 1.4,
          Math.max(2, this.position.y + this.hullHeight * 0.8),
          this.position.z + (Math.random() - 0.5) * this.halfLength * 0.9
        );
        onEmitSmoke(this.tmpLocal, true, 5.5);
      }

      if (this.position.y < -this.hullHeight * 1.8) {
        this.sinking = false;
        this.root.visible = false;
      }
      return;
    }

    if (!this.alive) return;

    // Gentle curved fleet patrol course with open-water shoreline avoidance
    this.patrolTimer += dt;
    this.yaw += Math.sin(this.patrolTimer * 0.08) * 0.018 * dt;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const probeX = this.position.x + fx * (this.halfLength + 95);
    const probeZ = this.position.z + fz * (this.halfLength + 95);
    if (isOpenWater && !isOpenWater(probeX, probeZ)) {
      this.yaw += 0.42 * dt;
    } else {
      this.position.x += fx * this.speed * dt;
      this.position.z += fz * this.speed * dt;
    }
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0, 'YXZ');

    // Damage smoke plumes or light healthy steam from actual funnel caps
    const hpRatio = this.hp / this.maxHp;
    this.smokeTimer -= dt;
    if (this.smokeTimer <= 0) {
      if (hpRatio < 0.65) {
        this.smokeTimer = hpRatio < 0.35 ? 0.14 : 0.28;
        this.tmpLocal.set(
          this.position.x + (Math.random() - 0.5) * this.halfWidth,
          this.hullHeight * 1.15,
          this.position.z + (Math.random() - 0.5) * this.halfLength * 0.7
        );
        onEmitSmoke(this.tmpLocal, true, hpRatio < 0.35 ? 5.2 : 3.8);
      } else if (this.funnelTips.length > 0) {
        this.smokeTimer = 0.55;
        const tip = this.funnelTips[this.funnelToggle++ % this.funnelTips.length];
        const c = Math.cos(this.yaw);
        const s = Math.sin(this.yaw);
        this.tmpLocal.set(
          this.position.x + tip.x * c + tip.z * s,
          this.position.y + tip.y,
          this.position.z - tip.x * s + tip.z * c
        );
        onEmitSmoke(this.tmpLocal, false, this.kind === 'destroyer' ? 2.2 : 2.9);
      }
    }

    // Update independent rotating AA turrets
    for (const turret of this.turrets) {
      turret.update(dt, this.position, this.yaw, playerPos, playerAlive, onAAFire);
    }
  }

  /**
   * World-space point test against oriented hull bounding box (plus padding for arcade hits/collision).
   */
  containsPoint(worldPos: THREE.Vector3, padding = 0): boolean {
    if (!this.alive) return false;
    this.tmpLocal.subVectors(worldPos, this.position);
    if (this.tmpLocal.y < -4 || this.tmpLocal.y > this.hullHeight * 1.55 + padding) {
      return false;
    }
    this.tmpEuler.set(0, this.yaw, 0, 'YXZ');
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpInvQuat.copy(this.tmpQuat).invert();
    this.tmpLocal.applyQuaternion(this.tmpInvQuat);

    return (
      Math.abs(this.tmpLocal.x) <= this.halfWidth + padding &&
      Math.abs(this.tmpLocal.z) <= this.halfLength + padding
    );
  }

  /**
   * Apply damage. Returns true if ship was sunk by this hit.
   */
  applyDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.alive = false;
      this.sinking = true;
      this.sinkTimer = 0;
      return true;
    }
    return false;
  }

  /** Remove this ship from the scene; shared naval assets stay cached until global teardown. */
  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    disposeObject3D(this.root);
  }
}
