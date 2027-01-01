import * as THREE from 'three';
import { CoastalSfx } from '../audio/CoastalSfx';
import type { GameMode, MapId } from '../config/maps';
import { BEACH_DEFENSE_BALANCE, COASTAL_AA_BALANCE } from '../config/modeBalance';
import type { QualityPreset } from '../core/QualityManager';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { computeLeadPoint } from '../combat/LeadCalculator';
import { Ship } from '../ships/Ship';
import { updateNavalWakeTime } from '../ships/ShipModels';
import type { KeyboardInputSnapshot } from '../ui/KeyboardControls';
import type { SortieSummary } from '../ui/ResultsScreen';
import type { World } from '../world/World';
import {
  buildCoastalEmplacements,
  COASTAL_DEFENSE_LINE,
  COASTAL_STATION_ORDER,
  COASTAL_STATIONS,
  CoastalInvasionForce,
  type CoastalEmplacementRig,
  type CoastalStationId,
} from './coastal/CoastalEntities';
import {
  CoastalHUD,
  type CoastalTargetMarker,
  type CoastalTouchSnapshot,
  type CoastalVariant,
} from './coastal/CoastalHUD';
import {
  loadModeProgress,
  recordModeProgress,
  type ModeProgressRecord,
} from './coastal/ModeProgress';
import type { ModeHost, ModeRuntime } from './types';

interface CoastalShot {
  active: boolean;
  isShell: boolean;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  blastRadius: number;
  life: number;
  maxLife: number;
  kind: CoastalStationId;
}

const MAX_TRACERS = 96;
const MAX_SHELLS = 16;
const MAX_SHOTS = MAX_TRACERS + MAX_SHELLS;

const TRACER_VERT = /* glsl */ `
  attribute vec4 aPosLen;
  attribute vec4 aDirKind;
  varying vec2 vUv;
  varying float vKind;
  void main() {
    vec3 dir = normalize(aDirKind.xyz);
    vec3 toCam = cameraPosition - aPosLen.xyz;
    float camDist = max(length(toCam), 0.001);
    vec3 sideRaw = cross(dir, toCam / camDist);
    if (length(sideRaw) < 0.001) sideRaw = vec3(1.0, 0.0, 0.0);
    vec3 side = normalize(sideRaw);
    float hw = 0.24 + camDist * 0.00045;
    float along = (position.x * 0.5 - 0.5) * aPosLen.w;
    vec3 wp = aPosLen.xyz + dir * along + side * (position.y * hw);
    vUv = vec2(position.x * 0.5 + 0.5, position.y);
    vKind = aDirKind.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const TRACER_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vKind;
  void main() {
    float across = max(0.0, 1.0 - abs(vUv.y));
    float core = pow(across, 2.5);
    float along = smoothstep(0.0, 0.72, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
    vec3 col = vKind < 0.5 ? vec3(1.0, 0.85, 0.25) : vec3(1.0, 0.58, 0.22);
    col = mix(col, vec3(1.0, 0.99, 0.92), smoothstep(0.2, 0.8, core));
    float a = across * along * 0.92;
    if (a < 0.02) discard;
    gl_FragColor = vec4(col * 1.4, a);
  }
`;

function distSqPointToSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, ab: THREE.Vector3, ap: THREE.Vector3, closest: THREE.Vector3): number {
  ab.subVectors(b, a);
  const lenSq = ab.lengthSq();
  if (lenSq < 1e-6) return p.distanceToSquared(a);
  ap.subVectors(p, a);
  const t = Math.max(0, Math.min(1, ap.dot(ab) / lenSq));
  closest.copy(a).addScaledVector(ab, t);
  return p.distanceToSquared(closest);
}

export type { CoastalVariant } from './coastal/CoastalHUD';

const AA_STATIONS: readonly CoastalStationId[] = ['aa'];
const BEACH_STATIONS: readonly CoastalStationId[] = ['mg', 'artillery'];

/**
 * Shared runtime supporting two split coastal modes:
 * - 'aa' (`coastal_aa`): pure anti-aircraft defense (AA gun vs enemy aircraft)
 * - 'beach' (`beach_defense`): anti-landing defense (MG nest + coastal artillery vs craft, troops & ships)
 */
export class CoastalDefenseMode implements ModeRuntime {
  readonly id: GameMode;
  readonly camera: THREE.PerspectiveCamera;

  private readonly variant: CoastalVariant;
  private readonly allowedStations: readonly CoastalStationId[];
  private readonly container: HTMLElement;
  private readonly world: World;
  private readonly host: ModeHost;
  private readonly effects: EffectsSystem;
  private readonly sfx: CoastalSfx;
  private readonly hud: CoastalHUD;
  private readonly emplacements: Record<CoastalStationId, CoastalEmplacementRig>;
  private readonly invasion: CoastalInvasionForce | null;
  private readonly enemies: EnemyAircraft[] = [];
  private readonly ships: Ship[] = [];
  private readonly impactRing: THREE.Mesh;

  private readonly progressStorageKey: string;
  private progress: ModeProgressRecord;
  private lastSortieNewRecord = false;
  private readonly totalWaves: number;
  private readonly totalWaveTargets: number;

  private readonly shots: CoastalShot[] = [];
  private readonly tracerGeo: THREE.InstancedBufferGeometry;
  private readonly tracerMesh: THREE.Mesh;
  private readonly tracerPosLenAttr: THREE.InstancedBufferAttribute;
  private readonly tracerDirKindAttr: THREE.InstancedBufferAttribute;
  private readonly shellMesh: THREE.InstancedMesh;

  private activeStation: CoastalStationId;
  private readonly stationYaw: Record<CoastalStationId, number> = { aa: 0, artillery: 0, mg: 0 };
  private readonly stationElev: Record<CoastalStationId, number> = { aa: 0.22, artillery: 0.22, mg: -0.05 };
  private readonly stationHeat: Record<CoastalStationId, number> = { aa: 0, artillery: 0, mg: 0 };
  private readonly stationOverheat: Record<CoastalStationId, boolean> = { aa: false, artillery: false, mg: false };
  private fireCooldown = 0;

  private mouseAimActive = false;
  private mouseFireHeld = false;
  private rightZoomHeld = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private keyZoomHeld = false;
  private keyFireHeld = false;

  private baseHp: number;
  private wave = 1;
  private waveTransition = 0;
  private score = 0;
  private airSeaKills = 0;
  private landingKills = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private elapsedSec = 0;
  private renderStatsTimer = 0;
  private titlePanTime = 0;
  private zoomed = false;
  private currentFov = 56;
  private shakeIntensity = 0;
  private enemyRaidTimer = 0;
  private shipBombardTimer = 0;

  private readonly touchSnap: CoastalTouchSnapshot = { yaw: 0, elev: 0, fire: false, zoom: false };
  private readonly markers: CoastalTargetMarker[] = [];

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpLead = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpDefenseTarget = new THREE.Vector3(COASTAL_DEFENSE_LINE.x, 22, COASTAL_DEFENSE_LINE.z);
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpUnitZ = new THREE.Vector3(0, 0, -1);
  private readonly tmpAB = new THREE.Vector3();
  private readonly tmpAP = new THREE.Vector3();
  private readonly tmpClosest = new THREE.Vector3();

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.host.isPlaying() || e.isComposing) return;
    if (e.code === 'Digit1' && this.allowedStations[0]) this.switchStation(this.allowedStations[0]);
    else if (e.code === 'Digit2' && this.allowedStations[1]) this.switchStation(this.allowedStations[1]);
    else if (e.code === 'Digit3' && this.allowedStations[2]) this.switchStation(this.allowedStations[2]);
    else if (e.code === 'KeyQ' && this.allowedStations.length > 1) this.cycleStation(-1);
    else if (e.code === 'KeyE' && this.allowedStations.length > 1) this.cycleStation(1);
    else if (e.code === 'KeyZ') this.keyZoomHeld = true;
    else if (e.code === 'Space') {
      e.preventDefault();
      this.keyFireHeld = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyZ') this.keyZoomHeld = false;
    else if (e.code === 'Space') this.keyFireHeld = false;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.host.isPlaying()) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, .coastal-stick, .coastal-station-bar, .overlay')) return;
    if (e.button === 0) {
      this.mouseAimActive = true;
      this.mouseFireHeld = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    } else if (e.button === 2) {
      this.rightZoomHeld = true;
    }
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.host.isPlaying() || !this.mouseAimActive) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    const sens = this.zoomed ? 0.0022 : 0.0042;
    this.adjustAim(-dx * sens, -dy * sens);
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseAimActive = false;
      this.mouseFireHeld = false;
    } else if (e.button === 2) {
      this.rightZoomHeld = false;
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    if (this.host.isPlaying()) e.preventDefault();
  };

  constructor(
    container: HTMLElement,
    world: World,
    host: ModeHost,
    variant: CoastalVariant = 'aa'
  ) {
    this.variant = variant;
    this.id = variant === 'aa' ? 'coastal_aa' : 'beach_defense';
    this.allowedStations = variant === 'aa' ? AA_STATIONS : BEACH_STATIONS;
    this.activeStation = this.allowedStations[0];
    this.container = container;
    this.world = world;
    this.host = host;

    this.world.setMap('pearl_harbor');
    this.camera = new THREE.PerspectiveCamera(
      COASTAL_STATIONS[this.activeStation].baseFov,
      window.innerWidth / Math.max(1, window.innerHeight),
      1.0,
      6200
    );

    this.effects = new EffectsSystem(this.world.scene, this.world.lighting.sunDirection);
    this.sfx = new CoastalSfx();
    this.emplacements = buildCoastalEmplacements(this.world.scene);

    if (variant === 'aa') {
      this.progressStorageKey = COASTAL_AA_BALANCE.storageKey;
      this.totalWaves = COASTAL_AA_BALANCE.waves.length;
      this.totalWaveTargets = COASTAL_AA_BALANCE.waves.reduce((sum, w) => sum + w.planes.length, 0);
      this.baseHp = COASTAL_AA_BALANCE.baseMaxHp;
      this.invasion = null;
    } else {
      this.progressStorageKey = BEACH_DEFENSE_BALANCE.storageKey;
      this.totalWaves = BEACH_DEFENSE_BALANCE.waves.length;
      this.totalWaveTargets = BEACH_DEFENSE_BALANCE.waves.reduce((sum, w) => sum + w.ships.length, 0);
      this.baseHp = BEACH_DEFENSE_BALANCE.baseMaxHp;
      this.invasion = new CoastalInvasionForce(this.world.scene);
    }
    this.progress = loadModeProgress(this.progressStorageKey);

    // Impact ring preview for coastal artillery ballistic arc
    const ringGeo = new THREE.RingGeometry(18, 25, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc857,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.impactRing = new THREE.Mesh(ringGeo, ringMat);
    this.impactRing.rotation.x = -Math.PI * 0.5;
    this.impactRing.position.y = 0.85;
    this.impactRing.visible = false;
    this.world.scene.add(this.impactRing);

    if (variant === 'aa') {
      // Coastal AA owns only enemy aircraft with independent maxHp
      const maxPlanes = COASTAL_AA_BALANCE.waves.reduce((max, w) => Math.max(max, w.planes.length), 0);
      for (let i = 0; i < maxPlanes; i++) {
        this.enemies.push(
          new EnemyAircraft(
            this.world.scene,
            `caa-enemy-${i + 1}`,
            i,
            COASTAL_AA_BALANCE.enemyFighter.maxHp
          )
        );
      }
    } else {
      // Beach Defense owns only offshore ships (plus CoastalInvasionForce above) with independent maxHp
      const dd = BEACH_DEFENSE_BALANCE.destroyer;
      const cl = BEACH_DEFENSE_BALANCE.cruiser;
      this.ships.push(
        new Ship(this.world.scene, {
          id: 'bd-dd-1',
          name: '驱逐舰',
          kind: 'destroyer',
          maxHp: dd.maxHp,
          score: dd.score,
          length: 84,
          width: 14,
          height: 11,
          speed: dd.speed,
          startX: -140,
          startZ: 620,
          startYaw: Math.PI * 0.5,
          turretOffsets: [[0, 10, -20]],
          aaRange: dd.aaRange,
          aaIntervalSec: dd.aaIntervalSec,
        }),
        new Ship(this.world.scene, {
          id: 'bd-cl-1',
          name: '轻巡洋舰',
          kind: 'cruiser',
          maxHp: cl.maxHp,
          score: cl.score,
          length: 120,
          width: 19,
          height: 14,
          speed: cl.speed,
          startX: 160,
          startZ: 720,
          startYaw: -Math.PI * 0.5,
          turretOffsets: [[0, 13, -34]],
          aaRange: cl.aaRange,
          aaIntervalSec: cl.aaIntervalSec,
        })
      );
    }

    // Shot pool & 2 instanced renderers (1 DC tracers + 1 DC shells)
    for (let i = 0; i < MAX_SHOTS; i++) {
      this.shots.push({
        active: false,
        isShell: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        damage: 0,
        blastRadius: 0,
        life: 0,
        maxLife: 1,
        kind: 'aa',
      });
    }

    const tracerBase = new THREE.PlaneGeometry(2, 2);
    this.tracerGeo = new THREE.InstancedBufferGeometry();
    this.tracerGeo.index = tracerBase.index;
    this.tracerGeo.attributes.position = tracerBase.attributes.position;
    this.tracerGeo.attributes.uv = tracerBase.attributes.uv;
    this.tracerGeo.instanceCount = 0;
    this.tracerPosLenAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerDirKindAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerPosLenAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerDirKindAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerGeo.setAttribute('aPosLen', this.tracerPosLenAttr);
    this.tracerGeo.setAttribute('aDirKind', this.tracerDirKindAttr);
    tracerBase.dispose();
    const tracerMat = new THREE.ShaderMaterial({
      vertexShader: TRACER_VERT,
      fragmentShader: TRACER_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
      lights: false,
    });
    this.tracerMesh = new THREE.Mesh(this.tracerGeo, tracerMat);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.visible = false;
    this.world.scene.add(this.tracerMesh);

    const shellGeo = new THREE.CylinderGeometry(0.45, 0.85, 5.2, 8);
    shellGeo.rotateX(Math.PI * 0.5);
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xffaa33 });
    this.shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELLS);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.count = 0;
    this.shellMesh.visible = false;
    this.world.scene.add(this.shellMesh);

    this.hud = new CoastalHUD(
      this.container,
      this.variant,
      this.allowedStations,
      (s) => this.switchStation(s),
      host.onTogglePause,
      host.onToggleFullscreen,
      () => {
        const nextMuted = !this.sfx.isMuted();
        this.sfx.setMuted(nextMuted);
        this.host.onSoundMutedChange?.(nextMuted);
        return nextMuted;
      }
    );

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);

    this.syncTitleBackdrop();
  }

  get mapId(): MapId {
    return 'pearl_harbor';
  }

  setHudVisible(visible: boolean): void {
    this.hud.setVisible(visible);
  }

  setSoundMuted(muted: boolean): void {
    this.sfx.setMuted(muted);
    this.hud.setMuted(muted);
  }

  showToast(text: string, durationSec?: number): void {
    this.hud.showToast(text, durationSec);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  applyQuality(preset: QualityPreset): void {
    this.effects.setParticleScale(preset.particleRatio);
  }

  onMapChanged(_mapId: MapId): void {
    // Split AA & Beach modes are anchored on Pearl Harbor Ford Island south cape
    this.world.setMap('pearl_harbor');
    this.syncTitleBackdrop();
  }

  switchStation(station: CoastalStationId): void {
    if (!this.allowedStations.includes(station)) return;
    this.activeStation = station;
    this.fireCooldown = Math.min(this.fireCooldown, 0.2);
    for (const id of COASTAL_STATION_ORDER) {
      this.emplacements[id].ringMesh.visible = id === station;
    }
    const spec = COASTAL_STATIONS[station];
    this.hud.showToast(`切换阵地：${spec.label}（${spec.targetHint}）`, 1.4);
  }

  private cycleStation(dir: number): void {
    if (this.allowedStations.length <= 1) return;
    const idx = this.allowedStations.indexOf(this.activeStation);
    const next = (idx + dir + this.allowedStations.length) % this.allowedStations.length;
    this.switchStation(this.allowedStations[next]);
  }

  private registerHit(): void {
    this.hud.triggerHitmarker();
    this.sfx.playHitmarker();
  }

  private adjustAim(dYaw: number, dElev: number): void {
    const s = this.activeStation;
    const spec = COASTAL_STATIONS[s];
    this.stationYaw[s] = Math.max(-spec.yawHalfArcRad, Math.min(spec.yawHalfArcRad, this.stationYaw[s] + dYaw));
    this.stationElev[s] = Math.max(spec.minElevRad, Math.min(spec.maxElevRad, this.stationElev[s] + dElev));
  }

  syncTitleBackdrop(): void {
    this.world.setMap('pearl_harbor');
    this.spawnWave(1, true);
    this.applyEmplacementTransforms();
    for (const id of COASTAL_STATION_ORDER) {
      this.emplacements[id].ringMesh.visible = false;
    }
    this.impactRing.visible = false;
  }

  clearInputs(): void {
    this.mouseAimActive = false;
    this.mouseFireHeld = false;
    this.rightZoomHeld = false;
    this.keyZoomHeld = false;
    this.keyFireHeld = false;
    this.hud.resetTouch();
  }

  resetForSortie(): void {
    this.clearInputs();
    this.world.reset();
    this.effects.reset();
    this.hud.reset();
    for (const sh of this.shots) sh.active = false;
    this.tracerGeo.instanceCount = 0;
    this.tracerMesh.visible = false;
    this.shellMesh.count = 0;
    this.shellMesh.visible = false;

    this.stationYaw.aa = 0;
    this.stationYaw.artillery = 0;
    this.stationYaw.mg = 0;
    this.stationElev.aa = 0.24;
    this.stationElev.artillery = 0.08;
    this.stationElev.mg = -0.04;
    this.stationHeat.aa = 0;
    this.stationHeat.artillery = 0;
    this.stationHeat.mg = 0;
    this.stationOverheat.aa = false;
    this.stationOverheat.artillery = false;
    this.stationOverheat.mg = false;
    this.fireCooldown = 0;

    this.progress = loadModeProgress(this.progressStorageKey);
    this.baseHp = this.variant === 'aa' ? COASTAL_AA_BALANCE.baseMaxHp : BEACH_DEFENSE_BALANCE.baseMaxHp;
    this.wave = 1;
    this.waveTransition = 0;
    this.score = 0;
    this.airSeaKills = 0;
    this.landingKills = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.elapsedSec = 0;
    this.shakeIntensity = 0;
    this.enemyRaidTimer = 0;
    this.shipBombardTimer = 0;
    this.activeStation = this.allowedStations[0];
    for (const id of COASTAL_STATION_ORDER) {
      this.emplacements[id].ringMesh.visible = id === this.activeStation;
    }

    this.spawnWave(1, false);
    this.applyEmplacementTransforms();
    this.syncCamera(1, true);
    if (this.variant === 'aa') {
      this.hud.showToast('第 1 波敌机来袭！锁定提前量圆点连续防空射击', 2.8);
    } else {
      this.hud.showToast('第 1 波抢滩来袭！1机枪（登陆艇/步兵） / 2岸防炮（敌舰）', 2.8);
    }
  }

  private completeSortie(victory: boolean, reason: SortieSummary['reason']): void {
    const prevBest = this.progress.bestScore;
    this.progress = recordModeProgress(
      this.progressStorageKey,
      this.progress,
      this.wave,
      this.score,
      victory
    );
    this.lastSortieNewRecord = Math.round(this.score) > 0 && Math.round(this.score) > prevBest;
    this.host.onFinishSortie(victory, reason);
  }

  private spawnWave(wave: number, silent: boolean): void {
    this.wave = wave;
    for (const e of this.enemies) e.deactivate();
    for (const s of this.ships) s.deactivate();
    this.invasion?.reset();

    if (this.variant === 'aa') {
      const waveSpec = COASTAL_AA_BALANCE.waves[wave - 1] ?? COASTAL_AA_BALANCE.waves[0];
      waveSpec.planes.forEach((p, idx) => {
        this.enemies[idx]?.spawnAt(
          p.x,
          p.y,
          p.z,
          p.yaw,
          p.patrolX,
          p.patrolZ,
          p.patrolRadius,
          p.maxHp
        );
      });
      if (!silent && waveSpec.toastOnStart) {
        this.hud.showToast(waveSpec.toastOnStart, 3.0);
      }
      return;
    }

    // Beach Defense variant: landing craft, troops & offshore support ships (NO enemy aircraft)
    const waveSpec = BEACH_DEFENSE_BALANCE.waves[wave - 1] ?? BEACH_DEFENSE_BALANCE.waves[0];
    for (const sh of waveSpec.ships) {
      this.ships[sh.slotIndex]?.spawnAt(sh.x, sh.z, sh.yaw);
    }
    if (this.invasion) {
      const troopHp = BEACH_DEFENSE_BALANCE.troop.maxHp;
      const troopSpeed = BEACH_DEFENSE_BALANCE.troop.speed;
      for (const c of waveSpec.craft) {
        this.invasion.spawnCraft(c.x, c.z, c.targetX, c.speed, c.maxHp, c.troopCount, troopHp, troopSpeed);
      }
    }
    if (!silent && waveSpec.toastOnStart) {
      this.hud.showToast(waveSpec.toastOnStart, 3.0);
    }
  }

  tickTitle(dt: number): void {
    this.titlePanTime += dt;
    const cx = Math.sin(this.titlePanTime * 0.14) * 140;
    this.camera.position.set(cx, 58, 120);
    this.camera.lookAt(0, 14, 480);
    this.world.ocean.update(dt, this.camera.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
    this.world.sky.update(this.camera.position, dt, this.camera.position);
  }

  tickPlaying(dt: number, kbSnap: KeyboardInputSnapshot): boolean {
    this.elapsedSec += dt;
    this.hud.getTouchSnapshot(this.touchSnap);

    // Controls: keyboard WASD + touch joystick
    const yawInput = -kbSnap.turn + this.touchSnap.yaw;
    const elevInput = kbSnap.pitch + this.touchSnap.elev;
    this.zoomed = this.keyZoomHeld || this.rightZoomHeld || this.touchSnap.zoom;
    const turnRate = (this.activeStation === 'artillery' ? 0.72 : 1.05) * (this.zoomed ? 0.48 : 1.0);
    if (Math.abs(yawInput) > 0.01 || Math.abs(elevInput) > 0.01) {
      this.adjustAim(yawInput * turnRate * dt, elevInput * turnRate * 0.85 * dt);
    }

    this.applyEmplacementTransforms();

    // Weapon heat cooling & firing
    for (const id of COASTAL_STATION_ORDER) {
      const spec = COASTAL_STATIONS[id];
      if (spec.heatPerShot > 0 && this.stationHeat[id] > 0) {
        this.stationHeat[id] = Math.max(0, this.stationHeat[id] - spec.coolRate * dt);
        if (this.stationOverheat[id] && this.stationHeat[id] <= 0.25) {
          this.stationOverheat[id] = false;
        }
      }
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    const wantsFire = this.keyFireHeld || kbSnap.fire || this.mouseFireHeld || this.touchSnap.fire;
    if (wantsFire && this.fireCooldown <= 0 && !this.stationOverheat[this.activeStation]) {
      this.fireActiveStation();
    }

    // Update enemy aircraft orbiting over the cape (AA mode only)
    const terrainFn = (x: number, z: number): number => this.world.getTerrainHeightAt(x, z);
    let raidersClose = 0;
    if (this.variant === 'aa') {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        e.update(
          dt,
          this.tmpDefenseTarget,
          true,
          () => {},
          (pos, dark) => this.effects.spawnSmoke(pos, dark, 2.2),
          terrainFn
        );
        if (
          Math.hypot(e.position.x - COASTAL_DEFENSE_LINE.x, e.position.z - COASTAL_DEFENSE_LINE.z) <
          COASTAL_AA_BALANCE.raidCloseRadiusM
        ) {
          raidersClose++;
        }
      }
    }

    // Update enemy ships patrolling south entrance & landing craft/troops (Beach Defense only)
    const openWaterCheck = (x: number, z: number): boolean => this.world.isOpenWater(x, z);
    let shipsAlive = 0;
    let breachingTroops = 0;
    if (this.variant === 'beach') {
      for (const s of this.ships) {
        if (s.alive) shipsAlive++;
        s.update(
          dt,
          this.tmpDefenseTarget,
          true,
          () => {},
          (pos, dark, scale) => this.effects.spawnSmoke(pos, dark, scale),
          openWaterCheck
        );
      }
      breachingTroops = this.invasion ? this.invasion.update(dt, terrainFn) : 0;
    }

    // Defense HP drain from mode-specific threats only
    let drain = 0;
    if (this.variant === 'aa') {
      if (raidersClose > 0) {
        this.enemyRaidTimer += dt;
        if (this.enemyRaidTimer > COASTAL_AA_BALANCE.raidGraceSec) {
          drain += raidersClose * COASTAL_AA_BALANCE.raidDrainPerPlaneSec;
        }
      }
    } else {
      drain += breachingTroops * BEACH_DEFENSE_BALANCE.troopBreachDrainPerSec;
      if (shipsAlive > 0) {
        this.shipBombardTimer += dt;
        if (this.shipBombardTimer > BEACH_DEFENSE_BALANCE.shipGraceSec) {
          drain += shipsAlive * BEACH_DEFENSE_BALANCE.shipDrainPerShipSec;
        }
      }
    }
    if (drain > 0) {
      this.baseHp = Math.max(0, this.baseHp - drain * dt);
      if (drain > 0.9 && Math.random() < dt * 0.8) {
        this.hud.triggerDamageFlash();
      }
      if (this.baseHp <= 0) {
        this.completeSortie(false, 'base');
        return false;
      }
    }

    this.updateShots(dt);
    this.world.update(dt, this.camera.position, this.camera.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
    this.effects.update(dt, this.camera.position, openWaterCheck);
    this.syncCamera(dt, false);
    this.updateImpactPreview();

    // Wave clear / victory check
    const alivePlanes = this.getAliveEnemies();
    const aliveShips = this.getAliveShips();
    const craftLeft = this.invasion ? this.invasion.aliveCraftCount : 0;
    const troopsLeft = this.invasion ? this.invasion.aliveTroopCount : 0;
    const waveCleared =
      this.variant === 'aa'
        ? alivePlanes === 0
        : aliveShips === 0 && craftLeft === 0 && troopsLeft === 0;
    if (waveCleared) {
      if (this.wave < this.totalWaves) {
        if (this.waveTransition <= 0) {
          this.waveTransition =
            this.variant === 'aa'
              ? COASTAL_AA_BALANCE.waveTransitionSec
              : BEACH_DEFENSE_BALANCE.waveTransitionSec;
          this.hud.showToast(`第 ${this.wave} 波防线守住！第 ${this.wave + 1} 波即将抵达`, 2.2);
        } else {
          this.waveTransition -= dt;
          if (this.waveTransition <= 0) {
            this.spawnWave(this.wave + 1, false);
          }
        }
      } else {
        this.completeSortie(true, 'cleared');
        return false;
      }
    } else {
      this.waveTransition = 0;
    }

    const leadScreenPos = this.computeLeadPip();
    this.buildMarkers();
    const spec = COASTAL_STATIONS[this.activeStation];
    const reload01 = spec.fireIntervalSec > 0.5 ? Math.max(0, Math.min(1, this.fireCooldown / spec.fireIntervalSec)) : 0;

    this.hud.update(dt, {
      station: this.activeStation,
      baseHp: this.baseHp,
      wave: this.wave,
      totalWaves: this.totalWaves,
      score: this.score,
      bestScore: this.progress.bestScore,
      enemiesLeft: alivePlanes,
      shipsLeft: aliveShips,
      craftLeft,
      troopsLeft,
      heat01: this.stationHeat[this.activeStation],
      overheated: this.stationOverheat[this.activeStation],
      reload01,
      zoomed: this.zoomed,
      leadScreenPos,
      markers: this.markers,
      camera: this.camera,
    });

    this.renderStatsTimer += dt;
    if (this.renderStatsTimer >= 0.2) {
      this.renderStatsTimer = 0;
      return true;
    }
    return false;
  }

  private applyEmplacementTransforms(): void {
    for (const id of COASTAL_STATION_ORDER) {
      const rig = this.emplacements[id];
      const spec = COASTAL_STATIONS[id];
      rig.yawPivot.rotation.y = spec.baseYaw + this.stationYaw[id];
      rig.barrelPivot.rotation.x = this.stationElev[id];
    }
  }

  private getActiveMuzzleAndDir(outOrigin: THREE.Vector3, outDir: THREE.Vector3): void {
    const rig = this.emplacements[this.activeStation];
    rig.barrelPivot.updateWorldMatrix(true, false);
    outOrigin.copy(rig.muzzleLocal).applyMatrix4(rig.barrelPivot.matrixWorld);
    outDir.set(0, 0, -1).transformDirection(rig.barrelPivot.matrixWorld).normalize();
  }

  private syncCamera(dt: number, snap: boolean): void {
    const spec = COASTAL_STATIONS[this.activeStation];
    const rig = this.emplacements[this.activeStation];
    this.getActiveMuzzleAndDir(this.tmpOrigin, this.tmpDir);

    rig.yawPivot.getWorldPosition(this.tmpCamPos);
    this.tmpCamPos.y += spec.cameraHeight - 3.6;
    this.tmpCamPos.addScaledVector(this.tmpDir, -spec.cameraDist);
    const groundY = Math.max(2.5, this.world.getTerrainHeightAt(this.tmpCamPos.x, this.tmpCamPos.z));
    if (this.tmpCamPos.y < groundY + 2.8) this.tmpCamPos.y = groundY + 2.8;

    this.tmpLook.copy(this.tmpOrigin).addScaledVector(this.tmpDir, 220);

    if (snap) {
      this.camera.position.copy(this.tmpCamPos);
      this.currentFov = spec.baseFov;
    } else {
      const alpha = 1 - Math.exp(-12 * dt);
      this.camera.position.lerp(this.tmpCamPos, alpha);
      const targetFov = this.zoomed ? spec.zoomFov : spec.baseFov;
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-10 * dt));
    }

    if (this.shakeIntensity > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity *= Math.exp(-10 * dt);
    } else {
      this.shakeIntensity = 0;
    }

    this.camera.fov = this.currentFov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.tmpLook);
  }

  private updateImpactPreview(): void {
    if (this.activeStation !== 'artillery') {
      this.impactRing.visible = false;
      return;
    }
    const spec = COASTAL_STATIONS.artillery;
    this.getActiveMuzzleAndDir(this.tmpOrigin, this.tmpDir);
    const vy = this.tmpDir.y * spec.projectileSpeed;
    const disc = vy * vy + 2 * spec.gravity * Math.max(0.1, this.tmpOrigin.y);
    if (disc < 0) {
      this.impactRing.visible = false;
      return;
    }
    const tHit = (vy + Math.sqrt(disc)) / spec.gravity;
    if (tHit <= 0 || tHit > 12) {
      this.impactRing.visible = false;
      return;
    }
    const hx = this.tmpOrigin.x + this.tmpDir.x * spec.projectileSpeed * tHit;
    const hz = this.tmpOrigin.z + this.tmpDir.z * spec.projectileSpeed * tHit;
    this.impactRing.position.set(hx, Math.max(0.85, this.world.getTerrainHeightAt(hx, hz) + 0.6), hz);
    this.impactRing.visible = true;
  }

  private fireActiveStation(): void {
    const spec = COASTAL_STATIONS[this.activeStation];
    const slot = this.shots.find((s) => !s.active);
    if (!slot) return;

    this.getActiveMuzzleAndDir(this.tmpOrigin, this.tmpDir);
    this.tmpDir.x += (Math.random() - 0.5) * spec.spreadRad * 2;
    this.tmpDir.y += (Math.random() - 0.5) * spec.spreadRad * 2;
    this.tmpDir.z += (Math.random() - 0.5) * spec.spreadRad * 2;
    this.tmpDir.normalize();

    slot.active = true;
    slot.isShell = this.activeStation === 'artillery';
    slot.kind = this.activeStation;
    slot.pos.copy(this.tmpOrigin);
    slot.prevPos.copy(this.tmpOrigin);
    slot.vel.copy(this.tmpDir).multiplyScalar(spec.projectileSpeed);
    slot.damage = spec.damage;
    slot.blastRadius = spec.blastRadius;
    slot.life = 0;
    slot.maxLife = slot.isShell ? 9.5 : spec.maxRange / spec.projectileSpeed;

    this.fireCooldown = spec.fireIntervalSec;
    this.shotsFired++;
    if (slot.isShell) this.sfx.playArtilleryFire();
    else if (this.activeStation === 'aa') this.sfx.playAAFire();
    else this.sfx.playMGFire();
    if (spec.heatPerShot > 0) {
      this.stationHeat[this.activeStation] = Math.min(1, this.stationHeat[this.activeStation] + spec.heatPerShot);
      if (this.stationHeat[this.activeStation] >= 1) {
        this.stationOverheat[this.activeStation] = true;
        this.sfx.playOverheat();
        this.hud.showToast(`${spec.shortLabel}过热，散热中…`, 1.4);
      }
    }
    this.effects.spawnHitSparks(this.tmpOrigin, slot.isShell ? 7 : 3);
    this.shakeIntensity = Math.min(1.6, this.shakeIntensity + (slot.isShell ? 0.95 : 0.14));
  }

  private updateShots(dt: number): void {
    const posLenArr = this.tracerPosLenAttr.array as Float32Array;
    const dirKindArr = this.tracerDirKindAttr.array as Float32Array;
    let tracerCount = 0;
    let shellCount = 0;

    for (let i = 0; i < this.shots.length; i++) {
      const sh = this.shots[i];
      if (!sh.active) continue;
      sh.prevPos.copy(sh.pos);
      if (sh.isShell) sh.vel.y -= COASTAL_STATIONS.artillery.gravity * dt;
      sh.pos.addScaledVector(sh.vel, dt);
      sh.life += dt;

      let hit = false;
      if (sh.isShell) {
        // Direct hit on enemy ships
        for (const ship of this.ships) {
          if (ship.alive && ship.containsPoint(sh.pos, 8)) {
            this.detonateShell(sh.pos, sh.damage, sh.blastRadius);
            hit = true;
            break;
          }
        }
        // Water or ground impact
        if (!hit && sh.pos.y <= Math.max(0.2, this.world.getTerrainHeightAt(sh.pos.x, sh.pos.z))) {
          this.detonateShell(sh.pos, sh.damage, sh.blastRadius);
          hit = true;
        }
      } else {
        // AA / MG straight bullet hits scoped strictly to the active mode's NPC pool
        if (this.variant === 'aa') {
          const aaCfg = COASTAL_AA_BALANCE.enemyFighter;
          const hitR = aaCfg.hitRadius + aaCfg.hitRadiusBonus;
          for (const e of this.enemies) {
            if (!e.alive) continue;
            if (distSqPointToSegment(e.position, sh.prevPos, sh.pos, this.tmpAB, this.tmpAP, this.tmpClosest) <= hitR * hitR) {
              this.shotsHit++;
              this.registerHit();
              this.effects.spawnHitSparks(sh.pos, 5);
              if (e.applyDamage(sh.damage)) {
                this.airSeaKills++;
                this.score += aaCfg.score;
                this.effects.spawnExplosion(e.position, 1.35);
                this.sfx.playExplosion(1.2);
                this.hud.showToast(`击落敌机 +${aaCfg.score}`, 1.4);
              }
              hit = true;
              break;
            }
          }
        } else if (this.invasion) {
          const craftCfg = BEACH_DEFENSE_BALANCE.landingCraft;
          for (const c of this.invasion.craft) {
            if (!c.active || !c.alive) continue;
            if (distSqPointToSegment(c.pos, sh.prevPos, sh.pos, this.tmpAB, this.tmpAP, this.tmpClosest) <= craftCfg.hitRadius * craftCfg.hitRadius) {
              this.shotsHit++;
              this.registerHit();
              this.effects.spawnHitSparks(sh.pos, 4);
              c.hp -= sh.damage;
              if (c.hp <= 0) {
                c.alive = false;
                this.landingKills++;
                this.score += craftCfg.score;
                this.effects.spawnExplosion(c.pos, 1.15);
                this.effects.spawnWaterSplash(c.pos, 1.1);
                this.sfx.playExplosion(1.0);
                this.hud.showToast(`击沉登陆艇 +${craftCfg.score}`, 1.4);
              }
              hit = true;
              break;
            }
          }
          if (!hit) {
            const troopCfg = BEACH_DEFENSE_BALANCE.troop;
            for (const t of this.invasion.troops) {
              if (!t.active || !t.alive) continue;
              if (distSqPointToSegment(t.pos, sh.prevPos, sh.pos, this.tmpAB, this.tmpAP, this.tmpClosest) <= troopCfg.hitRadius * troopCfg.hitRadius) {
                this.shotsHit++;
                this.registerHit();
                this.effects.spawnHitSparks(sh.pos, 3);
                t.hp -= sh.damage;
                if (t.hp <= 0) {
                  t.alive = false;
                  this.landingKills++;
                  this.score += troopCfg.score;
                }
                hit = true;
                break;
              }
            }
          }
        }
        if (!hit && sh.pos.y <= 0.3) {
          if (this.world.isOpenWater(sh.pos.x, sh.pos.z)) {
            this.effects.spawnWaterSplash(sh.pos, 0.35);
          }
          hit = true;
        }
      }

      if (hit || sh.life >= sh.maxLife) {
        sh.active = false;
        continue;
      }

      if (sh.isShell && shellCount < MAX_SHELLS) {
        this.tmpDir.copy(sh.vel).normalize();
        this.tmpQuat.setFromUnitVectors(this.tmpUnitZ, this.tmpDir);
        this.tmpMatrix.compose(sh.pos, this.tmpQuat, this.tmpScale);
        this.shellMesh.setMatrixAt(shellCount++, this.tmpMatrix);
      } else if (!sh.isShell && tracerCount < MAX_TRACERS) {
        const idx4 = tracerCount * 4;
        this.tmpDir.copy(sh.vel).normalize();
        posLenArr[idx4] = sh.pos.x;
        posLenArr[idx4 + 1] = sh.pos.y;
        posLenArr[idx4 + 2] = sh.pos.z;
        posLenArr[idx4 + 3] = sh.kind === 'aa' ? 24 : 16;
        dirKindArr[idx4] = this.tmpDir.x;
        dirKindArr[idx4 + 1] = this.tmpDir.y;
        dirKindArr[idx4 + 2] = this.tmpDir.z;
        dirKindArr[idx4 + 3] = sh.kind === 'aa' ? 0 : 1;
        tracerCount++;
      }
    }

    this.tracerGeo.instanceCount = tracerCount;
    this.tracerMesh.visible = tracerCount > 0;
    if (tracerCount > 0) {
      this.tracerPosLenAttr.needsUpdate = true;
      this.tracerDirKindAttr.needsUpdate = true;
    }

    this.shellMesh.count = shellCount;
    this.shellMesh.visible = shellCount > 0;
    if (shellCount > 0) {
      this.shellMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private detonateShell(pos: THREE.Vector3, damage: number, blastRadius: number): void {
    if (this.world.isOpenWater(pos.x, pos.z) && pos.y < 3) {
      this.effects.spawnWaterSplash(pos, 1.9);
    }
    this.effects.spawnExplosion(pos, 1.75);
    this.sfx.playExplosion(1.6);
    this.shakeIntensity = Math.min(1.8, this.shakeIntensity + 0.55);

    let anyHit = false;
    for (const ship of this.ships) {
      if (!ship.alive) continue;
      if (ship.containsPoint(pos, blastRadius * 0.65) || ship.position.distanceTo(pos) <= blastRadius + ship.halfLength * 0.5) {
        anyHit = true;
        if (ship.applyDamage(damage)) {
          this.airSeaKills++;
          this.score += ship.score;
          this.effects.spawnExplosion(ship.position, 2.4);
          this.sfx.playExplosion(2.2);
          this.hud.showToast(`岸防炮击沉 ${ship.name}！+${ship.score}`, 2.4);
        }
      }
    }
    if (this.invasion) {
      const craftScore = BEACH_DEFENSE_BALANCE.landingCraft.score;
      for (const c of this.invasion.craft) {
        if (!c.active || !c.alive) continue;
        if (c.pos.distanceTo(pos) <= blastRadius) {
          anyHit = true;
          c.hp -= damage;
          if (c.hp <= 0) {
            c.alive = false;
            this.landingKills++;
            this.score += craftScore;
            this.effects.spawnExplosion(c.pos, 1.2);
            this.sfx.playExplosion(1.1);
          }
        }
      }
      const troopScore = BEACH_DEFENSE_BALANCE.troop.score;
      for (const t of this.invasion.troops) {
        if (!t.active || !t.alive) continue;
        if (t.pos.distanceTo(pos) <= blastRadius) {
          anyHit = true;
          t.hp -= damage;
          if (t.hp <= 0) {
            t.alive = false;
            this.landingKills++;
            this.score += troopScore;
          }
        }
      }
    }
    if (anyHit) {
      this.shotsHit++;
      this.registerHit();
    }
  }

  private computeLeadPip(): { x: number; y: number } | null {
    if (this.activeStation !== 'aa') return null;
    this.getActiveMuzzleAndDir(this.tmpOrigin, this.tmpDir);
    let bestEnemy: EnemyAircraft | null = null;
    let bestCos = Math.cos((32 * Math.PI) / 180);
    for (const e of this.enemies) {
      if (!e.alive) continue;
      this.tmpAP.subVectors(e.position, this.tmpOrigin).normalize();
      const cos = this.tmpDir.dot(this.tmpAP);
      if (cos > bestCos) {
        bestCos = cos;
        bestEnemy = e;
      }
    }
    if (!bestEnemy) return null;
    const ok = computeLeadPoint(
      this.tmpOrigin,
      this.tmpAB.set(0, 0, 0),
      bestEnemy.position,
      bestEnemy.velocity,
      COASTAL_STATIONS.aa.projectileSpeed,
      COASTAL_STATIONS.aa.maxRange,
      this.tmpLead
    );
    if (!ok) return null;
    this.tmpProj.copy(this.tmpLead).project(this.camera);
    if (this.tmpProj.z > 1 || this.tmpProj.z < -1) return null;
    return {
      x: Math.round((this.tmpProj.x * 0.5 + 0.5) * window.innerWidth),
      y: Math.round((-this.tmpProj.y * 0.5 + 0.5) * window.innerHeight),
    };
  }

  private buildMarkers(): void {
    this.markers.length = 0;
    for (const e of this.enemies) {
      if (e.alive) this.markers.push({ worldPos: e.position, kind: 'plane', label: '✈ 敌机' });
    }
    for (const s of this.ships) {
      if (s.alive) this.markers.push({ worldPos: s.position, kind: 'ship', label: `⛴ ${s.name}` });
    }
    if (this.invasion) {
      for (const c of this.invasion.craft) {
        if (c.active && c.alive) this.markers.push({ worldPos: c.pos, kind: 'craft', label: '🚤 登陆艇' });
      }
      if (this.markers.length < 8) {
        for (const t of this.invasion.troops) {
          if (t.active && t.alive) {
            this.markers.push({ worldPos: t.pos, kind: 'troop', label: '•' });
            if (this.markers.length >= 8) break;
          }
        }
      }
    }
  }

  private getAliveEnemies(): number {
    let n = 0;
    for (const e of this.enemies) if (e.alive) n++;
    return n;
  }

  private getAliveShips(): number {
    let n = 0;
    for (const s of this.ships) if (s.alive) n++;
    return n;
  }

  getSortieSummary(victory: boolean, reason?: SortieSummary['reason']): SortieSummary {
    const isAA = this.variant === 'aa';
    const craftLeft = this.invasion ? this.invasion.aliveCraftCount : 0;
    const troopsLeft = this.invasion ? this.invasion.aliveTroopCount : 0;
    return {
      victory,
      reason,
      mapId: 'pearl_harbor',
      kills: this.airSeaKills,
      totalEnemies: this.totalWaveTargets,
      shipsSunk: isAA ? 0 : this.landingKills,
      totalShips: isAA ? 0 : this.landingKills + craftLeft + troopsLeft,
      accuracyPct: this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0,
      elapsedSec: this.elapsedSec,
      score: this.score,
      bestScore: this.progress.bestScore,
      isNewRecord: this.lastSortieNewRecord,
      labels: isAA
        ? {
            kills: '击落敌机',
            ships: '其他目标',
            victoryEyebrow: 'VICTORY · 防空大捷',
            victoryTitle: '福特岛空域保全 · 全歼来袭敌机！',
            baseDefeatTitle: '福特岛防空阵地失守',
          }
        : {
            kills: '击沉敌舰',
            ships: '拦截登陆',
            victoryEyebrow: 'VICTORY · 抢滩防卫大捷',
            victoryTitle: '福特岛滩头保全 · 击退登陆编队！',
            baseDefeatTitle: '福特岛滩头防线失守',
          },
    };
  }

  getRenderStatsExtras(): Record<string, unknown> {
    return {
      mode: this.id,
      station: this.activeStation,
      baseHp: Math.round(this.baseHp),
      wave: this.wave,
      storageKey: this.progressStorageKey,
      bestScore: this.progress.bestScore,
      highestWave: this.progress.highestWave,
      clearedCount: this.progress.clearedCount,
      enemiesLeft: this.getAliveEnemies(),
      shipsLeft: this.getAliveShips(),
      craftLeft: this.invasion ? this.invasion.aliveCraftCount : 0,
      troopsLeft: this.invasion ? this.invasion.aliveTroopCount : 0,
    };
  }

  getDebugState(): Record<string, unknown> {
    return {
      mode: this.id,
      station: this.activeStation,
      storageKey: this.progressStorageKey,
      bestScore: this.progress.bestScore,
      highestWave: this.progress.highestWave,
      clearedCount: this.progress.clearedCount,
      score: this.score,
      baseHp: Number(this.baseHp.toFixed(1)),
      wave: this.wave,
      totalWaves: this.totalWaves,
      enemiesLeft: this.getAliveEnemies(),
      enemyPoolSize: this.enemies.length,
      enemyMaxHp: this.enemies[0]?.maxHp ?? null,
      shipsLeft: this.getAliveShips(),
      shipPoolSize: this.ships.length,
      shipMaxHps: this.ships.map((s) => s.maxHp),
      craftLeft: this.invasion ? this.invasion.aliveCraftCount : 0,
      troopsLeft: this.invasion ? this.invasion.aliveTroopCount : 0,
      troopMaxHp: this.variant === 'beach' ? BEACH_DEFENSE_BALANCE.troop.maxHp : null,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      heat: Number(this.stationHeat[this.activeStation].toFixed(2)),
      zoomed: this.zoomed,
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
    };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);

    this.hud.dispose();
    this.sfx.dispose();
    this.invasion?.dispose();
    this.effects.dispose();
    this.world.scene.remove(this.impactRing);
    this.impactRing.geometry.dispose();
    (this.impactRing.material as THREE.Material).dispose();
    this.world.scene.remove(this.tracerMesh);
    this.tracerMesh.geometry.dispose();
    (this.tracerMesh.material as THREE.Material).dispose();
    this.world.scene.remove(this.shellMesh);
    this.shellMesh.geometry.dispose();
    (this.shellMesh.material as THREE.Material).dispose();
    const empGeos = new Set<THREE.BufferGeometry>();
    const empMats = new Set<THREE.Material>();
    for (const id of COASTAL_STATION_ORDER) {
      this.world.scene.remove(this.emplacements[id].root);
      this.emplacements[id].root.traverse((c) => {
        const m = c as THREE.Mesh;
        if (m.geometry) empGeos.add(m.geometry);
        if (m.material) {
          const list = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of list) empMats.add(mat);
        }
      });
    }
    for (const g of empGeos) g.dispose();
    for (const mat of empMats) mat.dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    for (const s of this.ships) s.dispose(this.world.scene);
  }
}
