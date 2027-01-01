import * as THREE from 'three';
import { BEACH_DEFENSE_BALANCE, COASTAL_AA_BALANCE } from '../../config/modeBalance';

export type CoastalStationId = 'aa' | 'artillery' | 'mg';

export interface CoastalStationSpec {
  readonly id: CoastalStationId;
  readonly label: string;
  readonly shortLabel: string;
  readonly keyHint: string;
  readonly targetHint: string;
  readonly pos: readonly [number, number, number];
  readonly baseYaw: number; // Facing outward toward south bay (+Z => Math.PI)
  readonly yawHalfArcRad: number;
  readonly minElevRad: number;
  readonly maxElevRad: number;
  readonly cameraDist: number;
  readonly cameraHeight: number;
  readonly cameraSideOffset: number;
  readonly baseFov: number;
  readonly zoomFov: number;
  readonly fireIntervalSec: number;
  readonly projectileSpeed: number;
  readonly gravity: number;
  readonly damage: number;
  readonly blastRadius: number;
  readonly maxRange: number;
  readonly spreadRad: number;
  readonly heatPerShot: number;
  readonly coolRate: number;
}

/**
 * Verified Pearl Harbor Ford Island south-cape positions:
 * - Plateau elevation = 6.5m
 * - Open water south entrance = z 440..1080 (-12m)
 * - Sandy landing tip = z 310..345 (slope 5.7m -> -3.2m)
 */
export const COASTAL_STATIONS: Record<CoastalStationId, CoastalStationSpec> = {
  aa: {
    id: 'aa',
    label: '高射炮阵地',
    shortLabel: '高射炮',
    keyHint: '1',
    targetHint: '敌机',
    pos: [-92, 6.5, 195],
    baseYaw: Math.PI,
    yawHalfArcRad: Math.PI * 0.85,
    minElevRad: -0.06,
    maxElevRad: 1.32,
    cameraDist: 16,
    cameraHeight: 11.5,
    cameraSideOffset: 0,
    baseFov: 56,
    zoomFov: 30,
    fireIntervalSec: COASTAL_AA_BALANCE.weapon.fireIntervalSec,
    projectileSpeed: COASTAL_AA_BALANCE.weapon.projectileSpeed,
    gravity: 0,
    damage: COASTAL_AA_BALANCE.weapon.damage,
    blastRadius: 0,
    maxRange: COASTAL_AA_BALANCE.weapon.maxRange,
    spreadRad: COASTAL_AA_BALANCE.weapon.spreadRad,
    heatPerShot: COASTAL_AA_BALANCE.weapon.heatPerShot,
    coolRate: COASTAL_AA_BALANCE.weapon.coolRate,
  },
  artillery: {
    id: 'artillery',
    label: '岸防重炮',
    shortLabel: '岸防炮',
    keyHint: '2',
    targetHint: '敌舰',
    pos: [95, 6.5, 195],
    baseYaw: Math.PI,
    yawHalfArcRad: 1.28,
    minElevRad: -0.03,
    maxElevRad: 0.82,
    cameraDist: 22,
    cameraHeight: 13.5,
    cameraSideOffset: 0,
    baseFov: 54,
    zoomFov: 24,
    fireIntervalSec: BEACH_DEFENSE_BALANCE.artillery.fireIntervalSec,
    projectileSpeed: BEACH_DEFENSE_BALANCE.artillery.projectileSpeed,
    gravity: BEACH_DEFENSE_BALANCE.artillery.gravity,
    damage: BEACH_DEFENSE_BALANCE.artillery.damage,
    blastRadius: BEACH_DEFENSE_BALANCE.artillery.blastRadius,
    maxRange: BEACH_DEFENSE_BALANCE.artillery.maxRange,
    spreadRad: BEACH_DEFENSE_BALANCE.artillery.spreadRad,
    heatPerShot: 0,
    coolRate: 1,
  },
  mg: {
    id: 'mg',
    label: '机枪阵地',
    shortLabel: '机枪',
    keyHint: '3',
    targetHint: '登陆艇/步兵',
    pos: [0, 6.5, 275],
    baseYaw: Math.PI,
    yawHalfArcRad: 1.32,
    minElevRad: -0.34,
    maxElevRad: 0.42,
    cameraDist: 11,
    cameraHeight: 6.2,
    cameraSideOffset: 0,
    baseFov: 58,
    zoomFov: 32,
    fireIntervalSec: BEACH_DEFENSE_BALANCE.mg.fireIntervalSec,
    projectileSpeed: BEACH_DEFENSE_BALANCE.mg.projectileSpeed,
    gravity: 0,
    damage: BEACH_DEFENSE_BALANCE.mg.damage,
    blastRadius: 0,
    maxRange: BEACH_DEFENSE_BALANCE.mg.maxRange,
    spreadRad: BEACH_DEFENSE_BALANCE.mg.spreadRad,
    heatPerShot: BEACH_DEFENSE_BALANCE.mg.heatPerShot,
    coolRate: BEACH_DEFENSE_BALANCE.mg.coolRate,
  },
};

export const COASTAL_STATION_ORDER: readonly CoastalStationId[] = ['aa', 'artillery', 'mg'];
export const COASTAL_DEFENSE_LINE = { x: 0, z: 275 } as const;

export const MAX_LANDING_CRAFT = 8;
export const MAX_TROOPS = 36;

export interface CoastalEmplacementRig {
  readonly id: CoastalStationId;
  readonly root: THREE.Group;
  readonly yawPivot: THREE.Group;
  readonly barrelPivot: THREE.Group;
  readonly muzzleLocal: THREE.Vector3;
  readonly ringMesh: THREE.Mesh;
}

/**
 * Builds the 3 visible coastal defense emplacements on Ford Island's south cape.
 * Each emplacement has a distinct silhouette:
 * - AA: octagonal concrete pit with twin skyward barrels
 * - Artillery: reinforced casemate turret with heavy twin coastal barrels
 * - MG: low sandbag pillbox facing the southern landing beach
 */
export function buildCoastalEmplacements(scene: THREE.Scene): Record<CoastalStationId, CoastalEmplacementRig> {
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b8e84, roughness: 0.88, metalness: 0.08 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x3f4c52, roughness: 0.48, metalness: 0.56 });
  const oliveMat = new THREE.MeshStandardMaterial({ color: 0x55624a, roughness: 0.72, metalness: 0.24 });
  const sandbagMat = new THREE.MeshStandardMaterial({ color: 0xb7a078, roughness: 0.94, metalness: 0.02 });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const makeRing = (radius: number): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 1.15, 28), ringMat.clone());
    m.rotation.x = -Math.PI * 0.5;
    m.position.y = 0.25;
    m.visible = false;
    return m;
  };

  // 1. AA Emplacement
  const aaSpec = COASTAL_STATIONS.aa;
  const aaRoot = new THREE.Group();
  aaRoot.position.set(aaSpec.pos[0], aaSpec.pos[1], aaSpec.pos[2]);
  const aaPit = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.8, 3.6, 8), concreteMat);
  aaPit.position.y = 1.8;
  aaRoot.add(aaPit);
  const aaRing = makeRing(10.5);
  aaRoot.add(aaRing);
  const aaYaw = new THREE.Group();
  aaYaw.position.y = 3.9;
  aaYaw.rotation.y = aaSpec.baseYaw;
  aaRoot.add(aaYaw);
  const aaPedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.0, 2.2, 8), oliveMat);
  aaPedestal.position.y = 1.1;
  aaYaw.add(aaPedestal);
  const aaShield = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.4, 1.0), oliveMat);
  aaShield.position.set(0, 2.2, -1.6);
  aaYaw.add(aaShield);
  const aaBarrel = new THREE.Group();
  aaBarrel.position.set(0, 2.4, -0.4);
  aaYaw.add(aaBarrel);
  for (const bx of [-0.9, 0.9]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 9.2, 8), darkSteelMat);
    tube.rotation.x = Math.PI * 0.5;
    tube.position.set(bx, 0, -4.4);
    aaBarrel.add(tube);
  }
  scene.add(aaRoot);

  // 2. Heavy Coastal Artillery
  const artSpec = COASTAL_STATIONS.artillery;
  const artRoot = new THREE.Group();
  artRoot.position.set(artSpec.pos[0], artSpec.pos[1], artSpec.pos[2]);
  const artBase = new THREE.Mesh(new THREE.CylinderGeometry(11.0, 12.8, 4.4, 10), concreteMat);
  artBase.position.y = 2.2;
  artRoot.add(artBase);
  const artRing = makeRing(13.2);
  artRoot.add(artRing);
  const artYaw = new THREE.Group();
  artYaw.position.y = 4.6;
  artYaw.rotation.y = artSpec.baseYaw;
  artRoot.add(artYaw);
  const artTurret = new THREE.Mesh(new THREE.BoxGeometry(8.6, 4.0, 9.8), darkSteelMat);
  artTurret.position.set(0, 2.0, 0.6);
  artYaw.add(artTurret);
  const artRangefinder = new THREE.Mesh(new THREE.BoxGeometry(9.8, 1.0, 1.6), oliveMat);
  artRangefinder.position.set(0, 4.3, 1.8);
  artYaw.add(artRangefinder);
  const artBarrel = new THREE.Group();
  artBarrel.position.set(0, 2.2, -3.8);
  artYaw.add(artBarrel);
  for (const bx of [-1.7, 1.7]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.66, 15.0, 10), darkSteelMat);
    tube.rotation.x = Math.PI * 0.5;
    tube.position.set(bx, 0, -7.2);
    artBarrel.add(tube);
  }
  scene.add(artRoot);

  // 3. Sandbag Heavy MG Nest
  const mgSpec = COASTAL_STATIONS.mg;
  const mgRoot = new THREE.Group();
  mgRoot.position.set(mgSpec.pos[0], mgSpec.pos[1], mgSpec.pos[2]);
  const mgBunker = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.4, 2.0, 8), sandbagMat);
  mgBunker.position.y = 1.0;
  mgRoot.add(mgBunker);
  const mgRing = makeRing(7.4);
  mgRoot.add(mgRing);
  const mgYaw = new THREE.Group();
  mgYaw.position.y = 2.2;
  mgYaw.rotation.y = mgSpec.baseYaw;
  mgRoot.add(mgYaw);
  const mgShield = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.25, 0.7), oliveMat);
  mgShield.position.set(0, 0.9, -1.2);
  mgYaw.add(mgShield);
  const mgBarrel = new THREE.Group();
  mgBarrel.position.set(0, 1.05, -0.3);
  mgYaw.add(mgBarrel);
  for (const bx of [-0.42, 0.42]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 4.6, 6), darkSteelMat);
    tube.rotation.x = Math.PI * 0.5;
    tube.position.set(bx, 0, -2.3);
    mgBarrel.add(tube);
  }
  scene.add(mgRoot);

  return {
    aa: { id: 'aa', root: aaRoot, yawPivot: aaYaw, barrelPivot: aaBarrel, muzzleLocal: new THREE.Vector3(0, 0, -9.2), ringMesh: aaRing },
    artillery: { id: 'artillery', root: artRoot, yawPivot: artYaw, barrelPivot: artBarrel, muzzleLocal: new THREE.Vector3(0, 0, -14.8), ringMesh: artRing },
    mg: { id: 'mg', root: mgRoot, yawPivot: mgYaw, barrelPivot: mgBarrel, muzzleLocal: new THREE.Vector3(0, 0, -4.6), ringMesh: mgRing },
  };
}

export function buildTitleAAGunRig(): {
  root: THREE.Group;
  yawPivot: THREE.Group;
  barrelPivot: THREE.Group;
} {
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b8e84, roughness: 0.88, metalness: 0.08 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x3f4c52, roughness: 0.48, metalness: 0.56 });
  const oliveMat = new THREE.MeshStandardMaterial({ color: 0x55624a, roughness: 0.72, metalness: 0.24 });

  const root = new THREE.Group();
  const pit = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.8, 3.6, 8), concreteMat);
  pit.position.y = 1.8;
  root.add(pit);
  const yawPivot = new THREE.Group();
  yawPivot.position.y = 3.9;
  root.add(yawPivot);
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.0, 2.2, 8), oliveMat);
  pedestal.position.y = 1.1;
  yawPivot.add(pedestal);
  const shield = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.4, 1.0), oliveMat);
  shield.position.set(0, 2.2, -1.6);
  yawPivot.add(shield);
  const barrelPivot = new THREE.Group();
  barrelPivot.position.set(0, 2.4, -0.4);
  barrelPivot.rotation.x = 0.42;
  yawPivot.add(barrelPivot);
  for (const bx of [-0.9, 0.9]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 9.2, 8), darkSteelMat);
    tube.rotation.x = Math.PI * 0.5;
    tube.position.set(bx, 0, -4.4);
    barrelPivot.add(tube);
  }
  return { root, yawPivot, barrelPivot };
}

export interface LandingCraft {
  active: boolean;
  alive: boolean;
  beached: boolean;
  deployed: boolean;
  hp: number;
  maxHp: number;
  pos: THREE.Vector3;
  targetX: number;
  yaw: number;
  speed: number;
  bobPhase: number;
  troopCount: number;
  troopHp: number;
  troopSpeed: number;
}

export interface LandingTroop {
  active: boolean;
  alive: boolean;
  hp: number;
  maxHp: number;
  pos: THREE.Vector3;
  speed: number;
  phase: number;
  breaching: boolean;
}

export function buildLandingCraftGeometry(): THREE.BufferGeometry {
  // Compact LCVP barge facing -Z (hull box + raised bow ramp + stern cabin)
  const parts: THREE.BufferGeometry[] = [];
  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, rgb: [number, number, number]) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    const n = g.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      cols[i * 3] = rgb[0];
      cols[i * 3 + 1] = rgb[1];
      cols[i * 3 + 2] = rgb[2];
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(g);
  };
  pushBox(7.2, 2.4, 17.5, 0, 1.0, 0, [0.34, 0.36, 0.32]);
  pushBox(5.6, 1.2, 13.0, 0, 1.7, -0.4, [0.22, 0.23, 0.20]); // inner troop bay
  pushBox(7.2, 3.6, 1.1, 0, 1.9, -8.8, [0.46, 0.44, 0.38]); // steel bow ramp
  pushBox(4.8, 3.2, 3.6, 0, 3.4, 6.2, [0.42, 0.44, 0.40]); // stern pilot box
  pushBox(2.2, 1.8, 1.2, 0, 2.8, 2.0, [0.78, 0.28, 0.22]); // bright crimson stripe for beach visibility

  let totalVerts = 0;
  for (const p of parts) totalVerts += p.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, off);
    norm.set(p.attributes.normal.array as Float32Array, off);
    col.set(p.attributes.color.array as Float32Array, off);
    off += p.attributes.position.count * 3;
    p.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return merged;
}

function buildTroopGeometry(): THREE.BufferGeometry {
  // High-contrast silhouette readable from MG nest (25m-140m)
  const g1 = new THREE.BoxGeometry(1.5, 2.8, 1.1).toNonIndexed();
  g1.translate(0, 1.4, 0);
  const g2 = new THREE.BoxGeometry(1.2, 1.2, 1.2).toNonIndexed();
  g2.translate(0, 3.3, 0);

  const count1 = g1.attributes.position.count;
  const count2 = g2.attributes.position.count;
  const total = count1 + count2;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);

  pos.set(g1.attributes.position.array as Float32Array, 0);
  norm.set(g1.attributes.normal.array as Float32Array, 0);
  pos.set(g2.attributes.position.array as Float32Array, count1 * 3);
  norm.set(g2.attributes.normal.array as Float32Array, count1 * 3);

  for (let i = 0; i < count1; i++) {
    col[i * 3] = 0.62;
    col[i * 3 + 1] = 0.50;
    col[i * 3 + 2] = 0.28;
  }
  for (let i = count1; i < total; i++) {
    col[i * 3] = 0.88;
    col[i * 3 + 1] = 0.28;
    col[i * 3 + 2] = 0.22; // red band/helmet for clear readability against sand
  }
  g1.dispose();
  g2.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return merged;
}

/**
 * Pooled GPU-instanced landing craft (1 DC) and landing infantry (1 DC).
 */
export class CoastalInvasionForce {
  readonly craft: LandingCraft[] = [];
  readonly troops: LandingTroop[] = [];
  readonly craftInst: THREE.InstancedMesh;
  readonly troopInst: THREE.InstancedMesh;

  private readonly scene: THREE.Scene;
  private readonly craftGeo: THREE.BufferGeometry;
  private readonly craftMat: THREE.MeshStandardMaterial;
  private readonly troopGeo: THREE.BufferGeometry;
  private readonly troopMat: THREE.MeshStandardMaterial;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < MAX_LANDING_CRAFT; i++) {
      this.craft.push({
        active: false,
        alive: false,
        beached: false,
        deployed: false,
        hp: 0,
        maxHp: 0,
        pos: new THREE.Vector3(),
        targetX: 0,
        yaw: 0,
        speed: 0,
        bobPhase: i * 1.1,
        troopCount: 0,
        troopHp: 0,
        troopSpeed: 0,
      });
    }
    for (let i = 0; i < MAX_TROOPS; i++) {
      this.troops.push({
        active: false,
        alive: false,
        hp: 0,
        maxHp: 0,
        pos: new THREE.Vector3(),
        speed: 0,
        phase: i * 0.7,
        breaching: false,
      });
    }

    this.craftGeo = buildLandingCraftGeometry();
    this.craftMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.16,
    });
    this.craftInst = new THREE.InstancedMesh(this.craftGeo, this.craftMat, MAX_LANDING_CRAFT);
    this.craftInst.frustumCulled = false;
    this.craftInst.count = 0;
    this.craftInst.visible = false;
    scene.add(this.craftInst);

    this.troopGeo = buildTroopGeometry();
    this.troopMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.05,
    });
    this.troopInst = new THREE.InstancedMesh(this.troopGeo, this.troopMat, MAX_TROOPS);
    this.troopInst.frustumCulled = false;
    this.troopInst.count = 0;
    this.troopInst.visible = false;
    scene.add(this.troopInst);
  }

  reset(): void {
    for (const c of this.craft) {
      c.active = false;
      c.alive = false;
      c.beached = false;
      c.deployed = false;
    }
    for (const t of this.troops) {
      t.active = false;
      t.alive = false;
      t.breaching = false;
    }
    this.craftInst.count = 0;
    this.craftInst.visible = false;
    this.troopInst.count = 0;
    this.troopInst.visible = false;
  }

  spawnCraft(
    x: number,
    z: number,
    targetX: number,
    speed: number,
    hp: number,
    troopCount: number,
    troopHp: number,
    troopSpeed: number
  ): void {
    const slot = this.craft.find((c) => !c.active);
    if (!slot) return;
    slot.active = true;
    slot.alive = true;
    slot.beached = false;
    slot.deployed = false;
    slot.hp = hp;
    slot.maxHp = hp;
    slot.pos.set(x, 0.25, z);
    slot.targetX = targetX;
    slot.speed = speed;
    slot.troopCount = troopCount;
    slot.troopHp = troopHp;
    slot.troopSpeed = troopSpeed;
    slot.yaw = Math.atan2(-(targetX - x), -(COASTAL_DEFENSE_LINE.z - z));
  }

  private spawnTroopSquad(
    originX: number,
    originZ: number,
    count: number,
    troopHp: number,
    troopSpeed: number,
    getHeight: (x: number, z: number) => number
  ): void {
    let spawned = 0;
    for (let i = 0; i < this.troops.length && spawned < count; i++) {
      const t = this.troops[i];
      if (t.active) continue;
      const spread = (spawned - (count - 1) * 0.5) * 6.5;
      const tx = originX + spread;
      const tz = originZ - 8 - (spawned % 2) * 5;
      t.active = true;
      t.alive = true;
      t.breaching = false;
      t.maxHp = troopHp;
      t.hp = troopHp;
      t.speed = troopSpeed;
      t.pos.set(tx, Math.max(0.5, getHeight(tx, tz)), tz);
      spawned++;
    }
  }

  get aliveCraftCount(): number {
    let n = 0;
    for (const c of this.craft) if (c.active && c.alive) n++;
    return n;
  }

  get aliveTroopCount(): number {
    let n = 0;
    for (const t of this.troops) if (t.active && t.alive) n++;
    return n;
  }

  /** Returns number of troops currently breaching the defense line. */
  update(dt: number, getTerrainHeight: (x: number, z: number) => number): number {
    let craftVis = 0;
    for (let i = 0; i < this.craft.length; i++) {
      const c = this.craft[i];
      if (!c.active || !c.alive) continue;
      c.bobPhase += dt * 2.2;
      if (!c.beached) {
        const dx = c.targetX - c.pos.x;
        const dz = COASTAL_DEFENSE_LINE.z - c.pos.z;
        const dist = Math.hypot(dx, dz) || 1;
        c.yaw = Math.atan2(-dx, -dz);
        const nx = c.pos.x + (dx / dist) * c.speed * dt;
        const nz = c.pos.z + (dz / dist) * c.speed * dt;
        const groundH = getTerrainHeight(nx, nz);
        if (groundH >= -0.35 || nz <= 318) {
          c.beached = true;
          c.pos.y = 0.2;
          if (!c.deployed) {
            c.deployed = true;
            this.spawnTroopSquad(c.pos.x, c.pos.z, c.troopCount, c.troopHp, c.troopSpeed, getTerrainHeight);
          }
        } else {
          c.pos.x = nx;
          c.pos.z = nz;
          c.pos.y = 0.2 + Math.sin(c.bobPhase) * 0.35;
        }
      } else {
        c.pos.y = 0.15 + Math.sin(c.bobPhase * 0.5) * 0.08;
      }

      this.tmpEuler.set(
        c.beached ? -0.05 : Math.sin(c.bobPhase * 0.9) * 0.04,
        c.yaw,
        Math.cos(c.bobPhase * 0.7) * 0.05,
        'YXZ'
      );
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMatrix.compose(c.pos, this.tmpQuat, this.tmpScale);
      this.craftInst.setMatrixAt(craftVis++, this.tmpMatrix);
    }
    this.craftInst.count = craftVis;
    this.craftInst.visible = craftVis > 0;
    if (craftVis > 0) this.craftInst.instanceMatrix.needsUpdate = true;

    let troopVis = 0;
    let breaching = 0;
    for (let i = 0; i < this.troops.length; i++) {
      const t = this.troops[i];
      if (!t.active || !t.alive) continue;
      t.phase += dt * 7.5;
      const dx = COASTAL_DEFENSE_LINE.x - t.pos.x;
      const dz = COASTAL_DEFENSE_LINE.z - t.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 16) {
        t.breaching = true;
        breaching++;
      } else {
        t.breaching = false;
        t.pos.x += (dx / dist) * t.speed * dt;
        t.pos.z += (dz / dist) * t.speed * dt;
        t.pos.y = Math.max(0.4, getTerrainHeight(t.pos.x, t.pos.z));
      }
      const yaw = Math.atan2(-dx, -dz);
      this.tmpEuler.set(0, yaw, Math.sin(t.phase) * 0.08, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpPos.set(t.pos.x, t.pos.y + Math.abs(Math.sin(t.phase)) * (t.breaching ? 0.15 : 0.42), t.pos.z);
      this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.troopInst.setMatrixAt(troopVis++, this.tmpMatrix);
    }
    this.troopInst.count = troopVis;
    this.troopInst.visible = troopVis > 0;
    if (troopVis > 0) this.troopInst.instanceMatrix.needsUpdate = true;

    return breaching;
  }

  dispose(): void {
    this.scene.remove(this.craftInst);
    this.scene.remove(this.troopInst);
    this.craftInst.dispose();
    this.troopInst.dispose();
    this.craftGeo.dispose();
    this.craftMat.dispose();
    this.troopGeo.dispose();
    this.troopMat.dispose();
  }
}
