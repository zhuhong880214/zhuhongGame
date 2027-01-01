/**
 * Zero-asset procedural Web Audio SFX for Aircraft Mode.
 * Follows CoastalSfx.ts conventions: pure synthesis, no audio files, no new
 * npm dependencies, silent degradation when Web Audio is unsupported or blocked.
 */
type SfxVoice =
  | 'mgFire'
  | 'rocketFire'
  | 'hitmarker'
  | 'explosion'
  | 'playerDamage'
  | 'pickup'
  | 'overheat'
  | 'lowFuelAlert';

/**
 * Minimum spacing per voice (ms), derived from config/balance.ts weapon cadence:
 * MG 12 rounds/s -> 83ms (60ms guard), rocket 1.2s -> 350ms,
 * overheat 1.8s lockout -> 400ms, low-fuel repeated cues -> 5000ms (>= 4s).
 */
const THROTTLE_MS: Record<SfxVoice, number> = {
  mgFire: 60,
  rocketFire: 350,
  hitmarker: 45,
  explosion: 120,
  playerDamage: 220,
  pickup: 300,
  overheat: 400,
  lowFuelAlert: 5000,
};

const MASTER_VOLUME = 0.85;

export class AircraftSfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineBus: GainNode | null = null;
  private engineProp: OscillatorNode | null = null;
  private engineHarmonic: OscillatorNode | null = null;
  private engineAir: AudioBufferSourceNode | null = null;
  private enginePropGain: GainNode | null = null;
  private engineHarmonicGain: GainNode | null = null;
  private engineAirFilter: BiquadFilterNode | null = null;
  private engineAirGain: GainNode | null = null;
  private readonly engineNodes: AudioNode[] = [];
  private readonly engineSources: AudioScheduledSourceNode[] = [];
  private readonly activeSources = new Set<AudioScheduledSourceNode>();
  private readonly lastPlayed = new Map<SfxVoice, number>();
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private active = false;
  private disposed = false;

  private readonly onGesture = (): void => {
    this.unlock();
  };

  constructor() {
    window.addEventListener('pointerdown', this.onGesture, { passive: true });
    window.addEventListener('keydown', this.onGesture, { passive: true });
    window.addEventListener('touchstart', this.onGesture, { passive: true });
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Synchronously controls master output and the engine bed. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      if (this.ctx && this.master) {
        this.master.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.02);
      }
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Smoothly quiets the engine bed outside active gameplay (title / pause / results). */
  setActive(active: boolean): void {
    this.active = active;
    try {
      if (this.ctx && this.engineBus) {
        this.engineBus.gain.setTargetAtTime(active ? 1 : 0, this.ctx.currentTime, 0.12);
      }
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Unlock AudioContext inside the first user gesture (iOS Safari / mobile browsers). */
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
        master.gain.value = this.muted ? 0 : MASTER_VOLUME;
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

  private ready(voice: SfxVoice): AudioContext | null {
    if (this.disposed || this.muted || !this.active) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return null;
    const now = performance.now();
    if (now - (this.lastPlayed.get(voice) ?? Number.NEGATIVE_INFINITY) < THROTTLE_MS[voice]) {
      return null;
    }
    this.lastPlayed.set(voice, now);
    return ctx;
  }

  /**
   * Soft sine/triangle propeller hum + low-passed airflow (no sawtooth).
   * Speed/boost raise pitch smoothly; fuel-empty glide drops pitch and level.
   */
  updateEngine(speedRatio01: number, boostActive: boolean, glideEmergency: boolean): void {
    if (this.disposed || this.muted || !this.active) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.master) return;
      if (!this.engineBus) this.startEngine(ctx);
      if (!this.engineBus || !this.engineProp || !this.engineHarmonic || !this.engineAir) return;

      const ratio = Number.isFinite(speedRatio01)
        ? Math.max(0, Math.min(1, speedRatio01))
        : 0.5;
      const now = ctx.currentTime;
      const tau = 0.12;

      // Glide: propeller windmills at ~36 Hz with minimal amplitude; airflow remains audible
      const baseFreq = glideEmergency ? 36 : 52 + ratio * 34 + (boostActive ? 10 : 0);
      const propGain = glideEmergency ? 0.005 : 0.024 + ratio * 0.018 + (boostActive ? 0.008 : 0);
      const harmonicGain = glideEmergency ? 0.0015 : 0.006 + ratio * 0.007;
      const airFreq = glideEmergency ? 340 : 260 + ratio * 220 + (boostActive ? 90 : 0);
      const airGain = glideEmergency ? 0.012 : 0.007 + ratio * 0.008 + (boostActive ? 0.006 : 0);

      this.engineProp.frequency.setTargetAtTime(baseFreq, now, tau);
      this.enginePropGain?.gain.setTargetAtTime(propGain, now, tau);
      this.engineHarmonic.frequency.setTargetAtTime(baseFreq * 2, now, tau);
      this.engineHarmonicGain?.gain.setTargetAtTime(harmonicGain, now, tau);
      this.engineAirFilter?.frequency.setTargetAtTime(airFreq, now, tau);
      this.engineAirGain?.gain.setTargetAtTime(airGain, now, tau);
    } catch {
      // Audio unavailable or blocked
    }
  }

  private startEngine(ctx: AudioContext): void {
    const bus = ctx.createGain();
    bus.gain.value = this.active ? 1 : 0;
    bus.connect(this.master!);

    const prop = ctx.createOscillator();
    prop.type = 'sine';
    prop.frequency.value = 52;
    const propGain = ctx.createGain();
    propGain.gain.value = 0.0001;
    prop.connect(propGain);
    propGain.connect(bus);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'triangle';
    harmonic.frequency.value = 104;
    const harmonicFilter = ctx.createBiquadFilter();
    harmonicFilter.type = 'lowpass';
    harmonicFilter.frequency.value = 380;
    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.0001;
    harmonic.connect(harmonicFilter);
    harmonicFilter.connect(harmonicGain);
    harmonicGain.connect(bus);

    const air = ctx.createBufferSource();
    air.buffer = this.getNoiseBuffer(ctx);
    air.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = 280;
    airFilter.Q.value = 0.5;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.0001;
    air.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(bus);

    prop.start();
    harmonic.start();
    air.start();

    this.engineBus = bus;
    this.engineProp = prop;
    this.engineHarmonic = harmonic;
    this.engineAir = air;
    this.enginePropGain = propGain;
    this.engineHarmonicGain = harmonicGain;
    this.engineAirFilter = airFilter;
    this.engineAirGain = airGain;
    this.engineNodes.push(bus, propGain, harmonicFilter, harmonicGain, airFilter, airGain);
    this.engineSources.push(prop, harmonic, air);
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

  /** Short crisp wing gun burst. */
  playMGFire(): void {
    const ctx = this.ready('mgFire');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.noise(ctx, this.master, 'highpass', 1400, 900, 0.7, t, 0.04, 0.07);
      this.tone(ctx, this.master, 'square', 820, 260, t, 0.025, 0.04);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Unguided rocket ignition + rising air whoosh. */
  playRocketFire(): void {
    const ctx = this.ready('rocketFire');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.noise(ctx, this.master, 'bandpass', 420, 1600, 1.1, t, 0.32, 0.11);
      this.tone(ctx, this.master, 'sine', 140, 260, t, 0.18, 0.07);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Ultra-short crisp hit confirmation. */
  playHitmarker(): void {
    const ctx = this.ready('hitmarker');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'triangle', 1900, 2600, t, 0.035, 0.06);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Low-frequency explosion / shipline boom scaled by blast size. */
  playExplosion(scale = 1): void {
    const ctx = this.ready('explosion');
    if (!ctx || !this.master) return;
    try {
      const s = Math.max(0.4, Math.min(3, Number.isFinite(scale) ? scale : 1));
      const t = ctx.currentTime;
      const dur = 0.45 * Math.sqrt(s);
      this.tone(ctx, this.master, 'sine', 100, 26, t, dur, Math.min(0.3, 0.17 * s));
      this.noise(ctx, this.master, 'lowpass', 1000, 130, 0.7, t, dur + 0.14, Math.min(0.24, 0.14 * s));
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Muffled impact thud when the player takes damage or collides. */
  playPlayerDamage(): void {
    const ctx = this.ready('playerDamage');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'sine', 130, 45, t, 0.18, 0.2);
      this.noise(ctx, this.master, 'lowpass', 550, 180, 0.8, t, 0.14, 0.09);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Crisp rising two-note chime for parachute supply pickups. */
  playPickup(): void {
    const ctx = this.ready('pickup');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'triangle', 660, 880, t, 0.11, 0.07);
      this.tone(ctx, this.master, 'triangle', 990, 1320, t + 0.085, 0.14, 0.075);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Steam hiss + double descending warning beep on MG overheat. */
  playOverheat(): void {
    const ctx = this.ready('overheat');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.noise(ctx, this.master, 'highpass', 2600, 1700, 0.6, t, 0.18, 0.05);
      this.tone(ctx, this.master, 'square', 780, 520, t, 0.075, 0.042);
      this.tone(ctx, this.master, 'square', 660, 440, t + 0.1, 0.075, 0.042);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Short low-fuel warning double beep (long internal throttle >= 4s). */
  playLowFuelAlert(): void {
    const ctx = this.ready('lowFuelAlert');
    if (!ctx || !this.master) return;
    try {
      const t = ctx.currentTime;
      this.tone(ctx, this.master, 'triangle', 520, 390, t, 0.1, 0.06);
      this.tone(ctx, this.master, 'triangle', 520, 390, t + 0.15, 0.1, 0.06);
    } catch {
      // Audio unavailable or blocked
    }
  }

  /** Stop and disconnect all sustained & transient nodes, then close AudioContext. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachGestureListeners();
    for (const source of this.engineSources) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Already ended
      }
    }
    this.engineSources.length = 0;
    for (const node of this.engineNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.engineNodes.length = 0;
    this.engineProp = null;
    this.engineHarmonic = null;
    this.engineAir = null;
    this.enginePropGain = null;
    this.engineHarmonicGain = null;
    this.engineAirFilter = null;
    this.engineAirGain = null;
    this.engineBus = null;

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
