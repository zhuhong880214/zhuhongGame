import * as THREE from 'three';
import { MenuBgm } from '../audio/MenuBgm';
import { setRadioSfxMuted } from '../audio/RadioSfx';
import {
  AIRCRAFT_PRESETS,
  loadSelectedAircraft,
  saveSelectedAircraft,
  type PlayerAircraftId,
} from '../config/aircraft';
import type { GameMode, MapId } from '../config/maps';
import { disposeSharedZeroAssets } from '../core/AssetManager';
import { EventBus, type EventMap } from '../core/EventBus';
import { requestFullscreenLandscape, toggleFullscreen } from '../core/Fullscreen';
import { QualityManager, type QualityTier } from '../core/QualityManager';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { AircraftMode } from '../modes/AircraftMode';
import { CoastalDefenseMode } from '../modes/CoastalDefenseMode';
// Note: DestroyerMode is intentionally paused from the active UI menu (files preserved in src/modes/DestroyerMode.ts)
import type { ModeHost, ModeRuntime } from '../modes/types';
import { disposeSharedNavalAssets } from '../ships/ShipModels';
import { World } from '../world/World';
import { KeyboardControls, type KeyboardInputSnapshot } from '../ui/KeyboardControls';
import { Menus } from '../ui/Menus';
import { ResultsScreen, type SortieSummary } from '../ui/ResultsScreen';
import { TitleStage } from '../ui/TitleStage';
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

function loadInitialMode(): GameMode {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'coastal_aa') return 'coastal_aa';
    if (q === 'beach_defense') return 'beach_defense';
  } catch {
    // Ignore restricted URL access
  }
  return 'aircraft';
}

/**
 * Lightweight host shell owning WebGLRenderer, World, TitleStage, GameLoop, GameState,
 * outer Menus/ResultsScreen UI, fullscreen/orientation handling, and the active ModeRuntime.
 */
export class Game {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer | null = null;
  private readonly events = new EventBus();
  private readonly quality = new QualityManager();
  private readonly menuBgm = new MenuBgm();
  private readonly world: World | null = null;
  private readonly titleStage: TitleStage | null = null;
  private readonly modeHost: ModeHost;
  private aircraftMode: AircraftMode | null = null;
  private activeMode: ModeRuntime | null = null;
  private readonly menus: Menus;
  private readonly results: ResultsScreen;
  private readonly keyboard: KeyboardControls;
  private readonly portraitOverlay: HTMLElement;
  private readonly loop: GameLoop;

  private state: GameState = 'TITLE';
  private stateBeforePortrait: GameState = 'TITLE';
  private pendingMode: GameMode;
  private pendingMapId: MapId = 'pearl_harbor';
  private soundMuted: boolean;
  private selectedAircraft: PlayerAircraftId = 'f4f';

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
    this.activeMode?.resize(w, h);
    this.titleStage?.resize(w, h);
    this.checkOrientation();
  };

  private readonly handleVisibilityChange = (): void => {
    this.menuBgm.setPageHidden(document.hidden);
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

  private readonly handleTitlePointerDown = (e: PointerEvent): void => {
    if (this.state !== 'TITLE' || !this.titleStage || this.menus.isModalOpen()) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, .start-actions, .start-bottom, .overlay, .hotspot-label')) {
      return;
    }
    const picked = this.titleStage.pickModeAtClientPos(e.clientX, e.clientY);
    if (picked) {
      this.switchMode(picked);
    }
  };

  private readonly onSortieEnd = (payload: EventMap['sortieEnd']): void => {
    if (this.state === 'PLAYING') {
      this.finishSortie(payload.victory, payload.reason);
    }
  };

  constructor(container: HTMLElement) {
    this.container = container;
    this.soundMuted = this.menuBgm.isMuted();
    this.selectedAircraft = loadSelectedAircraft();
    setRadioSfxMuted(this.soundMuted);

    const canvas = document.createElement('canvas');
    canvas.id = 'game-canvas';
    canvas.tabIndex = -1;
    this.container.appendChild(canvas);

    this.modeHost = {
      isPlaying: () => this.state === 'PLAYING',
      onTogglePause: () => {
        if (this.state === 'PLAYING') this.pauseGame();
        else if (this.state === 'PAUSED') this.resumeGame();
      },
      onToggleFullscreen: () => {
        void this.handleToggleFullscreen();
      },
      onFinishSortie: (victory, reason) => this.finishSortie(victory, reason),
      onSoundMutedChange: (muted) => this.applySoundMuted(muted),
    };

    const initialMode = loadInitialMode();
    this.pendingMode = initialMode;

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance',
      });
      this.renderer = renderer;
      this.syncRendererResolution(window.innerWidth, window.innerHeight);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;

      this.world = new World(this.renderer);
      this.activeMode = this.createMode(initialMode);
      this.activeMode.setSoundMuted?.(this.soundMuted);
      this.pendingMapId = this.activeMode.mapId;
      this.titleStage = new TitleStage(this.world, this.pendingMapId, initialMode, this.selectedAircraft);
      this.titleStage.setLowQuality(this.quality.tier === 'low');
      this.titleStage.setActive(true);
    } catch {
      // Graceful non-blank fallback when WebGL is unavailable
      this.renderer = null;
      this.world = null;
      this.activeMode = null;
      this.titleStage = null;
    }

    const initSupport = this.aircraftMode?.getSupportMenuSnapshot() ?? {
      selectedTier: 'free' as SupportTierId,
      silver: 0,
      gold: 0,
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
        onSelectMode: (mode) => this.switchMode(mode),
        onSelectAircraft: (id) => this.selectAircraft(id),
        onToggleSound: () => this.toggleSound(),
      },
      this.quality.tier,
      initSupport.selectedTier,
      initSupport.silver,
      initSupport.gold,
      this.pendingMapId,
      initialMode,
      this.soundMuted,
      this.selectedAircraft
    );
    if (!this.renderer) {
      this.menus.enableWebGLFallback();
    }
    this.menus.setModeState(initialMode, this.pendingMapId);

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
    window.addEventListener('pointerdown', this.handleTitlePointerDown);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('blur', this.handleWindowBlur);

    window.__GAME_DEBUG__ = (): GameDebugSnapshot => this.getDebugSnapshot();

    this.menuBgm.setPageHidden(document.hidden);
    this.menuBgm.enterTitle();
    this.checkOrientation();
    this.loop = new GameLoop((dt, rawDt) => this.tick(dt, rawDt));
    this.loop.start();
  }

  private applySoundMuted(muted: boolean): void {
    this.soundMuted = muted;
    this.menuBgm.setMuted(muted);
    setRadioSfxMuted(muted);
    this.activeMode?.setSoundMuted?.(muted);
    this.menus.setSoundMuted(muted);
  }

  private toggleSound(): boolean {
    const next = !this.soundMuted;
    this.applySoundMuted(next);
    return next;
  }

  /** Persist + live-apply the selected fighter (title rig, gameplay rig, flight stats, HUD). */
  private selectAircraft(id: PlayerAircraftId): void {
    if (!(id in AIRCRAFT_PRESETS)) return;
    saveSelectedAircraft(id);
    this.selectedAircraft = id;
    this.titleStage?.setAircraftVariant(id);
    this.aircraftMode?.selectAircraft(id);
    this.menus.setAircraftState(id);
  }

  private createMode(mode: GameMode): ModeRuntime {
    if (!this.world) {
      throw new Error('Cannot create gameplay mode without WebGL world');
    }
    let created: ModeRuntime;
    if (mode === 'coastal_aa') {
      this.aircraftMode = null;
      created = new CoastalDefenseMode(this.container, this.world, this.modeHost, 'aa');
    } else if (mode === 'beach_defense') {
      this.aircraftMode = null;
      created = new CoastalDefenseMode(this.container, this.world, this.modeHost, 'beach');
    } else {
      const air = new AircraftMode(this.container, this.world, this.events, this.modeHost, this.selectedAircraft);
      this.aircraftMode = air;
      created = air;
    }
    created.setSoundMuted?.(this.soundMuted);
    return created;
  }

  private switchMode(mode: GameMode): void {
    this.pendingMode = mode;
    this.titleStage?.setSelectedMode(mode, false);
    if (!this.world || !this.activeMode) {
      this.menus.setModeState(mode, this.pendingMapId);
      return;
    }
    if (this.activeMode.id === mode) {
      this.menus.setModeState(mode, this.activeMode.mapId);
      return;
    }
    this.clearAllInputs();
    this.activeMode.dispose();
    this.world.reset();
    this.activeMode = this.createMode(mode);
    this.activeMode.applyQuality(this.quality.preset);
    this.activeMode.resize(window.innerWidth, window.innerHeight);
    if (this.aircraftMode) {
      const sup = this.aircraftMode.getSupportMenuSnapshot();
      this.menus.setSupportState(sup.selectedTier, sup.silver, sup.gold);
    }
    this.pendingMapId = this.activeMode.mapId;
    this.titleStage?.setMap(this.pendingMapId);
    this.menus.setModeState(mode, this.pendingMapId);
    this.writeRenderStats();
  }

  private syncRendererResolution(w: number, h: number): void {
    if (!this.renderer) return;
    const pr = this.quality.getEffectivePixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.quality.markApplied(pr);
  }

  private applyQualityPreset(): void {
    const p = this.quality.preset;
    this.syncRendererResolution(window.innerWidth, window.innerHeight);
    this.world?.applyQuality(p);
    this.activeMode?.applyQuality(p);
    this.titleStage?.setLowQuality(p.tier === 'low');
    this.menus.setQuality(p.tier, p.hint);
    this.writeRenderStats();
  }

  private selectQualityTier(tier: QualityTier): void {
    this.quality.setTier(tier, true);
    this.applyQualityPreset();
    if (this.state === 'PAUSED' || this.state === 'PLAYING') {
      this.activeMode?.showToast(`已切换画质：${this.quality.preset.label}（${this.quality.preset.hint}）`, 1.6);
    }
  }

  private selectMap(mapId: MapId): void {
    this.pendingMapId = mapId;
    this.activeMode?.onMapChanged(mapId);
    this.titleStage?.setMap(mapId);
    this.menus.setMapState(mapId);
    this.writeRenderStats();
  }

  private selectSupportTier(tier: SupportTierId): void {
    if (!this.aircraftMode) return;
    const snap = this.aircraftMode.selectSupportTier(tier);
    this.menus.setSupportState(snap.selectedTier, snap.silver, snap.gold, snap.note);
    this.writeRenderStats();
  }

  private async handleSimulatedSupportPurchase(): Promise<void> {
    if (!this.aircraftMode) return;
    const snap = await this.aircraftMode.simulateSupportPurchase();
    this.menus.setSupportState(snap.selectedTier, snap.silver, snap.gold, snap.note);
    this.writeRenderStats();
  }

  private writeRenderStats(): void {
    if (!this.renderer || !this.activeMode) return;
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
      this.activeMode?.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.4);
    }
  }

  private focusCanvas(): void {
    if (!this.renderer) return;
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
        this.activeMode?.showToast('iPhone Safari 请用分享→「添加到主屏幕」实现真全屏', 3.2);
      }
    }
    if (this.state === 'PLAYING') {
      this.focusCanvas();
    }
  }

  private startNewSortie(): void {
    if (!this.activeMode) return;
    this.menuBgm.leaveTitle();
    this.titleStage?.setActive(false);
    this.activeMode.resetForSortie(true);
    this.menus.hideAll();
    this.results.hide();
    this.activeMode.setHudVisible(true);
    this.setState('PLAYING');
    this.checkOrientation();
    this.focusCanvas();
  }

  private pauseGame(): void {
    if (this.state !== 'PLAYING' || !this.activeMode) return;
    this.clearAllInputs();
    this.activeMode.setPaused?.(true);
    this.setState('PAUSED');
    this.menus.showPause();
  }

  private resumeGame(): void {
    if (this.state !== 'PAUSED' || !this.activeMode) return;
    this.menus.hideAll();
    this.clearAllInputs();
    this.activeMode.setPaused?.(false);
    this.setState('PLAYING');
    this.checkOrientation();
    this.focusCanvas();
  }

  private returnToTitle(): void {
    if (!this.activeMode) return;
    this.activeMode.resetForSortie(false);
    this.activeMode.syncTitleBackdrop();
    this.activeMode.setHudVisible(false);
    this.results.hide();
    this.titleStage?.setMap(this.activeMode.mapId);
    this.titleStage?.setSelectedMode(this.activeMode.id, true);
    this.titleStage?.setActive(true);
    if (this.aircraftMode) {
      const sup = this.aircraftMode.getSupportMenuSnapshot();
      this.menus.setSupportState(sup.selectedTier, sup.silver, sup.gold);
    }
    this.menus.setModeState(this.activeMode.id, this.activeMode.mapId);
    this.menus.showTitle();
    this.menuBgm.enterTitle();
    this.setState('TITLE');
    this.checkOrientation();
  }

  private finishSortie(victory: boolean, reason?: SortieSummary['reason']): void {
    if (!this.activeMode) return;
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
    this.activeMode?.clearInputs();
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
    if (!this.renderer || !this.world || !this.activeMode) {
      return;
    }

    if (this.state === 'TITLE') {
      this.quality.update(rawDt, false);
      const paused = document.hidden || this.menus.isModalOpen();
      if (this.titleStage) {
        this.titleStage.update(dt, paused);
        this.menus.updateHotspotLabels(this.titleStage.getScreenPositions());
        this.renderer.render(this.world.scene, this.titleStage.camera);
      } else {
        this.activeMode.tickTitle(dt);
        this.renderer.render(this.world.scene, this.activeMode.camera);
      }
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
    const info = this.renderer?.info;
    return {
      state: this.state,
      mode: this.pendingMode,
      mapId: this.pendingMapId,
      soundMuted: this.soundMuted,
      menuBgmAvailable: this.menuBgm.isAvailable(),
      ...(this.activeMode ? this.activeMode.getDebugState() : {}),
      aircraftId: this.selectedAircraft,
      maxHp: this.aircraftMode?.getSelectedMaxHp() ?? AIRCRAFT_PRESETS[this.selectedAircraft].maxHp,
      quality: {
        tier: this.quality.tier,
        renderScale: Number(this.quality.dynamicRenderScale.toFixed(2)),
        pixelRatio: this.quality.getEffectivePixelRatio(),
        fps: Math.round(this.quality.currentFps),
      },
      render: {
        calls: info?.render.calls ?? 0,
        triangles: info?.render.triangles ?? 0,
        geometries: info?.memory.geometries ?? 0,
        textures: info?.memory.textures ?? 0,
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointerdown', this.handleTitlePointerDown);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.events.off('sortieEnd', this.onSortieEnd);
    delete window.__GAME_DEBUG__;

    this.menuBgm.dispose();
    this.keyboard.dispose();
    this.menus.dispose();
    this.results.dispose();
    this.portraitOverlay.remove();
    this.titleStage?.dispose();
    this.activeMode?.dispose();
    disposeSharedZeroAssets();
    disposeSharedNavalAssets();
    this.world?.dispose();
    this.renderer?.dispose();
    this.events.clear();
  }
}
