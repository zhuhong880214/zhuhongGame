import * as THREE from 'three';
import type { Poolable } from '../core/ObjectPool';

export type ProjectileFaction = 'player' | 'enemy';

export interface ProjectileItem extends Poolable {
  active: boolean;
  mesh: THREE.Mesh;
  faction: ProjectileFaction;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
  maxLife: number;
}

export function createProjectileMesh(
  geo: THREE.BufferGeometry,
  playerMat: THREE.MeshBasicMaterial,
  enemyMat: THREE.MeshBasicMaterial
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, playerMat);
  mesh.visible = false;
  mesh.userData = { playerMat, enemyMat };
  return mesh;
}
