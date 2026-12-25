import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { EventBus } from '../core/EventBus';
import { requestFullscreenLandscape, toggleFullscreen } from '../core/Fullscreen';
import { QualityManager, type QualityTier } from '../core/QualityManager';
import { World } from '../world/World';
import { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { AircraftCamera, type CameraLookMode } from '../aircraft/AircraftCamera';
import { AircraftController, type PlayerControlState } from '../aircraft/AircraftController';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { FlakSystem } from '../combat/FlakSystem';
import { WeaponSystem } from '../combat/WeaponSystem';
import { FuelSystem } from '../gameplay/FuelSystem';
import { PickupSystem } from '../gameplay/PickupSystem';
import { createStage2Fleet } from '../ships/CarrierBoss';
import type { Ship } from '../ships/Ship';
import { updateNavalWakeTime } from '../ships/ShipModels';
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
  private readonly enemies: EnemyAircraft[] = [];
  private readonly ships: Ship[] = [];
  private readonly hud: HUD;
  private readonly menus: Menus;
  private readonly results: ResultsScreen;
  private readonly keyboard: KeyboardControls;
  private readonly portraitOverlay: HTMLElement;
  private readonly loop: GameLoop;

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
    boost: false,
    fire: false,
    rocket: false,
    lookMode: 'front',
  };
  private readonly touchSnap: TouchInputSnapshot = {
    pitch: 0,
    turn: 0,
    boost: false,
    fire: false,
    rocket: false,
  };
  private readonly controlState: PlayerControlState = {
    pitch: 0,
    turn: 0,
    boost: false,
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
    this.player = new PlayerAircraft(this.world.scene);
    this.chaseCamera = new AircraftCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.chaseCamera.snapToTarget(this.player);

    this.effects = new EffectsSystem(this.world.scene, this.world.lighting.sunDirection);
    this.weapons = new WeaponSystem(this.world.scene);
    this.flak = new FlakSystem(this.world.scene);
    this.pickups = new PickupSystem(this.world.scene);

    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      this.enemies.push(new EnemyAircraft(this.world.scene, `enemy-${i + 1}`, i));
    }

    // Stage 2 naval fleet (2 destroyers, 1 cruiser, 1 carrier boss)
    this.ships.push(...createStage2Fleet(this.world.scene));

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
      },
      this.quality.tier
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

  private writeRenderStats(): void {
    const info = this.renderer.info;
    this.renderer.domElement.dataset.renderStats = JSON.stringify({
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      quality: {
        tier: this.quality.tier,
        renderScale: Number(this.quality.dynamicRenderScale.toFixed(2)),
        pixelRatio: this.quality.getEffectivePixelRatio(),
        fps: Math.round(this.quality.currentFps),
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
      this.hud.showToast(`击落敌机 +${payload.score} (${this.kills}/${this.enemies.length})`, 1.8);
      this.checkVictory();
    });

    this.events.on('shipSunk', (payload) => {
      this.shipsSunk++;
      this.score += payload.score;
      this.chaseCamera.addShake(1.25);
      this.hud.showToast(`击沉 ${payload.shipName}！+${payload.score}`, 2.4);
      this.checkVictory();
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

  private checkVictory(): void {
    if (
      this.state === 'PLAYING' &&
      this.getAliveEnemyCount() === 0 &&
      this.getAliveShipCount() === 0
    ) {
      this.finishSortie(true, 'cleared');
    }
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
    this.hud.setVisible(false);
    this.results.hide();
    this.menus.showTitle();
    this.setState('TITLE');
    this.checkOrientation();
  }

  private finishSortie(victory: boolean, reason?: 'hp' | 'fuel' | 'cleared'): void {
    this.clearAllInputs();
    this.setState(victory ? 'VICTORY' : 'DEFEAT');
    this.keyboard.setEnabled(false);
    this.hud.setVisible(false);
    this.results.show({
      victory,
      reason,
      kills: this.kills,
      totalEnemies: this.enemies.length,
      shipsSunk: this.shipsSunk,
      totalShips: this.ships.length,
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
    this.player.reset();
    this.effects.reset();
    this.weapons.reset();
    this.flak.reset();
    this.fuel.reset();
    this.pickups.reset();
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].resetForIndex(i);
    }
    for (let i = 0; i < this.ships.length; i++) {
      this.ships[i].reset();
    }
    this.hud.reset();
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

    this.elapsedSec += dt;

    // Collect merged keyboard + multi-touch + radar-look inputs
    this.keyboard.getState(this.kbSnap);
    this.hud.touchControls.getState(this.touchSnap);
    const touchLook = this.hud.radar.getTouchLookMode();

    this.controller.setKeyboardState(
      this.kbSnap.pitch,
      this.kbSnap.turn,
      this.kbSnap.boost,
      this.kbSnap.fire,
      this.kbSnap.rocket,
      this.kbSnap.lookMode
    );
    this.controller.setTouchState(
      this.touchSnap.pitch,
      this.touchSnap.turn,
      this.touchSnap.boost,
      this.touchSnap.fire,
      this.touchSnap.rocket,
      touchLook
    );
    this.controller.getState(this.controlState);

    // Fuel consumption & 15s emergency glide check
    const fuelFailed = this.fuel.update(dt, this.controlState.boost && !this.fuel.inEmergency);
    if (fuelFailed && this.player.alive) {
      this.effects.spawnExplosion(this.player.flight.position, 1.4);
      this.finishSortie(false, 'fuel');
      return;
    }

    const bounds = this.world.evaluateBounds(dt, this.player.flight.position, this.player.flight.forward);
    this.outOfBounds = bounds.outOfBounds;
    this.graceRemaining = bounds.graceRemaining;

    this.player.update(
      dt,
      this.controlState,
      bounds.turnBias,
      (pos, fwd, up, right, spd, side, sev) =>
        this.effects.spawnEngineDamageSmoke(pos, fwd, up, right, spd, side, sev),
      this.fuel.inEmergency
    );
    this.world.update(dt, this.player.flight.position, this.chaseCamera.camera.position);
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
        this.seaSkimTimer -= dt;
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

    // Enemy aircraft AI
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (!enemy.alive) continue;
      enemy.update(
        dt,
        this.player.flight.position,
        this.player.alive,
        (origin, dir, vel) => this.weapons.fireEnemyBullet(origin, dir, vel),
        (pos, dark) => this.effects.spawnSmoke(pos, dark, 2.2)
      );
    }

    // Fleet ships & rotating AA turrets
    for (let i = 0; i < this.ships.length; i++) {
      this.ships[i].update(
        dt,
        this.player.flight.position,
        this.player.alive,
        (origin, dir, vel) => this.weapons.fireShipAA(origin, dir, vel),
        (pos, dark, scale) => this.effects.spawnSmoke(pos, dark, scale)
      );
    }

    // Warned Flak anti-aircraft bursts
    this.flak.update(dt, this.player, this.ships, this.effects, this.events);

    // Parachute supply pickups (25% enemy drop + 45s guaranteed drop)
    this.pickups.update(
      dt,
      this.player,
      this.fuel,
      this.weapons.rocketLauncher,
      this.events,
      (pts) => {
        this.score += pts;
      }
    );

    // Weapons (machine gun + unguided rockets) & instanced VFX
    const openWaterCheck = (x: number, z: number): boolean => this.world.isOpenWater(x, z);
    this.weapons.update(
      dt,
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
    this.effects.update(dt, this.chaseCamera.camera.position, openWaterCheck);

    // Camera (supports temporary Look Left/Right/Back without altering heading)
    this.chaseCamera.setLookMode(this.controlState.lookMode);
    this.chaseCamera.update(dt, this.player);

    // Update HUD overlays & radar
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
      totalEnemies: this.enemies.length,
      aliveShips: this.getAliveShipCount(),
      totalShips: this.ships.length,
      outOfBounds: this.outOfBounds,
      graceRemaining: this.graceRemaining,
      pitchInput: this.controlState.pitch,
      turnInput: this.controlState.turn,
      boostActive: this.controlState.boost,
      fireActive: this.controlState.fire && !this.weapons.machineGun.overheated,
      rocketActive: this.controlState.rocket && !this.weapons.rocketLauncher.reloading,
      lookMode: this.controlState.lookMode,
      timeSec: this.elapsedSec,
    });

    this.renderer.render(this.world.scene, this.chaseCamera.camera);

    this.renderStatsTimer += dt;
    if (this.renderStatsTimer >= 0.5) {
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
    this.weapons.dispose();
    this.flak.dispose();
    this.pickups.dispose();
    this.effects.dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    for (const s of this.ships) s.dispose(this.world.scene);
    this.player.dispose(this.world.scene);
    this.world.dispose();
    this.renderer.dispose();
    this.events.clear();
  }
}
