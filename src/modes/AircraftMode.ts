import * as THREE from 'three';
import { AircraftSfx } from '../audio/AircraftSfx';
import { BALANCE } from '../config/balance';
import { AIRCRAFT_PRESETS, type PlayerAircraftId } from '../config/aircraft';
import type { MapId } from '../config/maps';
import type { EventBus, EventMap } from '../core/EventBus';
import type { QualityPreset } from '../core/QualityManager';
import { World } from '../world/World';
import { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { AircraftCamera } from '../aircraft/AircraftCamera';
import { AircraftController, type PlayerControlState } from '../aircraft/AircraftController';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { FlakSystem } from '../combat/FlakSystem';
import { WeaponSystem } from '../combat/WeaponSystem';
import { AlliedSupportSystem, type SupportHudBridge, type SupportPhase } from '../gameplay/AlliedSupportSystem';
import { recordAircraftSortie } from '../gameplay/AircraftProgress';
import { FuelSystem } from '../gameplay/FuelSystem';
import { PickupSystem } from '../gameplay/PickupSystem';
import { StageManager } from '../gameplay/StageManager';
import {
  requestSupportPackPurchaseStub,
  type SupportTierId,
} from '../gameplay/SupportInventory';
import { createStage2Fleet } from '../ships/CarrierBoss';
import type { Ship } from '../ships/Ship';
import { updateNavalWakeTime } from '../ships/ShipModels';
import { HUD } from '../ui/HUD';
import type { KeyboardInputSnapshot } from '../ui/KeyboardControls';
import type { SortieSummary } from '../ui/ResultsScreen';
import type { TouchInputSnapshot } from '../ui/TouchControls';
import type { ModeHost, ModeRuntime } from './types';

export interface SupportMenuSnapshot {
  selectedTier: SupportTierId;
  silver: number;
  gold: number;
  note: string;
}

/**
 * Aircraft combat mode extracted verbatim from Game.ts (V4 Step 3A-3).
 * Preserves FlightModel Scheme A physics, controls, camera, HUD, allied support,
 * and M1/M2/M3/Classic stage behavior with zero gameplay changes.
 */
export class AircraftMode implements ModeRuntime {
  readonly id = 'aircraft' as const;

  private readonly world: World;
  private readonly events: EventBus;
  private readonly host: ModeHost;

  private readonly player: PlayerAircraft;
  private readonly chaseCamera: AircraftCamera;
  private readonly controller = new AircraftController();
  private readonly effects: EffectsSystem;
  private readonly sfx = new AircraftSfx();
  private readonly weapons: WeaponSystem;
  private readonly flak: FlakSystem;
  private readonly fuel = new FuelSystem();
  private readonly pickups: PickupSystem;
  private readonly stage = new StageManager();
  private readonly support: AlliedSupportSystem;
  private readonly enemies: EnemyAircraft[] = [];
  private readonly ships: Ship[] = [];
  private readonly hud: HUD;
  private readonly supportHudBridge: SupportHudBridge;

  private lastLoggedSupportPhase: SupportPhase = 'IDLE';
  private prevLowFuel = false;
  private score = 0;
  private kills = 0;
  private shipsSunk = 0;
  private elapsedSec = 0;
  private outOfBounds = false;
  private graceRemaining: number = BALANCE.WORLD.boundaryGraceSec;
  private renderStatsTimer = 0;
  private seaSkimTimer = 0;
  private readonly tmpSplashPos = new THREE.Vector3();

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

  private readonly onEnemyHit = (): void => {
    this.hud.triggerHitmarker();
    this.sfx.playHitmarker();
  };
  private readonly onShipHit = (): void => {
    this.hud.triggerHitmarker();
    this.sfx.playHitmarker();
  };
  private readonly onEnemyDestroyed = (payload: EventMap['enemyDestroyed']): void => {
    this.sfx.playExplosion(1.2);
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
  };
  private readonly onShipSunk = (payload: EventMap['shipSunk']): void => {
    this.sfx.playExplosion(2.0);
    this.shipsSunk++;
    this.score += payload.score;
    this.chaseCamera.addShake(1.25);
    const prefix = payload.byAlly ? '友军击沉' : '击沉';
    this.hud.showToast(`${prefix} ${payload.shipName}！+${payload.score}`, 2.4);
    if (payload.byAlly) {
      this.support.notifyAllyKill(this.supportHudBridge);
    }
  };
  private readonly onPickupCollected = (payload: EventMap['pickupCollected']): void => {
    this.sfx.playPickup();
    this.hud.showToast(
      `补给成功：燃油 +${payload.fuelAdded} · HP +${payload.hpAdded} · 火箭 +${payload.rocketsAdded}`,
      2.0
    );
  };
  private readonly onPlayerDamaged = (payload: EventMap['playerDamaged']): void => {
    this.sfx.playPlayerDamage();
    this.hud.triggerDamageFlash();
    const shake = payload.reason === 'collision' ? 1.2 : payload.reason === 'flak' ? 0.72 : 0.4;
    this.chaseCamera.addShake(shake);
    if (payload.reason === 'collision') {
      this.hud.showToast(`发生碰撞！-${payload.damage} HP`, 1.4);
    } else if (payload.reason === 'flak') {
      this.hud.showToast(`防空破片命中！-${payload.damage} HP`, 1.2);
    }
  };

  constructor(
    container: HTMLElement,
    world: World,
    events: EventBus,
    host: ModeHost,
    initialAircraft: PlayerAircraftId = 'f4f'
  ) {
    this.world = world;
    this.events = events;
    this.host = host;

    this.world.setMap(this.stage.mapId);
    this.player = new PlayerAircraft(this.world.scene, initialAircraft);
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
    this.syncTitleBackdrop();

    this.hud = new HUD(
      container,
      host.onTogglePause,
      host.onToggleFullscreen,
      () => {
        const nextMuted = !this.sfx.isMuted();
        this.sfx.setMuted(nextMuted);
        this.host.onSoundMutedChange?.(nextMuted);
        return nextMuted;
      }
    );

    this.supportHudBridge = {
      showToast: (text, duration) => this.hud.showToast(text, duration),
      triggerSupportGoldenGlow: (durationSec) => this.hud.triggerSupportGoldenGlow(durationSec),
      showRadioSubtitle: (callsign, text, durationSec) => this.hud.showRadioSubtitle(callsign, text, durationSec),
      pulseSupportDenied: () => this.hud.touchControls.pulseSupportDenied(),
    };

    this.events.on('enemyHit', this.onEnemyHit);
    this.events.on('shipHit', this.onShipHit);
    this.events.on('enemyDestroyed', this.onEnemyDestroyed);
    this.events.on('shipSunk', this.onShipSunk);
    this.events.on('pickupCollected', this.onPickupCollected);
    this.events.on('playerDamaged', this.onPlayerDamaged);
  }

  get camera(): THREE.PerspectiveCamera {
    return this.chaseCamera.camera;
  }

  /** Live aircraft swap (called from the Settings modal while on the title screen). */
  selectAircraft(id: PlayerAircraftId): void {
    this.player.setVariant(this.world.scene, id);
    this.weapons.reset();
    this.chaseCamera.snapToTarget(this.player);
  }

  getSelectedAircraftId(): PlayerAircraftId {
    return this.player.aircraftId;
  }

  getSelectedMaxHp(): number {
    return this.player.maxHp;
  }

  get mapId(): MapId {
    return this.stage.mapId;
  }

  getSupportMenuSnapshot(): SupportMenuSnapshot {
    return {
      selectedTier: this.support.inventory.selectedTier,
      silver: this.support.inventory.getStock('silver'),
      gold: this.support.inventory.getStock('gold'),
      note: '',
    };
  }

  selectSupportTier(tier: SupportTierId): SupportMenuSnapshot {
    this.support.inventory.setSelectedTier(tier);
    const silver = this.support.inventory.getStock('silver');
    const gold = this.support.inventory.getStock('gold');
    const cfg = BALANCE.SUPPORT.TIERS[tier];
    const note =
      tier === 'free'
        ? '已选择：免费僚机（2 架 / 90s 冷却 / 不消耗道具）'
        : `已选择：${cfg.name}（${cfg.totalPlanes} 架 / ${cfg.cooldownSec}s 冷却 / 当前 ×${this.support.inventory.getStock(tier)}）`;
    return { selectedTier: tier, silver, gold, note };
  }

  async simulateSupportPurchase(): Promise<SupportMenuSnapshot> {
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
    return {
      selectedTier: this.support.inventory.selectedTier,
      silver: this.support.inventory.getStock('silver'),
      gold: this.support.inventory.getStock('gold'),
      note,
    };
  }

  setHudVisible(visible: boolean): void {
    this.hud.setVisible(visible);
    this.sfx.setActive(visible);
  }

  setPaused(paused: boolean): void {
    this.sfx.setActive(!paused);
  }

  setSoundMuted(muted: boolean): void {
    this.sfx.setMuted(muted);
    this.hud.setMuted(muted);
  }

  showToast(text: string, durationSec?: number): void {
    this.hud.showToast(text, durationSec);
  }

  resize(width: number, height: number): void {
    this.chaseCamera.resize(width, height);
  }

  applyQuality(preset: QualityPreset): void {
    this.effects.setParticleScale(preset.particleRatio);
  }

  onMapChanged(mapId: MapId): void {
    this.stage.setMapId(mapId);
    this.world.setMap(mapId);
    this.player.reset(this.stage.spawnPosition, this.stage.spawnYaw);
    this.chaseCamera.snapToTarget(this.player);
    this.syncTitleBackdrop();
  }

  syncTitleBackdrop(): void {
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
    } else if (this.stage.mapId === 'iwo_jima') {
      for (let i = 0; i < this.ships.length; i++) this.ships[i].deactivate();
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].deactivate();
      if (this.enemies[0]) this.enemies[0].spawnAt(-380, 185, 360, Math.PI + 0.28, -35, 35, 620);
      if (this.enemies[1]) this.enemies[1].spawnAt(340, 195, 280, Math.PI - 0.32, -35, 35, 620);
      if (this.enemies[2]) this.enemies[2].spawnAt(-180, 225, -240, Math.PI + 0.14, 120, -180, 650);
      if (this.enemies[3]) this.enemies[3].spawnAt(420, 210, -340, Math.PI - 0.22, 120, -180, 650);
    } else if (this.stage.mapId === 'okinawa') {
      for (let i = 0; i < this.ships.length; i++) this.ships[i].deactivate();
      for (let i = 0; i < this.enemies.length; i++) this.enemies[i].deactivate();
      if (this.enemies[0]) this.enemies[0].spawnAt(-760, 175, 420, Math.PI + 0.45, -340, 225, 680);
      if (this.enemies[1]) this.enemies[1].spawnAt(-480, 185, 195, Math.PI + 0.35, -340, 225, 680);
      if (this.enemies[2]) this.enemies[2].spawnAt(-240, 210, -180, Math.PI + 0.55, -240, -245, 720);
      if (this.enemies[3]) this.enemies[3].spawnAt(185, 195, -260, Math.PI - 0.25, -240, -245, 720);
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

  clearInputs(): void {
    this.hud.touchControls.reset();
    this.hud.radar.reset();
    this.controller.reset();
  }

  resetForSortie(applyDebugHp = false): void {
    this.clearInputs();
    this.world.reset();
    this.player.reset(this.stage.spawnPosition, this.stage.spawnYaw);
    this.effects.reset();
    this.weapons.reset();
    this.flak.reset();
    this.fuel.reset();
    this.pickups.reset();
    this.support.reset();
    this.lastLoggedSupportPhase = 'IDLE';
    this.prevLowFuel = false;
    this.sfx.setActive(false);
    this.hud.reset();
    this.stage.startSortie(this.enemies, this.ships, this.supportHudBridge, this.pickups);
    this.score = 0;
    this.kills = 0;
    this.shipsSunk = 0;
    this.elapsedSec = 0;
    this.outOfBounds = false;
    this.graceRemaining = BALANCE.WORLD.boundaryGraceSec;
    this.chaseCamera.snapToTarget(this.player);

    if (applyDebugHp) {
      const dbgHp = Number(new URLSearchParams(window.location.search).get('debugHp'));
      if (Number.isFinite(dbgHp) && dbgHp > 0 && dbgHp < this.player.maxHp) {
        this.player.hp = Math.max(5, Math.min(this.player.maxHp, dbgHp));
      }
    }
  }

  tickTitle(dt: number): void {
    this.player.rig.propeller.rotation.z += 28 * dt;
    this.world.ocean.update(dt, this.player.flight.position);
    updateNavalWakeTime(this.world.ocean.elapsedTime, this.world.sky.fogColor);
    this.world.sky.update(this.player.flight.position, dt, this.chaseCamera.camera.position);
  }

  tickPlaying(dt: number, kbSnap: KeyboardInputSnapshot): boolean {
    this.hud.touchControls.getState(this.touchSnap);
    const touchLook = this.hud.radar.getTouchLookMode();
    const supportHeld = kbSnap.support || this.touchSnap.support;

    // Support hold/cooldown/slow-mo timers run on unscaled dt for responsive input & exact 0.5s slow-mo
    this.support.updateInputAndTimers(dt, supportHeld, this.player, this.supportHudBridge);
    const simDt = dt * this.support.getTimeScale();

    this.elapsedSec += simDt;

    this.controller.setKeyboardState(
      kbSnap.pitch,
      kbSnap.turn,
      kbSnap.boost,
      kbSnap.fire,
      kbSnap.rocket,
      kbSnap.lookMode,
      kbSnap.levelOff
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
    const lowFuel = this.fuel.isLow;
    if (lowFuel && !this.prevLowFuel) this.sfx.playLowFuelAlert();
    this.prevLowFuel = lowFuel;
    if (fuelFailed && this.player.alive) {
      this.effects.spawnExplosion(this.player.flight.position, 1.4);
      this.host.onFinishSortie(false, 'fuel');
      return false;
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
    const speedRatio01 = Math.max(
      0,
      Math.min(1, (this.player.flight.speed - BALANCE.PLAYER.minSpeed) / (BALANCE.PLAYER.boostSpeed - BALANCE.PLAYER.minSpeed))
    );
    this.sfx.updateEngine(speedRatio01, this.controlState.boost, this.fuel.inEmergency);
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
            this.host.onFinishSortie(false, 'hp');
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
      },
      (x, z) => this.world.getTerrainHeightAt(x, z)
    );

    // Weapons (machine gun + unguided rockets) & instanced VFX
    const prevShotsFired = this.weapons.damage.shotsFired;
    const prevRocketAmmo = this.weapons.rocketLauncher.ammo;
    const prevOverheated = this.weapons.machineGun.overheated;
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
      openWaterCheck,
      AIRCRAFT_PRESETS[this.player.aircraftId].mgOverheatTimeMul
    );
    const rocketFired = this.weapons.rocketLauncher.ammo < prevRocketAmmo;
    if (rocketFired) this.sfx.playRocketFire();
    if (this.weapons.damage.shotsFired > prevShotsFired + (rocketFired ? 1 : 0)) {
      this.sfx.playMGFire();
    }
    if (!prevOverheated && this.weapons.machineGun.overheated) this.sfx.playOverheat();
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
    if (stageOutcome === 'victory' && this.host.isPlaying()) {
      this.host.onFinishSortie(true, 'cleared');
      return false;
    }
    if (!this.host.isPlaying()) return false;

    // Camera (supports temporary Look Left/Right/Back without altering heading)
    this.chaseCamera.setLookMode(this.controlState.lookMode);
    this.chaseCamera.update(simDt, this.player);

    // Update HUD overlays & radar (unscaled dt keeps UI flashes/subtitles/timers crisp)
    const selectedSupTier = this.support.inventory.selectedTier;
    const selectedSupCfg = BALANCE.SUPPORT.TIERS[selectedSupTier];
    const activeSupCfg = this.support.activeTier ? BALANCE.SUPPORT.TIERS[this.support.activeTier] : selectedSupCfg;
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
      totalEnemies: this.stage.currentWaveEnemies,
      aliveShips: this.getAliveShipCount(),
      totalShips: this.stage.currentWaveShips,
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

    const phaseChanged = this.support.phase !== this.lastLoggedSupportPhase;
    this.renderStatsTimer += dt;
    if (phaseChanged || this.renderStatsTimer >= 0.15) {
      this.lastLoggedSupportPhase = this.support.phase;
      this.renderStatsTimer = 0;
      return true;
    }
    return false;
  }

  getSortieSummary(victory: boolean, reason?: SortieSummary['reason']): SortieSummary {
    const accuracyPct = this.weapons.damage.accuracyPct;
    const { record, isNewRecord } = recordAircraftSortie(
      this.stage.mapId,
      this.stage.waveIndex,
      this.score,
      accuracyPct,
      victory
    );
    return {
      victory,
      reason,
      mapId: this.stage.mapId,
      kills: this.kills,
      totalEnemies: this.stage.totalSortieEnemies,
      shipsSunk: this.shipsSunk,
      totalShips: this.stage.totalSortieShips,
      accuracyPct,
      elapsedSec: this.elapsedSec,
      score: this.score,
      bestScore: record.bestScore,
      isNewRecord,
    };
  }

  getRenderStatsExtras(): Record<string, unknown> {
    return {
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
    };
  }

  getDebugState(): Record<string, unknown> {
    const f = this.player.flight;
    return {
      aircraftId: this.player.aircraftId,
      maxHp: this.player.maxHp,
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
        maxHp: this.player.maxHp,
        aircraftId: this.player.aircraftId,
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
    };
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

  dispose(): void {
    this.events.off('enemyHit', this.onEnemyHit);
    this.events.off('shipHit', this.onShipHit);
    this.events.off('enemyDestroyed', this.onEnemyDestroyed);
    this.events.off('shipSunk', this.onShipSunk);
    this.events.off('pickupCollected', this.onPickupCollected);
    this.events.off('playerDamaged', this.onPlayerDamaged);

    this.hud.dispose();
    this.sfx.dispose();
    this.support.dispose();
    this.weapons.dispose();
    this.flak.dispose();
    this.pickups.dispose();
    this.effects.dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    for (const s of this.ships) s.dispose(this.world.scene);
    this.player.dispose(this.world.scene);
  }
}
