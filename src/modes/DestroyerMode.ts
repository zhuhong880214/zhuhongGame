import * as THREE from 'three';
import type { MapId } from '../config/maps';
import type { QualityPreset } from '../core/QualityManager';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { computeLeadPoint } from '../combat/LeadCalculator';
import { Ship } from '../ships/Ship';
import { createAATurretVisualRig, createShipVisualRig, updateNavalWakeTime } from '../ships/ShipModels';
import type { KeyboardInputSnapshot } from '../ui/KeyboardControls';
import type { SortieSummary } from '../ui/ResultsScreen';
import type { World } from '../world/World';
import {
  DestroyerHUD,
  type DestroyerMarker,
  type DestroyerTouchSnapshot,
  type DestroyerTurretMode,
} from './destroyer/DestroyerHUD';
import type { ModeHost, ModeRuntime } from './types';

const DESTROYER_ENEMY_AIR = {
  maxHp: 75,
  hitRadius: 5.5,
} as const;

interface NavalShot {
  active: boolean;
  isShell: boolean;
  faction: 'player' | 'ally' | 'enemy';
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  blastRadius: number;
  life: number;
  maxLife: number;
}

const MAX_TRACERS = 110;
const MAX_SHELLS = 24;
const MAX_SHOTS = MAX_TRACERS + MAX_SHELLS;

const MAIN_SHELL_SPEED = 225;
const MAIN_GRAVITY = 36;
const MAIN_RELOAD_SEC = 1.65;
const MAIN_DAMAGE = 125;
const MAIN_BLAST_RADIUS = 44;

const AA_BULLET_SPEED = 390;
const AA_FIRE_INTERVAL = 0.11;
const AA_DAMAGE = 16;

const MAX_FORWARD_SPEED = 28;
const MAX_REVERSE_SPEED = -12;
const PLAYER_MAX_HP = 400;

const TRACER_VERT = /* glsl */ `
  attribute vec4 aPosLen;
  attribute vec4 aDirTeam;
  varying vec2 vUv;
  varying float vTeam;
  void main() {
    vec3 dir = normalize(aDirTeam.xyz);
    vec3 toCam = cameraPosition - aPosLen.xyz;
    float camDist = max(length(toCam), 0.001);
    vec3 sideRaw = cross(dir, toCam / camDist);
    if (length(sideRaw) < 0.001) sideRaw = vec3(1.0, 0.0, 0.0);
    vec3 side = normalize(sideRaw);
    float hw = 0.25 + camDist * 0.00045;
    float along = (position.x * 0.5 - 0.5) * aPosLen.w;
    vec3 wp = aPosLen.xyz + dir * along + side * (position.y * hw);
    vUv = vec2(position.x * 0.5 + 0.5, position.y);
    vTeam = aDirTeam.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const TRACER_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vTeam;
  void main() {
    float across = max(0.0, 1.0 - abs(vUv.y));
    float core = pow(across, 2.5);
    float along = smoothstep(0.0, 0.72, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
    vec3 col = vTeam < 0.25
      ? vec3(1.0, 0.84, 0.24)
      : (vTeam < 0.75 ? vec3(0.32, 0.90, 1.0) : vec3(1.0, 0.24, 0.16));
    col = mix(col, vec3(1.0, 0.99, 0.94), smoothstep(0.2, 0.8, core));
    float a = across * along * 0.92;
    if (a < 0.02) discard;
    gl_FragColor = vec4(col * 1.4, a);
  }
`;

function distSqPointToSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  ab: THREE.Vector3,
  ap: THREE.Vector3,
  closest: THREE.Vector3
): number {
  ab.subVectors(b, a);
  const lenSq = ab.lengthSq();
  if (lenSq < 1e-6) return p.distanceToSquared(a);
  ap.subVectors(p, a);
  const t = Math.max(0, Math.min(1, ap.dot(ab) / lenSq));
  closest.copy(a).addScaledVector(ab, t);
  return p.distanceToSquared(closest);
}

/**
 * Playable Destroyer Mode MVP (V4 Phase 3C) on Classic Fleet open ocean.
 * Features:
 * - Telegraph throttle + inertia + speed-scaled rudder + shoreline grounding protection
 * - Orbital third-person naval camera + binocular zoom
 * - Switchable Bow Main Battery (HE parabolic shells) & Stern AA Battery (rapid tracers + lead pip)
 * - Automatic AI control of whichever turret the player is NOT currently manning
 * - Hull damage smoke plumes & staged capsizing/sinking animation on defeat
 */
export class DestroyerMode implements ModeRuntime {
  readonly id = 'destroyer' as const;
  readonly camera: THREE.PerspectiveCamera;

  private readonly container: HTMLElement;
  private readonly world: World;
  private readonly host: ModeHost;
  private readonly effects: EffectsSystem;
  private readonly hud: DestroyerHUD;

  // Player Destroyer visual rig
  private readonly shipRoot = new THREE.Group();
  private readonly wakeMesh: THREE.Mesh;
  private readonly friendlyRing: THREE.Mesh;
  private readonly mainTurretYaw = new THREE.Group();
  private readonly mainTurretBarrel = new THREE.Group();
  private readonly aaTurretYaw = new THREE.Group();
  private readonly aaTurretBarrel = new THREE.Group();
  private readonly impactRing: THREE.Mesh;

  // Enemies
  private readonly enemies: EnemyAircraft[] = [];
  private readonly enemyShips: Ship[] = [];

  // Shared low-DC shots (1 DC tracers + 1 DC shells)
  private readonly shots: NavalShot[] = [];
  private readonly tracerGeo: THREE.InstancedBufferGeometry;
  private readonly tracerMesh: THREE.Mesh;
  private readonly tracerPosLenAttr: THREE.InstancedBufferAttribute;
  private readonly tracerDirTeamAttr: THREE.InstancedBufferAttribute;
  private readonly shellMesh: THREE.InstancedMesh;

  // Player ship state
  private readonly pos = new THREE.Vector3(0, 0, 260);
  private yaw = 0; // faces -Z (north)
  private throttle = 0.4;
  private speed = 0;
  private rudder = 0;
  private hp = PLAYER_MAX_HP;
  private alive = true;
  private sinking = false;
  private sinkTimer = 0;
  private smokeTimer = 0;
  private enemyShipFireTimer = 2.6;

  // Aiming & weapon state
  private turretMode: DestroyerTurretMode = 'main';
  private aimYaw = 0; // world-space yaw (0 = north / -Z)
  private aimElev = 0.14;
  private mainCooldown = 0;
  private aaCooldown = 0;
  private aaHeat = 0;
  private aaOverheated = false;
  private aiAaCooldown = 0.4;
  private aiMainCooldown = 2.4;

  private mouseAimActive = false;
  private mouseFireHeld = false;
  private rightZoomHeld = false;
  private keyZoomHeld = false;
  private keyFireHeld = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private zoomed = false;
  private currentFov = 54;
  private shakeIntensity = 0;

  // Mission state
  private wave = 1;
  private readonly totalWaves = 2;
  private waveTransition = 0;
  private score = 0;
  private shipsSunk = 0;
  private planesShot = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private elapsedSec = 0;
  private renderStatsTimer = 0;
  private titleTime = 0;

  private readonly touchSnap: DestroyerTouchSnapshot = { rudder: 0, throttleDelta: 0, fire: false, zoom: false };
  private readonly markers: DestroyerMarker[] = [];

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpLead = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpUnitZ = new THREE.Vector3(0, 0, -1);
  private readonly tmpAB = new THREE.Vector3();
  private readonly tmpAP = new THREE.Vector3();
  private readonly tmpClosest = new THREE.Vector3();
  private readonly tmpZeroVel = new THREE.Vector3();

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.host.isPlaying() || e.isComposing) return;
    if (e.code === 'Digit1') this.switchTurret('main');
    else if (e.code === 'Digit2') this.switchTurret('aa');
    else if (e.code === 'KeyQ' || e.code === 'KeyE') {
      this.switchTurret(this.turretMode === 'main' ? 'aa' : 'main');
    } else if (e.code === 'KeyZ') this.keyZoomHeld = true;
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
    if (target && target.closest('button, .naval-stick, .naval-turret-bar, .overlay')) return;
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
    const sens = this.zoomed ? 0.0024 : 0.0046;
    this.aimYaw -= dx * sens;
    const minE = this.turretMode === 'aa' ? 0.04 : -0.04;
    const maxE = this.turretMode === 'aa' ? 1.28 : 0.72;
    this.aimElev = Math.max(minE, Math.min(maxE, this.aimElev - dy * sens));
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

  constructor(container: HTMLElement, world: World, host: ModeHost) {
    this.container = container;
    this.world = world;
    this.host = host;

    this.world.setMap('classic_fleet');
    this.camera = new THREE.PerspectiveCamera(
      54,
      window.innerWidth / Math.max(1, window.innerHeight),
      1.0,
      6200
    );
    this.effects = new EffectsSystem(this.world.scene, this.world.lighting.sunDirection);

    // Player Destroyer (reuses shared destroyer hull & AA turret geometry!)
    const hullRig = createShipVisualRig('destroyer');
    for (const m of hullRig.rootMeshes) this.shipRoot.add(m);
    this.wakeMesh = hullRig.wakeMesh;
    this.shipRoot.add(this.wakeMesh);

    const ringGeo = new THREE.RingGeometry(24, 27, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.friendlyRing = new THREE.Mesh(ringGeo, ringMat);
    this.friendlyRing.rotation.x = -Math.PI * 0.5;
    this.friendlyRing.position.y = 0.7;
    this.shipRoot.add(this.friendlyRing);

    // Bow Main Battery (scaled slightly larger than standard AA mount)
    const mainRig = createAATurretVisualRig();
    this.mainTurretYaw.position.set(0, 10.2, -24);
    this.mainTurretYaw.scale.set(1.38, 1.32, 1.48);
    this.mainTurretYaw.add(mainRig.baseMesh);
    this.mainTurretBarrel.position.set(0, 1.32, -0.15);
    this.mainTurretBarrel.add(mainRig.barrelMesh);
    this.mainTurretYaw.add(this.mainTurretBarrel);
    this.shipRoot.add(this.mainTurretYaw);

    // Stern AA Battery
    const aaRig = createAATurretVisualRig();
    this.aaTurretYaw.position.set(0, 10.2, 22);
    this.aaTurretYaw.add(aaRig.baseMesh);
    this.aaTurretBarrel.position.set(0, 1.32, -0.15);
    this.aaTurretBarrel.add(aaRig.barrelMesh);
    this.aaTurretYaw.add(this.aaTurretBarrel);
    this.shipRoot.add(this.aaTurretYaw);

    this.world.scene.add(this.shipRoot);

    // Water impact preview ring for main battery
    this.impactRing = new THREE.Mesh(
      new THREE.RingGeometry(16, 23, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.impactRing.rotation.x = -Math.PI * 0.5;
    this.impactRing.position.y = 0.85;
    this.impactRing.visible = false;
    this.world.scene.add(this.impactRing);

    // Enemy aircraft & ship pools
    for (let i = 0; i < 3; i++) {
      this.enemies.push(new EnemyAircraft(this.world.scene, `ddm-air-${i + 1}`, i, DESTROYER_ENEMY_AIR.maxHp));
    }
    this.enemyShips.push(
      new Ship(this.world.scene, {
        id: 'ddm-dd-1',
        name: '敌驱逐舰-1',
        kind: 'destroyer',
        maxHp: 210,
        score: 350,
        length: 84,
        width: 14,
        height: 11,
        speed: 4.5,
        startX: -220,
        startZ: -280,
        startYaw: -0.45,
        turretOffsets: [[0, 10, -20]],
        aaRange: 900,
        aaIntervalSec: 3.4,
      }),
      new Ship(this.world.scene, {
        id: 'ddm-dd-2',
        name: '敌驱逐舰-2',
        kind: 'destroyer',
        maxHp: 210,
        score: 350,
        length: 84,
        width: 14,
        height: 11,
        speed: 4.5,
        startX: 240,
        startZ: -320,
        startYaw: 0.45,
        turretOffsets: [[0, 10, -20]],
        aaRange: 900,
        aaIntervalSec: 3.4,
      }),
      new Ship(this.world.scene, {
        id: 'ddm-cl-1',
        name: '敌巡洋舰',
        kind: 'cruiser',
        maxHp: 330,
        score: 550,
        length: 120,
        width: 19,
        height: 14,
        speed: 3.2,
        startX: -180,
        startZ: -520,
        startYaw: 0.25,
        turretOffsets: [[0, 13, -34]],
        aaRange: 1000,
        aaIntervalSec: 3.2,
      }),
      new Ship(this.world.scene, {
        id: 'ddm-cv-1',
        name: '敌航母',
        kind: 'carrier',
        maxHp: 460,
        score: 900,
        length: 176,
        width: 28,
        height: 19,
        speed: 2.3,
        startX: 220,
        startZ: -640,
        startYaw: -0.32,
        turretOffsets: [[-11, 17, -48]],
        aaRange: 1100,
        aaIntervalSec: 3.0,
      })
    );

    // Shot pools (1 DC tracers + 1 DC shells)
    for (let i = 0; i < MAX_SHOTS; i++) {
      this.shots.push({
        active: false,
        isShell: false,
        faction: 'player',
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        damage: 0,
        blastRadius: 0,
        life: 0,
        maxLife: 1,
      });
    }

    const basePlane = new THREE.PlaneGeometry(2, 2);
    this.tracerGeo = new THREE.InstancedBufferGeometry();
    this.tracerGeo.index = basePlane.index;
    this.tracerGeo.attributes.position = basePlane.attributes.position;
    this.tracerGeo.attributes.uv = basePlane.attributes.uv;
    this.tracerGeo.instanceCount = 0;
    this.tracerPosLenAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerDirTeamAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerPosLenAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerDirTeamAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerGeo.setAttribute('aPosLen', this.tracerPosLenAttr);
    this.tracerGeo.setAttribute('aDirTeam', this.tracerDirTeamAttr);
    basePlane.dispose();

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

    const shellGeo = new THREE.CylinderGeometry(0.5, 0.9, 5.6, 8);
    shellGeo.rotateX(Math.PI * 0.5);
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    this.shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELLS);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.count = 0;
    this.shellMesh.visible = false;
    this.world.scene.add(this.shellMesh);

    this.hud = new DestroyerHUD(
      this.container,
      (m) => this.switchTurret(m),
      host.onTogglePause,
      host.onToggleFullscreen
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
    return 'classic_fleet';
  }

  setHudVisible(visible: boolean): void {
    this.hud.setVisible(visible);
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
    this.world.setMap('classic_fleet');
    this.syncTitleBackdrop();
  }

  switchTurret(mode: DestroyerTurretMode): void {
    this.turretMode = mode;
    if (mode === 'aa') {
      this.aimElev = Math.max(0.18, Math.min(1.0, this.aimElev + 0.14));
      this.hud.showToast('切换：舰尾防空炮（舰艏主炮 AI 自动支援敌舰）', 1.6);
    } else {
      this.aimElev = Math.max(0.06, Math.min(0.42, this.aimElev));
      this.hud.showToast('切换：舰艏主炮（舰尾防空炮 AI 自动护航）', 1.6);
    }
  }

  syncTitleBackdrop(): void {
    this.world.setMap('classic_fleet');
    this.pos.set(0, 0, 260);
    this.yaw = 0;
    this.shipRoot.position.copy(this.pos);
    this.shipRoot.rotation.set(0, this.yaw, 0, 'YXZ');
    this.shipRoot.visible = true;
    this.wakeMesh.visible = true;
    this.friendlyRing.visible = false;
    this.impactRing.visible = false;
    this.spawnWave(1, true);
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

    this.pos.set(0, 0, 260);
    this.yaw = 0;
    this.throttle = 0.4;
    this.speed = 6;
    this.rudder = 0;
    this.hp = PLAYER_MAX_HP;
    this.alive = true;
    this.sinking = false;
    this.sinkTimer = 0;
    this.smokeTimer = 0;
    this.enemyShipFireTimer = 2.8;

    this.turretMode = 'main';
    this.aimYaw = 0;
    this.aimElev = 0.16;
    this.mainCooldown = 0;
    this.aaCooldown = 0;
    this.aaHeat = 0;
    this.aaOverheated = false;
    this.aiAaCooldown = 0.5;
    this.aiMainCooldown = 2.5;
    this.shakeIntensity = 0;

    this.wave = 1;
    this.waveTransition = 0;
    this.score = 0;
    this.shipsSunk = 0;
    this.planesShot = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.elapsedSec = 0;

    this.shipRoot.position.copy(this.pos);
    this.shipRoot.rotation.set(0, this.yaw, 0, 'YXZ');
    this.shipRoot.visible = true;
    this.wakeMesh.visible = true;
    this.friendlyRing.visible = true;

    this.spawnWave(1, false);
    this.syncCamera(1, true);
    this.hud.showToast('WS车钟 · AD打舵 · 拖拽瞄准 · 1主炮/2防空炮', 2.8);
  }

  private spawnWave(wave: number, silent: boolean): void {
    this.wave = wave;
    for (const e of this.enemies) e.deactivate();
    for (const s of this.enemyShips) s.deactivate();

    if (wave === 1) {
      this.enemies[0]?.spawnAt(-180, 130, -240, Math.PI + 0.3, 0, -40, 420);
      this.enemies[1]?.spawnAt(210, 150, -300, Math.PI - 0.3, 0, -40, 440);
      this.enemyShips[0]?.spawnAt(-220, -280, -0.45);
      this.enemyShips[1]?.spawnAt(240, -320, 0.45);
    } else {
      this.enemies[0]?.spawnAt(-240, 130, -280, Math.PI + 0.35, 0, -60, 460);
      this.enemies[1]?.spawnAt(260, 155, -320, Math.PI - 0.35, 0, -60, 460);
      this.enemies[2]?.spawnAt(0, 185, -480, Math.PI, 0, -120, 480);
      this.enemyShips[2]?.spawnAt(-190, -500, 0.35);
      this.enemyShips[3]?.spawnAt(230, -640, -0.32);
      if (!silent) {
        this.hud.showToast('第 2 波主力现身！敌巡洋舰与航母抵达战区', 3.0);
      }
    }
  }

  tickTitle(dt: number): void {
    this.titleTime += dt;
    const ang = this.titleTime * 0.12;
    this.camera.position.set(Math.sin(ang) * 140, 46, 260 + Math.cos(ang) * 120);
    this.camera.lookAt(0, 12, -160);
    this.world.ocean.update(dt, this.camera.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
    this.world.sky.update(this.camera.position, dt, this.camera.position);
  }

  tickPlaying(dt: number, kbSnap: KeyboardInputSnapshot): boolean {
    this.elapsedSec += dt;
    this.hud.getTouchSnapshot(this.touchSnap);

    if (this.sinking) {
      this.sinkTimer += dt;
      this.pos.y -= dt * 4.8;
      this.shipRoot.position.copy(this.pos);
      this.shipRoot.rotation.z = Math.min(0.48, this.sinkTimer * 0.15);
      this.shipRoot.rotation.x = Math.min(0.22, this.sinkTimer * 0.08);
      this.wakeMesh.visible = this.sinkTimer < 1.2;
      this.friendlyRing.visible = false;
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.12;
        this.effects.spawnSmoke(this.pos, true, 5.4);
      }
      this.world.update(dt, this.pos, this.camera.position);
      updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
      this.effects.update(dt, this.camera.position);
      this.syncCamera(dt, false);
      if (this.sinkTimer >= 2.6) {
        this.host.onFinishSortie(false, 'hp');
        return false;
      }
      return false;
    }

    // 1. Helm control: throttle + speed-scaled rudder
    const thrCmd = kbSnap.pitch + this.touchSnap.throttleDelta;
    if (Math.abs(thrCmd) > 0.05) {
      this.throttle = Math.max(-0.5, Math.min(1.0, this.throttle + thrCmd * 0.72 * dt));
    }
    const targetSpeed = this.throttle >= 0 ? this.throttle * MAX_FORWARD_SPEED : this.throttle * -MAX_REVERSE_SPEED * 2;
    this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-0.95 * dt));

    const rudderInput = kbSnap.turn + this.touchSnap.rudder;
    this.rudder += (rudderInput - this.rudder) * (1 - Math.exp(-2.8 * dt));
    const speedFactor = Math.max(0.32, Math.min(1.0, Math.abs(this.speed) / 14));
    const reverseSign = this.speed < -0.5 ? -1 : 1;
    const yawDelta = -this.rudder * 0.44 * speedFactor * reverseSign * dt;
    this.yaw += yawDelta;

    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const nextX = this.pos.x + fx * this.speed * dt;
    const nextZ = this.pos.z + fz * this.speed * dt;
    const probeX = nextX + fx * 48 * Math.sign(this.speed || 1);
    const probeZ = nextZ + fz * 48 * Math.sign(this.speed || 1);

    if (!this.world.isOpenWater(probeX, probeZ) || Math.hypot(nextX, nextZ) > 2200) {
      this.speed *= -0.35;
      this.throttle = 0;
      this.yaw += 0.35 * dt;
      this.applyPlayerDamage(12);
    } else {
      this.pos.x = nextX;
      this.pos.z = nextZ;
    }

    this.shipRoot.position.copy(this.pos);
    this.shipRoot.rotation.set(
      Math.sin(this.elapsedSec * 1.1) * 0.014,
      this.yaw,
      -this.rudder * 0.065 * speedFactor,
      'YXZ'
    );

    if (this.hp < PLAYER_MAX_HP * 0.6) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.2;
        this.tmpOrigin.set(this.pos.x, this.pos.y + 13, this.pos.z);
        this.effects.spawnSmoke(this.tmpOrigin, true, 4.2);
      }
    }

    // 2. Active turret aiming + firing
    this.zoomed = this.keyZoomHeld || this.rightZoomHeld || this.touchSnap.zoom;
    this.mainCooldown = Math.max(0, this.mainCooldown - dt);
    this.aaCooldown = Math.max(0, this.aaCooldown - dt);
    if (this.aaHeat > 0) {
      this.aaHeat = Math.max(0, this.aaHeat - 0.34 * dt);
      if (this.aaOverheated && this.aaHeat <= 0.25) this.aaOverheated = false;
    }

    const wantsFire = this.keyFireHeld || kbSnap.fire || this.mouseFireHeld || this.touchSnap.fire;
    if (this.turretMode === 'main') {
      this.mainTurretYaw.rotation.y = this.aimYaw - this.yaw;
      this.mainTurretBarrel.rotation.x = this.aimElev;
      if (wantsFire && this.mainCooldown <= 0) this.fireMainBattery(true);
      this.updateAiAABattery(dt);
    } else {
      this.aaTurretYaw.rotation.y = this.aimYaw - this.yaw;
      this.aaTurretBarrel.rotation.x = this.aimElev;
      if (wantsFire && this.aaCooldown <= 0 && !this.aaOverheated) this.fireAABattery(true);
      this.updateAiMainBattery(dt);
    }

    // 3. Update enemy aircraft & warships
    const openWaterCheck = (x: number, z: number): boolean => this.world.isOpenWater(x, z);
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.update(
        dt,
        this.pos,
        this.alive,
        (origin, dir, vel) => this.spawnBullet('enemy', origin, dir, vel, 260, 4, 3.8),
        (p, dark) => this.effects.spawnSmoke(p, dark, 2.2)
      );
    }
    for (const s of this.enemyShips) {
      if (!s.alive && !s.sinking) continue;
      s.update(
        dt,
        this.pos,
        this.alive,
        () => {},
        (p, dark, scale) => this.effects.spawnSmoke(p, dark, scale),
        openWaterCheck
      );
    }

    // Periodic arcing salvo from nearest live enemy ship toward player destroyer
    this.enemyShipFireTimer -= dt;
    if (this.alive && this.enemyShipFireTimer <= 0) {
      const shooter = this.findNearestEnemyShip(1500);
      if (shooter) {
        this.enemyShipFireTimer = 4.2 + Math.random() * 1.4;
        this.fireEnemyShipSalvo(shooter);
      } else {
        this.enemyShipFireTimer = 1.5;
      }
    }

    this.updateShots(dt);
    this.world.update(dt, this.pos, this.camera.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
    this.effects.update(dt, this.camera.position, openWaterCheck);
    this.syncCamera(dt, false);
    this.updateImpactPreview();

    // 4. Wave progression & victory
    const shipsLeft = this.getAliveEnemyShips();
    const planesLeft = this.getAliveEnemyPlanes();
    if (shipsLeft === 0 && planesLeft === 0) {
      if (this.wave < this.totalWaves) {
        if (this.waveTransition <= 0) {
          this.waveTransition = 2.4;
          this.hud.showToast(`第 ${this.wave} 波肃清！敌主力舰队正在接近`, 2.2);
        } else {
          this.waveTransition -= dt;
          if (this.waveTransition <= 0) this.spawnWave(this.wave + 1, false);
        }
      } else {
        this.host.onFinishSortie(true, 'cleared');
        return false;
      }
    } else {
      this.waveTransition = 0;
    }

    this.buildMarkers();
    const headingDeg = (((-this.yaw * 180) / Math.PI) % 360 + 360) % 360;
    this.hud.update(dt, {
      turretMode: this.turretMode,
      hp: this.hp,
      maxHp: PLAYER_MAX_HP,
      throttle: this.throttle,
      speedMs: this.speed,
      headingDeg,
      wave: this.wave,
      totalWaves: this.totalWaves,
      score: this.score,
      shipsLeft,
      planesLeft,
      heat01: this.aaHeat,
      overheated: this.aaOverheated,
      reload01: Math.max(0, Math.min(1, this.mainCooldown / MAIN_RELOAD_SEC)),
      zoomed: this.zoomed,
      aiStatus: this.turretMode === 'main' ? 'AA 自动护航中' : '主炮自动支援中',
      leadScreenPos: this.computeLeadPip(),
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

  private fireMainBattery(byPlayer: boolean): void {
    const slot = this.shots.find((s) => !s.active);
    if (!slot) return;
    this.mainTurretBarrel.updateWorldMatrix(true, false);
    this.tmpOrigin.set(0, 0.2, -5.2).applyMatrix4(this.mainTurretBarrel.matrixWorld);
    this.tmpDir.set(0, 0, -1).transformDirection(this.mainTurretBarrel.matrixWorld).normalize();
    if (!byPlayer) {
      this.tmpDir.x += (Math.random() - 0.5) * 0.05;
      this.tmpDir.z += (Math.random() - 0.5) * 0.05;
      this.tmpDir.normalize();
    }
    slot.active = true;
    slot.isShell = true;
    slot.faction = byPlayer ? 'player' : 'ally';
    slot.pos.copy(this.tmpOrigin);
    slot.prevPos.copy(this.tmpOrigin);
    slot.vel.copy(this.tmpDir).multiplyScalar(MAIN_SHELL_SPEED);
    slot.damage = byPlayer ? MAIN_DAMAGE : MAIN_DAMAGE * 0.65;
    slot.blastRadius = MAIN_BLAST_RADIUS;
    slot.life = 0;
    slot.maxLife = 10;

    if (byPlayer) {
      this.mainCooldown = MAIN_RELOAD_SEC;
      this.shotsFired++;
      this.shakeIntensity = Math.min(1.6, this.shakeIntensity + 0.85);
    }
    this.effects.spawnHitSparks(this.tmpOrigin, 7);
  }

  private fireAABattery(byPlayer: boolean): void {
    this.aaTurretBarrel.updateWorldMatrix(true, false);
    this.tmpOrigin.set(0, 0.2, -4.0).applyMatrix4(this.aaTurretBarrel.matrixWorld);
    this.tmpDir.set(0, 0, -1).transformDirection(this.aaTurretBarrel.matrixWorld).normalize();
    const spread = byPlayer ? 0.018 : 0.032;
    this.tmpDir.x += (Math.random() - 0.5) * spread * 2;
    this.tmpDir.y += (Math.random() - 0.5) * spread * 2;
    this.tmpDir.z += (Math.random() - 0.5) * spread * 2;
    this.tmpDir.normalize();

    this.spawnBullet(
      byPlayer ? 'player' : 'ally',
      this.tmpOrigin,
      this.tmpDir,
      this.tmpZeroVel,
      AA_BULLET_SPEED,
      byPlayer ? AA_DAMAGE : AA_DAMAGE * 0.55,
      4.0
    );
    if (byPlayer) {
      this.aaCooldown = AA_FIRE_INTERVAL;
      this.shotsFired++;
      this.aaHeat = Math.min(1, this.aaHeat + 0.052);
      if (this.aaHeat >= 1) {
        this.aaOverheated = true;
        this.hud.showToast('防空炮过热散热中…', 1.4);
      }
      this.shakeIntensity = Math.min(1.2, this.shakeIntensity + 0.12);
    }
  }

  /** Automatic AI AA turret protecting player destroyer when player mans Main Battery. */
  private updateAiAABattery(dt: number): void {
    this.aiAaCooldown = Math.max(0, this.aiAaCooldown - dt);
    let best: EnemyAircraft | null = null;
    let bestDist = 1150;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = e.position.distanceTo(this.pos);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    if (!best) return;
    this.aaTurretYaw.getWorldPosition(this.tmpOrigin);
    computeLeadPoint(this.tmpOrigin, this.tmpZeroVel, best.position, best.velocity, AA_BULLET_SPEED, 1200, this.tmpLead);
    this.tmpAB.subVectors(this.tmpLead, this.tmpOrigin);
    const desiredYaw = Math.atan2(-this.tmpAB.x, -this.tmpAB.z);
    const flat = Math.hypot(this.tmpAB.x, this.tmpAB.z) || 1;
    const desiredElev = Math.max(0.05, Math.min(1.25, Math.atan2(this.tmpAB.y, flat)));
    this.aaTurretYaw.rotation.y = desiredYaw - this.yaw;
    this.aaTurretBarrel.rotation.x = desiredElev;
    if (this.aiAaCooldown <= 0) {
      this.aiAaCooldown = 0.24;
      this.fireAABattery(false);
    }
  }

  /** Automatic AI Main Battery assisting against nearest enemy ship when player mans AA. */
  private updateAiMainBattery(dt: number): void {
    this.aiMainCooldown = Math.max(0, this.aiMainCooldown - dt);
    const target = this.findNearestEnemyShip(1300);
    if (!target) return;
    this.mainTurretYaw.getWorldPosition(this.tmpOrigin);
    const dx = target.position.x - this.tmpOrigin.x;
    const dz = target.position.z - this.tmpOrigin.z;
    const dist = Math.hypot(dx, dz) || 1;
    const desiredYaw = Math.atan2(-dx, -dz);
    const sin2t = Math.max(-0.98, Math.min(0.98, (dist * MAIN_GRAVITY) / (MAIN_SHELL_SPEED * MAIN_SHELL_SPEED)));
    const elev = 0.5 * Math.asin(sin2t);
    this.mainTurretYaw.rotation.y = desiredYaw - this.yaw;
    this.mainTurretBarrel.rotation.x = Math.max(0.02, Math.min(0.68, elev));
    if (this.aiMainCooldown <= 0) {
      this.aiMainCooldown = 2.9;
      this.fireMainBattery(false);
    }
  }

  private fireEnemyShipSalvo(shooter: Ship): void {
    const slot = this.shots.find((s) => !s.active);
    if (!slot) return;
    const dx = this.pos.x - shooter.position.x;
    const dz = this.pos.z - shooter.position.z;
    const dist = Math.hypot(dx, dz) || 1;
    const sin2t = Math.max(0.04, Math.min(0.95, (dist * MAIN_GRAVITY) / (MAIN_SHELL_SPEED * MAIN_SHELL_SPEED)));
    const elev = 0.5 * Math.asin(sin2t);
    const spread = 0.065;
    const dirYaw = Math.atan2(-dx, -dz) + (Math.random() - 0.5) * spread * 2;
    this.tmpDir.set(
      -Math.sin(dirYaw) * Math.cos(elev),
      Math.sin(elev),
      -Math.cos(dirYaw) * Math.cos(elev)
    ).normalize();
    slot.active = true;
    slot.isShell = true;
    slot.faction = 'enemy';
    slot.pos.set(shooter.position.x, shooter.hullHeight + 2, shooter.position.z);
    slot.prevPos.copy(slot.pos);
    slot.vel.copy(this.tmpDir).multiplyScalar(MAIN_SHELL_SPEED);
    slot.damage = 28;
    slot.blastRadius = 32;
    slot.life = 0;
    slot.maxLife = 10;
  }

  private spawnBullet(
    faction: 'player' | 'ally' | 'enemy',
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    shooterVel: THREE.Vector3,
    speed: number,
    damage: number,
    maxLife: number
  ): void {
    const slot = this.shots.find((s) => !s.active);
    if (!slot) return;
    slot.active = true;
    slot.isShell = false;
    slot.faction = faction;
    slot.pos.copy(origin);
    slot.prevPos.copy(origin);
    slot.vel.copy(dir).multiplyScalar(speed).add(shooterVel);
    slot.damage = damage;
    slot.blastRadius = 0;
    slot.life = 0;
    slot.maxLife = maxLife;
  }

  private updateShots(dt: number): void {
    const posLenArr = this.tracerPosLenAttr.array as Float32Array;
    const dirTeamArr = this.tracerDirTeamAttr.array as Float32Array;
    let tracerCount = 0;
    let shellCount = 0;

    for (let i = 0; i < this.shots.length; i++) {
      const sh = this.shots[i];
      if (!sh.active) continue;
      sh.prevPos.copy(sh.pos);
      if (sh.isShell) sh.vel.y -= MAIN_GRAVITY * dt;
      sh.pos.addScaledVector(sh.vel, dt);
      sh.life += dt;

      let hit = false;
      if (sh.faction === 'enemy') {
        const hitDist = Math.hypot(sh.pos.x - this.pos.x, sh.pos.z - this.pos.z);
        if (sh.isShell && sh.pos.y <= 0.4) {
          this.effects.spawnWaterSplash(sh.pos, 1.5);
          if (hitDist <= sh.blastRadius + 24) {
            this.applyPlayerDamage(sh.damage);
          }
          hit = true;
        } else if (!sh.isShell && hitDist < 22 && sh.pos.y < 14 && sh.pos.y > 0) {
          this.effects.spawnHitSparks(sh.pos, 4);
          this.applyPlayerDamage(sh.damage);
          hit = true;
        }
      } else if (sh.isShell) {
        for (const s of this.enemyShips) {
          if (s.alive && s.containsPoint(sh.pos, 10)) {
            this.detonateShell(sh.pos, sh.damage, sh.blastRadius, sh.faction === 'player');
            hit = true;
            break;
          }
        }
        if (!hit && sh.pos.y <= 0.3) {
          this.detonateShell(sh.pos, sh.damage, sh.blastRadius, sh.faction === 'player');
          hit = true;
        }
      } else {
        for (const e of this.enemies) {
          if (!e.alive) continue;
          const r = DESTROYER_ENEMY_AIR.hitRadius + 9.5;
          if (distSqPointToSegment(e.position, sh.prevPos, sh.pos, this.tmpAB, this.tmpAP, this.tmpClosest) <= r * r) {
            if (sh.faction === 'player') {
              this.shotsHit++;
              this.hud.triggerHitmarker();
            }
            this.effects.spawnHitSparks(sh.pos, 5);
            if (e.applyDamage(sh.damage)) {
              this.planesShot++;
              const pts = sh.faction === 'ally' ? 90 : 180;
              this.score += pts;
              this.effects.spawnExplosion(e.position, 1.35);
              this.hud.showToast(`${sh.faction === 'ally' ? 'AI 防空击落敌机' : '击落敌机'} +${pts}`, 1.5);
            }
            hit = true;
            break;
          }
        }
      }

      if (!hit && !sh.isShell && sh.pos.y <= 0.2) {
        hit = true;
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
        posLenArr[idx4 + 3] = 22;
        dirTeamArr[idx4] = this.tmpDir.x;
        dirTeamArr[idx4 + 1] = this.tmpDir.y;
        dirTeamArr[idx4 + 2] = this.tmpDir.z;
        dirTeamArr[idx4 + 3] = sh.faction === 'player' ? 0 : sh.faction === 'ally' ? 0.5 : 1.0;
        tracerCount++;
      }
    }

    this.tracerGeo.instanceCount = tracerCount;
    this.tracerMesh.visible = tracerCount > 0;
    if (tracerCount > 0) {
      this.tracerPosLenAttr.needsUpdate = true;
      this.tracerDirTeamAttr.needsUpdate = true;
    }

    this.shellMesh.count = shellCount;
    this.shellMesh.visible = shellCount > 0;
    if (shellCount > 0) {
      this.shellMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private detonateShell(pos: THREE.Vector3, damage: number, blastRadius: number, byPlayer: boolean): void {
    this.effects.spawnWaterSplash(pos, 1.9);
    this.effects.spawnExplosion(pos, 1.7);
    let hitAny = false;
    for (const s of this.enemyShips) {
      if (!s.alive) continue;
      if (s.containsPoint(pos, blastRadius * 0.65) || s.position.distanceTo(pos) <= blastRadius + s.halfLength * 0.45) {
        hitAny = true;
        if (s.applyDamage(damage)) {
          this.shipsSunk++;
          const pts = byPlayer ? s.score : Math.round(s.score * 0.6);
          this.score += pts;
          this.effects.spawnExplosion(s.position, 2.4);
          this.hud.showToast(`${byPlayer ? '主炮击沉' : 'AI 主炮击沉'} ${s.name}！+${pts}`, 2.4);
        }
      }
    }
    if (hitAny && byPlayer) {
      this.shotsHit++;
      this.hud.triggerHitmarker();
    }
  }

  private applyPlayerDamage(dmg: number): void {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.hud.triggerDamageFlash();
    this.shakeIntensity = Math.min(1.6, this.shakeIntensity + 0.45);
    if (this.hp <= 0) {
      this.alive = false;
      this.sinking = true;
      this.sinkTimer = 0;
      this.effects.spawnExplosion(this.pos, 2.5);
      this.hud.showToast('我舰进水倾覆！', 2.4);
    }
  }

  private syncCamera(dt: number, snap: boolean): void {
    this.tmpDir.set(
      -Math.sin(this.aimYaw) * Math.cos(this.aimElev),
      Math.sin(this.aimElev),
      -Math.cos(this.aimYaw) * Math.cos(this.aimElev)
    ).normalize();

    const backDist = this.turretMode === 'main' ? 76 : 52;
    const heightOff = this.turretMode === 'main' ? 28 : 22;
    this.tmpCamPos.set(
      this.pos.x - (-Math.sin(this.aimYaw)) * backDist,
      Math.max(8, this.pos.y + heightOff),
      this.pos.z - (-Math.cos(this.aimYaw)) * backDist
    );
    this.tmpLook.set(this.pos.x, this.pos.y + 10, this.pos.z).addScaledVector(this.tmpDir, 280);

    if (snap) {
      this.camera.position.copy(this.tmpCamPos);
      this.currentFov = 54;
    } else {
      const alpha = 1 - Math.exp(-8.5 * dt);
      this.camera.position.lerp(this.tmpCamPos, alpha);
      const targetFov = this.zoomed ? (this.turretMode === 'main' ? 24 : 34) : 54;
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-9 * dt));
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
    if (this.turretMode !== 'main' || !this.alive) {
      this.impactRing.visible = false;
      return;
    }
    this.mainTurretBarrel.updateWorldMatrix(true, false);
    this.tmpOrigin.set(0, 0.2, -5.2).applyMatrix4(this.mainTurretBarrel.matrixWorld);
    this.tmpDir.set(0, 0, -1).transformDirection(this.mainTurretBarrel.matrixWorld).normalize();
    const vy = this.tmpDir.y * MAIN_SHELL_SPEED;
    const disc = vy * vy + 2 * MAIN_GRAVITY * Math.max(0.5, this.tmpOrigin.y);
    if (disc < 0) {
      this.impactRing.visible = false;
      return;
    }
    const tHit = (vy + Math.sqrt(disc)) / MAIN_GRAVITY;
    if (tHit <= 0 || tHit > 12) {
      this.impactRing.visible = false;
      return;
    }
    const hx = this.tmpOrigin.x + this.tmpDir.x * MAIN_SHELL_SPEED * tHit;
    const hz = this.tmpOrigin.z + this.tmpDir.z * MAIN_SHELL_SPEED * tHit;
    this.impactRing.position.set(hx, 0.85, hz);
    this.impactRing.visible = true;
  }

  private computeLeadPip(): { x: number; y: number } | null {
    if (this.turretMode !== 'aa') return null;
    this.aaTurretBarrel.updateWorldMatrix(true, false);
    this.tmpOrigin.set(0, 0.2, -4.0).applyMatrix4(this.aaTurretBarrel.matrixWorld);
    this.tmpDir.set(0, 0, -1).transformDirection(this.aaTurretBarrel.matrixWorld).normalize();
    let best: EnemyAircraft | null = null;
    let bestCos = Math.cos((35 * Math.PI) / 180);
    for (const e of this.enemies) {
      if (!e.alive) continue;
      this.tmpAP.subVectors(e.position, this.tmpOrigin).normalize();
      const cos = this.tmpDir.dot(this.tmpAP);
      if (cos > bestCos) {
        bestCos = cos;
        best = e;
      }
    }
    if (!best) return null;
    const ok = computeLeadPoint(this.tmpOrigin, this.tmpZeroVel, best.position, best.velocity, AA_BULLET_SPEED, 1400, this.tmpLead);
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
    for (const s of this.enemyShips) {
      if (s.alive) this.markers.push({ worldPos: s.position, kind: 'ship', label: `⛴ ${s.name}` });
    }
    for (const e of this.enemies) {
      if (e.alive) this.markers.push({ worldPos: e.position, kind: 'plane', label: '✈ 敌机' });
    }
  }

  private findNearestEnemyShip(maxRange: number): Ship | null {
    let best: Ship | null = null;
    let bestD = maxRange;
    for (const s of this.enemyShips) {
      if (!s.alive) continue;
      const d = s.position.distanceTo(this.pos);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private getAliveEnemyShips(): number {
    let n = 0;
    for (const s of this.enemyShips) if (s.alive) n++;
    return n;
  }

  private getAliveEnemyPlanes(): number {
    let n = 0;
    for (const e of this.enemies) if (e.alive) n++;
    return n;
  }

  getSortieSummary(victory: boolean, reason?: SortieSummary['reason']): SortieSummary {
    return {
      victory,
      reason,
      mapId: 'classic_fleet',
      kills: this.planesShot,
      totalEnemies: 5,
      shipsSunk: this.shipsSunk,
      totalShips: 4,
      accuracyPct: this.shotsFired > 0 ? Math.round((this.shotsHit / this.shotsFired) * 100) : 0,
      elapsedSec: this.elapsedSec,
      score: this.score,
      labels: {
        kills: '击落敌机',
        ships: '击沉敌舰',
        victoryEyebrow: 'VICTORY · 驱逐舰海战大捷',
        victoryTitle: '全歼敌联合舰队 · 制海权确保！',
        baseDefeatTitle: '我舰沉没',
      },
    };
  }

  getRenderStatsExtras(): Record<string, unknown> {
    return {
      mode: 'destroyer',
      turretMode: this.turretMode,
      hp: Math.round(this.hp),
      speed: Number(this.speed.toFixed(1)),
      throttle: Number(this.throttle.toFixed(2)),
      wave: this.wave,
      shipsLeft: this.getAliveEnemyShips(),
      planesLeft: this.getAliveEnemyPlanes(),
    };
  }

  getDebugState(): Record<string, unknown> {
    return {
      mode: 'destroyer',
      turretMode: this.turretMode,
      hp: Math.round(this.hp),
      sinking: this.sinking,
      speed: Number(this.speed.toFixed(1)),
      throttle: Number(this.throttle.toFixed(2)),
      wave: this.wave,
      shipsLeft: this.getAliveEnemyShips(),
      planesLeft: this.getAliveEnemyPlanes(),
      score: this.score,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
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
    this.effects.dispose();
    this.world.scene.remove(this.shipRoot);
    this.friendlyRing.geometry.dispose();
    (this.friendlyRing.material as THREE.Material).dispose();
    this.world.scene.remove(this.impactRing);
    this.impactRing.geometry.dispose();
    (this.impactRing.material as THREE.Material).dispose();
    this.world.scene.remove(this.tracerMesh);
    this.tracerMesh.geometry.dispose();
    (this.tracerMesh.material as THREE.Material).dispose();
    this.world.scene.remove(this.shellMesh);
    this.shellMesh.geometry.dispose();
    (this.shellMesh.material as THREE.Material).dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    for (const s of this.enemyShips) s.dispose(this.world.scene);
  }
}
