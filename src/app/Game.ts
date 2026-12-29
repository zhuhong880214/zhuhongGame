import * as THREE from 'three';
import type { MapId } from '../config/maps';
import { EventBus, type EventMap } from '../core/EventBus';
import { requestFullscreenLandscape, toggleFullscreen } from '../core/Fullscreen';
import { QualityManager, type QualityTier } from '../core/QualityManager';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { AircraftMode } from '../modes/AircraftMode';
import type { ModeRuntime } from '../modes/types';
import { World } from '../world/World';
import { KeyboardControls, type KeyboardInputSnapshot } from '../ui/KeyboardControls';
import { Menus } from '../ui/Menus';
import { ResultsScreen, type SortieSummary } from '../ui/ResultsScreen';
import { GameLoop } from './GameLoop';
import type { GameState } from './GameState';

interface GameDebugSnapshot {
  state: GameState;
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
  [key: string]: unknown;
}

declare global {
  interface Window {
    __GAME_DEBUG__?: () => GameDebugSnapshot;
  }
}

/**
 * Lightweight host shell owning WebGLRenderer, World, GameLoop, GameState,
 * outer Menus/ResultsScreen UI, fullscreen/orientation handling, and the active ModeRuntime.
 */
export class Game {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly events = new EventBus();
  private readonly quality = new QualityManager();
  private readonly world: World;
  private readonly aircraftMode: AircraftMode;
  private readonly activeMode: ModeRuntime;
  private readonly menus: Menus;
  private readonly results: ResultsScreen;
  private readonly keyboard: KeyboardControls;
  private readonly portraitOverlay: HTMLElement;
  private readonly loop: GameLoop;

  private state: GameState = 'TITLE';
  private stateBeforePortrait: GameState = 'TITLE';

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

  private readonly handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.syncRendererResolution(w, h);
    this.activeMode.resize(w, h);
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

  private readonly onSortieEnd = (payload: EventMap['sortieEnd']): void => {
    if (this.state === 'PLAYING') {
      this.finishSortie(payload.victory, payload.reason);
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

    this.aircraftMode = new AircraftMode(this.container, this.world, this.events, {
      isPlaying: () => this.state === 'PLAYING',
      onTogglePause: () => {
        if (this.state === 'PLAYING') this.pauseGame();
        else if (this.state === 'PAUSED') this.resumeGame();
      },
      onToggleFullscreen: () => {
        void this.handleToggleFullscreen();
      },
      onFinishSortie: (victory, reason) => this.finishSortie(victory, reason),
    });
    this.activeMode = this.aircraftMode;

    const initSupport = this.aircraftMode.getSupportMenuSnapshot();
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
      initSupport.selectedTier,
      initSupport.silver,
      initSupport.gold,
      this.activeMode.mapId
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

    this.events.on('sortieEnd', this.onSortieEnd);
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
    this.activeMode.applyQuality(p);
    this.menus.setQuality(p.tier, p.hint);
    this.writeRenderStats();
  }

  private selectQualityTier(tier: QualityTier): void {
    this.quality.setTier(tier, true);
    this.applyQualityPreset();
    if (this.state === 'PAUSED' || this.state === 'PLAYING') {
      this.activeMode.showToast(`已切换画质：${this.quality.preset.label}（${this.quality.preset.hint}）`, 1.6);
    }
  }

  private selectMap(mapId: MapId): void {
    this.activeMode.onMapChanged(mapId);
    this.menus.setMapState(mapId);
    this.writeRenderStats();
  }

  private selectSupportTier(tier: SupportTierId): void {
    const snap = this.aircraftMode.selectSupportTier(tier);
    this.menus.setSupportState(snap.selectedTier, snap.silver, snap.gold, snap.note);
    this.writeRenderStats();
  }

  private async handleSimulatedSupportPurchase(): Promise<void> {
    const snap = await this.aircraftMode.simulateSupportPurchase();
    this.menus.setSupportState(snap.selectedTier, snap.silver, snap.gold, snap.note);
    this.writeRenderStats();
  }

  private writeRenderStats(): void {
    const info = this.renderer.info;
    this.renderer.domElement.dataset.renderStats = JSON.stringify({
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      ...this.activeMode.getRenderStatsExtras(),
      quality: {
        tier: this.quality.tier,
        renderScale: Number(this.quality.dynamicRenderScale.toFixed(2)),
        pixelRatio: this.quality.getEffectivePixelRatio(),
        fps: Math.round(this.quality.currentFps),
      },
    });
  }

  private async handleStartFullscreen(): Promise<void> {
    const res = await requestFullscreenLandscape();
    this.startNewSortie();
    if (res === 'unsupported') {
      this.menus.showFullscreenHint();
      this.activeMode.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.4);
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
        this.activeMode.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.2);
      }
    }
    if (this.state === 'PLAYING') {
      this.focusCanvas();
    }
  }

  private startNewSortie(): void {
    this.activeMode.resetForSortie(true);
    this.menus.hideAll();
    this.results.hide();
    this.activeMode.setHudVisible(true);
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
    this.activeMode.resetForSortie(false);
    this.activeMode.syncTitleBackdrop();
    this.activeMode.setHudVisible(false);
    this.results.hide();
    const sup = this.aircraftMode.getSupportMenuSnapshot();
    this.menus.setSupportState(sup.selectedTier, sup.silver, sup.gold);
    this.menus.setMapState(this.activeMode.mapId);
    this.menus.showTitle();
    this.setState('TITLE');
    this.checkOrientation();
  }

  private finishSortie(victory: boolean, reason?: SortieSummary['reason']): void {
    this.clearAllInputs();
    this.setState(victory ? 'VICTORY' : 'DEFEAT');
    this.keyboard.setEnabled(false);
    this.activeMode.setHudVisible(false);
    this.results.show(this.activeMode.getSortieSummary(victory, reason));
  }

  private setState(next: GameState): void {
    this.state = next;
    this.keyboard.setEnabled(next === 'PLAYING');
  }

  private clearAllInputs(): void {
    this.keyboard.clear();
    this.activeMode.clearInputs();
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

  private tick(dt: number, rawDt: number): void {
    if (this.state === 'TITLE') {
      this.quality.update(rawDt, false);
      this.activeMode.tickTitle(dt);
      this.renderer.render(this.world.scene, this.activeMode.camera);
      return;
    }

    if (this.state !== 'PLAYING') {
      this.quality.update(rawDt, false);
      this.renderer.render(this.world.scene, this.activeMode.camera);
      return;
    }

    if (this.quality.update(rawDt, true)) {
      this.syncRendererResolution(window.innerWidth, window.innerHeight);
    }

    this.keyboard.getState(this.kbSnap);
    const shouldWriteStats = this.activeMode.tickPlaying(dt, this.kbSnap);
    if (this.state !== 'PLAYING') return;

    this.renderer.render(this.world.scene, this.activeMode.camera);
    if (shouldWriteStats) {
      this.writeRenderStats();
    }
  }

  private getDebugSnapshot(): GameDebugSnapshot {
    const info = this.renderer.info;
    return {
      state: this.state,
      ...this.activeMode.getDebugState(),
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
    this.events.off('sortieEnd', this.onSortieEnd);
    delete window.__GAME_DEBUG__;

    this.keyboard.dispose();
    this.menus.dispose();
    this.results.dispose();
    this.portraitOverlay.remove();
    this.activeMode.dispose();
    this.world.dispose();
    this.renderer.dispose();
    this.events.clear();
  }
}
