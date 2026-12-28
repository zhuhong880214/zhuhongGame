import { BALANCE } from '../config/balance';
import { DESKTOP_CONTROL_GUIDE, MOBILE_CONTROL_GUIDE } from '../config/controls';
import { isIOSDevice, isStandaloneMode } from '../core/Fullscreen';
import { QUALITY_PRESETS, type QualityTier } from '../core/QualityManager';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { renderTacticalBriefingMap } from '../world/PearlHarborTerrain';
import type { MapId } from '../world/World';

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
  const pearlActive = initialMapId === 'pearl_harbor' ? ' active' : '';
  const midwayActive = initialMapId === 'midway_atoll' ? ' active' : '';
  const guadalActive = initialMapId === 'guadalcanal' ? ' active' : '';
  const classicActive = initialMapId === 'classic_fleet' ? ' active' : '';
  return `
    <div class="stage-bar" role="group" aria-label="战役地图">
      <span class="quality-label">战役</span>
      <div class="quality-seg">
        <button type="button" class="stage-btn${pearlActive}" data-map="pearl_harbor" aria-pressed="${initialMapId === 'pearl_harbor'}">M1 珍珠港</button>
        <button type="button" class="stage-btn${midwayActive}" data-map="midway_atoll" aria-pressed="${initialMapId === 'midway_atoll'}">M2 中途岛</button>
        <button type="button" class="stage-btn${guadalActive}" data-map="guadalcanal" aria-pressed="${initialMapId === 'guadalcanal'}">M3 瓜岛</button>
        <button type="button" class="stage-btn${classicActive}" data-map="classic_fleet" aria-pressed="${initialMapId === 'classic_fleet'}">经典海战</button>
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
  private readonly tipEl: HTMLElement;
  private readonly qualityBtns: NodeListOf<HTMLButtonElement>;
  private readonly qualityHints: NodeListOf<HTMLElement>;
  private readonly mapBtns: NodeListOf<HTMLButtonElement>;
  private readonly supportTierBtns: NodeListOf<HTMLButtonElement>;
  private readonly supportStockEls: Record<'silver' | 'gold', HTMLElement>;
  private readonly supportNoteEl: HTMLElement;
  private currentMapId: MapId;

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
    initialMapId: MapId = 'pearl_harbor'
  ) {
    this.currentMapId = initialMapId;
    const isMobileHint =
      !isStandaloneMode() &&
      (isIOSDevice() || navigator.maxTouchPoints > 0 || window.innerHeight <= 500);

    const tipText = isIOSDevice()
      ? '📺 浏览器地址栏会占用高度：iPhone Safari 请点底部分享按钮 →「添加到主屏幕」，再从桌面图标打开即可真全屏无地址栏！'
      : '📺 浏览器地址栏会占用高度：可点下方「全屏并开始」，或在浏览器菜单中选择「添加到主屏幕 / 安装应用」获得真全屏体验。';

    const eyebrowText =
      initialMapId === 'pearl_harbor'
        ? 'M1 战役 · 珍珠港环礁保卫战'
        : initialMapId === 'midway_atoll'
          ? 'M2 战役 · 中途岛双岛航母决战'
          : initialMapId === 'guadalcanal'
            ? 'M3 战役 · 瓜岛丛林峡谷低空穿梭'
            : 'V3 · 太平洋舰队决战';
    const subtitleText =
      initialMapId === 'pearl_harbor'
        ? '守卫福特岛与储油罐抵御 3 波突袭，最终飞越北山脊击沉外海敌军航母'
        : initialMapId === 'midway_atoll'
          ? '依托东岛与砂岛机场守住补给船队，迎战东北敌军航母主力编队'
          : initialMapId === 'guadalcanal'
            ? '压低至 240m 以下钻进隆加河峡谷规避山脊高炮，保卫亨德森机场并击沉北岸敌航母'
            : '击落全部 5 架敌机并击沉 4 艘敌舰（驱逐舰×2、巡洋舰、航母）';

    const mapTitleText =
      initialMapId === 'pearl_harbor'
        ? '珍珠港环礁 · 2D 战情简报'
        : initialMapId === 'midway_atoll'
          ? '中途岛双岛 · 2D 战情简报'
          : initialMapId === 'guadalcanal'
            ? '瓜岛峡谷 · 2D 战情简报'
            : '太平洋海战 · 2D 战情简报';

    // Title Screen
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'overlay';
    this.titleEl.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow" data-field="stage-eyebrow">${eyebrowText}</div>
        <h1 class="menu-title">太平洋长空 1942</h1>
        <p class="menu-subtitle" data-field="stage-subtitle">${subtitleText}</p>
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
        <p class="fullscreen-tip ${isMobileHint ? 'visible' : ''}" data-field="fs-tip">${tipText}</p>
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
    this.tipEl = this.titleEl.querySelector('[data-field="fs-tip"]')!;
    this.mapCanvasEl = this.mapModalEl.querySelector<HTMLCanvasElement>('.tactical-map-canvas')!;
    this.mapTitleEl = this.mapModalEl.querySelector<HTMLElement>('[data-field="map-title"]')!;
    this.qualityBtns = parent.querySelectorAll<HTMLButtonElement>('[data-quality]');
    this.qualityHints = parent.querySelectorAll<HTMLElement>('[data-field="quality-hint"]');
    this.mapBtns = this.titleEl.querySelectorAll<HTMLButtonElement>('[data-map]');
    this.supportTierBtns = this.titleEl.querySelectorAll<HTMLButtonElement>('[data-support-tier]');
    this.supportStockEls = {
      silver: this.titleEl.querySelector<HTMLElement>('[data-stock="silver"]')!,
      gold: this.titleEl.querySelector<HTMLElement>('[data-stock="gold"]')!,
    };
    this.supportNoteEl = this.titleEl.querySelector<HTMLElement>('[data-field="support-note"]')!;

    this.mapBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMap = btn.dataset.map as MapId | undefined;
        if (
          nextMap === 'pearl_harbor' ||
          nextMap === 'midway_atoll' ||
          nextMap === 'guadalcanal' ||
          nextMap === 'classic_fleet'
        ) {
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

  setMapState(mapId: MapId): void {
    this.currentMapId = mapId;
    this.mapBtns.forEach((btn) => {
      const match = btn.dataset.map === mapId;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
    if (mapId === 'pearl_harbor') {
      this.eyebrowEl.textContent = 'M1 战役 · 珍珠港环礁保卫战';
      this.subtitleEl.textContent = '守卫福特岛与储油罐抵御 3 波突袭，最终飞越北山脊击沉外海敌军航母';
      this.mapTitleEl.textContent = '珍珠港环礁 · 2D 战情简报';
    } else if (mapId === 'midway_atoll') {
      this.eyebrowEl.textContent = 'M2 战役 · 中途岛双岛航母决战';
      this.subtitleEl.textContent = '依托东岛与砂岛机场守住补给船队，迎战东北敌军航母主力编队';
      this.mapTitleEl.textContent = '中途岛双岛 · 2D 战情简报';
    } else if (mapId === 'guadalcanal') {
      this.eyebrowEl.textContent = 'M3 战役 · 瓜岛丛林峡谷低空穿梭';
      this.subtitleEl.textContent = '压低至 240m 以下钻进隆加河峡谷规避山脊高炮，保卫亨德森机场并击沉北岸敌航母';
      this.mapTitleEl.textContent = '瓜岛峡谷 · 2D 战情简报';
    } else {
      this.eyebrowEl.textContent = 'V3 · 太平洋舰队决战';
      this.subtitleEl.textContent = '击落全部 5 架敌机并击沉 4 艘敌舰（驱逐舰×2、巡洋舰、航母）';
      this.mapTitleEl.textContent = '太平洋海战 · 2D 战情简报';
    }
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
