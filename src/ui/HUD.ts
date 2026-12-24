import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { WeaponSystem } from '../combat/WeaponSystem';
import { TouchControls } from './TouchControls';

interface EnemyMarkerEls {
  root: HTMLElement;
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
  camera: THREE.PerspectiveCamera;
  weapons: WeaponSystem;
  score: number;
  aliveCount: number;
  totalEnemies: number;
  outOfBounds: boolean;
  graceRemaining: number;
  pitchInput: number;
  turnInput: number;
  boostActive: boolean;
  fireActive: boolean;
}

export class HUD {
  readonly root: HTMLElement;
  readonly touchControls: TouchControls;

  private readonly speedEl: HTMLElement;
  private readonly altEl: HTMLElement;
  private readonly enemiesEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly hpFillEl: HTMLElement;
  private readonly boostBadgeEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly leadReticleEl: HTMLElement;
  private readonly boundaryWarnEl: HTMLElement;
  private readonly damageFlashEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly markersLayer: HTMLElement;

  private readonly enemyMarkers: EnemyMarkerEls[] = [];
  private readonly offscreenArrows: OffscreenArrowEls[] = [];
  private readonly placedArrowX: number[] = [0, 0, 0];
  private readonly placedArrowY: number[] = [0, 0, 0];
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
      <div class="stage-badge">阶段 1 · 基础空战 MVP</div>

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
          <span class="telemetry-label">敌机</span>
          <span class="telemetry-val" data-field="enemies">5 / 5</span>
        </div>
        <div class="telemetry-row">
          <span class="telemetry-label">得分</span>
          <span class="telemetry-val" data-field="score">0</span>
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
        <div class="boost-badge">▲ BOOST 加速中</div>
      </aside>
    `;

    parent.appendChild(this.root);

    this.speedEl = this.root.querySelector('[data-field="speed"]')!;
    this.altEl = this.root.querySelector('[data-field="alt"]')!;
    this.enemiesEl = this.root.querySelector('[data-field="enemies"]')!;
    this.scoreEl = this.root.querySelector('[data-field="score"]')!;
    this.hpTextEl = this.root.querySelector('[data-field="hp-text"]')!;
    this.hpFillEl = this.root.querySelector('[data-field="hp-fill"]')!;
    this.boostBadgeEl = this.root.querySelector('.boost-badge')!;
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

    // Pre-allocate marker DOM pools matching Stage 1 fighter count
    for (let i = 0; i < BALANCE.ENEMIES.FIGHTER.stage1Count; i++) {
      const el = document.createElement('div');
      el.className = 'enemy-marker';
      el.innerHTML = `
        <div class="enemy-diamond"></div>
        <div class="enemy-mini-hp"><div class="enemy-mini-hp-fill"></div></div>
        <div class="enemy-dist"></div>
      `;
      this.markersLayer.appendChild(el);
      this.enemyMarkers.push({
        root: el,
        hpFill: el.querySelector('.enemy-mini-hp-fill')!,
        dist: el.querySelector('.enemy-dist')!,
      });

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

    this.touchControls = new TouchControls(this.root);
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
    if (!visible) {
      this.touchControls.reset();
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

  showToast(text: string, duration = 1.6): void {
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
    this.touchControls.reset();
    this.touchControls.updateHeatVisual(0, false);
  }

  update(dt: number, data: HUDUpdateData): void {
    // Decay feedback flashes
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
    this.enemiesEl.textContent = `${data.aliveCount} / ${data.totalEnemies}`;
    this.scoreEl.textContent = `${data.score}`;

    const hpPct = Math.round((data.player.hp / data.player.maxHp) * 100);
    this.hpTextEl.textContent = `${Math.round(data.player.hp)}`;
    this.hpFillEl.style.width = `${hpPct}%`;
    this.hpFillEl.style.backgroundColor =
      hpPct <= 30 ? 'var(--hp-low)' : hpPct <= 60 ? 'var(--hp-warn)' : 'var(--hp-green)';

    this.boostBadgeEl.classList.toggle('visible', data.boostActive);
    this.touchControls.updateHeatVisual(data.weapons.machineGun.heat, data.weapons.machineGun.overheated);
    this.touchControls.syncExternalHighlights(
      data.pitchInput,
      data.turnInput,
      data.boostActive,
      data.fireActive
    );

    // Boundary warning
    if (data.outOfBounds) {
      this.boundaryWarnEl.textContent = `正在离开战区，请立即返航 (${data.graceRemaining.toFixed(1)}s)`;
      this.boundaryWarnEl.classList.add('visible');
    } else {
      this.boundaryWarnEl.classList.remove('visible');
    }

    // Project targets & ballistic lead reticle
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const marginX = 48;
    const marginY = 44;

    if (data.weapons.hasValidLead && data.weapons.lockedEnemy) {
      this.tmpProj.copy(data.weapons.leadWorldPoint).project(data.camera);
      if (this.tmpProj.z < 1 && Math.abs(this.tmpProj.x) <= 1.05 && Math.abs(this.tmpProj.y) <= 1.05) {
        const sx = (this.tmpProj.x * 0.5 + 0.5) * vw;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * vh;
        this.leadReticleEl.style.left = `${sx}px`;
        this.leadReticleEl.style.top = `${sy}px`;
        this.leadReticleEl.classList.add('visible');
      } else {
        this.leadReticleEl.classList.remove('visible');
      }
    } else {
      this.leadReticleEl.classList.remove('visible');
    }

    // Track up to 3 off-screen directional edge arrows to avoid clutter
    let shownOffscreen = 0;
    let placedCount = 0;
    const placedX = this.placedArrowX;
    const placedY = this.placedArrowY;

    for (let i = 0; i < data.enemies.length; i++) {
      const e = data.enemies[i];
      const m = this.enemyMarkers[i];
      const arr = this.offscreenArrows[i];
      if (!m || !arr) continue;

      if (!e.alive) {
        m.root.classList.remove('visible');
        arr.root.classList.remove('visible');
        continue;
      }

      const dist = Math.round(data.player.flight.position.distanceTo(e.position));
      this.tmpProj.copy(e.position).project(data.camera);

      const behind = this.tmpProj.z > 1;
      const onScreen =
        !behind &&
        this.tmpProj.x >= -0.96 &&
        this.tmpProj.x <= 0.96 &&
        this.tmpProj.y >= -0.92 &&
        this.tmpProj.y <= 0.92;

      if (onScreen) {
        const sx = (this.tmpProj.x * 0.5 + 0.5) * vw;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * vh;
        m.root.style.left = `${sx}px`;
        m.root.style.top = `${sy}px`;
        m.root.classList.toggle('locked', data.weapons.lockedEnemy === e);
        m.hpFill.style.width = `${Math.round((e.hp / e.maxHp) * 100)}%`;
        m.dist.textContent = `${dist}m`;
        m.root.classList.add('visible');
        arr.root.classList.remove('visible');
      } else {
        m.root.classList.remove('visible');
        if (shownOffscreen < 3) {
          shownOffscreen++;
          // Flip NDC direction when target is behind camera so arrow points correctly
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
          // Push arrows clear of bottom-left flight wheel (lifted inward on mobile), bottom-right fire button, and top-right panel
          const isCompact = vh <= 500 || vw <= 900;
          const wheelRight = isCompact ? 228 : 226;
          const wheelTop = isCompact ? vh - 208 : vh - 210;
          const fireLeft = isCompact ? vw - 148 : vw - 166;
          const fireTop = isCompact ? vh - 146 : vh - 156;
          const panelLeft = isCompact ? vw - 208 : vw - 248;
          if (ey > wheelTop && ex < wheelRight) {
            ey = wheelTop - 12;
          } else if (ey > fireTop && ex > fireLeft) {
            ey = fireTop - 12;
          } else if (ey < 194 && ex > panelLeft) {
            ex = panelLeft - 14;
          }

          // Spread nearby arrows apart so distance labels never overlap
          for (let j = 0; j < placedCount; j++) {
            const dx = ex - placedX[j];
            const dy = ey - placedY[j];
            if (Math.abs(dy) < 26 && Math.abs(dx) < 68) {
              const pushDir = dx >= 0 ? 1 : -1;
              ex = Math.max(marginX, Math.min(vw - marginX, placedX[j] + pushDir * 72));
            }
          }
          placedX[placedCount] = ex;
          placedY[placedCount] = ey;
          placedCount++;

          const angleDeg = (Math.atan2(nx, ny) * 180) / Math.PI;

          arr.root.style.left = `${ex}px`;
          arr.root.style.top = `${ey}px`;
          arr.tri.style.transform = `rotate(${angleDeg}deg)`;
          arr.dist.textContent = `${dist}m`;
          arr.root.classList.add('visible');
        } else {
          arr.root.classList.remove('visible');
        }
      }
    }
  }

  dispose(): void {
    this.touchControls.dispose();
    this.damageFlashEl.remove();
    this.root.remove();
  }
}
