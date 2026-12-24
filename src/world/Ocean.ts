import * as THREE from 'three';
import { BALANCE } from '../config/balance';

export interface IslandLandmark {
  x: number;
  z: number;
  radius: number;
  height: number;
}

const ISLANDS: readonly IslandLandmark[] = [
  { x: 920, z: -1150, radius: 220, height: 118 },
  { x: -1320, z: -780, radius: 250, height: 138 },
  { x: 1420, z: 860, radius: 195, height: 96 },
  { x: -960, z: 1220, radius: 210, height: 108 },
];

function createOceanTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1b5f8c';
    ctx.fillRect(0, 0, size, size);

    // Subtle tiled wave ripples for crisp speed/altitude cues
    for (let i = 0; i < 120; i++) {
      const x = (i * 73) % size;
      const y = (i * 41) % size;
      const w = 18 + (i % 5) * 9;
      const h = 4 + (i % 3) * 2;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(130, 196, 232, 0.22)' : 'rgba(12, 54, 88, 0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Whitecap specks
    for (let i = 0; i < 55; i++) {
      const x = (i * 97 + 19) % size;
      const y = (i * 53 + 11) % size;
      ctx.fillStyle = 'rgba(232, 245, 255, 0.26)';
      ctx.fillRect(x, y, 6 + (i % 6), 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  const repeats = BALANCE.WORLD.oceanSize / BALANCE.WORLD.oceanTileSize;
  tex.repeat.set(repeats, repeats);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly islandsGroup: THREE.Group;
  private readonly texture: THREE.CanvasTexture;
  private readonly tileSize: number;

  constructor(scene: THREE.Scene) {
    this.tileSize = BALANCE.WORLD.oceanTileSize;
    this.texture = createOceanTexture();

    const geo = new THREE.PlaneGeometry(BALANCE.WORLD.oceanSize, BALANCE.WORLD.oceanSize, 1, 1);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshStandardMaterial({
      map: this.texture,
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.15,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = 0;
    scene.add(this.mesh);

    // 4 low-poly Pacific volcanic island landmarks inside the 3000m arena
    this.islandsGroup = new THREE.Group();
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xcab892, roughness: 0.92 });
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x3b6e44, roughness: 0.88 });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x5c6158, roughness: 0.92 });

    for (const isl of ISLANDS) {
      const group = new THREE.Group();
      group.position.set(isl.x, 0, isl.z);

      const beach = new THREE.Mesh(
        new THREE.CylinderGeometry(isl.radius * 0.85, isl.radius, 7, 14),
        sandMat
      );
      beach.position.y = 2.5;
      group.add(beach);

      const foliage = new THREE.Mesh(
        new THREE.ConeGeometry(isl.radius * 0.8, isl.height, 11),
        greenMat
      );
      foliage.position.y = isl.height * 0.5 + 3;
      group.add(foliage);

      const peak = new THREE.Mesh(
        new THREE.ConeGeometry(isl.radius * 0.34, isl.height * 0.55, 8),
        rockMat
      );
      peak.position.set(isl.radius * 0.08, isl.height * 0.72, -isl.radius * 0.06);
      group.add(peak);

      this.islandsGroup.add(group);
    }
    scene.add(this.islandsGroup);
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    // Snap ocean plane in tile increments so waves stay world-anchored without ending
    const snapX = Math.floor(playerPos.x / this.tileSize) * this.tileSize;
    const snapZ = Math.floor(playerPos.z / this.tileSize) * this.tileSize;
    this.mesh.position.x = snapX;
    this.mesh.position.z = snapZ;

    // Gentle ocean drift
    this.texture.offset.x = (this.texture.offset.x + dt * 0.015) % 1;
    this.texture.offset.y = (this.texture.offset.y + dt * 0.01) % 1;
  }

  checkIslandCollision(pos: THREE.Vector3, entityRadius: number): IslandLandmark | null {
    for (let i = 0; i < ISLANDS.length; i++) {
      const isl = ISLANDS[i];
      if (pos.y > isl.height + entityRadius) continue;
      const dx = pos.x - isl.x;
      const dz = pos.z - isl.z;
      const hRatio = Math.max(0, 1 - Math.max(0, pos.y) / isl.height);
      const effectiveRadius = isl.radius * (0.28 + 0.72 * hRatio) + entityRadius;
      if (dx * dx + dz * dz <= effectiveRadius * effectiveRadius) {
        return isl;
      }
    }
    return null;
  }

  getIslands(): readonly IslandLandmark[] {
    return ISLANDS;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.texture.dispose();

    scene.remove(this.islandsGroup);
    const disposed = new Set<THREE.BufferGeometry | THREE.Material>();
    this.islandsGroup.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry && !disposed.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposed.add(mesh.geometry);
      }
      if (mesh.material && !Array.isArray(mesh.material) && !disposed.has(mesh.material)) {
        mesh.material.dispose();
        disposed.add(mesh.material);
      }
    });
  }
}
