/**
 * Zero-asset procedural Web Audio SFX for the Coastal AA & Beach Defense modes.
 * Mirrors RadioSfx.ts conventions: no audio files, no npm dependencies, silent
 * degradation when Web Audio is unsupported or blocked by autoplay policy.
 */
type SfxVoice = 'aaFire' | 'mgFire' | 'artilleryFire' | 'hitmarker' | 'explosion' | 'overheat';

/**
 * Minimum spacing per voice (ms), derived from the mode weapon intervals:
 * AA 110ms -> 75ms, MG 72ms -> 55ms, artillery 1350ms -> 250ms,
 * hitmarker/explosion throttle simultaneous multi-hit bursts on mobile.
 */
const THROTTLE_MS: Record<SfxVoice, number> = {
  aaFire: 75,
  mgFire: 55,
  artilleryFire: 250,
  hitmarker: 45,
  explosion: 120,
  overheat: 400,
};

export class CoastalSfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private disposed = false;
  private readonly lastPlayed = new Map<SfxVoice, number>();
  private readonly activeSources = new Set<AudioScheduledSourceNode>();

  private readonly onGesture = (): void => {
    this.unlock();
  };

  constructor() {
    window.addEventListener('pointerdown', this.onGesture, { passive: true });
    window.addEventListener('keydown', this.onGesture, { passive: true });
    window.addEventListener('touchstart', this.onGesture, { passive: true });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Call inside a user gesture to unlock AudioContext on iOS Safari / mobile browsers. */
  unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'running') this.detachGestureListeners();
  }

  private detachGestureListeners(): void {
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    window.removeEventListener('touchstart', this.onGesture);
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    try {
      if (!this.ctx) {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null;
        const ctx = new Ctx();
        const master = ctx.createGain();
        master.gain.value = 0.85;
        master.connect(ctx.destination);
        this.ctx = ctx;
        this.master = master;
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx
          .resume()
          .then(() => {
            if (!this.disposed && this.ctx?.state === 'running') this.detachGestureListeners();
          })
          .catch(() => {
            // Autoplay still blocked; keep gesture listeners for the next attempt
          });
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private ready(voice: SfxVoice): AudioContext | null {
    if (this.disposed || this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return null;
    const now = performance.now();
    if (now - (this.lastPlayed.get(voice) ?? Number.NEGATIVE_INFINITY) < THROTTLE_MS[voice]) {
      return null;
    }
    this.lastPlayed.set(voice, now);
    return ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  private trackSource(source: AudioScheduledSourceNode, nodes: AudioNode[], stopAt: number): void {
    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // Node may already be disconnected during dispose
        }
      }
    };
    try {
      source.stop(stopAt);
    } catch {
      // Already stopped
    }
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    type: OscillatorType,
    freqFrom: number,
    freqTo: number,
    start: number,
    dur: number,
    peak: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqFrom, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), start + dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(start);
    this.trackSource(osc, [osc, gain], start + dur + 0.01);
  }

  private noise(
    ctx: AudioContext,
    dest: AudioNode,
    filterType: BiquadFilterType,
    freqFrom: number,
    freqTo: number,
    q: number,
    start: number,
    dur: number,
    peak: number
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqFrom, start);
    if (freqTo !== freqFrom) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqTo), start + dur);
    }
    filter.Q.setValueAtTime(q, start);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.008, dur * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(start);
    this.trackSource(src, [src, filter, gain], start + dur + 0.01);
  }

  /** Short low double-thump of the twin AA barrels. */
  playAAFire(): void {
    const ctx = this.ready('aaFire');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'triangle', 165, 52, t, 0.13, 0.24);
      this.tone(ctx, this.master, 'sine', 120, 44, t + 0.04, 0.11, 0.17);
      this.noise(ctx, this.master, 'bandpass', 900, 320, 0.9, t, 0.055, 0.09);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Crisp short burst of the beach MG nest. */
  playMGFire(): void {
    const ctx = this.ready('mgFire');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.noise(ctx, this.master, 'highpass', 1250, 900, 0.7, t, 0.042, 0.075);
      this.tone(ctx, this.master, 'square', 760, 240, t, 0.025, 0.045);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Heavy coastal artillery blast with a low filtered tail rumble. */
  playArtilleryFire(): void {
    const ctx = this.ready('artilleryFire');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'sine', 120, 28, t, 0.55, 0.36);
      this.tone(ctx, this.master, 'triangle', 210, 46, t, 0.22, 0.16);
      this.noise(ctx, this.master, 'lowpass', 1400, 140, 0.8, t, 0.12, 0.22);
      this.noise(ctx, this.master, 'lowpass', 420, 100, 0.7, t + 0.05, 0.72, 0.14);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Ultra-short crisp confirmation ping on a confirmed hit. */
  playHitmarker(): void {
    const ctx = this.ready('hitmarker');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'triangle', 1750, 2350, t, 0.035, 0.065);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Low-frequency explosion / water-column boom, scaled by blast size. */
  playExplosion(scale = 1): void {
    const ctx = this.ready('explosion');
    if (!ctx || !this.master) return;
    try {
      const s = Math.max(0.4, Math.min(3, Number.isFinite(scale) ? scale : 1));
      const t = ctx.currentTime;
      const dur = 0.42 * Math.sqrt(s);
      this.tone(ctx, this.master, 'sine', 95, 26, t, dur, Math.min(0.3, 0.16 * s));
      this.noise(ctx, this.master, 'lowpass', 900, 140, 0.7, t, dur + 0.12, Math.min(0.24, 0.13 * s));
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Brief steam hiss + double descending warning beep on weapon overheat. */
  playOverheat(): void {
    const ctx = this.ready('overheat');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.noise(ctx, this.master, 'highpass', 2400, 1600, 0.6, t, 0.18, 0.055);
      this.tone(ctx, this.master, 'square', 740, 480, t, 0.075, 0.045);
      this.tone(ctx, this.master, 'square', 620, 400, t + 0.1, 0.075, 0.045);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Stop every scheduled source and close the AudioContext without leaking nodes. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachGestureListeners();
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Already ended
      }
    }
    this.activeSources.clear();
    if (this.master) {
      try {
        this.master.disconnect();
      } catch {
        // Already disconnected
      }
      this.master = null;
    }
    const ctx = this.ctx;
    this.ctx = null;
    this.noiseBuffer = null;
    this.lastPlayed.clear();
    if (ctx) {
      try {
        void ctx.close().catch(() => {
          // Ignore close failures
        });
      } catch {
        // Ignore close failures
      }
    }
  }
}
