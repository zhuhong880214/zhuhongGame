import type { CameraLookMode } from '../aircraft/AircraftCamera';
import { KEYBOARD_MAP } from '../config/controls';

export interface KeyboardInputSnapshot {
  pitch: number;
  turn: number;
  levelOff: boolean;
  boost: boolean;
  fire: boolean;
  rocket: boolean;
  support: boolean;
  lookMode: CameraLookMode;
}

interface PressedKeyInfo {
  seq: number;
  lastEventMs: number;
  composing: boolean;
}

const KEY_TO_CODE_FALLBACK: Record<string, string> = {
  w: 'KeyW',
  W: 'KeyW',
  s: 'KeyS',
  S: 'KeyS',
  a: 'KeyA',
  A: 'KeyA',
  d: 'KeyD',
  D: 'KeyD',
  f: 'KeyF',
  F: 'KeyF',
  ArrowUp: 'ArrowUp',
  Up: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  Down: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  Left: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  Right: 'ArrowRight',
  Shift: 'ShiftLeft',
  ' ': 'Space',
  Spacebar: 'Space',
  r: 'KeyR',
  R: 'KeyR',
  t: 'KeyT',
  T: 'KeyT',
  q: 'KeyQ',
  Q: 'KeyQ',
  e: 'KeyE',
  E: 'KeyE',
  c: 'KeyC',
  C: 'KeyC',
  Escape: 'Escape',
  Esc: 'Escape',
};

const KNOWN_CODES = new Set<string>([
  ...KEYBOARD_MAP.pitchUp,
  ...KEYBOARD_MAP.pitchDown,
  ...KEYBOARD_MAP.turnLeft,
  ...KEYBOARD_MAP.turnRight,
  ...KEYBOARD_MAP.levelOff,
  ...KEYBOARD_MAP.boost,
  ...KEYBOARD_MAP.fire,
  ...KEYBOARD_MAP.rocket,
  ...KEYBOARD_MAP.support,
  ...KEYBOARD_MAP.lookLeft,
  ...KEYBOARD_MAP.lookRight,
  ...KEYBOARD_MAP.lookBack,
  ...KEYBOARD_MAP.pause,
]);

function resolveKeyCode(e: KeyboardEvent): string | null {
  if (e.code && KNOWN_CODES.has(e.code)) return e.code;
  const fallback = KEY_TO_CODE_FALLBACK[e.key];
  return fallback ?? null;
}

export class KeyboardControls {
  private readonly pressed = new Map<string, PressedKeyInfo>();
  private seqCounter = 0;
  private enabled = false;
  private onPauseToggle?: () => void;

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }

    if (e.code === 'MetaLeft' || e.code === 'MetaRight' || e.key === 'Meta') {
      return;
    }

    const code = resolveKeyCode(e);
    if (!code) return;

    if ((KEYBOARD_MAP.pause as readonly string[]).includes(code)) {
      if (!e.repeat && this.onPauseToggle) {
        e.preventDefault();
        this.onPauseToggle();
      }
      return;
    }

    if (!this.enabled) return;

    if (this.isFlightKey(code)) {
      e.preventDefault();
      const composing = Boolean(e.isComposing || e.key === 'Process' || e.keyCode === 229);
      const existing = this.pressed.get(code);
      const seq = !existing || !e.repeat ? ++this.seqCounter : existing.seq;
      this.pressed.set(code, {
        seq,
        lastEventMs: performance.now(),
        composing,
      });
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'MetaLeft' || e.code === 'MetaRight' || e.key === 'Meta') {
      this.clear();
      return;
    }
    if (e.code) this.pressed.delete(e.code);
    const resolved = resolveKeyCode(e);
    if (resolved) this.pressed.delete(resolved);
    if (e.key === 'Shift') {
      this.pressed.delete('ShiftLeft');
      this.pressed.delete('ShiftRight');
    }
  };

  private readonly handleCompositionEnd = (): void => {
    for (const [code, info] of Array.from(this.pressed.entries())) {
      if (info.composing) {
        this.pressed.delete(code);
      }
    }
  };

  private readonly handleReset = (): void => {
    this.clear();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.clear();
    }
  };

  constructor(onPauseToggle?: () => void) {
    this.onPauseToggle = onPauseToggle;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('compositionend', this.handleCompositionEnd);
    window.addEventListener('blur', this.handleReset);
    window.addEventListener('pagehide', this.handleReset);
    window.addEventListener('contextmenu', this.handleReset);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    document.addEventListener('fullscreenchange', this.handleReset);
    document.addEventListener('webkitfullscreenchange', this.handleReset);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  clear(): void {
    this.pressed.clear();
  }

  getState(out: KeyboardInputSnapshot): KeyboardInputSnapshot {
    const now = performance.now();
    for (const [code, info] of Array.from(this.pressed.entries())) {
      if (info.composing && now - info.lastEventMs > 380) {
        this.pressed.delete(code);
      }
    }

    const upSeq = this.latestSeq(KEYBOARD_MAP.pitchUp);
    const downSeq = this.latestSeq(KEYBOARD_MAP.pitchDown);
    const leftSeq = this.latestSeq(KEYBOARD_MAP.turnLeft);
    const rightSeq = this.latestSeq(KEYBOARD_MAP.turnRight);

    out.pitch = upSeq === 0 && downSeq === 0 ? 0 : upSeq > downSeq ? 1 : -1;
    out.turn = rightSeq === 0 && leftSeq === 0 ? 0 : rightSeq > leftSeq ? 1 : -1;
    out.levelOff = this.anyPressed(KEYBOARD_MAP.levelOff);
    out.boost = this.anyPressed(KEYBOARD_MAP.boost);
    out.fire = this.anyPressed(KEYBOARD_MAP.fire);
    out.rocket = this.anyPressed(KEYBOARD_MAP.rocket);
    out.support = this.anyPressed(KEYBOARD_MAP.support);

    if (this.anyPressed(KEYBOARD_MAP.lookBack)) out.lookMode = 'back';
    else if (this.anyPressed(KEYBOARD_MAP.lookLeft)) out.lookMode = 'left';
    else if (this.anyPressed(KEYBOARD_MAP.lookRight)) out.lookMode = 'right';
    else out.lookMode = 'front';

    return out;
  }

  private latestSeq(codes: readonly string[]): number {
    let best = 0;
    for (let i = 0; i < codes.length; i++) {
      const info = this.pressed.get(codes[i]);
      if (info && info.seq > best) best = info.seq;
    }
    return best;
  }

  private anyPressed(codes: readonly string[]): boolean {
    for (let i = 0; i < codes.length; i++) {
      if (this.pressed.has(codes[i])) return true;
    }
    return false;
  }

  private isFlightKey(code: string): boolean {
    return (
      (KEYBOARD_MAP.pitchUp as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.pitchDown as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.turnLeft as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.turnRight as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.levelOff as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.boost as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.fire as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.rocket as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.support as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookLeft as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookRight as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookBack as readonly string[]).includes(code)
    );
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('compositionend', this.handleCompositionEnd);
    window.removeEventListener('blur', this.handleReset);
    window.removeEventListener('pagehide', this.handleReset);
    window.removeEventListener('contextmenu', this.handleReset);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    document.removeEventListener('fullscreenchange', this.handleReset);
    document.removeEventListener('webkitfullscreenchange', this.handleReset);
    this.clear();
  }
}
