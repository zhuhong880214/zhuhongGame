import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { WeaponSystem } from '../combat/WeaponSystem';
import type { Ship } from '../ships/Ship';
import type { MapId, World } from '../world/World';
import type { SupportHudBridge } from './AlliedSupportSystem';

const STORAGE_KEY = 'pacific_skies_stage_v1';
const ZERO_VEL = new THREE.Vector3();

function loadInitialMapId(): MapId {
  try {
    const q = new URLSearchParams(window.location.search).get('stage');
    if (q === 'pearl_harbor' || q === 'classic_fleet') return q;
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'pearl_harbor' || saved === 'classic_fleet') return saved;
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return 'pearl_harbor';
}

/**
 * Campaign stage & 3-wave director managing M1 Pearl Harbor Atoll defense
 * (3 waves + base HP + friendly shore AA tracers) and Classic Fleet mode.
 */
export class StageManager {
  mapId: MapId;
  waveIndex = 1;
  baseHp: number = BALANCE.STAGES.PEARL_HARBOR.baseMaxHp;

  private sortieElapsed = 0;
  private waveTransitionTimer = 0;
  private shoreAaTimer = 0.45;
  private shoreAaIdx = 0;
  private halfHpWarned = false;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor() {
    this.mapId = loadInitialMapId();
  }

  get stageConfig() {
    return this.mapId === 'pearl_harbor' ? BALANCE.STAGES.PEARL_HARBOR : BALANCE.STAGES.CLASSIC_FLEET;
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

  startSortie(enemies: readonly EnemyAircraft[], ships: readonly Ship[], hud: SupportHudBridge): void {
    this.waveIndex = 1;
    this.baseHp = BALANCE.STAGES.PEARL_HARBOR.baseMaxHp;
    this.sortieElapsed = 0;
    this.waveTransitionTimer = 0;
    this.shoreAaTimer = 0.45;
    this.shoreAaIdx = 0;
    this.halfHpWarned = false;

    if (this.mapId === 'classic_fleet') {
      for (let i = 0; i < enemies.length; i++) enemies[i].resetForIndex(i);
      for (let i = 0; i < ships.length; i++) ships[i].reset();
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
    // Deactivate unused slots first
    for (let i = 0; i < enemies.length; i++) enemies[i].deactivate();

    if (wave === 1) {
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
      const wave2Planes: readonly [number, number, number, number][] = [
        [-640, 165, -420, Math.PI + 0.38],
        [-520, 185, -310, Math.PI + 0.25],
        [720, 175, 180, Math.PI - 0.65],
        [620, 160, 380, Math.PI - 0.85],
      ];
      wave2Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 100, 120, 640);
      });
      // Two Destroyers in deep southern open ocean outside entrance channel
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
      const wave3Planes: readonly [number, number, number, number][] = [
        [-280, 225, -1080, Math.PI + 0.2],
        [240, 235, -1120, Math.PI - 0.2],
        [-90, 250, -1260, Math.PI + 0.08],
        [360, 215, -1240, Math.PI - 0.3],
      ];
      wave3Planes.forEach(([x, y, z, yaw], i) => {
        if (enemies[i]) enemies[i].spawnAt(x, y, z, yaw, 0, -1380, 620);
      });
      // Cruiser + Carrier Boss in deep northern ocean beyond mountain arc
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

  /**
   * Advances Pearl Harbor wave transitions, base defense drain, and friendly shore AA tracers.
   * Returns 'victory' when the final wave is cleared.
   */
  update(
    simDt: number,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    world: World,
    weapons: WeaponSystem,
    events: EventBus,
    hud: SupportHudBridge
  ): 'ongoing' | 'victory' {
    if (this.mapId === 'classic_fleet') {
      const anyAliveE = enemies.some((e) => e.alive);
      const anyAliveS = ships.some((s) => s.alive);
      return !anyAliveE && !anyAliveS ? 'victory' : 'ongoing';
    }

    const cfg = BALANCE.STAGES.PEARL_HARBOR;
    this.sortieElapsed += simDt;

    // 1. Base defense drain when enemy fighters raid inside harbor core after initial grace period
    if (this.sortieElapsed >= cfg.baseAttackGraceSec) {
      let raidersNear = 0;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive) continue;
        const d = Math.hypot(e.position.x - 120, e.position.z - 60);
        if (d <= cfg.baseAttackRadiusM) raidersNear++;
      }
      if (raidersNear > 0) {
        const drain = Math.min(cfg.baseMaxDamagePerSec, raidersNear * cfg.baseDamagePerEnemyPerSec);
        this.baseHp = Math.max(0, this.baseHp - drain * simDt);
        if (!this.halfHpWarned && this.baseHp < cfg.baseMaxHp * 0.5) {
          this.halfHpWarned = true;
          hud.showRadioSubtitle(
            '🎙️ 储油罐防空哨',
            '「基地受损过半！优先拦截内湾上空的敌机！」',
            3.2
          );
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
        this.shoreAaTimer = 0.45;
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
            this.spawnPearlWave(this.waveIndex + 1, enemies, ships, hud);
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
