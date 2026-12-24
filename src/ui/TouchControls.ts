export type TouchAction = 'boost' | 'fire' | 'rocket';

export interface TouchInputSnapshot {
  pitch: number;
  turn: number;
  boost: boolean;
  fire: boolean;
  rocket: boolean;
}

const HEAT_RING_CIRCUMFERENCE = 2 * Math.PI * 52;
const ROCKET_RING_CIRCUMFERENCE = 2 * Math.PI * 36;
const JOYSTICK_DEADZONE = 0.12;
const JOYSTICK_TRAVEL_RATIO = 0.62; // max knob travel relative to base radius

/**
 * Multi-touch Pointer Events controller (V3 §2.2) with:
 * - Analog 360° virtual joystick (isolated joystickPointerId, clamps drag cleanly even outside ring)
 * - Standalone circular Boost button (top-right beside Flight Info panel)
 * - Dual right-hand fire cluster: Unguided Rockets + Machine Gun
 */
export class TouchControls {
  readonly joystickEl: HTMLElement;
  readonly boostClusterEl: HTMLElement;
  readonly fireClusterEl: HTMLElement;

  private readonly knobEl: HTMLElement;
  private readonly dirLabels: Record<'up' | 'down' | 'left' | 'right', HTMLElement>;
  private readonly buttons = new Map<TouchAction, HTMLButtonElement>();
  private readonly activePointers = new Map<number, TouchAction>();

  private joystickPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private joyMaxRadius = 48;
  private joyTurn = 0; // [-1, 1] right positive
  private joyPitch = 0; // [-1, 1] up positive

  private readonly heatFgEl: SVGCircleElement;
  private readonly fireBtnEl: HTMLButtonElement;
  private readonly fireSubEl: HTMLElement;
  private readonly rocketBtnEl: HTMLButtonElement;
  private readonly rocketFgEl: SVGCircleElement;
  private readonly rocketAmmoEl: HTMLElement;

  private readonly onJoystickDown = (e: PointerEvent): void => {
    if (this.joystickPointerId !== null) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = this.joystickEl.getBoundingClientRect();
    this.joyCenterX = rect.left + rect.width * 0.5;
    this.joyCenterY = rect.top + rect.height * 0.5;
    this.joyMaxRadius = Math.max(28, (rect.width * 0.5) * JOYSTICK_TRAVEL_RATIO);
    this.joystickPointerId = e.pointerId;

    try {
      this.joystickEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture
    }

    this.joystickEl.classList.add('dragging');
    this.updateJoystickFromPoint(e.clientX, e.clientY);
  };

  private readonly onJoystickMove = (e: PointerEvent): void => {
    if (this.joystickPointerId !== e.pointerId) return;
    e.preventDefault();
    this.updateJoystickFromPoint(e.clientX, e.clientY);
  };

  private readonly onJoystickEnd = (e: PointerEvent): void => {
    if (this.joystickPointerId !== e.pointerId) return;
    this.resetJoystick();
  };

  private readonly onButtonDown = (e: PointerEvent): void => {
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

  private readonly onButtonMove = (e: PointerEvent): void => {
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

  private readonly onButtonEnd = (e: PointerEvent): void => {
    if (this.activePointers.delete(e.pointerId)) {
      this.refreshButtonVisuals();
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.reset();
  };

  constructor(container: HTMLElement) {
    // Big Analog Joystick (inward & upward on left side matching user's big red circle)
    this.joystickEl = document.createElement('div');
    this.joystickEl.className = 'flight-joystick';
    this.joystickEl.setAttribute('role', 'application');
    this.joystickEl.setAttribute('aria-label', '飞行方向摇杆');
    this.joystickEl.innerHTML = `
      <div class="joy-ring-inner" aria-hidden="true"></div>
      <div class="joy-dir joy-dir-up" aria-hidden="true"><span>上升</span><kbd class="key-hint key-hint-joy">W</kbd></div>
      <div class="joy-dir joy-dir-down" aria-hidden="true"><span>下降</span><kbd class="key-hint key-hint-joy">S</kbd></div>
      <div class="joy-dir joy-dir-left" aria-hidden="true"><span>左转</span><kbd class="key-hint key-hint-joy">A</kbd></div>
      <div class="joy-dir joy-dir-right" aria-hidden="true"><span>右转</span><kbd class="key-hint key-hint-joy">D</kbd></div>
      <div class="joy-knob" aria-hidden="true">
        <div class="joy-knob-dot"></div>
      </div>
    `;

    // Standalone Circular Boost Button (top-right beside Flight Info panel matching small red circle)
    this.boostClusterEl = document.createElement('div');
    this.boostClusterEl.className = 'boost-cluster';
    this.boostClusterEl.innerHTML = `
      <button type="button" class="boost-btn" data-action="boost" aria-label="加速 BOOST">
        <span class="boost-btn-icon" aria-hidden="true">▲</span>
        <span class="boost-btn-label">加速</span>
        <kbd class="key-hint key-hint-boost">Shift</kbd>
      </button>
    `;

    // Bottom-Right Dual Fire Cluster: Unguided Rockets + Machine Gun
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
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <path d="M18.8 5.2c1.4-.4 3.2-.2 4 .6.8.8 1 2.6.6 4-1.2 4.1-4.8 7.6-8.4 9.2l-2.6-2.6 1.2-4.6L18.8 5.2z" fill="currentColor"/>
          <path d="M9.6 14.4L5 15.6l3.4 3.4 1.2-4.6zM13.6 18.4l-4.6 1.2 3.4 3.4 1.2-4.6z" fill="currentColor" opacity="0.82"/>
          <path d="M7.5 20.5c-1.8 1.4-2.8 3.2-2.8 3.2s1.8-1 3.2-2.8" stroke="#ffb347" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <span class="rocket-btn-label">火箭弹</span>
        <span class="rocket-meta"><span class="rocket-ammo">6/6</span><kbd class="key-hint key-hint-rocket">R</kbd></span>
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

    container.appendChild(this.joystickEl);
    container.appendChild(this.boostClusterEl);
    container.appendChild(this.fireClusterEl);

    this.knobEl = this.joystickEl.querySelector('.joy-knob')!;
    this.dirLabels = {
      up: this.joystickEl.querySelector('.joy-dir-up')!,
      down: this.joystickEl.querySelector('.joy-dir-down')!,
      left: this.joystickEl.querySelector('.joy-dir-left')!,
      right: this.joystickEl.querySelector('.joy-dir-right')!,
    };

    this.joystickEl.addEventListener('pointerdown', this.onJoystickDown);
    this.joystickEl.addEventListener('pointermove', this.onJoystickMove);
    this.joystickEl.addEventListener('pointerup', this.onJoystickEnd);
    this.joystickEl.addEventListener('pointercancel', this.onJoystickEnd);
    this.joystickEl.addEventListener('lostpointercapture', this.onJoystickEnd);
    this.joystickEl.addEventListener('contextmenu', (ev) => ev.preventDefault());

    const allBtns = container.querySelectorAll<HTMLButtonElement>('[data-action]');
    allBtns.forEach((btn) => {
      const action = btn.dataset.action as TouchAction;
      this.buttons.set(action, btn);
      btn.addEventListener('pointerdown', this.onButtonDown);
      btn.addEventListener('pointermove', this.onButtonMove);
      btn.addEventListener('pointerup', this.onButtonEnd);
      btn.addEventListener('pointercancel', this.onButtonEnd);
      btn.addEventListener('lostpointercapture', this.onButtonEnd);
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

  private updateJoystickFromPoint(clientX: number, clientY: number): void {
    let dx = clientX - this.joyCenterX;
    let dy = clientY - this.joyCenterY;
    const dist = Math.hypot(dx, dy);
    if (dist > this.joyMaxRadius) {
      const scale = this.joyMaxRadius / dist;
      dx *= scale;
      dy *= scale;
    }

    const normX = dx / this.joyMaxRadius;
    const normY = -dy / this.joyMaxRadius; // up is positive pitch
    const mag = Math.hypot(normX, normY);

    if (mag < JOYSTICK_DEADZONE) {
      this.joyTurn = 0;
      this.joyPitch = 0;
    } else {
      // Smoothly rescale past deadzone to [0, 1]
      const rescaled = Math.min(1, (mag - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE));
      this.joyTurn = (normX / mag) * rescaled;
      this.joyPitch = (normY / mag) * rescaled;
    }

    this.applyKnobTransform(dx, dy);
  }

  private applyKnobTransform(offsetX: number, offsetY: number): void {
    this.knobEl.style.transform = `translate(calc(-50% + ${offsetX.toFixed(1)}px), calc(-50% + ${offsetY.toFixed(1)}px))`;
  }

  private resetJoystick(): void {
    this.joystickPointerId = null;
    this.joyTurn = 0;
    this.joyPitch = 0;
    this.joystickEl.classList.remove('dragging');
    this.applyKnobTransform(0, 0);
  }

  getState(out: TouchInputSnapshot): TouchInputSnapshot {
    let boost = false;
    let fire = false;
    let rocket = false;

    for (const action of this.activePointers.values()) {
      switch (action) {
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

    out.pitch = this.joyPitch;
    out.turn = this.joyTurn;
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
    // Mirror keyboard directional inputs onto joystick knob when touch isn't dragging
    if (this.joystickPointerId === null) {
      const rect = this.joystickEl.getBoundingClientRect();
      const visualRadius = rect.width > 0 ? rect.width * 0.5 * JOYSTICK_TRAVEL_RATIO : 44;
      const kx = turn * visualRadius;
      const ky = -pitch * visualRadius;
      this.applyKnobTransform(kx, ky);
    }

    this.dirLabels.up.classList.toggle('active', pitch > 0.15);
    this.dirLabels.down.classList.toggle('active', pitch < -0.15);
    this.dirLabels.left.classList.toggle('active', turn < -0.15);
    this.dirLabels.right.classList.toggle('active', turn > 0.15);

    const sync = (action: TouchAction, ext: boolean): void => {
      const btn = this.buttons.get(action);
      if (!btn) return;
      btn.classList.toggle('active', ext || this.isActionHeld(action));
    };
    sync('boost', boostActive);
    sync('fire', fireActive);
    sync('rocket', rocketActive);
  }

  reset(): void {
    this.resetJoystick();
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
    this.joystickEl.removeEventListener('pointerdown', this.onJoystickDown);
    this.joystickEl.removeEventListener('pointermove', this.onJoystickMove);
    this.joystickEl.removeEventListener('pointerup', this.onJoystickEnd);
    this.joystickEl.removeEventListener('pointercancel', this.onJoystickEnd);
    this.joystickEl.removeEventListener('lostpointercapture', this.onJoystickEnd);

    this.buttons.forEach((btn) => {
      btn.removeEventListener('pointerdown', this.onButtonDown);
      btn.removeEventListener('pointermove', this.onButtonMove);
      btn.removeEventListener('pointerup', this.onButtonEnd);
      btn.removeEventListener('pointercancel', this.onButtonEnd);
      btn.removeEventListener('lostpointercapture', this.onButtonEnd);
    });
    this.activePointers.clear();
  }
}
