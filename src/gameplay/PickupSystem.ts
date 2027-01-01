import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { disposeObject3D } from '../core/AssetManager';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { FuelSystem } from './FuelSystem';
import type { RocketLauncher } from '../combat/Rocket';

export interface PickupItem {
  active: boolean;
  mesh: THREE.Group;
  position: THREE.Vector3;
  bobPhase: number;
  age: number;
}

const MAX_ACTIVE_PICKUPS = 5;
const PICKUP_LIFETIME_SEC = 75;
const DROP_ALTITUDE = 230;
const DESCENT_SPEED = 11;
const MIN_HOVER_ALT = 28;

function createParachuteCrateMesh(): THREE.Group {
  const g = new THREE.Group();

  // Golden glowing visibility ring halo around crate (matches storyboard img_01 / img_05)
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(4.6, 5.8, 18), haloMat);
  g.add(halo);

  // Parachute canopy dome
  const chuteMat = new THREE.MeshStandardMaterial({
    color: 0xe6d6ad,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(5.2, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    chuteMat
  );
  canopy.position.y = 4.6;
  g.add(canopy);

  // Rigging lines
  const cordMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  for (const [cx, cz] of [
    [-3.2, -3.2],
    [3.2, -3.2],
    [-3.2, 3.2],
    [3.2, 3.2],
  ]) {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 7.2, 4), cordMat);
    cord.position.set(cx * 0.52, 2.2, cz * 0.52);
    cord.rotation.z = cx > 0 ? 0.42 : -0.42;
    cord.rotation.x = cz > 0 ? -0.42 : 0.42;
    g.add(cord);
  }

  // Olive-drab fuel jerrycan / supply crate
  const crate = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 4.0, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x6b7c46, roughness: 0.6, metalness: 0.15 })
  );
  crate.position.y = -0.8;
  g.add(crate);

  const labelBand = new THREE.Mesh(
    new THREE.BoxGeometry(3.35, 0.9, 2.15),
    new THREE.MeshBasicMaterial({ color: 0xffd166 })
  );
  labelBand.position.y = -0.5;
  g.add(labelBand);

  return g;
}

/**
 * Manages enemy-drop (25%) and guaranteed 45s airdrop parachute pickups with 40m magnet pull.
 */
export class PickupSystem {
  readonly items: PickupItem[] = [];
  private readonly scene: THREE.Scene;
  private guaranteedTimer = 0;
  private readonly tmpToPlayer = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < MAX_ACTIVE_PICKUPS; i++) {
      const mesh = createParachuteCrateMesh();
      mesh.visible = false;
      this.scene.add(mesh);
      this.items.push({
        active: false,
        mesh,
        position: new THREE.Vector3(),
        bobPhase: i * 1.3,
        age: 0,
      });
    }
  }

  reset(): void {
    this.guaranteedTimer = 0;
    for (const item of this.items) {
      item.active = false;
      item.mesh.visible = false;
      item.age = 0;
    }
  }

  maybeSpawnEnemyDrop(x: number, y: number, z: number): boolean {
    if (Math.random() > BALANCE.PICKUPS.enemyDropChance) return false;
    return this.spawnAt(x, Math.max(MIN_HOVER_ALT + 40, y), z);
  }

  spawnSupplyDropAt(x: number, y: number, z: number): boolean {
    return this.spawnAt(x, y, z);
  }

  private spawnAt(x: number, y: number, z: number): boolean {
    // Clamp inside battlefield radius so player can always reach it
    const maxR = BALANCE.WORLD.battlefieldRadius - 350;
    const dist = Math.hypot(x, z);
    let sx = x;
    let sz = z;
    if (dist > maxR && dist > 1) {
      sx = (x / dist) * maxR;
      sz = (z / dist) * maxR;
    }
    const sy = Math.max(MIN_HOVER_ALT + 20, Math.min(BALANCE.PLAYER.maxAltitude - 80, y));

    for (const item of this.items) {
      if (!item.active) {
        item.active = true;
        item.position.set(sx, sy, sz);
        item.age = 0;
        item.mesh.position.copy(item.position);
        item.mesh.visible = true;
        return true;
      }
    }
    return false;
  }

  update(
    dt: number,
    player: PlayerAircraft,
    fuel: FuelSystem,
    rockets: RocketLauncher,
    events: EventBus,
    onScore: (points: number) => void,
    getTerrainHeight?: (x: number, z: number) => number
  ): void {
    const cfg = BALANCE.PICKUPS;

    // Guaranteed airdrop every 45s ahead of player's flight path
    this.guaranteedTimer += dt;
    if (this.guaranteedTimer >= cfg.guaranteedDropIntervalSec && player.alive) {
      this.guaranteedTimer = 0;
      const ahead = 290;
      const fx = player.flight.position.x + player.flight.forward.x * ahead;
      const fz = player.flight.position.z + player.flight.forward.z * ahead;
      const fy = Math.min(DROP_ALTITUDE, Math.max(MIN_HOVER_ALT + 80, player.flight.position.y + 45));
      this.spawnAt(fx, fy, fz);
    }

    const magnetSq = cfg.magnetRadius * cfg.magnetRadius;
    const collectSq = 12 * 12;

    for (const item of this.items) {
      if (!item.active) continue;
      item.age += dt;
      if (item.age >= PICKUP_LIFETIME_SEC) {
        item.active = false;
        item.mesh.visible = false;
        continue;
      }

      // Descend gently to hover height above sea or inland mountain ridge
      const groundY = getTerrainHeight ? Math.max(0, getTerrainHeight(item.position.x, item.position.z)) : 0;
      const minHoverY = groundY + MIN_HOVER_ALT;
      if (item.position.y > minHoverY) {
        item.position.y = Math.max(minHoverY, item.position.y - DESCENT_SPEED * dt);
      } else if (item.position.y < minHoverY) {
        item.position.y = minHoverY;
      }

      item.bobPhase += dt * 2.2;
      item.mesh.rotation.y += dt * 0.55;
      // Keep glowing ring facing player camera roughly via gentle spin on child 0
      const halo = item.mesh.children[0];
      if (halo) {
        halo.lookAt(player.flight.position);
        const pulse = 1 + Math.sin(item.bobPhase * 2) * 0.08;
        halo.scale.setScalar(pulse);
      }

      // Magnet pull & collection
      if (player.alive) {
        const distSq = item.position.distanceToSquared(player.flight.position);
        if (distSq <= magnetSq) {
          this.tmpToPlayer.subVectors(player.flight.position, item.position);
          const pullSpeed = 110 + player.flight.speed * 0.9;
          item.position.addScaledVector(this.tmpToPlayer.normalize(), pullSpeed * dt);
        }
        if (item.position.distanceToSquared(player.flight.position) <= collectSq) {
          const fuelAdded = fuel.addFuel(cfg.fuelRestore);
          const beforeHp = player.hp;
          player.hp = Math.min(player.maxHp, player.hp + cfg.hpRestore);
          const hpAdded = player.hp - beforeHp;
          const rocketsAdded = rockets.addAmmo(cfg.rocketRestore);
          const bonusScore = 50;
          onScore(bonusScore);
          events.emit('pickupCollected', {
            fuelAdded: Math.round(fuelAdded),
            hpAdded: Math.round(hpAdded),
            rocketsAdded,
            score: bonusScore,
          });
          item.active = false;
          item.mesh.visible = false;
          continue;
        }
      }

      item.mesh.position.copy(item.position);
    }
  }

  get activeCount(): number {
    let n = 0;
    for (const item of this.items) if (item.active) n++;
    return n;
  }

  dispose(): void {
    for (const item of this.items) {
      this.scene.remove(item.mesh);
      disposeObject3D(item.mesh);
    }
    this.items.length = 0;
  }
}
