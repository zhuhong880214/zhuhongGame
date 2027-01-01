import type { SupportTierId } from '../gameplay/SupportInventory';

let audioCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let radioMuted = false;

export function setRadioSfxMuted(muted: boolean): void {
  radioMuted = muted;
}

function ensureContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.45);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

/** Resume Web Audio context inside a user gesture so iOS Safari unlocks radio SFX. */
export function unlockRadioAudio(): void {
  ensureContext();
}

/** Subtle PTT relay click played when starting the 0.8s long-press hold. */
export function playRadioHoldStartSfx(): void {
  if (radioMuted) return;
  try {
    const ctx = ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1020, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.04);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  } catch {
    // Audio unavailable or blocked
  }
}

/**
 * Pure Web Audio VHF WWII radio squelch static + confirmation chime.
 * Gold Ace plays a richer heroic three-note chord and closing squelch click.
 */
export function playRadioSupportTriggerSfx(tier: SupportTierId): void {
  if (radioMuted) return;
  try {
    const ctx = ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Opening VHF radio static burst (band-passed 450–2500 Hz)
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1350, now);
    filter.Q.setValueAtTime(1.1, now);
    const staticGain = ctx.createGain();
    staticGain.gain.setValueAtTime(0.001, now);
    staticGain.gain.linearRampToValueAtTime(0.11, now + 0.025);
    staticGain.gain.exponentialRampToValueAtTime(0.04, now + 0.24);
    staticGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    src.connect(filter);
    filter.connect(staticGain);
    staticGain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.38);

    // 2. Tactical confirmation tones
    const notes =
      tier === 'gold'
        ? [587.33, 739.99, 880.0, 1174.66] // heroic D-major fanfare
        : tier === 'silver'
          ? [659.25, 880.0, 987.77] // crisp flight-wing chime
          : [523.25, 659.25]; // standard two-tone wingman ack

    notes.forEach((freq, idx) => {
      const start = now + 0.05 + idx * 0.075;
      const osc = ctx.createOscillator();
      const toneGain = ctx.createGain();
      osc.type = tier === 'gold' ? 'sawtooth' : 'triangle';

      const toneFilter = ctx.createBiquadFilter();
      toneFilter.type = 'lowpass';
      toneFilter.frequency.setValueAtTime(tier === 'gold' ? 2400 : 1900, start);

      osc.frequency.setValueAtTime(freq, start);
      const dur = tier === 'gold' ? 0.28 : 0.18;
      toneGain.gain.setValueAtTime(0.001, start);
      toneGain.gain.linearRampToValueAtTime(tier === 'gold' ? 0.075 : 0.065, start + 0.015);
      toneGain.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(toneFilter);
      toneFilter.connect(toneGain);
      toneGain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });

    // 3. Closing roger beep / squelch tail
    const clickAt = now + 0.44;
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(1480, clickAt);
    click.frequency.exponentialRampToValueAtTime(920, clickAt + 0.035);
    clickGain.gain.setValueAtTime(0.035, clickAt);
    clickGain.gain.exponentialRampToValueAtTime(0.001, clickAt + 0.045);
    click.connect(clickGain);
    clickGain.connect(ctx.destination);
    click.start(clickAt);
    click.stop(clickAt + 0.05);
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

/** Muted double-click when radio call is unavailable (0 stock or cooldown). */
export function playRadioDeniedSfx(): void {
  try {
    const ctx = ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.08;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(240 - i * 45, start);
      gain.gain.setValueAtTime(0.045, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.06);
    }
  } catch {
    // Audio unavailable
  }
}
