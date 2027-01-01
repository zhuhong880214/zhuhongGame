import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { DEFAULT_MAP_ID, getMapConfig, isMapId, type MapId } from '../config/maps';
import type { EventBus } from '../core/EventBus';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { WeaponSystem } from '../combat/WeaponSystem';
import type { Ship } from '../ships/Ship';
import type { World } from '../world/World';
import type { SupportHudBridge } from './AlliedSupportSystem';
import type { PickupSystem } from './PickupSystem';

const STORAGE_KEY = 'pacific_skies_stage_v1';
const ZERO_VEL = new THREE.Vector3();

const STAGE_BALANCE_BY_MAP = {
  pearl_harbor: BALANCE.STAGES.PEARL_HARBOR,
  midway_atoll: BALANCE.STAGES.MIDWAY_ATOLL,
  guadalcanal: BALANCE.STAGES.GUADALCANAL,
  iwo_jima: BALANCE.STAGES.IWO_JIMA,
  okinawa: BALANCE.STAGES.OKINAWA,
  classic_fleet: BALANCE.STAGES.CLASSIC_FLEET,
} as const satisfies Record<MapId, (typeof BALANCE.STAGES)[keyof typeof BALANCE.STAGES]>;

function loadInitialMapId(): MapId {
  try {
    const q = new URLSearchParams(window.location.search).get('stage');
    if (isMapId(q)) return q;
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isMapId(saved)) return saved;
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return DEFAULT_MAP_ID;
}

/**
 * Campaign stage & 3-wave director managing:
 * - M1 Pearl Harbor Atoll defense (3 waves, 12 planes, 4 ships)
 * - M2 Midway Atoll dual-island carrier decisive battle (3 waves, 14 planes, 6 ships, supply convoy drops)
 * - M3 Guadalcanal jungle canyon low-altitude run (3 waves, 14 planes, 5 ships, 240m ridge flak ceiling)
 * - Classic Fleet mode (1 wave, 5 planes, 4 ships)
 */
export class StageManager {
  mapId: MapId;
  waveIndex = 1;
  baseHp: number = BALANCE.STAGES.PEARL_HARBOR.baseMaxHp;
  currentWaveEnemies = 4;
  currentWaveShips = 0;
  aboveLowAltCeiling = false;

  private sortieElapsed = 0;
  private waveTransitionTimer = 0;
  private shoreAaTimer = 0.45;
  private shoreAaIdx = 0;
  private halfHpWarned = false;
  private ceilingTimer = 0;
  private ceilingWarnCooldown = 0;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor() {
    this.mapId = loadInitialMapId();
  }

  get stageConfig() {
    return STAGE_BALANCE_BY_MAP[this.mapId];
  }

  get isRidgeFlakFiring(): boolean {
    if (this.mapId === 'guadalcanal') {
      return this.ceilingTimer >= BALANCE.STAGES.GUADALCANAL.ceilingGraceSec;
    }
    if (this.mapId === 'iwo_jima') {
      return this.ceilingTimer >= BALANCE.STAGES.IWO_JIMA.volcanoGraceSec;
    }
    return false;
  }

  get totalWaves(): number {
    return this.stageConfig.totalWaves;
  }

  get totalSortieEnemies(): number {
    return this.stageConfig.totalEnemies;
  }

  get totalSortieShips(): number {
    return this.stageConfig.totalShips;
  }

  get spawnPosition(): readonly [number, number, number] {
    return this.stageConfig.spawnPosition;
  }

  get spawnYaw(): number {
    return this.stageConfig.spawnYaw;
  }

  setMapId(next: MapId): void {
    this.mapId = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures
    }
  }

  startSortie(
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): void {
    this.waveIndex = 1;
    const cfg = this.stageConfig;
    this.baseHp = 'baseMaxHp' in cfg ? cfg.baseMaxHp : BALANCE.STAGES.PEARL_HARBOR.baseMaxHp;
    this.sortieElapsed = 0;
    this.waveTransitionTimer = 0;
    this.shoreAaTimer = 0.45;
    this.shoreAaIdx = 0;
    this.halfHpWarned = false;
    this.aboveLowAltCeiling = false;
    this.ceilingTimer = 0;
    this.ceilingWarnCooldown = 0;

    if (this.mapId === 'classic_fleet') {
      this.currentWaveEnemies = enemies.length;
      this.currentWaveShips = ships.length;
      for (let i = 0; i < enemies.length; i++) enemies[i].resetForIndex(i);
      for (let i = 0; i < ships.length; i++) ships[i].reset();
    } else if (this.mapId === 'midway_atoll') {
      this.spawnMidwayWave(1, enemies, ships, hud, pickups);
    } else if (this.mapId === 'guadalcanal') {
      this.spawnGuadalcanalWave(1, enemies, ships, hud, pickups);
    } else if (this.mapId === 'iwo_jima') {
      this.spawnIwoJimaWave(1, enemies, ships, hud, pickups);
    } else if (this.mapId === 'okinawa') {
      this.spawnOkinawaWave(1, enemies, ships, hud, pickups);
    } else {
      this.spawnPearlWave(1, enemies, ships, hud);
    }
  }

  private spawnPearlWave(
    wave: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge
  ): void {
    this.waveIndex = wave;
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 0;
      for (let i = 0; i < ships.length; i++) ships[i].deactivate();
      const wave1Planes: readonly [number, number, number, number][] = [
        [-260, 175, -520, Math.PI + 0.15],
        [180, 190, -560, Math.PI - 0.12],
        [510, 165, -340, Math.PI - 0.45],
        [-480, 170, -280, Math.PI + 0.42],
      ];
      wave1Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 80, 40, 560);
      });
      hud.showRadioSubtitle(
        '🎙️ 珍珠港塔台',
        '「东北雷达站发现日军奇袭编队突入内湾！保护福特岛机场与东南储油罐！」',
        3.6
      );
    } else if (wave === 2) {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 2;
      const wave2Planes: readonly [number, number, number, number][] = [
        [-640, 165, -420, Math.PI + 0.38],
        [-520, 185, -310, Math.PI + 0.25],
        [720, 175, 180, Math.PI - 0.65],
        [620, 160, 380, Math.PI - 0.85],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 100, 120, 640);
      });
      if (ships[0]) ships[0].spawnAt(-440, 1320, -1.35);
      if (ships[1]) ships[1].spawnAt(460, 1360, 1.35);
      if (ships[2]) ships[2].deactivate();
      if (ships[3]) ships[3].deactivate();
      hud.showRadioSubtitle(
        '🎙️ 福特岛指挥所',
        '「第 2 波敌机与南口驱逐舰前哨逼近！小心浅滩沉船桅杆！」',
        3.6
      );
    } else {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 2;
      const wave3Planes: readonly [number, number, number, number][] = [
        [-280, 225, -1080, Math.PI + 0.2],
        [240, 235, -1120, Math.PI - 0.2],
        [-90, 250, -1260, Math.PI + 0.08],
        [360, 215, -1240, Math.PI - 0.3],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 0, -1380, 620);
      });
      if (ships[0]) ships[0].deactivate();
      if (ships[1]) ships[1].deactivate();
      if (ships[2]) ships[2].spawnAt(280, -1420, 1.45);
      if (ships[3]) ships[3].spawnAt(-240, -1520, -1.42);
      hud.showRadioSubtitle(
        '🎙️ 东北预警雷达站',
        '「锁定北外海敌军机动航母主力！飞越北山脊，全歼敌舰队！」',
        3.8
      );
    }
  }

  private spawnMidwayWave(
    wave: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): void {
    this.waveIndex = wave;
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 0;
      for (let i = 0; i < ships.length; i++) ships[i].deactivate();
      const wave1Planes: readonly [number, number, number, number][] = [
        [-860, 175, -180, Math.PI + 0.35],
        [-760, 165, 290, Math.PI + 0.25],
        [-380, 185, 80, Math.PI + 0.55],
        [-540, 195, -520, Math.PI + 0.18],
      ];
      wave1Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -650, 120, 620);
      });
      pickups?.spawnSupplyDropAt(-445, 135, 520);
      hud.showRadioSubtitle(
        '🎙️ 砂岛指挥塔',
        '「敌零战编队直扑东岛与砂岛机场！护住友军补给船队，沿补给线可领空投！」',
        3.8
      );
    } else if (wave === 2) {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 2;
      const wave2Planes: readonly [number, number, number, number][] = [
        [160, 175, -180, Math.PI + 0.55],
        [280, 190, 40, Math.PI + 0.72],
        [420, 168, 220, Math.PI + 0.90],
        [80, 205, 280, Math.PI + 0.45],
        [340, 180, -340, Math.PI + 0.62],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -130, -60, 680);
      });
      if (ships[0]) ships[0].spawnAt(540, 380, 0.92);
      if (ships[1]) ships[1].spawnAt(690, 180, 0.95);
      if (ships[2]) ships[2].deactivate();
      if (ships[3]) ships[3].deactivate();
      pickups?.spawnSupplyDropAt(-335, 135, 285);
      hud.showRadioSubtitle(
        '🎙️ 东岛预警雷达站',
        '「东南海域发现敌前锋驱逐舰×2 与截击机群！低空绕过黑礁群实施反击！」',
        3.8
      );
    } else {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 4;
      const wave3Planes: readonly [number, number, number, number][] = [
        [520, 215, -480, Math.PI + 0.65],
        [680, 235, -360, Math.PI + 0.55],
        [840, 245, -620, Math.PI + 0.75],
        [610, 200, -740, Math.PI + 0.45],
        [920, 225, -460, Math.PI + 0.85],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 720, -560, 650);
      });
      // Full NE Carrier Strike Group steaming SW toward Midway Atoll (yaw = 2.32 => fx=-0.73, fz=+0.68)
      if (ships[3]) ships[3].spawnAt(780, -620, 2.32); // Carrier Boss
      if (ships[2]) ships[2].spawnAt(620, -720, 2.32); // Cruiser
      if (ships[0]) ships[0].spawnAt(890, -450, 2.32); // Destroyer 1
      if (ships[1]) ships[1].spawnAt(580, -460, 2.32); // Destroyer 2
      hud.showRadioSubtitle(
        '🎙️ 中途岛联合作战部',
        '「东北机动航母主力现身！穿越防空火网，击沉敌航母决胜中途岛！」',
        4.0
      );
    }
  }

  private spawnGuadalcanalWave(
    wave: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): void {
    this.waveIndex = wave;
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 0;
      for (let i = 0; i < ships.length; i++) ships[i].deactivate();
      const wave1Planes: readonly [number, number, number, number][] = [
        [-860, 155, 290, Math.PI + 0.52],
        [-490, 175, 45, Math.PI + 0.45],
        [40, 190, 35, Math.PI + 0.65],
        [235, 185, 195, Math.PI + 0.85],
      ];
      wave1Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -120, 120, 740);
      });
      pickups?.spawnSupplyDropAt(-145, 105, -15);
      hud.showRadioSubtitle(
        '🎙️ 亨德森塔台',
        '「压低高度至 240m 以下，钻进隆加河峡谷规避山脊防空网，清剿谷内敌机！」',
        3.8
      );
    } else if (wave === 2) {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 2;
      const wave2Planes: readonly [number, number, number, number][] = [
        [490, 180, 260, Math.PI + 0.72],
        [760, 170, 340, Math.PI + 0.88],
        [880, 195, 110, Math.PI + 0.95],
        [620, 205, -80, Math.PI + 0.55],
        [360, 210, 480, Math.PI + 0.65],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 660, 260, 680);
      });
      // Tokyo Express Destroyers off East Supply Depot
      if (ships[0]) ships[0].spawnAt(1160, 480, 0.12);
      if (ships[1]) ships[1].spawnAt(1220, 90, 0.16);
      if (ships[2]) ships[2].deactivate();
      if (ships[3]) ships[3].deactivate();
      pickups?.spawnSupplyDropAt(465, 115, 235);
      hud.showRadioSubtitle(
        '🎙️ 宝塔山雷达站',
        '「东岸“东京快车”驱逐舰×2 逼近补给站！冲出河口实施低空反击！」',
        3.8
      );
    } else {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 3;
      const wave3Planes: readonly [number, number, number, number][] = [
        [460, 215, -620, Math.PI + 0.35],
        [710, 225, -760, Math.PI + 0.45],
        [940, 235, -680, Math.PI + 0.55],
        [620, 240, -960, Math.PI + 0.30],
        [860, 220, -940, Math.PI + 0.40],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 760, -880, 720);
      });
      // North Ironbottom Sound Strike Force
      if (ships[3]) ships[3].spawnAt(780, -1080, 1.82); // Carrier
      if (ships[2]) ships[2].spawnAt(1020, -880, 1.88); // Cruiser
      if (ships[0]) ships[0].spawnAt(520, -1120, 1.76); // Destroyer
      if (ships[1]) ships[1].deactivate();
      hud.showRadioSubtitle(
        '🎙️ 仙人掌联合作战部',
        '「北岸铁底湾敌航母主力现身！全歼敌舰队，守住亨德森机场！」',
        4.0
      );
    }
  }

  private spawnIwoJimaWave(
    wave: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): void {
    this.waveIndex = wave;
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
      this.currentWaveEnemies = 4;
      this.currentWaveShips = 0;
      for (let i = 0; i < ships.length; i++) ships[i].deactivate();
      const wave1Planes: readonly [number, number, number, number][] = [
        [-380, 185, 360, Math.PI + 0.28],
        [340, 195, 280, Math.PI - 0.32],
        [-180, 225, -240, Math.PI + 0.14],
        [420, 210, -340, Math.PI - 0.22],
      ];
      wave1Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -35, 35, 650);
      });
      pickups?.spawnSupplyDropAt(-220, 130, 560);
      hud.showRadioSubtitle(
        '🎙️ 硫磺岛前锋指挥部',
        '「绕开中央火山口与熔岩高温区，从东西两翼突破环形防空网，清剿护航零战！」',
        3.8
      );
    } else if (wave === 2) {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 2;
      const wave2Planes: readonly [number, number, number, number][] = [
        [240, 190, -480, Math.PI + 0.45],
        [540, 200, -560, Math.PI + 0.62],
        [720, 185, -240, Math.PI + 0.78],
        [620, 195, 160, Math.PI + 0.90],
        [-480, 190, -420, Math.PI - 0.35],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 360, -360, 680);
      });
      if (ships[0]) ships[0].spawnAt(-1120, 380, 0.25);
      if (ships[1]) ships[1].spawnAt(1140, -640, -0.32);
      if (ships[2]) ships[2].deactivate();
      if (ships[3]) ships[3].deactivate();
      pickups?.spawnSupplyDropAt(285, 125, -210);
      hud.showRadioSubtitle(
        '🎙️ 地下指挥所侦察哨',
        '「敌东北机场起飞截击机群，两翼驱逐舰正在包抄！优先清除西岸增援舰！」',
        3.8
      );
    } else {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 3;
      const wave3Planes: readonly [number, number, number, number][] = [
        [-280, 225, -880, Math.PI + 0.22],
        [180, 235, -960, Math.PI - 0.18],
        [540, 220, -1020, Math.PI - 0.35],
        [-580, 210, -940, Math.PI + 0.42],
        [80, 245, -1180, Math.PI + 0.08],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 0, -1080, 720);
      });
      if (ships[3]) ships[3].spawnAt(480, -1240, 1.55);  // Carrier Boss
      if (ships[2]) ships[2].spawnAt(-460, -1180, 1.45); // Cruiser
      if (ships[0]) ships[0].spawnAt(-880, -980, 1.38);  // Destroyer
      if (ships[1]) ships[1].deactivate();
      hud.showRadioSubtitle(
        '🎙️ 第五舰队指挥塔',
        '「北外海敌航母主力现身！全歼敌舰队，夺取硫磺岛制空权！」',
        4.0
      );
    }
  }

  private spawnOkinawaWave(
    wave: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): void {
    this.waveIndex = wave;
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 0;
      for (let i = 0; i < ships.length; i++) ships[i].deactivate();
      const wave1Planes: readonly [number, number, number, number][] = [
        [-760, 175, 420, Math.PI + 0.45],
        [-480, 185, 195, Math.PI + 0.35],
        [-280, 200, 140, Math.PI + 0.52],
        [-580, 190, -40, Math.PI + 0.25],
        [-190, 210, 380, Math.PI + 0.65],
      ];
      wave1Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -440, 260, 680);
      });
      pickups?.spawnSupplyDropAt(-680, 130, 420);
      hud.showRadioSubtitle(
        '🎙️ 第58特混舰队',
        '「从庆良间群岛北上推进！清剿海峡护航敌机，打开读谷机场通道！」',
        3.8
      );
    } else if (wave === 2) {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 2;
      const wave2Planes: readonly [number, number, number, number][] = [
        [-240, 210, -180, Math.PI + 0.55],
        [45, 200, -120, Math.PI + 0.65],
        [240, 195, -240, Math.PI + 0.82],
        [185, 195, 140, Math.PI - 0.25],
        [-80, 215, -360, Math.PI + 0.42],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, -40, -180, 720);
      });
      if (ships[0]) ships[0].spawnAt(760, 260, -0.45);
      if (ships[1]) ships[1].spawnAt(880, -140, -0.35);
      if (ships[2]) ships[2].deactivate();
      if (ships[3]) ships[3].deactivate();
      pickups?.spawnSupplyDropAt(-80, 130, -80);
      hud.showRadioSubtitle(
        '🎙️ 嘉手纳侦察哨',
        '「强攻嘉手纳机场与那霸港！东岸两艘敌驱逐舰正在机动拦截！」',
        3.8
      );
    } else {
      this.currentWaveEnemies = 5;
      this.currentWaveShips = 4;
      const wave3Planes: readonly [number, number, number, number][] = [
        [240, 220, -680, Math.PI + 0.35],
        [520, 235, -760, Math.PI + 0.48],
        [780, 225, -620, Math.PI + 0.62],
        [480, 215, -940, Math.PI + 0.28],
        [880, 230, -820, Math.PI + 0.55],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 740, -680, 720);
      });
      if (ships[3]) ships[3].spawnAt(920, -680, 1.65);  // Carrier Boss
      if (ships[2]) ships[2].spawnAt(720, -880, 1.55);  // Cruiser
      if (ships[0]) ships[0].spawnAt(1080, -460, 1.72); // Destroyer 1
      if (ships[1]) ships[1].spawnAt(540, -620, 1.60);  // Destroyer 2
      hud.showRadioSubtitle(
        '🎙️ 冲绳联合司令部',
        '「太平洋外海敌航母主力编队现身！封锁伊江岛，决胜冲绳海域！」',
        4.0
      );
    }
  }

  /**
   * Evaluates Guadalcanal 240m low-altitude canyon ceiling and Iwo Jima central volcano thermal hazard.
   */
  evaluateCeiling(simDt: number, playerPos: THREE.Vector3, hud: SupportHudBridge): void {
    if (this.mapId === 'iwo_jima') {
      const cfg = BALANCE.STAGES.IWO_JIMA;
      const [vx, vz] = cfg.volcanoCenter;
      const d = Math.hypot(playerPos.x - vx, playerPos.z - vz);
      if (d <= cfg.volcanoHazardRadiusM && playerPos.y <= cfg.volcanoHazardCeilingM) {
        this.aboveLowAltCeiling = true;
        this.ceilingTimer += simDt;
        this.ceilingWarnCooldown -= simDt;
        if (this.ceilingWarnCooldown <= 0) {
          this.ceilingWarnCooldown = 5.5;
          hud.showRadioSubtitle(
            '🎙️ 领航警告',
            '「正处于中央火山口熔岩高温气流区！立即拉升或向左右翼绕行！」',
            3.2
          );
        }
      } else {
        this.aboveLowAltCeiling = false;
        this.ceilingTimer = 0;
        this.ceilingWarnCooldown = Math.max(0, this.ceilingWarnCooldown - simDt);
      }
      return;
    }

    if (this.mapId !== 'guadalcanal') {
      this.aboveLowAltCeiling = false;
      this.ceilingTimer = 0;
      return;
    }
    const cfg = BALANCE.STAGES.GUADALCANAL;
    const [zx, zz] = cfg.ceilingZoneCenter;
    const d = Math.hypot(playerPos.x - zx, playerPos.z - zz);
    if (d <= cfg.ceilingZoneRadiusM && playerPos.y > cfg.lowAltCeilingM) {
      this.aboveLowAltCeiling = true;
      this.ceilingTimer += simDt;
      this.ceilingWarnCooldown -= simDt;
      if (this.ceilingWarnCooldown <= 0) {
        this.ceilingWarnCooldown = 6.5;
        hud.showRadioSubtitle(
          '🎙️ 仙人掌领航员',
          '「高度超过 240m 暴露在山脊防空火网下！立即压低钻进隆加河峡谷！」',
          3.4
        );
      }
    } else {
      this.aboveLowAltCeiling = false;
      this.ceilingTimer = 0;
      this.ceilingWarnCooldown = Math.max(0, this.ceilingWarnCooldown - simDt);
    }
  }

  /**
   * Advances Pearl Harbor / Midway / Guadalcanal / Iwo Jima / Okinawa wave transitions, base defense drain, and friendly shore AA tracers.
   * Returns 'victory' when the final wave is cleared.
   */
  update(
    simDt: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    world: World,
    weapons: WeaponSystem,
    events: EventBus,
    hud: SupportHudBridge,
    pickups?: PickupSystem
  ): 'ongoing' | 'victory' {
    if (this.mapId === 'classic_fleet') {
      const anyAliveE = enemies.some((e) => e.alive);
      const anyAliveS = ships.some((s) => s.alive);
      return !anyAliveE && !anyAliveS ? 'victory' : 'ongoing';
    }

    const mapCfg = getMapConfig(this.mapId);
    const isMidway = this.mapId === 'midway_atoll';
    const isGuadalcanal = this.mapId === 'guadalcanal';
    const isIwoJima = this.mapId === 'iwo_jima';
    const isOkinawa = this.mapId === 'okinawa';
    const cfg = isMidway
      ? BALANCE.STAGES.MIDWAY_ATOLL
      : isGuadalcanal
        ? BALANCE.STAGES.GUADALCANAL
        : isIwoJima
          ? BALANCE.STAGES.IWO_JIMA
          : isOkinawa
            ? BALANCE.STAGES.OKINAWA
            : BALANCE.STAGES.PEARL_HARBOR;
    this.sortieElapsed += simDt;

    // 1. Base / supply convoy defense drain when enemy fighters raid inside harbor core
    if (this.sortieElapsed >= cfg.baseAttackGraceSec) {
      let raidersNear = 0;
      const [bx, bz] = cfg.baseAttackCenter;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive) continue;
        const d = Math.hypot(e.position.x - bx, e.position.z - bz);
        if (d <= cfg.baseAttackRadiusM) raidersNear++;
      }
      if (raidersNear > 0) {
        const drain = Math.min(cfg.baseMaxDamagePerSec, raidersNear * cfg.baseDamagePerEnemyPerSec);
        this.baseHp = Math.max(0, this.baseHp - drain * simDt);
        if (!this.halfHpWarned && this.baseHp < cfg.baseMaxHp * 0.5) {
          this.halfHpWarned = true;
          hud.showRadioSubtitle(mapCfg.halfHpSpeaker, mapCfg.halfHpWarningText, 3.2);
        }
        if (this.baseHp <= 0) {
          events.emit('sortieEnd', { victory: false, reason: 'base' });
          return 'ongoing';
        }
      }
    }

    // 2. Friendly shore AA visual tracer bursts (reuses ally bullet pool = 0 extra Draw Calls)
    const aaPositions = world.getFriendlyAAPositions();
    if (aaPositions.length > 0) {
      this.shoreAaTimer -= simDt;
      if (this.shoreAaTimer <= 0) {
        this.shoreAaTimer = mapCfg.shoreAaFireIntervalSec;
        const pos = aaPositions[this.shoreAaIdx++ % aaPositions.length];
        let bestEnemy: EnemyAircraft | null = null;
        let bestDistSq = cfg.shoreAaRangeM * cfg.shoreAaRangeM;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (!e.alive) continue;
          const dx = e.position.x - pos[0];
          const dy = e.position.y - pos[1];
          const dz = e.position.z - pos[2];
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestEnemy = e;
          }
        }
        if (bestEnemy) {
          this.tmpOrigin.set(pos[0], pos[1], pos[2]);
          this.tmpDir.subVectors(bestEnemy.position, this.tmpOrigin).normalize();
          weapons.fireAllyBullet(this.tmpOrigin, this.tmpDir, ZERO_VEL, 2);
        }
      }
    }

    // 3. Wave completion & smooth transition
    const aliveE = enemies.some((e) => e.alive);
    const aliveS = ships.some((s) => s.alive);
    if (!aliveE && !aliveS) {
      if (this.waveIndex < this.totalWaves) {
        if (this.waveTransitionTimer <= 0) {
          this.waveTransitionTimer = cfg.waveTransitionSec;
          hud.showToast(`第 ${this.waveIndex} 波肃清！下一波敌军即将抵达`, 2.0);
        } else {
          this.waveTransitionTimer -= simDt;
          if (this.waveTransitionTimer <= 0) {
            if (isMidway) {
              this.spawnMidwayWave(this.waveIndex + 1, enemies, ships, hud, pickups);
            } else if (isGuadalcanal) {
              this.spawnGuadalcanalWave(this.waveIndex + 1, enemies, ships, hud, pickups);
            } else if (isIwoJima) {
              this.spawnIwoJimaWave(this.waveIndex + 1, enemies, ships, hud, pickups);
            } else if (isOkinawa) {
              this.spawnOkinawaWave(this.waveIndex + 1, enemies, ships, hud, pickups);
            } else {
              this.spawnPearlWave(this.waveIndex + 1, enemies, ships, hud);
            }
          }
        }
      } else {
        return 'victory';
      }
    } else {
      this.waveTransitionTimer = 0;
    }

    return 'ongoing';
  }
}
