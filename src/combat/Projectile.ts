import * as THREE from 'three';
import type { Poolable } from '../core/ObjectPool';

export type ProjectileFaction = 'player' | 'ally' | 'enemy';

export interface ProjectileItem extends Poolable {
  active: boolean;
  faction: ProjectileFaction;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  damage: number;
  life: number;
  maxLife: number;
}
