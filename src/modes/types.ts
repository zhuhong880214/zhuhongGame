import type * as THREE from 'three';
import type { GameMode, MapId } from '../config/maps';
import type { QualityPreset } from '../core/QualityManager';
import type { KeyboardInputSnapshot } from '../ui/KeyboardControls';
import type { SortieSummary } from '../ui/ResultsScreen';

/**
 * Thin host callbacks provided by Game.ts to the active gameplay mode.
 */
export interface ModeHost {
  readonly isPlaying: () => boolean;
  readonly onTogglePause: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onFinishSortie: (victory: boolean, reason?: SortieSummary['reason']) => void;
  readonly onSoundMutedChange?: (muted: boolean) => void;
}

/**
 * Minimal runtime contract for independent V4 gameplay modes (Option A).
 * Keeps Game.ts decoupled from aircraft-specific entities and simulation loops
 * without introducing a heavy mode manager or ECS layer.
 */
export interface ModeRuntime {
  readonly id: GameMode;
  readonly camera: THREE.PerspectiveCamera;
  readonly mapId: MapId;

  setHudVisible(visible: boolean): void;
  setPaused?(paused: boolean): void;
  setSoundMuted?(muted: boolean): void;
  showToast(text: string, durationSec?: number): void;
  resize(width: number, height: number): void;
  applyQuality(preset: QualityPreset): void;
  onMapChanged(mapId: MapId): void;
  syncTitleBackdrop(): void;
  resetForSortie(applyDebugHp?: boolean): void;
  clearInputs(): void;
  tickTitle(dt: number): void;
  /** Runs one PLAYING step. Returns true if render stats dataset should refresh this frame. */
  tickPlaying(dt: number, kbSnap: KeyboardInputSnapshot): boolean;
  getSortieSummary(victory: boolean, reason?: SortieSummary['reason']): SortieSummary;
  getRenderStatsExtras(): Record<string, unknown>;
  getDebugState(): Record<string, unknown>;
  dispose(): void;
}
