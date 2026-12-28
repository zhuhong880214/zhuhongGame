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

export const GUADALCANAL_MAP_HALF = 1650;
export const GUADALCANAL_BATHY_HALF = 1760;

export const GUADALCANAL_LANDMARKS = {
  // yaw = 1.34 orients local -Z roughly ENE-WSW across the southern Henderson plain
  hendersonField: { x: -85, z: 505, rwyYaw: 1.34, elev: 7.6 },
  pagodaRadar: { x: 125, z: 325, elev: 24.0 },
  eastDepot: { x: 645, z: 515, yaw: 0.25, elev: 6.5 },
  swReef: { x: -895, z: 655 },
  nwReef: { x: -1215, z: -470 },
} as const;

// Main winding Lunga River canyon centerline [x0, z0, x1, z1, rFloor, rRim]
export const CANYON_MAIN_SEGS: readonly [number, number, number, number, number, number][] = [
  [-1120, 590, -820, 260, 76, 185],  // ① SW Estuary Mouth
  [-820, 260, -540, 20, 62, 168],    // ② Lower Lunga Bend
  [-540, 20, -280, -75, 58, 162],    // West Gorge Entrance
  [-280, -75, -40, 25, 55, 158],     // ③ Central Deep Gorge S-Bend
  [-40, 25, 135, -105, 55, 158],     // ③ Central Gorge Narrows
  [135, -105, 185, 115, 58, 164],    // ④ South Fork overlooking Henderson Plain
  [185, 115, 520, 240, 60, 168],     // East Valley Run
  [520, 240, 980, 340, 74, 188],     // East Estuary Mouth to Sealark Channel
];

// 2 tributary gorges [x0, z0, x1, z1, rFloor, rRim]
const CANYON_TRIB_SEGS: readonly [number, number, number, number, number, number][] = [
  [-880, -590, -640, -270, 48, 135],
  [-640, -270, -480, -15, 46, 132],
  [135, -105, 275, -350, 52, 145],
  [275, -350, 440, -760, 64, 168],
];

// Low-altitude canyon radar polyline for HUD Radar overlay
export const GUADALCANAL_RIVER_POLY: readonly [number, number][] = [
  [-1120, 590],
  [-820, 260],
  [-540, 20],
  [-280, -75],
  [-40, 25],
  [135, -105],
  [185, 115],
  [520, 240],
  [980, 340],
];

// 5 Ridge-top Enemy AA Strongpoints perched along canyon rims
const RIDGE_AA_SITES: readonly [number, number][] = [
  [-355, -155],
  [340, -210],
  [45, 210],
  [-380, 295],
  [360, 410],
];

// 4 Friendly perimeter AA batteries defending Henderson Field
const FRIENDLY_AA_SITES: readonly [number, number][] = [
  [-275, 465],
  [105, 565],
  [-65, 370],
  [-25, 625],
];

// 3 Coastal/reef shipwreck hazards
const WRECK_SITES: readonly [number, number, number, number, number][] = [
  [-895, 675, 0.85, 1.32, 0.40],
  [-1195, -515, -0.62, 1.25, -0.36],
  [960, 195, 1.48, 1.28, 0.34],
];

// Moored East Supply Depot ships offshore in Sealark Channel
export const GUADALCANAL_DEPOT_SHIPS: readonly {
  kind: 'cargo' | 'oiler';
  x: number;
  z: number;
  yaw: number;
  len: number;
  beam: number;
}[] = [
  { kind: 'cargo', x: 960, z: 455, yaw: 0.14, len: 92, beam: 13.5 },
  { kind: 'oiler', x: 985, z: 590, yaw: 0.18, len: 88, beam: 13.2 },
];

// Reef rock islets flanking SW entrance and NW coast
const REEF_ROCKS: readonly [number, number, number, number][] = [
  [-920, 625, 32, 11],
  [-850, 695, 28, 9],
  [-1235, -455, 38, 14],
  [-1175, -530, 32, 12],
];

// Towering volcanic mountain massif domes before canyon carving
const MASSIF_DOMES: readonly [number, number, number, number][] = [
  [-245, -305, 320, 265],
  [20, -415, 300, 245],
  [395, -125, 310, 250],
  [-780, -130, 280, 175],
  [-455, 225, 240, 155],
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
  return mix(
    mix(hash2(ix, iy), hash2(ix + 1, iy), ux),
    mix(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), ux),
    uy
  );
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

function smin(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
}

function ellipseSDF(px: number, pz: number, cx: number, cz: number, rx: number, rz: number): number {
  const nx = (px - cx) / rx;
  const nz = (pz - cz) / rz;
  const d = Math.hypot(nx, nz);
  return (d - 1) * Math.min(rx, rz);
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz || 1;
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

function toLocalXZ(px: number, pz: number, cx: number, cz: number, yaw: number): [number, number] {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [dx * c - dz * s, dx * s + dz * c];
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

// Compute canyon carved factor [0=river bed .. 1=full massif] and signed river bank distance
function evalCanyon(wx: number, wz: number): { cut: number; riverSdf: number; inRiverChannel: boolean } {
  const cWarp = (fbm2(wx * 0.008 + 6.2, wz * 0.008 - 3.1, 2) - 0.5) * 20;
  let minCut = 1.0;
  let minRiverSdf = 9999;

  const applySeg = (seg: readonly [number, number, number, number, number, number]): void => {
    const d = distToSegment(wx, wz, seg[0], seg[1], seg[2], seg[3]) + cWarp * 0.55;
    const rFloor = seg[4];
    const rRim = seg[5];
    const cut = smoothstep(rFloor, rRim, d);
    if (cut < minCut) minCut = cut;
    const sdf = d - rFloor;
    if (sdf < minRiverSdf) minRiverSdf = sdf;
  };

  for (let i = 0; i < CANYON_MAIN_SEGS.length; i++) applySeg(CANYON_MAIN_SEGS[i]);
  for (let i = 0; i < CANYON_TRIB_SEGS.length; i++) applySeg(CANYON_TRIB_SEGS[i]);

  return { cut: minCut, riverSdf: minRiverSdf, inRiverChannel: minRiverSdf < 0 };
}

function evalRawLandHeight(x: number, z: number, coastD: number, microNoise: number, ridgeNoise: number): number {
  const inside = -coastD;
  if (inside <= -12) return -12;

  const beach = smoothstep(-3, 28, inside);
  const inland = smoothstep(24, 185, inside);

  let massif = 0;
  for (let i = 0; i < MASSIF_DOMES.length; i++) {
    const [mx, mz, rad, peak] = MASSIF_DOMES[i];
    const d = Math.hypot(x - mx, z - mz) / rad;
    if (d < 1.35) {
      const f = clamp(1 - d / 1.35, 0, 1);
      const dome = Math.pow(f, 1.15) * peak;
      if (dome > massif) massif = dome;
    }
  }

  // Pleated volcanic ridges + subtle basalt cliff benching
  const pleat = ridgeNoise * 48 + microNoise * 26;
  let elev = 7.5 + inland * (28 + pleat) + massif * (0.72 + ridgeNoise * 0.34);
  if (elev > 45) {
    const bench = Math.sin(elev * 0.14) * 3.8;
    elev += bench * smoothstep(45, 95, elev);
  }
  return mix(-6.5, elev, beach);
}

// Precomputed ridge elevations for the 5 enemy AA pads so pads sit flush on canyon rims
const RIDGE_AA_ELEVS: number[] = RIDGE_AA_SITES.map(([ax, az]) => {
  const dNW = ellipseSDF(ax, az, -760, -170, 450, 460);
  const dNC = ellipseSDF(ax, az, -170, -330, 490, 420);
  const dE = ellipseSDF(ax, az, 430, -30, 470, 500);
  const dS = ellipseSDF(ax, az, -70, 410, 580, 300);
  const dDep = ellipseSDF(ax, az, 645, 515, 185, 135);
  const shoreWarp = (fbm2(ax * 0.0028 + 2.4, az * 0.0028 - 1.5, 3) - 0.5) * 75;
  const coast = smin(smin(smin(dNW, dNC, 140), dE, 140), smin(dS, dDep, 120), 140) + shoreWarp;
  const micro = fbm2(ax * 0.009 + 1.4, az * 0.009 + 5.2, 3);
  const ridge = ridged2(ax * 0.015 - 2.1, az * 0.015 + 3.4, 3);
  const rawH = evalRawLandHeight(ax, az, coast, micro, ridge);
  const { cut } = evalCanyon(ax, az);
  return Math.max(18, rawH * Math.pow(cut, 0.72));
});

/**
 * Shared exact world-space heightfield + coastline + reef SDF for Guadalcanal.
 * - coastD < 0 => emergent dry land / reef rock (h > 0)
 * - coastD > 0 => open ocean or carved navigable Lunga River floor (h <= 0)
 * - reefSdf    => drives Ocean.ts jade-turquoise Lunga River water + SW/NW coral shelves
 */
export function evalGuadalcanal(x: number, z: number): { h: number; coastD: number; reefSdf: number } {
  if (Math.abs(x) > 1680 || Math.abs(z) > 1680) {
    return { h: -12, coastD: 260, reefSdf: 260 };
  }

  const shoreWarp = (fbm2(x * 0.0028 + 2.4, z * 0.0028 - 1.5, 3) - 0.5) * 75;
  const microNoise = fbm2(x * 0.009 + 1.4, z * 0.009 + 5.2, 3);
  const ridgeNoise = ridged2(x * 0.015 - 2.1, z * 0.015 + 3.4, 3);

  const dNW = ellipseSDF(x, z, -760, -170, 450, 460);
  const dNC = ellipseSDF(x, z, -170, -330, 490, 420);
  const dE = ellipseSDF(x, z, 430, -30, 470, 500);
  const dS = ellipseSDF(x, z, -70, 410, 580, 300);
  const dDep = ellipseSDF(x, z, 645, 515, 185, 135);
  const landD = smin(smin(smin(dNW, dNC, 140), dE, 140), smin(dS, dDep, 120), 140) + shoreWarp;

  let h = evalRawLandHeight(x, z, landD, microNoise, ridgeNoise);
  const canyon = evalCanyon(x, z);

  // Carve winding Lunga River canyon down to -6.2m with steep rainforest walls
  if (canyon.cut < 1.0 && landD < 65) {
    const carveFactor = Math.pow(canyon.cut, 0.72);
    const carvedLand = h * carveFactor;
    h = mix(-6.2, carvedLand, smoothstep(0.0, 0.16, canyon.cut));
  }

  // Emergent coral reef rock clusters at SW entrance and NW coast
  let reefRockD = 9999;
  for (let i = 0; i < REEF_ROCKS.length; i++) {
    const [rx, rz, rad, peak] = REEF_ROCKS[i];
    const d = Math.hypot(x - rx, z - rz) - rad + (ridgeNoise - 0.5) * 10;
    if (d < reefRockD) reefRockD = d;
    if (d < 16) {
      const f = clamp(1 - (d + rad * 0.08) / (rad * 1.1), 0, 1);
      const hr = mix(-5.5, peak * Math.pow(f, 0.8), smoothstep(-3, 12, -d));
      if (hr > h) h = hr;
    }
  }

  // Flatten Henderson Field coastal plain, Pagoda Hill radar, East Supply Depot & 5 Ridge AA pads
  const hRwyD = rectSDF(x, z, GUADALCANAL_LANDMARKS.hendersonField.x, GUADALCANAL_LANDMARKS.hendersonField.z, GUADALCANAL_LANDMARKS.hendersonField.rwyYaw, 138, 322);
  const hFlat = 1 - smoothstep(0, 48, hRwyD);
  if (hFlat > 0) h = mix(h, GUADALCANAL_LANDMARKS.hendersonField.elev, hFlat);

  const pRadD = Math.hypot(x - GUADALCANAL_LANDMARKS.pagodaRadar.x, z - GUADALCANAL_LANDMARKS.pagodaRadar.z);
  if (pRadD < 56) {
    h = mix(h, GUADALCANAL_LANDMARKS.pagodaRadar.elev, 1 - smoothstep(26, 54, pRadD));
  }

  const depD = rectSDF(x, z, GUADALCANAL_LANDMARKS.eastDepot.x, GUADALCANAL_LANDMARKS.eastDepot.z, GUADALCANAL_LANDMARKS.eastDepot.yaw, 118, 92);
  const depFlat = 1 - smoothstep(0, 46, depD);
  if (depFlat > 0) h = mix(h, GUADALCANAL_LANDMARKS.eastDepot.elev, depFlat);

  for (let i = 0; i < RIDGE_AA_SITES.length; i++) {
    const [ax, az] = RIDGE_AA_SITES[i];
    const ad = Math.hypot(x - ax, z - az);
    if (ad < 42) {
      h = mix(h, RIDGE_AA_ELEVS[i], 1 - smoothstep(18, 40, ad));
    }
  }

  // Compute consistent signed coastD (< 0 on dry land, > 0 in sea and inside carved river channel)
  let coastD = Math.min(landD, reefRockD);
  if (canyon.riverSdf < 0) {
    coastD = Math.max(coastD, -canyon.riverSdf * 0.92 + 4.0);
  }
  if (h <= 0.05 && coastD < 0) {
    coastD = Math.max(2.0, -h * 2.2);
  }

  // Submerged reefSdf lights up jade-turquoise Lunga River + SW/NW coral reef shelves
  const riverShallow = canyon.riverSdf < 28 ? Math.max(10.0, canyon.riverSdf * 0.45 + 12.0) : 260;
  const swShelf = Math.max(12.0, Math.hypot(x - GUADALCANAL_LANDMARKS.swReef.x, z - GUADALCANAL_LANDMARKS.swReef.z) - 135);
  const nwShelf = Math.max(12.0, Math.hypot(x - GUADALCANAL_LANDMARKS.nwReef.x, z - GUADALCANAL_LANDMARKS.nwReef.z) - 145);
  const reefSdf = Math.min(coastD, riverShallow, swShelf, nwShelf);

  return { h, coastD, reefSdf };
}

export function sampleGuadalcanalHeight(x: number, z: number): number {
  return evalGuadalcanal(x, z).h;
}

/**
 * Bakes global 512×512 RGBA bathymetry DataTexture for Guadalcanal:
 * R = normalized reef/coast signed distance [-120..+240]
 * G = coral/sandbar FBM density
 * B = outer SW/NW reef surf breakers (suppressed inside inland river canyon)
 * A = sheltered calm water mask (1.0 inside winding Lunga River & estuary coves)
 */
export function bakeGuadalcanalBathy(): THREE.DataTexture {
  const S = 512;
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++) {
    const z = ((py + 0.5) / S - 0.5) * 2 * GUADALCANAL_BATHY_HALF;
    for (let px = 0; px < S; px++) {
      const x = ((px + 0.5) / S - 0.5) * 2 * GUADALCANAL_BATHY_HALF;
      const { coastD, reefSdf } = evalGuadalcanal(x, z);
      const r = Math.round(clamp((reefSdf + 120) / 360, 0, 1) * 255);
      const coral =
        fbm2(x * 0.015 + 2.8, z * 0.015 + 6.1, 3) * 0.65 +
        fbm2(x * 0.044 - 1.3, z * 0.044 + 4.9, 2) * 0.35;
      const g = Math.round(clamp(coral, 0, 1) * 255);

      const inSW = 1 - smoothstep(100, 260, Math.hypot(x - GUADALCANAL_LANDMARKS.swReef.x, z - GUADALCANAL_LANDMARKS.swReef.z));
      const inNW = 1 - smoothstep(110, 270, Math.hypot(x - GUADALCANAL_LANDMARKS.nwReef.x, z - GUADALCANAL_LANDMARKS.nwReef.z));
      const outerWave = Math.exp(-Math.pow((coastD - (42 + (coral - 0.5) * 22)) / 18, 2));
      const reefBreak = outerWave * Math.max(inSW, inNW) * 0.92;
      const b = Math.round(clamp(reefBreak, 0, 1) * 255);

      // Calm jade-turquoise river water inside Lunga Canyon & estuaries
      const canyon = evalCanyon(x, z);
      const riverCalm = 1 - smoothstep(0, 75, canyon.riverSdf);
      const a = Math.round(clamp(riverCalm, 0, 1) * 255);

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
 * Playable Guadalcanal Jungle Canyon 3D Scene (strictly 4 Draw Calls total):
 * 1) terrainMesh (N=156 culled massif + Lunga Canyon + 160 jungle canopies + 56 palms + 52 basalt crags)
 * 2) runwaysMesh (Henderson Field runway + Marston-mat dispersal aprons & Pagoda taxiway)
 * 3) propsMesh (Henderson base, Pagoda radar tower, East Supply Depot + pier + crane + 2 ships, 5 ridge AA strongpoints, 3 wrecks)
 * 4) radarDishMesh (rotating SCR-270 dipole array atop Pagoda Hill)
 */
export class GuadalcanalScene {
  readonly group = new THREE.Group();
  readonly colliders: GroundCollider[] = [];
  readonly aaPositions: [number, number, number][] = [];

  private readonly terrainMesh: THREE.Mesh;
  private readonly runwaysMesh: THREE.Mesh;
  private readonly propsMesh: THREE.Mesh;
  private readonly radarDishMesh: THREE.Mesh;
  private readonly runwayTex: THREE.CanvasTexture;
  private readonly runwayMat: THREE.MeshStandardMaterial;

  constructor(islandMaterial: THREE.ShaderMaterial) {
    this.terrainMesh = new THREE.Mesh(this.buildTerrainGeometry(), islandMaterial);
    this.terrainMesh.frustumCulled = false;

    this.runwayTex = createRunwayTexture();
    this.runwayMat = new THREE.MeshStandardMaterial({
      map: this.runwayTex,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.runwaysMesh = new THREE.Mesh(this.buildRunwaysGeometry(), this.runwayMat);
    this.runwaysMesh.frustumCulled = false;

    this.propsMesh = new THREE.Mesh(this.buildPropsGeometry(), islandMaterial);
    this.propsMesh.frustumCulled = false;

    this.radarDishMesh = new THREE.Mesh(buildRadarDishGeometry(1.2), islandMaterial);
    this.radarDishMesh.position.set(
      GUADALCANAL_LANDMARKS.pagodaRadar.x,
      GUADALCANAL_LANDMARKS.pagodaRadar.elev + 31.0,
      GUADALCANAL_LANDMARKS.pagodaRadar.z
    );

    this.group.add(this.terrainMesh);
    this.group.add(this.runwaysMesh);
    this.group.add(this.propsMesh);
    this.group.add(this.radarDishMesh);
  }

  update(dt: number): void {
    this.radarDishMesh.rotation.y += dt * 0.85;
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
    const N = 156;
    const span = GUADALCANAL_MAP_HALF * 2;
    const step = span / N;
    const eps = 5.0;
    const gridH = new Float32Array((N + 1) * (N + 1));
    const gridCD = new Float32Array((N + 1) * (N + 1));
    const vIdx = new Int32Array((N + 1) * (N + 1)).fill(-1);

    for (let gz = 0; gz <= N; gz++) {
      const wz = -GUADALCANAL_MAP_HALF + gz * step;
      for (let gx = 0; gx <= N; gx++) {
        const wx = -GUADALCANAL_MAP_HALF + gx * step;
        const { h, coastD } = evalGuadalcanal(wx, wz);
        const k = gz * (N + 1) + gx;
        gridH[k] = h;
        gridCD[k] = coastD;
      }
    }

    const gb = new GeomBuilder(false);
    const ensureVert = (gx: number, gz: number): number => {
      const k = gz * (N + 1) + gx;
      if (vIdx[k] >= 0) return vIdx[k];
      const wx = -GUADALCANAL_MAP_HALF + gx * step;
      const wz = -GUADALCANAL_MAP_HALF + gz * step;
      const h = gridH[k];
      const hx = sampleGuadalcanalHeight(wx + eps, wz) - sampleGuadalcanalHeight(wx - eps, wz);
      const hz = sampleGuadalcanalHeight(wx, wz + eps) - sampleGuadalcanalHeight(wx, wz - eps);
      const n = norm3([-hx, 2 * eps, -hz]);
      const slope = 1 - Math.max(0, n[1]);
      const patch = fbm2(wx * 0.014 + 3.1, wz * 0.014 - 1.8, 3);
      const nearRiver = evalCanyon(wx, wz).riverSdf < 26;

      let rgb: RGB;
      if (h < 2.2) {
        // Riverbank sandbar / wet coastal coral sand
        const t = smoothstep(-0.8, 2.2, h);
        rgb = nearRiver
          ? [mix(0.46, 0.56, t), mix(0.39, 0.45, t), mix(0.28, 0.30, t)]
          : [mix(0.68, 0.80, t), mix(0.64, 0.74, t), mix(0.47, 0.56, t)];
      } else if (slope > 0.28) {
        // Steep wet basalt canyon cliff walls with volcanic laterite clay streaks
        const clayT = smoothstep(0.45, 0.75, patch) * smoothstep(95, 18, h);
        rgb = [
          mix(mix(0.21, 0.29, patch), 0.44, clayT * 0.65),
          mix(mix(0.20, 0.26, patch), 0.27, clayT * 0.65),
          mix(mix(0.18, 0.22, patch), 0.19, clayT * 0.65),
        ];
      } else if (h < 9.0 && slope < 0.14) {
        // Coastal kunai grass / cleared Henderson plain
        const gMix = clamp(patch * 1.1, 0, 1);
        rgb = [mix(0.32, 0.46, gMix), mix(0.46, 0.44, gMix), mix(0.19, 0.24, gMix)];
      } else if (h > 145) {
        // High ridge-crest olive-gold cloud forest
        const t = smoothstep(145, 255, h);
        rgb = [mix(0.18, 0.34, t) + patch * 0.04, mix(0.39, 0.44, t) + patch * 0.05, mix(0.14, 0.19, t)];
      } else {
        // Dense Melanesian emerald rainforest valley & slopes
        const t = smoothstep(10, 145, h);
        rgb = [mix(0.13, 0.19, t) + patch * 0.05, mix(0.34, 0.43, t) + patch * 0.07, mix(0.12, 0.14, t)];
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
          gridH[k00] <= -2.2 &&
          gridH[k10] <= -2.2 &&
          gridH[k01] <= -2.2 &&
          gridH[k11] <= -2.2 &&
          gridCD[k00] > 28 &&
          gridCD[k10] > 28 &&
          gridCD[k01] > 28 &&
          gridCD[k11] > 28
        ) {
          continue;
        }
        const a = ensureVert(gx, gz);
        const b = ensureVert(gx + 1, gz);
        const c = ensureVert(gx + 1, gz + 1);
        const d = ensureVert(gx, gz + 1);
        gb.tri(a, d, c);
        gb.tri(a, c, b);
      }
    }

    const rng = createRng(19420807);

    const isCleared = (x: number, z: number): boolean => {
      if (rectSDF(x, z, GUADALCANAL_LANDMARKS.hendersonField.x, GUADALCANAL_LANDMARKS.hendersonField.z, GUADALCANAL_LANDMARKS.hendersonField.rwyYaw, 148, 332) < 0) return true;
      if (rectSDF(x, z, GUADALCANAL_LANDMARKS.eastDepot.x, GUADALCANAL_LANDMARKS.eastDepot.z, GUADALCANAL_LANDMARKS.eastDepot.yaw, 128, 102) < 0) return true;
      if (Math.hypot(x - GUADALCANAL_LANDMARKS.pagodaRadar.x, z - GUADALCANAL_LANDMARKS.pagodaRadar.z) < 42) return true;
      for (const [ax, az] of RIDGE_AA_SITES) if (Math.hypot(x - ax, z - az) < 32) return true;
      for (const [ax, az] of FRIENDLY_AA_SITES) if (Math.hypot(x - ax, z - az) < 26) return true;
      return false;
    };

    // 160 dense 3D rainforest canopy clusters (aKind = 2)
    const addCanopy = (cx: number, cy: number, cz: number, rad: number, h: number, rgb: RGB): void => {
      const seg = 5;
      const top = gb.vert(cx, cy + h, cz, 0, 1, 0, [Math.min(1, rgb[0] * 1.15), Math.min(1, rgb[1] * 1.12), rgb[2]], 2);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2 + (rng() - 0.5) * 0.28;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.85 + rng() * 0.30;
        mid.push(gb.vert(cx + ca * rad * 0.9 * j, cy + h * 0.48, cz + sa * rad * 0.9 * j, ca * 0.8, 0.58, sa * 0.8, rgb, 2));
        bot.push(gb.vert(cx + ca * rad * j, cy - 2.0, cz + sa * rad * j, ca * 0.95, 0.12, sa * 0.95, [rgb[0] * 0.65, rgb[1] * 0.68, rgb[2] * 0.65], 2));
      }
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        gb.outTri(top, mid[i], mid[j], cx, cy, cz);
        gb.outTri(mid[i], bot[i], bot[j], cx, cy, cz);
        gb.outTri(mid[i], bot[j], mid[j], cx, cy, cz);
      }
    };

    let canopyCount = 0;
    for (let att = 0; att < 1800 && canopyCount < 160; att++) {
      const x = -1150 + rng() * 1950;
      const z = -680 + rng() * 1260;
      const { h, coastD } = evalGuadalcanal(x, z);
      if (coastD > -16 || h < 6.0 || h > 220) continue;
      if (isCleared(x, z)) continue;
      const col: RGB = rng() > 0.45 ? [0.12, 0.36, 0.12] : [0.18, 0.44, 0.15];
      addCanopy(x, h, z, 11 + rng() * 13, 8.5 + rng() * 7.5, col);
      canopyCount++;
    }

    // 56 curved coastal & riverbank coconut palms (aKind = 1 fronds)
    const addPalm = (bx: number, by: number, bz: number, h: number, lx: number, lz: number): void => {
      const lean = 0.22 + rng() * 0.28;
      const mx = bx + lx * h * lean * 0.45;
      const my = by + h * 0.52;
      const mz = bz + lz * h * lean * 0.45;
      const tx = bx + lx * h * lean;
      const ty = by + h;
      const tz = bz + lz * h * lean;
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
        const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % segs;
          gb.outTri(ring0[i], ring0[j], ring1[j], cx, cy, cz);
          gb.outTri(ring0[i], ring1[j], ring1[i], cx, cy, cz);
        }
      };
      addTrunk(bx, by - 1.5, bz, mx, my, mz, 0.68, 0.48, [0.42, 0.31, 0.20]);
      addTrunk(mx, my, mz, tx, ty, tz, 0.48, 0.30, [0.49, 0.37, 0.25]);

      const fLen = h * 0.58;
      const bY = rng() * Math.PI * 2;
      for (let f = 0; f < 5; f++) {
        const a = bY + (f / 5) * Math.PI * 2 + (rng() - 0.5) * 0.22;
        const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
        const leafCol: RGB = f % 2 === 0 ? [0.18, 0.49, 0.14] : [0.27, 0.57, 0.18];
        const pMx = tx + dx * fLen * 0.56;
        const pMy = ty + fLen * (0.16 + (f % 3) * 0.08);
        const pMz = tz + dz * fLen * 0.56;
        const v0 = gb.vert(tx, ty, tz, 0, 1, 0, leafCol, 1);
        const vML = gb.vert(pMx + sx * 1.55, pMy, pMz + sz * 1.55, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vMR = gb.vert(pMx - sx * 1.55, pMy, pMz - sz * 1.55, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vTip = gb.vert(tx + dx * fLen, ty - fLen * 0.26, tz + dz * fLen, dx * 0.5, 0.4, dz * 0.5, [0.34, 0.63, 0.22], 1);
        gb.tri(v0, vML, vMR);
        gb.tri(v0, vMR, vML);
        gb.tri(vML, vTip, vMR);
        gb.tri(vML, vMR, vTip);
      }
    };

    let palms = 0;
    for (let att = 0; att < 1100 && palms < 56; att++) {
      const x = -1180 + rng() * 2040;
      const z = -660 + rng() * 1320;
      const { h, coastD } = evalGuadalcanal(x, z);
      if (coastD > -5 || coastD < -40 || h < 1.8 || h > 16) continue;
      if (isCleared(x, z)) continue;
      const outA = Math.atan2(z, x) + (rng() - 0.5) * 1.2;
      addPalm(x, h, z, 14 + rng() * 8, Math.cos(outA), Math.sin(outA));
      palms++;
    }

    // 52 jagged basalt canyon cliff crags & coastal reef boulders
    const addRockCrag = (bx: number, by: number, bz: number, s: number, hScale: number): void => {
      const top = gb.vert(bx + (rng() - 0.5) * s * 0.25, by + s * hScale, bz + (rng() - 0.5) * s * 0.25, 0, 1, 0, [0.30, 0.27, 0.25], 0);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + (rng() - 0.5) * 0.3;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.72 + rng() * 0.48;
        mid.push(gb.vert(bx + ca * s * 0.68 * j, by + s * hScale * 0.52, bz + sa * s * 0.68 * j, ca * 0.72, 0.58, sa * 0.72, [0.21, 0.19, 0.18], 0));
        bot.push(gb.vert(bx + ca * s * j, by - 6.0, bz + sa * s * j, ca, 0.1, sa, [0.14, 0.13, 0.13], 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, mid[k], mid[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[k], bot[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[j], mid[j], bx, by - 2, bz);
      }
    };

    // 16 coastal boulders around SW/NW reef rocks
    for (let i = 0; i < 16; i++) {
      const r = REEF_ROCKS[i % REEF_ROCKS.length];
      const a = rng() * Math.PI * 2;
      const dist = rng() * r[2] * 1.1;
      const bx = r[0] + Math.cos(a) * dist;
      const bz = r[1] + Math.sin(a) * dist;
      addRockCrag(bx, Math.max(-0.8, sampleGuadalcanalHeight(bx, bz)), bz, 9 + rng() * 11, 0.8 + rng() * 0.5);
    }

    // 36 steep basalt crags lining the winding Lunga Canyon cliffs
    let crags = 0;
    for (let att = 0; att < 1200 && crags < 36; att++) {
      const seg = CANYON_MAIN_SEGS[1 + (att % 6)];
      const t = rng();
      const side = rng() > 0.5 ? 1 : -1;
      const dx = seg[2] - seg[0];
      const dz = seg[3] - seg[1];
      const dl = Math.hypot(dx, dz) || 1;
      const offset = seg[4] + 22 + rng() * (seg[5] - seg[4] - 20);
      const bx = mix(seg[0], seg[2], t) + (-dz / dl) * side * offset;
      const bz = mix(seg[1], seg[3], t) + (dx / dl) * side * offset;
      const by = sampleGuadalcanalHeight(bx, bz);
      if (by < 20 || by > 230) continue;
      if (isCleared(bx, bz)) continue;
      addRockCrag(bx, by, bz, 12 + rng() * 14, 0.95 + rng() * 0.55);
      crags++;
    }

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
      gb.addBoxXf(xf, 0, -0.35, 0, w + 4, 0.65, l + 4, [0.54, 0.52, 0.45], 3);
    };
    const addApron = (cx: number, y: number, cz: number, yaw: number, w: number, l: number): void => {
      const xf = makeTransform(cx, y, cz, yaw);
      gb.addBoxXf(xf, 0, -0.25, 0, w, 0.65, l, [0.50, 0.48, 0.41], 3);
    };

    const hy = GUADALCANAL_LANDMARKS.hendersonField.elev;
    const hYaw = GUADALCANAL_LANDMARKS.hendersonField.rwyYaw;
    const hXf = makeTransform(GUADALCANAL_LANDMARKS.hendersonField.x, hy, GUADALCANAL_LANDMARKS.hendersonField.z, hYaw);
    // Main Henderson Field fighter strip
    addStrip(GUADALCANAL_LANDMARKS.hendersonField.x, hy + 0.55, GUADALCANAL_LANDMARKS.hendersonField.z, hYaw, 54, 560);
    // Marston-mat dispersal apron NE & south fighter revetment ramp
    const ap1 = hXf(-74, 0, -65);
    addApron(ap1[0], hy + 0.28, ap1[2], hYaw, 88, 300);
    const ap2 = hXf(64, 0, 12);
    addApron(ap2[0], hy + 0.28, ap2[2], hYaw, 58, 310);

    return gb.toBufferGeometry();
  }

  private buildPropsGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const pushCol = (x: number, baseY: number, z: number, radius: number, height: number): void => {
      this.colliders.push({ x, baseY, z, radius, height });
    };

    // ===== ① Henderson Field & USMC Cactus Camp =====
    const hy = GUADALCANAL_LANDMARKS.hendersonField.elev;
    const hYaw = GUADALCANAL_LANDMARKS.hendersonField.rwyYaw;
    const hXf = makeTransform(GUADALCANAL_LANDMARKS.hendersonField.x, hy, GUADALCANAL_LANDMARKS.hendersonField.z, hYaw);
    const pH = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = hXf(lx, 0, lz);
      return [p[0], p[2], hYaw + relYaw];
    };

    const [tcx, tcz, tcy] = pH(-62, 5, 0);
    addControlTower(gb, tcx, hy, tcz, tcy, 1.05);
    pushCol(tcx, hy, tcz, 8.2, 34);

    for (const lz of [-98, -172]) {
      const [hx, hz, hyw] = pH(-72, lz, Math.PI * 0.5);
      addHangar(gb, hx, hy, hz, hyw, 0.94);
      pushCol(hx, hy, hz, 17, 16);
    }

    // 4 USMC Barracks + 2 Supply Warehouses NE of Henderson runway
    for (const [lx, lz] of [[-86, 48], [-108, 48], [-86, 98], [-108, 98]] as const) {
      const [bx, bz, byw] = pH(lx, lz, 0);
      addBarracks(gb, bx, hy, bz, byw, 30, 11.0);
      pushCol(bx, hy, bz, 11, 11);
    }
    for (const [lx, lz] of [[-62, -45], [-66, 132]] as const) {
      const [wx, wz, wyw] = pH(lx, lz, Math.PI * 0.5);
      addWarehouse(gb, wx, hy, wz, wyw, 26, 12.0);
      pushCol(wx, hy, wz, 11, 10);
    }

    // 2 Bunded aviation fuel tanks on Henderson camp edge
    const [tx1, tz1] = pH(-112, -48, 0);
    const [tx2, tz2] = pH(-112, -88, 0);
    addOilTank(gb, tx1, hy, tz1, 0, 0.85);
    addOilTank(gb, tx2, hy, tz2, 0, 0.85);
    pushCol(tx1, hy, tz1, 15, 20);
    pushCol(tx2, hy, tz2, 15, 20);

    // 6 Revetted Wildcats south of main strip
    for (let i = 0; i < 6; i++) {
      const lz = -135 + i * 54;
      const [fx, fz, fyaw] = pH(68, lz, -Math.PI * 0.5);
      addFighterRevetment(gb, fx, hy, fz, fyaw, 0.96);
      addParkedFighter(gb, fx, hy + 0.15, fz, fyaw, 1.08);
    }

    // 4 Friendly perimeter AA batteries defending Henderson Field
    for (let i = 0; i < FRIENDLY_AA_SITES.length; i++) {
      const [ax, az] = FRIENDLY_AA_SITES[i];
      const gy = Math.max(2, sampleGuadalcanalHeight(ax, az));
      const yaw = i * 1.1;
      addAABatteryBase(gb, ax, gy, az, yaw, 1.08);
      addAAGunHead(gb, ax, gy + 2.8, az, yaw, 1.08);
      this.aaPositions.push([ax, gy + 5.2, az]);
    }
    addBunker(gb, -295, hy, 540, 0.45, 1.02);
    addBunker(gb, 128, hy, 455, -0.55, 1.02);

    // Pagoda Hill X-braced early-warning radar station
    addRadarTowerBase(gb, GUADALCANAL_LANDMARKS.pagodaRadar.x, GUADALCANAL_LANDMARKS.pagodaRadar.elev, GUADALCANAL_LANDMARKS.pagodaRadar.z, 0.35, 1.2);
    pushCol(GUADALCANAL_LANDMARKS.pagodaRadar.x, GUADALCANAL_LANDMARKS.pagodaRadar.elev, GUADALCANAL_LANDMARKS.pagodaRadar.z, 11, 34);

    // ===== ② Eastern Coastal Supply Depot (补给站) =====
    const dy = GUADALCANAL_LANDMARKS.eastDepot.elev;
    const dYaw = GUADALCANAL_LANDMARKS.eastDepot.yaw;
    const dXf = makeTransform(GUADALCANAL_LANDMARKS.eastDepot.x, dy, GUADALCANAL_LANDMARKS.eastDepot.z, dYaw);
    const pD = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = dXf(lx, 0, lz);
      return [p[0], p[2], dYaw + relYaw];
    };
    for (let i = 0; i < 3; i++) {
      const [ox, oz] = pD(-36 + i * 38, -28, 0);
      addOilTank(gb, ox, dy, oz, 0, 0.88);
      pushCol(ox, dy, oz, 15.5, 20);
    }
    const [bcx, bcz] = pD(2, -28, 0);
    addTankBundWall(gb, bcx, dy, bcz, dYaw, 62, 23, 2.3);
    for (let i = 0; i < 3; i++) {
      const [wx, wz, wyw] = pD(-34 + i * 38, 28, Math.PI * 0.5);
      addWarehouse(gb, wx, dy, wz, wyw, 26, 12.5);
      pushCol(wx, dy, wz, 11, 10);
    }
    addBunker(gb, 712, dy, 455, -1.2, 1.0);
    // East Sealark Channel pier + gantry crane + pipeline from depot tanks
    addPier(gb, 845, 0, 515, Math.PI * 0.5, 15, 130);
    addDockCrane(gb, 872, 3.0, 515, Math.PI * 0.5, 1.0);
    addPipelineSegment(gb, 690, dy + 2.0, 495, 795, 3.8, 515, 0.78);

    // Offshore moored cargo ship & oiler beside East Depot pier
    for (const s of GUADALCANAL_DEPOT_SHIPS) {
      if (s.kind === 'cargo') addMooredCargoShip(gb, s.x, 0, s.z, s.yaw, s.len, s.beam);
      else addMooredOiler(gb, s.x, 0, s.z, s.yaw, s.len, s.beam);
    }

    // ===== ③ 5 Ridge-Top Enemy AA Strongpoints (防空阵地) =====
    for (let i = 0; i < RIDGE_AA_SITES.length; i++) {
      const [ax, az] = RIDGE_AA_SITES[i];
      const gy = RIDGE_AA_ELEVS[i];
      const yaw = i * 0.9 - 0.4;
      addBunker(gb, ax, gy - 0.6, az, yaw, 0.92);
      addAABatteryBase(gb, ax + Math.cos(yaw) * 18, gy - 0.4, az + Math.sin(yaw) * 18, yaw, 1.08);
      addAAGunHead(gb, ax + Math.cos(yaw) * 18, gy + 2.4, az + Math.sin(yaw) * 18, yaw, 1.08);
      pushCol(ax, gy, az, 12, 10);
    }

    // ===== ④ 3 Breached Coastal/Reef Shipwrecks =====
    for (const [wx, wz, yaw, sc, ls] of WRECK_SITES) {
      addShipwreck(gb, wx, 0, wz, yaw, sc, ls);
      pushCol(wx, 0, wz, 26, 22);
    }

    return gb.toBufferGeometry();
  }

  dispose(): void {
    this.terrainMesh.geometry.dispose();
    this.runwaysMesh.geometry.dispose();
    this.propsMesh.geometry.dispose();
    this.radarDishMesh.geometry.dispose();
    this.runwayTex.dispose();
    this.runwayMat.dispose();
  }
}

/**
 * Renders the Guadalcanal Jungle Canyon 2D War-Room Tactical Briefing Map
 * directly from the shared evalGuadalcanal heightfield (matches photo-3.jpg layout).
 */
export function drawGuadalcanalBriefingMap(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
  const narrow = vw < 520;
  const mapH = narrow ? vh - 54 : vh;
  const span = 3000;
  const scale = narrow
    ? Math.min(vw * 0.90, (mapH - 10) * 0.92) / span
    : Math.min(vw * 0.72, vh * 0.90) / span;
  const cx = narrow ? vw * 0.50 : vw * 0.39;
  const cy = narrow ? mapH * 0.50 : vh * 0.50;
  const to2D = (wx: number, wz: number): [number, number] => [cx + wx * scale, cy + wz * scale];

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
      const { h, coastD, reefSdf } = evalGuadalcanal(wx, wz);
      const o = (py * imgS + px) * 4;
      if (h > 0.2) {
        const hE = evalGuadalcanal(wx + eps, wz).h;
        const hS = evalGuadalcanal(wx, wz + eps).h;
        const nx = h - hE;
        const nz = h - hS;
        const ny = eps * 0.85;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shade = clamp(((nx * 0.55 + ny * 0.74 - nz * 0.38) / nl) * 0.90 + 0.30, 0.38, 1.35);
        const slope = 1 - ny / nl;
        const t = clamp(h / 240, 0, 1);
        const rBase = mix(mix(44, 108, t), 118, smoothstep(0.22, 0.52, slope) * 0.65);
        const gBase = mix(mix(106, 98, t), 86, smoothstep(0.22, 0.52, slope) * 0.65);
        const bBase = mix(mix(46, 56, t), 60, smoothstep(0.22, 0.52, slope) * 0.65);
        img.data[o] = Math.round(clamp(rBase * shade, 0, 255));
        img.data[o + 1] = Math.round(clamp(gBase * shade, 0, 255));
        img.data[o + 2] = Math.round(clamp(bBase * shade, 0, 255));
        img.data[o + 3] = 255;
      } else if (reefSdf < 95 || coastD < 95) {
        const s = 1 - smoothstep(0, 105, Math.min(reefSdf, coastD));
        img.data[o] = Math.round(mix(10, 34, s));
        img.data[o + 1] = Math.round(mix(48, 168, s));
        img.data[o + 2] = Math.round(mix(88, 178, s));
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
    if (gx >= 0 && gx <= vw) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, mapH); ctx.stroke(); }
    if (gy >= 0 && gy <= mapH) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(vw, gy); ctx.stroke(); }
  }

  // Yellow dashed low-altitude canyon flight path ① -> ② -> ③ -> ④
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  GUADALCANAL_RIVER_POLY.forEach(([wx, wz], i) => {
    const [px, py] = to2D(wx, wz);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.setLineDash([]);

  // Henderson Field runway
  const [hfx, hfy] = to2D(GUADALCANAL_LANDMARKS.hendersonField.x, GUADALCANAL_LANDMARKS.hendersonField.z);
  ctx.save();
  ctx.translate(hfx, hfy);
  ctx.rotate(-GUADALCANAL_LANDMARKS.hendersonField.rwyYaw);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(-54 * 0.5 * scale, -560 * 0.5 * scale, Math.max(3, 54 * scale), Math.max(12, 560 * scale));
  ctx.restore();

  // Pagoda Hill radar coverage ring
  const [rx, ry] = to2D(GUADALCANAL_LANDMARKS.pagodaRadar.x, GUADALCANAL_LANDMARKS.pagodaRadar.z);
  ctx.strokeStyle = 'rgba(255, 206, 96, 0.72)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(rx, ry, 250 * scale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffd166';
  ctx.beginPath();
  ctx.arc(rx, ry, 4.0, 0, Math.PI * 2);
  ctx.fill();

  // 5 red ridge-top AA strongpoints
  for (const [ax, az] of RIDGE_AA_SITES) {
    const [px, py] = to2D(ax, az);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // East Supply Depot & Tokyo Express Destroyers + North Strike Force
  const drawShip = (wx: number, wz: number, yaw: number, l: number, w: number, col: string): void => {
    const [px, py] = to2D(wx, wz);
    ctx.save(); ctx.translate(px, py); ctx.rotate(-yaw);
    ctx.fillStyle = col;
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(8, l * scale));
    ctx.restore();
  };
  for (const s of GUADALCANAL_DEPOT_SHIPS) drawShip(s.x, s.z, s.yaw, s.len, s.beam, '#fcd34d');
  drawShip(1160, 480, 0.12, 84, 14, '#fca5a5');
  drawShip(1220, 90, 0.16, 84, 14, '#fca5a5');
  drawShip(780, -1080, 1.82, 176, 28, '#f87171');
  drawShip(1020, -880, 1.88, 120, 19, '#fca5a5');
  drawShip(520, -1120, 1.76, 84, 14, '#fecaca');

  // Player SW spawn arrow
  const [psx, psy] = to2D(-1180, 860);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(psx, psy); ctx.lineTo(psx + 28, psy - 28); ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.moveTo(psx + 34, psy - 34); ctx.lineTo(psx + 21, psy - 30); ctx.lineTo(psx + 30, psy - 21); ctx.closePath(); ctx.fill();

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
  tag(...to2D(-220, -340), '中央主山脉', '#fde68a');
  tag(...to2D(-120, 10), '隆加河峡谷', '#67e8f9');
  tag(hfx, hfy + 22, '亨德森机场', '#f8fbff');
  tag(...to2D(660, 520), '东岸补给站', '#fcd34d');
  tag(...to2D(760, -980), '北铁底湾主力', '#fca5a5');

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
      ['#fde047', '--- 低空峡谷线'],
      ['#f87171', '● 5座山脊高炮'],
      ['#38bdf8', '▲ 西南河口入场'],
      ['#67e8f9', '≈ 隆加河峡谷'],
      ['#fcd34d', '■ 东岸补给站'],
      ['#fca5a5', '▬ 东京快车舰队'],
    ];
    const colW = (vw - 20) / 3;
    items.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, 10 + (i % 3) * colW, by + 18 + Math.floor(i / 3) * 20);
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
    ctx.fillText('瓜岛峡谷 · 海图', lx + 12, padY + 20);
    ctx.font = '12px sans-serif';
    const lines: readonly [string, string][] = [
      ['#fde047', '--- 240m 低空峡谷航线'],
      ['#f87171', '● 5座山脊防空阵地'],
      ['#38bdf8', '▲ 西南河口入场'],
      ['#67e8f9', '≈ 隆加河深邃峡谷'],
      ['#ffd166', '● 宝塔山雷达站'],
      ['#fcd34d', '■ 东岸日军补给站'],
      ['#fca5a5', '▬ 东/北敌舰主力'],
    ];
    const rowStep = Math.max(18, Math.min(25, Math.floor((boxH - 72) / lines.length)));
    lines.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, lx + 12, padY + 48 + i * rowStep);
    });
    if (boxH >= 150) {
      ctx.fillStyle = '#93c5fd';
      ctx.font = '11px sans-serif';
      ctx.fillText('限高240m · 俯冲峡谷躲高炮', lx + 12, padY + boxH - 10);
    }
  }
}
