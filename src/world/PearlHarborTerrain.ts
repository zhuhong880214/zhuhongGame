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
  addMooredBattleship,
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
  type Vec3,
} from './Fortifications';
import { drawMidwayBriefingMap } from './MidwayTerrain';
import { drawGuadalcanalBriefingMap } from './GuadalcanalTerrain';
import { drawIwoJimaBriefingMap } from './IwoJimaTerrain';
import { drawOkinawaBriefingMap } from './OkinawaTerrain';

export const PEARL_MAP_HALF = 1650;
export const PEARL_BATHY_HALF = 1750;

export const PEARL_LANDMARKS = {
  ford: { x: 0, z: -40, rwy1Yaw: -0.62, rwy2Yaw: 0.94, elev: 6.5 },
  westAirfield: { x: -835, z: 205, yaw: -0.42, elev: 8.2 },
  fuelFarm: { x: 630, z: 455, yaw: 0.55, elev: 7.4 },
  radarHill: { x: 635, z: -815, elev: 74.0 },
  nwWreck: { x: -675, z: -495, yaw: 0.95 },
  swWreck: { x: -245, z: 625, yaw: -0.42 },
  eastWreck: { x: 245, z: -380, yaw: 0.35 },
} as const;

const ATOLL_SPINE_SEGS: readonly [number, number, number, number, number, number][] = [
  [-285, 915, -620, 825, 118, 14],
  [-620, 825, -900, 560, 175, 24],
  [-900, 560, -965, 90, 235, 32],
  [-965, 90, -860, -290, 190, 34],
  [-515, -720, -140, -955, 215, 114],
  [-140, -955, 315, -920, 220, 102],
  [315, -920, 680, -780, 195, 80],
  [680, -780, 995, -240, 215, 84],
  [995, -240, 965, 355, 200, 74],
  [965, 355, 725, 755, 175, 48],
  [725, 755, 285, 920, 122, 18],
];

const AA_SITES: readonly [number, number, number][] = [
  [-210, PEARL_LANDMARKS.ford.elev, -165],
  [160, PEARL_LANDMARKS.ford.elev, 145],
  [-685, PEARL_LANDMARKS.westAirfield.elev, 340],
  [-950, PEARL_LANDMARKS.westAirfield.elev, 35],
  [760, 15, 290],
  [495, 22, -730],
  [-345, 28, 790],
  [365, 24, 795],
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

function rectSDF(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  yaw: number,
  hw: number,
  hl: number
): number {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const dx = px - cx;
  const dz = pz - cz;
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  const qx = Math.abs(lx) - hw;
  const qz = Math.abs(lz) - hl;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

/**
 * Shared Cartesian heightfield & signed coastline distance for Pearl Harbor Atoll.
 * Sculpted with pleated Hawaiian pali ridges, radial V-gullies, and basalt cliff benching.
 */
export function evalPearlHarbor(x: number, z: number): { h: number; coastD: number } {
  if (Math.abs(x) > 1820 || Math.abs(z) > 1820) {
    return { h: -12, coastD: 320 };
  }

  const warp = (fbm2(x * 0.0022 + 3.1, z * 0.0022 + 7.4, 3) - 0.5) * 95;
  const warp2 = (fbm2(x * 0.0046 + 9.2, z * 0.0046 + 1.8, 2) - 0.5) * 34;

  let minD = 9999;
  let peakBoost = 0;
  for (let i = 0; i < ATOLL_SPINE_SEGS.length; i++) {
    const [ax, az, bx, bz, w, pk] = ATOLL_SPINE_SEGS[i];
    const d = distToSegment(x, z, ax, az, bx, bz) - w;
    if (d < minD) {
      minD = d;
      peakBoost = pk;
    } else {
      const inf = Math.exp(-Math.max(0, d + 40) / 140);
      peakBoost = Math.max(peakBoost, pk * inf);
    }
  }

  // SE Fuel Farm peninsula terrace
  const dFuelPen = Math.hypot((x - 630) * 0.92, (z - 455) * 1.12) - 185;
  minD = Math.min(minD, dFuelPen);

  // West Airfield flat apron pad
  const dWestPad =
    rectSDF(x, z, PEARL_LANDMARKS.westAirfield.x, PEARL_LANDMARKS.westAirfield.z, PEARL_LANDMARKS.westAirfield.yaw, 138, 390) -
    42;
  minD = Math.min(minD, dWestPad);

  // Outer barrier islets
  minD = Math.min(minD, Math.hypot(x - 1090, z - 110) - 56);
  minD = Math.min(minD, Math.hypot(x + 1120, z + 520) - 62);

  let coastD = minD + warp * 0.55 + warp2 * 0.65;

  // Central Ford Island inside calm harbor
  const dFord1 = rectSDF(x, z, PEARL_LANDMARKS.ford.x, PEARL_LANDMARKS.ford.z, -0.58, 175, 255) - 52;
  const dFord2 = rectSDF(x, z, PEARL_LANDMARKS.ford.x + 28, PEARL_LANDMARKS.ford.z - 22, 0.96, 135, 195) - 46;
  const fordD = Math.min(dFord1, dFord2) + warp2 * 0.25;
  coastD = Math.min(coastD, fordD);

  // Wide deep Southern Entrance Channel
  const dChan = rectSDF(x, z, 0, 1020, 0, 128, 360);
  if (dChan < 70) {
    coastD = Math.max(coastD, 70 - dChan);
  }

  // NW Shipwreck shallow pass
  const nwDist = Math.hypot(x - PEARL_LANDMARKS.nwWreck.x, z - PEARL_LANDMARKS.nwWreck.z);
  if (nwDist < 175) {
    coastD = Math.max(coastD, 118 - nwDist * 0.58);
  }

  let h = 0;
  if (coastD >= 0) {
    h = -clamp(coastD * 0.08, 0, 12);
    if (nwDist < 160 && h < -1.2) {
      h = mix(h, -1.6, smoothstep(160, 45, nwDist));
    }
  } else {
    const inland = -coastD;
    const beach = smoothstep(0, 22, inland) * 5.2;
    const slopeRise = smoothstep(18, 155, inland);

    // Primary sharp volcanic crest spine + secondary fine erosion
    const ridge = ridged2(x * 0.0046 + 1.9, z * 0.0046 + 5.3, 4);
    const fineRidge = ridged2(x * 0.011 + 6.4, z * 0.011 + 2.1, 3);
    const fine = fbm2(x * 0.012 + 4.4, z * 0.012 + 2.7, 3);

    // Radial cross-pleat Hawaiian pali V-gullies radiating out from harbor center
    const ang = Math.atan2(z + 30, x);
    const pleatWarp = fbm2(x * 0.0034 + 1.7, z * 0.0034 + 8.3, 2) * 3.6;
    const pleatWave = 1 - Math.abs(Math.sin(ang * 14.0 + pleatWarp));
    const paliGully = Math.pow(pleatWave, 1.75); // sharp ridge crests & carved ravines

    const nPeak1 = Math.exp(-((x + 410) ** 2 + (z + 820) ** 2) / (235 * 235)) * 96;
    const nPeak2 = Math.exp(-((x - 160) ** 2 + (z + 940) ** 2) / (225 * 225)) * 78;
    const ePeak = Math.exp(-((x - 990) ** 2 + (z + 220) ** 2) / (215 * 215)) * 64;
    const sePeak = Math.exp(-((x - 935) ** 2 + (z - 390) ** 2) / (190 * 190)) * 50;

    const peaks = (nPeak1 + nPeak2 + ePeak + sePeak) * (0.74 + ridge * 0.28 + paliGully * 0.16);
    const hRaw =
      beach +
      slopeRise * (peakBoost * 0.58 + ridge * 48 + fineRidge * 16 + fine * 12 - (1 - paliGully) * 18 - 10) +
      peaks;

    // Subtle volcanic basalt cliff benching (stepped cooling strata ledges)
    h = hRaw - Math.sin(hRaw * 0.155) * 1.45 * smoothstep(18, 52, hRaw);
  }

  // Flattened key operational plateaus (exact elevations preserved)
  const fordFlat = 1 - smoothstep(-10, 34, fordD);
  if (fordFlat > 0) h = mix(h, PEARL_LANDMARKS.ford.elev, fordFlat);

  const dWestFlat = rectSDF(
    x,
    z,
    PEARL_LANDMARKS.westAirfield.x,
    PEARL_LANDMARKS.westAirfield.z,
    PEARL_LANDMARKS.westAirfield.yaw,
    118,
    378
  );
  const westFlatMask = 1 - smoothstep(0, 68, dWestFlat);
  if (westFlatMask > 0) h = mix(h, PEARL_LANDMARKS.westAirfield.elev, westFlatMask);

  const dFuelFlat = rectSDF(
    x,
    z,
    PEARL_LANDMARKS.fuelFarm.x,
    PEARL_LANDMARKS.fuelFarm.z,
    PEARL_LANDMARKS.fuelFarm.yaw,
    128,
    108
  );
  const fuelFlatMask = 1 - smoothstep(0, 56, dFuelFlat);
  if (fuelFlatMask > 0) h = mix(h, PEARL_LANDMARKS.fuelFarm.elev, fuelFlatMask);

  const radDist = Math.hypot(x - PEARL_LANDMARKS.radarHill.x, z - PEARL_LANDMARKS.radarHill.z);
  if (radDist < 120) {
    const m = 1 - smoothstep(38, 118, radDist);
    h = mix(h, PEARL_LANDMARKS.radarHill.elev, m);
  }

  return { h, coastD };
}

export function samplePearlHarborHeight(x: number, z: number): number {
  return evalPearlHarbor(x, z).h;
}

/**
 * Bakes global 512×512 RGBA bathymetry DataTexture for Pearl Harbor Atoll:
 * R = normalized coast signed distance [-120..+240]
 * G = submerged coral bommie density
 * B = outer barrier-reef breakers (suppressed inside harbor)
 * A = calm inner bay shelter mask
 */
export function bakePearlHarborBathy(): THREE.DataTexture {
  const S = 512;
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++) {
    const z = ((py + 0.5) / S - 0.5) * 2 * PEARL_BATHY_HALF;
    for (let px = 0; px < S; px++) {
      const x = ((px + 0.5) / S - 0.5) * 2 * PEARL_BATHY_HALF;
      const { coastD } = evalPearlHarbor(x, z);
      const r = Math.round(clamp((coastD + 120) / 360, 0, 1) * 255);
      const coral =
        fbm2(x * 0.015 + 3.1, z * 0.015 + 7.4, 3) * 0.65 +
        fbm2(x * 0.045, z * 0.045 + 5.2, 2) * 0.35;
      const g = Math.round(clamp(coral, 0, 1) * 255);
      const radFromCenter = Math.hypot(x, z + 30);
      const insideHarbor = 1 - smoothstep(660, 860, radFromCenter);
      const reefPos = (coastD - (72 + (coral - 0.5) * 32)) / 18;
      const reefBreak = Math.exp(-reefPos * reefPos) * (1 - insideHarbor * 0.88);
      const b = Math.round(clamp(reefBreak, 0, 1) * 255);
      const a = Math.round(clamp(insideHarbor, 0, 1) * 255);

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
 * Playable Pearl Harbor Atoll 3D Scene (strictly 4 Draw Calls total):
 * 1) terrainMesh (N=176 culled pleated heightfield + 135 valley canopy mounds + 48 palms + 56 cliff crags/boulders)
 * 2) runwaysMesh (3 crisp 512×1024 runways + concrete aprons & taxiways w/ polygonOffset)
 * 3) propsMesh (all high-detail buildings, bunded oil tanks, pipelines, cranes, 6 battleships, 4 destroyers, 2 oilers, 3 breached wrecks, bunkers, AA rings, X-braced radar base)
 * 4) radarDishMesh (rotating SCR-270 dipole array)
 */
export class PearlHarborScene {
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

    this.radarDishMesh = new THREE.Mesh(buildRadarDishGeometry(1.25), islandMaterial);
    this.radarDishMesh.position.set(
      PEARL_LANDMARKS.radarHill.x,
      PEARL_LANDMARKS.radarHill.elev + 32.3,
      PEARL_LANDMARKS.radarHill.z
    );

    this.group.add(this.terrainMesh);
    this.group.add(this.runwaysMesh);
    this.group.add(this.propsMesh);
    this.group.add(this.radarDishMesh);
  }

  update(dt: number): void {
    this.radarDishMesh.rotation.y += dt * 0.85;
  }

  checkStructureCollision(
    pos: THREE.Vector3,
    entityRadius: number
  ): { x: number; z: number; radius: number; height: number } | null {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (pos.y > c.baseY + c.height + entityRadius || pos.y < c.baseY - entityRadius) continue;
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const rr = c.radius + entityRadius;
      if (dx * dx + dz * dz <= rr * rr) {
        return { x: c.x, z: c.z, radius: c.radius, height: c.baseY + c.height };
      }
    }
    return null;
  }

  private buildTerrainGeometry(): THREE.BufferGeometry {
    const N = 148;
    const step = (PEARL_MAP_HALF * 2) / N;
    const gb = new GeomBuilder(false);
    const heights = new Float32Array((N + 1) * (N + 1));
    const vIdxMap = new Int32Array((N + 1) * (N + 1));
    vIdxMap.fill(-1);

    for (let iz = 0; iz <= N; iz++) {
      const z = -PEARL_MAP_HALF + iz * step;
      for (let ix = 0; ix <= N; ix++) {
        const x = -PEARL_MAP_HALF + ix * step;
        heights[iz * (N + 1) + ix] = samplePearlHarborHeight(x, z);
      }
    }

    const ensureVert = (ix: number, iz: number): number => {
      const k = iz * (N + 1) + ix;
      if (vIdxMap[k] !== -1) return vIdxMap[k];
      const x = -PEARL_MAP_HALF + ix * step;
      const z = -PEARL_MAP_HALF + iz * step;
      const y = heights[k];
      const hL = ix > 0 ? heights[k - 1] : y;
      const hR = ix < N ? heights[k + 1] : y;
      const hD = iz > 0 ? heights[k - (N + 1)] : y;
      const hU = iz < N ? heights[k + (N + 1)] : y;
      const n = norm3([hL - hR, 2 * step, hD - hU]);
      const slope = 1 - Math.max(0, n[1]);
      const mot = fbm2(x * 0.015 + 2.3, z * 0.015 + 5.1, 3);
      const mot2 = fbm2(x * 0.032 + 6.1, z * 0.032 + 1.4, 2);

      // Multi-zone Hawaiian vertex palette: sand -> scrub -> emerald valley -> olive ridges
      let rgb: RGB;
      if (y < 0.2) {
        rgb = [0.76, 0.70, 0.56];
      } else if (y < 4.4) {
        const t = smoothstep(0.2, 3.0, y);
        rgb = [mix(0.76, 0.90, t), mix(0.68, 0.85, t), mix(0.50, 0.70, t)];
      } else if (y < 11.5) {
        const t = smoothstep(4.4, 10.2, y);
        rgb = [mix(0.84, 0.14, t), mix(0.78, 0.36, t), mix(0.60, 0.14, t)];
      } else {
        const crestT = smoothstep(66, 118, y);
        const valleyR = mix(0.08, 0.18, mot);
        const valleyG = mix(0.25, 0.42, mot);
        const valleyB = mix(0.10, 0.15, mot);
        rgb = [
          mix(valleyR, mix(0.24, 0.34, mot2), crestT * 0.7),
          mix(valleyG, mix(0.42, 0.50, mot2), crestT * 0.55),
          mix(valleyB, mix(0.15, 0.21, mot2), crestT * 0.65),
        ];
      }

      // Hawaiian red-brown volcanic laterite soil on lower/mid steep cuts & NW crater scarps
      const lateriteZone = smoothstep(8, 22, y) * (1 - smoothstep(52, 86, y));
      const lateriteMask = clamp(smoothstep(0.14, 0.34, slope) * lateriteZone * (0.45 + 0.55 * mot2), 0, 0.85);
      rgb = [
        mix(rgb[0], 0.45, lateriteMask),
        mix(rgb[1], 0.24, lateriteMask),
        mix(rgb[2], 0.16, lateriteMask),
      ];

      // Dark weathered basalt cliff rock on steep pali escarpments & sharp peaks
      const rockMask = clamp(
        smoothstep(0.23, 0.46, slope) * smoothstep(6, 18, y) + smoothstep(84, 132, y) * 0.48,
        0,
        1
      );
      rgb = [
        mix(rgb[0], mix(0.26, 0.42, mot), rockMask),
        mix(rgb[1], mix(0.25, 0.38, mot), rockMask),
        mix(rgb[2], mix(0.23, 0.33, mot), rockMask),
      ];

      // Operational concrete/grass pads
      if (rectSDF(x, z, PEARL_LANDMARKS.fuelFarm.x, PEARL_LANDMARKS.fuelFarm.z, PEARL_LANDMARKS.fuelFarm.yaw, 122, 102) < 0) {
        rgb = [0.56, 0.55, 0.51];
      }
      if (
        rectSDF(
          x,
          z,
          PEARL_LANDMARKS.westAirfield.x,
          PEARL_LANDMARKS.westAirfield.z,
          PEARL_LANDMARKS.westAirfield.yaw,
          112,
          365
        ) < 0
      ) {
        rgb = [0.46, 0.49, 0.43];
      }
      if (rectSDF(x, z, PEARL_LANDMARKS.ford.x, PEARL_LANDMARKS.ford.z, -0.58, 168, 245) < 0 && y > 5.8) {
        rgb = [0.48, 0.51, 0.44];
      }

      vIdxMap[k] = gb.vert(x, y, z, n[0], n[1], n[2], rgb, 0);
      return vIdxMap[k];
    };

    for (let iz = 0; iz < N; iz++) {
      for (let ix = 0; ix < N; ix++) {
        const y00 = heights[iz * (N + 1) + ix];
        const y10 = heights[iz * (N + 1) + ix + 1];
        const y01 = heights[(iz + 1) * (N + 1) + ix];
        const y11 = heights[(iz + 1) * (N + 1) + ix + 1];
        if (Math.max(y00, y10, y01, y11) < -7.5) continue;
        const a = ensureVert(ix, iz);
        const b = ensureVert(ix + 1, iz);
        const c = ensureVert(ix, iz + 1);
        const d = ensureVert(ix + 1, iz + 1);
        gb.tri(a, c, d);
        gb.tri(a, d, b);
      }
    }

    const rng = createRng(19411207);

    const sampleSlope = (x: number, z: number): number => {
      const eps = 12;
      const hx = samplePearlHarborHeight(x + eps, z) - samplePearlHarborHeight(x - eps, z);
      const hz = samplePearlHarborHeight(x, z + eps) - samplePearlHarborHeight(x, z - eps);
      return 1 - norm3([-hx, 2 * eps, -hz])[1];
    };

    // 135 multi-scale 7-sided jungle canopy clusters in valleys & foothills (leaving steep cliffs exposed)
    let mounds = 0;
    for (let att = 0; att < 900 && mounds < 135; att++) {
      const x = (rng() - 0.5) * 2380;
      const z = (rng() - 0.5) * 2180;
      const y = samplePearlHarborHeight(x, z);
      if (y < 8.5 || y > 82) continue;
      if (sampleSlope(x, z) > 0.28) continue;
      if (Math.hypot(x - PEARL_LANDMARKS.radarHill.x, z - PEARL_LANDMARKS.radarHill.z) < 62) continue;
      if (rectSDF(x, z, PEARL_LANDMARKS.westAirfield.x, PEARL_LANDMARKS.westAirfield.z, PEARL_LANDMARKS.westAirfield.yaw, 148, 410) < 0) {
        continue;
      }
      if (rectSDF(x, z, PEARL_LANDMARKS.fuelFarm.x, PEARL_LANDMARKS.fuelFarm.z, PEARL_LANDMARKS.fuelFarm.yaw, 142, 128) < 0) {
        continue;
      }
      const rad = 14 + rng() * 20;
      const ry = rad * (0.44 + rng() * 0.28);
      const t = rng();
      const rgb: RGB = [mix(0.08, 0.22, t), mix(0.25, 0.44, t), mix(0.10, 0.17, t)];
      const top = gb.vert(x, y + ry, z, 0, 1, 0, [rgb[0] * 1.14, rgb[1] * 1.15, rgb[2] * 1.04], 2);
      const midR: number[] = [];
      const botR: number[] = [];
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.85 + rng() * 0.3;
        midR.push(gb.vert(x + ca * rad * 0.78 * j, y + ry * 0.52, z + sa * rad * 0.78 * j, ca * 0.62, 0.76, sa * 0.62, rgb, 2));
        botR.push(
          gb.vert(
            x + ca * rad * j,
            y - 5.5,
            z + sa * rad * j,
            ca * 0.85,
            0.25,
            sa * 0.85,
            [rgb[0] * 0.62, rgb[1] * 0.66, rgb[2] * 0.62],
            2
          )
        );
      }
      for (let i = 0; i < 7; i++) {
        const j = (i + 1) % 7;
        gb.outTri(top, midR[i], midR[j], x, y - 1, z);
        gb.outTri(midR[i], botR[i], botR[j], x, y - 1, z);
        gb.outTri(midR[i], botR[j], midR[j], x, y - 1, z);
      }
      mounds++;
    }

    // 48 curved coastal coconut palms along shoreline coves
    let palmsPlaced = 0;
    const addPalm = (bx: number, by: number, bz: number, h: number, leanDirX: number, leanDirZ: number): void => {
      const lean = 0.2 + rng() * 0.28;
      const midX = bx + leanDirX * h * lean * 0.45;
      const midY = by + h * 0.52;
      const midZ = bz + leanDirZ * h * lean * 0.45;
      const topX = bx + leanDirX * h * lean;
      const topY = by + h;
      const topZ = bz + leanDirZ * h * lean;
      const segs = 4;

      const addTrunkSeg = (
        x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
        r0: number, r1: number, cRGB: RGB
      ): void => {
        const ring0: number[] = [];
        const ring1: number[] = [];
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          ring0.push(gb.vert(x0 + ca * r0, y0, z0 + sa * r0, ca, 0.2, sa, cRGB, 0));
          ring1.push(gb.vert(x1 + ca * r1, y1, z1 + sa * r1, ca, 0.2, sa, cRGB, 0));
        }
        const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % segs;
          gb.outTri(ring0[i], ring0[j], ring1[j], mx, my, mz);
          gb.outTri(ring0[i], ring1[j], ring1[i], mx, my, mz);
        }
      };

      addTrunkSeg(bx, by - 1.2, bz, midX, midY, midZ, 0.72, 0.5, [0.40, 0.30, 0.20]);
      addTrunkSeg(midX, midY, midZ, topX, topY, topZ, 0.5, 0.32, [0.48, 0.37, 0.25]);

      const fLen = h * 0.58;
      const baseYaw = rng() * Math.PI * 2;
      for (let f = 0; f < 5; f++) {
        const a = baseYaw + (f / 5) * Math.PI * 2 + (rng() - 0.5) * 0.24;
        const dx = Math.cos(a), dz = Math.sin(a);
        const sx = -dz, sz = dx;
        const lift = 0.16 + (f % 3) * 0.08;
        const leafCol: RGB = f % 2 === 0 ? [0.19, 0.49, 0.15] : [0.29, 0.58, 0.19];
        const tipCol: RGB = [0.34, 0.63, 0.21];
        const pMx = topX + dx * fLen * 0.56;
        const pMy = topY + fLen * lift;
        const pMz = topZ + dz * fLen * 0.56;
        const pTx = topX + dx * fLen;
        const pTy = topY - fLen * 0.26;
        const pTz = topZ + dz * fLen;
        const w = 1.65;
        const v0 = gb.vert(topX, topY, topZ, 0, 1, 0, leafCol, 1);
        const vML = gb.vert(pMx + sx * w, pMy, pMz + sz * w, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vMR = gb.vert(pMx - sx * w, pMy, pMz - sz * w, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
        const vTip = gb.vert(pTx, pTy, pTz, dx * 0.5, 0.4, dz * 0.5, tipCol, 1);
        gb.tri(v0, vML, vMR);
        gb.tri(v0, vMR, vML);
        gb.tri(vML, vTip, vMR);
        gb.tri(vML, vMR, vTip);
      }
    };

    for (let att = 0; att < 650 && palmsPlaced < 48; att++) {
      const x = (rng() - 0.5) * 2180;
      const z = (rng() - 0.5) * 1980;
      const { h, coastD } = evalPearlHarbor(x, z);
      if (coastD > -10 || coastD < -78 || h < 2.4 || h > 16) continue;
      if (rectSDF(x, z, PEARL_LANDMARKS.ford.x, PEARL_LANDMARKS.ford.z, -0.58, 125, 225) < 0) continue;
      if (rectSDF(x, z, PEARL_LANDMARKS.westAirfield.x, PEARL_LANDMARKS.westAirfield.z, PEARL_LANDMARKS.westAirfield.yaw, 140, 410) < 0) continue;
      if (rectSDF(x, z, PEARL_LANDMARKS.fuelFarm.x, PEARL_LANDMARKS.fuelFarm.z, PEARL_LANDMARKS.fuelFarm.yaw, 140, 125) < 0) continue;
      const outA = Math.atan2(z, x) + (rng() - 0.5) * 0.8;
      addPalm(x, h, z, 15 + rng() * 9, Math.cos(outA), Math.sin(outA));
      palmsPlaced++;
    }

    // 56 jagged 3D basalt cliff rock outcrops & coastal sea stacks
    const addRockCrag = (bx: number, by: number, bz: number, s: number, hScale: number): void => {
      const top = gb.vert(bx + (rng() - 0.5) * s * 0.2, by + s * hScale, bz + (rng() - 0.5) * s * 0.2, 0, 1, 0, [0.32, 0.29, 0.27], 0);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + (rng() - 0.5) * 0.28;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.72 + rng() * 0.48;
        mid.push(gb.vert(bx + ca * s * 0.68 * j, by + s * hScale * 0.52, bz + sa * s * 0.68 * j, ca * 0.72, 0.58, sa * 0.72, [0.24, 0.22, 0.20], 0));
        bot.push(gb.vert(bx + ca * s * j, by - 5.5, bz + sa * s * j, ca, 0.1, sa, [0.17, 0.16, 0.15], 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, mid[k], mid[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[k], bot[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[j], mid[j], bx, by - 2, bz);
      }
    };

    // 24 coastal boulders flanking entrance channel spits & barrier islets
    for (let i = 0; i < 24; i++) {
      const sp: readonly [number, number] =
        i < 10
          ? [-250 + (rng() - 0.5) * 140, 880 + (rng() - 0.5) * 90]
          : i < 20
            ? [250 + (rng() - 0.5) * 140, 875 + (rng() - 0.5) * 90]
            : i < 22
              ? [1090 + (rng() - 0.5) * 60, 110 + (rng() - 0.5) * 60]
              : [-1120 + (rng() - 0.5) * 60, -520 + (rng() - 0.5) * 60];
      const bx = sp[0], bz = sp[1];
      const by = Math.max(-0.5, samplePearlHarborHeight(bx, bz));
      addRockCrag(bx, by, bz, 9 + rng() * 14, 0.65);
    }

    // 32 steep mountain pali cliff rock outcrops along NW peaks, North ridge & NE radar bluff
    let crags = 0;
    for (let att = 0; att < 900 && crags < 32; att++) {
      const x = (rng() - 0.5) * 2350;
      const z = -1180 + rng() * 1580;
      const y = samplePearlHarborHeight(x, z);
      if (y < 24 || y > 98) continue;
      if (sampleSlope(x, z) < 0.24) continue;
      if (Math.hypot(x - PEARL_LANDMARKS.radarHill.x, z - PEARL_LANDMARKS.radarHill.z) < 42) continue;
      addRockCrag(x, y, z, 11 + rng() * 16, 0.85 + rng() * 0.45);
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
      // Strict upward (+Y) CCW winding for Three.js FrontSide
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

    // Main runways
    addStrip(PEARL_LANDMARKS.ford.x, PEARL_LANDMARKS.ford.elev + 0.55, PEARL_LANDMARKS.ford.z, PEARL_LANDMARKS.ford.rwy1Yaw, 52, 470);
    addStrip(PEARL_LANDMARKS.ford.x + 12, PEARL_LANDMARKS.ford.elev + 0.62, PEARL_LANDMARKS.ford.z - 10, PEARL_LANDMARKS.ford.rwy2Yaw, 42, 360);
    addStrip(PEARL_LANDMARKS.westAirfield.x, PEARL_LANDMARKS.westAirfield.elev + 0.55, PEARL_LANDMARKS.westAirfield.z, PEARL_LANDMARKS.westAirfield.yaw, 58, 660);

    // Paved concrete parking aprons & connecting taxiways (0 extra Draw Calls)
    addApron(-48, PEARL_LANDMARKS.ford.elev + 0.28, -138, -0.58, 128, 92);
    addApron(92, PEARL_LANDMARKS.ford.elev + 0.28, -22, 0.94, 96, 128);
    addApron(-52, PEARL_LANDMARKS.ford.elev + 0.28, 86, -0.58, 168, 72);
    addApron(-752, PEARL_LANDMARKS.westAirfield.elev + 0.28, 182, PEARL_LANDMARKS.westAirfield.yaw, 112, 495);

    return gb.toBufferGeometry();
  }

  private buildPropsGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const pushCol = (x: number, baseY: number, z: number, radius: number, height: number): void => {
      this.colliders.push({ x, baseY, z, radius, height });
    };

    // ① Ford Island Naval Air Station: hangars, tower, barracks, warehouses & revetted Wildcats
    const fy0 = PEARL_LANDMARKS.ford.elev;
    addHangar(gb, -68, fy0, -125, -0.58, 1.0);
    pushCol(-68, fy0, -125, 18, 17);
    addHangar(gb, -10, fy0, -160, -0.58, 0.92);
    pushCol(-10, fy0, -160, 17, 16);
    addHangar(gb, 108, fy0, -45, 0.94, 0.95);
    pushCol(108, fy0, -45, 17, 16);
    addControlTower(gb, 68, fy0, -105, 0.35, 1.15);
    pushCol(68, fy0, -105, 8.5, 37);

    addBarracks(gb, -118, fy0, -90, -0.58, 34, 11.5);
    pushCol(-118, fy0, -90, 13, 12);
    addBarracks(gb, -148, fy0, -35, -0.58, 32, 11.5);
    pushCol(-148, fy0, -35, 12, 12);
    addWarehouse(gb, 115, fy0, 12, 0.94, 28, 13.5);
    pushCol(115, fy0, 12, 12, 10);
    addWarehouse(gb, 78, fy0, 48, 0.94, 26, 12.5);
    pushCol(78, fy0, 48, 11, 10);

    const fordFighters: readonly [number, number, number][] = [
      [-108, 62, 0.96],
      [-80, 82, 0.96],
      [-52, 102, 0.96],
      [-24, 122, 0.96],
      [22, 118, -0.58],
      [52, 98, -0.58],
    ];
    for (const [fx, fz, fyaw] of fordFighters) {
      addFighterRevetment(gb, fx, fy0, fz, fyaw, 1.0);
      addParkedFighter(gb, fx, fy0 + 0.15, fz + 0.5, fyaw, 1.1);
    }

    // West Airfield compound: tower, hangars, barracks, munitions warehouses & 8 revetted Wildcats
    const wy = PEARL_LANDMARKS.westAirfield.elev;
    const wyaw = PEARL_LANDMARKS.westAirfield.yaw;
    addControlTower(gb, -755, wy, 200, wyaw, 1.1);
    pushCol(-755, wy, 200, 8.2, 35);
    addHangar(gb, -762, wy, 105, wyaw, 1.05);
    pushCol(-762, wy, 105, 18.5, 17);
    addHangar(gb, -722, wy, 295, wyaw, 1.05);
    pushCol(-722, wy, 295, 18.5, 17);
    addHangar(gb, -796, wy, 30, wyaw, 0.95);
    pushCol(-796, wy, 30, 17, 16);

    addBarracks(gb, -708, wy, 165, wyaw, 34, 11.5);
    pushCol(-708, wy, 165, 12, 12);
    addBarracks(gb, -690, wy, 218, wyaw, 34, 11.5);
    pushCol(-690, wy, 218, 12, 12);
    addWarehouse(gb, -735, wy, 40, wyaw, 28, 13.5);
    pushCol(-735, wy, 40, 12, 10);
    addWarehouse(gb, -688, wy, 365, wyaw, 28, 13.5);
    pushCol(-688, wy, 365, 12, 10);

    for (let i = 0; i < 8; i++) {
      const t = -210 + i * 52;
      const fx = -742 + Math.sin(wyaw) * t + 30;
      const fz = 212 + Math.cos(wyaw) * t + 8;
      addFighterRevetment(gb, fx, wy, fz, wyaw + Math.PI * 0.5, 1.05);
      addParkedFighter(gb, fx, wy + 0.15, fz, wyaw + Math.PI * 0.5, 1.18);
    }

    // ⑤ SE Fuel Tank Farm: 8 high-detail oil tanks, 2 bund walls, pump house, warehouses, pipelines & oilers
    const fy = PEARL_LANDMARKS.fuelFarm.elev;
    const fYaw = PEARL_LANDMARKS.fuelFarm.yaw;
    const fc = Math.cos(fYaw);
    const fs = Math.sin(fYaw);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 4; col++) {
        const lx = (row - 0.5) * 46;
        const lz = (col - 1.5) * 46;
        const tx = PEARL_LANDMARKS.fuelFarm.x + lx * fc + lz * fs;
        const tz = PEARL_LANDMARKS.fuelFarm.z - lx * fs + lz * fc;
        addOilTank(gb, tx, fy, tz, fYaw, 1.02);
        pushCol(tx, fy, tz, 17.5, 22.5);
      }
      const bLx = (row - 0.5) * 46;
      const bx = PEARL_LANDMARKS.fuelFarm.x + bLx * fc;
      const bz = PEARL_LANDMARKS.fuelFarm.z - bLx * fs;
      addTankBundWall(gb, bx, fy, bz, fYaw, 21.5, 92.5, 2.5);
    }

    // Pump House & 2 Supply Warehouses flanking fuel farm
    addWarehouse(gb, 558, fy, 468, fYaw, 22, 12, 0.9);
    addWarehouse(gb, 702, fy, 392, fYaw, 26, 13, 0.95);
    addBarracks(gb, 705, fy, 505, fYaw + Math.PI * 0.5, 28, 10.5, 0.92);

    // Refueling Piers, dock crane, silver elevated pipelines & 2 moored Fleet Oilers
    addPier(gb, 448, 0, 404, 1.12, 16, 118);
    addDockCrane(gb, 465, 3.0, 396, 1.12, 1.0);
    addPier(gb, 508, 0, 334, 1.12, 14, 98);
    addPipelineSegment(gb, 578, fy + 2.2, 434, 465, 4.4, 396, 0.85);
    addPipelineSegment(gb, 578, fy + 2.2, 428, 514, 4.4, 332, 0.80);
    addPipelineSegment(gb, 608, fy + 2.2, 400, 520, 4.4, 336, 0.72);

    const oilers: readonly [number, number, number, number, number][] = [
      [382, 410, 1.12, 86, 13],
      [464, 302, 1.12, 82, 12.5],
    ];
    for (const [ox, oz, yaw, len, beam] of oilers) {
      addMooredOiler(gb, ox, 0, oz, yaw, len, beam);
      pushCol(ox, 0, oz, beam * 1.15, 17);
    }

    // ③ Concrete Pillbox Bunkers around entrance spits & hills
    const bunkers: readonly [number, number, number][] = [
      [-265, 895, 0.25],
      [275, 890, -0.25],
      [-515, -675, 0.5],
      [535, -750, -0.4],
      [785, 515, -1.1],
      [-835, -245, 0.85],
    ];
    for (const [bx, bz, yaw] of bunkers) {
      const by = Math.max(2, samplePearlHarborHeight(bx, bz));
      addBunker(gb, bx, by, bz, yaw, 1.15);
    }

    // ② 8 Friendly Ring AA Battery Bases + Twin AA Gun Heads
    for (let i = 0; i < AA_SITES.length; i++) {
      const [ax, , az] = AA_SITES[i];
      const groundY = Math.max(2.0, samplePearlHarborHeight(ax, az));
      const yaw = i * 0.9 - 0.5;
      addAABatteryBase(gb, ax, groundY, az, yaw, 1.1);
      addAAGunHead(gb, ax, groundY + 2.8, az, yaw, 1.1);
      this.aaPositions.push([ax, groundY + 7.5, az]);
    }

    // ④ NE X-Braced Radar Tower base
    addRadarTowerBase(gb, PEARL_LANDMARKS.radarHill.x, PEARL_LANDMARKS.radarHill.elev, PEARL_LANDMARKS.radarHill.z, -0.4, 1.25);
    pushCol(PEARL_LANDMARKS.radarHill.x, PEARL_LANDMARKS.radarHill.elev, PEARL_LANDMARKS.radarHill.z, 11, 46);

    // ⑥ Half-Sunk Breached Shipwrecks
    addShipwreck(gb, PEARL_LANDMARKS.nwWreck.x, 0, PEARL_LANDMARKS.nwWreck.z, PEARL_LANDMARKS.nwWreck.yaw, 1.45, 0.44);
    pushCol(PEARL_LANDMARKS.nwWreck.x, 0, PEARL_LANDMARKS.nwWreck.z, 20, 44);
    addShipwreck(gb, PEARL_LANDMARKS.swWreck.x, 0, PEARL_LANDMARKS.swWreck.z, PEARL_LANDMARKS.swWreck.yaw, 1.1, -0.38);
    pushCol(PEARL_LANDMARKS.swWreck.x, 0, PEARL_LANDMARKS.swWreck.z, 16, 32);
    addShipwreck(gb, PEARL_LANDMARKS.eastWreck.x, 0, PEARL_LANDMARKS.eastWreck.z, PEARL_LANDMARKS.eastWreck.yaw, 1.15, 0.36);
    pushCol(PEARL_LANDMARKS.eastWreck.x, 0, PEARL_LANDMARKS.eastWreck.z, 16, 34);

    // Battleship Row moored battleships + piers + 2 hammerhead cranes (Ford Island outer quays)
    addPier(gb, 308, 0, 28, 1.57, 16, 134);
    addDockCrane(gb, 328, 3.0, 28, 1.57, 1.05);
    addPier(gb, 274, 0, -145, 1.15, 15, 118);
    addDockCrane(gb, 290, 3.0, -152, 1.15, 0.95);
    addPier(gb, -262, 0, -40, 1.57, 15, 118);

    const battleships: readonly [number, number, number, number, number][] = [
      [352, -45, -0.08, 118, 17],
      [392, -62, -0.08, 112, 16.5],
      [360, 95, 0.25, 110, 16],
      [404, 115, 0.25, 104, 15.5],
      [-282, 65, -0.58, 108, 16],
      [-202, -364, 0.96, 106, 15.5],
    ];
    for (const [sx, sz, yaw, len, beam] of battleships) {
      addMooredBattleship(gb, sx, 0, sz, yaw, len, beam);
      pushCol(sx, 0, sz, beam * 1.15, 22);
    }

    // West Anchorage pier + 4 moored Destroyers in echelon between West Airfield and Ford Island
    addPier(gb, -645, 0, 96, 1.57, 14, 155);
    const destroyers: readonly [number, number, number, number, number][] = [
      [-545, -18, -0.42, 84, 10],
      [-525, 56, -0.42, 82, 10],
      [-505, 130, -0.42, 80, 9.8],
      [-485, 204, -0.42, 78, 9.6],
    ];
    for (const [dx, dz, yaw, len, beam] of destroyers) {
      addMooredDestroyer(gb, dx, 0, dz, yaw, len, beam);
      pushCol(dx, 0, dz, beam * 1.2, 16);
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
 * Renders the responsive 2D War-Room Tactical Briefing Map shared directly with
 * the live 3D terrain heightfield (with directional sun hillshading & moored fleet icons).
 */
export function renderTacticalBriefingMap(
  canvas: HTMLCanvasElement,
  mapId: 'pearl_harbor' | 'midway_atoll' | 'guadalcanal' | 'iwo_jima' | 'okinawa' | 'classic_fleet'
): void {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(280, Math.round(rect.width || 520));
  const cssH = Math.max(180, Math.round(rect.height || 300));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(cssW * dpr);
  const H = Math.round(cssH * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  const vw = cssW;
  const vh = cssH;

  ctx.fillStyle = '#09233d';
  ctx.fillRect(0, 0, vw, vh);

  if (mapId === 'midway_atoll') {
    drawMidwayBriefingMap(ctx, vw, vh);
    ctx.restore();
    return;
  }
  if (mapId === 'guadalcanal') {
    drawGuadalcanalBriefingMap(ctx, vw, vh);
    ctx.restore();
    return;
  }
  if (mapId === 'iwo_jima') {
    drawIwoJimaBriefingMap(ctx, vw, vh);
    ctx.restore();
    return;
  }
  if (mapId === 'okinawa') {
    drawOkinawaBriefingMap(ctx, vw, vh);
    ctx.restore();
    return;
  }

  const narrow = vw < 520;
  const mapH = narrow ? vh - 54 : vh;
  const span = mapId === 'pearl_harbor' ? 2700 : 3400;
  const scale = narrow
    ? Math.min(vw * 0.90, (mapH - 10) * 0.92) / span
    : Math.min(vw * 0.72, vh * 0.90) / span;
  const cx = narrow ? vw * 0.50 : vw * 0.39;
  const cy = narrow ? mapH * 0.50 : vh * 0.50;
  const to2D = (wx: number, wz: number): [number, number] => [cx + wx * scale, cy + wz * scale];

  if (mapId === 'pearl_harbor') {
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
        const { h, coastD } = evalPearlHarbor(wx, wz);
        const o = (py * imgS + px) * 4;
        if (h > 0.2) {
          const hE = evalPearlHarbor(wx + eps, wz).h;
          const hS = evalPearlHarbor(wx, wz + eps).h;
          const nx = h - hE;
          const nz = h - hS;
          const ny = eps * 0.85;
          const nl = Math.hypot(nx, ny, nz) || 1;
          const shade = clamp(((nx * 0.55 + ny * 0.74 - nz * 0.38) / nl) * 0.85 + 0.32, 0.42, 1.32);
          const slope = 1 - ny / nl;
          const t = clamp(h / 120, 0, 1);
          const rBase = mix(mix(56, 98, t), 118, smoothstep(0.18, 0.45, slope) * 0.55);
          const gBase = mix(mix(106, 86, t), 88, smoothstep(0.18, 0.45, slope) * 0.55);
          const bBase = mix(mix(48, 56, t), 64, smoothstep(0.18, 0.45, slope) * 0.55);
          img.data[o] = Math.round(clamp(rBase * shade, 0, 255));
          img.data[o + 1] = Math.round(clamp(gBase * shade, 0, 255));
          img.data[o + 2] = Math.round(clamp(bBase * shade, 0, 255));
          img.data[o + 3] = 255;
        } else if (coastD < 120) {
          const s = 1 - smoothstep(0, 120, coastD);
          img.data[o] = Math.round(mix(12, 34, s));
          img.data[o + 1] = Math.round(mix(48, 126, s));
          img.data[o + 2] = Math.round(mix(86, 138, s));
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
  } else {
    const islands: readonly [number, number, number][] = [
      [920, -1150, 220],
      [-1320, -780, 250],
      [1420, 860, 195],
      [-960, 1220, 210],
    ];
    for (const [ix, iz, rad] of islands) {
      const [px, py] = to2D(ix, iz);
      ctx.fillStyle = 'rgba(34, 126, 138, 0.55)';
      ctx.beginPath();
      ctx.arc(px, py, (rad + 100) * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4f7c3c';
      ctx.beginPath();
      ctx.arc(px, py, rad * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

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

  const tag = (tx: number, ty: number, txt: string, col = '#fef3c7'): void => {
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(txt).width + 10;
    const clx = clamp(tx, w * 0.5 + 4, (narrow ? vw : vw - 186) - w * 0.5 - 4);
    const cly = clamp(ty, 14, mapH - 8);
    ctx.fillStyle = 'rgba(8,20,34,0.78)';
    ctx.fillRect(clx - w * 0.5, cly - 11, w, 16);
    ctx.fillStyle = col;
    ctx.fillText(txt, clx, cly + 1);
  };

  if (mapId === 'pearl_harbor') {
    const drawRwy = (wx: number, wz: number, yaw: number, w: number, l: number): void => {
      const [px, py] = to2D(wx, wz);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(yaw);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, w * scale, l * scale);
      ctx.restore();
    };
    drawRwy(PEARL_LANDMARKS.ford.x, PEARL_LANDMARKS.ford.z, -PEARL_LANDMARKS.ford.rwy1Yaw, 52, 470);
    drawRwy(PEARL_LANDMARKS.ford.x + 12, PEARL_LANDMARKS.ford.z - 10, -PEARL_LANDMARKS.ford.rwy2Yaw, 42, 360);
    drawRwy(PEARL_LANDMARKS.westAirfield.x, PEARL_LANDMARKS.westAirfield.z, -PEARL_LANDMARKS.westAirfield.yaw, 58, 660);

    // Miniature moored warship silhouettes (Battleship Row, West Anchorage, SE Fuel Oilers)
    const drawShipMark = (wx: number, wz: number, yaw: number, len: number, beam: number, col: string): void => {
      const [px, py] = to2D(wx, wz);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(-yaw);
      ctx.fillStyle = col;
      ctx.fillRect(-beam * 0.5 * scale, -len * 0.5 * scale, Math.max(2.5, beam * scale), Math.max(6, len * scale));
      ctx.restore();
    };
    for (const [sx, sz, yaw, len, beam] of [
      [352, -45, -0.08, 118, 17], [392, -62, -0.08, 112, 16.5], [360, 95, 0.25, 110, 16],
      [404, 115, 0.25, 104, 15.5], [-282, 65, -0.58, 108, 16], [-202, -364, 0.96, 106, 15.5],
    ] as const) {
      drawShipMark(sx, sz, yaw, len, beam, '#93c5fd');
    }
    for (const [dx, dz, yaw] of [[-545, -18, -0.42], [-525, 56, -0.42], [-505, 130, -0.42], [-485, 204, -0.42]] as const) {
      drawShipMark(dx, dz, yaw, 80, 10, '#a5f3fc');
    }
    for (const [ox, oz, yaw] of [[382, 410, 1.12], [464, 302, 1.12]] as const) {
      drawShipMark(ox, oz, yaw, 84, 13, '#fcd34d');
    }

    const [rx, ry] = to2D(PEARL_LANDMARKS.radarHill.x, PEARL_LANDMARKS.radarHill.z);
    ctx.strokeStyle = 'rgba(255, 198, 92, 0.72)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(rx, ry, 260 * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
    ctx.fill();

    const [fx, fy] = to2D(PEARL_LANDMARKS.fuelFarm.x, PEARL_LANDMARKS.fuelFarm.z);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.rect(fx - 6, fy - 6, 12, 12);
    ctx.fill();
    ctx.stroke();

    const [wx, wy] = to2D(PEARL_LANDMARKS.nwWreck.x, PEARL_LANDMARKS.nwWreck.z);
    ctx.strokeStyle = '#ff9f43';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wx - 5, wy - 5);
    ctx.lineTo(wx + 5, wy + 5);
    ctx.moveTo(wx + 5, wy - 5);
    ctx.lineTo(wx - 5, wy + 5);
    ctx.stroke();

    const drawWaveArrow = (x0: number, z0: number, x1: number, z1: number): void => {
      const [ax, ay] = to2D(x0, z0);
      const [bx, by] = to2D(x1, z1);
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 1.8;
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
    drawWaveArrow(-160, -1180, -30, -320);
    drawWaveArrow(260, -1160, 80, -280);
    drawWaveArrow(890, -980, 620, 260);

    const [sx, sy] = to2D(0, 1080);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - (narrow ? 34 : 46));
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    const tipY = sy - (narrow ? 42 : 54);
    ctx.beginPath();
    ctx.moveTo(sx, tipY);
    ctx.lineTo(sx - 5.5, tipY + 12);
    ctx.lineTo(sx + 5.5, tipY + 12);
    ctx.closePath();
    ctx.fill();

    const [fordX, fordY] = to2D(0, -40);
    tag(fordX, fordY - 12, '福特岛机场', '#f8fbff');
    tag(fx, fy + 18, '油罐区×8', '#fca5a5');
    tag(rx, ry - 14, '雷达站', '#fde68a');
    tag(wx, wy - 14, '沉船浅滩', '#fdba74');
    tag(sx, sy + 14, narrow ? '我方入场' : '南航道入场', '#7dd3fc');
  } else {
    const fleet: readonly [number, number, string, string][] = [
      [-360, -260, '#ff6b6b', '驱逐舰-1'],
      [390, -320, '#ff6b6b', '驱逐舰-2'],
      [165, -640, '#ff9f43', '巡洋舰'],
      [-195, -780, '#ffbe55', '敌军航母'],
    ];
    for (const [fx, fz, col, lbl] of fleet) {
      const [px, py] = to2D(fx, fz);
      ctx.fillStyle = col;
      ctx.fillRect(px - 6, py - 4, 12, 8);
      tag(px, py - 12, lbl, '#fed7aa');
    }
    const [sx, sy] = to2D(0, 580);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - 42);
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 50);
    ctx.lineTo(sx - 5.5, sy - 38);
    ctx.lineTo(sx + 5.5, sy - 38);
    ctx.closePath();
    ctx.fill();
    tag(sx, sy + 16, '我方出击航向', '#7dd3fc');
  }

  const legendItems: readonly [string, string][] =
    mapId === 'pearl_harbor'
      ? [
          ['#f87171', '--- 敌机三波航线'],
          ['#38bdf8', '▲ 南航道入场'],
          ['#93c5fd', '▮ 战列舰×6 · 驱逐舰×4'],
          ['#fca5a5', '■ 储油罐×8 · 油轮×2'],
          ['#fde68a', '● 预警雷达站'],
          ['#fdba74', '× 沉船暗礁'],
        ]
      : [
          ['#ffbe55', '■ 敌军航母'],
          ['#ff9f43', '■ 重巡洋舰'],
          ['#ff6b6b', '■ 驱逐舰×2'],
          ['#38bdf8', '▲ 我方出击'],
          ['#6ee7b7', '● 火山岛屿'],
          ['#93c5fd', '360° 海空战区'],
        ];

  if (narrow) {
    const by = mapH + 2;
    const bh = vh - by - 2;
    ctx.fillStyle = 'rgba(7, 20, 34, 0.90)';
    ctx.fillRect(4, by, vw - 8, bh);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.strokeRect(4, by, vw - 8, bh);
    ctx.textAlign = 'left';
    ctx.font = '12px sans-serif';
    const colW = (vw - 20) / 3;
    legendItems.forEach(([col, txt], i) => {
      const c = i % 3;
      const r = Math.floor(i / 3);
      ctx.fillStyle = col;
      ctx.fillText(txt.slice(0, 7), 12 + c * colW, by + 18 + r * 22);
    });
  } else {
    const lx = vw - 180;
    const padY = vh < 190 ? 6 : 10;
    const boxH = vh - padY * 2;
    ctx.fillStyle = 'rgba(7, 20, 34, 0.88)';
    ctx.fillRect(lx, padY, 170, boxH);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.strokeRect(lx, padY, 170, boxH);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(mapId === 'pearl_harbor' ? '珍珠港环礁 · 海图' : '经典海战 · 海图', lx + 12, padY + 20);
    const showFooter = vh >= 235;
    const listTop = padY + 42;
    const listBot = padY + boxH - (showFooter ? 28 : 10);
    const rowStep = Math.max(15, Math.min(25, (listBot - listTop) / Math.max(1, legendItems.length - 0.5)));
    ctx.font = '12px sans-serif';
    legendItems.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, lx + 12, listTop + i * rowStep);
    });
    if (showFooter) {
      ctx.fillStyle = '#93c5fd';
      ctx.fillText(mapId === 'pearl_harbor' ? '第1波港内 → 第3波外海' : '全歼 5 敌机与 4 舰', lx + 12, padY + boxH - 10);
    }
  }

  ctx.restore();
}

export type { Vec3 };
