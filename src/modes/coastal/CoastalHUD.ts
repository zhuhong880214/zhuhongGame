import * as THREE from 'three';
import { COASTAL_STATIONS, type CoastalStationId } from './CoastalEntities';

export type CoastalVariant = 'aa' | 'beach';

export interface CoastalTargetMarker {
  readonly worldPos: THREE.Vector3;
  readonly kind: 'plane' | 'ship' | 'craft' | 'troop';
  readonly label: string;
}

export interface CoastalHudUpdate {
  readonly station: CoastalStationId;
  readonly baseHp: number;
  readonly wave: number;
  readonly totalWaves: number;
  readonly score: number;
  readonly bestScore?: number; // Current mode's own persisted best score (read-only display)
  readonly enemiesLeft: number;
  readonly shipsLeft: number;
  readonly craftLeft: number;
  readonly troopsLeft: number;
  readonly heat01: number;
  readonly overheated: boolean;
  readonly reload01: number; // 0 = ready, 1 = just fired
  readonly zoomed: boolean;
  readonly leadScreenPos: { x: number; y: number } | null;
  readonly markers: readonly CoastalTargetMarker[];
  readonly camera: THREE.PerspectiveCamera;
}

export interface CoastalTouchSnapshot {
  yaw: number;
  elev: number;
  fire: boolean;
  zoom: boolean;
}

/**
 * Self-contained HUD & multi-touch controls for split AA and Beach Defense modes.
 * Keeps existing aircraft HUD and main.css rules completely untouched.
 */
export class CoastalHUD {
  readonly root: HTMLElement;

  private readonly variant: CoastalVariant;
  private readonly allowedStations: readonly CoastalStationId[];
  private readonly objectiveEl: HTMLElement;
  private readonly infoEl: HTMLElement;
  private readonly bestEl: HTMLElement;
  private readonly reticleEl: HTMLElement;
  private readonly leadPipEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly damageFlashEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly weaponBarFillEl: HTMLElement;
  private readonly weaponLabelEl: HTMLElement;
  private readonly stationBtns: Partial<Record<CoastalStationId, HTMLButtonElement>> = {};
  private readonly markerPool: HTMLElement[] = [];
  private readonly stickKnobEl: HTMLElement;
  private readonly stickZoneEl: HTMLElement;
  private readonly fireBtnEl: HTMLButtonElement;
  private readonly zoomBtnEl: HTMLButtonElement;
  private readonly muteBtnEl: HTMLButtonElement;

  private toastTimer = 0;
  private hitTimer = 0;
  private flashTimer = 0;
  private stickPointerId: number | null = null;
  private stickCenterX = 0;
  private stickCenterY = 0;
  private stickRadius = 40;
  private stickYaw = 0;
  private stickElev = 0;
  private touchFire = false;
  private touchZoom = false;
  private firePointerId: number | null = null;
  private zoomPointerId: number | null = null;

  private readonly tmpProj = new THREE.Vector3();

  private readonly onWindowPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.stickPointerId) {
      this.stickPointerId = null;
      this.stickYaw = 0;
      this.stickElev = 0;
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
    this.stickCenterX = rect.left + rect.width * 0.5;
    this.stickCenterY = rect.top + rect.height * 0.5;
    this.stickRadius = Math.max(24, rect.width * 0.36);
    this.updateStick(e.clientX, e.clientY);
  };

  private readonly onWindowPointerMove = (e: PointerEvent): void => {
    if (e.pointerId === this.stickPointerId) {
      this.updateStick(e.clientX, e.clientY);
    }
  };

  constructor(
    parent: HTMLElement,
    variant: CoastalVariant,
    allowedStations: readonly CoastalStationId[],
    onSelectStation: (station: CoastalStationId) => void,
    onTogglePause: () => void,
    onToggleFullscreen: () => void,
    onToggleMute?: () => boolean
  ) {
    this.variant = variant;
    this.allowedStations = allowedStations;
    this.root = document.createElement('div');
    this.root.className = 'coastal-hud hidden';

    const showStationBar = allowedStations.length > 1;
    const stationBtnsHtml = allowedStations
      .map((id, i) => {
        const s = COASTAL_STATIONS[id];
        return `<button type="button" class="coastal-station-btn" data-station="${id}"><span class="coastal-key">${i + 1}</span>${s.shortLabel}<small>${s.targetHint}</small></button>`;
      })
      .join('');

    this.root.innerHTML = `
      <div class="coastal-markers"></div>
      <div class="coastal-reticle" aria-hidden="true">
        <span class="r-ring"></span>
        <span class="r-dot"></span>
      </div>
      <div class="coastal-lead-pip" aria-hidden="true"></div>
      <div class="coastal-hitmarker" aria-hidden="true"></div>
      <div class="coastal-damage-flash" aria-hidden="true"></div>
      <div class="coastal-top-left">
        <div class="coastal-info" data-field="info"></div>
        <div class="coastal-best" data-field="best"></div>
      </div>
      <div class="coastal-top-center">
        <div class="coastal-objective" data-field="objective"></div>
      </div>
      <div class="coastal-top-right">
        <button type="button" class="icon-btn coastal-mute-btn" data-btn="mute" aria-label="静音切换" aria-pressed="false">🔊</button>
        <button type="button" class="icon-btn" data-btn="fs" aria-label="切换全屏">⛶</button>
        <button type="button" class="icon-btn" data-btn="pause" aria-label="暂停">⏸</button>
      </div>
      <div class="coastal-toast" data-field="toast"></div>
      <div class="coastal-bottom-left">
        <div class="coastal-stick" role="application" aria-label="炮塔瞄准摇杆">
          <div class="coastal-stick-knob"></div>
        </div>
      </div>
      <div class="coastal-bottom-center">
        ${showStationBar ? `<div class="coastal-station-bar" role="group" aria-label="阵地切换">${stationBtnsHtml}</div>` : ''}
        <div class="coastal-weapon-bar">
          <span class="coastal-weapon-label" data-field="weapon-label">就绪</span>
          <div class="coastal-weapon-track"><div class="coastal-weapon-fill" data-field="weapon-fill"></div></div>
        </div>
      </div>
      <div class="coastal-bottom-right">
        <button type="button" class="coastal-zoom-btn" data-btn="zoom"><span class="coastal-key">Z</span>瞄具</button>
        <button type="button" class="coastal-fire-btn" data-btn="fire"><span>开火</span><small class="coastal-key">Space</small></button>
      </div>
    `;
    parent.appendChild(this.root);

    this.objectiveEl = this.root.querySelector('[data-field="objective"]')!;
    this.infoEl = this.root.querySelector('[data-field="info"]')!;
    this.bestEl = this.root.querySelector('[data-field="best"]')!;
    this.reticleEl = this.root.querySelector('.coastal-reticle')!;
    this.leadPipEl = this.root.querySelector('.coastal-lead-pip')!;
    this.hitmarkerEl = this.root.querySelector('.coastal-hitmarker')!;
    this.damageFlashEl = this.root.querySelector('.coastal-damage-flash')!;
    this.toastEl = this.root.querySelector('[data-field="toast"]')!;
    this.weaponLabelEl = this.root.querySelector('[data-field="weapon-label"]')!;
    this.weaponBarFillEl = this.root.querySelector('[data-field="weapon-fill"]')!;
    this.stickZoneEl = this.root.querySelector('.coastal-stick')!;
    this.stickKnobEl = this.root.querySelector('.coastal-stick-knob')!;
    this.fireBtnEl = this.root.querySelector('[data-btn="fire"]')!;
    this.zoomBtnEl = this.root.querySelector('[data-btn="zoom"]')!;

    const markersContainer = this.root.querySelector('.coastal-markers')!;
    for (let i = 0; i < 8; i++) {
      const el = document.createElement('div');
      el.className = 'coastal-marker';
      el.style.display = 'none';
      const diamond = document.createElement('span');
      diamond.className = 'm-diamond';
      diamond.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'm-label';
      el.appendChild(diamond);
      el.appendChild(label);
      markersContainer.appendChild(el);
      this.markerPool.push(el);
    }

    for (const id of allowedStations) {
      const btn = this.root.querySelector<HTMLButtonElement>(`[data-station="${id}"]`);
      if (!btn) continue;
      this.stationBtns[id] = btn;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        btn.blur();
        onSelectStation(id);
      });
    }
    this.muteBtnEl = this.root.querySelector<HTMLButtonElement>('[data-btn="mute"]')!;
    if (onToggleMute) {
      this.muteBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.muteBtnEl.blur();
        const muted = onToggleMute();
        this.setMuted(muted);
      });
    } else {
      this.muteBtnEl.style.display = 'none';
    }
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
    const dx = clientX - this.stickCenterX;
    const dy = clientY - this.stickCenterY;
    const len = Math.hypot(dx, dy);
    const maxR = this.stickRadius;
    const scale = len > maxR ? maxR / len : 1;
    const cx = dx * scale;
    const cy = dy * scale;
    const nx = cx / maxR;
    const ny = cy / maxR;
    this.stickYaw = Math.abs(nx) < 0.08 ? 0 : -nx; // right drag = yaw right (negative Y rotation)
    this.stickElev = Math.abs(ny) < 0.08 ? 0 : -ny; // up drag = raise elevation
    this.stickKnobEl.style.transform = `translate(calc(-50% + ${cx}px), calc(-50% + ${cy}px))`;
  }

  getTouchSnapshot(out: CoastalTouchSnapshot): void {
    out.yaw = this.stickYaw;
    out.elev = this.stickElev;
    out.fire = this.touchFire;
    out.zoom = this.touchZoom;
  }

  resetTouch(): void {
    this.stickPointerId = null;
    this.firePointerId = null;
    this.zoomPointerId = null;
    this.stickYaw = 0;
    this.stickElev = 0;
    this.touchFire = false;
    this.touchZoom = false;
    this.stickKnobEl.style.transform = 'translate(-50%, -50%)';
    this.fireBtnEl.classList.remove('active');
    this.zoomBtnEl.classList.remove('active');
  }

  setMuted(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? '🔇' : '🔊';
    this.muteBtnEl.setAttribute('aria-pressed', String(muted));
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

  update(dt: number, data: CoastalHudUpdate): void {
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

    const hpCeil = Math.max(0, Math.ceil(data.baseHp));
    this.objectiveEl.textContent =
      this.variant === 'aa'
        ? `🛡 福特岛防空阵地 ${hpCeil}% · 波次 ${data.wave}/${data.totalWaves}`
        : `🏖️ 福特岛滩头防线 ${hpCeil}% · 波次 ${data.wave}/${data.totalWaves}`;
    this.objectiveEl.classList.toggle('warn', hpCeil < 55 && hpCeil >= 25);
    this.objectiveEl.classList.toggle('crit', hpCeil < 25);

    this.infoEl.textContent =
      this.variant === 'aa'
        ? `得分 ${data.score} · 敌机 ${data.enemiesLeft}`
        : `得分 ${data.score} · 舰 ${data.shipsLeft} · 艇 ${data.craftLeft} · 兵 ${data.troopsLeft}`;
    const hasBest = typeof data.bestScore === 'number' && data.bestScore > 0;
    this.bestEl.textContent = hasBest ? `本模式最高分 ${data.bestScore}` : '';
    this.bestEl.classList.toggle('visible', hasBest);

    for (const id of this.allowedStations) {
      const btn = this.stationBtns[id];
      if (!btn) continue;
      btn.classList.toggle('active', id === data.station);
      btn.setAttribute('aria-pressed', String(id === data.station));
    }

    this.reticleEl.dataset.station = data.station;
    this.reticleEl.classList.toggle('zoomed', data.zoomed);

    if (data.station === 'artillery') {
      const pct = Math.round((1 - data.reload01) * 100);
      this.weaponLabelEl.textContent = data.reload01 > 0.02 ? `重炮装填 ${pct}%` : '重炮就绪';
      this.weaponBarFillEl.style.width = `${pct}%`;
      this.weaponBarFillEl.classList.toggle('overheat', data.reload01 > 0.02);
    } else {
      const pct = Math.round(data.heat01 * 100);
      this.weaponLabelEl.textContent = data.overheated ? '过热散热中' : `枪管温度 ${pct}%`;
      this.weaponBarFillEl.style.width = `${pct}%`;
      this.weaponBarFillEl.classList.toggle('overheat', data.overheated);
    }

    if (data.leadScreenPos) {
      this.leadPipEl.style.display = 'block';
      this.leadPipEl.style.transform = `translate(${data.leadScreenPos.x}px, ${data.leadScreenPos.y}px)`;
    } else {
      this.leadPipEl.style.display = 'none';
    }

    // World-space target markers: diamonds for all, text labels for nearest targets only,
    // vertically staggered per screen direction and kept clear of center / touch controls.
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vmin = Math.min(vw, vh);
    const rowStep = Math.round(Math.min(18, Math.max(13, vmin * 0.038)));
    const maxLabeled = 4;
    const maxStaggerRows = 3;
    const centerGuardX = Math.min(64, vw * 0.085);
    const centerGuardY = Math.min(52, vh * 0.14);
    const controlGuardX = vw * 0.23;
    const controlGuardY = vh * 0.58;
    const topGuard = Math.max(34, vmin * 0.095);
    const bottomGuard = Math.max(30, vmin * 0.085);

    const placed: {
      readonly worldPos: THREE.Vector3;
      readonly kind: CoastalTargetMarker['kind'];
      readonly label: string;
      readonly sx: number;
      readonly sy: number;
    }[] = [];
    for (const m of data.markers) {
      this.tmpProj.copy(m.worldPos).project(data.camera);
      if (this.tmpProj.z > 1 || this.tmpProj.z < -1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * vw;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * vh;
      if (sx < 16 || sx > vw - 16 || sy < 12 || sy > vh - 12) continue;
      if (Math.abs(sx - vw * 0.5) < centerGuardX && Math.abs(sy - vh * 0.5) < centerGuardY) continue;
      if (sy > controlGuardY && (sx < controlGuardX || sx > vw - controlGuardX)) continue;
      placed.push({ worldPos: m.worldPos, kind: m.kind, label: m.label, sx, sy });
    }

    placed.sort(
      (a, b) =>
        a.worldPos.distanceToSquared(data.camera.position) -
        b.worldPos.distanceToSquared(data.camera.position)
    );
    const labelBoxes: { x: number; y: number; w: number; h: number }[] = [];
    let used = 0;
    for (const m of placed) {
      if (used >= this.markerPool.length) break;
      const el = this.markerPool[used++];
      let showLabel = labelBoxes.length < maxLabeled;
      let y = Math.max(topGuard, Math.min(vh - bottomGuard, m.sy));
      if (showLabel) {
        const approxW = Math.max(44, m.label.length * 10 + 18);
        const approxH = 15;
        const overlaps = (cy: number): boolean =>
          labelBoxes.some(
            (b) =>
              Math.abs(b.x - m.sx) < (b.w + approxW) * 0.5 + 2 &&
              Math.abs(b.y - cy) < (b.h + approxH) * 0.5 + 2
          );
        let row = 0;
        while (row < maxStaggerRows && overlaps(y)) {
          y = Math.max(topGuard, y - rowStep);
          row++;
        }
        if (overlaps(y)) showLabel = false;
        else labelBoxes.push({ x: m.sx, y, w: approxW, h: approxH });
      }
      el.style.display = 'block';
      el.className = `coastal-marker kind-${m.kind}${showLabel ? '' : ' icon-only'}`;
      el.style.left = `${Math.round(m.sx)}px`;
      el.style.top = `${Math.round(y)}px`;
      if (showLabel) el.querySelector<HTMLElement>('.m-label')!.textContent = m.label;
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
