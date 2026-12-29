import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { disposeSharedZeroAssets } from '../core/AssetManager';
import { EventBus } from '../core/EventBus';
import { requestFullscreenLandscape, toggleFullscreen } from '../core/Fullscreen';
import { QualityManager, type QualityTier } from '../core/QualityManager';
import { World, type MapId } from '../world/World';
import { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { AircraftCamera, type CameraLookMode } from '../aircraft/AircraftCamera';
import { AircraftController, type PlayerControlState } from '../aircraft/AircraftController';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { FlakSystem } from '../combat/FlakSystem';
import { WeaponSystem } from '../combat/WeaponSystem';
import { AlliedSupportSystem, type SupportHudBridge, type SupportPhase } from '../gameplay/AlliedSupportSystem';
import { FuelSystem } from '../gameplay/FuelSystem';
import { PickupSystem } from '../gameplay/PickupSystem';
import { StageManager } from '../gameplay/StageManager';
import {
  requestSupportPackPurchaseStub,
  type SupportTierId,
} from '../gameplay/SupportInventory';
import { createStage2Fleet } from '../ships/CarrierBoss';
import type { Ship } from '../ships/Ship';
import { disposeSharedNavalAssets, updateNavalWakeTime } from '../ships/ShipModels';
import { HUD } from '../ui/HUD';
import { KeyboardControls, type KeyboardInputSnapshot } from '../ui/KeyboardControls';
import type { TouchInputSnapshot } from '../ui/TouchControls';
import { Menus } from '../ui/Menus';
import { ResultsScreen } from '../ui/ResultsScreen';
import { GameLoop } from './GameLoop';
import type { GameState } from './GameState';

interface GameDebugSnapshot {
  state: GameState;
  score: number;
  kills: number;
  shipsSunk: number;
  aliveEnemies: number;
  aliveShips: number;
  elapsedSec: number;
  lookMode: CameraLookMode;
  stage: {
    mapId: MapId;
    wave: number;
    totalWaves: number;
    baseHp: number;
    aboveCeiling: boolean;
  };
  player: {
    hp: number;
    fuel: number;
    inEmergencyGlide: boolean;
    speed: number;
    altitude: number;
    x: number;
    y: number;
    z: number;
    pitchDeg: number;
    pitchRate: number;
    yawDeg: number;
    rollDeg: number;
    isBoosting: boolean;
  };
  weapons: {
    heat: number;
    overheated: boolean;
    rockets: number;
    rocketReloading: boolean;
    shotsFired: number;
    shotsHit: number;
    activeProjectiles: number;
    hasValidLead: boolean;
  };
  support: {
    selectedTier: SupportTierId;
    activeTier: SupportTierId | null;
    phase: SupportPhase;
    activePlanes: number;
    holdSec: number;
    cooldownRemaining: number;
    escortRemaining: number;
    slowMoTimer: number;
    stockSilver: number;
    stockGold: number;
    timeScale: number;
  };
  flakActive: number;
  pickupsActive: number;
  outOfBounds: boolean;
  quality: {
    tier: QualityTier;
    renderScale: number;
    pixelRatio: number;
    fps: number;
  };
  render: {
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
  };
}

declare global {
  interface Window {
    __GAME_DEBUG__?: () => GameDebugSnapshot;
  }
}

export class Game {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly events = new EventBus();
  private readonly quality = new QualityManager();
  private readonly world: World;
  private readonly player: PlayerAircraft;
  private readonly chaseCamera: AircraftCamera;
  private readonly controller = new AircraftController();
  private readonly effects: EffectsSystem;
  private readonly weapons: WeaponSystem;
  private readonly flak: FlakSystem;
  private readonly fuel = new FuelSystem();
  private readonly pickups: PickupSystem;
  private readonly stage = new StageManager();
  private readonly support: AlliedSupportSystem;
  private readonly enemies: EnemyAircraft[] = [];
  private readonly ships: Ship[] = [];
  private readonly hud: HUD;
  private readonly menus: Menus;
  private readonly results: ResultsScreen;
  private readonly keyboard: KeyboardControls;
  private readonly portraitOverlay: HTMLElement;
  private readonly loop: GameLoop;
  private readonly supportHudBridge: SupportHudBridge;
  private lastLoggedSupportPhase: SupportPhase = 'IDLE';

  private state: GameState = 'TITLE';
  private stateBeforePortrait: GameState = 'TITLE';
  private score = 0;
  private kills = 0;
  private shipsSunk = 0;
  private elapsedSec = 0;
  private outOfBounds = false;
  private graceRemaining: number = BALANCE.WORLD.boundaryGraceSec;
  private renderStatsTimer = 0;
  private seaSkimTimer = 0;
  private readonly tmpSplashPos = new THREE.Vector3();

  private readonly kbSnap: KeyboardInputSnapshot = {
    pitch: 0,
    turn: 0,
    levelOff: false,
    boost: false,
    fire: false,
    rocket: false,
    support: false,
    lookMode: 'front',
  };
  private readonly touchSnap: TouchInputSnapshot = {
    pitch: 0,
    turn: 0,
    levelOff: false,
    boost: false,
    fire: false,
    rocket: false,
    support: false,
  };
  private readonly controlState: PlayerControlState = {
    pitch: 0,
    turn: 0,
    boost: false,
    levelOff: false,
    fire: false,
    rocket: false,
    lookMode: 'front',
  };

  private readonly handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.syncRendererResolution(w, h);
    this.chaseCamera.resize(w, h);
    this.checkOrientation();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden && this.state === 'PLAYING') {
      this.pauseGame();
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.clearAllInputs();
    if (this.state === 'PLAYING') {
      this.pauseGame();
    }
  };

  constructor(container: HTMLElement) {
    this.container = container;

    const canvas = document.createElement('canvas');
    canvas.id = 'game-canvas';
    canvas.tabIndex = -1;
    this.container.appendChild(canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.syncRendererResolution(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.world = new World(this.renderer);
    this.world.setMap(this.stage.mapId);
    this.player = new PlayerAircraft(this.world.scene);
    this.player.reset(this.stage.spawnPosition, this.stage.spawnYaw);
    this.chaseCamera = new AircraftCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.chaseCamera.snapToTarget(this.player);

    this.effects = new EffectsSystem(this.world.scene, this.world.lighting.sunDirection);
    this.weapons = new WeaponSystem(this.world.scene);
    this.flak = new FlakSystem(this.world.scene);
    this.pickups = new PickupSystem(this.world.scene);
    this.support = new AlliedSupportSystem(this.world.scene);

    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      this.enemies.push(new EnemyAircraft(this.world.scene, `enemy-${i + 1}`, i));
    }

    // Stage 2 naval fleet (2 destroyers, 1 cruiser, 1 carrier boss)
    this.ships.push(...createStage2Fleet(this.world.scene));
    this.syncTitleUnits();

    this.hud = new HUD(
      this.container,
      () => {
        if (this.state === 'PLAYING') this.pauseGame();
        else if (this.state === 'PAUSED') this.resumeGame();
      },
      () => {
        void this.handleToggleFullscreen();
      }
    );

    this.supportHudBridge = {
      showToast: (text, duration) => this.hud.showToast(text, duration),
      triggerSupportGoldenGlow: (durationSec) => this.hud.triggerSupportGoldenGlow(durationSec),
      showRadioSubtitle: (callsign, text, durationSec) => this.hud.showRadioSubtitle(callsign, text, durationSec),
      pulseSupportDenied: () => this.hud.touchControls.pulseSupportDenied(),
    };

    this.menus = new Menus(
      this.container,
      {
        onStart: () => this.startNewSortie(),
        onStartFullscreen: () => {
          void this.handleStartFullscreen();
        },
        onToggleFullscreen: () => {
          void this.handleToggleFullscreen();
        },
        onResume: () => this.resumeGame(),
        onRestart: () => this.startNewSortie(),
        onReturnTitle: () => this.returnToTitle(),
        onSelectQuality: (tier) => this.selectQualityTier(tier),
        onSelectSupportTier: (tier) => this.selectSupportTier(tier),
        onSimulateSupportPurchase: () => {
          void this.handleSimulatedSupportPurchase();
        },
        onSelectMap: (mapId) => this.selectMap(mapId),
      },
      this.quality.tier,
      this.support.inventory.selectedTier,
      this.support.inventory.getStock('silver'),
      this.support.inventory.getStock('gold'),
      this.stage.mapId
    );

    this.applyQualityPreset();

    this.results = new ResultsScreen(
      this.container,
      () => this.startNewSortie(),
      () => this.returnToTitle()
    );

    this.portraitOverlay = document.createElement('div');
    this.portraitOverlay.id = 'portrait-overlay';
    this.portraitOverlay.innerHTML = `
      <div class="rotate-icon" aria-hidden="true">📱</div>
      <h2 style="margin:0;font-size:22px;">请将手机横过来</h2>
      <p style="margin:0;font-size:13.5px;color:#b5cbe0;">横屏游玩可获得完整视野与双手触控体验，旋转回横屏后将自动恢复。</p>
    `;
    this.container.appendChild(this.portraitOverlay);

    this.keyboard = new KeyboardControls(() => {
      if (this.state === 'PLAYING') this.pauseGame();
      else if (this.state === 'PAUSED') this.resumeGame();
    });

    this.bindEvents();
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('blur', this.handleWindowBlur);

    window.__GAME_DEBUG__ = (): GameDebugSnapshot => this.getDebugSnapshot();

    this.checkOrientation();
    this.loop = new GameLoop((dt, rawDt) => this.tick(dt, rawDt));
    this.loop.start();
  }

  private syncRendererResolution(w: number, h: number): void {
    const pr = this.quality.getEffectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.quality.markApplied(pr);
  }

  private applyQualityPreset(): void {
    const p = this.quality.preset;
    this.syncRendererResolution(window.innerWidth, window.innerHeight);
    this.world.applyQuality(p);
    this.effects.setParticleScale(p.particleRatio);
    this.menus.setQuality(p.tier, p.hint);
    this.writeRenderStats();
  }

  private selectQualityTier(tier: QualityTier): void {
    this.quality.setTier(tier, true);
    this.applyQualityPreset();
    if (this.state === 'PAUSED' || this.state === 'PLAYING') {
      this.hud.showToast(`已切换画质：${this.quality.preset.label}（${this.quality.preset.hint}）`, 1.6);
    }
  }

  private selectMap(mapId: MapId): void {
    this.stage.setMapId(mapId);
    this.world.setMap(mapId);
    this.menus.setMapState(mapId);
    this.player.reset(this.stage.spawnPosition, this.stage.spawnYaw);
    this.chaseCamera.snapToTarget(this.player);
    this.syncTitleUnits();
    this.writeRenderStats();
  }

  private syncTitleUnits(): void {
    if (this.stage.mapId === 'classic_fleet') {
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].resetForIndex(i);
      for (let i = 0; i < this.ships.length; i++) this.ships[i].reset();
    } else if (this.stage.mapId === 'midway_atoll') {
      for (let i = 0; i < this.ships.length; i++) this.ships[i].deactivate();
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].deactivate();
      if (this.enemies[0]) this.enemies[0].spawnAt(-860, 175, -180, Math.PI + 0.35, -650, 120, 620);
      if (this.enemies[1]) this.enemies[1].spawnAt(-760, 165, 290, Math.PI + 0.25, -650, 120, 620);
      if (this.enemies[2]) this.enemies[2].spawnAt(-380, 185, 80, Math.PI + 0.55, -650, 120, 620);
      if (this.enemies[3]) this.enemies[3].spawnAt(-540, 195, -520, Math.PI + 0.18, -650, 120, 620);
    } else if (this.stage.mapId === 'guadalcanal') {
      for (let i = 0; i < this.ships.length; i++) this.ships[i].deactivate();
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].deactivate();
      if (this.enemies[0]) this.enemies[0].spawnAt(-860, 155, 290, Math.PI + 0.52, -120, 120, 740);
      if (this.enemies[1]) this.enemies[1].spawnAt(-490, 175, 45, Math.PI + 0.45, -120, 120, 740);
      if (this.enemies[2]) this.enemies[2].spawnAt(40, 190, 35, Math.PI + 0.65, -120, 120, 740);
      if (this.enemies[3]) this.enemies[3].spawnAt(235, 185, 195, Math.PI + 0.85, -120, 120, 740);
    } else {
      // Keep Pearl Harbor title backdrop crisp without floating ships inside the atoll
      for (let i = 0; i < this.ships.length; i++) this.ships[i].deactivate();
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].deactivate();
      if (this.enemies[0]) this.enemies[0].spawnAt(-260, 175, -520, Math.PI + 0.15, 80, 40, 560);
      if (this.enemies[1]) this.enemies[1].spawnAt(180, 190, -560, Math.PI - 0.12, 80, 40, 560);
      if (this.enemies[2]) this.enemies[2].spawnAt(510, 165, -340, Math.PI - 0.45, 80, 40, 560);
      if (this.enemies[3]) this.enemies[3].spawnAt(-480, 170, -280, Math.PI + 0.42, 80, 40, 560);
    }
  }

  private selectSupportTier(tier: SupportTierId): void {
    this.support.inventory.setSelectedTier(tier);
    const silver = this.support.inventory.getStock('silver');
    const gold = this.support.inventory.getStock('gold');
    const cfg = BALANCE.SUPPORT.TIERS[tier];
    const stockNote =
      tier === 'free'
        ? '已选择：免费僚机（2 架 / 90s 冷却 / 不消耗道具）'
        : `已选择：${cfg.name}（${cfg.totalPlanes} 架 / ${cfg.cooldownSec}s 冷却 / 当前 ×${this.support.inventory.getStock(tier)}）`;
    this.menus.setSupportState(tier, silver, gold, stockNote);
    this.writeRenderStats();
  }

  private async handleSimulatedSupportPurchase(): Promise<void> {
    const selected = this.support.inventory.selectedTier;
    let note = '';
    if (selected === 'silver' || selected === 'gold') {
      const res = await requestSupportPackPurchaseStub(this.support.inventory, selected, 1);
      note = res.message;
    } else {
      const resS = await requestSupportPackPurchaseStub(this.support.inventory, 'silver', 1);
      const resG = await requestSupportPackPurchaseStub(this.support.inventory, 'gold', 1);
      note = `模拟补给成功：银翼 +${resS.granted} / 金翼 +${resG.granted}`;
    }
    this.menus.setSupportState(
      this.support.inventory.selectedTier,
      this.support.inventory.getStock('silver'),
      this.support.inventory.getStock('gold'),
      note
    );
    this.writeRenderStats();
  }

  private writeRenderStats(): void {
    const info = this.renderer.info;
    this.renderer.domElement.dataset.renderStats = JSON.stringify({
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      stage: {
        mapId: this.stage.mapId,
        wave: this.stage.waveIndex,
        totalWaves: this.stage.totalWaves,
        baseHp: Math.round(this.stage.baseHp),
        aboveCeiling: this.stage.aboveLowAltCeiling,
      },
      player: {
        pitchDeg: Number(((this.player.flight.pitch * 180) / Math.PI).toFixed(1)),
        pitchRate: Number(this.player.flight.pitchRate.toFixed(4)),
        rollDeg: Number(((this.player.flight.roll * 180) / Math.PI).toFixed(1)),
        autoLevelActive: this.player.flight.autoLevelActive,
        horizonLatchActive: this.player.flight.horizonLatchActive,
        altitude: Number(this.player.flight.position.y.toFixed(1)),
        speed: Number(this.player.flight.speed.toFixed(1)),
      },
      quality: {
        tier: this.quality.tier,
        renderScale: Number(this.quality.dynamicRenderScale.toFixed(2)),
        pixelRatio: this.quality.getEffectivePixelRatio(),
        fps: Math.round(this.quality.currentFps),
      },
      support: {
        selectedTier: this.support.inventory.selectedTier,
        activeTier: this.support.activeTier,
        phase: this.support.phase,
        activePlanes: this.support.activePlaneCount,
        stockSilver: this.support.inventory.getStock('silver'),
        stockGold: this.support.inventory.getStock('gold'),
        cooldown: Number(this.support.cooldownRemaining.toFixed(1)),
        escort: Number(this.support.escortRemaining.toFixed(1)),
        slowMo: Number(this.support.slowMoTimer.toFixed(2)),
        rockets: this.weapons.activeProjectileCount,
      },
    });
  }

  private bindEvents(): void {
    this.events.on('enemyHit', () => {
      this.hud.triggerHitmarker();
    });

    this.events.on('shipHit', () => {
      this.hud.triggerHitmarker();
    });

    this.events.on('enemyDestroyed', (payload) => {
      this.kills++;
      this.score += payload.score;
      this.chaseCamera.addShake(0.65);
      if (payload.worldY <= 36 && this.world.isOpenWater(payload.worldX, payload.worldZ)) {
        this.tmpSplashPos.set(payload.worldX, 0.1, payload.worldZ);
        this.effects.spawnWaterSplash(this.tmpSplashPos, 1.45);
      }
      this.pickups.maybeSpawnEnemyDrop(payload.worldX, payload.worldY, payload.worldZ);
      const prefix = payload.byAlly ? '友军击落敌机' : '击落敌机';
      this.hud.showToast(`${prefix} +${payload.score} (${this.kills}/${this.stage.totalSortieEnemies})`, 1.8);
      if (payload.byAlly) {
        this.support.notifyAllyKill(this.supportHudBridge);
      }
    });

    this.events.on('shipSunk', (payload) => {
      this.shipsSunk++;
      this.score += payload.score;
      this.chaseCamera.addShake(1.25);
      const prefix = payload.byAlly ? '友军击沉' : '击沉';
      this.hud.showToast(`${prefix} ${payload.shipName}！+${payload.score}`, 2.4);
      if (payload.byAlly) {
        this.support.notifyAllyKill(this.supportHudBridge);
      }
    });

    this.events.on('pickupCollected', (payload) => {
      this.hud.showToast(
        `补给成功：燃油 +${payload.fuelAdded} · HP +${payload.hpAdded} · 火箭 +${payload.rocketsAdded}`,
        2.0
      );
    });

    this.events.on('playerDamaged', (payload) => {
      this.hud.triggerDamageFlash();
      const shake = payload.reason === 'collision' ? 1.2 : payload.reason === 'flak' ? 0.72 : 0.4;
      this.chaseCamera.addShake(shake);
      if (payload.reason === 'collision') {
        this.hud.showToast(`发生碰撞！-${payload.damage} HP`, 1.4);
      } else if (payload.reason === 'flak') {
        this.hud.showToast(`防空破片命中！-${payload.damage} HP`, 1.2);
      }
    });

    this.events.on('sortieEnd', (payload) => {
      if (this.state === 'PLAYING') {
        this.finishSortie(payload.victory, payload.reason);
      }
    });
  }

  private async handleStartFullscreen(): Promise<void> {
    const res = await requestFullscreenLandscape();
    this.startNewSortie();
    if (res === 'unsupported') {
      this.menus.showFullscreenHint();
      this.hud.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.4);
    }
  }

  private focusCanvas(): void {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== this.renderer.domElement && typeof active.blur === 'function') {
      active.blur();
    }
    this.renderer.domElement.focus({ preventScroll: true });
  }

  private async handleToggleFullscreen(): Promise<void> {
    const res = await toggleFullscreen();
    if (res === 'unsupported') {
      this.menus.showFullscreenHint();
      if (this.state === 'PLAYING') {
        this.hud.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.2);
      }
    }
    if (this.state === 'PLAYING') {
      this.focusCanvas();
    }
  }

  private startNewSortie(): void {
    this.resetSimulation();
    const dbgHp = Number(new URLSearchParams(window.location.search).get('debugHp'));
    if (Number.isFinite(dbgHp) && dbgHp > 0 && dbgHp < this.player.maxHp) {
      this.player.hp = Math.max(5, Math.min(this.player.maxHp, dbgHp));
    }
    this.menus.hideAll();
    this.results.hide();
    this.hud.setVisible(true);
    this.setState('PLAYING');
    this.checkOrientation();
    this.focusCanvas();
  }

  private pauseGame(): void {
    if (this.state !== 'PLAYING') return;
    this.clearAllInputs();
    this.setState('PAUSED');
    this.menus.showPause();
  }

  private resumeGame(): void {
    if (this.state !== 'PAUSED') return;
    this.menus.hideAll();
    this.clearAllInputs();
    this.setState('PLAYING');
    this.checkOrientation();
    this.focusCanvas();
  }

  private returnToTitle(): void {
    this.resetSimulation();
    this.syncTitleUnits();
    this.hud.setVisible(false);
    this.results.hide();
    this.menus.setSupportState(
      this.support.inventory.selectedTier,
      this.support.inventory.getStock('silver'),
      this.support.inventory.getStock('gold')
    );
    this.menus.setMapState(this.stage.mapId);
    this.menus.showTitle();
    this.setState('TITLE');
    this.checkOrientation();
  }

  private finishSortie(victory: boolean, reason?: 'hp' | 'fuel' | 'cleared' | 'base'): void {
    this.clearAllInputs();
    this.setState(victory ? 'VICTORY' : 'DEFEAT');
    this.keyboard.setEnabled(false);
    this.hud.setVisible(false);
    this.results.show({
      victory,
      reason,
      mapId: this.stage.mapId,
      kills: this.kills,
      totalEnemies: this.stage.totalSortieEnemies,
      shipsSunk: this.shipsSunk,
      totalShips: this.stage.totalSortieShips,
      accuracyPct: this.weapons.damage.accuracyPct,
      elapsedSec: this.elapsedSec,
      score: this.score,
    });
  }

  private setState(next: GameState): void {
    this.state = next;
    this.keyboard.setEnabled(next === 'PLAYING');
  }

  private clearAllInputs(): void {
    this.keyboard.clear();
    this.hud.touchControls.reset();
    this.hud.radar.reset();
    this.controller.reset();
  }

  private resetSimulation(): void {
    this.clearAllInputs();
    this.world.reset();
    this.player.reset(this.stage.spawnPosition, this.stage.spawnYaw);
    this.effects.reset();
    this.weapons.reset();
    this.flak.reset();
    this.fuel.reset();
    this.pickups.reset();
    this.support.reset();
    this.lastLoggedSupportPhase = 'IDLE';
    this.hud.reset();
    this.stage.startSortie(this.enemies, this.ships, this.supportHudBridge, this.pickups);
    this.score = 0;
    this.kills = 0;
    this.shipsSunk = 0;
    this.elapsedSec = 0;
    this.outOfBounds = false;
    this.graceRemaining = BALANCE.WORLD.boundaryGraceSec;
    this.chaseCamera.snapToTarget(this.player);
  }

  private checkOrientation(): void {
    const isPortrait = window.innerHeight > window.innerWidth;
    this.portraitOverlay.classList.toggle('visible', isPortrait);

    if (isPortrait) {
      if (this.state !== 'PORTRAIT_PAUSED') {
        this.stateBeforePortrait = this.state;
        this.clearAllInputs();
        this.setState('PORTRAIT_PAUSED');
      }
    } else if (this.state === 'PORTRAIT_PAUSED') {
      this.setState(this.stateBeforePortrait);
    }
  }

  private getAliveEnemyCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) if (this.enemies[i].alive) count++;
    return count;
  }

  private getAliveShipCount(): number {
    let count = 0;
    for (let i = 0; i < this.ships.length; i++) if (this.ships[i].alive) count++;
    return count;
  }

  private tick(dt: number, rawDt: number): void {
    if (this.state === 'TITLE') {
      this.quality.update(rawDt, false);
      this.player.rig.propeller.rotation.z += 28 * dt;
      this.world.ocean.update(dt, this.player.flight.position);
      updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
      this.world.sky.update(this.player.flight.position, dt, this.chaseCamera.camera.position);
      this.renderer.render(this.world.scene, this.chaseCamera.camera);
      return;
    }

    if (this.state !== 'PLAYING') {
      this.quality.update(rawDt, false);
      this.renderer.render(this.world.scene, this.chaseCamera.camera);
      return;
    }

    if (this.quality.update(rawDt, true)) {
      this.syncRendererResolution(window.innerWidth, window.innerHeight);
    }

    // Collect merged keyboard + multi-touch + radar-look inputs
    this.keyboard.getState(this.kbSnap);
    this.hud.touchControls.getState(this.touchSnap);
    const touchLook = this.hud.radar.getTouchLookMode();
    const supportHeld = this.kbSnap.support || this.touchSnap.support;

    // Support hold/cooldown/slow-mo timers run on unscaled dt for responsive input & exact 0.5s slow-mo
    this.support.updateInputAndTimers(dt, supportHeld, this.player, this.supportHudBridge);
    const simDt = dt * this.support.getTimeScale();

    this.elapsedSec += simDt;

    this.controller.setKeyboardState(
      this.kbSnap.pitch,
      this.kbSnap.turn,
      this.kbSnap.boost,
      this.kbSnap.fire,
      this.kbSnap.rocket,
      this.kbSnap.lookMode,
      this.kbSnap.levelOff
    );
    this.controller.setTouchState(
      this.touchSnap.pitch,
      this.touchSnap.turn,
      this.touchSnap.boost,
      this.touchSnap.fire,
      this.touchSnap.rocket,
      touchLook,
      this.touchSnap.levelOff
    );
    this.controller.getState(this.controlState);

    // Fuel consumption & 15s emergency glide check
    const fuelFailed = this.fuel.update(simDt, this.controlState.boost && !this.fuel.inEmergency);
    if (fuelFailed && this.player.alive) {
      this.effects.spawnExplosion(this.player.flight.position, 1.4);
      this.finishSortie(false, 'fuel');
      return;
    }

    const bounds = this.world.evaluateBounds(simDt, this.player.flight.position, this.player.flight.forward);
    this.outOfBounds = bounds.outOfBounds;
    this.graceRemaining = bounds.graceRemaining;

    const prevAutoLevel = this.player.flight.autoLevelActive;
    const hadAttitude =
      Math.abs(this.player.flight.pitch) > (2 * Math.PI) / 180 ||
      Math.abs(this.player.flight.roll) > (4 * Math.PI) / 180;
    this.player.update(
      simDt,
      this.controlState,
      bounds.turnBias,
      (pos, fwd, up, right, spd, side, sev) =>
        this.effects.spawnEngineDamageSmoke(pos, fwd, up, right, spd, side, sev),
      this.fuel.inEmergency
    );
    if (this.controlState.levelOff && !prevAutoLevel && this.player.flight.autoLevelActive && hadAttitude) {
      this.hud.showToast('✈️ 自动配平平飞', 0.9);
    }
    this.world.update(simDt, this.player.flight.position, this.chaseCamera.camera.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);

    // Ocean / island / ship hull collision checks + low-altitude sea-skim mist
    if (this.player.alive) {
      const pPos = this.player.flight.position;
      const seaHit = pPos.y <= BALANCE.PLAYER.seaCollisionAltitude;
      const islandHit = this.world.checkIslandCollision(
        pPos,
        BALANCE.PLAYER.hitRadius
      );
      let shipHit = false;
      for (let i = 0; i < this.ships.length; i++) {
        if (this.ships[i].containsPoint(pPos, BALANCE.PLAYER.hitRadius + 2)) {
          shipHit = true;
          break;
        }
      }

      if (!seaHit && pPos.y < 24 && this.world.isOpenWater(pPos.x, pPos.z)) {
        this.seaSkimTimer -= simDt;
        if (this.seaSkimTimer <= 0) {
          this.seaSkimTimer = 0.036;
          const intensity = 1 - (pPos.y - BALANCE.PLAYER.seaCollisionAltitude) / (24 - BALANCE.PLAYER.seaCollisionAltitude);
          this.effects.spawnSeaSkimMist(
            pPos,
            this.player.flight.forward,
            this.player.flight.right,
            this.player.flight.speed,
            intensity
          );
        }
      } else {
        this.seaSkimTimer = 0;
      }

      if (seaHit || islandHit || shipHit) {
        if (seaHit && this.world.isOpenWater(pPos.x, pPos.z)) {
          this.tmpSplashPos.set(pPos.x, 0.12, pPos.z);
          this.effects.spawnWaterSplash(this.tmpSplashPos, 1.35);
        }
        const applied = this.player.applyDamage(BALANCE.PLAYER.collisionDamage, true);
        if (applied) {
          this.effects.spawnExplosion(this.player.flight.position, 0.55);
          this.events.emit('playerDamaged', {
            damage: BALANCE.PLAYER.collisionDamage,
            remainingHp: this.player.hp,
            reason: 'collision',
          });
          if (!this.player.alive) {
            this.effects.spawnExplosion(this.player.flight.position, 1.6);
            this.finishSortie(false, 'hp');
          }
        }
      }
    }

    // Enemy aircraft AI (terrain-aware over Pearl Harbor ridges)
    const terrainHeightFn = (x: number, z: number): number => this.world.getTerrainHeightAt(x, z);
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (!enemy.alive) continue;
      enemy.update(
        simDt,
        this.player.flight.position,
        this.player.alive,
        (origin, dir, vel) => this.weapons.fireEnemyBullet(origin, dir, vel),
        (pos, dark) => this.effects.spawnSmoke(pos, dark, 2.2),
        terrainHeightFn
      );
    }

    // Allied support wingmen AI (dive -> escort -> depart)
    this.support.updateSim(
      simDt,
      this.player,
      this.enemies,
      this.ships,
      this.world,
      this.weapons,
      this.effects,
      this.supportHudBridge
    );

    // Fleet ships & rotating AA turrets (open-water shoreline avoidance)
    const openWaterCheck = (x: number, z: number): boolean => this.world.isOpenWater(x, z);
    for (let i = 0; i < this.ships.length; i++) {
      this.ships[i].update(
        simDt,
        this.player.flight.position,
        this.player.alive,
        (origin, dir, vel) => this.weapons.fireShipAA(origin, dir, vel),
        (pos, dark, scale) => this.effects.spawnSmoke(pos, dark, scale),
        openWaterCheck
      );
    }

    // Guadalcanal 240m low-altitude canyon ceiling check (reuses 1-DC FlakSystem)
    this.stage.evaluateCeiling(simDt, this.player.flight.position, this.supportHudBridge);

    // Warned Flak anti-aircraft bursts
    this.flak.update(
      simDt,
      this.player,
      this.ships,
      this.effects,
      this.events,
      this.stage.isRidgeFlakFiring
    );

    // Parachute supply pickups (25% enemy drop + 45s guaranteed drop)
    this.pickups.update(
      simDt,
      this.player,
      this.fuel,
      this.weapons.rocketLauncher,
      this.events,
      (pts) => {
        this.score += pts;
      }
    );

    // Weapons (machine gun + unguided rockets) & instanced VFX
    this.weapons.update(
      simDt,
      this.controlState.fire,
      this.controlState.rocket,
      this.fuel.inEmergency,
      this.player,
      this.enemies,
      this.ships,
      this.effects,
      this.events,
      openWaterCheck
    );
    this.effects.update(simDt, this.chaseCamera.camera.position, openWaterCheck);

    // Advance stage director (waves, Pearl Harbor base HP, friendly shore AA tracers)
    const stageOutcome = this.stage.update(
      simDt,
      this.enemies,
      this.ships,
      this.world,
      this.weapons,
      this.events,
      this.supportHudBridge,
      this.pickups
    );
    if (stageOutcome === 'victory' && this.state === 'PLAYING') {
      this.finishSortie(true, 'cleared');
      return;
    }
    if (this.state !== 'PLAYING') return;

    // Camera (supports temporary Look Left/Right/Back without altering heading)
    this.chaseCamera.setLookMode(this.controlState.lookMode);
    this.chaseCamera.update(simDt, this.player);

    // Update HUD overlays & radar (unscaled dt keeps UI flashes/subtitles/timers crisp)
    const selectedSupTier = this.support.inventory.selectedTier;
    const selectedSupCfg = BALANCE.SUPPORT.TIERS[selectedSupTier];
    const activeSupCfg = this.support.activeTier ? BALANCE.SUPPORT.TIERS[this.support.activeTier] : selectedSupCfg;
    const waveTotalEnemies = this.stage.currentWaveEnemies;
    const waveTotalShips = this.stage.currentWaveShips;
    this.hud.update(dt, {
      player: this.player,
      enemies: this.enemies,
      ships: this.ships,
      pickups: this.pickups.items,
      camera: this.chaseCamera.camera,
      weapons: this.weapons,
      fuel: this.fuel,
      score: this.score,
      aliveEnemies: this.getAliveEnemyCount(),
      totalEnemies: waveTotalEnemies,
      aliveShips: this.getAliveShipCount(),
      totalShips: waveTotalShips,
      outOfBounds: this.outOfBounds,
      graceRemaining: this.graceRemaining,
      pitchInput: this.controlState.pitch,
      turnInput: this.controlState.turn,
      boostActive: this.controlState.boost,
      fireActive: this.controlState.fire && !this.weapons.machineGun.overheated,
      rocketActive: this.controlState.rocket && !this.weapons.rocketLauncher.reloading,
      lookMode: this.controlState.lookMode,
      timeSec: this.elapsedSec,
      support: {
        selectedTier: selectedSupTier,
        shortLabel: selectedSupCfg.shortLabel,
        stock: this.support.inventory.getStock(selectedSupTier),
        phase: this.support.phase,
        holdProgress: this.support.holdProgress,
        cooldownRemaining: this.support.cooldownRemaining,
        cooldownTotal: activeSupCfg.cooldownSec,
        escortRemaining: this.support.escortRemaining,
        escortTotal: activeSupCfg.escortSec,
        radarBlips: this.support.getRadarBlips(),
      },
      stage: {
        mapId: this.stage.mapId,
        wave: this.stage.waveIndex,
        totalWaves: this.stage.totalWaves,
        baseHp: this.stage.baseHp,
        aboveCeiling: this.stage.aboveLowAltCeiling,
      },
    });

    this.renderer.render(this.world.scene, this.chaseCamera.camera);

    const phaseChanged = this.support.phase !== this.lastLoggedSupportPhase;
    this.renderStatsTimer += dt;
    if (phaseChanged || this.renderStatsTimer >= 0.15) {
      this.lastLoggedSupportPhase = this.support.phase;
      this.renderStatsTimer = 0;
      this.writeRenderStats();
    }
  }

  private getDebugSnapshot(): GameDebugSnapshot {
    const f = this.player.flight;
    const info = this.renderer.info;
    return {
      state: this.state,
      score: this.score,
      kills: this.kills,
      shipsSunk: this.shipsSunk,
      aliveEnemies: this.getAliveEnemyCount(),
      aliveShips: this.getAliveShipCount(),
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      lookMode: this.controlState.lookMode,
      stage: {
        mapId: this.stage.mapId,
        wave: this.stage.waveIndex,
        totalWaves: this.stage.totalWaves,
        baseHp: Number(this.stage.baseHp.toFixed(1)),
        aboveCeiling: this.stage.aboveLowAltCeiling,
      },
      player: {
        hp: this.player.hp,
        fuel: Number(this.fuel.fuel.toFixed(1)),
        inEmergencyGlide: this.fuel.inEmergency,
        speed: Number(f.speed.toFixed(1)),
        altitude: Number(f.position.y.toFixed(1)),
        x: Number(f.position.x.toFixed(1)),
        y: Number(f.position.y.toFixed(1)),
        z: Number(f.position.z.toFixed(1)),
        pitchDeg: Number(((f.pitch * 180) / Math.PI).toFixed(1)),
        pitchRate: Number(f.pitchRate.toFixed(4)),
        yawDeg: Number(((f.yaw * 180) / Math.PI).toFixed(1)),
        rollDeg: Number(((f.roll * 180) / Math.PI).toFixed(1)),
        isBoosting: f.isBoosting,
      },
      weapons: {
        heat: Number(this.weapons.machineGun.heat.toFixed(2)),
        overheated: this.weapons.machineGun.overheated,
        rockets: this.weapons.rocketLauncher.ammo,
        rocketReloading: this.weapons.rocketLauncher.reloading,
        shotsFired: this.weapons.damage.shotsFired,
        shotsHit: this.weapons.damage.shotsHit,
        activeProjectiles: this.weapons.activeProjectileCount,
        hasValidLead: this.weapons.hasValidLead,
      },
      support: {
        selectedTier: this.support.inventory.selectedTier,
        activeTier: this.support.activeTier,
        phase: this.support.phase,
        activePlanes: this.support.activePlaneCount,
        holdSec: Number(this.support.holdSec.toFixed(2)),
        cooldownRemaining: Number(this.support.cooldownRemaining.toFixed(1)),
        escortRemaining: Number(this.support.escortRemaining.toFixed(1)),
        slowMoTimer: Number(this.support.slowMoTimer.toFixed(2)),
        stockSilver: this.support.inventory.getStock('silver'),
        stockGold: this.support.inventory.getStock('gold'),
        timeScale: Number(this.support.getTimeScale().toFixed(2)),
      },
      flakActive: this.flak.activeCount,
      pickupsActive: this.pickups.activeCount,
      outOfBounds: this.outOfBounds,
      quality: {
        tier: this.quality.tier,
        renderScale: Number(this.quality.dynamicRenderScale.toFixed(2)),
        pixelRatio: this.quality.getEffectivePixelRatio(),
        fps: Math.round(this.quality.currentFps),
      },
      render: {
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('blur', this.handleWindowBlur);
    delete window.__GAME_DEBUG__;

    this.keyboard.dispose();
    this.hud.dispose();
    this.menus.dispose();
    this.results.dispose();
    this.portraitOverlay.remove();
    this.support.dispose();
    this.weapons.dispose();
    this.flak.dispose();
    this.pickups.dispose();
    this.effects.dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    disposeSharedZeroAssets();
    for (const s of this.ships) s.dispose(this.world.scene);
    disposeSharedNavalAssets();
    this.player.dispose(this.world.scene);
    this.world.dispose();
    this.renderer.dispose();
    this.events.clear();
  }
}
