import * as THREE from 'three';
import type { QualityPreset } from '../core/QualityManager';
import { Lighting } from './Lighting';
import { Sky } from './Sky';
import { Ocean, type IslandLandmark, type MapId } from './Ocean';
import { BattlefieldBounds, type BoundsStatus } from './BattlefieldBounds';

export type { MapId };

export class World {
  readonly scene: THREE.Scene;
  readonly lighting: Lighting;
  readonly sky: Sky;
  readonly ocean: Ocean;
  readonly bounds: BattlefieldBounds;

  constructor(renderer: THREE.WebGLRenderer) {
    this.scene = new THREE.Scene();
    this.lighting = new Lighting(this.scene, renderer);
    this.sky = new Sky(this.scene, this.lighting.sunDirection);
    this.ocean = new Ocean(this.scene, this.lighting.sunDirection, this.lighting.sunColor);
    this.bounds = new BattlefieldBounds();
  }

  get mapId(): MapId {
    return this.ocean.currentMap;
  }

  setMap(mapId: MapId): void {
    this.ocean.setMapMode(mapId);
  }

  getTerrainHeightAt(x: number, z: number): number {
    return this.ocean.getTerrainHeightAt(x, z);
  }

  getFriendlyAAPositions(): readonly [number, number, number][] {
    return this.ocean.getFriendlyAAPositions();
  }

  update(dt: number, playerPos: THREE.Vector3, cameraPos?: THREE.Vector3): void {
    this.sky.update(playerPos, dt, cameraPos);
    this.ocean.update(dt, playerPos);
  }

  evaluateBounds(dt: number, playerPos: THREE.Vector3, playerForward: THREE.Vector3): BoundsStatus {
    return this.bounds.evaluate(dt, playerPos, playerForward);
  }

  checkIslandCollision(pos: THREE.Vector3, radius: number): IslandLandmark | null {
    return this.ocean.checkIslandCollision(pos, radius);
  }

  isOpenWater(x: number, z: number): boolean {
    return this.ocean.isOpenWater(x, z);
  }

  applyQuality(preset: QualityPreset): void {
    this.ocean.setQuality(preset.simpleOcean);
    this.sky.setQuality(preset.cloudRatio, preset.tier);
  }

  reset(): void {
    this.bounds.reset();
  }

  dispose(): void {
    this.ocean.dispose(this.scene);
    this.sky.dispose(this.scene);
    this.lighting.dispose(this.scene);
  }
}
