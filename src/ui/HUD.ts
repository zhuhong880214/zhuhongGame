import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { CameraLookMode } from '../aircraft/AircraftCamera';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { WeaponSystem } from '../combat/WeaponSystem';
import type { FuelSystem } from '../gameplay/FuelSystem';
import type { PickupItem } from '../gameplay/PickupSystem';
import type { Ship } from '../ships/Ship';
import type { AlliedRadarBlip, SupportPhase } from '../gameplay/AlliedSupportSystem';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { getMapConfig, type MapId } from '../config/maps';
import { Radar } from './Radar';
import { TouchControls } from './TouchControls';

const MAX_LABELED_TARGETS = 6;
const NAME_HIDE_DISTANCE_M = 1500;

interface TargetMarkerEls {
  root: HTMLElement;
  label: HTMLElement;
  hpBar: HTMLElement;
  hpFill: HTMLElement;
  dist: HTMLElement;
}

interface VisibleTargetEntry {
  marker: TargetMarkerEls;
  sx: number;
  sy: number;
  dist: number;
  isShip: boolean;
  name: string;
  hpRatio: number;
  locked: boolean;
}

interface OffscreenArrowEls {
  root: HTMLElement;
  tri: HTMLElement;
  dist: HTMLElement;
}

export interface HUDSupportData {
  selectedTier: SupportTierId;
  shortLabel: string;
  stock: number;
  phase: SupportPhase;
  holdProgress: number;
  cooldownRemaining: number;
  cooldownTotal: number;
  escortRemaining: number;
  escortTotal: number;
  radarBlips: readonly AlliedRadarBlip[];
}

export interface HUDStageData {
  mapId: MapId;
  wave: number;
  totalWaves: number;
  baseHp: number;
  aboveCeiling?: boolean;
}

export interface HUDUpdateData {
  player: PlayerAircraft;
  enemies: readonly EnemyAircraft[];
  ships: readonly Ship[];
  pickups: readonly PickupItem[];
  camera: THREE.PerspectiveCamera;
  weapons: WeaponSystem;
  fuel: FuelSystem;
  score: number;
  aliveEnemies: number;
  totalEnemies: number;
  aliveShips: number;
  totalShips: number;
  outOfBounds: boolean;
  graceRemaining: number;
  pitchInput: number;
  turnInput: number;
  boostActive: boolean;
  fireActive: boolean;
  rocketActive: boolean;
  lookMode: CameraLookMode;
  timeSec: number;
  support: HUDSupportData;
  stage: HUDStageData;
}

export class HUD {
  readonly root: HTMLElement;
  readonly touchControls: TouchControls;
  readonly radar: Radar;

  private readonly speedEl: HTMLElement;
  private readonly altEl: HTMLElement;
  private readonly enemiesEl: HTMLElement;
  private readonly shipsEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly fuelTextEl: HTMLElement;
  private readonly fuelFillEl: HTMLElement;
  private readonly fuelRowEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly hpFillEl: HTMLElement;
  private readonly boostBadgeEl: HTMLElement;
  private readonly emergencyBannerEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly leadReticleEl: HTMLElement;
  private readonly boundaryWarnEl: HTMLElement;
  private readonly objectivePillEl: HTMLElement;
  private readonly panelTitleEl: HTMLElement;
  private readonly damageFlashEl: HTMLElement;
  private readonly supportGlowEl: HTMLElement;
  private readonly radioSubtitleEl: HTMLElement;
  private readonly radioCallsignEl: HTMLElement;
  private readonly radioTextEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly markersLayer: HTMLElement;
  private readonly panelEl: HTMLElement;
  private readonly muteBtnEl: HTMLButtonElement;

  private readonly enemyMarkers: TargetMarkerEls[] = [];
  private readonly shipMarkers: TargetMarkerEls[] = [];
  private readonly pickupMarkers: HTMLElement[] = [];
  private readonly offscreenArrows: OffscreenArrowEls[] = [];
  private readonly placedArrowX: number[] = [0, 0, 0, 0];
  private readonly placedArrowY: number[] = [0, 0, 0, 0];
  private readonly visibleEntries: VisibleTargetEntry[] = [];
  private readonly tmpProj = new THREE.Vector3();

  private hitmarkerTimer = 0;
  private damageFlashTimer = 0;
  private supportGlowTimer = 0;
  private radioSubtitleTimer = 0;
  private toastTimer = 0;

  constructor(
    parent: HTMLElement,
    onPauseClick: () => void,
    onFullscreenClick: () => void,
    onToggleMute?: () => boolean
  ) {
    this.root = document.createElement('div');
    this.root.id = 'hud-layer';
    this.root.className = 'hidden';

    this.damageFlashEl = document.createElement('div');
    this.damageFlashEl.className = 'damage-flash';
    parent.appendChild(this.damageFlashEl);

    this.supportGlowEl = document.createElement('div');
    this.supportGlowEl.className = 'support-gold-glow';
    parent.appendChild(this.supportGlowEl);

    this.root.innerHTML = `
      <div id="markers-layer"></div>

      <svg class="gunsight" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <circle cx="24" cy="24" r="10" stroke="rgba(255,255,255,0.86)" stroke-width="1.8"/>
        <circle cx="24" cy="24" r="1.8" fill="#ffffff"/>
        <line x1="24" y1="4" x2="24" y2="12" stroke="rgba(255,255,255,0.9)" stroke-width="1.8"/>
        <line x1="24" y1="36" x2="24" y2="44" stroke="rgba(255,255,255,0.9)" stroke-width="1.8"/>
        <line x1="4" y1="24" x2="12" y2="24" stroke="rgba(255,255,255,0.9)" stroke-width="1.8"/>
        <line x1="36" y1="24" x2="44" y2="24" stroke="rgba(255,255,255,0.9)" stroke-width="1.8"/>
      </svg>

      <svg class="hitmarker" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <line x1="6" y1="6" x2="12" y2="12" stroke="#ffe066" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="26" y1="6" x2="20" y2="12" stroke="#ffe066" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="6" y1="26" x2="12" y2="20" stroke="#ffe066" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="26" y1="26" x2="20" y2="20" stroke="#ffe066" stroke-width="2.6" stroke-linecap="round"/>
      </svg>

      <div class="lead-reticle"></div>

      <div class="stage-objective-pill" aria-live="polite"></div>
      <div class="boundary-warning"></div>
      <div class="emergency-banner"></div>
      <div class="combat-toast"></div>
      <div class="radio-subtitle" aria-live="polite">
        <span class="radio-callsign"></span>
        <span class="radio-text"></span>
      </div>

      <aside class="flight-info-panel" aria-label="飞行信息">
        <div class="flight-info-header">
          <span class="flight-info-title">飞行信息</span>
          <div class="header-actions">
            <button type="button" class="icon-btn mute-btn" aria-label="静音切换" aria-pressed="false">🔊</button>
            <button type="button" class="icon-btn fs-btn" aria-label="切换全屏">⛶</button>
            <button type="button" class="pause-btn" aria-label="暂停游戏"><span>⏸</span><kbd class="key-hint key-hint-pause">Esc</kbd></button>
          </div>
        </div>
        <div class="telemetry-rows">
          <div class="telemetry-row">
            <span class="telemetry-label">速度</span>
            <span class="telemetry-val" data-field="speed">24 m/s</span>
          </div>
          <div class="telemetry-row">
            <span class="telemetry-label">高度</span>
            <span class="telemetry-val" data-field="alt">145 m</span>
          </div>
          <div class="telemetry-row row-targets">
            <span class="telemetry-label">敌机 / 敌舰</span>
            <span class="telemetry-val"><span data-field="enemies">5/5</span> · <span data-field="ships">4/4</span></span>
          </div>
          <div class="telemetry-row">
            <span class="telemetry-label">得分</span>
            <span class="telemetry-val" data-field="score">0</span>
          </div>
          <div class="telemetry-row row-fuel" data-field="fuel-wrap">
            <span class="telemetry-label">燃油</span>
            <div class="inline-bar-wrap">
              <div class="hp-bar-track"><div class="hp-bar-fill fuel-fill" data-field="fuel-fill"></div></div>
              <span class="telemetry-val bar-val" data-field="fuel-text">100%</span>
            </div>
          </div>
          <div class="hp-wrap">
            <div class="hp-label-row">
              <span>HP</span>
              <span data-field="hp-text">100</span>
            </div>
            <div class="hp-bar-track">
              <div class="hp-bar-fill" data-field="hp-fill"></div>
            </div>
          </div>
        </div>
        <div class="boost-badge">▲ BOOST / 高速耗油</div>
      </aside>
    `;

    parent.appendChild(this.root);
    this.muteBtnEl = this.root.querySelector<HTMLButtonElement>('.mute-btn')!;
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
    this.root.querySelector<HTMLButtonElement>('.fs-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      onFullscreenClick();
    });

    this.panelEl = this.root.querySelector('.flight-info-panel')!;
    this.panelTitleEl = this.root.querySelector('.flight-info-title')!;
    this.objectivePillEl = this.root.querySelector('.stage-objective-pill')!;
    this.speedEl = this.root.querySelector('[data-field="speed"]')!;
    this.altEl = this.root.querySelector('[data-field="alt"]')!;
    this.enemiesEl = this.root.querySelector('[data-field="enemies"]')!;
    this.shipsEl = this.root.querySelector('[data-field="ships"]')!;
    this.scoreEl = this.root.querySelector('[data-field="score"]')!;
    this.fuelRowEl = this.root.querySelector('[data-field="fuel-wrap"]')!;
    this.fuelTextEl = this.root.querySelector('[data-field="fuel-text"]')!;
    this.fuelFillEl = this.root.querySelector('[data-field="fuel-fill"]')!;
    this.hpTextEl = this.root.querySelector('[data-field="hp-text"]')!;
    this.hpFillEl = this.root.querySelector('[data-field="hp-fill"]')!;
    this.boostBadgeEl = this.root.querySelector('.boost-badge')!;
    this.emergencyBannerEl = this.root.querySelector('.emergency-banner')!;
    this.hitmarkerEl = this.root.querySelector('.hitmarker')!;
    this.leadReticleEl = this.root.querySelector('.lead-reticle')!;
    this.boundaryWarnEl = this.root.querySelector('.boundary-warning')!;
    this.radioSubtitleEl = this.root.querySelector('.radio-subtitle')!;
    this.radioCallsignEl = this.root.querySelector('.radio-callsign')!;
    this.radioTextEl = this.root.querySelector('.radio-text')!;
    this.toastEl = this.root.querySelector('.combat-toast')!;
    this.markersLayer = this.root.querySelector('#markers-layer')!;

    const pauseBtn = this.root.querySelector<HTMLButtonElement>('.pause-btn')!;
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onPauseClick();
    });

    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      this.enemyMarkers.push(this.createMarker('enemy-marker', false));
    }

    for (let i = 0; i < 4; i++) {
      this.shipMarkers.push(this.createMarker('enemy-marker ship-marker', true));
    }

    for (let i = 0; i < 5; i++) {
      const el = document.createElement('div');
      el.className = 'pickup-marker';
      el.innerHTML = `<span class="pickup-tag">⛽ 补给</span><span class="enemy-dist"></span>`;
      this.markersLayer.appendChild(el);
      this.pickupMarkers.push(el);
    }

    for (let i = 0; i < 4; i++) {
      const arr = document.createElement('div');
      arr.className = 'offscreen-arrow';
      arr.innerHTML = `<div class="arrow-tri"></div><span class="arrow-dist"></span>`;
      this.markersLayer.appendChild(arr);
      this.offscreenArrows.push({
        root: arr,
        tri: arr.querySelector('.arrow-tri')!,
        dist: arr.querySelector('.arrow-dist')!,
      });
    }

    this.radar = new Radar(this.root);
    this.touchControls = new TouchControls(this.root);
  }

  private createMarker(cls: string, isShip: boolean): TargetMarkerEls {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = `
      <div class="${isShip ? 'ship-tag' : 'enemy-diamond'}"></div>
      <div class="enemy-mini-hp"><div class="enemy-mini-hp-fill"></div></div>
      <div class="enemy-dist"></div>
    `;
    this.markersLayer.appendChild(el);
    return {
      root: el,
      label: el.querySelector(isShip ? '.ship-tag' : '.enemy-diamond')!,
      hpBar: el.querySelector('.enemy-mini-hp')!,
      hpFill: el.querySelector('.enemy-mini-hp-fill')!,
      dist: el.querySelector('.enemy-dist')!,
    };
  }

  setMuted(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? '🔇' : '🔊';
    this.muteBtnEl.setAttribute('aria-pressed', String(muted));
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
    if (!visible) {
      this.touchControls.reset();
      this.radar.reset();
    }
  }

  triggerHitmarker(): void {
    this.hitmarkerTimer = 0.14;
    this.hitmarkerEl.classList.add('active');
  }

  triggerDamageFlash(): void {
    this.damageFlashTimer = 0.22;
    this.damageFlashEl.classList.add('active');
  }

  triggerSupportGoldenGlow(durationSec: number = BALANCE.SUPPORT.goldenGlowDurationSec): void {
    this.supportGlowTimer = durationSec;
    this.supportGlowEl.classList.add('active');
  }

  showRadioSubtitle(callsign: string, text: string, durationSec = 3.2): void {
    this.radioCallsignEl.textContent = callsign;
    this.radioTextEl.textContent = text;
    this.radioSubtitleEl.classList.add('visible');
    this.radioSubtitleTimer = durationSec;
  }

  showToast(text: string, duration = 1.8): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
  }

  reset(): void {
    this.hitmarkerTimer = 0;
    this.damageFlashTimer = 0;
    this.supportGlowTimer = 0;
    this.radioSubtitleTimer = 0;
    this.toastTimer = 0;
    this.hitmarkerEl.classList.remove('active');
    this.damageFlashEl.classList.remove('active');
    this.supportGlowEl.classList.remove('active');
    this.radioSubtitleEl.classList.remove('visible');
    this.toastEl.classList.remove('visible');
    this.leadReticleEl.classList.remove('visible');
    this.objectivePillEl.classList.remove('visible', 'warn', 'crit');
    this.boundaryWarnEl.classList.remove('visible');
    this.emergencyBannerEl.classList.remove('visible');
    this.touchControls.reset();
    this.radar.reset();
    this.touchControls.updateHeatVisual(0, false);
    this.touchControls.updateRocketVisual(BALANCE.WEAPONS.ROCKET.initialAmmo, BALANCE.WEAPONS.ROCKET.initialAmmo, false, 1);
  }

  update(dt: number, data: HUDUpdateData): void {
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) this.hitmarkerEl.classList.remove('active');
    }
    if (this.damageFlashTimer > 0) {
      this.damageFlashTimer -= dt;
      if (this.damageFlashTimer <= 0) this.damageFlashEl.classList.remove('active');
    }
    if (this.supportGlowTimer > 0) {
      this.supportGlowTimer -= dt;
      if (this.supportGlowTimer <= 0) this.supportGlowEl.classList.remove('active');
    }
    if (this.radioSubtitleTimer > 0) {
      this.radioSubtitleTimer -= dt;
      if (this.radioSubtitleTimer <= 0) this.radioSubtitleEl.classList.remove('visible');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('visible');
    }

    // Telemetry panel & stage objective pill
    const f = data.player.flight;
    const mapCfg = getMapConfig(data.stage.mapId);
    this.panelTitleEl.textContent = mapCfg.panelTitle;
    if (mapCfg.hasCampaignDefense) {
      const hpCeil = Math.max(0, Math.ceil(data.stage.baseHp));
      if (data.stage.mapId === 'guadalcanal' && data.stage.aboveCeiling) {
        this.objectivePillEl.textContent = `⚠️ 超高防空锁定 (>240m)！压低进峡谷 · 波次 ${data.stage.wave}/${data.stage.totalWaves}`;
        this.objectivePillEl.classList.add('visible', 'crit');
        this.objectivePillEl.classList.remove('warn');
      } else if (data.stage.mapId === 'iwo_jima' && data.stage.aboveCeiling) {
        this.objectivePillEl.textContent = `🌋 火山熔岩高温区！拉升或绕行 · 波次 ${data.stage.wave}/${data.stage.totalWaves}`;
        this.objectivePillEl.classList.add('visible', 'crit');
        this.objectivePillEl.classList.remove('warn');
      } else {
        const extra = mapCfg.objectiveExtra ? ` · ${mapCfg.objectiveExtra}` : '';
        this.objectivePillEl.textContent = `${mapCfg.objectiveLabel} ${hpCeil}%${extra} · 波次 ${data.stage.wave}/${data.stage.totalWaves}`;
        this.objectivePillEl.classList.add('visible');
        this.objectivePillEl.classList.toggle('warn', hpCeil < 55 && hpCeil >= 25);
        this.objectivePillEl.classList.toggle('crit', hpCeil < 25);
      }
    } else {
      this.objectivePillEl.classList.remove('visible', 'warn', 'crit');
    }
    this.speedEl.textContent = `${Math.round(f.speed)} m/s`;
    this.altEl.textContent = `${Math.round(Math.max(0, f.position.y))} m`;
    this.enemiesEl.textContent = `${data.aliveEnemies}/${data.totalEnemies}`;
    this.shipsEl.textContent = `${data.aliveShips}/${data.totalShips}`;
    this.scoreEl.textContent = `${data.score}`;

    const fuelPct = Math.round(data.fuel.ratio * 100);
    this.fuelTextEl.textContent = `${fuelPct}%`;
    this.fuelFillEl.style.width = `${fuelPct}%`;
    this.fuelRowEl.classList.toggle('fuel-low', data.fuel.isLow);
    this.fuelFillEl.style.backgroundColor =
      fuelPct <= 20 ? 'var(--hp-low)' : fuelPct <= 45 ? 'var(--hp-warn)' : '#60c3ff';

    const hpPct = Math.round((data.player.hp / data.player.maxHp) * 100);
    this.hpTextEl.textContent = `${Math.round(data.player.hp)}`;
    this.hpFillEl.style.width = `${hpPct}%`;
    this.hpFillEl.style.backgroundColor =
      hpPct <= 30 ? 'var(--hp-low)' : hpPct <= 60 ? 'var(--hp-warn)' : 'var(--hp-green)';

    this.boostBadgeEl.classList.toggle('visible', data.boostActive && !data.fuel.inEmergency);

    if (data.fuel.inEmergency) {
      this.emergencyBannerEl.textContent = `燃油耗尽！紧急滑翔中 (${data.fuel.emergencyRemaining.toFixed(1)}s)`;
      this.emergencyBannerEl.classList.add('visible');
    } else {
      this.emergencyBannerEl.classList.remove('visible');
    }

    if (data.outOfBounds) {
      this.boundaryWarnEl.textContent = `正在离开战区，请立即返航 (${data.graceRemaining.toFixed(1)}s)`;
      this.boundaryWarnEl.classList.add('visible');
    } else {
      this.boundaryWarnEl.classList.remove('visible');
    }

    this.touchControls.updateHeatVisual(data.weapons.machineGun.heat, data.weapons.machineGun.overheated);
    const rk = data.weapons.rocketLauncher;
    this.touchControls.updateRocketVisual(rk.ammo, rk.maxAmmo, rk.reloading, rk.reloadProgress);
    const sup = data.support;
    this.touchControls.updateSupportVisual(
      sup.selectedTier,
      sup.shortLabel,
      sup.stock,
      sup.phase,
      sup.holdProgress,
      sup.cooldownRemaining,
      sup.cooldownTotal,
      sup.escortRemaining,
      sup.escortTotal
    );
    this.touchControls.syncExternalHighlights(
      data.pitchInput,
      data.turnInput,
      data.boostActive && !data.fuel.inEmergency,
      data.fireActive,
      data.rocketActive,
      sup.holdProgress > 0
    );

    this.radar.syncActiveLook(data.lookMode);
    this.radar.update(data.player, data.enemies, data.ships, data.pickups, data.timeSec, sup.radarBlips, data.stage.mapId);

    const frontView = data.lookMode === 'front';
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const marginX = Math.max(36, vw * 0.05);
    const marginY = Math.max(28, vh * 0.07);

    if (frontView && data.weapons.hasValidLead && data.weapons.lockedEnemy) {
      this.tmpProj.copy(data.weapons.leadWorldPoint).project(data.camera);
      if (this.tmpProj.z < 1 && Math.abs(this.tmpProj.x) <= 1.05 && Math.abs(this.tmpProj.y) <= 1.05) {
        this.leadReticleEl.style.left = `${(this.tmpProj.x * 0.5 + 0.5) * vw}px`;
        this.leadReticleEl.style.top = `${(-this.tmpProj.y * 0.5 + 0.5) * vh}px`;
        this.leadReticleEl.classList.add('visible');
      } else {
        this.leadReticleEl.classList.remove('visible');
      }
    } else {
      this.leadReticleEl.classList.remove('visible');
    }

    // Measure live bounding boxes of corner HUD widgets once per frame for accurate arrow avoidance
    const radarRect = this.radar.root.getBoundingClientRect();
    const joyRect = this.touchControls.joystickEl.getBoundingClientRect();
    const fireRect = this.touchControls.fireClusterEl.getBoundingClientRect();
    const supportRect = this.touchControls.supportClusterEl.getBoundingClientRect();
    const panelRect = this.panelEl.getBoundingClientRect();
    const boostRect = this.touchControls.boostClusterEl.getBoundingClientRect();

    let placedCount = 0;
    for (const arr of this.offscreenArrows) arr.root.classList.remove('visible');

    const tryPlaceArrow = (worldPos: THREE.Vector3, isShip: boolean): void => {
      if (placedCount >= this.offscreenArrows.length) return;
      const behind = this.tmpProj.z > 1;
      let nx = this.tmpProj.x;
      let ny = this.tmpProj.y;
      if (behind) {
        nx = -nx;
        ny = -ny;
      }
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;

      const halfW = vw * 0.5 - marginX;
      const halfH = vh * 0.5 - marginY;
      const tx = Math.abs(nx) > 1e-4 ? halfW / Math.abs(nx) : Infinity;
      const ty = Math.abs(ny) > 1e-4 ? halfH / Math.abs(ny) : Infinity;
      const scale = Math.min(tx, ty);

      let ex = vw * 0.5 + nx * scale;
      let ey = vh * 0.5 - ny * scale;

      const rightTopLeft = Math.min(panelRect.left, boostRect.left) - 18;
      const rightTopBottom = Math.max(panelRect.bottom, boostRect.bottom) + 14;

      if (ey < radarRect.bottom + 14 && ex < radarRect.right + 18) {
        ex = radarRect.right + 22;
      } else if (ey > joyRect.top - 12 && ex < joyRect.right + 16) {
        ey = joyRect.top - 16;
      } else if (ey > fireRect.top - 12 && ex > fireRect.left - 16) {
        ey = fireRect.top - 16;
      } else if (ey > supportRect.top - 10 && ey < supportRect.bottom + 10 && ex > supportRect.left - 16) {
        ex = supportRect.left - 18;
      } else if (ey < rightTopBottom && ex > rightTopLeft) {
        ex = rightTopLeft - 14;
      }

      for (let j = 0; j < placedCount; j++) {
        const dx = ex - this.placedArrowX[j];
        const dy = ey - this.placedArrowY[j];
        if (Math.abs(dy) < 24 && Math.abs(dx) < 64) {
          const pushDir = dx >= 0 ? 1 : -1;
          ex = Math.max(marginX, Math.min(vw - marginX, this.placedArrowX[j] + pushDir * 68));
        }
      }
      this.placedArrowX[placedCount] = ex;
      this.placedArrowY[placedCount] = ey;

      const arr = this.offscreenArrows[placedCount];
      const dist = Math.round(data.player.flight.position.distanceTo(worldPos));
      const angleDeg = (Math.atan2(nx, ny) * 180) / Math.PI;
      arr.root.style.left = `${ex}px`;
      arr.root.style.top = `${ey}px`;
      arr.tri.style.transform = `rotate(${angleDeg}deg)`;
      arr.tri.style.borderBottomColor = isShip ? '#ff9f43' : '#f24d4d';
      arr.dist.textContent = `${isShip ? '舰' : ''}${dist}m`;
      arr.root.classList.add('visible');
      placedCount++;
    };

    // Gather visible targets for distance sorting, top-6 labeling & vertical de-overlap
    this.visibleEntries.length = 0;

    for (let i = 0; i < data.enemies.length; i++) {
      const e = data.enemies[i];
      const m = this.enemyMarkers[i];
      if (!m) continue;
      if (!e.alive) {
        m.root.classList.remove('visible');
        continue;
      }
      this.tmpProj.copy(e.position).project(data.camera);
      const onScreen =
        this.tmpProj.z <= 1 &&
        this.tmpProj.x >= -0.96 &&
        this.tmpProj.x <= 0.96 &&
        this.tmpProj.y >= -0.92 &&
        this.tmpProj.y <= 0.92;
      if (onScreen) {
        this.visibleEntries.push({
          marker: m,
          sx: (this.tmpProj.x * 0.5 + 0.5) * vw,
          sy: (-this.tmpProj.y * 0.5 + 0.5) * vh,
          dist: Math.round(data.player.flight.position.distanceTo(e.position)),
          isShip: false,
          name: '',
          hpRatio: e.hp / e.maxHp,
          locked: data.weapons.lockedEnemy === e,
        });
      } else {
        m.root.classList.remove('visible');
        tryPlaceArrow(e.position, false);
      }
    }

    for (let i = 0; i < data.ships.length; i++) {
      const s = data.ships[i];
      const m = this.shipMarkers[i];
      if (!m) continue;
      if (!s.alive) {
        m.root.classList.remove('visible');
        continue;
      }
      this.tmpProj.copy(s.position);
      this.tmpProj.y += s.hullHeight * 1.4;
      this.tmpProj.project(data.camera);
      const onScreen =
        this.tmpProj.z <= 1 &&
        this.tmpProj.x >= -0.96 &&
        this.tmpProj.x <= 0.96 &&
        this.tmpProj.y >= -0.92 &&
        this.tmpProj.y <= 0.92;
      if (onScreen) {
        this.visibleEntries.push({
          marker: m,
          sx: (this.tmpProj.x * 0.5 + 0.5) * vw,
          sy: (-this.tmpProj.y * 0.5 + 0.5) * vh,
          dist: Math.round(data.player.flight.position.distanceTo(s.position)),
          isShip: true,
          name: s.name,
          hpRatio: s.hp / s.maxHp,
          locked: false,
        });
      } else {
        m.root.classList.remove('visible');
        tryPlaceArrow(s.position, true);
      }
    }

    // Sort nearest first so only the 6 closest visible targets receive full text labels
    this.visibleEntries.sort((a, b) => a.dist - b.dist);

    const labeledX: number[] = [];
    const labeledY: number[] = [];

    for (let i = 0; i < this.visibleEntries.length; i++) {
      const item = this.visibleEntries[i];
      const m = item.marker;
      const showLabel = i < MAX_LABELED_TARGETS;
      let mx = item.sx;
      let my = item.sy;

      if (showLabel) {
        // Multi-pass vertical de-overlapping for nearby same-direction labels
        const minDx = 76;
        const minDy = 34;
        for (let pass = 0; pass < 3; pass++) {
          let moved = false;
          for (let j = 0; j < labeledX.length; j++) {
            if (Math.abs(mx - labeledX[j]) < minDx && Math.abs(my - labeledY[j]) < minDy) {
              const pushUp = my < labeledY[j] || (my === labeledY[j] && j % 2 === 0);
              my = labeledY[j] + (pushUp ? -minDy : minDy);
              if (my < 28) my = labeledY[j] + minDy;
              if (my > vh - 28) my = labeledY[j] - minDy;
              my = Math.max(28, Math.min(vh - 28, my));
              moved = true;
            }
          }
          if (!moved) break;
        }
        labeledX.push(mx);
        labeledY.push(my);
      }

      // Distance-based label scale factor (farther = smaller)
      const scale = Math.max(0.72, Math.min(1.0, 1.06 - item.dist / 2600));
      m.root.style.left = `${mx}px`;
      m.root.style.top = `${my}px`;
      m.root.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(2)})`;
      m.root.classList.toggle('locked', item.locked);
      m.root.classList.toggle('diamond-only', !showLabel);

      if (item.isShip) {
        const showName = showLabel && item.dist <= NAME_HIDE_DISTANCE_M;
        m.label.textContent = showName ? item.name : '';
        m.label.classList.toggle('dot-only', !showName);
      }

      m.hpFill.style.width = `${Math.round(item.hpRatio * 100)}%`;
      m.hpBar.style.display = showLabel ? 'block' : 'none';
      m.dist.textContent = showLabel ? `${item.dist}m` : '';
      m.dist.style.display = showLabel ? 'block' : 'none';
      m.root.classList.add('visible');
    }

    // Update parachute pickup markers
    for (let i = 0; i < data.pickups.length; i++) {
      const pk = data.pickups[i];
      const el = this.pickupMarkers[i];
      if (!el) continue;
      if (!pk.active) {
        el.classList.remove('visible');
        continue;
      }
      this.tmpProj.copy(pk.position).project(data.camera);
      const onScreen =
        this.tmpProj.z <= 1 &&
        this.tmpProj.x >= -0.95 &&
        this.tmpProj.x <= 0.95 &&
        this.tmpProj.y >= -0.9 &&
        this.tmpProj.y <= 0.9;
      if (onScreen) {
        el.style.left = `${(this.tmpProj.x * 0.5 + 0.5) * vw}px`;
        el.style.top = `${(-this.tmpProj.y * 0.5 + 0.5) * vh}px`;
        const dEl = el.querySelector('.enemy-dist');
        if (dEl) dEl.textContent = `${Math.round(data.player.flight.position.distanceTo(pk.position))}m`;
        el.classList.add('visible');
      } else {
        el.classList.remove('visible');
      }
    }
  }

  dispose(): void {
    this.radar.dispose();
    this.touchControls.dispose();
    this.damageFlashEl.remove();
    this.supportGlowEl.remove();
    this.root.remove();
  }
}
