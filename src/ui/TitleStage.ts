import * as THREE from 'three';
import type { PlayerAircraftId } from '../config/aircraft';
import type { GameMode, MapId } from '../config/maps';
import { createPlayerAircraftRig, disposeObject3D, type AircraftRig } from '../core/AssetManager';
import { buildLandingCraftGeometry, buildTitleAAGunRig } from '../modes/coastal/CoastalEntities';
import type { World } from '../world/World';

export type TitleModeId = 'aircraft' | 'coastal_aa' | 'beach_defense';

export interface TitleHotspotScreenPos {
  readonly mode: TitleModeId;
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

interface HotspotEntry {
  readonly mode: TitleModeId;
  readonly pivot: THREE.Group;
  readonly modelGroup: THREE.Group;
  readonly ringMesh: THREE.Mesh;
  readonly ringMat: THREE.MeshBasicMaterial;
  readonly hitMesh: THREE.Mesh;
  readonly basePos: THREE.Vector3;
  readonly camOffset: THREE.Vector3;
  readonly labelOffsetY: number;
  readonly ownedMaterials: THREE.MeshStandardMaterial[];
  readonly baseColors: THREE.Color[];
  currentScale: number;
  currentDim: number;
}

// Scenic vantage point per map so switching carousel maps shows the live 3D island behind the hotspots
const MAP_VANTAGES: Record<MapId, { x: number; y: number; z: number; yaw: number }> = {
  pearl_harbor: { x: 0, y: 120, z: 1080, yaw: 0 },
  midway_atoll: { x: -480, y: 125, z: 980, yaw: -0.28 },
  guadalcanal: { x: -1120, y: 155, z: 860, yaw: -0.82 },
  iwo_jima: { x: 0, y: 150, z: 1180, yaw: 0 },
  okinawa: { x: -1160, y: 150, z: 960, yaw: -0.78 },
  classic_fleet: { x: 0, y: 125, z: 680, yaw: 0 },
};

/**
 * Cubic-bezier(0.22, 1, 0.36, 1) ease-out approximation for smooth 650ms camera transitions.
 */
function easeOutQuintic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3.6);
}

/**
 * Lightweight 3D hotspot stage attached directly to `world.scene` (zero extra WebGLRenderer).
 * Only visible while `state === 'TITLE'`, letting players click real game models to pick mode:
 * - Sky center: F4F-4 Wildcat (`createPlayerAircraftRig`)
 * - Lower left: Coastal AA emplacement (`buildTitleAAGunRig`)
 * - Lower right: LCVP Higgins landing craft (`buildLandingCraftGeometry`)
 */
export class TitleStage {
  readonly camera: THREE.PerspectiveCamera;
  private readonly world: World;
  private readonly anchor = new THREE.Group();
  private aircraftRig: AircraftRig;
  private aircraftId: PlayerAircraftId;
  private readonly aaRig: ReturnType<typeof buildTitleAAGunRig>;
  private readonly craftMat: THREE.MeshStandardMaterial;
  private readonly craftGeo: THREE.BufferGeometry;
  private readonly hitMat: THREE.MeshBasicMaterial;
  private readonly hitGeo: THREE.SphereGeometry;
  private readonly hotspots: Record<TitleModeId, HotspotEntry>;
  private readonly hitMeshes: THREE.Object3D[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpCamTarget = new THREE.Vector3();

  private selectedMode: TitleModeId = 'aircraft';
  private active = false;
  private elapsed = 0;
  private lowQuality = false;
  private readonly reducedMotion: boolean;

  private camStartPos = new THREE.Vector3(0, 2.2, 0);
  private camEndPos = new THREE.Vector3(0, 3.2, 2.5);
  private camCurrPos = new THREE.Vector3(0, 3.2, 2.5);
  private camLookStart = new THREE.Vector3(0, 0.5, -52);
  private camLookEnd = new THREE.Vector3(0, 2.0, -52);
  private camLookCurr = new THREE.Vector3(0, 2.0, -52);
  private camAnimT = 1;
  private readonly camDuration = 0.65;

  constructor(world: World, initialMap: MapId, initialMode: GameMode, initialAircraft: PlayerAircraftId = 'f4f') {
    this.world = world;
    this.aircraftId = initialAircraft;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.camera = new THREE.PerspectiveCamera(
      46,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.5,
      6200
    );

    this.hitGeo = new THREE.SphereGeometry(9.6, 10, 8);
    this.hitMat = new THREE.MeshBasicMaterial({ visible: false });

    const collectColors = (root: THREE.Object3D): {
      mats: THREE.MeshStandardMaterial[];
      colors: THREE.Color[];
    } => {
      const mats: THREE.MeshStandardMaterial[] = [];
      const colors: THREE.Color[] = [];
      const seen = new Set<THREE.Material>();
      root.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.material) return;
        const list = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of list) {
          if (mat instanceof THREE.MeshStandardMaterial && !seen.has(mat)) {
            seen.add(mat);
            mats.push(mat);
            colors.push(mat.color.clone());
          }
        }
      });
      return { mats, colors };
    };

    const makeRing = (radius: number, tiltX: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff8c2b,
        transparent: true,
        opacity: 0.9,
        toneMapped: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.28, 10, 40), mat);
      mesh.rotation.x = tiltX;
      return { mesh, mat };
    };

    const makeHotspot = (
      mode: TitleModeId,
      basePos: THREE.Vector3,
      camOffset: THREE.Vector3,
      ringRadius: number,
      ringTiltX: number,
      ringY: number,
      labelOffsetY: number,
      modelGroup: THREE.Group
    ): HotspotEntry => {
      const pivot = new THREE.Group();
      pivot.position.copy(basePos);
      pivot.add(modelGroup);
      const { mesh: ringMesh, mat: ringMat } = makeRing(ringRadius, ringTiltX);
      ringMesh.position.y = ringY;
      pivot.add(ringMesh);
      const hitMesh = new THREE.Mesh(this.hitGeo, this.hitMat);
      hitMesh.userData.titleMode = mode;
      pivot.add(hitMesh);
      this.hitMeshes.push(hitMesh);
      this.anchor.add(pivot);

      const { mats, colors } = collectColors(modelGroup);
      return {
        mode,
        pivot,
        modelGroup,
        ringMesh,
        ringMat,
        hitMesh,
        basePos: basePos.clone(),
        camOffset: camOffset.clone(),
        labelOffsetY,
        ownedMaterials: mats,
        baseColors: colors,
        currentScale: 1,
        currentDim: 1,
      };
    };

    // 1. Air Combat model: selected US Navy carrier fighter in upper-center sky
    this.aircraftRig = createPlayerAircraftRig(initialAircraft);
    const airWrap = new THREE.Group();
    airWrap.add(this.aircraftRig.root);
    this.aircraftRig.root.scale.setScalar(1.08);
    this.aircraftRig.root.rotation.set(0.08, -0.58, -0.14);

    // 2. Coastal AA model: real Ford Island twin AA emplacement (lower-left)
    this.aaRig = buildTitleAAGunRig();
    const aaWrap = new THREE.Group();
    aaWrap.add(this.aaRig.root);
    this.aaRig.root.scale.setScalar(0.56);
    this.aaRig.root.position.y = -2.0;
    this.aaRig.root.rotation.set(0.18, 0.45, 0);

    // 3. Beach Defense model: real LCVP Higgins landing craft (lower-right)
    this.craftGeo = buildLandingCraftGeometry();
    this.craftMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.16,
    });
    const craftMesh = new THREE.Mesh(this.craftGeo, this.craftMat);
    const craftWrap = new THREE.Group();
    craftWrap.add(craftMesh);
    craftWrap.scale.setScalar(0.74);
    craftWrap.position.y = -1.2;
    craftWrap.rotation.set(0.16, -0.68, 0);

    this.hotspots = {
      aircraft: makeHotspot(
        'aircraft',
        new THREE.Vector3(0, 8.2, -52),
        new THREE.Vector3(0, 2.8, 4.0),
        7.4,
        Math.PI * 0.42,
        -1.8,
        -5.0,
        airWrap
      ),
      coastal_aa: makeHotspot(
        'coastal_aa',
        new THREE.Vector3(-21.0, 2.2, -54),
        new THREE.Vector3(-5.8, 0.6, 3.2),
        6.6,
        Math.PI * 0.44,
        -2.2,
        -4.2,
        aaWrap
      ),
      beach_defense: makeHotspot(
        'beach_defense',
        new THREE.Vector3(21.0, 2.0, -54),
        new THREE.Vector3(5.8, 0.6, 3.2),
        7.0,
        Math.PI * 0.45,
        -2.3,
        -4.1,
        craftWrap
      ),
    };

    // Anchor local light so the 3 hero models read crisply against any map lighting
    const fillLight = new THREE.DirectionalLight(0xfff1dc, 1.35);
    fillLight.position.set(16, 26, 18);
    this.anchor.add(fillLight);

    this.anchor.visible = false;
    this.world.scene.add(this.anchor);
    this.setMap(initialMap);
    this.setSelectedMode(initialMode, true);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.anchor.visible = active;
    if (active) {
      this.syncCameraNow();
    }
  }

  setLowQuality(isLow: boolean): void {
    this.lowQuality = isLow;
  }

  setMap(mapId: MapId): void {
    const v = MAP_VANTAGES[mapId] ?? MAP_VANTAGES.pearl_harbor;
    this.anchor.position.set(v.x, v.y, v.z);
    this.anchor.rotation.set(0, v.yaw, 0);
    this.syncCameraNow();
  }

  setSelectedMode(mode: GameMode, snap = false): void {
    const next: TitleModeId =
      mode === 'coastal_aa' || mode === 'beach_defense' ? mode : 'aircraft';
    this.selectedMode = next;
    const h = this.hotspots[next];
    this.camStartPos.copy(this.camCurrPos);
    this.camEndPos.copy(h.camOffset);
    this.camLookStart.copy(this.camLookCurr);
    this.camLookEnd.set(
      h.basePos.x * 0.24,
      h.basePos.y * 0.42 - 0.6,
      h.basePos.z
    );
    if (snap || this.reducedMotion) {
      this.camCurrPos.copy(this.camEndPos);
      this.camLookCurr.copy(this.camLookEnd);
      this.camAnimT = 1;
      this.syncCameraNow();
    } else {
      this.camAnimT = 0;
    }
  }

  /** Live-swap the center hero fighter rig when the player picks an aircraft in Settings. */
  setAircraftVariant(id: PlayerAircraftId): void {
    if (id === this.aircraftId) return;
    const air = this.hotspots.aircraft;
    const nextRig = createPlayerAircraftRig(id);
    const oldRig = this.aircraftRig;
    air.modelGroup.remove(oldRig.root);
    disposeObject3D(oldRig.root);
    nextRig.root.scale.setScalar(1.08);
    nextRig.root.rotation.set(0.08, -0.58, -0.14);
    air.modelGroup.add(nextRig.root);
    this.aircraftRig = nextRig;
    this.aircraftId = id;

    // Re-collect independent material instances so selection dimming still applies.
    air.ownedMaterials.length = 0;
    air.baseColors.length = 0;
    const seen = new Set<THREE.Material>();
    nextRig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.material) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) {
        if (mat instanceof THREE.MeshStandardMaterial && !seen.has(mat)) {
          seen.add(mat);
          air.ownedMaterials.push(mat);
          air.baseColors.push(mat.color.clone());
        }
      }
    });
  }

  getAircraftId(): PlayerAircraftId {
    return this.aircraftId;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  pickModeAtClientPos(clientX: number, clientY: number): TitleModeId | null {
    if (!this.active) return null;
    this.ndc.x = (clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    this.ndc.y = -(clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
    if (hits.length === 0) return null;
    const mode = hits[0].object.userData.titleMode as TitleModeId | undefined;
    return mode === 'aircraft' || mode === 'coastal_aa' || mode === 'beach_defense' ? mode : null;
  }

  getScreenPositions(): TitleHotspotScreenPos[] {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const order: TitleModeId[] = ['aircraft', 'coastal_aa', 'beach_defense'];
    return order.map((mode) => {
      const h = this.hotspots[mode];
      this.tmpProj.set(0, h.labelOffsetY, 0);
      h.pivot.localToWorld(this.tmpProj);
      this.tmpProj.project(this.camera);
      const visible = this.tmpProj.z >= -1 && this.tmpProj.z <= 1;
      return {
        mode,
        x: Math.round((this.tmpProj.x * 0.5 + 0.5) * vw),
        y: Math.round((-this.tmpProj.y * 0.5 + 0.5) * vh),
        visible,
      };
    });
  }

  update(dt: number, paused: boolean): void {
    if (!this.active) return;

    if (!paused && !this.reducedMotion) {
      const speedMul = this.lowQuality ? 0.45 : 1.0;
      this.elapsed += dt * speedMul;

      // Subtle living motion on all 3 hero game models
      this.aircraftRig.propeller.rotation.z += 24 * dt * speedMul;
      const air = this.hotspots.aircraft;
      air.pivot.position.y = air.basePos.y + Math.sin(this.elapsed * 0.9) * 0.95;
      air.modelGroup.rotation.z = Math.sin(this.elapsed * 0.55) * 0.08;
      air.modelGroup.rotation.y = Math.sin(this.elapsed * 0.35) * 0.14;

      const aa = this.hotspots.coastal_aa;
      this.aaRig.yawPivot.rotation.y = Math.sin(this.elapsed * 0.42) * 0.55;
      this.aaRig.barrelPivot.rotation.x = 0.42 + Math.sin(this.elapsed * 0.65) * 0.14;
      aa.pivot.position.y = aa.basePos.y;

      const beach = this.hotspots.beach_defense;
      beach.pivot.position.y = beach.basePos.y + Math.sin(this.elapsed * 1.45) * 0.42;
      beach.modelGroup.rotation.z = Math.cos(this.elapsed * 1.15) * 0.05;
      beach.modelGroup.rotation.x = Math.sin(this.elapsed * 0.95) * 0.03;

      // Advance world sky & ocean gently behind the diorama
      this.world.ocean.update(dt * speedMul, this.anchor.position);
      this.world.sky.update(this.anchor.position, dt * speedMul, this.camera.position);
    }

    // Smooth camera dolly toward selected hotspot
    if (this.camAnimT < 1) {
      this.camAnimT = Math.min(1, this.camAnimT + dt / this.camDuration);
      const e = easeOutQuintic(this.camAnimT);
      this.camCurrPos.lerpVectors(this.camStartPos, this.camEndPos, e);
      this.camLookCurr.lerpVectors(this.camLookStart, this.camLookEnd, e);
    }

    // Gentle camera breathing when idle
    const breatheX = !paused && !this.reducedMotion && !this.lowQuality ? Math.sin(this.elapsed * 0.25) * 0.9 : 0;
    const breatheY = !paused && !this.reducedMotion && !this.lowQuality ? Math.cos(this.elapsed * 0.32) * 0.45 : 0;
    this.tmpCamTarget.set(this.camCurrPos.x + breatheX, this.camCurrPos.y + breatheY, this.camCurrPos.z);
    this.anchor.updateMatrixWorld(true);
    this.camera.position.copy(this.tmpCamTarget).applyMatrix4(this.anchor.matrixWorld);
    this.tmpLook.copy(this.camLookCurr).applyMatrix4(this.anchor.matrixWorld);
    this.camera.lookAt(this.tmpLook);

    // Smooth selection ring, scale, and dimming feedback
    const lerpK = 1 - Math.exp(-10 * dt);
    (['aircraft', 'coastal_aa', 'beach_defense'] as TitleModeId[]).forEach((mode) => {
      const h = this.hotspots[mode];
      const isSel = mode === this.selectedMode;
      const targetScale = isSel ? 1.12 : 0.92;
      const targetDim = isSel ? 1.0 : 0.62;
      h.currentScale += (targetScale - h.currentScale) * lerpK;
      h.currentDim += (targetDim - h.currentDim) * lerpK;
      h.pivot.scale.setScalar(h.currentScale);
      h.ringMesh.visible = isSel;
      h.ringMat.opacity = isSel ? 0.85 + Math.sin(this.elapsed * 3.2) * 0.12 : 0;
      for (let i = 0; i < h.ownedMaterials.length; i++) {
        const base = h.baseColors[i];
        h.ownedMaterials[i].color.setRGB(
          base.r * h.currentDim,
          base.g * h.currentDim,
          base.b * h.currentDim
        );
      }
    });
  }

  private syncCameraNow(): void {
    this.anchor.updateMatrixWorld(true);
    this.camera.position.copy(this.camCurrPos).applyMatrix4(this.anchor.matrixWorld);
    this.tmpLook.copy(this.camLookCurr).applyMatrix4(this.anchor.matrixWorld);
    this.camera.lookAt(this.tmpLook);
  }

  dispose(): void {
    this.world.scene.remove(this.anchor);
    this.hitGeo.dispose();
    this.hitMat.dispose();
    this.craftGeo.dispose();
    this.craftMat.dispose();
    disposeObject3D(this.anchor);
  }
}
