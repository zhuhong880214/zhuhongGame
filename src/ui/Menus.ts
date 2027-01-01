import { BALANCE } from '../config/balance';
import { DESKTOP_CONTROL_GUIDE, MOBILE_CONTROL_GUIDE } from '../config/controls';
import {
  DEFAULT_MAP_ID,
  getMapConfig,
  isMapId,
  MAP_ORDER,
  type GameMode,
  type MapId,
} from '../config/maps';
import { isIOSDevice, isStandaloneMode } from '../core/Fullscreen';
import { QUALITY_PRESETS, type QualityTier } from '../core/QualityManager';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { BEACH_DEFENSE_BALANCE, COASTAL_AA_BALANCE } from '../config/modeBalance';
import { loadModeProgress } from '../modes/coastal/ModeProgress';
import { renderTacticalBriefingMap } from '../world/PearlHarborTerrain';

export interface MenuCallbacks {
  onStart: () => void;
  onStartFullscreen: () => void;
  onToggleFullscreen: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onSelectQuality: (tier: QualityTier) => void;
  onSelectSupportTier: (tier: SupportTierId) => void;
  onSimulateSupportPurchase: () => void;
  onSelectMap: (mapId: MapId) => void;
  onSelectMode: (mode: GameMode) => void;
}

function renderControlLines(items: readonly { keys: string; action: string }[]): string {
  return items
    .map(
      (it) =>
        `<div class="control-line"><span class="control-key">${it.keys}</span><span>${it.action}</span></div>`
    )
    .join('');
}

function renderStageBar(initialMapId: MapId): string {
  const btns = MAP_ORDER.map((id) => {
    const cfg = getMapConfig(id);
    const active = id === initialMapId ? ' active' : '';
    return `<button type="button" class="stage-btn${active}" data-map="${id}" aria-pressed="${id === initialMapId}">${cfg.buttonLabel}</button>`;
  }).join('');
  return `
    <div class="stage-bar" role="group" aria-label="战役地图">
      <span class="quality-label">战役</span>
      <div class="quality-seg">
        ${btns}
      </div>
      <button type="button" class="open-map-btn" data-btn="open-map" title="查看2D战情海图">🗺️ 海图</button>
    </div>
  `;
}

function renderQualityBar(initialTier: QualityTier): string {
  const tiers: QualityTier[] = ['low', 'medium', 'high'];
  const btns = tiers
    .map((t) => {
      const p = QUALITY_PRESETS[t];
      const active = t === initialTier ? ' active' : '';
      return `<button type="button" class="quality-btn${active}" data-quality="${t}" aria-pressed="${t === initialTier}">${p.label}</button>`;
    })
    .join('');
  return `
    <div class="quality-bar" role="group" aria-label="画质设置">
      <span class="quality-label">画质</span>
      <div class="quality-seg">${btns}</div>
      <span class="quality-hint" data-field="quality-hint">${QUALITY_PRESETS[initialTier].hint}</span>
    </div>
  `;
}

function renderSupportBar(initialSupportTier: SupportTierId, silverStock: number, goldStock: number): string {
  const tierIds: SupportTierId[] = ['free', 'silver', 'gold'];
  const btns = tierIds
    .map((t) => {
      const cfg = BALANCE.SUPPORT.TIERS[t];
      const active = t === initialSupportTier ? ' active' : '';
      const countText = t === 'free' ? '∞' : `×${t === 'silver' ? silverStock : goldStock}`;
      return `<button type="button" class="support-tier-btn tier-${t}${active}" data-support-tier="${t}" aria-pressed="${t === initialSupportTier}">${cfg.shortLabel} <span class="tier-stock" data-stock="${t}">${countText}</span></button>`;
    })
    .join('');
  return `
    <div class="support-bar" role="group" aria-label="友军支援档位">
      <span class="quality-label">支援</span>
      <div class="quality-seg">${btns}</div>
      <button type="button" class="sim-restock-btn" data-btn="sim-restock" title="本地模拟充值补给接口">+补给</button>
    </div>
  `;
}

export class Menus {
  readonly titleEl: HTMLElement;
  readonly pauseEl: HTMLElement;
  private readonly mapModalEl: HTMLElement;
  private readonly mapCanvasEl: HTMLCanvasElement;
  private readonly mapTitleEl: HTMLElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly controlsGridEl: HTMLElement;
  private readonly tipEl: HTMLElement;
  private readonly stageBarEl: HTMLElement;
  private readonly supportBarEl: HTMLElement;
  private readonly qualityBtns: NodeListOf<HTMLButtonElement>;
  private readonly qualityHints: NodeListOf<HTMLElement>;
  private readonly modeBtns: NodeListOf<HTMLButtonElement>;
  private readonly mapBtns: NodeListOf<HTMLButtonElement>;
  private readonly supportTierBtns: NodeListOf<HTMLButtonElement>;
  private readonly supportStockEls: Record<'silver' | 'gold', HTMLElement>;
  private readonly supportNoteEl: HTMLElement;
  private readonly modeProgressEl: HTMLElement;
  private currentMapId: MapId;
  private currentMode: GameMode = 'aircraft';

  private readonly handleResize = (): void => {
    if (!this.mapModalEl.classList.contains('hidden')) {
      renderTacticalBriefingMap(this.mapCanvasEl, this.currentMapId);
    }
  };

  constructor(
    parent: HTMLElement,
    callbacks: MenuCallbacks,
    initialTier: QualityTier = 'medium',
    initialSupportTier: SupportTierId = 'free',
    initialSilverStock: number = BALANCE.SUPPORT.initialSimStock.silver,
    initialGoldStock: number = BALANCE.SUPPORT.initialSimStock.gold,
    initialMapId: MapId = DEFAULT_MAP_ID,
    initialMode: GameMode = 'aircraft'
  ) {
    this.currentMapId = initialMapId;
    this.currentMode = initialMode;
    const isMobileHint =
      !isStandaloneMode() &&
      (isIOSDevice() || navigator.maxTouchPoints > 0 || window.innerHeight <= 500);

    const tipText = isIOSDevice()
      ? '📺 浏览器地址栏会占用高度：iPhone Safari 请点底部分享按钮 →「添加到主屏幕」，再从桌面图标打开即可真全屏无地址栏！'
      : '📺 浏览器地址栏会占用高度：可点下方「全屏并开始」，或在浏览器菜单中选择「添加到主屏幕 / 安装应用」获得真全屏体验。';

    const initialMapCfg = getMapConfig(initialMapId);
    const eyebrowText = initialMapCfg.eyebrow;
    const subtitleText = initialMapCfg.subtitle;
    const mapTitleText = initialMapCfg.briefingTitle;

    // Title Screen
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'overlay';
    this.titleEl.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow" data-field="stage-eyebrow">${eyebrowText}</div>
        <h1 class="menu-title">太平洋长空 1942</h1>
        <p class="menu-subtitle" data-field="stage-subtitle">${subtitleText}</p>
        <div class="controls-grid" data-field="controls-grid">
          <div class="controls-box">
            <h4>桌面键盘（方案 A）</h4>
            ${renderControlLines(DESKTOP_CONTROL_GUIDE)}
          </div>
          <div class="controls-box">
            <h4>手机横屏触控</h4>
            ${renderControlLines(MOBILE_CONTROL_GUIDE)}
          </div>
        </div>
        <p class="fullscreen-tip ${isMobileHint ? 'visible' : ''}" data-field="fs-tip">${tipText}</p>
        <div class="mode-bar-wrap">
          <div class="mode-bar" role="group" aria-label="游戏模式">
            <button type="button" class="mode-btn${initialMode === 'aircraft' ? ' active' : ''}" data-mode="aircraft" aria-pressed="${initialMode === 'aircraft'}">✈️ 空战</button>
            <button type="button" class="mode-btn${initialMode === 'coastal_aa' ? ' active' : ''}" data-mode="coastal_aa" aria-pressed="${initialMode === 'coastal_aa'}">🎯 高射炮</button>
            <button type="button" class="mode-btn${initialMode === 'beach_defense' ? ' active' : ''}" data-mode="beach_defense" aria-pressed="${initialMode === 'beach_defense'}">🏖️ 抢滩防御</button>
          </div>
        </div>
        <div class="mode-progress-badge hidden" data-field="mode-progress" aria-live="polite"></div>
        <div class="menu-settings-row">
          ${renderStageBar(initialMapId)}
          ${renderQualityBar(initialTier)}
          ${renderSupportBar(initialSupportTier, initialSilverStock, initialGoldStock)}
        </div>
        <p class="support-note" data-field="support-note"></p>
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="start-fs">⛶ 全屏并开始</button>
          <button type="button" class="menu-btn" data-btn="start">开始出击</button>
        </div>
      </div>
    `;
    parent.appendChild(this.titleEl);

    // 2D Tactical Briefing Map Modal
    this.mapModalEl = document.createElement('div');
    this.mapModalEl.id = 'tactical-map-modal';
    this.mapModalEl.className = 'overlay hidden';
    this.mapModalEl.innerHTML = `
      <div class="menu-card tactical-map-card">
        <div class="tactical-map-header">
          <h3 class="tactical-map-title" data-field="map-title">${mapTitleText}</h3>
          <button type="button" class="icon-btn map-close-btn" data-btn="close-map" aria-label="关闭海图">✕</button>
        </div>
        <canvas class="tactical-map-canvas"></canvas>
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="map-start">开始出击</button>
          <button type="button" class="menu-btn" data-btn="map-close-text">返回标题</button>
        </div>
      </div>
    `;
    parent.appendChild(this.mapModalEl);

    // Pause Screen
    this.pauseEl = document.createElement('div');
    this.pauseEl.className = 'overlay hidden';
    this.pauseEl.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow">PAUSED</div>
        <h2 class="menu-title">任务暂停</h2>
        <p class="menu-subtitle">模拟、燃油与计时已冻结</p>
        <div class="controls-grid">
          <div class="controls-box">
            <h4>桌面键盘（方案 A）</h4>
            ${renderControlLines(DESKTOP_CONTROL_GUIDE)}
          </div>
          <div class="controls-box">
            <h4>手机横屏触控</h4>
            ${renderControlLines(MOBILE_CONTROL_GUIDE)}
          </div>
        </div>
        ${renderQualityBar(initialTier)}
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="resume">继续游戏</button>
          <button type="button" class="menu-btn" data-btn="toggle-fs">⛶ 切换全屏</button>
          <button type="button" class="menu-btn" data-btn="restart">重新开始</button>
          <button type="button" class="menu-btn" data-btn="title">返回标题</button>
        </div>
      </div>
    `;
    parent.appendChild(this.pauseEl);

    this.eyebrowEl = this.titleEl.querySelector('[data-field="stage-eyebrow"]')!;
    this.subtitleEl = this.titleEl.querySelector('[data-field="stage-subtitle"]')!;
    this.controlsGridEl = this.titleEl.querySelector('[data-field="controls-grid"]')!;
    this.tipEl = this.titleEl.querySelector('[data-field="fs-tip"]')!;
    this.stageBarEl = this.titleEl.querySelector('.stage-bar')!;
    this.supportBarEl = this.titleEl.querySelector('.support-bar')!;
    this.mapCanvasEl = this.mapModalEl.querySelector<HTMLCanvasElement>('.tactical-map-canvas')!;
    this.mapTitleEl = this.mapModalEl.querySelector<HTMLElement>('[data-field="map-title"]')!;
    this.qualityBtns = parent.querySelectorAll<HTMLButtonElement>('[data-quality]');
    this.qualityHints = parent.querySelectorAll<HTMLElement>('[data-field="quality-hint"]');
    this.modeBtns = this.titleEl.querySelectorAll<HTMLButtonElement>('[data-mode]');
    this.mapBtns = this.titleEl.querySelectorAll<HTMLButtonElement>('[data-map]');
    this.supportTierBtns = this.titleEl.querySelectorAll<HTMLButtonElement>('[data-support-tier]');
    this.supportStockEls = {
      silver: this.titleEl.querySelector<HTMLElement>('[data-stock="silver"]')!,
      gold: this.titleEl.querySelector<HTMLElement>('[data-stock="gold"]')!,
    };
    this.supportNoteEl = this.titleEl.querySelector<HTMLElement>('[data-field="support-note"]')!;
    this.modeProgressEl = this.titleEl.querySelector<HTMLElement>('[data-field="mode-progress"]')!;

    this.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.mode;
        if (nextMode === 'aircraft' || nextMode === 'coastal_aa' || nextMode === 'beach_defense') {
          callbacks.onSelectMode(nextMode);
        }
      });
    });

    this.mapBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMap = btn.dataset.map;
        if (isMapId(nextMap)) {
          callbacks.onSelectMap(nextMap);
        }
      });
    });

    this.titleEl.querySelector('[data-btn="open-map"]')!.addEventListener('click', () => {
      this.openTacticalMap();
    });
    this.mapModalEl.querySelector('[data-btn="close-map"]')!.addEventListener('click', () => {
      this.closeTacticalMap();
    });
    this.mapModalEl.querySelector('[data-btn="map-close-text"]')!.addEventListener('click', () => {
      this.closeTacticalMap();
    });
    this.mapModalEl.querySelector('[data-btn="map-start"]')!.addEventListener('click', () => {
      this.closeTacticalMap();
      callbacks.onStart();
    });

    this.qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.quality as QualityTier | undefined;
        if (tier === 'low' || tier === 'medium' || tier === 'high') {
          callbacks.onSelectQuality(tier);
        }
      });
    });

    this.supportTierBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.supportTier as SupportTierId | undefined;
        if (tier === 'free' || tier === 'silver' || tier === 'gold') {
          callbacks.onSelectSupportTier(tier);
        }
      });
    });

    this.titleEl.querySelector('[data-btn="sim-restock"]')!.addEventListener('click', () => {
      callbacks.onSimulateSupportPurchase();
    });

    this.titleEl.querySelector('[data-btn="start-fs"]')!.addEventListener('click', callbacks.onStartFullscreen);
    this.titleEl.querySelector('[data-btn="start"]')!.addEventListener('click', callbacks.onStart);
    this.pauseEl.querySelector('[data-btn="resume"]')!.addEventListener('click', callbacks.onResume);
    this.pauseEl.querySelector('[data-btn="toggle-fs"]')!.addEventListener('click', callbacks.onToggleFullscreen);
    this.pauseEl.querySelector('[data-btn="restart"]')!.addEventListener('click', callbacks.onRestart);
    this.pauseEl.querySelector('[data-btn="title"]')!.addEventListener('click', callbacks.onReturnTitle);

    window.addEventListener('resize', this.handleResize);
  }

  /** Read-only display of the selected coastal mode's own persisted record. */
  private refreshModeProgress(mode: GameMode): void {
    const storageKey =
      mode === 'coastal_aa'
        ? COASTAL_AA_BALANCE.storageKey
        : mode === 'beach_defense'
          ? BEACH_DEFENSE_BALANCE.storageKey
          : null;
    if (!storageKey) {
      this.modeProgressEl.textContent = '';
      this.modeProgressEl.classList.add('hidden');
      return;
    }
    const progress = loadModeProgress(storageKey);
    const played = progress.lastPlayedAt > 0 || progress.bestScore > 0 || progress.clearedCount > 0;
    this.modeProgressEl.textContent = played
      ? `最高分 ${progress.bestScore} · 最高波次 ${progress.highestWave} · 通关 ${progress.clearedCount} 次`
      : '暂无战绩';
    this.modeProgressEl.classList.remove('hidden');
  }

  setModeState(mode: GameMode, mapId: MapId): void {
    this.currentMode = mode;
    this.modeBtns.forEach((btn) => {
      const match = btn.dataset.mode === mode;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
    this.refreshModeProgress(mode);
    const isCoastalAA = mode === 'coastal_aa';
    const isBeach = mode === 'beach_defense';
    this.stageBarEl.style.display = isCoastalAA || isBeach ? 'none' : '';
    this.supportBarEl.style.display = isCoastalAA || isBeach ? 'none' : '';
    if (isCoastalAA) {
      this.eyebrowEl.textContent = 'V4 高射炮防空 · 珍珠港福特岛';
      this.subtitleEl.textContent = '纯防空作战：操纵双联高射炮锁定提前量圆点，击退 2 波俯冲敌机保卫福特岛空域！';
      this.controlsGridEl.innerHTML = `
        <div class="controls-box">
          <h4>桌面键鼠（高射炮）</h4>
          <div class="control-line"><span class="control-key">WASD / 拖拽</span><span>平滑追踪高空敌机</span></div>
          <div class="control-line"><span class="control-key">Space / 左键</span><span>按住连续射击（注意散热）</span></div>
          <div class="control-line"><span class="control-key">Z / 右键</span><span>瞄具微距缩放</span></div>
          <div class="control-line"><span class="control-key">Esc</span><span>暂停 / 返回标题</span></div>
        </div>
        <div class="controls-box">
          <h4>手机横屏触控（高射炮）</h4>
          <div class="control-line"><span class="control-key">左下摇杆</span><span>转动高射炮偏航与仰角</span></div>
          <div class="control-line"><span class="control-key">右下开火</span><span>按住高射炮扫射</span></div>
          <div class="control-line"><span class="control-key">瞄具键</span><span>按住放大精确追打提前量</span></div>
        </div>
      `;
    } else if (isBeach) {
      this.eyebrowEl.textContent = 'V4 抢滩防御 · 珍珠港福特岛南滩';
      this.subtitleEl.textContent = '反登陆作战：用机枪阵地扫射登陆艇与抢滩步兵，切岸防重炮轰击近海支援舰！';
      this.controlsGridEl.innerHTML = `
        <div class="controls-box">
          <h4>桌面键鼠（抢滩防御）</h4>
          <div class="control-line"><span class="control-key">1 / 2 / Q / E</span><span>切换 机枪阵地 / 岸防重炮</span></div>
          <div class="control-line"><span class="control-key">WASD / 拖拽</span><span>转动炮位瞄准海面与滩头</span></div>
          <div class="control-line"><span class="control-key">Space / 左键</span><span>按住扫射或发射重炮高爆弹</span></div>
          <div class="control-line"><span class="control-key">Z / 右键</span><span>瞄具微距缩放</span></div>
        </div>
        <div class="controls-box">
          <h4>手机横屏触控（抢滩防御）</h4>
          <div class="control-line"><span class="control-key">左下摇杆</span><span>平滑瞄准滩头与海面</span></div>
          <div class="control-line"><span class="control-key">底部双键</span><span>一键切换机枪与岸防炮</span></div>
          <div class="control-line"><span class="control-key">右下开火</span><span>按住压制登陆或炮轰敌舰</span></div>
          <div class="control-line"><span class="control-key">瞄具键</span><span>按住放大精细瞄准</span></div>
        </div>
      `;
    } else {
      this.controlsGridEl.innerHTML = `
        <div class="controls-box">
          <h4>桌面键盘（方案 A）</h4>
          ${renderControlLines(DESKTOP_CONTROL_GUIDE)}
        </div>
        <div class="controls-box">
          <h4>手机横屏触控</h4>
          ${renderControlLines(MOBILE_CONTROL_GUIDE)}
        </div>
      `;
      this.setMapState(mapId);
    }
  }

  setMapState(mapId: MapId): void {
    this.currentMapId = mapId;
    this.mapBtns.forEach((btn) => {
      const match = btn.dataset.map === mapId;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
    if (this.currentMode !== 'aircraft') return;
    const mapCfg = getMapConfig(mapId);
    this.eyebrowEl.textContent = mapCfg.eyebrow;
    this.subtitleEl.textContent = mapCfg.subtitle;
    this.mapTitleEl.textContent = mapCfg.briefingTitle;
    if (!this.mapModalEl.classList.contains('hidden')) {
      renderTacticalBriefingMap(this.mapCanvasEl, mapId);
    }
  }

  openTacticalMap(): void {
    this.mapModalEl.classList.remove('hidden');
    requestAnimationFrame(() => renderTacticalBriefingMap(this.mapCanvasEl, this.currentMapId));
  }

  closeTacticalMap(): void {
    this.mapModalEl.classList.add('hidden');
  }

  setQuality(tier: QualityTier, hint: string): void {
    this.qualityBtns.forEach((btn) => {
      const isMatch = btn.dataset.quality === tier;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
    this.qualityHints.forEach((el) => {
      el.textContent = hint;
    });
  }

  setSupportState(selectedTier: SupportTierId, silverStock: number, goldStock: number, note = ''): void {
    this.supportTierBtns.forEach((btn) => {
      const isMatch = btn.dataset.supportTier === selectedTier;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
    this.supportStockEls.silver.textContent = `×${silverStock}`;
    this.supportStockEls.gold.textContent = `×${goldStock}`;
    if (note) {
      this.supportNoteEl.textContent = note;
      this.supportNoteEl.classList.add('visible');
    } else {
      this.supportNoteEl.textContent = '';
      this.supportNoteEl.classList.remove('visible');
    }
  }

  showFullscreenHint(): void {
    this.tipEl.classList.add('visible');
  }

  showTitle(): void {
    this.titleEl.classList.remove('hidden');
    this.pauseEl.classList.add('hidden');
    this.mapModalEl.classList.add('hidden');
  }

  showPause(): void {
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.remove('hidden');
    this.mapModalEl.classList.add('hidden');
  }

  hideAll(): void {
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.mapModalEl.classList.add('hidden');
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.titleEl.remove();
    this.pauseEl.remove();
    this.mapModalEl.remove();
  }
}
