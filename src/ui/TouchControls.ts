export type TouchAction = 'up' | 'down' | 'left' | 'right' | 'boost' | 'fire';

export interface TouchInputSnapshot {
  pitch: number;
  turn: number;
  boost: boolean;
  fire: boolean;
}

const HEAT_RING_CIRCUMFERENCE = 2 * Math.PI * 52;

/**
 * Multi-touch Pointer Events controller (V3 §2.2).
 * Each pointerId is independently tracked in a Map so lifting one finger
 * (e.g. releasing fire) never clears another finger's flight wheel input.
 * Supports sliding out of a button to release cleanly without pointerleave quirks.
 */
export class TouchControls {
  readonly wheelEl: HTMLElement;
  readonly fireClusterEl: HTMLElement;

  private readonly buttons = new Map<TouchAction, HTMLButtonElement>();
  private readonly activePointers = new Map<number, TouchAction>();
  private readonly heatFgEl: SVGCircleElement;
  private readonly fireBtnEl: HTMLButtonElement;
  private readonly fireSubEl: HTMLElement;

  private readonly onPointerDown = (e: PointerEvent): void => {
    const btn = (e.currentTarget as HTMLButtonElement);
    const action = btn.dataset.action as TouchAction | undefined;
    if (!action) return;

    e.preventDefault();
    e.stopPropagation();

    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // Some synthetic events may not allow pointer capture
    }

    this.activePointers.set(e.pointerId, action);
    this.refreshButtonVisuals();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const trackedAction = this.activePointers.get(e.pointerId);
    if (!trackedAction) return;

    // Release cleanly if finger slides outside button rect (avoids pointerleave inconsistencies)
    const btn = e.currentTarget as HTMLButtonElement;
    const rect = btn.getBoundingClientRect();
    const pad = 16; // generous thumb slop
    const inside =
      e.clientX >= rect.left - pad &&
      e.clientX <= rect.right + pad &&
      e.clientY >= rect.top - pad &&
      e.clientY <= rect.bottom + pad;

    if (!inside) {
      this.activePointers.delete(e.pointerId);
      this.refreshButtonVisuals();
    }
  };

  private readonly onPointerEnd = (e: PointerEvent): void => {
    if (this.activePointers.delete(e.pointerId)) {
      this.refreshButtonVisuals();
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.reset();
  };

  constructor(container: HTMLElement) {
    // Bottom-Left Circular Flight Wheel
    this.wheelEl = document.createElement('div');
    this.wheelEl.className = 'flight-wheel';
    this.wheelEl.innerHTML = `
      <button type="button" class="wheel-btn wheel-up" data-action="up" aria-label="上升">
        <span class="btn-main-label">上升</span>
        <kbd class="key-hint">W</kbd>
      </button>
      <button type="button" class="wheel-btn wheel-down" data-action="down" aria-label="下降">
        <span class="btn-main-label">下降</span>
        <kbd class="key-hint">S</kbd>
      </button>
      <button type="button" class="wheel-btn wheel-left" data-action="left" aria-label="左转">
        <span class="btn-main-label">左转</span>
        <kbd class="key-hint">A</kbd>
      </button>
      <button type="button" class="wheel-btn wheel-right" data-action="right" aria-label="右转">
        <span class="btn-main-label">右转</span>
        <kbd class="key-hint">D</kbd>
      </button>
      <button type="button" class="wheel-btn wheel-boost" data-action="boost" aria-label="加速">
        <span class="btn-main-label">加速</span>
        <kbd class="key-hint key-hint-boost">Shift</kbd>
      </button>
    `;

    // Bottom-Right Circular Machine Gun Fire Button with SVG overheat ring
    this.fireClusterEl = document.createElement('div');
    this.fireClusterEl.className = 'fire-cluster';
    this.fireClusterEl.innerHTML = `
      <button type="button" class="fire-btn" data-action="fire" aria-label="机枪射击">
        <svg class="fire-heat-ring" viewBox="0 0 116 116" aria-hidden="true">
          <circle class="fire-heat-bg" cx="58" cy="58" r="52"></circle>
          <circle class="fire-heat-fg" cx="58" cy="58" r="52"
            stroke-dasharray="${HEAT_RING_CIRCUMFERENCE.toFixed(2)}"
            stroke-dashoffset="${HEAT_RING_CIRCUMFERENCE.toFixed(2)}"></circle>
        </svg>
        <svg width="30" height="30" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <path d="M9 28L12 15L14.5 9L17 15L20 28H9Z" fill="currentColor" opacity="0.95"/>
          <path d="M17.5 28L19.5 16.5L21.5 11.5L23.5 16.5L25.5 28H17.5Z" fill="currentColor" opacity="0.88"/>
          <path d="M24.5 28L26.2 18.5L28 14L29.8 18.5L31.5 28H24.5Z" fill="currentColor" opacity="0.8"/>
        </svg>
        <span class="fire-btn-label">机枪</span>
        <kbd class="key-hint key-hint-fire">Space</kbd>
        <span class="fire-btn-sub"></span>
      </button>
    `;

    container.appendChild(this.wheelEl);
    container.appendChild(this.fireClusterEl);

    const allBtns = container.querySelectorAll<HTMLButtonElement>('[data-action]');
    allBtns.forEach((btn) => {
      const action = btn.dataset.action as TouchAction;
      this.buttons.set(action, btn);
      btn.addEventListener('pointerdown', this.onPointerDown);
      btn.addEventListener('pointermove', this.onPointerMove);
      btn.addEventListener('pointerup', this.onPointerEnd);
      btn.addEventListener('pointercancel', this.onPointerEnd);
      btn.addEventListener('lostpointercapture', this.onPointerEnd);
      btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
    });

    this.fireBtnEl = this.buttons.get('fire')!;
    this.heatFgEl = this.fireBtnEl.querySelector('.fire-heat-fg')!;
    this.fireSubEl = this.fireBtnEl.querySelector('.fire-btn-sub')!;

    window.addEventListener('blur', this.handleWindowBlur);
  }

  getState(out: TouchInputSnapshot): TouchInputSnapshot {
    let up = false;
    let down = false;
    let left = false;
    let right = false;
    let boost = false;
    let fire = false;

    for (const action of this.activePointers.values()) {
      switch (action) {
        case 'up':
          up = true;
          break;
        case 'down':
          down = true;
          break;
        case 'left':
          left = true;
          break;
        case 'right':
          right = true;
          break;
        case 'boost':
          boost = true;
          break;
        case 'fire':
          fire = true;
          break;
      }
    }

    out.pitch = (up ? 1 : 0) - (down ? 1 : 0);
    out.turn = (right ? 1 : 0) - (left ? 1 : 0);
    out.boost = boost;
    out.fire = fire;
    return out;
  }

  updateHeatVisual(heat: number, overheated: boolean): void {
    const clamped = Math.max(0, Math.min(1, heat));
    const offset = HEAT_RING_CIRCUMFERENCE * (1 - clamped);
    this.heatFgEl.style.strokeDashoffset = offset.toFixed(2);
    this.fireBtnEl.classList.toggle('overheated', overheated);
    this.fireSubEl.textContent = overheated ? '过热' : clamped > 0.72 ? '高温' : '';
  }

  /**
   * Mirrors desktop keyboard flight/boost/fire highlights on screen widgets for crisp feedback.
   */
  syncExternalHighlights(
    pitch: number,
    turn: number,
    boostActive: boolean,
    fireActive: boolean
  ): void {
    const sync = (action: TouchAction, ext: boolean): void => {
      const btn = this.buttons.get(action);
      if (!btn) return;
      btn.classList.toggle('active', ext || this.isActionHeld(action));
    };
    sync('up', pitch > 0.1);
    sync('down', pitch < -0.1);
    sync('left', turn < -0.1);
    sync('right', turn > 0.1);
    sync('boost', boostActive);
    sync('fire', fireActive);
  }

  reset(): void {
    this.activePointers.clear();
    this.refreshButtonVisuals();
  }

  private isActionHeld(action: TouchAction): boolean {
    for (const a of this.activePointers.values()) {
      if (a === action) return true;
    }
    return false;
  }

  private refreshButtonVisuals(): void {
    this.buttons.forEach((btn, action) => {
      btn.classList.toggle('active', this.isActionHeld(action));
    });
  }

  dispose(): void {
    window.removeEventListener('blur', this.handleWindowBlur);
    this.buttons.forEach((btn) => {
      btn.removeEventListener('pointerdown', this.onPointerDown);
      btn.removeEventListener('pointermove', this.onPointerMove);
      btn.removeEventListener('pointerup', this.onPointerEnd);
      btn.removeEventListener('pointercancel', this.onPointerEnd);
      btn.removeEventListener('lostpointercapture', this.onPointerEnd);
    });
    this.activePointers.clear();
  }
}
