import * as THREE from 'three';

export type DestroyerTurretMode = 'main' | 'aa';

export interface DestroyerMarker {
  readonly worldPos: THREE.Vector3;
  readonly kind: 'ship' | 'plane';
  readonly label: string;
}

export interface DestroyerHudUpdate {
  readonly turretMode: DestroyerTurretMode;
  readonly hp: number;
  readonly maxHp: number;
  readonly throttle: number; // -1..+1
  readonly speedMs: number;
  readonly headingDeg: number;
  readonly wave: number;
  readonly totalWaves: number;
  readonly score: number;
  readonly shipsLeft: number;
  readonly planesLeft: number;
  readonly heat01: number;
  readonly overheated: boolean;
  readonly reload01: number;
  readonly zoomed: boolean;
  readonly aiStatus: string;
  readonly leadScreenPos: { x: number; y: number } | null;
  readonly markers: readonly DestroyerMarker[];
  readonly camera: THREE.PerspectiveCamera;
}

export interface DestroyerTouchSnapshot {
  rudder: number; // -1 left, +1 right
  throttleDelta: number; // -1 reverse, +1 ahead
  fire: boolean;
  zoom: boolean;
}

/**
 * Self-contained HUD & multi-touch helm/gunnery controls for Destroyer Mode.
 * Uses dedicated `.naval-*` CSS rules without touching aircraft or coastal HUDs.
 */
export class DestroyerHUD {
  readonly root: HTMLElement;

  private readonly objectiveEl: HTMLElement;
  private readonly infoEl: HTMLElement;
  private readonly hpFillEl: HTMLElement;
  private readonly aiBadgeEl: HTMLElement;
  private readonly reticleEl: HTMLElement;
  private readonly leadPipEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly damageFlashEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly weaponLabelEl: HTMLElement;
  private readonly weaponFillEl: HTMLElement;
  private readonly turretBtns: Record<DestroyerTurretMode, HTMLButtonElement>;
  private readonly markerPool: HTMLElement[] = [];
  private readonly stickZoneEl: HTMLElement;
  private readonly stickKnobEl: HTMLElement;
  private readonly fireBtnEl: HTMLButtonElement;
  private readonly zoomBtnEl: HTMLButtonElement;

  private toastTimer = 0;
  private hitTimer = 0;
  private flashTimer = 0;

  private stickPointerId: number | null = null;
  private stickCX = 0;
  private stickCY = 0;
  private stickR = 40;
  private stickRudder = 0;
  private stickThrottle = 0;
  private touchFire = false;
  private touchZoom = false;
  private firePointerId: number | null = null;
  private zoomPointerId: number | null = null;
  private readonly tmpProj = new THREE.Vector3();

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.stickPointerId) {
      this.stickPointerId = null;
      this.stickRudder = 0;
      this.stickThrottle = 0;
      this.stickKnobEl.style.transform = 'translate(-50%, -50%)';
    }
    if (e.pointerId === this.firePointerId) {
      this.firePointerId = null;
      this.touchFire = false;
      this.fireBtnEl.classList.remove('active');
    }
    if (e.pointerId === this.zoomPointerId) {
      this.zoomPointerId = null;
      this.touchZoom = false;
      this.zoomBtnEl.classList.remove('active');
    }
  };

  private readonly onStickDown = (e: PointerEvent): void => {
    if (this.stickPointerId !== null) return;
    e.preventDefault();
    this.stickPointerId = e.pointerId;
    const rect = this.stickZoneEl.getBoundingClientRect();
    this.stickCX = rect.left + rect.width * 0.5;
    this.stickCY = rect.top + rect.height * 0.5;
    this.stickR = Math.max(24, rect.width * 0.36);
    this.updateStick(e.clientX, e.clientY);
  };

  private readonly onWindowPointerMove = (e: PointerEvent): void => {
    if (e.pointerId === this.stickPointerId) {
      this.updateStick(e.clientX, e.clientY);
    }
  };

  constructor(
    parent: HTMLElement,
    onSelectTurret: (mode: DestroyerTurretMode) => void,
    onTogglePause: () => void,
    onToggleFullscreen: () => void
  ) {
    this.root = document.createElement('div');
    this.root.className = 'naval-hud hidden';
    this.root.innerHTML = `
      <div class="naval-markers"></div>
      <div class="naval-reticle" aria-hidden="true">
        <span class="nr-ring"></span>
        <span class="nr-dot"></span>
      </div>
      <div class="naval-lead-pip" aria-hidden="true"></div>
      <div class="naval-hitmarker" aria-hidden="true"></div>
      <div class="naval-damage-flash" aria-hidden="true"></div>
      <div class="naval-top-left">
        <div class="naval-panel">
          <div class="naval-info" data-field="info"></div>
          <div class="naval-hp-track"><div class="naval-hp-fill" data-field="hp-fill"></div></div>
        </div>
      </div>
      <div class="naval-top-center">
        <div class="naval-objective" data-field="objective"></div>
      </div>
      <div class="naval-top-right">
        <button type="button" class="icon-btn" data-btn="fs" aria-label="切换全屏">⛶</button>
        <button type="button" class="icon-btn" data-btn="pause" aria-label="暂停">⏸</button>
      </div>
      <div class="naval-toast" data-field="toast"></div>
      <div class="naval-bottom-left">
        <div class="naval-stick" role="application" aria-label="操舵与车钟摇杆">
          <div class="naval-stick-knob"></div>
        </div>
      </div>
      <div class="naval-bottom-center">
        <div class="naval-turret-bar" role="group" aria-label="炮塔切换">
          <button type="button" class="naval-turret-btn" data-turret="main"><span class="naval-key">1</span>主炮<small>打敌舰</small></button>
          <button type="button" class="naval-turret-btn" data-turret="aa"><span class="naval-key">2</span>防空炮<small>打敌机</small></button>
        </div>
        <div class="naval-status-row">
          <span class="naval-ai-badge" data-field="ai-badge">AI 就绪</span>
          <div class="naval-weapon-track"><div class="naval-weapon-fill" data-field="weapon-fill"></div></div>
          <span class="naval-weapon-label" data-field="weapon-label">就绪</span>
        </div>
      </div>
      <div class="naval-bottom-right">
        <button type="button" class="naval-zoom-btn" data-btn="zoom"><span class="naval-key">Z</span>瞄具</button>
        <button type="button" class="naval-fire-btn" data-btn="fire"><span>开火</span><small class="naval-key">Space</small></button>
      </div>
    `;
    parent.appendChild(this.root);

    this.objectiveEl = this.root.querySelector('[data-field="objective"]')!;
    this.infoEl = this.root.querySelector('[data-field="info"]')!;
    this.hpFillEl = this.root.querySelector('[data-field="hp-fill"]')!;
    this.aiBadgeEl = this.root.querySelector('[data-field="ai-badge"]')!;
    this.reticleEl = this.root.querySelector('.naval-reticle')!;
    this.leadPipEl = this.root.querySelector('.naval-lead-pip')!;
    this.hitmarkerEl = this.root.querySelector('.naval-hitmarker')!;
    this.damageFlashEl = this.root.querySelector('.naval-damage-flash')!;
    this.toastEl = this.root.querySelector('[data-field="toast"]')!;
    this.weaponLabelEl = this.root.querySelector('[data-field="weapon-label"]')!;
    this.weaponFillEl = this.root.querySelector('[data-field="weapon-fill"]')!;
    this.stickZoneEl = this.root.querySelector('.naval-stick')!;
    this.stickKnobEl = this.root.querySelector('.naval-stick-knob')!;
    this.fireBtnEl = this.root.querySelector('[data-btn="fire"]')!;
    this.zoomBtnEl = this.root.querySelector('[data-btn="zoom"]')!;

    const markersContainer = this.root.querySelector('.naval-markers')!;
    for (let i = 0; i < 8; i++) {
      const el = document.createElement('div');
      el.className = 'naval-marker';
      el.style.display = 'none';
      markersContainer.appendChild(el);
      this.markerPool.push(el);
    }

    this.turretBtns = {
      main: this.root.querySelector('[data-turret="main"]')!,
      aa: this.root.querySelector('[data-turret="aa"]')!,
    };
    this.turretBtns.main.addEventListener('click', (e) => {
      e.stopPropagation();
      this.turretBtns.main.blur();
      onSelectTurret('main');
    });
    this.turretBtns.aa.addEventListener('click', (e) => {
      e.stopPropagation();
      this.turretBtns.aa.blur();
      onSelectTurret('aa');
    });
    this.root.querySelector('[data-btn="pause"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      onTogglePause();
    });
    this.root.querySelector('[data-btn="fs"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggleFullscreen();
    });

    this.stickZoneEl.addEventListener('pointerdown', this.onStickDown);
    this.fireBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.firePointerId = e.pointerId;
      this.touchFire = true;
      this.fireBtnEl.classList.add('active');
    });
    this.zoomBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.zoomPointerId = e.pointerId;
      this.touchZoom = true;
      this.zoomBtnEl.classList.add('active');
    });

    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
  }

  private updateStick(clientX: number, clientY: number): void {
    const dx = clientX - this.stickCX;
    const dy = clientY - this.stickCY;
    const len = Math.hypot(dx, dy);
    const scale = len > this.stickR ? this.stickR / len : 1;
    const cx = dx * scale;
    const cy = dy * scale;
    const nx = cx / this.stickR;
    const ny = cy / this.stickR;
    this.stickRudder = Math.abs(nx) < 0.08 ? 0 : nx;
    this.stickThrottle = Math.abs(ny) < 0.12 ? 0 : -ny;
    this.stickKnobEl.style.transform = `translate(calc(-50% + ${cx}px), calc(-50% + ${cy}px))`;
  }

  getTouchSnapshot(out: DestroyerTouchSnapshot): void {
    out.rudder = this.stickRudder;
    out.throttleDelta = this.stickThrottle;
    out.fire = this.touchFire;
    out.zoom = this.touchZoom;
  }

  resetTouch(): void {
    this.stickPointerId = null;
    this.firePointerId = null;
    this.zoomPointerId = null;
    this.stickRudder = 0;
    this.stickThrottle = 0;
    this.touchFire = false;
    this.touchZoom = false;
    this.stickKnobEl.style.transform = 'translate(-50%, -50%)';
    this.fireBtnEl.classList.remove('active');
    this.zoomBtnEl.classList.remove('active');
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  showToast(text: string, durationSec = 2.0): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('visible');
    this.toastTimer = durationSec;
  }

  triggerHitmarker(): void {
    this.hitTimer = 0.14;
    this.hitmarkerEl.classList.add('active');
  }

  triggerDamageFlash(): void {
    this.flashTimer = 0.28;
    this.damageFlashEl.classList.add('active');
  }

  reset(): void {
    this.resetTouch();
    this.toastTimer = 0;
    this.hitTimer = 0;
    this.flashTimer = 0;
    this.toastEl.classList.remove('visible');
    this.hitmarkerEl.classList.remove('active');
    this.damageFlashEl.classList.remove('active');
  }

  update(dt: number, data: DestroyerHudUpdate): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('visible');
    }
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) this.hitmarkerEl.classList.remove('active');
    }
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.damageFlashEl.classList.remove('active');
    }

    const hpPct = Math.max(0, Math.min(100, Math.round((data.hp / data.maxHp) * 100)));
    const knots = Math.round(data.speedMs * 1.1);
    const thrLabel =
      data.throttle > 0.7 ? '全速' :
      data.throttle > 0.2 ? '前进' :
      data.throttle < -0.2 ? '倒车' : '停车';

    this.infoEl.textContent =
      `HP ${hpPct}% · ${knots}节 (${thrLabel}) · ${Math.round(data.headingDeg)}° · 分 ${data.score}`;
    this.hpFillEl.style.width = `${hpPct}%`;
    this.hpFillEl.classList.toggle('low', hpPct < 35);

    this.objectiveEl.textContent =
      `⚓ 太平洋海战 · 波次 ${data.wave}/${data.totalWaves} · 敌舰 ${data.shipsLeft} · 敌机 ${data.planesLeft}`;

    this.turretBtns.main.classList.toggle('active', data.turretMode === 'main');
    this.turretBtns.main.setAttribute('aria-pressed', String(data.turretMode === 'main'));
    this.turretBtns.aa.classList.toggle('active', data.turretMode === 'aa');
    this.turretBtns.aa.setAttribute('aria-pressed', String(data.turretMode === 'aa'));

    this.aiBadgeEl.textContent = data.aiStatus;
    this.reticleEl.dataset.turret = data.turretMode;
    this.reticleEl.classList.toggle('zoomed', data.zoomed);

    if (data.turretMode === 'main') {
      const pct = Math.round((1 - data.reload01) * 100);
      this.weaponLabelEl.textContent = data.reload01 > 0.02 ? `装填 ${pct}%` : '主炮就绪';
      this.weaponFillEl.style.width = `${pct}%`;
      this.weaponFillEl.classList.toggle('overheat', data.reload01 > 0.02);
    } else {
      const pct = Math.round(data.heat01 * 100);
      this.weaponLabelEl.textContent = data.overheated ? '散热中' : `炮温 ${pct}%`;
      this.weaponFillEl.style.width = `${pct}%`;
      this.weaponFillEl.classList.toggle('overheat', data.overheated);
    }

    if (data.leadScreenPos) {
      this.leadPipEl.style.display = 'block';
      this.leadPipEl.style.transform = `translate(${data.leadScreenPos.x}px, ${data.leadScreenPos.y}px)`;
    } else {
      this.leadPipEl.style.display = 'none';
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let used = 0;
    for (let i = 0; i < data.markers.length && used < this.markerPool.length; i++) {
      const m = data.markers[i];
      this.tmpProj.copy(m.worldPos).project(data.camera);
      if (this.tmpProj.z > 1 || this.tmpProj.z < -1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * vw;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * vh;
      if (sx < 12 || sx > vw - 12 || sy < 12 || sy > vh - 12) continue;
      const el = this.markerPool[used++];
      el.style.display = 'block';
      el.className = `naval-marker kind-${m.kind}`;
      el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
      el.textContent = m.label;
    }
    for (let i = used; i < this.markerPool.length; i++) {
      this.markerPool[i].style.display = 'none';
    }
  }

  dispose(): void {
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
    this.stickZoneEl.removeEventListener('pointerdown', this.onStickDown);
    this.root.remove();
  }
}
