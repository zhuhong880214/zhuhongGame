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

interface ScreenBox {
  readonly l: number;
  readonly t: number;
  readonly r: number;
  readonly b: number;
}

const MARKER_GAP = 3;
const VIEWPORT_PAD = 4;
const MAX_LABELED = 4;
const MAX_STAGGER_STEPS = 2;

function boxesOverlap(a: ScreenBox, b: ScreenBox, gap = MARKER_GAP): boolean {
  return a.l < b.r + gap && a.r > b.l - gap && a.t < b.b + gap && a.b > b.t - gap;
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
  private readonly markerLabelEls: HTMLElement[] = [];
  private readonly markerWidthCache = new Map<string, number>();
  private measureCtx: CanvasRenderingContext2D | null = null;
  private markerMetrics: {
    readonly fontSize: number;
    readonly diamond: number;
    readonly gap: number;
    readonly padX: number;
    readonly padY: number;
    readonly lineH: number;
    readonly font: string;
  } | null = null;
  private metricsViewportKey = '';
  private guardBoxes: ScreenBox[] = [];
  private guardViewportKey = '';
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
      this.markerLabelEls.push(label);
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

  /**
   * Resolves exact marker box metrics from computed CSS once per viewport size.
   * Uses Canvas2D text measurement cached per unique label, avoiding per-frame DOM layout.
   */
  private refreshMarkerMetrics(vw: number, vh: number): void {
    const key = `${vw}x${vh}`;
    if (this.markerMetrics && this.metricsViewportKey === key) return;
    const el = this.markerPool[0];
    if (!el) return;
    const cs = getComputedStyle(el);
    const diamondCs = getComputedStyle(el.querySelector('.m-diamond')!);
    const fontSize = parseFloat(cs.fontSize) || 10;
    const lineH = parseFloat(cs.lineHeight) || fontSize * 1.15;
    this.markerMetrics = {
      fontSize,
      diamond: parseFloat(diamondCs.width) || 8,
      gap: parseFloat(cs.gap) || 3,
      padX: (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0),
      padY: (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0),
      lineH,
      font: `${cs.fontWeight} ${fontSize}px ${cs.fontFamily}`,
    };
    this.metricsViewportKey = key;
    this.markerWidthCache.clear();
    if (!this.measureCtx) this.measureCtx = document.createElement('canvas').getContext('2d');
    if (this.measureCtx) this.measureCtx.font = this.markerMetrics.font;
  }

  private measureLabelWidth(label: string): number {
    const m = this.markerMetrics;
    if (!m) return 70;
    const cached = this.markerWidthCache.get(label);
    if (cached !== undefined) return cached;
    let width: number;
    if (this.measureCtx) {
      this.measureCtx.font = m.font;
      width = this.measureCtx.measureText(label).width;
    } else {
      // CJK / ASCII fallback when Canvas2D is unavailable.
      width = 0;
      for (const ch of label) {
        width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch)
          ? m.fontSize
          : m.fontSize * 0.6;
      }
    }
    const result = Math.ceil(width + 1.5);
    this.markerWidthCache.set(label, result);
    return result;
  }

  private labelSize(label: string): { w: number; h: number } {
    const m = this.markerMetrics;
    if (!m) return { w: 76, h: 18 };
    return {
      w: Math.ceil(m.padX + m.diamond + m.gap + this.measureLabelWidth(label)),
      h: Math.ceil(Math.max(m.lineH, m.diamond) + m.padY),
    };
  }

  /** Captures fixed HUD rectangles only when viewport or visibility changes. */
  private refreshGuardBoxes(vw: number, vh: number): void {
    const hidden = this.root.classList.contains('hidden');
    const key = `${vw}x${vh}|${hidden ? 'h' : 'v'}`;
    if (this.guardViewportKey === key) return;
    this.guardViewportKey = key;
    this.guardBoxes = [];
    if (hidden) return;
    for (const sel of [
      '.coastal-top-left',
      '.coastal-top-center',
      '.coastal-top-right',
      '.coastal-bottom-left',
      '.coastal-bottom-center',
      '.coastal-bottom-right',
    ]) {
      const el = this.root.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.guardBoxes.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
      }
    }
    const guardX = Math.min(64, vw * 0.085);
    const guardY = Math.min(52, vh * 0.14);
    this.guardBoxes.push({
      l: vw * 0.5 - guardX,
      t: vh * 0.5 - guardY,
      r: vw * 0.5 + guardX,
      b: vh * 0.5 + guardY,
    });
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

    // World-space target markers: diamonds for all, text labels for nearest targets only.
    // Measured CSS boxes + bidirectional vertical stagger + fixed-HUD guards prevent overlap.
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    this.refreshMarkerMetrics(vw, vh);
    this.refreshGuardBoxes(vw, vh);
    const centerGuardX = Math.min(64, vw * 0.085);
    const centerGuardY = Math.min(52, vh * 0.14);
    const controlGuardX = vw * 0.23;
    const controlGuardY = vh * 0.58;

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
    const labelBoxes: ScreenBox[] = [];
    const blocked = (b: ScreenBox): boolean =>
      b.l < VIEWPORT_PAD ||
      b.t < VIEWPORT_PAD ||
      b.r > vw - VIEWPORT_PAD ||
      b.b > vh - VIEWPORT_PAD ||
      this.guardBoxes.some((g) => boxesOverlap(b, g)) ||
      labelBoxes.some((lb) => boxesOverlap(b, lb));

    let used = 0;
    for (const m of placed) {
      if (used >= this.markerPool.length) break;
      const el = this.markerPool[used++];
      const { w, h } = this.labelSize(m.label);
      const step = Math.ceil(h + MARKER_GAP + 1); // >= measured height + 4px clearance
      const x = Math.max(w * 0.5 + VIEWPORT_PAD, Math.min(vw - w * 0.5 - VIEWPORT_PAD, m.sx));
      const baseY = Math.max(h * 0.5 + VIEWPORT_PAD, Math.min(vh - h * 0.5 - VIEWPORT_PAD, m.sy));
      let showLabel = labelBoxes.length < MAX_LABELED;
      let y = baseY;
      let left = x;
      if (showLabel) {
        let found = false;
        for (let k = 0; k <= MAX_STAGGER_STEPS && !found; k++) {
          const offsets = k === 0 ? [0] : [-k * step, k * step];
          for (const dy of offsets) {
            const cy = baseY + dy;
            const box: ScreenBox = { l: x - w * 0.5, t: cy - h * 0.5, r: x + w * 0.5, b: cy + h * 0.5 };
            if (!blocked(box)) {
              y = cy;
              labelBoxes.push(box);
              found = true;
              break;
            }
          }
        }
        showLabel = found;
      }
      if (!showLabel) {
        const d = (this.markerMetrics?.diamond ?? 8) + 4;
        const ix = Math.max(d * 0.5 + VIEWPORT_PAD, Math.min(vw - d * 0.5 - VIEWPORT_PAD, m.sx));
        const iy = Math.max(d * 0.5 + VIEWPORT_PAD, Math.min(vh - d * 0.5 - VIEWPORT_PAD, m.sy));
        left = ix;
        y = iy;
        for (const dy of [0, -step, step]) {
          const cy = iy + dy;
          const box: ScreenBox = { l: ix - d * 0.5, t: cy - d * 0.5, r: ix + d * 0.5, b: cy + d * 0.5 };
          if (
            !labelBoxes.some((lb) => boxesOverlap(box, lb, 1)) &&
            !this.guardBoxes.some((g) => boxesOverlap(box, g, 1))
          ) {
            y = cy;
            break;
          }
        }
      }
      el.style.display = 'block';
      el.className = `coastal-marker kind-${m.kind}${showLabel ? '' : ' icon-only'}`;
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(y)}px`;
      if (showLabel) this.markerLabelEls[used - 1].textContent = m.label;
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
