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
  addOilTank,
  addParkedFighter,
  addPier,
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

export const OKINAWA_MAP_HALF = 1650;
export const OKINAWA_BATHY_HALF = 1760;

export const OKINAWA_LANDMARKS = {
  yontan: { x: -340, z: 225, rwyYaw: 0.72, elev: 11.0 },
  kadena: { x: -240, z: -245, rwyYaw: 0.78, elev: 14.5 },
  shuriRadar: { x: 135, z: -85, elev: 76.0 },
  nahaPort: { x: 185, z: 220, yaw: -0.58, elev: 6.5 },
  ieShima: { x: 115, z: -935, elev: 10.5 },
} as const;

// Island-hopping progression route SW Kerama -> Yontan -> Kadena -> Motobu -> Ie Shima (matching photo-1.jpg)
export const OKINAWA_HOP_ROUTE: readonly [number, number][] = [
  [-1160, 960],
  [-860, 620],
  [-520, 380],
  [-320, 120],
  [-210, -240],
  [85, -560],
  [115, -910],
];

// 6 coastal / ridge AA strongpoints along the Okinawa spine
export const OKINAWA_AA_SITES: readonly [number, number][] = [
  [-510, 415],
  [-155, 195],
  [210, 290],
  [185, -185],
  [295, -515],
  [145, -885],
];

// Outer Kerama & coastal islets [x, z, rx, rz, height]
const OKINAWA_ISLETS: readonly [number, number, number, number, number][] = [
  [-920, 650, 130, 105, 42],  // Kerama main islet (Aka)
  [-1120, 420, 95, 80, 34],   // Outer Kerama islet
  [-780, 820, 85, 72, 26],    // South Kerama stepping stone
  [115, -935, 170, 125, 36],  // Ie Shima (northern finale island)
  [540, 620, 72, 62, 22],     // SE outer coral islet
];

// Shallow reef rock clusters flanking the Kerama Strait & east coast
const REEF_ROCKS: readonly [number, number, number, number][] = [
  [-735, 395, 36, 12],
  [-595, 125, 34, 11],
  [-545, -420, 40, 14],
  [445, 125, 36, 12],
  [485, -295, 42, 13],
  [365, -845, 30, 10],
];

// Sunken wrecks lining the Kerama Strait & Naha approach
const WRECK_SITES: readonly [number, number, number, number, number][] = [
  [-795, 295, 0.52, 1.18, 0.30],
  [-615, -355, -0.45, 1.12, -0.26],
  [465, 285, 0.85, 1.24, 0.34],
];

// Moored supply freighters off Naha Port
export const OKINAWA_PORT_SHIPS: readonly {
  x: number;
  z: number;
  yaw: number;
  len: number;
  beam: number;
}[] = [
  { x: 345, z: 305, yaw: -0.62, len: 88, beam: 13.0 },
  { x: 405, z: 185, yaw: -0.58, len: 82, beam: 12.6 },
];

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
  return mix(
    mix(hash2(ix, iz), hash2(ix + 1, iz), ux),
    mix(hash2(ix, iz + 1), hash2(ix + 1, iz + 1), ux),
    uz
  );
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
    freq *= 2.04;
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

function padSignedDist(x: number, z: number, cx: number, cz: number, yaw: number, hw: number, hl: number): number {
  const c = Math.cos(-yaw);
  const s = Math.sin(-yaw);
  const dx = x - cx;
  const dz = z - cz;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.max(Math.abs(lx) - hw, Math.abs(lz) - hl);
}

export interface OkinawaSample {
  h: number;
  coastD: number; // < 0 land, > 0 sea
  reefSdf: number;
}

/**
 * Shared deterministic heightfield for M5 Okinawa Archipelago:
 * - Long SW->NE Ryukyu main island spine with lush ridges, cliffs & twin west airfields (Yontan, Kadena)
 * - Shuri eastern limestone radar hill
 * - Kerama stepping-stone islets (SW) and Ie Shima (N)
 */
export function evalOkinawa(x: number, z: number): OkinawaSample {
  const nCoast = (fbm2(x * 0.0029 + 1.4, z * 0.0029 - 3.7, 4) - 0.5) * 165;
  const nRidge = (fbm2(x * 0.009 + 5.2, z * 0.009 + 2.1, 3) - 0.5) * 24;

  // Elongated Okinawa main island spine via capsule segments
  const dSouth = distToSeg(x, z, -520, 560, -180, 180) - 210;
  const dMid = distToSeg(x, z, -180, 180, -40, -240) - 285;
  const dKadena = distToSeg(x, z, -280, -240, 145, -195) - 245;
  const dNorth = distToSeg(x, z, 65, -240, 325, -625) - 215;

  const k = 120;
  const smin = (a: number, b: number): number => {
    const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
    return mix(b, a, h) - k * h * (1 - h);
  };
  let coastD = smin(smin(smin(dSouth, dMid), dKadena), dNorth) + nCoast;

  // Combine stepping-stone islets
  let isletBoost = 0;
  for (let i = 0; i < OKINAWA_ISLETS.length; i++) {
    const [ix, iz, rx, rz, ih] = OKINAWA_ISLETS[i];
    const d = (Math.hypot((x - ix) / rx, (z - iz) / rz) - 1.0) * Math.min(rx, rz);
    if (d < coastD) coastD = d + nCoast * 0.28;
    if (d < 40) {
      const t = 1 - smoothstep(-rx * 0.75, 18, d);
      isletBoost = Math.max(isletBoost, ih * t);
    }
  }

  let reefSdf = 9999;
  for (let i = 0; i < REEF_ROCKS.length; i++) {
    const r = REEF_ROCKS[i];
    const d = Math.hypot(x - r[0], z - r[1]) - r[2];
    if (d < reefSdf) reefSdf = d;
  }

  let h = -12.0;
  if (coastD < 220) {
    const landT = smoothstep(42, -135, coastD);
    const spineRidge = smoothstep(-25, -210, coastD);
    const ridgeNoise = Math.max(0, fbm2(x * 0.0055 - 2.1, z * 0.0055 + 4.3, 3) - 0.22);
    h = mix(-10.5, 12.0, landT) + spineRidge * (38.0 + ridgeNoise * 88.0) + nRidge * smoothstep(20, -85, coastD);
    h = Math.max(h, isletBoost);
  }

  // Shuri eastern radar plateau / limestone hill
  const sr = OKINAWA_LANDMARKS.shuriRadar;
  const sd = Math.hypot(x - sr.x, z - sr.z);
  if (sd < 195) {
    const st = 1 - smoothstep(38, 195, sd);
    h = Math.max(h, mix(14, sr.elev, st * st * (3 - 2 * st)));
  }

  // Reef rock shoals
  if (reefSdf < 26) {
    const rH = mix(8.0, -2.5, smoothstep(-18, 26, reefSdf));
    h = Math.max(h, rH);
  }

  // Flatten Yontan & Kadena airfields and Naha Port apron
  const yPad = padSignedDist(x, z, OKINAWA_LANDMARKS.yontan.x, OKINAWA_LANDMARKS.yontan.z, OKINAWA_LANDMARKS.yontan.rwyYaw, 96, 265);
  if (yPad < 75 && coastD < -10) {
    h = mix(h, OKINAWA_LANDMARKS.yontan.elev, (1 - smoothstep(-8, 75, yPad)) * 0.94);
  }
  const kPad = padSignedDist(x, z, OKINAWA_LANDMARKS.kadena.x, OKINAWA_LANDMARKS.kadena.z, OKINAWA_LANDMARKS.kadena.rwyYaw, 108, 305);
  if (kPad < 80 && coastD < -10) {
    h = mix(h, OKINAWA_LANDMARKS.kadena.elev, (1 - smoothstep(-8, 80, kPad)) * 0.95);
  }
  const nPad = Math.hypot(x - OKINAWA_LANDMARKS.nahaPort.x, z - OKINAWA_LANDMARKS.nahaPort.z);
  if (nPad < 115 && coastD < -6) {
    h = mix(h, OKINAWA_LANDMARKS.nahaPort.elev, (1 - smoothstep(38, 115, nPad)) * 0.92);
  }
  const ieD = Math.hypot(x - OKINAWA_LANDMARKS.ieShima.x, z - OKINAWA_LANDMARKS.ieShima.z);
  if (ieD < 120) {
    h = mix(h, OKINAWA_LANDMARKS.ieShima.elev, (1 - smoothstep(42, 120, ieD)) * 0.85);
  }

  if (coastD > 20 && reefSdf > 24) {
    h = Math.min(h, mix(0.2, -12.0, smoothstep(20, 140, coastD)));
  }
  return { h, coastD, reefSdf };
}

export function sampleOkinawaHeight(x: number, z: number): number {
  return evalOkinawa(x, z).h;
}

export function bakeOkinawaBathy(): THREE.DataTexture {
  const S = 512;
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++) {
    const wz = ((py + 0.5) / S - 0.5) * 2 * OKINAWA_BATHY_HALF;
    for (let px = 0; px < S; px++) {
      const wx = ((px + 0.5) / S - 0.5) * 2 * OKINAWA_BATHY_HALF;
      const { coastD, reefSdf } = evalOkinawa(wx, wz);
      const shallowRaw = 1 - smoothstep(-8, 145, Math.min(coastD, reefSdf + 20));
      const foam = 1 - smoothstep(0, 26, Math.abs(Math.min(coastD, reefSdf)));
      const deepDist = clamp(Math.min(coastD, reefSdf) / 165, 0, 1);
      const o = (py * S + px) * 4;
      data[o] = Math.round(clamp(shallowRaw * 255, 0, 255));
      data[o + 1] = Math.round(clamp(foam * 218, 0, 255));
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

/**
 * Playable M5 Okinawa Archipelago 3D Scene (strictly 4 Draw Calls total):
 * 1) terrainMesh (N=156 Ryukyu main island + Kerama islets + Ie Shima + subtropical foliage + reefs)
 * 2) runwaysMesh (Kadena & Yontan twin airfields + Ie Shima landing strip)
 * 3) propsMesh (airfield bases, Shuri radar tower, Naha Port pier/ships, 6 AA sites, 3 wrecks)
 * 4) radarDishMesh (rotating early-warning radar atop Shuri Hill)
 */
export class OkinawaScene {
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
      OKINAWA_LANDMARKS.shuriRadar.x,
      OKINAWA_LANDMARKS.shuriRadar.elev + 30.0,
      OKINAWA_LANDMARKS.shuriRadar.z
    );

    this.group.add(this.terrainMesh);
    this.group.add(this.runwaysMesh);
    this.group.add(this.propsMesh);
    this.group.add(this.radarDishMesh);
  }

  update(dt: number): void {
    this.radarDishMesh.rotation.y += dt * 0.78;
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
    const span = OKINAWA_MAP_HALF * 2;
    const step = span / N;
    const eps = 5.0;
    const gridH = new Float32Array((N + 1) * (N + 1));
    const gridCD = new Float32Array((N + 1) * (N + 1));
    const vIdx = new Int32Array((N + 1) * (N + 1)).fill(-1);

    for (let gz = 0; gz <= N; gz++) {
      const wz = -OKINAWA_MAP_HALF + gz * step;
      for (let gx = 0; gx <= N; gx++) {
        const wx = -OKINAWA_MAP_HALF + gx * step;
        const { h, coastD } = evalOkinawa(wx, wz);
        const k = gz * (N + 1) + gx;
        gridH[k] = h;
        gridCD[k] = coastD;
      }
    }

    const gb = new GeomBuilder(false);
    const ensureVert = (gx: number, gz: number): number => {
      const k = gz * (N + 1) + gx;
      if (vIdx[k] >= 0) return vIdx[k];
      const wx = -OKINAWA_MAP_HALF + gx * step;
      const wz = -OKINAWA_MAP_HALF + gz * step;
      const h = gridH[k];
      const hx = sampleOkinawaHeight(wx + eps, wz) - sampleOkinawaHeight(wx - eps, wz);
      const hz = sampleOkinawaHeight(wx, wz + eps) - sampleOkinawaHeight(wx, wz - eps);
      const n = norm3([-hx, 2 * eps, -hz]);
      const slope = 1 - Math.max(0, n[1]);
      const patch = fbm2(wx * 0.014 + 3.4, wz * 0.014 - 2.1, 3);

      let rgb: RGB;
      if (h < 2.6) {
        // Coral limestone beach sand
        const t = smoothstep(-0.8, 2.6, h);
        rgb = [mix(0.68, 0.82, t), mix(0.64, 0.76, t), mix(0.49, 0.59, t)];
      } else if (slope > 0.27) {
        // Ryukyu weathered limestone cliff faces & ochre soil
        rgb = [mix(0.44, 0.54, patch), mix(0.41, 0.48, patch), mix(0.32, 0.36, patch)];
      } else if (h < 16 && slope < 0.14) {
        // Terraced coastal farmland / airfield grass
        rgb = [mix(0.32, 0.46, patch), mix(0.48, 0.45, patch), mix(0.20, 0.25, patch)];
      } else if (h > 65) {
        // Shuri / Motobu high ridge olive forest
        const t = smoothstep(65, 115, h);
        rgb = [mix(0.20, 0.30, t) + patch * 0.04, mix(0.41, 0.43, t) + patch * 0.05, mix(0.16, 0.20, t)];
      } else {
        // Lush subtropical Ryukyu emerald hillsides
        rgb = [0.16 + patch * 0.09, 0.38 + patch * 0.12, 0.14 + patch * 0.05];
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

    // Coastal reef boulders & subtropical tree canopies merged into terrainMesh (0 extra DC)
    const rng = createRng(19450401);
    const addRockCrag = (bx: number, by: number, bz: number, s: number, hScale: number): void => {
      const top = gb.vert(bx, by + s * hScale, bz, 0, 1, 0, [0.46, 0.43, 0.36], 0);
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        bot.push(gb.vert(bx + Math.cos(a) * s, by - 4.5, bz + Math.sin(a) * s, Math.cos(a), 0.2, Math.sin(a), [0.30, 0.28, 0.24], 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, bot[k], bot[j], bx, by - 2, bz);
      }
    };
    for (let i = 0; i < 24; i++) {
      const r = REEF_ROCKS[i % REEF_ROCKS.length];
      const a = rng() * Math.PI * 2;
      const d = rng() * r[2] * 1.1;
      const bx = r[0] + Math.cos(a) * d;
      const bz = r[1] + Math.sin(a) * d;
      addRockCrag(bx, Math.max(-0.5, sampleOkinawaHeight(bx, bz)), bz, 9 + rng() * 11, 0.78 + rng() * 0.45);
    }

    let trees = 0;
    for (let att = 0; att < 1400 && trees < 130; att++) {
      const x = -1120 + rng() * 1650;
      const z = -980 + rng() * 1880;
      const ev = evalOkinawa(x, z);
      if (ev.coastD > -20 || ev.h < 5 || ev.h > 92) continue;
      if (padSignedDist(x, z, OKINAWA_LANDMARKS.yontan.x, OKINAWA_LANDMARKS.yontan.z, OKINAWA_LANDMARKS.yontan.rwyYaw, 118, 290) < 18) continue;
      if (padSignedDist(x, z, OKINAWA_LANDMARKS.kadena.x, OKINAWA_LANDMARKS.kadena.z, OKINAWA_LANDMARKS.kadena.rwyYaw, 130, 325) < 18) continue;
      if (Math.hypot(x - OKINAWA_LANDMARKS.nahaPort.x, z - OKINAWA_LANDMARKS.nahaPort.z) < 95) continue;
      const r = 10 + rng() * 11;
      const hc = 7.5 + rng() * 6.5;
      const col: RGB = rng() > 0.45 ? [0.14, 0.37, 0.14] : [0.21, 0.46, 0.17];
      const top = gb.vert(x, ev.h + hc, z, 0, 1, 0, col, 0);
      const bot: number[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        bot.push(gb.vert(x + Math.cos(a) * r, ev.h - 2, z + Math.sin(a) * r, Math.cos(a), 0.25, Math.sin(a), col, 0));
      }
      for (let k = 0; k < 5; k++) {
        const j = (k + 1) % 5;
        gb.outTri(top, bot[k], bot[j], x, ev.h - 2, z);
      }
      trees++;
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
      gb.addBoxXf(xf, 0, -0.35, 0, w + 4, 0.65, l + 4, [0.50, 0.48, 0.43], 3);
    };
    const addApron = (cx: number, y: number, cz: number, yaw: number, w: number, l: number): void => {
      const xf = makeTransform(cx, y, cz, yaw);
      gb.addBoxXf(xf, 0, -0.25, 0, w, 0.65, l, [0.46, 0.45, 0.40], 3);
    };

    const yt = OKINAWA_LANDMARKS.yontan;
    addStrip(yt.x, yt.elev + 0.55, yt.z, yt.rwyYaw, 48, 450);
    const kd = OKINAWA_LANDMARKS.kadena;
    addStrip(kd.x, kd.elev + 0.55, kd.z, kd.rwyYaw, 56, 540);
    const kXf = makeTransform(kd.x, kd.elev, kd.z, kd.rwyYaw);
    const ap = kXf(-68, 0, -25);
    addApron(ap[0], kd.elev + 0.3, ap[2], kd.rwyYaw, 78, 280);
    // Ie Shima northern landing strip
    const ie = OKINAWA_LANDMARKS.ieShima;
    addStrip(ie.x, ie.elev + 0.55, ie.z, 1.32, 34, 220);

    return gb.toBufferGeometry();
  }

  private buildPropsGeometry(): THREE.BufferGeometry {
    const gb = new GeomBuilder(false);
    const pushCol = (x: number, baseY: number, z: number, radius: number, height: number): void => {
      this.colliders.push({ x, baseY, z, radius, height });
    };

    // ===== ① Kadena Core Airfield =====
    const kd = OKINAWA_LANDMARKS.kadena;
    const kXf = makeTransform(kd.x, kd.elev, kd.z, kd.rwyYaw);
    const pK = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = kXf(lx, 0, lz);
      return [p[0], p[2], kd.rwyYaw + relYaw];
    };
    const [tcx, tcz, tcy] = pK(-58, 12, 0);
    addControlTower(gb, tcx, kd.elev, tcz, tcy, 1.05);
    pushCol(tcx, kd.elev, tcz, 8.2, 34);
    for (const lz of [-82, -148]) {
      const [hx, hz, hyw] = pK(-68, lz, Math.PI * 0.5);
      addHangar(gb, hx, kd.elev, hz, hyw, 0.94);
      pushCol(hx, kd.elev, hz, 17, 16);
    }
    const [tx, tz] = pK(-98, -32, 0);
    addOilTank(gb, tx, kd.elev, tz, 0, 0.85);
    pushCol(tx, kd.elev, tz, 15, 20);
    for (let i = 0; i < 4; i++) {
      const [fx, fz, fyaw] = pK(58, -110 + i * 72, -Math.PI * 0.5);
      addFighterRevetment(gb, fx, kd.elev, fz, fyaw, 0.95);
      addParkedFighter(gb, fx, kd.elev + 0.15, fz, fyaw, 1.05);
    }

    // ===== ② Yontan Auxiliary Airfield =====
    const yt = OKINAWA_LANDMARKS.yontan;
    const yXf = makeTransform(yt.x, yt.elev, yt.z, yt.rwyYaw);
    const pY = (lx: number, lz: number, relYaw: number): [number, number, number] => {
      const p = yXf(lx, 0, lz);
      return [p[0], p[2], yt.rwyYaw + relYaw];
    };
    const [yhx, yhz, yhy] = pY(-54, -40, Math.PI * 0.5);
    addHangar(gb, yhx, yt.elev, yhz, yhy, 0.88);
    pushCol(yhx, yt.elev, yhz, 16, 15);
    for (const lz of [25, 78]) {
      const [bx, bz, byw] = pY(-56, lz, 0);
      addBarracks(gb, bx, yt.elev, bz, byw, 28, 10.5);
      pushCol(bx, yt.elev, bz, 11, 10);
    }

    // ===== ③ Shuri Radar Hill =====
    const sr = OKINAWA_LANDMARKS.shuriRadar;
    addRadarTowerBase(gb, sr.x, sr.elev, sr.z, 0.35, 1.2);
    pushCol(sr.x, sr.elev, sr.z, 11, 32);

    // ===== ④ Naha Port & Moored Freighters =====
    const np = OKINAWA_LANDMARKS.nahaPort;
    for (let i = 0; i < 3; i++) {
      addWarehouse(gb, np.x - 28 + i * 32, np.elev, np.z - 22 + i * 26, np.yaw, 26, 12);
      pushCol(np.x - 28 + i * 32, np.elev, np.z - 22 + i * 26, 11, 10);
    }
    addPier(gb, np.x + 115, 0, np.z + 35, Math.PI * 0.5 + np.yaw, 14, 115);
    addDockCrane(gb, np.x + 135, 3.0, np.z + 25, Math.PI * 0.5 + np.yaw, 1.0);
    for (const s of OKINAWA_PORT_SHIPS) {
      addMooredCargoShip(gb, s.x, 0, s.z, s.yaw, s.len, s.beam);
    }

    // ===== ⑤ 6 Coastal / Ridge AA Strongpoints =====
    for (let i = 0; i < OKINAWA_AA_SITES.length; i++) {
      const [ax, az] = OKINAWA_AA_SITES[i];
      const gy = Math.max(4, sampleOkinawaHeight(ax, az));
      const yaw = i * 1.05;
      addBunker(gb, ax, gy - 0.6, az, yaw, 0.94);
      addAABatteryBase(gb, ax + Math.cos(yaw) * 16, gy - 0.4, az + Math.sin(yaw) * 16, yaw, 1.06);
      addAAGunHead(gb, ax + Math.cos(yaw) * 16, gy + 2.4, az + Math.sin(yaw) * 16, yaw, 1.06);
      this.aaPositions.push([ax + Math.cos(yaw) * 16, gy + 5.2, az + Math.sin(yaw) * 16]);
      pushCol(ax, gy, az, 12, 10);
    }

    // ===== ⑥ 3 Coastal Wrecks =====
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
    this.runwayTex.dispose();
    this.runwayMat.dispose();
  }
}

/**
 * Renders the M5 Okinawa Archipelago 2D War-Room Tactical Briefing Map
 * directly from the shared evalOkinawa heightfield (matches photo-1.jpg layout).
 */
export function drawOkinawaBriefingMap(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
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
      const { h, coastD, reefSdf } = evalOkinawa(wx, wz);
      const o = (py * imgS + px) * 4;
      if (h > 0.2) {
        const hE = evalOkinawa(wx + eps, wz).h;
        const hS = evalOkinawa(wx, wz + eps).h;
        const nx = h - hE;
        const nz = h - hS;
        const ny = eps * 0.85;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const shade = clamp(((nx * 0.55 + ny * 0.74 - nz * 0.38) / nl) * 0.90 + 0.32, 0.38, 1.32);
        const t = clamp(h / 95, 0, 1);
        img.data[o] = Math.round(clamp(mix(58, 118, t) * shade, 0, 255));
        img.data[o + 1] = Math.round(clamp(mix(118, 108, t) * shade, 0, 255));
        img.data[o + 2] = Math.round(clamp(mix(56, 62, t) * shade, 0, 255));
        img.data[o + 3] = 255;
      } else if (reefSdf < 95 || coastD < 95) {
        const s = 1 - smoothstep(0, 105, Math.min(reefSdf, coastD));
        img.data[o] = Math.round(mix(10, 36, s));
        img.data[o + 1] = Math.round(mix(48, 174, s));
        img.data[o + 2] = Math.round(mix(88, 186, s));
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

  // Island-hopping blue dashed advance arrow
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  OKINAWA_HOP_ROUTE.forEach(([wx, wz], i) => {
    const [px, py] = to2D(wx, wz);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.setLineDash([]);

  // Airfield runways
  const drawRwy = (cx0: number, cz0: number, yaw: number, w: number, l: number): void => {
    const [px, py] = to2D(cx0, cz0);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-yaw);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(10, l * scale));
    ctx.restore();
  };
  drawRwy(OKINAWA_LANDMARKS.yontan.x, OKINAWA_LANDMARKS.yontan.z, OKINAWA_LANDMARKS.yontan.rwyYaw, 48, 450);
  drawRwy(OKINAWA_LANDMARKS.kadena.x, OKINAWA_LANDMARKS.kadena.z, OKINAWA_LANDMARKS.kadena.rwyYaw, 56, 540);
  drawRwy(OKINAWA_LANDMARKS.ieShima.x, OKINAWA_LANDMARKS.ieShima.z, 1.32, 34, 220);

  // 6 red AA battery markers
  for (const [ax, az] of OKINAWA_AA_SITES) {
    const [px, py] = to2D(ax, az);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Fleets
  const drawShip = (wx: number, wz: number, yaw: number, l: number, w: number, col: string): void => {
    const [px, py] = to2D(wx, wz);
    ctx.save(); ctx.translate(px, py); ctx.rotate(-yaw);
    ctx.fillStyle = col;
    ctx.fillRect(-w * 0.5 * scale, -l * 0.5 * scale, Math.max(3, w * scale), Math.max(8, l * scale));
    ctx.restore();
  };
  for (const s of OKINAWA_PORT_SHIPS) drawShip(s.x, s.z, s.yaw, s.len, s.beam, '#fcd34d');
  drawShip(760, 260, -0.45, 84, 14, '#fca5a5');
  drawShip(880, -140, -0.35, 84, 14, '#fca5a5');
  drawShip(920, -680, 1.65, 176, 28, '#f87171');
  drawShip(720, -880, 1.55, 120, 19, '#fca5a5');
  drawShip(1080, -460, 1.72, 84, 14, '#fecaca');
  drawShip(540, -620, 1.60, 84, 14, '#fecaca');

  // Player SW carrier task force spawn arrow
  const [psx, psy] = to2D(-1160, 960);
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(psx, psy, 5, 0, Math.PI * 2);
  ctx.fill();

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
  tag(...to2D(-920, 650), '庆良间群岛', '#7dd3fc');
  tag(...to2D(-520, 210), '读谷机场', '#f8fbff');
  tag(...to2D(-420, -320), '嘉手纳机场', '#fde68a');
  tag(...to2D(115, -1045), '伊江岛', '#e2e8f0');
  tag(...to2D(320, 250), '那霸港', '#fcd34d');
  tag(...to2D(860, -760), '太平洋航母主力', '#fca5a5');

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
    ctx.fillStyle = '#7dd3fc';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('冲绳群岛 · 海图', lx + 12, padY + 20);
    ctx.font = '12px sans-serif';
    const lines: readonly [string, string][] = [
      ['#38bdf8', '--- 跳岛进攻路线'],
      ['#f87171', '● 6座海岸防空阵地'],
      ['#e2e8f0', '▬ 读谷/嘉手纳/伊江机场'],
      ['#ffd166', '● 首里山雷达站'],
      ['#fcd34d', '■ 那霸港补给泊位'],
      ['#fca5a5', '▬ 太平洋敌航母编队'],
    ];
    const rowStep = Math.max(18, Math.min(26, Math.floor((boxH - 72) / lines.length)));
    lines.forEach(([col, txt], i) => {
      ctx.fillStyle = col;
      ctx.fillText(txt, lx + 12, padY + 48 + i * rowStep);
    });
    if (boxH >= 150) {
      ctx.fillStyle = '#93c5fd';
      ctx.font = '11px sans-serif';
      ctx.fillText('由西南逐岛北上夺取制空权', lx + 12, padY + boxH - 10);
    }
  }
}
