import * as THREE from 'three';
import {
  addAABatteryBase,
  addAAGunHead,
  addBarracks,
  addBunker,
  addControlTower,
  addDockCrane,
  addFighterRevetment,
  addHangar,
  addMooredCargoShip,
  addMooredDestroyer,
  addMooredOiler,
  addOilTank,
  addParkedFighter,
  addPier,
  addPipelineSegment,
  addRadarTowerBase,
  addShipwreck,
  addTankBundWall,
  addWarehouse,
  buildRadarDishGeometry,
  clamp,
  createRng,
  createRunwayTexture,
  GeomBuilder,
  makeTransform,
  mix,
  norm3,
  smoothstep,
  type GroundCollider,
  type RGB,
} from './Fortifications';

export const MIDWAY_MAP_HALF = 1650;
export const MIDWAY_BATHY_HALF = 1760;

export const MIDWAY_LANDMARKS = {
  // rwyYaw = -0.50 aligns local -Z along NE-SW matching photo-4.jpg Eastern Island
  easternIsland: { x: -1030, z: -285, rwyYaw: -0.50, elev: 5.2 },
  sandIsland: { x: -980, z: 430, rwyYaw: Math.PI * 0.5, elev: 5.6 },
  blackReef: { x: -590, z: -830 },
  centralShoal: { x: -130, z: -235, radius: 295 },
  radarEast: { x: -875, z: -495, elev: 8.5 },
  radarSand: { x: -740, z: 285, elev: 8.8 },
  carrierZone: { x: 760, z: -610 },
} as const;

// 7 emergent razor-steep volcanic basalt reef islets (Black Reef hazard cluster)
const BLACK_REEF_ISLETS: readonly [number, number, number, number][] = [
  [-660, -810, 48, 34],
  [-595, -865, 54, 42],
  [-525, -815, 46, 36],
  [-635, -755, 40, 28],
  [-555, -760, 38, 26],
  [-695, -875, 42, 30],
  [-485, -870, 40, 29],
];

// 2 tiny emergent white-sand cays inside the central turquoise shoal
const CENTRAL_CAYS: readonly [number, number, number, number][] = [
  [-158, -262, 34, 2.8],
  [-86, -188, 28, 2.4],
];

// Submerged western & southern barrier reef arc polyline [x0, z0, x1, z1, halfWidth]
const BARRIER_REEF_SEGS: readonly [number, number, number, number, number][] = [
  [-1370, -610, -1450, 50, 115],
  [-1450, 50, -1350, 730, 115],
  [-1350, 730, -810, 870, 110],
];

// 4 shoal shipwreck hazards (matches photo-4.jpg)
const WRECK_SITES: readonly [number, number, number, number, number][] = [
  [-435, -330, 0.78, 1.35, 0.42],
  [-235, 35, -0.52, 1.25, -0.38],
  [-45, 225, 1.15, 1.30, 0.36],
  [295, -540, -0.85, 1.28, -0.40],
];

// Friendly supply convoy anchored in navigable lagoon east of Sand Island (2 cargo + 1 oiler + 1 DD escort)
export const MIDWAY_SUPPLY_CONVOY: readonly {
  kind: 'cargo' | 'oiler' | 'destroyer';
  x: number;
  z: number;
  yaw: number;
  len: number;
  beam: number;
}[] = [
  { kind: 'cargo', x: -475, z: 590, yaw: 0.24, len: 94, beam: 13.8 },
  { kind: 'cargo', x: -420, z: 445, yaw: 0.24, len: 92, beam: 13.5 },
  { kind: 'oiler', x: -365, z: 300, yaw: 0.28, len: 88, beam: 13.2 },
  { kind: 'destroyer', x: -545, z: 365, yaw: 0.22, len: 82, beam: 10.0 },
];

// 10 coastal AA battery sites (7 on Sand Island + 3 on Eastern Island, matching photo-4.jpg)
const AA_SITES: readonly [number, number][] = [
  // Sand Island (7 batteries)
  [-1235, 325],
  [-1100, 275],
  [-935, 265],
  [-752, 412],
  [-740, 520],
  [-980, 590],
  [-1205, 560],
  // Eastern Island (3 batteries)
  [-1175, -135],
  [-1085, -345],
  [-950, -390],
];

function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm2(x: number, y: number, oct = 4): number {
  let s = 0, a = 0.5, f = 1, norm = 0, cx = x, cy = y;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise2(cx * f, cy * f);
    norm += a;
    const nx = cx * 0.8 - cy * 0.6;
    const ny = cx * 0.6 + cy * 0.8;
    cx = nx + 13.7;
    cy = ny + 7.1;
    f *= 2.04;
    a *= 0.5;
  }
  return s / (norm || 1);
}

function ridged2(x: number, y: number, oct = 3): number {
  let s = 0, a = 0.5, f = 1, norm = 0, cx = x, cy = y;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise2(cx * f, cy * f) * 2 - 1);
    s += a * n * n;
    norm += a;
    const nx = cx * 0.8 - cy * 0.6;
    const ny = cx * 0.6 + cy * 0.8;
    cx = nx + 5.2;
    cy = ny + 9.4;
    f *= 2.07;
    a *= 0.5;
  }
  return s / (norm || 1);
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz || 1;
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

/** Inverse rotation aligned strictly with Fortifications.ts makeTransform */
function toLocalXZ(px: number, pz: number, cx: number, cz: number, yaw: number): [number, number] {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}

function roundedRectSDF(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  yaw: number,
  hw: number,
  hl: number,
  rCorner: number
): number {
  const [lx, lz] = toLocalXZ(px, pz, cx, cz, yaw);
  const qx = Math.abs(lx) - (hw - rCorner);
  const qz = Math.abs(lz) - (hl - rCorner);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - rCorner;
}

function rectSDF(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  yaw: number,
  hw: number,
  hl: number
): number {
  const [lx, lz] = toLocalXZ(px, pz, cx, cz, yaw);
  const qx = Math.abs(lx) - hw;
  const qz = Math.abs(lz) - hl;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

/**
 * Shared exact world-space heightfield + coastline + reef SDF for Midway Atoll.
 * - coastD < 0 => emergent dry land / reef rock (h > 0)
 * - coastD > 0 => navigable ocean/lagoon water
 * - reefSdf    => drives Ocean.ts turquoise shallow sandbars, coral bommies & surf breakers
 */
export function evalMidway(x: number, z: number): { h: number; coastD: number; reefSdf: number } {
  if (Math.abs(x) > 1680 || Math.abs(z) > 1680) {
    return { h: -12, coastD: 260, reefSdf: 260 };
  }

  const shoreWarp = (fbm2(x * 0.0042 + 4.1, z * 0.0042 - 1.8, 3) - 0.5) * 44;
  const microNoise = fbm2(x * 0.011 + 2.3, z * 0.011 + 6.7, 3);
  const ridgeNoise = ridged2(x * 0.019 + 1.1, z * 0.019 - 3.4, 3);

  // 1) Sand Island (SW coral island with E-W runway + north base/fuel plateau + western dunes)
  const sandSdfRaw = roundedRectSDF(x, z, MIDWAY_LANDMARKS.sandIsland.x, MIDWAY_LANDMARKS.sandIsland.z, 0, 320, 215, 78);
  const sandD = sandSdfRaw + shoreWarp * 0.85;
  let sandH = -12;
  if (sandD < 24) {
    const inside = -sandD;
    const beach = smoothstep(-2, 22, inside);
    const duneWeight = smoothstep(-60, -240, x - MIDWAY_LANDMARKS.sandIsland.x) * 0.72 +
      smoothstep(20, 145, Math.abs(z - (MIDWAY_LANDMARKS.sandIsland.z + 25))) * 0.38;
    const dune = duneWeight * smoothstep(26, 85, inside) * (4.5 + microNoise * 9.5 + ridgeNoise * 3.8);
    sandH = mix(-6.5, MIDWAY_LANDMARKS.sandIsland.elev + dune, beach);
  }

  // 2) Eastern Island (tapered NE-SW coral airfield island across 250m lagoon channel)
  const [elx, elz] = toLocalXZ(x, z, MIDWAY_LANDMARKS.easternIsland.x, MIDWAY_LANDMARKS.easternIsland.z, MIDWAY_LANDMARKS.easternIsland.rwyYaw);
  // Taper width from 182m at SW base (lz > 0) to 92m at NE radar tip (lz < 0)
  const taperT = clamp((elz + 285) / 570, 0, 1);
  const effHw = mix(92, 182, taperT);
  const qex = Math.abs(elx) - (effHw - 54);
  const qez = Math.abs(elz) - (285 - 54);
  const eastD = (Math.hypot(Math.max(qex, 0), Math.max(qez, 0)) + Math.min(Math.max(qex, qez), 0) - 54) + shoreWarp * 0.72;
  let eastH = -12;
  if (eastD < 24) {
    const inside = -eastD;
    const beach = smoothstep(-2, 20, inside);
    const scrub = smoothstep(24, 72, inside) * (1.2 + microNoise * 6.8 + ridgeNoise * 2.2);
    eastH = mix(-6.5, MIDWAY_LANDMARKS.easternIsland.elev + scrub, beach);
  }

  // 3) Black Reef emergent razor-steep volcanic basalt cluster
  let reefRockD = 9999;
  let reefRockH = -12;
  for (let i = 0; i < BLACK_REEF_ISLETS.length; i++) {
    const [ix, iz, rad, peak] = BLACK_REEF_ISLETS[i];
    const dx = x - ix;
    const dz = z - iz;
    if (Math.abs(dx) > rad + 45 || Math.abs(dz) > rad + 45) continue;
    const d = Math.hypot(dx, dz) - rad + (ridgeNoise - 0.5) * 16;
    if (d < reefRockD) reefRockD = d;
    if (d < 18) {
      const f = clamp(1 - (d + rad * 0.08) / (rad * 1.15), 0, 1);
      const sharp = Math.pow(f, 0.72);
      const hRock = mix(-7, peak * sharp * (0.72 + ridgeNoise * 0.56), smoothstep(-4, 14, -d));
      if (hRock > reefRockH) reefRockH = hRock;
    }
  }

  // 4) Two small emergent white-sand cays in Central Shoal
  let cayD = 9999;
  let cayH = -12;
  for (let i = 0; i < CENTRAL_CAYS.length; i++) {
    const [cx, cz, rad, peak] = CENTRAL_CAYS[i];
    const d = Math.hypot(x - cx, z - cz) - rad + shoreWarp * 0.25;
    if (d < cayD) cayD = d;
    if (d < 14) {
      const hCay = mix(-4.5, peak * (0.85 + microNoise * 0.3), smoothstep(-2, 12, -d));
      if (hCay > cayH) cayH = hCay;
    }
  }

  let coastD = Math.min(sandD, eastD, reefRockD, cayD);
  let h = Math.max(sandH, eastH, reefRockH, cayH);

  // Flatten runways, base aprons, and radar pads smoothly
  const sandRwyD = rectSDF(x, z, MIDWAY_LANDMARKS.sandIsland.x, MIDWAY_LANDMARKS.sandIsland.z + 35, MIDWAY_LANDMARKS.sandIsland.rwyYaw, 52, 275);
  const sandApronD = rectSDF(x, z, MIDWAY_LANDMARKS.sandIsland.x - 10, MIDWAY_LANDMARKS.sandIsland.z - 55, 0, 225, 108);
  const sandFlat = 1 - smoothstep(0, 38, Math.min(sandRwyD, sandApronD));
  if (sandFlat > 0) h = mix(h, MIDWAY_LANDMARKS.sandIsland.elev, sandFlat);

  const eastRwyD = rectSDF(x, z, MIDWAY_LANDMARKS.easternIsland.x, MIDWAY_LANDMARKS.easternIsland.z + 10, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 48, 250);
  const eastApronD = rectSDF(x, z, MIDWAY_LANDMARKS.easternIsland.x + 15, MIDWAY_LANDMARKS.easternIsland.z + 15, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 105, 155);
  const eastFlat = 1 - smoothstep(0, 36, Math.min(eastRwyD, eastApronD));
  if (eastFlat > 0) h = mix(h, MIDWAY_LANDMARKS.easternIsland.elev, eastFlat);

  const rEastD = Math.hypot(x - MIDWAY_LANDMARKS.radarEast.x, z - MIDWAY_LANDMARKS.radarEast.z);
  if (rEastD < 52) {
    h = mix(h, MIDWAY_LANDMARKS.radarEast.elev, 1 - smoothstep(22, 50, rEastD));
    coastD = Math.min(coastD, rEastD - 34);
  }
  const rSandD = Math.hypot(x - MIDWAY_LANDMARKS.radarSand.x, z - MIDWAY_LANDMARKS.radarSand.z);
  if (rSandD < 52) {
    h = mix(h, MIDWAY_LANDMARKS.radarSand.elev, 1 - smoothstep(22, 50, rSandD));
    coastD = Math.min(coastD, rSandD - 34);
  }

  // Submerged reefSdf for Ocean.ts turquoise shallow sandbars & outer surf breakers (clamped >= 12 so no dry-land swash)
  const shoalWarp = (fbm2(x * 0.008 - 2.1, z * 0.008 + 5.4, 3) - 0.5) * 70;
  const shoalDist = Math.hypot(x - MIDWAY_LANDMARKS.centralShoal.x, z - MIDWAY_LANDMARKS.centralShoal.z) + shoalWarp;
  const shoalSubmerged = shoalDist < MIDWAY_LANDMARKS.centralShoal.radius + 95
    ? Math.max(12.5, (shoalDist - MIDWAY_LANDMARKS.centralShoal.radius) * 0.85 + 24 + (microNoise - 0.5) * 18)
    : 260;

  let barrierD = 9999;
  for (let i = 0; i < BARRIER_REEF_SEGS.length; i++) {
    const [ax, az, bx, bz, hw] = BARRIER_REEF_SEGS[i];
    const d = distToSegment(x, z, ax, az, bx, bz) - hw + shoalWarp * 0.5;
    if (d < barrierD) barrierD = d;
  }
  const barrierSubmerged = barrierD < 140 ? Math.max(16.0, barrierD * 0.9 + 28) : 260;

  const reefSdf = Math.min(coastD, shoalSubmerged, barrierSubmerged);

  return { h, coastD, reefSdf };
}

export function sampleMidwayHeight(x: number, z: number): number {
  return evalMidway(x, z).h;
}

/**
 * Bakes global 512×512 RGBA bathymetry DataTexture for Midway Atoll:
 * R = normalized reef/coast signed distance [-120..+240]
 * G = submerged coral bommie density
 * B = outer barrier-reef & Black Reef breakers
 * A = sheltered western/central atoll lagoon calm mask
 */
export function bakeMidwayBathy(): THREE.DataTexture {
  const S = 512;
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++) {
    const z = ((py + 0.5) / S - 0.5) * 2 * MIDWAY_BATHY_HALF;
    for (let px = 0; px < S; px++) {
      const x = ((px + 0.5) / S - 0.5) * 2 * MIDWAY_BATHY_HALF;
      const { coastD, reefSdf } = evalMidway(x, z);
      const r = Math.round(clamp((reefSdf + 120) / 360, 0, 1) * 255);
      const coral =
        fbm2(x * 0.016 + 4.3, z * 0.016 + 1.9, 3) * 0.65 +
        fbm2(x * 0.048 - 2.1, z * 0.048 + 7.2, 2) * 0.35;
      const g = Math.round(clamp(coral, 0, 1) * 255);

      // Calm inner lagoon pocket enveloping Eastern, Sand Island, Supply Convoy & Central Shoal
      const lagoonDist = Math.hypot((x + 680) * 0.85, (z - 80) * 0.72);
      const lagoonCalm = 1 - smoothstep(560, 920, lagoonDist);

      // Outer barrier reef surf breakers + fierce white surf around Black Reef spires
      let barrierLine = 9999;
      for (let i = 0; i < BARRIER_REEF_SEGS.length; i++) {
        const [ax, az, bx, bz, hw] = BARRIER_REEF_SEGS[i];
        const d = Math.abs(distToSegment(x, z, ax, az, bx, bz) - hw * 0.85);
        if (d < barrierLine) barrierLine = d;
      }
      const outerBreaker = Math.exp(-Math.pow((barrierLine - 12 + (coral - 0.5) * 24) / 22, 2));
      const blackReefDist = Math.hypot(x - MIDWAY_LANDMARKS.blackReef.x, z - MIDWAY_LANDMARKS.blackReef.z);
      const blackSurf = (1 - smoothstep(90, 220, blackReefDist)) * Math.exp(-Math.pow((coastD - 22) / 18, 2));
      const b = Math.round(clamp(Math.max(outerBreaker * 0.92, blackSurf), 0, 1) * 255);
      const a = Math.round(clamp(lagoonCalm, 0, 1) * 255);

      const o = (py * S + px) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Playable Midway Atoll Dual-Island 3D Scene (strictly 4 Draw Calls total):
 * 1) terrainMesh (N=148 culled heightfield + 96 scrub canopies + 54 palms + 44 basalt crags/boulders)
 * 2) runwaysMesh (Sand Island E-W & Eastern Island NE-SW runways + concrete aprons w/ polygonOffset)
 * 3) propsMesh (dual airfields, 4 bunded oil tanks, 2 piers + crane, 10 AA batteries, 4 bunkers, 2 radar bases, 4-ship supply convoy, 4 wrecks)
 * 4) radarDishesMesh (InstancedMesh rotating both SCR-270 dipole arrays)
 */
export class MidwayScene {
  readonly group = new THREE.Group();
  readonly colliders: GroundCollider[] = [];
  readonly aaPositions: [number, number, number][] = [];

  private readonly terrainMesh: THREE.Mesh;
  private readonly runwaysMesh: THREE.Mesh;
  private readonly propsMesh: THREE.Mesh;
  private readonly radarDishesMesh: THREE.InstancedMesh;
  private readonly runwayTex: THREE.CanvasTexture;
  private readonly runwayMat: THREE.MeshStandardMaterial;

  private readonly radarStates: { x: number; y: number; z: number; yaw: number }[];
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  constructor(islandMaterial: THREE.ShaderMaterial) {
    this.radarStates = [
      {
        x: MIDWAY_LANDMARKS.radarEast.x,
        y: MIDWAY_LANDMARKS.radarEast.elev + 31.0,
        z: MIDWAY_LANDMARKS.radarEast.z,
        yaw: 0.4,
      },
      {
        x: MIDWAY_LANDMARKS.radarSand.x,
        y: MIDWAY_LANDMARKS.radarSand.elev + 31.0,
        z: MIDWAY_LANDMARKS.radarSand.z,
        yaw: 2.1,
      },
    ];

    this.terrainMesh = new THREE.Mesh(this.buildTerrainGeometry(), islandMaterial);
    this.terrainMesh.frustumCulled = false;

    this.runwayTex = createRunwayTexture();
    this.runwayMat = new THREE.MeshStandardMaterial({
      map: this.runwayTex,
      roughness: 0.86,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.runwaysMesh = new THREE.Mesh(this.buildRunwaysGeometry(), this.runwayMat);
    this.runwaysMesh.frustumCulled = false;

    this.propsMesh = new THREE.Mesh(this.buildPropsGeometry(), islandMaterial);
    this.propsMesh.frustumCulled = false;

    this.radarDishesMesh = new THREE.InstancedMesh(buildRadarDishGeometry(1.2), islandMaterial, 2);
    this.radarDishesMesh.frustumCulled = false;
    this.syncRadarInstances();

    this.group.add(this.terrainMesh);
    this.group.add(this.runwaysMesh);
    this.group.add(this.propsMesh);
    this.group.add(this.radarDishesMesh);
  }

  private syncRadarInstances(): void {
    for (let i = 0; i < this.radarStates.length; i++) {
      const r = this.radarStates[i];
      this.tmpPos.set(r.x, r.y, r.z);
      this.tmpQuat.setFromAxisAngle(this.upAxis, r.yaw);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.radarDishesMesh.setMatrixAt(i, this.tmpMat);
    }
    this.radarDishesMesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    this.radarStates[0].yaw += dt * 0.88;
    this.radarStates[1].yaw -= dt * 0.72;
    this.syncRadarInstances();
  }

  checkStructureCollision(pos: THREE.Vector3, radius: number): { x: number; z: number; radius: number; height: number } | null {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (pos.y > c.baseY + c.height + radius) continue;
      if (pos.y < c.baseY - radius) continue;
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const rr = c.radius + radius;
      if (dx * dx + dz * dz <= rr * rr) {
        return { x: c.x, z: c.z, radius: c.radius, height: c.height };
      }
    }
    return null;
  }

  private buildTerrainGeometry(): THREE.BufferGeometry {
    const N = 148;
    const span = MIDWAY_MAP_HALF * 2;
    const step = span / N;
    const eps = 5.0;
    const gridH = new Float32Array((N + 1) * (N + 1));
    const gridCD = new Float32Array((N + 1) * (N + 1));
    const vIdx = new Int32Array((N + 1) * (N + 1)).fill(-1);

    for (let gz = 0; gz <= N; gz++) {
      const wz = -MIDWAY_MAP_HALF + gz * step;
      for (let gx = 0; gx <= N; gx++) {
        const wx = -MIDWAY_MAP_HALF + gx * step;
        const { h, coastD } = evalMidway(wx, wz);
        const k = gz * (N + 1) + gx;
        gridH[k] = h;
        gridCD[k] = coastD;
      }
    }

    const sampleH = (x: number, z: number): number => evalMidway(x, z).h;
    const sampleSlope = (x: number, z: number): number => {
      const hx = sampleH(x + eps, z) - sampleH(x - eps, z);
      const hz = sampleH(x, z + eps) - sampleH(x, z - eps);
      const n = norm3([-hx, 2 * eps, -hz]);
      return 1 - Math.max(0, n[1]);
    };

    const gb = new GeomBuilder(false);
    const ensureVert = (gx: number, gz: number): number => {
      const k = gz * (N + 1) + gx;
      if (vIdx[k] >= 0) return vIdx[k];
      const wx = -MIDWAY_MAP_HALF + gx * step;
      const wz = -MIDWAY_MAP_HALF + gz * step;
      const h = gridH[k];
      const hx = sampleH(wx + eps, wz) - sampleH(wx - eps, wz);
      const hz = sampleH(wx, wz + eps) - sampleH(wx, wz - eps);
      const n = norm3([-hx, 2 * eps, -hz]);
      const slope = 1 - Math.max(0, n[1]);
      const patch = fbm2(wx * 0.015 + 1.2, wz * 0.015 - 2.4, 3);
      const inBlackReef = Math.hypot(wx - MIDWAY_LANDMARKS.blackReef.x, wz - MIDWAY_LANDMARKS.blackReef.z) < 230;

      let rgb: RGB;
      if (inBlackReef && h > 0.3) {
        // Dark jagged volcanic basalt sea-stacks with wet lower rim & sparse lichen crest
        const wetT = smoothstep(0.0, 4.5, h);
        const crestT = smoothstep(16, 36, h) * smoothstep(0.55, 0.2, slope);
        rgb = [
          mix(mix(0.14, 0.24, wetT), 0.30, crestT * 0.45),
          mix(mix(0.14, 0.23, wetT), 0.31, crestT * 0.45),
          mix(mix(0.16, 0.22, wetT), 0.24, crestT * 0.45),
        ];
      } else if (h < 2.4) {
        // Bright bleached Midway coral sand beach
        const t = smoothstep(-0.6, 2.4, h);
        rgb = [mix(0.76, 0.88, t), mix(0.72, 0.84, t), mix(0.56, 0.69, t)];
      } else if (h < 5.9 && slope < 0.14) {
        // Airfield & coastal dry coral scrub flat
        const gMix = clamp(patch * 1.15, 0, 1);
        rgb = [mix(0.64, 0.35, gMix), mix(0.62, 0.49, gMix), mix(0.45, 0.24, gMix)];
      } else if (slope > 0.26) {
        // Steep coral limestone / basalt bluff
        rgb = [mix(0.40, 0.50, patch), mix(0.36, 0.44, patch), mix(0.31, 0.35, patch)];
      } else {
        // Coastal ironwood & naupaka scrub greenery
        const t = smoothstep(5.5, 16, h);
        rgb = [mix(0.24, 0.19, t) + patch * 0.05, mix(0.44, 0.38, t) + patch * 0.06, mix(0.18, 0.14, t)];
      }

      const id = gb.vert(wx, h, wz, n[0], n[1], n[2], rgb, 0);
      vIdx[k] = id;
      return id;
    };

    for (let gz = 0; gz < N; gz++) {
      for (let gx = 0; gx < N; gx++) {
        const k00 = gz * (N + 1) + gx;
        const k10 = k00 + 1;
        const k01 = k00 + (N + 1);
        const k11 = k01 + 1;
        if (
          gridH[k00] <= -2.0 &&
          gridH[k10] <= -2.0 &&
          gridH[k01] <= -2.0 &&
          gridH[k11] <= -2.0 &&
          gridCD[k00] > 26 &&
          gridCD[k10] > 26 &&
          gridCD[k01] > 26 &&
          gridCD[k11] > 26
        ) {
          continue;
        }
        const a = ensureVert(gx, gz);
        const b = ensureVert(gx + 1, gz);
        const c = ensureVert(gx + 1, gz + 1);
        const d = ensureVert(gx, gz + 1);
        // Outward +Y CCW winding
        gb.tri(a, d, c);
        gb.tri(a, c, b);
      }
    }

    const rng = createRng(19420604);

    // 96 coastal ironwood / scrub canopy mounds (aKind = 2)
    const addCanopy = (cx: number, cy: number, cz: number, rad: number, h: number, cRGB: RGB): void => {
      const seg = 6;
      const top = gb.vert(cx, cy + h, cz, 0, 1, 0, [Math.min(1, cRGB[0] * 1.15), Math.min(1, cRGB[1] * 1.12), cRGB[2]], 2);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const j = 0.85 + rng() * 0.30;
        mid.push(gb.vert(cx + ca * rad * 0.88 * j, cy + h * 0.48, cz + sa * rad * 0.88 * j, ca * 0.8, 0.58, sa * 0.8, cRGB, 2));
        bot.push(gb.vert(cx + ca * rad * 0.96 * j, cy - 1.2, cz + sa * rad * 0.96 * j, ca * 0.95, 0.12, sa * 0.95, [cRGB[0] * 0.65, cRGB[1] * 0.68, cRGB[2] * 0.65], 2));
      }
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        gb.outTri(top, mid[i], mid[j], cx, cy, cz);
        gb.outTri(mid[i], bot[i], bot[j], cx, cy, cz);
        gb.outTri(mid[i], bot[j], mid[j], cx, cy, cz);
      }
    };

    const isNearRunwayOrPad = (x: number, z: number): boolean => {
      if (rectSDF(x, z, MIDWAY_LANDMARKS.sandIsland.x, MIDWAY_LANDMARKS.sandIsland.z + 35, MIDWAY_LANDMARKS.sandIsland.rwyYaw, 55, 290) < 0) return true;
      if (rectSDF(x, z, MIDWAY_LANDMARKS.sandIsland.x - 10, MIDWAY_LANDMARKS.sandIsland.z - 55, 0, 210, 96) < 0) return true;
      if (rectSDF(x, z, MIDWAY_LANDMARKS.easternIsland.x, MIDWAY_LANDMARKS.easternIsland.z + 10, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 50, 265) < 0) return true;
      if (rectSDF(x, z, MIDWAY_LANDMARKS.easternIsland.x + 15, MIDWAY_LANDMARKS.easternIsland.z + 15, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 96, 130) < 0) return true;
      if (Math.hypot(x - MIDWAY_LANDMARKS.radarEast.x, z - MIDWAY_LANDMARKS.radarEast.z) < 38) return true;
      if (Math.hypot(x - MIDWAY_LANDMARKS.radarSand.x, z - MIDWAY_LANDMARKS.radarSand.z) < 38) return true;
      return false;
    };

    let canopyCount = 0;
    for (let att = 0; att < 1100 && canopyCount < 96; att++) {
      const onSand = att % 3 !== 0;
      const x = onSand
        ? MIDWAY_LANDMARKS.sandIsland.x + (rng() - 0.5) * 600
        : MIDWAY_LANDMARKS.easternIsland.x + (rng() - 0.5) * 440;
      const z = onSand
        ? MIDWAY_LANDMARKS.sandIsland.z + (rng() - 0.5) * 400
        : MIDWAY_LANDMARKS.easternIsland.z + (rng() - 0.5) * 520;
      const { h, coastD } = evalMidway(x, z);
      if (coastD > -14 || h < 3.6 || h > 18) continue;
      if (isNearRunwayOrPad(x, z)) continue;
      const col: RGB = rng() > 0.45 ? [0.16, 0.42, 0.16] : [0.22, 0.49, 0.18];
      addCanopy(x, h, z, 8 + rng() * 9, 6.5 + rng() * 5.5, col);
      canopyCount++;
    }

    // 54 curved coastal coconut palms along Sand Island, Eastern Island & Central Cays (aKind = 1 fronds)
    const addPalm = (bx: number, by: number, bz: number, h: number, lx: number, lz: number): void => {
      const lean = 0.22 + rng() * 0.26;
      const midX = bx + lx * h * lean * 0.45;
      const midY = by + h * 0.52;
      const midZ = bz + lz * h * lean * 0.45;
      const topX = bx + lx * h * lean;
      const topY = by + h;
      const topZ = bz + lz * h * lean;
      const segs = 4;

      const addTrunk = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, rgb: RGB): void => {
        const ring0: number[] = [];
        const ring1: number[] = [];
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          ring0.push(gb.vert(x0 + ca * r0, y0, z0 + sa * r0, ca, 0.2, sa, rgb, 0));
          ring1.push(gb.vert(x1 + ca * r1, y1, z1 + sa * r1, ca, 0.2, sa, rgb, 0));
        }
        const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % segs;
          gb.outTri(ring0[i], ring0[j], ring1[j], mx, my, mz);
          gb.outTri(ring0[i], ring1[j], ring1[i], mx, my, mz);
        }
      };
      addTrunk(bx, by - 1.2, bz, midX, midY, midZ, 0.68, 0.48, [0.42, 0.32, 0.21]);
      addTrunk(midX, midY, midZ, topX, topY, topZ, 0.48, 0.30, [0.49, 0.38, 0.26]);

      const fLen = h * 0.56;
      const baseYaw = rng() * Math.PI * 2;
      for (let f = 0; f < 5; f++) {
        const a = baseYaw + (f / 5) * Math.PI * 2 + (rng() - 0.5) * 0.22;
        const dx = Math.cos(a), dz = Math.sin(a);
        const sx = -dz, sz = dx;
        const leafCol: RGB = f % 2 === 0 ? [0.19, 0.49, 0.15] : [0.29, 0.58, 0.19];
        const tipCol: RGB = [0.35, 0.64, 0.22];
        const pMx = topX + dx * fLen * 0.56;
        const pMy = topY + fLen * (0.16 + (f % 3) * 0.08);
        const pMz = topZ + dz * fLen * 0.56;
        const v0 = gb.vert(topX, topY, topZ, 0, 1, 0, leafCol, 1);
        const vML = gb.vert(pMx + sx * 1.55, pMy, pMz + sz * 1.55, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vMR = gb.vert(pMx - sx * 1.55, pMy, pMz - sz * 1.55, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vTip = gb.vert(topX + dx * fLen, topY - fLen * 0.26, topZ + dz * fLen, dx * 0.5, 0.4, dz * 0.5, tipCol, 1);
        gb.tri(v0, vML, vMR);
        gb.tri(v0, vMR, vML);
        gb.tri(vML, vTip, vMR);
        gb.tri(vML, vMR, vTip);
      }
    };

    let palms = 0;
    for (let i = 0; i < 6; i++) {
      const cay = CENTRAL_CAYS[i % CENTRAL_CAYS.length];
      const a = rng() * Math.PI * 2;
      const px = cay[0] + Math.cos(a) * (8 + rng() * 14);
      const pz = cay[1] + Math.sin(a) * (8 + rng() * 14);
      addPalm(px, Math.max(1.2, sampleH(px, pz)), pz, 12 + rng() * 6, Math.cos(a), Math.sin(a));
      palms++;
    }
    for (let att = 0; att < 900 && palms < 54; att++) {
      const onSand = att % 2 === 0;
      const x = onSand
        ? MIDWAY_LANDMARKS.sandIsland.x + (rng() - 0.5) * 630
        : MIDWAY_LANDMARKS.easternIsland.x + (rng() - 0.5) * 460;
      const z = onSand
        ? MIDWAY_LANDMARKS.sandIsland.z + (rng() - 0.5) * 430
        : MIDWAY_LANDMARKS.easternIsland.z + (rng() - 0.5) * 540;
      const { h, coastD } = evalMidway(x, z);
      if (coastD > -6 || coastD < -46 || h < 1.8 || h > 10) continue;
      if (isNearRunwayOrPad(x, z)) continue;
      const outA = Math.atan2(z - (onSand ? MIDWAY_LANDMARKS.sandIsland.z : MIDWAY_LANDMARKS.easternIsland.z), x - (onSand ? MIDWAY_LANDMARKS.sandIsland.x : MIDWAY_LANDMARKS.easternIsland.x));
      addPalm(x, h, z, 14 + rng() * 8, Math.cos(outA), Math.sin(outA));
      palms++;
    }

    // 44 jagged basalt rock crags (28 tall sea-stack spires in Black Reef + 16 coastal reef boulders)
    const addRockCrag = (bx: number, by: number, bz: number, s: number, hScale: number): void => {
      const top = gb.vert(bx + (rng() - 0.5) * s * 0.25, by + s * hScale, bz + (rng() - 0.5) * s * 0.25, 0, 1, 0, [0.28, 0.26, 0.25], 0);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + (rng() - 0.5) * 0.3;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.72 + rng() * 0.48;
        mid.push(gb.vert(bx + ca * s * 0.65 * j, by + s * hScale * 0.52, bz + sa * s * 0.65 * j, ca * 0.72, 0.58, sa * 0.72, [0.19, 0.18, 0.18], 0));
        bot.push(gb.vert(bx + ca * s * j, by - 5.5, bz + sa * s * j, ca, 0.1, sa, [0.13, 0.13, 0.14], 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, mid[k], mid[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[k], bot[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[j], mid[j], bx, by - 2, bz);
      }
    };

    // 28 tall spires across Black Reef hazard cluster
    for (let i = 0; i < 28; i++) {
      const islet = BLACK_REEF_ISLETS[i % BLACK_REEF_ISLETS.length];
      const a = rng() * Math.PI * 2;
      const dist = rng() * islet[2] * 1.15;
      const bx = islet[0] + Math.cos(a) * dist;
      const bz = islet[1] + Math.sin(a) * dist;
      const by = Math.max(-1.0, sampleH(bx, bz));
      addRockCrag(bx, by, bz, 8 + rng() * 14, 1.35 + rng() * 0.95);
    }

    // 16 coastal reef boulders around barrier arc & shoal rim
    for (let i = 0; i < 16; i++) {
      const seg = BARRIER_REEF_SEGS[i % BARRIER_REEF_SEGS.length];
      const t = rng();
      const bx = mix(seg[0], seg[2], t) + (rng() - 0.5) * 80;
      const bz = mix(seg[1], seg[3], t) + (rng() - 0.5) * 80;
      addRockCrag(bx, -0.5, bz, 8 + rng() * 12, 0.55 + rng() * 0.35);
    }

    // Ensure slope helper isn't tree-shaken as unused if referenced
    void sampleSlope;

    return gb.toBufferGeometry();
  }

  private buildRunwaysGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(true);
    const addStrip = (cx: number, y: number, cz: number, yaw: number, w: number, l: number): void => {
      const xf = makeTransform(cx, y, cz, yaw);
      const hw = w * 0.5;
      const hl = l * 0.5;
      gb.addQuadUv(
        xf(-hw, 0, -hl),
        xf(-hw, 0, hl),
        xf(hw, 0, hl),
        xf(hw, 0, -hl),
        [1, 1, 1],
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0]
      );
      gb.addBoxXf(xf, 0, -0.35, 0, w + 4, 0.65, l + 4, [0.55, 0.54, 0.50], 3);
    };
    const addApron = (cx: number, y: number, cz: number, yaw: number, w: number, l: number): void => {
      const xf = makeTransform(cx, y, cz, yaw);
      gb.addBoxXf(xf, 0, -0.25, 0, w, 0.65, l, [0.52, 0.51, 0.47], 3);
    };

    // Sand Island E-W main runway + base/fuel aprons
    const sy = MIDWAY_LANDMARKS.sandIsland.elev;
    addStrip(MIDWAY_LANDMARKS.sandIsland.x, sy + 0.55, MIDWAY_LANDMARKS.sandIsland.z + 35, MIDWAY_LANDMARKS.sandIsland.rwyYaw, 52, 520);
    addApron(-990, sy + 0.28, 375, 0, 320, 108);
    addApron(-840, sy + 0.28, 345, 0, 118, 92);

    // Eastern Island NE-SW main runway + cross taxiway/apron
    const ey = MIDWAY_LANDMARKS.easternIsland.elev;
    addStrip(MIDWAY_LANDMARKS.easternIsland.x, ey + 0.55, MIDWAY_LANDMARKS.easternIsland.z + 10, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 48, 470);
    addApron(-990, ey + 0.28, -265, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 112, 165);
    addApron(-1080, ey + 0.28, -245, MIDWAY_LANDMARKS.easternIsland.rwyYaw + Math.PI * 0.5, 42, 160);

    return gb.toBufferGeometry();
  }

  private buildPropsGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const pushCol = (x: number, baseY: number, z: number, radius: number, height: number): void => {
      this.colliders.push({ x, baseY, z, radius, height });
    };

    // ===== ② Sand Island Base =====
    const sy = MIDWAY_LANDMARKS.sandIsland.elev;
    addControlTower(gb, -985, sy, 395, 0, 1.1);
    pushCol(-985, sy, 395, 8.5, 36);
    addHangar(gb, -1085, sy, 375, 0, 0.96);
    pushCol(-1085, sy, 375, 17, 16);
    addHangar(gb, -1165, sy, 375, 0, 0.92);
    pushCol(-1165, sy, 375, 17, 16);
    addBarracks(gb, -1015, sy, 332, Math.PI * 0.5, 32, 11.5);
    pushCol(-1015, sy, 332, 12, 11);
    addBarracks(gb, -1060, sy, 310, Math.PI * 0.5, 30, 11.5);
    pushCol(-1060, sy, 310, 11, 11);
    addWarehouse(gb, -915, sy, 332, Math.PI * 0.5, 28, 13.0);
    pushCol(-915, sy, 332, 12, 10);
    addWarehouse(gb, -915, sy, 365, Math.PI * 0.5, 26, 12.5);
    pushCol(-915, sy, 365, 11, 10);

    // 4 bunded oil tanks + pipelines on Sand Island NE apron
    const fuelCx = -825;
    const fuelCz = 345;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const tx = fuelCx + (r - 0.5) * 44;
        const tz = fuelCz + (c - 0.5) * 44;
        addOilTank(gb, tx, sy, tz, 0, 0.94);
        pushCol(tx, sy, tz, 16.5, 21);
      }
    }
    addTankBundWall(gb, fuelCx, sy, fuelCz, 0, 44.5, 44.5, 2.4);

    // Sand Island east lagoon pier + gantry crane + pipeline from oil tanks
    addPier(gb, -638, 0, 405, Math.PI * 0.5, 15, 120);
    addDockCrane(gb, -610, 3.0, 405, Math.PI * 0.5, 1.0);
    addPipelineSegment(gb, fuelCx + 24, sy + 2.0, fuelCz + 22, -685, 3.8, 405, 0.78);

    // 6 revetted Wildcats along Sand Island apron
    const sandFighters: readonly [number, number, number][] = [
      [-1150, 520, Math.PI],
      [-1100, 520, Math.PI],
      [-1050, 520, Math.PI],
      [-925, 520, Math.PI],
      [-875, 520, Math.PI],
      [-825, 520, Math.PI],
    ];
    for (const [fx, fz, fyaw] of sandFighters) {
      addFighterRevetment(gb, fx, sy, fz, fyaw, 1.0);
      addParkedFighter(gb, fx, sy + 0.15, fz, fyaw, 1.1);
    }

    // Sand Island radar station + 2 pillbox bunkers
    addRadarTowerBase(gb, MIDWAY_LANDMARKS.radarSand.x, MIDWAY_LANDMARKS.radarSand.elev, MIDWAY_LANDMARKS.radarSand.z, -0.35, 1.2);
    pushCol(MIDWAY_LANDMARKS.radarSand.x, MIDWAY_LANDMARKS.radarSand.elev, MIDWAY_LANDMARKS.radarSand.z, 11, 34);
    addBunker(gb, -735, sy, 465, -Math.PI * 0.5, 1.05);
    addBunker(gb, -1245, sy, 445, Math.PI * 0.5, 1.05);

    // ===== ① Eastern Island Base =====
    const ey = MIDWAY_LANDMARKS.easternIsland.elev;
    const eYaw = MIDWAY_LANDMARKS.easternIsland.rwyYaw;
    const eXf = makeTransform(MIDWAY_LANDMARKS.easternIsland.x, ey, MIDWAY_LANDMARKS.easternIsland.z, eYaw);
    const placeEast = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = eXf(lx, 0, lz);
      return [p[0], p[2], eYaw + relYaw];
    };

    const [tEx, tEz, tEy] = placeEast(60, 15, 0);
    addControlTower(gb, tEx, ey, tEz, tEy, 1.05);
    pushCol(tEx, ey, tEz, 8.2, 34);

    const [h1x, h1z, h1y] = placeEast(64, -58, 0);
    addHangar(gb, h1x, ey, h1z, h1y, 0.92);
    pushCol(h1x, ey, h1z, 16, 15);
    const [h2x, h2z, h2y] = placeEast(68, 72, 0);
    addHangar(gb, h2x, ey, h2z, h2y, 0.90);
    pushCol(h2x, ey, h2z, 16, 15);

    const [bx1, bz1, by1] = placeEast(-62, 18, Math.PI * 0.5);
    addBarracks(gb, bx1, ey, bz1, by1, 30, 11.0);
    pushCol(bx1, ey, bz1, 11, 11);
    const [wx1, wz1, wy1] = placeEast(-66, -24, Math.PI * 0.5);
    addWarehouse(gb, wx1, ey, wz1, wy1, 26, 12.0);
    pushCol(wx1, ey, wz1, 11, 10);

    // 5 revetted Wildcats on Eastern Island (flanking barracks/warehouse cleanly)
    const eastFighterZ: readonly number[] = [-96, -62, 60, 96, 132];
    for (let i = 0; i < eastFighterZ.length; i++) {
      const [fx, fz, fyaw] = placeEast(-58, eastFighterZ[i], Math.PI * 0.5);
      addFighterRevetment(gb, fx, ey, fz, fyaw, 0.96);
      addParkedFighter(gb, fx, ey + 0.15, fz, fyaw, 1.08);
    }

    // Eastern Island south-channel pier
    addPier(gb, -958, 0, -58, 0.35, 14, 120);

    // Eastern Island radar station + 2 pillbox bunkers
    addRadarTowerBase(gb, MIDWAY_LANDMARKS.radarEast.x, MIDWAY_LANDMARKS.radarEast.elev, MIDWAY_LANDMARKS.radarEast.z, 0.35, 1.2);
    pushCol(MIDWAY_LANDMARKS.radarEast.x, MIDWAY_LANDMARKS.radarEast.elev, MIDWAY_LANDMARKS.radarEast.z, 11, 34);
    addBunker(gb, -1105, ey, -95, 0.25, 1.0);
    addBunker(gb, -915, ey, -205, -1.2, 1.0);

    // ===== 10 Coastal AA Batteries (7 Sand + 3 Eastern) =====
    for (let i = 0; i < AA_SITES.length; i++) {
      const [ax, az] = AA_SITES[i];
      const gy = Math.max(2.0, sampleMidwayHeight(ax, az));
      const yaw = i * 0.72 - 0.35;
      addAABatteryBase(gb, ax, gy, az, yaw, 1.12);
      addAAGunHead(gb, ax, gy + 2.8, az, yaw, 1.12);
      this.aaPositions.push([ax, gy + 5.2, az]);
    }

    // ===== Black Reef Hazard Colliders =====
    for (const [ix, iz, rad, peak] of BLACK_REEF_ISLETS) {
      pushCol(ix, 0, iz, rad * 0.85, peak + 4);
    }

    // ===== Friendly Supply Convoy (2 Cargo + 1 Oiler + 1 Escort Destroyer) =====
    for (const ship of MIDWAY_SUPPLY_CONVOY) {
      if (ship.kind === 'cargo') {
        addMooredCargoShip(gb, ship.x, 0, ship.z, ship.yaw, ship.len, ship.beam);
      } else if (ship.kind === 'oiler') {
        addMooredOiler(gb, ship.x, 0, ship.z, ship.yaw, ship.len, ship.beam);
      } else {
        addMooredDestroyer(gb, ship.x, 0, ship.z, ship.yaw, ship.len, ship.beam);
      }
    }

    // ===== 4 Breached Shipwreck Hazards =====
    for (const [wx, wz, yaw, scale, list] of WRECK_SITES) {
      addShipwreck(gb, wx, 0, wz, yaw, scale, list);
      pushCol(wx, 0, wz, 26, 22);
    }

    return gb.toBufferGeometry();
  }

  dispose(): void {
    this.terrainMesh.geometry.dispose();
    this.runwaysMesh.geometry.dispose();
    this.propsMesh.geometry.dispose();
    this.radarDishesMesh.geometry.dispose();
    this.runwayTex.dispose();
    this.runwayMat.dispose();
  }
}

/**
 * Renders the Midway Atoll Dual-Island 2D War-Room Tactical Briefing Map
 * directly from the shared evalMidway heightfield (matches photo-4.jpg layout).
 */
export function drawMidwayBriefingMap(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
  const narrow = vw < 520;
  const mapH = narrow ? vh - 54 : vh;
  const span = 3000;
  const scale = narrow
    ? Math.min(vw * 0.90, (mapH - 10) * 0.92) / span
    : Math.min(vw * 0.72, vh * 0.90) / span;
  const cx = narrow ? vw * 0.50 : vw * 0.39;
  const cy = narrow ? mapH * 0.50 : vh * 0.50;
  const to2D = (wx: number, wz: number): [number, number] => [cx + wx * scale, cy + wz * scale];

  // Rasterize terrain + turquoise shoals from shared evalMidway
  const imgS = 160;
  const off = document.createElement('canvas');
  off.width = off.height = imgS;
  const octx = off.getContext('2d')!;
  const img = octx.createImageData(imgS, imgS);
  const eps = span / imgS;
  for (let py = 0; py < imgS; py++) {
    const wz = (py / imgS - 0.5) * span;
    for (let px = 0; px < imgS; px++) {
      const wx = (px / imgS - 0.5) * span;
      const { h, coastD, reefSdf } = evalMidway(wx, wz);
      const o = (py * imgS + px) * 4;
      if (h > 0.2) {
        const hE = evalMidway(wx + eps, wz).h;
        const hS = evalMidway(wx, wz + eps).h;
        const nx = h - hE;
        const nz = h - hS;
        const ny = eps * 0.85;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shade = clamp(((nx * 0.55 + ny * 0.74 - nz * 0.38) / nl) * 0.85 + 0.32, 0.42, 1.32);
        const inReef = Math.hypot(wx - MIDWAY_LANDMARKS.blackReef.x, wz - MIDWAY_LANDMARKS.blackReef.z) < 220;
        const rBase = inReef ? 68 : h < 2.6 ? 210 : 78;
        const gBase = inReef ? 66 : h < 2.6 ? 198 : 132;
        const bBase = inReef ? 72 : h < 2.6 ? 156 : 64;
        img.data[o] = Math.round(clamp(rBase * shade, 0, 255));
        img.data[o + 1] = Math.round(clamp(gBase * shade, 0, 255));
        img.data[o + 2] = Math.round(clamp(bBase * shade, 0, 255));
        img.data[o + 3] = 255;
      } else if (reefSdf < 110 || coastD < 120) {
        const s = 1 - smoothstep(0, 115, Math.min(reefSdf, coastD));
        img.data[o] = Math.round(mix(10, 32, s));
        img.data[o + 1] = Math.round(mix(44, 152, s));
        img.data[o + 2] = Math.round(mix(84, 168, s));
        img.data[o + 3] = 255;
      } else {
        img.data[o] = 9;
        img.data[o + 1] = 35;
        img.data[o + 2] = 61;
        img.data[o + 3] = 255;
      }
    }
  }
  octx.putImageData(img, 0, 0);
  ctx.drawImage(off, cx - span * 0.5 * scale, cy - span * 0.5 * scale, span * scale, span * scale);

  // Tactical lat/lon grid
  ctx.strokeStyle = 'rgba(180,220,255,0.16)';
  ctx.lineWidth = 1;
  for (let g = -1600; g <= 1600; g += 400) {
    const [gx] = to2D(g, 0);
    const [, gy] = to2D(0, g);
    if (gx >= 0 && gx <= vw) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, mapH);
      ctx.stroke();
    }
    if (gy >= 0 && gy <= mapH) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(vw, gy);
      ctx.stroke();
    }
  }

  // Runways on Sand Island & Eastern Island
  const drawRwy = (wx: number, wz: number, yaw: number, w: number, l: number): void => {
    const [px, py] = to2D(wx, wz);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-yaw);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(10, l * scale));
    ctx.restore();
  };
  drawRwy(MIDWAY_LANDMARKS.sandIsland.x, MIDWAY_LANDMARKS.sandIsland.z + 35, MIDWAY_LANDMARKS.sandIsland.rwyYaw, 52, 520);
  drawRwy(MIDWAY_LANDMARKS.easternIsland.x, MIDWAY_LANDMARKS.easternIsland.z + 10, MIDWAY_LANDMARKS.easternIsland.rwyYaw, 48, 470);

  // 2 golden radar coverage rings
  for (const rlm of [MIDWAY_LANDMARKS.radarEast, MIDWAY_LANDMARKS.radarSand]) {
    const [rx, ry] = to2D(rlm.x, rlm.z);
    ctx.strokeStyle = 'rgba(255, 206, 96, 0.72)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(rx, ry, 280 * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(rx, ry, 4.0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Supply line yellow dashed route & convoy silhouettes
  const [sp0x, sp0y] = to2D(-480, 920);
  const [sp1x, sp1y] = to2D(-475, 590);
  const [sp2x, sp2y] = to2D(-365, 300);
  const [sp3x, sp3y] = to2D(-650, 260);
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(sp0x, sp0y);
  ctx.lineTo(sp1x, sp1y);
  ctx.lineTo(sp2x, sp2y);
  ctx.lineTo(sp3x, sp3y);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const s of MIDWAY_SUPPLY_CONVOY) {
    const [sx, sy] = to2D(s.x, s.z);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-s.yaw);
    ctx.fillStyle = s.kind === 'oiler' ? '#fcd34d' : '#7dd3fc';
    ctx.fillRect(-s.beam * 0.5 * scale, -s.len * 0.5 * scale, Math.max(3, s.beam * scale), Math.max(7, s.len * scale));
    ctx.restore();
  }

  // 4 orange X shipwrecks
  ctx.strokeStyle = '#ff9f43';
  ctx.lineWidth = 1.8;
  for (const [wx, wz] of WRECK_SITES) {
    const [px, py] = to2D(wx, wz);
    ctx.beginPath();
    ctx.moveTo(px - 4, py - 4);
    ctx.lineTo(px + 4, py + 4);
    ctx.moveTo(px + 4, py - 4);
    ctx.lineTo(px - 4, py + 4);
    ctx.stroke();
  }

  // NE Enemy Carrier Task Force red threat circle + attack arrows
  const [cvx, cvy] = to2D(760, -610);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cvx, cvy, 340 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const drawShipDot = (wx: number, wz: number, yaw: number, l: number, w: number, col: string): void => {
    const [px, py] = to2D(wx, wz);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-yaw);
    ctx.fillStyle = col;
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(8, l * scale));
    ctx.restore();
  };
  drawShipDot(780, -620, 2.32, 176, 28, '#f87171');
  drawShipDot(620, -720, 2.32, 120, 19, '#fca5a5');
  drawShipDot(890, -450, 2.32, 84, 14, '#fecaca');
  drawShipDot(580, -460, 2.32, 84, 14, '#fecaca');

  const drawWaveArrow = (x0: number, z0: number, x1: number, z1: number): void => {
    const [ax, ay] = to2D(x0, z0);
    const [bx, by] = to2D(x1, z1);
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
    const ang = Math.atan2(by - ay, bx - ax);
    ctx.fillStyle = '#f87171';
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx - Math.cos(ang - 0.5) * 8, by - Math.sin(ang - 0.5) * 8);
    ctx.lineTo(bx - Math.cos(ang + 0.5) * 8, by - Math.sin(ang + 0.5) * 8);
    ctx.closePath();
    ctx.fill();
  };
  drawWaveArrow(590, -450, -70, -140);
  drawWaveArrow(650, -350, -200, 180);

  // Player spawn arrow (South channel)
  const [psx, psy] = to2D(-480, 980);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(psx, psy);
  ctx.lineTo(psx - 14, psy - (narrow ? 34 : 50));
  ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  const tipX = psx - 16;
  const tipY = psy - (narrow ? 42 : 58);
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - 5, tipY + 12);
  ctx.lineTo(tipX + 7, tipY + 10);
  ctx.closePath();
  ctx.fill();

  const tag = (tx: number, ty: number, txt: string, col = '#fef3c7'): void => {
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(txt).width + 10;
    const clx = clamp(tx, w * 0.5 + 4, (narrow ? vw : vw - 186) - w * 0.5 - 4);
    const cly = clamp(ty, 14, mapH - 8);
    ctx.fillStyle = 'rgba(8,20,34,0.80)';
    ctx.fillRect(clx - w * 0.5, cly - 11, w, 16);
    ctx.fillStyle = col;
    ctx.fillText(txt, clx, cly + 1);
  };

  const [eix, eiy] = to2D(-1030, -330);
  const [six, siy] = to2D(-980, 445);
  const [brx, bry] = to2D(-590, -900);
  const [shx, shy] = to2D(-130, -240);
  const [cvlx, cvly] = to2D(760, -610);
  tag(eix, eiy - 22, '东岛机场', '#f8fbff');
  tag(six, siy + 26, '砂岛基地', '#f8fbff');
  tag(brx, bry - 6, '黑礁危险区', '#cbd5e1');
  tag(shx, shy, '中央浅滩', '#67e8f9');
  tag(sp1x + 12, sp1y + 18, '补给船队', '#fde68a');
  tag(cvlx, cvly - 34, '敌航母主力', '#fca5a5');

  if (narrow) {
    const by = mapH + 2;
    const bh = vh - by - 2;
    ctx.fillStyle = 'rgba(7, 20, 34, 0.90)';
    ctx.fillRect(4, by, vw - 8, bh);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(4, by, vw - 8, bh);
    ctx.textAlign = 'left';
    ctx.font = '11px sans-serif';
    const items: readonly [string, string][] = [
      ['#f87171', '● 敌航母火力圈'],
      ['#38bdf8', '▲ 我方南入场'],
      ['#fde68a', '--- 补给船队线'],
      ['#67e8f9', '◉ 中央大浅滩'],
      ['#ff9f43', '× 4处沉船礁'],
      ['#cbd5e1', '▲ 北黑礁尖岩'],
    ];
    const colW = (vw - 20) / 3;
    items.forEach(([col, txt], i) => {
      const c = i % 3;
      const r = Math.floor(i / 3);
      ctx.fillStyle = col;
      ctx.fillText(txt, 10 + c * colW, by + 18 + r * 20);
    });
  } else {
    const lx = vw - Math.min(182, vw * 0.28);
    const padY = 10;
    const boxH = vh - 20;
    ctx.fillStyle = 'rgba(7, 20, 34, 0.86)';
    ctx.fillRect(lx, padY, vw - lx - 10, boxH);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(lx, padY, vw - lx - 10, boxH);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('中途岛双岛 · 海图', lx + 12, padY + 20);
    ctx.font = '12px sans-serif';
    const lines: readonly [string, string][] = [
      ['#f87171', '● 东北敌航母主力'],
      ['#38bdf8', '▲ 我方南航道入场'],
      ['#fde68a', '--- 友军补给船队'],
      ['#ffd166', '● 双岛预警雷达×2'],
      ['#67e8f9', '◉ 中央珊瑚大浅滩'],
      ['#ff9f43', '× 4处浅滩沉船'],
      ['#cbd5e1', '▲ 北黑礁高度危险'],
    ];
    const rowStep = Math.max(18, Math.min(25, Math.floor((boxH - 72) / lines.length)));
    lines.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, lx + 12, padY + 48 + i * rowStep);
    });
    if (boxH >= 150) {
      ctx.fillStyle = '#93c5fd';
      ctx.font = '11px sans-serif';
      ctx.fillText('第1波守岛 → 第3波斩航母', lx + 12, padY + boxH - 10);
    }
  }
}
