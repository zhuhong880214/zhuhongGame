import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { EventBus } from '../core/EventBus';
import { World } from '../world/World';
import { PlayerAircraft } from '../aircraft/PlayerAircraft';
import { AircraftCamera } from '../aircraft/AircraftCamera';
import { AircraftController, type PlayerControlState } from '../aircraft/AircraftController';
import { EnemyAircraft } from '../aircraft/EnemyAircraft';
import { EffectsSystem } from '../combat/EffectsSystem';
import { WeaponSystem } from '../combat/WeaponSystem';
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
  aliveEnemies: number;
  totalEnemies: number;
  elapsedSec: number;
  player: {
    hp: number;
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
    shotsFired: number;
    shotsHit: number;
    activeProjectiles: number;
    hasValidLead: boolean;
  };
  outOfBounds: boolean;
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
  private readonly world: World;
  private readonly player: PlayerAircraft;
  private readonly chaseCamera: AircraftCamera;
  private readonly controller = new AircraftController();
  private readonly effects: EffectsSystem;
  private readonly weapons: WeaponSystem;
  private readonly enemies: EnemyAircraft[] = [];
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
  private elapsedSec = 0;
  private outOfBounds = false;
  private graceRemaining: number = BALANCE.WORLD.boundaryGraceSec;

  // Pre-allocated input scratch objects (avoid per-frame allocations)
  private readonly kbSnap: KeyboardInputSnapshot = { pitch: 0, turn: 0, boost: false, fire: false };
  private readonly touchSnap: TouchInputSnapshot = { pitch: 0, turn: 0, boost: false, fire: false };
  private readonly controlState: PlayerControlState = { pitch: 0, turn: 0, boost: false, fire: false };

  private readonly handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
    this.container.appendChild(canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.world = new World();
    this.player = new PlayerAircraft(this.world.scene);
    this.chaseCamera = new AircraftCamera(window.innerWidth / Math.max(1, window.innerHeight));
    this.chaseCamera.snapToTarget(this.player);

    this.effects = new EffectsSystem(this.world.scene);
    this.weapons = new WeaponSystem(this.world.scene);

    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      this.enemies.push(new EnemyAircraft(this.world.scene, `enemy-${i + 1}`, i));
    }

    this.hud = new HUD(this.container, () => {
      if (this.state === 'PLAYING') this.pauseGame();
      else if (this.state === 'PAUSED') this.resumeGame();
    });

    this.menus = new Menus(this.container, {
      onStart: () => this.startNewSortie(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startNewSortie(),
      onReturnTitle: () => this.returnToTitle(),
    });

    this.results = new ResultsScreen(
      this.container,
      () => this.startNewSortie(),
      () => this.returnToTitle()
    );

    // Portrait lock overlay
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

    // Expose read-only debug snapshot for browser automated verification
    window.__GAME_DEBUG__ = (): GameDebugSnapshot => this.getDebugSnapshot();

    this.checkOrientation();
    this.loop = new GameLoop((dt) => this.tick(dt));
    this.loop.start();
  }

  private bindEvents(): void {
    this.events.on('enemyHit', () => {
      this.hud.triggerHitmarker();
    });

    this.events.on('enemyDestroyed', (payload) => {
      this.kills++;
      this.score += payload.score;
      this.chaseCamera.addShake(0.65);
      this.hud.showToast(`击落敌机 +${payload.score} (${this.kills}/${this.enemies.length})`, 1.8);
      if (this.getAliveEnemyCount() === 0 && this.state === 'PLAYING') {
        this.finishSortie(true);
      }
    });

    this.events.on('playerDamaged', (payload) => {
      this.hud.triggerDamageFlash();
      this.chaseCamera.addShake(payload.reason === 'collision' ? 1.2 : 0.42);
      if (payload.reason === 'collision') {
        this.hud.showToast(`发生碰撞！-${payload.damage} HP`, 1.4);
      }
    });

    this.events.on('sortieEnd', (payload) => {
      if (this.state === 'PLAYING') {
        this.finishSortie(payload.victory);
      }
    });
  }

  private startNewSortie(): void {
    this.resetSimulation();
    this.menus.hideAll();
    this.results.hide();
    this.hud.setVisible(true);
    this.setState('PLAYING');
    this.checkOrientation();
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
  }

  private returnToTitle(): void {
    this.resetSimulation();
    this.hud.setVisible(false);
    this.results.hide();
    this.menus.showTitle();
    this.setState('TITLE');
    this.checkOrientation();
  }

  private finishSortie(victory: boolean): void {
    this.clearAllInputs();
    this.setState(victory ? 'VICTORY' : 'DEFEAT');
    this.keyboard.setEnabled(false);
    this.hud.setVisible(false);
    this.results.show({
      victory,
      kills: this.kills,
      totalEnemies: this.enemies.length,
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
    this.controller.reset();
  }

  private resetSimulation(): void {
    this.clearAllInputs();
    this.world.reset();
    this.player.reset();
    this.effects.reset();
    this.weapons.reset();
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].resetForIndex(i);
    }
    this.hud.reset();
    this.score = 0;
    this.kills = 0;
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
      const restore = this.stateBeforePortrait;
      this.setState(restore);
    }
  }

  private getAliveEnemyCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].alive) count++;
    }
    return count;
  }

  private tick(dt: number): void {
    if (this.state === 'TITLE') {
      // Gentle scenic showcase orbit behind F4F while on title screen
      this.player.rig.propeller.rotation.z += 28 * dt;
      this.world.ocean.update(dt, this.player.flight.position);
      this.world.sky.update(this.player.flight.position);
      this.renderer.render(this.world.scene, this.chaseCamera.camera);
      return;
    }

    if (this.state !== 'PLAYING') {
      // Frozen simulation while paused / portrait-paused / results
      this.renderer.render(this.world.scene, this.chaseCamera.camera);
      return;
    }

    this.elapsedSec += dt;

    // Collect merged keyboard + multi-touch inputs
    this.keyboard.getState(this.kbSnap);
    this.hud.touchControls.getState(this.touchSnap);
    this.controller.setKeyboardState(
      this.kbSnap.pitch,
      this.kbSnap.turn,
      this.kbSnap.boost,
      this.kbSnap.fire
    );
    this.controller.setTouchState(
      this.touchSnap.pitch,
      this.touchSnap.turn,
      this.touchSnap.boost,
      this.touchSnap.fire
    );
    this.controller.getState(this.controlState);

    // Evaluate battlefield boundary return steer
    const bounds = this.world.evaluateBounds(dt, this.player.flight.position, this.player.flight.forward);
    this.outOfBounds = bounds.outOfBounds;
    this.graceRemaining = bounds.graceRemaining;

    // Update player flight model & world
    this.player.update(dt, this.controlState, bounds.turnBias, (pos, dark) => {
      this.effects.spawnSmoke(pos, dark, 1.8);
    });
    this.world.update(dt, this.player.flight.position);

    // Ocean & island collision checks with bounce & cooldown
    if (this.player.alive) {
      const seaHit = this.player.flight.position.y <= BALANCE.PLAYER.seaCollisionAltitude;
      const islandHit = this.world.checkIslandCollision(
        this.player.flight.position,
        BALANCE.PLAYER.hitRadius
      );
      if (seaHit || islandHit) {
        const applied = this.player.applyDamage(BALANCE.PLAYER.collisionDamage, true);
        if (applied) {
          this.effects.spawnExplosion(this.player.flight.position, 0.85);
          this.events.emit('playerDamaged', {
            damage: BALANCE.PLAYER.collisionDamage,
            remainingHp: this.player.hp,
            reason: 'collision',
          });
          if (!this.player.alive) {
            this.effects.spawnExplosion(this.player.flight.position, 1.6);
            this.finishSortie(false);
          }
        }
      }
    }

    // Update enemy aircraft FSM AI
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

    // Update weapons, swept collision detection & effects
    this.weapons.update(
      dt,
      this.controlState.fire,
      this.player,
      this.enemies,
      this.effects,
      this.events
    );
    this.effects.update(dt);

    // Camera follows smoothly after physics update
    this.chaseCamera.update(dt, this.player);

    // Update HUD overlays
    this.hud.update(dt, {
      player: this.player,
      enemies: this.enemies,
      camera: this.chaseCamera.camera,
      weapons: this.weapons,
      score: this.score,
      aliveCount: this.getAliveEnemyCount(),
      totalEnemies: this.enemies.length,
      outOfBounds: this.outOfBounds,
      graceRemaining: this.graceRemaining,
      pitchInput: this.controlState.pitch,
      turnInput: this.controlState.turn,
      boostActive: this.controlState.boost,
      fireActive: this.controlState.fire && !this.weapons.machineGun.overheated,
    });

    this.renderer.render(this.world.scene, this.chaseCamera.camera);
  }

  private getDebugSnapshot(): GameDebugSnapshot {
    const f = this.player.flight;
    return {
      state: this.state,
      score: this.score,
      kills: this.kills,
      aliveEnemies: this.getAliveEnemyCount(),
      totalEnemies: this.enemies.length,
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      player: {
        hp: this.player.hp,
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
        shotsFired: this.weapons.damage.shotsFired,
        shotsHit: this.weapons.damage.shotsHit,
        activeProjectiles: this.weapons.activeProjectileCount,
        hasValidLead: this.weapons.hasValidLead,
      },
      outOfBounds: this.outOfBounds,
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
    this.effects.dispose();
    for (const e of this.enemies) e.dispose(this.world.scene);
    this.player.dispose(this.world.scene);
    this.world.dispose();
    this.renderer.dispose();
    this.events.clear();
  }
}
