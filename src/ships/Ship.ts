import * as THREE from 'three';
import { disposeObject3D } from '../core/AssetManager';
import { AntiAircraftTurret } from './AntiAircraftTurret';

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
 * Naval vessel entity with distinct low-poly silhouette, patrol navigation,
 * rotating AA turrets, damage smoke/fire plumes, and staged sinking animation.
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

  private readonly startX: number;
  private readonly startZ: number;
  private readonly startYaw: number;
  private readonly speed: number;
  private smokeTimer = 0;
  private sinkTimer = 0;
  private patrolTimer = 0;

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
    const hullMat = new THREE.MeshStandardMaterial({
      color: cfg.kind === 'carrier' ? 0x4b5563 : 0x52606e,
      roughness: 0.72,
      metalness: 0.25,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: cfg.kind === 'carrier' ? 0x5c4f3d : 0x3b4856,
      roughness: 0.85,
    });
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xe6f4ff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const flagMat = new THREE.MeshBasicMaterial({ color: 0xc92a2a });

    // Main hull body
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(cfg.width, cfg.height, cfg.length * 0.86),
      hullMat
    );
    hull.position.y = cfg.height * 0.42;
    this.root.add(hull);

    // Tapered bow facing -Z
    const bow = new THREE.Mesh(
      new THREE.ConeGeometry(cfg.width * 0.56, cfg.length * 0.24, 4),
      hullMat
    );
    bow.rotation.x = -Math.PI / 2;
    bow.rotation.z = Math.PI / 4;
    bow.position.set(0, cfg.height * 0.42, -cfg.length * 0.5);
    bow.scale.set(1, 1, cfg.height / (cfg.width * 0.8));
    this.root.add(bow);

    if (cfg.kind === 'carrier') {
      // Flat-top wooden flight deck with white centerline stripe
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.width * 1.18, 1.4, cfg.length * 1.02),
        deckMat
      );
      deck.position.set(0, cfg.height * 0.92, 0);
      this.root.add(deck);

      const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
      const centerLine = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.2, cfg.length * 0.88),
        stripeMat
      );
      centerLine.position.set(0, cfg.height * 0.92 + 0.8, 0);
      this.root.add(centerLine);

      // Starboard island superstructure
      const island = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.width * 0.3, cfg.height * 1.15, cfg.length * 0.22),
        hullMat
      );
      island.position.set(cfg.width * 0.42, cfg.height * 1.45, -cfg.length * 0.06);
      this.root.add(island);

      const funnel = new THREE.Mesh(
        new THREE.CylinderGeometry(2.6, 3.1, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0x262d35, roughness: 0.7 })
      );
      funnel.position.set(cfg.width * 0.42, cfg.height * 2.15, cfg.length * 0.04);
      this.root.add(funnel);
    } else {
      // Destroyer / Cruiser deck & bridge superstructure
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.width * 0.94, 1.0, cfg.length * 0.84),
        deckMat
      );
      deck.position.set(0, cfg.height * 0.88, 0);
      this.root.add(deck);

      const bridgeH = cfg.kind === 'cruiser' ? 14 : 10;
      const bridge = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.width * 0.56, bridgeH, cfg.length * 0.18),
        hullMat
      );
      bridge.position.set(0, cfg.height * 0.9 + bridgeH * 0.5, -cfg.length * 0.12);
      this.root.add(bridge);

      const funnelCount = cfg.kind === 'cruiser' ? 2 : 1;
      for (let f = 0; f < funnelCount; f++) {
        const funnel = new THREE.Mesh(
          new THREE.CylinderGeometry(1.7, 2.1, 9, 8),
          new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.72 })
        );
        funnel.position.set(0, cfg.height * 0.9 + 5, 4 + f * 12);
        this.root.add(funnel);
      }

      // Red recognition band on rear superstructure
      const band = new THREE.Mesh(new THREE.BoxGeometry(cfg.width * 0.45, 2.5, 1.4), flagMat);
      band.position.set(0, cfg.height * 1.1 + bridgeH * 0.6, -cfg.length * 0.21);
      this.root.add(band);
    }

    // Crisp white trailing sea wake behind stern
    const wake = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.width * 1.35, cfg.length * 0.95),
      wakeMat
    );
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, 0.35, cfg.length * 0.92);
    this.root.add(wake);
  }

  reset(): void {
    this.hp = this.maxHp;
    this.alive = true;
    this.sinking = false;
    this.sinkTimer = 0;
    this.smokeTimer = 0;
    this.patrolTimer = 0;
    this.yaw = this.startYaw;
    this.position.set(this.startX, 0, this.startZ);
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0, 'YXZ');
    this.root.visible = true;
    for (const t of this.turrets) t.reset();
  }

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    onAAFire: (origin: THREE.Vector3, dir: THREE.Vector3, vel: THREE.Vector3) => void,
    onEmitSmoke: (pos: THREE.Vector3, dark: boolean, scale: number) => void
  ): void {
    if (this.sinking) {
      this.sinkTimer += dt;
      // Staged sinking: list sideways, pitch bow/stern, sink slowly beneath waves
      this.position.y -= dt * (this.kind === 'carrier' ? 4.2 : 5.5);
      this.root.position.copy(this.position);
      this.root.rotation.z = Math.min(0.45, this.sinkTimer * 0.09);
      this.root.rotation.x = Math.min(0.22, this.sinkTimer * 0.04);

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

    // Gentle curved fleet patrol course inside central Pacific arena
    this.patrolTimer += dt;
    this.yaw += Math.sin(this.patrolTimer * 0.08) * 0.018 * dt;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.position.x += fx * this.speed * dt;
    this.position.z += fz * this.speed * dt;
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0, 'YXZ');

    // Damage smoke plumes (always emit light stack smoke on carrier/cruiser, dark heavy smoke when damaged)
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
      } else {
        this.smokeTimer = 0.55;
        this.tmpLocal.set(this.position.x, this.hullHeight * 1.8, this.position.z + 6);
        onEmitSmoke(this.tmpLocal, false, 3.0);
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

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    disposeObject3D(this.root);
  }
}
