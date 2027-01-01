import * as THREE from 'three';
import {
  addAABatteryBase,
  addAAGunHead,
  addBarracks,
  addBunker,
  addControlTower,
  addFighterRevetment,
  addHangar,
  addOilTank,
  addParkedFighter,
  addRadarTowerBase,
  addShipwreck,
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

export const IWO_JIMA_MAP_HALF = 1650;
export const IWO_JIMA_BATHY_HALF = 1760;

export const IWO_JIMA_LANDMARKS = {
  volcanoCenter: { x: -35, z: 35, craterRadius: 118, rimElev: 206, lavaElev: 132 },
  // NE diagonal airfield oriented NW-SE matching photo-2.jpg
  airfield: { x: 425, z: -435, rwyYaw: -0.72, elev: 14.0 },
  commandPost: { x: 355, z: 255, elev: 22.0 },
  radarSite: { x: 392, z: 215, elev: 24.5 },
  swBeach: { x: -585, z: 425 },
} as const;

// Ring of 7 Coastal AA/Artillery strongpoints around Iwo Jima perimeter (matching photo-2.jpg ①~⑦)
export const IWO_JIMA_RING_AA_SITES: readonly [number, number][] = [
  [-405, -285], // ① NW
  [-125, -625], // ② N
  [690, -295],  // ③ NE
  [585, 130],   // ④ E
  [505, 555],   // ⑤ SE
  [-365, 625],  // ⑥ SW
  [-615, 195],  // ⑦ W
];

// Two glowing lava fissure streams flowing SE from the central caldera
export const IWO_JIMA_LAVA_FLOWS: readonly (readonly [number, number][])[] = [
  [
    [15, 95],
    [78, 165],
    [142, 232],
    [225, 310],
    [295, 395],
    [352, 468],
  ],
  [
    [52, 62],
    [138, 118],
    [212, 185],
    [278, 268],
  ],
];

// Shallow volcanic reef rocks flanking SW, W, and SE approaches
const REEF_ROCKS: readonly [number, number, number, number][] = [
  [-815, 290, 38, 14],
  [-845, 55, 34, 12],
  [-745, -185, 30, 10],
  [795, 520, 42, 15],
  [740, 625, 28, 10],
  [-240, 825, 32, 11],
  [480, 790, 30, 10],
];

// SW coastal landing craft / wrecked hulls for visual storytelling
const WRECK_SITES: readonly [number, number, number, number, number][] = [
  [-765, 515, 0.72, 1.18, 0.28],
  [-840, 415, 0.56, 1.05, -0.24],
  [825, 425, -0.64, 1.22, 0.34],
];

// 2D deterministic hash & smooth noise
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uz);
}

function fbm2(x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / (norm || 1);
}

function distToSeg(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const l2 = dx * dx + dz * dz || 1;
  const t = clamp(((px - x0) * dx + (pz - z0) * dz) / l2, 0, 1);
  return Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t));
}

function evalLavaProximity(x: number, z: number): number {
  let best = 9999;
  for (const flow of IWO_JIMA_LAVA_FLOWS) {
    for (let i = 0; i < flow.length - 1; i++) {
      const d = distToSeg(x, z, flow[i][0], flow[i][1], flow[i + 1][0], flow[i + 1][1]);
      if (d < best) best = d;
    }
  }
  return best;
}

export interface IwoJimaSample {
  h: number;
  coastD: number; // < 0 on land, > 0 in sea
  reefSdf: number;
  lavaDist: number;
  craterDist: number;
}

function inAirfieldPad(x: number, z: number): number {
  const af = IWO_JIMA_LANDMARKS.airfield;
  const c = Math.cos(-af.rwyYaw);
  const s = Math.sin(-af.rwyYaw);
  const dx = x - af.x;
  const dz = z - af.z;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  // Signed box distance around runway + dispersal apron
  const bx = Math.abs(lx) - 115;
  const bz = Math.abs(lz) - 315;
  return Math.max(bx, bz);
}

/**
 * Shared deterministic heightfield for Iwo Jima Volcano Ring Battery:
 * - Roughly rounded-triangular volcanic island centered near (30, -35)
 * - Tall central Mount Suribachi volcano with glowing recessed caldera
 * - Flattened NE airfield plateau & SE command bunker terrace
 * - Black volcanic sand beaches & coastal reef shelves
 */
export function evalIwoJima(x: number, z: number): IwoJimaSample {
  const nCoast = (fbm2(x * 0.0028 + 4.1, z * 0.0028 - 2.3, 4) - 0.5) * 185;
  const nDetail = (fbm2(x * 0.011 - 1.7, z * 0.011 + 5.4, 3) - 0.5) * 18;

  // Main pear-shaped island lobe (broader NE for airfield, tapering SW toward Mt. Suribachi)
  const ux = (x - 45) / 760;
  const uz = (z + 25) / 735;
  const mainD = (Math.hypot(ux, uz) - 1.0) * 690;

  // NE airfield lobe extension
  const neD = (Math.hypot((x - 435) / 410, (z + 445) / 380) - 1.0) * 340;
  // SW black-sand landing beach peninsula
  const swD = (Math.hypot((x + 410) / 330, (z - 420) / 310) - 1.0) * 285;
  // SE coastal shelf supporting command post & battery ⑤
  const seD = (Math.hypot((x - 360) / 310, (z - 330) / 290) - 1.0) * 265;

  // Smooth union of lobes
  const kSmooth = 155;
  const smin = (a: number, b: number): number => {
    const h = clamp(0.5 + (0.5 * (b - a)) / kSmooth, 0, 1);
    return mix(b, a, h) - kSmooth * h * (1 - h);
  };
  const coastD = smin(smin(smin(mainD, neD), swD), seD) + nCoast;

  // Coastal reef distance field
  let reefSdf = 9999;
  for (let i = 0; i < REEF_ROCKS.length; i++) {
    const r = REEF_ROCKS[i];
    const d = Math.hypot(x - r[0], z - r[1]) - r[2];
    if (d < reefSdf) reefSdf = d;
  }

  const vc = IWO_JIMA_LANDMARKS.volcanoCenter;
  const craterDist = Math.hypot(x - vc.x, z - vc.z);
  const lavaDist = evalLavaProximity(x, z);

  // Base seafloor / coastal elevation
  let h = -12.0;
  if (coastD < 260) {
    const landT = smoothstep(45, -145, coastD);
    const terrace = smoothstep(-25, -240, coastD);
    h = mix(-10.5, 13.5, landT) + terrace * 14.0 + nDetail * smoothstep(20, -90, coastD);
  }

  // Slight reef rock shoals offshore
  if (reefSdf < 28) {
    const rH = mix(8.5, -2.5, smoothstep(-20, 28, reefSdf));
    h = Math.max(h, rH);
  }

  // Central Volcanic Cone & Recessed Caldera
  if (craterDist < 480) {
    const ang = Math.atan2(z - vc.z, x - vc.x);
    const radialRidges = (Math.sin(ang * 7.0 + fbm2(x * 0.008, z * 0.008, 2) * 3.0) * 0.5 + 0.5) * 18.0;
    const coneT = 1.0 - smoothstep(vc.craterRadius, 470, craterDist);
    const coneH = Math.pow(coneT, 1.32) * (vc.rimElev - 18) + radialRidges * smoothstep(vc.craterRadius * 0.9, 220, craterDist) * (1 - coneT * 0.35);

    // Carve glowing caldera bowl inside rim
    const bowlT = 1.0 - smoothstep(28, vc.craterRadius * 1.08, craterDist);
    const rimSharp = Math.exp(-Math.pow((craterDist - vc.craterRadius) / 42, 2)) * 24.0;
    const volcanicH = 22.0 + coneH + rimSharp - bowlT * 96.0;

    // Slight channel carved along SE lava fissures
    const lavaCarve = lavaDist < 34 ? (1.0 - smoothstep(6, 34, lavaDist)) * 10.5 : 0;
    h = Math.max(h, volcanicH - lavaCarve);
  }

  // Flatten NE airfield plateau so runway & hangars sit cleanly
  const afDist = inAirfieldPad(x, z);
  if (afDist < 95 && coastD < -18) {
    const flatT = 1.0 - smoothstep(-10, 95, afDist);
    h = mix(h, IWO_JIMA_LANDMARKS.airfield.elev, flatT * 0.94);
  }

  // Flatten SE command post plateau
  const cpDist = Math.hypot(x - IWO_JIMA_LANDMARKS.commandPost.x, z - IWO_JIMA_LANDMARKS.commandPost.z);
  if (cpDist < 120) {
    const cpT = 1.0 - smoothstep(48, 120, cpDist);
    h = mix(h, IWO_JIMA_LANDMARKS.commandPost.elev, cpT * 0.85);
  }

  // Keep ring AA battery pads reasonably flat
  for (let i = 0; i < IWO_JIMA_RING_AA_SITES.length; i++) {
    const [ax, az] = IWO_JIMA_RING_AA_SITES[i];
    const ad = Math.hypot(x - ax, z - az);
    if (ad < 52) {
      const target = 16.0;
      const at = 1.0 - smoothstep(18, 52, ad);
      h = mix(h, Math.max(h, target), at * 0.65);
    }
  }

  // Keep offshore deep outside island rim
  if (coastD > 20 && reefSdf > 24) {
    h = Math.min(h, mix(0.2, -12.0, smoothstep(20, 140, coastD)));
  }

  return { h, coastD, reefSdf, lavaDist, craterDist };
}

export function sampleIwoJimaHeight(x: number, z: number): number {
  return evalIwoJima(x, z).h;
}

export function bakeIwoJimaBathy(): THREE.DataTexture {
  const S = 512;
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++) {
    const wz = ((py + 0.5) / S - 0.5) * 2 * IWO_JIMA_BATHY_HALF;
    for (let px = 0; px < S; px++) {
      const wx = ((px + 0.5) / S - 0.5) * 2 * IWO_JIMA_BATHY_HALF;
      const { coastD, reefSdf } = evalIwoJima(wx, wz);
      // Darker sapphire Pacific surf around volcanic black sand, bright turquoise around reef shelves
      const shallowRaw = 1 - smoothstep(-10, 130, Math.min(coastD, reefSdf + 20));
      const foam = 1 - smoothstep(0, 26, Math.abs(Math.min(coastD, reefSdf)));
      const deepDist = clamp(Math.min(coastD, reefSdf) / 160, 0, 1);
      const o = (py * S + px) * 4;
      data[o] = Math.round(clamp(shallowRaw * 255, 0, 255));
      data[o + 1] = Math.round(clamp(foam * 215, 0, 255));
      data[o + 2] = Math.round(clamp(deepDist * 255, 0, 255));
      data[o + 3] = 255;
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

interface PlumePuff {
  phase: number;
  speed: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
  spin: number;
}

/**
 * Playable M4 Iwo Jima Volcano Ring Battery 3D Scene (6 Draw Calls total):
 * 1) terrainMesh (N=152 volcanic cone + black-sand beaches + scrub + boulders)
 * 2) runwaysMesh (NE concrete fighter runway + aprons)
 * 3) propsMesh (airfield base, 7 ring AA batteries, underground command post, wrecks)
 * 4) radarDishMesh (rotating early-warning radar atop command post)
 * 5) lavaMesh (pulsing molten caldera pool + 2 glowing SE lava fissure ribbons)
 * 6) plumeMesh (instanced rising volcanic ash/smoke column drifting NE)
 */
export class IwoJimaScene {
  readonly group = new THREE.Group();
  readonly colliders: GroundCollider[] = [];
  readonly aaPositions: [number, number, number][] = [];

  private readonly terrainMesh: THREE.Mesh;
  private readonly runwaysMesh: THREE.Mesh;
  private readonly propsMesh: THREE.Mesh;
  private readonly radarDishMesh: THREE.Mesh;
  private readonly lavaMesh: THREE.Mesh;
  private readonly lavaMat: THREE.MeshBasicMaterial;
  private readonly plumeMesh: THREE.InstancedMesh;
  private readonly plumeMat: THREE.MeshBasicMaterial;
  private readonly plumePuffs: PlumePuff[] = [];
  private readonly runwayTex: THREE.CanvasTexture;
  private readonly runwayMat: THREE.MeshStandardMaterial;

  private elapsed = 0;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();

  constructor(islandMaterial: THREE.ShaderMaterial) {
    this.terrainMesh = new THREE.Mesh(this.buildTerrainGeometry(), islandMaterial);
    this.terrainMesh.frustumCulled = false;

    this.runwayTex = createRunwayTexture();
    this.runwayMat = new THREE.MeshStandardMaterial({
      map: this.runwayTex,
      roughness: 0.88,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.runwaysMesh = new THREE.Mesh(this.buildRunwaysGeometry(), this.runwayMat);
    this.runwaysMesh.frustumCulled = false;

    this.propsMesh = new THREE.Mesh(this.buildPropsGeometry(), islandMaterial);
    this.propsMesh.frustumCulled = false;

    this.radarDishMesh = new THREE.Mesh(buildRadarDishGeometry(1.15), islandMaterial);
    this.radarDishMesh.position.set(
      IWO_JIMA_LANDMARKS.radarSite.x,
      IWO_JIMA_LANDMARKS.radarSite.elev + 30.0,
      IWO_JIMA_LANDMARKS.radarSite.z
    );

    this.lavaMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.lavaMesh = new THREE.Mesh(this.buildLavaGeometry(), this.lavaMat);
    this.lavaMesh.frustumCulled = false;

    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    this.plumeMat = new THREE.MeshBasicMaterial({
      color: 0x3b3634,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const puffCount = 16;
    this.plumeMesh = new THREE.InstancedMesh(puffGeo, this.plumeMat, puffCount);
    this.plumeMesh.frustumCulled = false;
    const rng = createRng(19450219);
    for (let i = 0; i < puffCount; i++) {
      this.plumePuffs.push({
        phase: i / puffCount,
        speed: 0.055 + rng() * 0.025,
        driftX: 185 + rng() * 90,
        driftZ: -165 - rng() * 80,
        baseScale: 24 + rng() * 14,
        spin: (rng() - 0.5) * 0.8,
      });
    }
    this.updatePlume(0);

    this.group.add(this.terrainMesh);
    this.group.add(this.runwaysMesh);
    this.group.add(this.propsMesh);
    this.group.add(this.radarDishMesh);
    this.group.add(this.lavaMesh);
    this.group.add(this.plumeMesh);
  }

  update(dt: number): void {
    this.elapsed += dt;
    this.radarDishMesh.rotation.y += dt * 0.82;
    const pulse = 0.88 + Math.sin(this.elapsed * 2.1) * 0.14;
    this.lavaMat.color.setRGB(pulse * 1.15, pulse * 0.88, pulse * 0.72);
    this.updatePlume(dt);
  }

  private updatePlume(dt: number): void {
    const vc = IWO_JIMA_LANDMARKS.volcanoCenter;
    for (let i = 0; i < this.plumePuffs.length; i++) {
      const p = this.plumePuffs[i];
      p.phase = (p.phase + dt * p.speed) % 1;
      const t = p.phase;
      const rise = t * 245;
      const sway = Math.sin(this.elapsed * 0.7 + i * 1.3) * 14 * t;
      this.tmpPos.set(
        vc.x + p.driftX * t * t + sway,
        vc.lavaElev + 28 + rise,
        vc.z + p.driftZ * t * t + sway * 0.6
      );
      const s = p.baseScale * (0.65 + t * 2.15) * Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.82);
      this.tmpScale.set(s * 1.2, s * 0.85, s * 1.15);
      this.tmpEuler.set(0, this.elapsed * p.spin + i, t * 0.6);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.plumeMesh.setMatrixAt(i, this.tmpMatrix);
    }
    this.plumeMesh.instanceMatrix.needsUpdate = true;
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
    const N = 152;
    const span = IWO_JIMA_MAP_HALF * 2;
    const step = span / N;
    const eps = 5.0;
    const gridH = new Float32Array((N + 1) * (N + 1));
    const gridCD = new Float32Array((N + 1) * (N + 1));
    const vIdx = new Int32Array((N + 1) * (N + 1)).fill(-1);

    for (let gz = 0; gz <= N; gz++) {
      const wz = -IWO_JIMA_MAP_HALF + gz * step;
      for (let gx = 0; gx <= N; gx++) {
        const wx = -IWO_JIMA_MAP_HALF + gx * step;
        const { h, coastD } = evalIwoJima(wx, wz);
        const k = gz * (N + 1) + gx;
        gridH[k] = h;
        gridCD[k] = coastD;
      }
    }

    const gb = new GeomBuilder(false);
    const ensureVert = (gx: number, gz: number): number => {
      const k = gz * (N + 1) + gx;
      if (vIdx[k] >= 0) return vIdx[k];
      const wx = -IWO_JIMA_MAP_HALF + gx * step;
      const wz = -IWO_JIMA_MAP_HALF + gz * step;
      const h = gridH[k];
      const hx = sampleIwoJimaHeight(wx + eps, wz) - sampleIwoJimaHeight(wx - eps, wz);
      const hz = sampleIwoJimaHeight(wx, wz + eps) - sampleIwoJimaHeight(wx, wz - eps);
      const n = norm3([-hx, 2 * eps, -hz]);
      const slope = 1 - Math.max(0, n[1]);
      const patch = fbm2(wx * 0.015 + 2.3, wz * 0.015 - 1.4, 3);
      const vc = IWO_JIMA_LANDMARKS.volcanoCenter;
      const cDist = Math.hypot(wx - vc.x, wz - vc.z);
      const lDist = evalLavaProximity(wx, wz);

      let rgb: RGB;
      if (h < 3.0) {
        // Dark volcanic black-sand beach (distinctive Iwo Jima signature)
        const t = smoothstep(-0.8, 3.0, h);
        rgb = [mix(0.20, 0.30, t), mix(0.19, 0.28, t), mix(0.18, 0.25, t)];
      } else if (cDist < vc.craterRadius * 0.92 || lDist < 22) {
        // Scorched obsidian crater rim & hot ash channel
        const heat = clamp(1 - lDist / 28, 0, 1);
        rgb = [mix(0.16, 0.42, heat), mix(0.13, 0.16, heat), mix(0.12, 0.10, heat)];
      } else if (cDist < 340 || slope > 0.24) {
        // Charcoal volcanic basalt cone slopes & ash scree
        const t = smoothstep(340, 145, cDist);
        const moss = (1 - t) * smoothstep(0.45, 0.15, slope) * patch;
        rgb = [
          mix(mix(0.24, 0.15, t), 0.26, moss * 0.65),
          mix(mix(0.22, 0.14, t), 0.31, moss * 0.65),
          mix(mix(0.20, 0.13, t), 0.16, moss * 0.65),
        ];
      } else if (inAirfieldPad(wx, wz) < 55) {
        // Graded volcanic tuff & dry plateau dirt
        rgb = [mix(0.36, 0.46, patch), mix(0.34, 0.42, patch), mix(0.28, 0.33, patch)];
      } else {
        // Hardy Pacific volcanic scrub grass & olive bushes
        const gMix = clamp(patch * 1.15, 0, 1);
        rgb = [mix(0.20, 0.34, gMix), mix(0.33, 0.40, gMix), mix(0.15, 0.20, gMix)];
      }
      vIdx[k] = gb.vert(wx, h, wz, n[0], n[1], n[2], rgb, 0);
      return vIdx[k];
    };

    for (let gz = 0; gz < N; gz++) {
      for (let gx = 0; gx < N; gx++) {
        const k00 = gz * (N + 1) + gx;
        const k10 = k00 + 1;
        const k01 = k00 + (N + 1);
        const k11 = k01 + 1;
        const maxH = Math.max(gridH[k00], gridH[k10], gridH[k01], gridH[k11]);
        const minCD = Math.min(gridCD[k00], gridCD[k10], gridCD[k01], gridCD[k11]);
        if (maxH < -2.4 && minCD > 45) continue;
        const i00 = ensureVert(gx, gz);
        const i10 = ensureVert(gx + 1, gz);
        const i01 = ensureVert(gx, gz + 1);
        const i11 = ensureVert(gx + 1, gz + 1);
        gb.tri(i00, i01, i11);
        gb.tri(i00, i11, i10);
      }
    }

    // Add sparse volcanic scrub bushes & basalt crags around the flanks (merged into terrainMesh = 0 extra DC)
    const rng = createRng(194503);
    const addRockCrag = (bx: number, by: number, bz: number, s: number, hScale: number): void => {
      const top = gb.vert(bx + (rng() - 0.5) * s * 0.25, by + s * hScale, bz + (rng() - 0.5) * s * 0.25, 0, 1, 0, [0.24, 0.21, 0.20], 0);
      const mid: number[] = [];
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + (rng() - 0.5) * 0.35;
        const ca = Math.cos(a), sa = Math.sin(a), j = 0.72 + rng() * 0.45;
        mid.push(gb.vert(bx + ca * s * 0.68 * j, by + s * hScale * 0.5, bz + sa * s * 0.68 * j, ca * 0.72, 0.58, sa * 0.72, [0.16, 0.14, 0.14], 0));
        bot.push(gb.vert(bx + ca * s * j, by - 5.0, bz + sa * s * j, ca, 0.1, sa, [0.10, 0.09, 0.09], 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, mid[k], mid[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[k], bot[j], bx, by - 2, bz);
        gb.outTri(mid[k], bot[j], mid[j], bx, by - 2, bz);
      }
    };

    for (let i = 0; i < 24; i++) {
      const r = REEF_ROCKS[i % REEF_ROCKS.length];
      const a = rng() * Math.PI * 2;
      const d = rng() * r[2] * 1.15;
      const bx = r[0] + Math.cos(a) * d;
      const bz = r[1] + Math.sin(a) * d;
      addRockCrag(bx, Math.max(-0.5, sampleIwoJimaHeight(bx, bz)), bz, 10 + rng() * 12, 0.8 + rng() * 0.5);
    }

    let scrub = 0;
    for (let att = 0; att < 900 && scrub < 88; att++) {
      const x = -720 + rng() * 1500;
      const z = -720 + rng() * 1460;
      const ev = evalIwoJima(x, z);
      if (ev.coastD > -28 || ev.h < 5 || ev.h > 80 || ev.craterDist < 310 || ev.lavaDist < 42) continue;
      if (inAirfieldPad(x, z) < 30) continue;
      if (Math.hypot(x - IWO_JIMA_LANDMARKS.commandPost.x, z - IWO_JIMA_LANDMARKS.commandPost.z) < 75) continue;
      const r = 8 + rng() * 9;
      const hCan = 5.5 + rng() * 5.0;
      const col: RGB = rng() > 0.45 ? [0.16, 0.30, 0.13] : [0.23, 0.35, 0.15];
      const top = gb.vert(x, ev.h + hCan, z, 0, 1, 0, col, 0);
      const bot: number[] = [];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        bot.push(gb.vert(x + Math.cos(a) * r, ev.h - 2, z + Math.sin(a) * r, Math.cos(a), 0.2, Math.sin(a), col, 0));
      }
      for (let i = 0; i < 5; i++) {
        const j = (i + 1) % 5;
        gb.outTri(top, bot[i], bot[j], x, ev.h - 2, z);
      }
      scrub++;
    }

    return gb.toBufferGeometry();
  }

  private buildLavaGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const vc = IWO_JIMA_LANDMARKS.volcanoCenter;
    // Glowing molten caldera lake
    const segs = 20;
    const poolR = 76;
    const center = gb.vert(vc.x, vc.lavaElev + 1.5, vc.z, 0, 1, 0, [1.0, 0.68, 0.12], 0);
    const ring: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const r = poolR * (0.88 + Math.sin(a * 5) * 0.08);
      ring.push(gb.vert(vc.x + Math.cos(a) * r, vc.lavaElev, vc.z + Math.sin(a) * r, 0, 1, 0, [0.95, 0.24, 0.04], 0));
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      gb.tri(center, ring[j], ring[i]);
    }

    // Two flowing lava ribbons following the terrain contour SE from caldera
    for (const flow of IWO_JIMA_LAVA_FLOWS) {
      for (let i = 0; i < flow.length - 1; i++) {
        const [x0, z0] = flow[i];
        const [x1, z1] = flow[i + 1];
        const steps = 6;
        for (let s = 0; s < steps; s++) {
          const t0 = s / steps;
          const t1 = (s + 1) / steps;
          const ax = mix(x0, x1, t0), az = mix(z0, z1, t0);
          const bx = mix(x0, x1, t1), bz = mix(z0, z1, t1);
          const dx = bx - ax, dz = bz - az;
          const dl = Math.hypot(dx, dz) || 1;
          const px = -dz / dl, pz = dx / dl;
          const hw = mix(14, 7.5, (i + t0) / flow.length);
          const ya = sampleIwoJimaHeight(ax, az) + 1.8;
          const yb = sampleIwoJimaHeight(bx, bz) + 1.8;
          const cEdge: RGB = [0.92, 0.18, 0.03];
          const cMid: RGB = [1.0, 0.62, 0.10];
          const aL = gb.vert(ax - px * hw, ya, az - pz * hw, 0, 1, 0, cEdge, 0);
          const aM = gb.vert(ax, ya + 0.4, az, 0, 1, 0, cMid, 0);
          const aR = gb.vert(ax + px * hw, ya, az + pz * hw, 0, 1, 0, cEdge, 0);
          const bL = gb.vert(bx - px * hw, yb, bz - pz * hw, 0, 1, 0, cEdge, 0);
          const bM = gb.vert(bx, yb + 0.4, bz, 0, 1, 0, cMid, 0);
          const bR = gb.vert(bx + px * hw, yb, bz + pz * hw, 0, 1, 0, cEdge, 0);
          gb.tri(aL, bL, bM);
          gb.tri(aL, bM, aM);
          gb.tri(aM, bM, bR);
          gb.tri(aM, bR, aR);
        }
      }
    }

    return gb.toBufferGeometry();
  }

  private buildRunwaysGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(true);
    const af = IWO_JIMA_LANDMARKS.airfield;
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
      gb.addBoxXf(xf, 0, -0.35, 0, w + 4, 0.7, l + 4, [0.42, 0.41, 0.39], 3);
    };
    const addApron = (cx: number, y: number, cz: number, yaw: number, w: number, l: number): void => {
      const xf = makeTransform(cx, y, cz, yaw);
      gb.addBoxXf(xf, 0, -0.25, 0, w, 0.65, l, [0.38, 0.37, 0.35], 3);
    };

    const xf = makeTransform(af.x, af.elev, af.z, af.rwyYaw);
    addStrip(af.x, af.elev + 0.55, af.z, af.rwyYaw, 56, 560);
    const ap1 = xf(-72, 0, -25);
    addApron(ap1[0], af.elev + 0.3, ap1[2], af.rwyYaw, 84, 310);
    return gb.toBufferGeometry();
  }

  private buildPropsGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const pushCol = (x: number, baseY: number, z: number, radius: number, height: number): void => {
      this.colliders.push({ x, baseY, z, radius, height });
    };

    // ===== ① NE Airfield Base =====
    const af = IWO_JIMA_LANDMARKS.airfield;
    const xf = makeTransform(af.x, af.elev, af.z, af.rwyYaw);
    const pA = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = xf(lx, 0, lz);
      return [p[0], p[2], af.rwyYaw + relYaw];
    };

    const [tcx, tcz, tcy] = pA(-58, 12, 0);
    addControlTower(gb, tcx, af.elev, tcz, tcy, 1.05);
    pushCol(tcx, af.elev, tcz, 8.2, 34);

    for (const lz of [-88, -158]) {
      const [hx, hz, hyw] = pA(-72, lz, Math.PI * 0.5);
      addHangar(gb, hx, af.elev, hz, hyw, 0.94);
      pushCol(hx, af.elev, hz, 17, 16);
    }

    for (const [lx, lz] of [[-95, 58], [-95, 108]] as const) {
      const [bx, bz, byw] = pA(lx, lz, 0);
      addBarracks(gb, bx, af.elev, bz, byw, 30, 11.0);
      pushCol(bx, af.elev, bz, 11, 11);
    }

    const [tx1, tz1] = pA(-104, -38, 0);
    addOilTank(gb, tx1, af.elev, tz1, 0, 0.85);
    pushCol(tx1, af.elev, tz1, 15, 20);

    for (let i = 0; i < 4; i++) {
      const lz = -110 + i * 74;
      const [fx, fz, fyaw] = pA(62, lz, -Math.PI * 0.5);
      addFighterRevetment(gb, fx, af.elev, fz, fyaw, 0.95);
      addParkedFighter(gb, fx, af.elev + 0.15, fz, fyaw, 1.06);
    }

    // ===== ② Underground Command Post & Radar =====
    const cp = IWO_JIMA_LANDMARKS.commandPost;
    addBunker(gb, cp.x, cp.elev - 0.6, cp.z, -0.45, 1.35);
    pushCol(cp.x, cp.elev, cp.z, 18, 12);
    addWarehouse(gb, cp.x - 36, cp.elev - 0.5, cp.z + 24, 0.35, 26, 12);
    pushCol(cp.x - 36, cp.elev, cp.z + 24, 12, 10);
    addRadarTowerBase(gb, IWO_JIMA_LANDMARKS.radarSite.x, IWO_JIMA_LANDMARKS.radarSite.elev, IWO_JIMA_LANDMARKS.radarSite.z, 0.4, 1.15);
    pushCol(IWO_JIMA_LANDMARKS.radarSite.x, IWO_JIMA_LANDMARKS.radarSite.elev, IWO_JIMA_LANDMARKS.radarSite.z, 11, 32);

    // ===== ③ Ring of 7 Coastal AA/Artillery Batteries =====
    for (let i = 0; i < IWO_JIMA_RING_AA_SITES.length; i++) {
      const [ax, az] = IWO_JIMA_RING_AA_SITES[i];
      const gy = Math.max(4, sampleIwoJimaHeight(ax, az));
      const yaw = Math.atan2(ax, az);
      addBunker(gb, ax, gy - 0.8, az, yaw, 0.95);
      addAABatteryBase(gb, ax + Math.sin(yaw) * 18, gy - 0.6, az + Math.cos(yaw) * 18, yaw, 1.1);
      addAAGunHead(gb, ax + Math.sin(yaw) * 18, gy + 2.2, az + Math.cos(yaw) * 18, yaw, 1.1);
      this.aaPositions.push([ax + Math.sin(yaw) * 18, gy + 5.2, az + Math.cos(yaw) * 18]);
      pushCol(ax, gy, az, 12, 10);
    }

    // ===== ④ Coastal Landing Wrecks =====
    for (const [wx, wz, yaw, sc, ls] of WRECK_SITES) {
      addShipwreck(gb, wx, 0, wz, yaw, sc, ls);
      pushCol(wx, 0, wz, 24, 18);
    }

    return gb.toBufferGeometry();
  }

  dispose(): void {
    this.terrainMesh.geometry.dispose();
    this.runwaysMesh.geometry.dispose();
    this.propsMesh.geometry.dispose();
    this.radarDishMesh.geometry.dispose();
    this.lavaMesh.geometry.dispose();
    this.lavaMat.dispose();
    this.plumeMesh.geometry.dispose();
    this.plumeMat.dispose();
    this.runwayTex.dispose();
    this.runwayMat.dispose();
  }
}

/**
 * Renders the Iwo Jima Volcano Ring Battery 2D War-Room Tactical Briefing Map
 * directly from the shared evalIwoJima heightfield (matches photo-2.jpg layout).
 */
export function drawIwoJimaBriefingMap(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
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
      const { h, coastD, reefSdf, craterDist, lavaDist } = evalIwoJima(wx, wz);
      const o = (py * imgS + px) * 4;
      if (h > 0.2) {
        const hE = evalIwoJima(wx + eps, wz).h;
        const hS = evalIwoJima(wx, wz + eps).h;
        const nx = h - hE;
        const nz = h - hS;
        const ny = eps * 0.85;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shade = clamp(((nx * 0.55 + ny * 0.74 - nz * 0.38) / nl) * 0.90 + 0.32, 0.36, 1.32);
        if (craterDist < 84 || lavaDist < 22) {
          img.data[o] = 248;
          img.data[o + 1] = Math.round(mix(92, 165, clamp(1 - craterDist / 84, 0, 1)));
          img.data[o + 2] = 28;
          img.data[o + 3] = 255;
        } else {
          const t = clamp(h / 190, 0, 1);
          const rBase = mix(54, 48, t);
          const gBase = mix(76, 44, t);
          const bBase = mix(42, 42, t);
          img.data[o] = Math.round(clamp(rBase * shade, 0, 255));
          img.data[o + 1] = Math.round(clamp(gBase * shade, 0, 255));
          img.data[o + 2] = Math.round(clamp(bBase * shade, 0, 255));
          img.data[o + 3] = 255;
        }
      } else if (reefSdf < 90 || coastD < 90) {
        const s = 1 - smoothstep(0, 95, Math.min(reefSdf, coastD));
        img.data[o] = Math.round(mix(10, 38, s));
        img.data[o + 1] = Math.round(mix(48, 164, s));
        img.data[o + 2] = Math.round(mix(88, 182, s));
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

  // Grid
  ctx.strokeStyle = 'rgba(180,220,255,0.16)';
  ctx.lineWidth = 1;
  for (let g = -1600; g <= 1600; g += 400) {
    const [gx] = to2D(g, 0);
    const [, gy] = to2D(0, g);
    if (gx >= 0 && gx <= vw) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, mapH); ctx.stroke(); }
    if (gy >= 0 && gy <= mapH) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(vw, gy); ctx.stroke(); }
  }

  // Flanking yellow attack arrows around central volcano
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 2.0;
  ctx.setLineDash([6, 4]);
  for (const pts of [
    [[0, 1120], [-280, 740], [-420, 260], [-260, -240]],
    [[0, 1120], [280, 720], [430, 320], [340, -140]],
  ] as const) {
    ctx.beginPath();
    pts.forEach(([wx, wz], i) => {
      const [px, py] = to2D(wx, wz);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // NE Runway bar
  const af = IWO_JIMA_LANDMARKS.airfield;
  const [afx, afy] = to2D(af.x, af.z);
  ctx.save();
  ctx.translate(afx, afy);
  ctx.rotate(-af.rwyYaw);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(-56 * 0.5 * scale, -560 * 0.5 * scale, Math.max(3, 56 * scale), Math.max(12, 560 * scale));
  ctx.restore();

  // 7 red perimeter AA battery rings
  for (const [ax, az] of IWO_JIMA_RING_AA_SITES) {
    const [px, py] = to2D(ax, az);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Northern enemy fleet + SW landing ships
  const drawShip = (wx: number, wz: number, yaw: number, l: number, w: number, col: string): void => {
    const [px, py] = to2D(wx, wz);
    ctx.save(); ctx.translate(px, py); ctx.rotate(-yaw);
    ctx.fillStyle = col;
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(8, l * scale));
    ctx.restore();
  };
  drawShip(-1120, 380, 0.25, 84, 14, '#fca5a5');
  drawShip(1140, -640, -0.32, 84, 14, '#fca5a5');
  drawShip(480, -1240, 1.55, 176, 28, '#f87171');
  drawShip(-460, -1180, 1.45, 120, 19, '#fca5a5');
  drawShip(-880, -980, 1.38, 84, 14, '#fecaca');

  // Player South spawn arrow
  const [psx, psy] = to2D(0, 1180);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(psx, psy); ctx.lineTo(psx, psy - 28); ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.moveTo(psx, psy - 36); ctx.lineTo(psx - 6, psy - 24); ctx.lineTo(psx + 6, psy - 24); ctx.closePath(); ctx.fill();

  const tag = (tx: number, ty: number, txt: string, col = '#fef3c7'): void => {
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(txt).width + 10;
    const clx = clamp(tx, w * 0.5 + 4, (narrow ? vw : vw - 186) - w * 0.5 - 4);
    const cly = clamp(ty, 14, mapH - 8);
    ctx.fillStyle = 'rgba(8,20,34,0.82)';
    ctx.fillRect(clx - w * 0.5, cly - 11, w, 16);
    ctx.fillStyle = col;
    ctx.fillText(txt, clx, cly + 1);
  };
  tag(...to2D(-160, -15), '中央火山口', '#fdba74');
  tag(afx, afy - 16, '东北机场', '#f8fbff');
  tag(...to2D(465, 345), '地下指挥所', '#fde68a');
  tag(...to2D(0, -1210), '北外海主力', '#fca5a5');

  if (!narrow) {
    const lx = vw - Math.min(182, vw * 0.28);
    const padY = 10;
    const boxH = vh - 20;
    ctx.fillStyle = 'rgba(7, 20, 34, 0.86)';
    ctx.fillRect(lx, padY, vw - lx - 10, boxH);
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(lx, padY, vw - lx - 10, boxH);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fdba74';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('硫磺岛 · 海图', lx + 12, padY + 20);
    ctx.font = '12px sans-serif';
    const lines: readonly [string, string][] = [
      ['#fb923c', '● 火山口与熔岩高温区'],
      ['#f87171', '● 7座环形防空炮台'],
      ['#fde047', '--- 左右绕火山突破'],
      ['#38bdf8', '▲ 南海入场点'],
      ['#fde68a', '■ 地下指挥所/雷达'],
      ['#fca5a5', '▬ 东西/北外海舰队'],
    ];
    const rowStep = Math.max(18, Math.min(26, Math.floor((boxH - 72) / lines.length)));
    lines.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, lx + 12, padY + 48 + i * rowStep);
    });
    if (boxH >= 150) {
      ctx.fillStyle = '#fdba74';
      ctx.font = '11px sans-serif';
      ctx.fillText('避开火山口熔岩热流', lx + 12, padY + boxH - 10);
    }
  }
}
