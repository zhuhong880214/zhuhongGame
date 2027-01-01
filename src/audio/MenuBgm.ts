declare const __HAS_MENU_BGM__: boolean;

export const SOUND_STORAGE_KEY = 'pacific_skies_sound_v1';
const MENU_BGM_URL = './audio/menu-bgm.mp3';
const DEFAULT_BGM_VOLUME = 0.42; // <= 0.5 per design spec
const FADE_IN_MS = 1500;
const FADE_OUT_MS = 450;

export function loadSoundMuted(): boolean {
  try {
    const val = window.localStorage.getItem(SOUND_STORAGE_KEY);
    return val === 'muted' || val === '1' || val === 'true';
  } catch {
    return false;
  }
}

export function saveSoundMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, muted ? 'muted' : 'on');
  } catch {
    // Ignore restricted storage (private browsing / quota)
  }
}

/**
 * Menu BGM controller for the C-layout Title Screen.
 *
 * Asset path convention:
 * - Source drop-in location: `public/audio/menu-bgm.mp3`
 * - Runtime URL (`base: './'`): `./audio/menu-bgm.mp3`
 *
 * Behavior:
 * - Zero console errors / zero 404 requests when the file is absent
 *   (guarded by compile-time `__HAS_MENU_BGM__` from `vite.config.ts` plus silent `error` handler).
 * - Fades in over ~1.5s after the first user gesture, loops, volume <= 0.5.
 * - Fades out and pauses when entering gameplay; resumes cleanly on return to Title.
 * - Pauses when the tab is hidden and resumes without stacking audio.
 * - Persists sound mute state in `localStorage` under `pacific_skies_sound_v1`.
 */
export class MenuBgm {
  private readonly available: boolean;
  private audio: HTMLAudioElement | null = null;
  private fadeRafId: number | null = null;
  private muted: boolean;
  private wantPlaying = false;
  private unlocked = false;
  private pageHidden = false;
  private unavailableAtRuntime = false;
  private disposed = false;

  private readonly onGesture = (): void => {
    this.unlock();
  };

  constructor() {
    this.available = typeof __HAS_MENU_BGM__ !== 'undefined' && Boolean(__HAS_MENU_BGM__);
    this.muted = loadSoundMuted();
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.onGesture, { passive: true });
      window.addEventListener('keydown', this.onGesture, { passive: true });
      window.addEventListener('touchstart', this.onGesture, { passive: true });
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  isAvailable(): boolean {
    return this.available && !this.unavailableAtRuntime;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    saveSoundMuted(muted);
    if (this.muted) {
      this.stopImmediate();
    } else if (this.wantPlaying && this.unlocked && !this.pageHidden) {
      this.fadeInAndPlay();
    }
  }

  enterTitle(): void {
    if (this.disposed) return;
    this.wantPlaying = true;
    if (this.unlocked && !this.muted && !this.pageHidden) {
      this.fadeInAndPlay();
    }
  }

  leaveTitle(): void {
    if (this.disposed) return;
    this.wantPlaying = false;
    this.fadeOutAndPause();
  }

  setPageHidden(hidden: boolean): void {
    this.pageHidden = hidden;
    if (hidden) {
      this.cancelFade();
      this.pauseAudio();
    } else if (this.wantPlaying && this.unlocked && !this.muted && !this.disposed) {
      this.fadeInAndPlay();
    }
  }

  unlock(): void {
    if (this.disposed) return;
    this.unlocked = true;
    this.detachGestureListeners();
    if (this.wantPlaying && !this.muted && !this.pageHidden) {
      this.fadeInAndPlay();
    }
  }

  private detachGestureListeners(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    window.removeEventListener('touchstart', this.onGesture);
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (this.disposed || !this.available || this.unavailableAtRuntime) return null;
    if (this.audio) return this.audio;
    try {
      const audio = new Audio(MENU_BGM_URL);
      audio.loop = true;
      audio.preload = 'none';
      audio.volume = 0;
      audio.addEventListener('error', () => {
        this.unavailableAtRuntime = true;
        this.cancelFade();
      });
      this.audio = audio;
      return audio;
    } catch {
      this.unavailableAtRuntime = true;
      return null;
    }
  }

  private cancelFade(): void {
    if (this.fadeRafId !== null) {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }
  }

  private fadeInAndPlay(): void {
    const audio = this.ensureAudio();
    if (!audio) return;
    this.cancelFade();

    const startVol = audio.paused ? 0 : Math.min(DEFAULT_BGM_VOLUME, audio.volume);
    audio.volume = startVol;

    const beginFade = (): void => {
      if (this.disposed || !this.wantPlaying || this.muted || this.pageHidden) {
        this.pauseAudio();
        return;
      }
      const startTime = performance.now();
      const step = (now: number): void => {
        if (this.disposed || !this.wantPlaying || this.muted || this.pageHidden) {
          this.fadeRafId = null;
          return;
        }
        // rAF timestamp can precede performance.now() on the first frame; clamp to [0, 1]
        // so the computed volume never goes negative (HTMLMediaElement throws IndexSizeError).
        const t = Math.max(0, Math.min(1, (now - startTime) / FADE_IN_MS));
        const eased = 1 - Math.pow(1 - t, 2.2);
        audio.volume = Math.max(0, Math.min(DEFAULT_BGM_VOLUME, startVol + (DEFAULT_BGM_VOLUME - startVol) * eased));
        if (t < 1) {
          this.fadeRafId = requestAnimationFrame(step);
        } else {
          this.fadeRafId = null;
        }
      };
      this.fadeRafId = requestAnimationFrame(step);
    };

    if (!audio.paused) {
      beginFade();
      return;
    }

    try {
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(beginFade).catch(() => {
          // Autoplay blocked or file unreadable — fail silently
        });
      } else {
        beginFade();
      }
    } catch {
      // Autoplay blocked — fail silently
    }
  }

  private fadeOutAndPause(): void {
    if (!this.audio || this.audio.paused) {
      this.cancelFade();
      return;
    }
    this.cancelFade();
    const audio = this.audio;
    const startVol = audio.volume;
    const startTime = performance.now();
    const step = (now: number): void => {
      if (this.disposed || this.wantPlaying) {
        this.fadeRafId = null;
        return;
      }
      const t = Math.max(0, Math.min(1, (now - startTime) / FADE_OUT_MS));
      audio.volume = Math.max(0, Math.min(DEFAULT_BGM_VOLUME, startVol * (1 - t)));
      if (t < 1) {
        this.fadeRafId = requestAnimationFrame(step);
      } else {
        this.fadeRafId = null;
        this.pauseAudio();
      }
    };
    this.fadeRafId = requestAnimationFrame(step);
  }

  private stopImmediate(): void {
    this.cancelFade();
    if (this.audio) {
      this.audio.volume = 0;
      this.pauseAudio();
    }
  }

  private pauseAudio(): void {
    if (!this.audio) return;
    try {
      this.audio.pause();
    } catch {
      // Ignore media pause error
    }
  }

  dispose(): void {
    this.disposed = true;
    this.wantPlaying = false;
    this.detachGestureListeners();
    this.stopImmediate();
    if (this.audio) {
      this.audio.src = '';
      this.audio = null;
    }
  }
}
