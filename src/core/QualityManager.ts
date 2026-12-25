export type QualityTier = 'low' | 'medium' | 'high';

export interface QualityPreset {
  tier: QualityTier;
  label: string;
  hint: string;
  maxDpr: number;
  baseRenderScale: number;
  simpleOcean: boolean;
  cloudRatio: number;
  particleRatio: number;
}

export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
  low: {
    tier: 'low',
    label: '低',
    hint: '省电流畅',
    maxDpr: 1.0,
    baseRenderScale: 0.8,
    simpleOcean: true,
    cloudRatio: 0.4,
    particleRatio: 0.5,
  },
  medium: {
    tier: 'medium',
    label: '中',
    hint: '手机默认',
    maxDpr: 1.35,
    baseRenderScale: 0.92,
    simpleOcean: false,
    cloudRatio: 0.75,
    particleRatio: 0.8,
  },
  high: {
    tier: 'high',
    label: '高',
    hint: '桌面默认',
    maxDpr: 1.85,
    baseRenderScale: 1.0,
    simpleOcean: false,
    cloudRatio: 1.0,
    particleRatio: 1.0,
  },
};

const STORAGE_KEY = 'pacific_skies_quality_v1';
const FPS_WINDOW_SIZE = 60;
const MIN_DYNAMIC_SCALE = 0.7;

function isValidTier(v: string | null | undefined): v is QualityTier {
  return v === 'low' || v === 'medium' || v === 'high';
}

function readSavedTier(): QualityTier | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    return isValidTier(val) ? val : null;
  } catch {
    return null;
  }
}

function saveTier(tier: QualityTier): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, tier);
  } catch {
    // Ignore quota / privacy mode storage errors
  }
}

function detectDefaultTier(): QualityTier {
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const mobileLike =
    navigator.maxTouchPoints > 0 ||
    coarse ||
    Math.min(window.innerWidth, window.innerHeight) <= 540;
  return mobileLike ? 'medium' : 'high';
}

/**
 * 3-tier mobile-first rendering quality controller with localStorage persistence
 * and sliding-window gameplay FPS auto-scaling (never mutates simulation deltaTime).
 */
export class QualityManager {
  preset: QualityPreset;
  dynamicRenderScale: number;
  currentFps = 60;

  private readonly samples = new Float32Array(FPS_WINDOW_SIZE);
  private sampleHead = 0;
  private sampleCount = 0;
  private sampleSum = 0;
  private evalAccum = 0;
  private lowFpsSec = 0;
  private highFpsSec = 0;
  private lastAppliedPixelRatio = 0;

  constructor() {
    const queryTier = new URLSearchParams(window.location.search).get('quality');
    let initialTier: QualityTier;
    if (isValidTier(queryTier)) {
      initialTier = queryTier;
    } else {
      initialTier = readSavedTier() ?? detectDefaultTier();
    }
    this.preset = QUALITY_PRESETS[initialTier];
    this.dynamicRenderScale = this.preset.baseRenderScale;
  }

  get tier(): QualityTier {
    return this.preset.tier;
  }

  setTier(tier: QualityTier, persist = true): void {
    this.preset = QUALITY_PRESETS[tier];
    this.dynamicRenderScale = this.preset.baseRenderScale;
    this.resetFpsMonitor();
    if (persist) {
      saveTier(tier);
    }
  }

  resetFpsMonitor(): void {
    this.sampleHead = 0;
    this.sampleCount = 0;
    this.sampleSum = 0;
    this.evalAccum = 0;
    this.lowFpsSec = 0;
    this.highFpsSec = 0;
  }

  getEffectivePixelRatio(): number {
    const deviceDpr = Math.min(window.devicePixelRatio || 1, this.preset.maxDpr);
    return Math.max(0.55, Number((deviceDpr * this.dynamicRenderScale).toFixed(3)));
  }

  markApplied(pixelRatio: number): void {
    this.lastAppliedPixelRatio = pixelRatio;
  }

  /**
   * Monitors real frame duration during active gameplay only.
   * Returns true when WebGL pixelRatio should be updated smoothly.
   */
  update(rawDt: number, isPlaying: boolean): boolean {
    if (!isPlaying || !Number.isFinite(rawDt) || rawDt <= 0 || rawDt > 0.25) {
      this.evalAccum = 0;
      return false;
    }

    if (this.sampleCount < FPS_WINDOW_SIZE) {
      this.samples[this.sampleHead] = rawDt;
      this.sampleSum += rawDt;
      this.sampleCount++;
    } else {
      const oldest = this.samples[this.sampleHead];
      this.sampleSum = Math.max(0.0001, this.sampleSum - oldest + rawDt);
      this.samples[this.sampleHead] = rawDt;
    }
    this.sampleHead = (this.sampleHead + 1) % FPS_WINDOW_SIZE;
    this.currentFps = Math.min(240, this.sampleCount / Math.max(0.0001, this.sampleSum));

    this.evalAccum += rawDt;
    if (this.evalAccum < 0.5 || this.sampleCount < 20) {
      return false;
    }
    const stepSec = this.evalAccum;
    this.evalAccum = 0;

    if (this.currentFps < 35) {
      this.lowFpsSec += stepSec;
      this.highFpsSec = 0;
      if (this.lowFpsSec >= 3.0) {
        this.lowFpsSec = 0;
        const floor = Math.min(this.preset.baseRenderScale, MIN_DYNAMIC_SCALE);
        this.dynamicRenderScale = Math.max(floor, this.dynamicRenderScale - 0.04);
      }
    } else if (this.currentFps > 52) {
      this.highFpsSec += stepSec;
      this.lowFpsSec = 0;
      if (this.highFpsSec >= 6.0) {
        this.highFpsSec = 0;
        this.dynamicRenderScale = Math.min(this.preset.baseRenderScale, this.dynamicRenderScale + 0.03);
      }
    } else {
      this.lowFpsSec = 0;
      this.highFpsSec = 0;
    }

    return Math.abs(this.getEffectivePixelRatio() - this.lastAppliedPixelRatio) >= 0.02;
  }
}
