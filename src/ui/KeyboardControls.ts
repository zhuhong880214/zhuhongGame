import type { CameraLookMode } from '../aircraft/AircraftCamera';
import { KEYBOARD_MAP } from '../config/controls';

export interface KeyboardInputSnapshot {
  pitch: number;
  turn: number;
  boost: boolean;
  fire: boolean;
  rocket: boolean;
  lookMode: CameraLookMode;
}

export class KeyboardControls {
  private readonly pressed = new Set<string>();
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

    if ((KEYBOARD_MAP.pause as readonly string[]).includes(e.code)) {
      if (!e.repeat && this.onPauseToggle) {
        e.preventDefault();
        this.onPauseToggle();
      }
      return;
    }

    if (!this.enabled) return;

    if (this.isFlightKey(e.code)) {
      e.preventDefault();
      this.pressed.add(e.code);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.clear();
  };

  constructor(onPauseToggle?: () => void) {
    this.onPauseToggle = onPauseToggle;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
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
    const up = this.anyPressed(KEYBOARD_MAP.pitchUp);
    const down = this.anyPressed(KEYBOARD_MAP.pitchDown);
    const left = this.anyPressed(KEYBOARD_MAP.turnLeft);
    const right = this.anyPressed(KEYBOARD_MAP.turnRight);

    out.pitch = (up ? 1 : 0) - (down ? 1 : 0);
    out.turn = (right ? 1 : 0) - (left ? 1 : 0);
    out.boost = this.anyPressed(KEYBOARD_MAP.boost);
    out.fire = this.anyPressed(KEYBOARD_MAP.fire);
    out.rocket = this.anyPressed(KEYBOARD_MAP.rocket);

    if (this.anyPressed(KEYBOARD_MAP.lookBack)) out.lookMode = 'back';
    else if (this.anyPressed(KEYBOARD_MAP.lookLeft)) out.lookMode = 'left';
    else if (this.anyPressed(KEYBOARD_MAP.lookRight)) out.lookMode = 'right';
    else out.lookMode = 'front';

    return out;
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
      (KEYBOARD_MAP.boost as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.fire as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.rocket as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookLeft as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookRight as readonly string[]).includes(code) ||
      (KEYBOARD_MAP.lookBack as readonly string[]).includes(code)
    );
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.clear();
  }
}
