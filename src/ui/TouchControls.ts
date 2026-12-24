export type TouchAction = 'up' | 'down' | 'left' | 'right' | 'boost' | 'fire' | 'rocket';

export interface TouchInputSnapshot {
  pitch: number;
  turn: number;
  boost: boolean;
  fire: boolean;
  rocket: boolean;
}

const HEAT_RING_CIRCUMFERENCE = 2 * Math.PI * 52;
const ROCKET_RING_CIRCUMFERENCE = 2 * Math.PI * 36;

/**
 * Multi-touch Pointer Events controller (V3 §2.2).
 * Supports simultaneous left-hand flight wheel / boost + right-hand machine gun / rocket.
 */
export class TouchControls {
  readonly wheelEl: HTMLElement;
  readonly fireClusterEl: HTMLElement;

  private readonly buttons = new Map<TouchAction, HTMLButtonElement>();
  private readonly activePointers = new Map<number, TouchAction>();
  private readonly heatFgEl: SVGCircleElement;
  private readonly fireBtnEl: HTMLButtonElement;
  private readonly fireSubEl: HTMLElement;
  private readonly rocketBtnEl: HTMLButtonElement;
  private readonly rocketFgEl: SVGCircleElement;
  private readonly rocketAmmoEl: HTMLElement;

  private readonly onPointerDown = (e: PointerEvent): void => {
    const btn = e.currentTarget as HTMLButtonElement;
    const action = btn.dataset.action as TouchAction | undefined;
    if (!action) return;

    e.preventDefault();
    e.stopPropagation();

    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture
    }

    this.activePointers.set(e.pointerId, action);
    this.refreshButtonVisuals();
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const trackedAction = this.activePointers.get(e.pointerId);
    if (!trackedAction) return;

    const btn = e.currentTarget as HTMLButtonElement;
    const rect = btn.getBoundingClientRect();
    const pad = 16;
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

    // Bottom-Right Dual Fire Cluster: Unguided Rockets (inner-left) + Machine Gun (outer-right)
    this.fireClusterEl = document.createElement('div');
    this.fireClusterEl.className = 'fire-cluster';
    this.fireClusterEl.innerHTML = `
      <button type="button" class="rocket-btn" data-action="rocket" aria-label="发射无制导火箭弹">
        <svg class="rocket-ring" viewBox="0 0 84 84" aria-hidden="true">
          <circle class="fire-heat-bg" cx="42" cy="42" r="36"></circle>
          <circle class="rocket-ring-fg" cx="42" cy="42" r="36"
            stroke-dasharray="${ROCKET_RING_CIRCUMFERENCE.toFixed(2)}"
            stroke-dashoffset="0"></circle>
        </svg>
        <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <path d="M18.8 5.2c1.4-.4 3.2-.2 4 .6.8.8 1 2.6.6 4-1.2 4.1-4.8 7.6-8.4 9.2l-2.6-2.6 1.2-4.6L18.8 5.2z" fill="currentColor"/>
          <path d="M9.6 14.4L5 15.6l3.4 3.4 1.2-4.6zM13.6 18.4l-4.6 1.2 3.4 3.4 1.2-4.6z" fill="currentColor" opacity="0.82"/>
          <path d="M7.5 20.5c-1.8 1.4-2.8 3.2-2.8 3.2s1.8-1 3.2-2.8" stroke="#ffb347" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <span class="rocket-btn-label">火箭弹 <span class="rocket-ammo">6/6</span></span>
        <kbd class="key-hint key-hint-rocket">R</kbd>
      </button>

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

    this.rocketBtnEl = this.buttons.get('rocket')!;
    this.rocketFgEl = this.rocketBtnEl.querySelector('.rocket-ring-fg')!;
    this.rocketAmmoEl = this.rocketBtnEl.querySelector('.rocket-ammo')!;

    window.addEventListener('blur', this.handleWindowBlur);
  }

  getState(out: TouchInputSnapshot): TouchInputSnapshot {
    let up = false;
    let down = false;
    let left = false;
    let right = false;
    let boost = false;
    let fire = false;
    let rocket = false;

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
        case 'rocket':
          rocket = true;
          break;
      }
    }

    out.pitch = (up ? 1 : 0) - (down ? 1 : 0);
    out.turn = (right ? 1 : 0) - (left ? 1 : 0);
    out.boost = boost;
    out.fire = fire;
    out.rocket = rocket;
    return out;
  }

  updateHeatVisual(heat: number, overheated: boolean): void {
    const clamped = Math.max(0, Math.min(1, heat));
    const offset = HEAT_RING_CIRCUMFERENCE * (1 - clamped);
    this.heatFgEl.style.strokeDashoffset = offset.toFixed(2);
    this.fireBtnEl.classList.toggle('overheated', overheated);
    this.fireSubEl.textContent = overheated ? '过热' : clamped > 0.72 ? '高温' : '';
  }

  updateRocketVisual(ammo: number, maxAmmo: number, reloading: boolean, progress: number): void {
    const clamped = Math.max(0, Math.min(1, progress));
    const offset = ROCKET_RING_CIRCUMFERENCE * (1 - clamped);
    this.rocketFgEl.style.strokeDashoffset = offset.toFixed(2);
    this.rocketBtnEl.classList.toggle('reloading', reloading);
    this.rocketAmmoEl.textContent = reloading ? '装填' : `${ammo}/${maxAmmo}`;
  }

  syncExternalHighlights(
    pitch: number,
    turn: number,
    boostActive: boolean,
    fireActive: boolean,
    rocketActive: boolean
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
    sync('rocket', rocketActive);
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
