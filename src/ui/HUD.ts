import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { CameraLookMode } from '../aircraft/AircraftCamera';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { WeaponSystem } from '../combat/WeaponSystem';
import type { FuelSystem } from '../gameplay/FuelSystem';
import type { PickupItem } from '../gameplay/PickupSystem';
import type { Ship } from '../ships/Ship';
import { Radar } from './Radar';
import { TouchControls } from './TouchControls';

interface TargetMarkerEls {
  root: HTMLElement;
  label: HTMLElement;
  hpFill: HTMLElement;
  dist: HTMLElement;
}

interface OffscreenArrowEls {
  root: HTMLElement;
  tri: HTMLElement;
  dist: HTMLElement;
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
  private readonly damageFlashEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly markersLayer: HTMLElement;

  private readonly enemyMarkers: TargetMarkerEls[] = [];
  private readonly shipMarkers: TargetMarkerEls[] = [];
  private readonly pickupMarkers: HTMLElement[] = [];
  private readonly offscreenArrows: OffscreenArrowEls[] = [];
  private readonly placedArrowX: number[] = [0, 0, 0, 0];
  private readonly placedArrowY: number[] = [0, 0, 0, 0];
  private readonly tmpProj = new THREE.Vector3();

  private hitmarkerTimer = 0;
  private damageFlashTimer = 0;
  private toastTimer = 0;

  constructor(parent: HTMLElement, onPauseClick: () => void) {
    this.root = document.createElement('div');
    this.root.id = 'hud-layer';
    this.root.className = 'hidden';

    this.damageFlashEl = document.createElement('div');
    this.damageFlashEl.className = 'damage-flash';
    parent.appendChild(this.damageFlashEl);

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

      <div class="boundary-warning"></div>
      <div class="emergency-banner"></div>
      <div class="combat-toast"></div>

      <aside class="flight-info-panel" aria-label="飞行信息">
        <div class="flight-info-header">
          <span class="flight-info-title">飞行信息</span>
          <button type="button" class="pause-btn" aria-label="暂停游戏"><span>⏸</span><kbd class="key-hint key-hint-pause">Esc</kbd></button>
        </div>
        <div class="telemetry-row">
          <span class="telemetry-label">速度</span>
          <span class="telemetry-val" data-field="speed">90 m/s</span>
        </div>
        <div class="telemetry-row">
          <span class="telemetry-label">高度</span>
          <span class="telemetry-val" data-field="alt">145 m</span>
        </div>
        <div class="telemetry-row">
          <span class="telemetry-label">敌机 / 敌舰</span>
          <span class="telemetry-val"><span data-field="enemies">5/5</span> · <span data-field="ships">4/4</span></span>
        </div>
        <div class="telemetry-row">
          <span class="telemetry-label">得分</span>
          <span class="telemetry-val" data-field="score">0</span>
        </div>
        <div class="fuel-wrap" data-field="fuel-wrap">
          <div class="hp-label-row">
            <span>燃油</span>
            <span data-field="fuel-text">100%</span>
          </div>
          <div class="hp-bar-track">
            <div class="hp-bar-fill fuel-fill" data-field="fuel-fill"></div>
          </div>
        </div>
        <div class="hp-wrap">
          <div class="hp-label-row">
            <span>生命值 / HP</span>
            <span data-field="hp-text">100</span>
          </div>
          <div class="hp-bar-track">
            <div class="hp-bar-fill" data-field="hp-fill"></div>
          </div>
        </div>
        <div class="boost-badge">▲ BOOST / 高速耗油</div>
      </aside>
    `;

    parent.appendChild(this.root);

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
    this.toastEl = this.root.querySelector('.combat-toast')!;
    this.markersLayer = this.root.querySelector('#markers-layer')!;

    const pauseBtn = this.root.querySelector<HTMLButtonElement>('.pause-btn')!;
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onPauseClick();
    });

    // Enemy marker pools
    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      this.enemyMarkers.push(this.createMarker('enemy-marker', ''));
    }

    // Ship marker pools (4 Stage 2 ships)
    for (let i = 0; i < 4; i++) {
      this.shipMarkers.push(this.createMarker('enemy-marker ship-marker', '舰'));
    }

    // Pickup marker pools (max 5 active parachutes)
    for (let i = 0; i < 5; i++) {
      const el = document.createElement('div');
      el.className = 'pickup-marker';
      el.innerHTML = `<span class="pickup-tag">⛽ 补给</span><span class="enemy-dist"></span>`;
      this.markersLayer.appendChild(el);
      this.pickupMarkers.push(el);
    }

    // Offscreen directional arrows pool (up to 4)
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

  private createMarker(cls: string, label: string): TargetMarkerEls {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = `
      ${label ? `<div class="ship-tag">${label}</div>` : '<div class="enemy-diamond"></div>'}
      <div class="enemy-mini-hp"><div class="enemy-mini-hp-fill"></div></div>
      <div class="enemy-dist"></div>
    `;
    this.markersLayer.appendChild(el);
    return {
      root: el,
      label: el.querySelector('.ship-tag') || el,
      hpFill: el.querySelector('.enemy-mini-hp-fill')!,
      dist: el.querySelector('.enemy-dist')!,
    };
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

  showToast(text: string, duration = 1.8): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
  }

  reset(): void {
    this.hitmarkerTimer = 0;
    this.damageFlashTimer = 0;
    this.toastTimer = 0;
    this.hitmarkerEl.classList.remove('active');
    this.damageFlashEl.classList.remove('active');
    this.toastEl.classList.remove('visible');
    this.leadReticleEl.classList.remove('visible');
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
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('visible');
    }

    // Telemetry panel
    const f = data.player.flight;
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
      this.emergencyBannerEl.textContent = `燃油耗尽！紧急滑翔中，请抢吃补给 (${data.fuel.emergencyRemaining.toFixed(1)}s)`;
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
    this.touchControls.syncExternalHighlights(
      data.pitchInput,
      data.turnInput,
      data.boostActive && !data.fuel.inEmergency,
      data.fireActive,
      data.rocketActive
    );

    // Heading-Up Radar & 3-way look buttons
    this.radar.syncActiveLook(data.lookMode);
    this.radar.update(data.player, data.enemies, data.ships, data.pickups, data.timeSec);

    // Hide forward gunsight / lead reticle while looking left/right/back
    const frontView = data.lookMode === 'front';
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const marginX = 50;
    const marginY = 42;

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

    // Track offscreen arrows across both enemies and ships (cap at 4)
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

      const isCompact = vh <= 500 || vw <= 900;
      const radarRight = isCompact ? 178 : 210;
      const radarBottom = isCompact ? 156 : 196;
      const wheelRight = isCompact ? 228 : 226;
      const wheelTop = isCompact ? vh - 208 : vh - 210;
      const fireLeft = isCompact ? vw - 226 : vw - 260;
      const fireTop = isCompact ? vh - 148 : vh - 160;
      const panelLeft = isCompact ? vw - 208 : vw - 252;
      const panelBottom = isCompact ? 204 : 230;

      if (ey < radarBottom && ex < radarRight) {
        ex = radarRight + 14;
      } else if (ey > wheelTop && ex < wheelRight) {
        ey = wheelTop - 12;
      } else if (ey > fireTop && ex > fireLeft) {
        ey = fireTop - 12;
      } else if (ey < panelBottom && ex > panelLeft) {
        ex = panelLeft - 14;
      }

      for (let j = 0; j < placedCount; j++) {
        const dx = ex - this.placedArrowX[j];
        const dy = ey - this.placedArrowY[j];
        if (Math.abs(dy) < 26 && Math.abs(dx) < 68) {
          const pushDir = dx >= 0 ? 1 : -1;
          ex = Math.max(marginX, Math.min(vw - marginX, this.placedArrowX[j] + pushDir * 72));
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

    // Update enemy markers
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
        m.root.style.left = `${(this.tmpProj.x * 0.5 + 0.5) * vw}px`;
        m.root.style.top = `${(-this.tmpProj.y * 0.5 + 0.5) * vh}px`;
        m.root.classList.toggle('locked', data.weapons.lockedEnemy === e);
        m.hpFill.style.width = `${Math.round((e.hp / e.maxHp) * 100)}%`;
        m.dist.textContent = `${Math.round(data.player.flight.position.distanceTo(e.position))}m`;
        m.root.classList.add('visible');
      } else {
        m.root.classList.remove('visible');
        tryPlaceArrow(e.position, false);
      }
    }

    // Update ship markers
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
        m.root.style.left = `${(this.tmpProj.x * 0.5 + 0.5) * vw}px`;
        m.root.style.top = `${(-this.tmpProj.y * 0.5 + 0.5) * vh}px`;
        m.label.textContent = s.name;
        m.hpFill.style.width = `${Math.round((s.hp / s.maxHp) * 100)}%`;
        m.dist.textContent = `${Math.round(data.player.flight.position.distanceTo(s.position))}m`;
        m.root.classList.add('visible');
      } else {
        m.root.classList.remove('visible');
        tryPlaceArrow(s.position, true);
      }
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
    this.root.remove();
  }
}
