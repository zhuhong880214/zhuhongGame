import { BALANCE } from '../config/balance';
import {
  AIRCRAFT_ORDER,
  AIRCRAFT_PRESETS,
  getAircraftSummary,
  isPlayerAircraftId,
  type PlayerAircraftId,
} from '../config/aircraft';
import { DESKTOP_CONTROL_GUIDE, MOBILE_CONTROL_GUIDE } from '../config/controls';
import {
  DEFAULT_MAP_ID,
  getMapConfig,
  MAP_ORDER,
  type GameMode,
  type MapId,
} from '../config/maps';
import { BEACH_DEFENSE_BALANCE, COASTAL_AA_BALANCE } from '../config/modeBalance';
import { isIOSDevice, isStandaloneMode } from '../core/Fullscreen';
import { QUALITY_PRESETS, type QualityTier } from '../core/QualityManager';
import { getAircraftMapProgress, loadAircraftProgressStore } from '../gameplay/AircraftProgress';
import type { SupportTierId } from '../gameplay/SupportInventory';
import { loadModeProgress } from '../modes/coastal/ModeProgress';
import { renderTacticalBriefingMap } from '../world/PearlHarborTerrain';
import type { TitleHotspotScreenPos, TitleModeId } from './TitleStage';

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
  onSelectAircraft: (id: PlayerAircraftId) => void;
  onToggleSound: () => boolean;
}

const MODE_LABELS: Record<TitleModeId, string> = {
  aircraft: '空战',
  coastal_aa: '高射炮',
  beach_defense: '抢滩防御',
};

const MODE_ORDER: readonly TitleModeId[] = ['aircraft', 'coastal_aa', 'beach_defense'];

function renderControlLines(items: readonly { keys: string; action: string }[]): string {
  return items
    .map(
      (it) =>
        `<div class="control-line"><span class="control-key">${it.keys}</span><span>${it.action}</span></div>`
    )
    .join('');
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

function renderAircraftBar(initialId: PlayerAircraftId): string {
  const btns = AIRCRAFT_ORDER.map((id) => {
    const active = id === initialId ? ' active' : '';
    return `<button type="button" class="aircraft-btn${active}" data-aircraft="${id}" aria-pressed="${id === initialId}">${AIRCRAFT_PRESETS[id].shortLabel}</button>`;
  }).join('');
  return `
    <div class="quality-bar aircraft-bar" role="group" aria-label="战机选择">
      <span class="quality-label">战机</span>
      <div class="quality-seg aircraft-seg">${btns}</div>
    </div>
    <p class="aircraft-summary" data-field="aircraft-summary">${getAircraftSummary(initialId)}</p>
  `;
}

/**
 * C-Layout "Scene Hotspot" Title Screen + Help/Settings/Tactical Map/Pause modals.
 * Keeps the main title surface minimal:
 * - Top-left poster title, top-right 3 compact buttons (?帮助 / 设置 / 声音)
 * - Center 3 clickable 3D model labels synced with TitleStage raycaster
 * - Bottom roulette/carousel map selector with swipe/drag/arrows/dots + 海图 button
 * - Bottom-right single >=64px 开始出击 button
 */
export class Menus {
  readonly titleEl: HTMLElement;
  readonly pauseEl: HTMLElement;
  private readonly helpModalEl: HTMLElement;
  private readonly settingsModalEl: HTMLElement;
  private readonly mapModalEl: HTMLElement;
  private readonly mapCanvasEl: HTMLCanvasElement;
  private readonly mapTitleEl: HTMLElement;
  private readonly stageEyebrowEl: HTMLElement;
  private readonly stageSubtitleEl: HTMLElement;
  private readonly modeProgressEl: HTMLElement;
  private readonly hotspotLayerEl: HTMLElement;
  private readonly hotspotBtns: Record<TitleModeId, HTMLButtonElement>;
  private readonly fallbackEl: HTMLElement;
  private readonly carouselViewportEl: HTMLElement;
  private readonly carouselTrackEl: HTMLElement;
  private readonly carouselWrapEl: HTMLElement;
  private readonly carouselCards: HTMLButtonElement[] = [];
  private readonly carouselDots: HTMLButtonElement[] = [];
  private readonly fixedMapHintEl: HTMLElement;
  private readonly helpTabBtns: NodeListOf<HTMLButtonElement>;
  private readonly helpPaneEls: NodeListOf<HTMLElement>;
  private readonly soundBtns: NodeListOf<HTMLButtonElement>;
  private readonly qualityBtns: NodeListOf<HTMLButtonElement>;
  private readonly qualityHints: NodeListOf<HTMLElement>;
  private readonly supportTierBtns: NodeListOf<HTMLButtonElement>;
  private readonly supportStockEls: Record<'silver' | 'gold', HTMLElement>;
  private readonly supportNoteEl: HTMLElement;
  private readonly aircraftBtns: NodeListOf<HTMLButtonElement>;
  private readonly aircraftSummaryEl: HTMLElement;
  private readonly fsTipEl: HTMLElement;
  private readonly callbacks: MenuCallbacks;

  private currentMapId: MapId;
  private currentMode: GameMode = 'aircraft';
  private webglFallback = false;
  private modalOpen = false;
  private thumbsBuilt = false;

  // Carousel drag/swipe state
  private dragActive = false;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragDeltaX = 0;
  private dragMoved = false;
  private cardStepPx = 112;

  private readonly handleResize = (): void => {
    this.updateCarouselLayout(false);
    if (!this.mapModalEl.classList.contains('hidden')) {
      renderTacticalBriefingMap(this.mapCanvasEl, this.currentMapId);
    }
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (this.titleEl.classList.contains('hidden')) return;
    if (e.code === 'Escape' && this.modalOpen) {
      this.closeOverlays();
      return;
    }
    if (this.modalOpen || this.currentMode !== 'aircraft') return;
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      this.stepMap(-1);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      this.stepMap(1);
    }
  };

  private readonly handleWindowPointerMove = (e: PointerEvent): void => {
    if (!this.dragActive || (this.dragPointerId !== null && e.pointerId !== this.dragPointerId)) return;
    const dx = e.clientX - this.dragStartX;
    this.dragDeltaX = dx;
    if (Math.abs(dx) > 6) this.dragMoved = true;
    const baseOffset = this.getCarouselOffsetForIndex(this.getCurrentMapIndex());
    this.carouselTrackEl.style.transition = 'none';
    this.carouselTrackEl.style.transform = `translate3d(${baseOffset + dx}px, 0, 0)`;
  };

  private readonly handleWindowPointerUp = (e: PointerEvent): void => {
    if (!this.dragActive || (this.dragPointerId !== null && e.pointerId !== this.dragPointerId)) return;
    this.dragActive = false;
    this.dragPointerId = null;
    const moved = this.dragDeltaX;
    const wasDrag = this.dragMoved;
    this.dragDeltaX = 0;
    this.dragMoved = false;

    if (wasDrag) {
      const idx = this.getCurrentMapIndex();
      // Roulette feel: snap left/right smoothly based on drag distance relative to card width
      const shift = Math.round(-moved / Math.max(48, this.cardStepPx * 0.65));
      const targetIdx = Math.max(0, Math.min(MAP_ORDER.length - 1, idx + shift));
      if (targetIdx !== idx) {
        this.callbacks.onSelectMap(MAP_ORDER[targetIdx]);
      } else {
        this.updateCarouselLayout(true);
      }
      // Suppress immediate click fired after pointer drag
      window.setTimeout(() => {
        this.carouselViewportEl.dataset.dragging = '0';
      }, 40);
    } else {
      this.carouselViewportEl.dataset.dragging = '0';
      this.updateCarouselLayout(true);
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
    initialMode: GameMode = 'aircraft',
    initialMuted = false,
    initialAircraft: PlayerAircraftId = 'f4f'
  ) {
    this.callbacks = callbacks;
    this.currentMapId = initialMapId;
    this.currentMode = initialMode;

    const isMobileHint =
      !isStandaloneMode() &&
      (isIOSDevice() || navigator.maxTouchPoints > 0 || window.innerHeight <= 500);
    const tipText = isIOSDevice()
      ? '📺 浏览器地址栏会占用高度：iPhone Safari 请点底部分享按钮 →「添加到主屏幕」，再从桌面图标打开即可真全屏无地址栏！'
      : '📺 浏览器地址栏会占用高度：可点「开始出击」尝试全屏，或在浏览器菜单中选择「添加到主屏幕 / 安装应用」获得真全屏体验。';

    const initCfg = getMapConfig(initialMapId);

    // ===== Title Screen (C Layout: Scene Hotspot) =====
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'start-screen';
    this.titleEl.innerHTML = `
      <div class="start-scrim" aria-hidden="true"></div>

      <header class="start-topbar">
        <div class="start-brand">
          <h1 class="start-title">太平洋长空<span>1942</span></h1>
        </div>
        <div class="start-actions" role="group" aria-label="快捷入口">
          <button type="button" class="start-icon-btn" data-btn="open-help" aria-label="操作帮助">
            <span class="s-ico">?</span><span class="s-txt">帮助</span>
          </button>
          <button type="button" class="start-icon-btn" data-btn="open-settings" aria-label="设置">
            <span class="s-ico">⚙</span><span class="s-txt">设置</span>
          </button>
          <button type="button" class="start-icon-btn" data-btn="toggle-sound" aria-label="声音开关" aria-pressed="${String(initialMuted)}">
            <span class="s-ico" data-field="sound-ico">${initialMuted ? '🔇' : '🔊'}</span><span class="s-txt">声音</span>
          </button>
        </div>
      </header>

      <div class="start-hint-top" aria-hidden="true">点场景里的模型选模式</div>

      <div class="hotspot-labels" data-layer="hotspots">
        <button type="button" class="hotspot-label" data-mode="aircraft" aria-pressed="false">空战</button>
        <button type="button" class="hotspot-label" data-mode="coastal_aa" aria-pressed="false">高射炮</button>
        <button type="button" class="hotspot-label" data-mode="beach_defense" aria-pressed="false">抢滩防御</button>
      </div>

      <div class="start-fallback hidden" data-layer="fallback">
        <div class="fallback-note">当前设备无法启动 3D 场景，已切换为兼容视图</div>
        <div class="fallback-modes">
          <button type="button" class="fallback-mode-btn" data-fb-mode="aircraft">✈️ 空战</button>
          <button type="button" class="fallback-mode-btn" data-fb-mode="coastal_aa">🎯 高射炮</button>
          <button type="button" class="fallback-mode-btn" data-fb-mode="beach_defense">🏖️ 抢滩防御</button>
        </div>
      </div>

      <div class="start-bottom">
        <div class="start-map-panel">
          <div class="start-map-meta">
            <span class="start-map-eyebrow" data-field="stage-eyebrow">${initCfg.eyebrow}</span>
            <span class="start-map-sub" data-field="stage-subtitle">${initCfg.subtitle}</span>
            <span class="mode-progress-pill hidden" data-field="mode-progress" aria-live="polite"></span>
          </div>

          <div class="carousel-row">
            <button type="button" class="carousel-arrow" data-btn="map-prev" aria-label="上一张地图">‹</button>
            <div class="carousel-viewport" data-layer="carousel-viewport" data-dragging="0">
              <div class="carousel-track" data-layer="carousel-track">
                ${MAP_ORDER.map((id, idx) => {
                  const c = getMapConfig(id);
                  return `
                    <button type="button" class="map-card${id === initialMapId ? ' active' : ''}" data-map="${id}" data-idx="${idx}" aria-pressed="${id === initialMapId}">
                      <canvas class="map-card-thumb" width="144" height="80" data-thumb="${id}" aria-hidden="true"></canvas>
                      <span class="map-card-clear hidden" data-clear="${id}" aria-label="已通关">✓</span>
                      <span class="map-card-label">${c.buttonLabel}</span>
                    </button>
                  `;
                }).join('')}
              </div>
              <div class="carousel-fixed-hint hidden" data-field="fixed-map-hint">固定战场：珍珠港福特岛</div>
            </div>
            <button type="button" class="carousel-arrow" data-btn="map-next" aria-label="下一张地图">›</button>
            <button type="button" class="carousel-chart-btn" data-btn="open-map" title="查看2D战情海图" aria-label="查看海图">🗺️ 海图</button>
          </div>

          <div class="carousel-dots" role="tablist" aria-label="地图位置">
            ${MAP_ORDER.map((id, idx) => {
              const c = getMapConfig(id);
              return `<button type="button" class="carousel-dot${id === initialMapId ? ' active' : ''}" data-dot-idx="${idx}" role="tab" aria-label="${c.buttonLabel}" aria-selected="${id === initialMapId}"></button>`;
            }).join('')}
          </div>
        </div>

        <button type="button" class="start-cta-btn" data-btn="start-fs">
          <span>开始出击</span><span class="cta-tri" aria-hidden="true">▶</span>
        </button>
      </div>
    `;
    parent.appendChild(this.titleEl);

    // ===== Help Modal (All 3 modes' existing control copy verbatim) =====
    this.helpModalEl = document.createElement('div');
    this.helpModalEl.className = 'overlay hidden';
    this.helpModalEl.innerHTML = `
      <div class="menu-card start-modal-card">
        <div class="tactical-map-header">
          <h3 class="tactical-map-title">操作帮助</h3>
          <button type="button" class="icon-btn map-close-btn" data-btn="close-help" aria-label="关闭帮助">✕</button>
        </div>
        <div class="help-tabs" role="tablist" aria-label="模式操控说明">
          <button type="button" class="help-tab active" data-help-tab="aircraft" role="tab" aria-selected="true">✈️ 空战</button>
          <button type="button" class="help-tab" data-help-tab="coastal_aa" role="tab" aria-selected="false">🎯 高射炮</button>
          <button type="button" class="help-tab" data-help-tab="beach_defense" role="tab" aria-selected="false">🏖️ 抢滩防御</button>
        </div>
        <div class="help-pane" data-help-pane="aircraft">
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
        </div>
        <div class="help-pane hidden" data-help-pane="coastal_aa">
          <div class="controls-grid">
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
          </div>
        </div>
        <div class="help-pane hidden" data-help-pane="beach_defense">
          <div class="controls-grid">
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
          </div>
        </div>
        <p class="fullscreen-tip ${isMobileHint ? 'visible' : ''}" data-field="fs-tip">${tipText}</p>
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="close-help-ok">知道了</button>
        </div>
      </div>
    `;
    parent.appendChild(this.helpModalEl);

    // ===== Settings Modal (Quality / Support / Sound) =====
    this.settingsModalEl = document.createElement('div');
    this.settingsModalEl.className = 'overlay hidden';
    this.settingsModalEl.innerHTML = `
      <div class="menu-card start-modal-card">
        <div class="tactical-map-header">
          <h3 class="tactical-map-title">设置</h3>
          <button type="button" class="icon-btn map-close-btn" data-btn="close-settings" aria-label="关闭设置">✕</button>
        </div>
        <div class="settings-modal-body">
          ${renderQualityBar(initialTier)}
          ${renderSupportBar(initialSupportTier, initialSilverStock, initialGoldStock)}
          <p class="support-note" data-field="support-note"></p>
          ${renderAircraftBar(initialAircraft)}
          <div class="quality-bar" role="group" aria-label="声音设置">
            <span class="quality-label">声音</span>
            <button type="button" class="menu-btn settings-sound-btn" data-btn="toggle-sound" aria-pressed="${String(initialMuted)}">
              <span data-field="sound-ico">${initialMuted ? '🔇' : '🔊'}</span>
              <span data-field="sound-txt">${initialMuted ? '已静音' : '开启'}</span>
            </button>
          </div>
          <p class="bgm-credit" style="margin:2px 0 0;font-size:clamp(9px,1.8vmin,10.5px);color:rgba(226,232,240,.72);text-align:center;">BGM: "At Launch" — Kevin MacLeod (CC BY 4.0)</p>
        </div>
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="close-settings-ok">完成</button>
        </div>
      </div>
    `;
    parent.appendChild(this.settingsModalEl);

    // ===== 2D Tactical Briefing Map Modal =====
    this.mapModalEl = document.createElement('div');
    this.mapModalEl.id = 'tactical-map-modal';
    this.mapModalEl.className = 'overlay hidden';
    this.mapModalEl.innerHTML = `
      <div class="menu-card tactical-map-card">
        <div class="tactical-map-header">
          <h3 class="tactical-map-title" data-field="map-title">${initCfg.briefingTitle}</h3>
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

    // ===== Pause Screen =====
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

    // Bind refs
    this.stageEyebrowEl = this.titleEl.querySelector('[data-field="stage-eyebrow"]')!;
    this.stageSubtitleEl = this.titleEl.querySelector('[data-field="stage-subtitle"]')!;
    this.modeProgressEl = this.titleEl.querySelector('[data-field="mode-progress"]')!;
    this.hotspotLayerEl = this.titleEl.querySelector('[data-layer="hotspots"]')!;
    this.fallbackEl = this.titleEl.querySelector('[data-layer="fallback"]')!;
    this.carouselWrapEl = this.titleEl.querySelector('.carousel-row')!;
    this.carouselViewportEl = this.titleEl.querySelector('[data-layer="carousel-viewport"]')!;
    this.carouselTrackEl = this.titleEl.querySelector('[data-layer="carousel-track"]')!;
    this.fixedMapHintEl = this.titleEl.querySelector('[data-field="fixed-map-hint"]')!;
    this.mapCanvasEl = this.mapModalEl.querySelector<HTMLCanvasElement>('.tactical-map-canvas')!;
    this.mapTitleEl = this.mapModalEl.querySelector<HTMLElement>('[data-field="map-title"]')!;
    this.helpTabBtns = this.helpModalEl.querySelectorAll<HTMLButtonElement>('[data-help-tab]');
    this.helpPaneEls = this.helpModalEl.querySelectorAll<HTMLElement>('[data-help-pane]');
    this.soundBtns = parent.querySelectorAll<HTMLButtonElement>('[data-btn="toggle-sound"]');
    this.qualityBtns = parent.querySelectorAll<HTMLButtonElement>('[data-quality]');
    this.qualityHints = parent.querySelectorAll<HTMLElement>('[data-field="quality-hint"]');
    this.supportTierBtns = this.settingsModalEl.querySelectorAll<HTMLButtonElement>('[data-support-tier]');
    this.supportStockEls = {
      silver: this.settingsModalEl.querySelector<HTMLElement>('[data-stock="silver"]')!,
      gold: this.settingsModalEl.querySelector<HTMLElement>('[data-stock="gold"]')!,
    };
    this.supportNoteEl = this.settingsModalEl.querySelector<HTMLElement>('[data-field="support-note"]')!;
    this.aircraftBtns = this.settingsModalEl.querySelectorAll<HTMLButtonElement>('[data-aircraft]');
    this.aircraftSummaryEl = this.settingsModalEl.querySelector<HTMLElement>('[data-field="aircraft-summary"]')!;
    this.fsTipEl = this.helpModalEl.querySelector<HTMLElement>('[data-field="fs-tip"]')!;

    this.hotspotBtns = {
      aircraft: this.titleEl.querySelector<HTMLButtonElement>('.hotspot-label[data-mode="aircraft"]')!,
      coastal_aa: this.titleEl.querySelector<HTMLButtonElement>('.hotspot-label[data-mode="coastal_aa"]')!,
      beach_defense: this.titleEl.querySelector<HTMLButtonElement>('.hotspot-label[data-mode="beach_defense"]')!,
    };
    this.titleEl.querySelectorAll<HTMLButtonElement>('.map-card').forEach((c) => this.carouselCards.push(c));
    this.titleEl.querySelectorAll<HTMLButtonElement>('.carousel-dot').forEach((d) => this.carouselDots.push(d));

    // Mode label & fallback clicks
    for (const mode of MODE_ORDER) {
      this.hotspotBtns[mode].addEventListener('click', (e) => {
        e.stopPropagation();
        this.hotspotBtns[mode].blur();
        this.callbacks.onSelectMode(mode);
      });
    }
    this.fallbackEl.querySelectorAll<HTMLButtonElement>('[data-fb-mode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const m = btn.dataset.fbMode as TitleModeId | undefined;
        if (m === 'aircraft' || m === 'coastal_aa' || m === 'beach_defense') {
          this.callbacks.onSelectMode(m);
        }
      });
    });

    // Top-right 3 compact action buttons
    this.titleEl.querySelector('[data-btn="open-help"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openHelp();
    });
    this.titleEl.querySelector('[data-btn="open-settings"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openSettings();
    });
    this.soundBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        btn.blur();
        const muted = this.callbacks.onToggleSound();
        this.setSoundMuted(muted);
      });
    });

    // Carousel drag / swipe / arrows / dots / cards
    this.carouselViewportEl.addEventListener('pointerdown', (e) => {
      if (this.currentMode !== 'aircraft') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      this.dragActive = true;
      this.dragPointerId = e.pointerId;
      this.dragStartX = e.clientX;
      this.dragDeltaX = 0;
      this.dragMoved = false;
      this.carouselViewportEl.dataset.dragging = '1';
    });
    this.carouselCards.forEach((card, idx) => {
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.dragMoved || this.currentMode !== 'aircraft') return;
        this.callbacks.onSelectMap(MAP_ORDER[idx]);
      });
    });
    this.carouselDots.forEach((dot, idx) => {
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.currentMode !== 'aircraft') return;
        this.callbacks.onSelectMap(MAP_ORDER[idx]);
      });
    });
    this.titleEl.querySelector('[data-btn="map-prev"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.currentMode === 'aircraft') this.stepMap(-1);
    });
    this.titleEl.querySelector('[data-btn="map-next"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.currentMode === 'aircraft') this.stepMap(1);
    });
    this.titleEl.querySelector('[data-btn="open-map"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openTacticalMap();
    });

    // Help modal tabs & close
    this.helpTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.helpTab;
        this.setHelpTab(target === 'coastal_aa' || target === 'beach_defense' ? target : 'aircraft');
      });
    });
    this.helpModalEl.querySelector('[data-btn="close-help"]')!.addEventListener('click', () => this.closeOverlays());
    this.helpModalEl.querySelector('[data-btn="close-help-ok"]')!.addEventListener('click', () => this.closeOverlays());

    // Settings modal controls & close
    this.settingsModalEl.querySelector('[data-btn="close-settings"]')!.addEventListener('click', () => this.closeOverlays());
    this.settingsModalEl.querySelector('[data-btn="close-settings-ok"]')!.addEventListener('click', () => this.closeOverlays());
    this.qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.quality as QualityTier | undefined;
        if (tier === 'low' || tier === 'medium' || tier === 'high') {
          this.callbacks.onSelectQuality(tier);
        }
      });
    });
    this.supportTierBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.supportTier as SupportTierId | undefined;
        if (tier === 'free' || tier === 'silver' || tier === 'gold') {
          this.callbacks.onSelectSupportTier(tier);
        }
      });
    });
    this.settingsModalEl.querySelector('[data-btn="sim-restock"]')!.addEventListener('click', () => {
      this.callbacks.onSimulateSupportPurchase();
    });
    this.aircraftBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        btn.blur();
        const id = btn.dataset.aircraft;
        if (isPlayerAircraftId(id)) this.callbacks.onSelectAircraft(id);
      });
    });

    // Map modal
    this.mapModalEl.querySelector('[data-btn="close-map"]')!.addEventListener('click', () => this.closeOverlays());
    this.mapModalEl.querySelector('[data-btn="map-close-text"]')!.addEventListener('click', () => this.closeOverlays());
    this.mapModalEl.querySelector('[data-btn="map-start"]')!.addEventListener('click', () => {
      this.closeOverlays();
      this.callbacks.onStartFullscreen();
    });

    // Single primary Start button (tries fullscreen first, proceeds even if rejected)
    this.titleEl.querySelector('[data-btn="start-fs"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onStartFullscreen();
    });

    // Pause buttons
    this.pauseEl.querySelector('[data-btn="resume"]')!.addEventListener('click', this.callbacks.onResume);
    this.pauseEl.querySelector('[data-btn="toggle-fs"]')!.addEventListener('click', this.callbacks.onToggleFullscreen);
    this.pauseEl.querySelector('[data-btn="restart"]')!.addEventListener('click', this.callbacks.onRestart);
    this.pauseEl.querySelector('[data-btn="title"]')!.addEventListener('click', this.callbacks.onReturnTitle);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
    window.addEventListener('pointercancel', this.handleWindowPointerUp);

    requestAnimationFrame(() => {
      this.buildThumbnailsOnce();
      this.updateCarouselLayout(false);
    });
  }

  private buildThumbnailsOnce(): void {
    if (this.thumbsBuilt) return;
    this.thumbsBuilt = true;
    const thumbs = this.titleEl.querySelectorAll<HTMLCanvasElement>('[data-thumb]');
    thumbs.forEach((canvas) => {
      const id = canvas.dataset.thumb as MapId | undefined;
      if (id) {
        try {
          renderTacticalBriefingMap(canvas, id);
        } catch {
          // Safe fallback if canvas unavailable
        }
      }
    });
  }

  private getCurrentMapIndex(): number {
    const idx = MAP_ORDER.indexOf(this.currentMapId);
    return idx >= 0 ? idx : 0;
  }

  private getCarouselOffsetForIndex(idx: number): number {
    const vpW = this.carouselViewportEl.clientWidth || 380;
    const sample = this.carouselCards[0];
    const cardW = sample ? sample.offsetWidth || 104 : 104;
    const gap = 8;
    this.cardStepPx = cardW + gap;
    const centerX = vpW * 0.5;
    return centerX - (idx * this.cardStepPx + cardW * 0.5);
  }

  private updateCarouselLayout(animate: boolean): void {
    const idx = this.getCurrentMapIndex();
    const offset = this.getCarouselOffsetForIndex(idx);
    this.carouselTrackEl.style.transition = animate
      ? 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1)'
      : 'none';
    this.carouselTrackEl.style.transform = `translate3d(${Math.round(offset)}px, 0, 0)`;

    this.carouselCards.forEach((card, i) => {
      const active = i === idx;
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', String(active));
    });
    this.carouselDots.forEach((dot, i) => {
      const active = i === idx;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-selected', String(active));
    });
  }

  private stepMap(dir: number): void {
    const nextIdx = (this.getCurrentMapIndex() + dir + MAP_ORDER.length) % MAP_ORDER.length;
    this.callbacks.onSelectMap(MAP_ORDER[nextIdx]);
  }

  isModalOpen(): boolean {
    return this.modalOpen;
  }

  enableWebGLFallback(): void {
    this.webglFallback = true;
    this.titleEl.classList.add('fallback-active');
    this.hotspotLayerEl.classList.add('hidden');
    this.fallbackEl.classList.remove('hidden');
  }

  updateHotspotLabels(positions: readonly TitleHotspotScreenPos[]): void {
    if (this.webglFallback || this.titleEl.classList.contains('hidden')) return;
    for (const p of positions) {
      const btn = this.hotspotBtns[p.mode];
      if (!btn) continue;
      btn.style.display = p.visible ? 'inline-flex' : 'none';
      btn.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
    }
  }

  private setHelpTab(tab: TitleModeId): void {
    this.helpTabBtns.forEach((btn) => {
      const active = btn.dataset.helpTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    this.helpPaneEls.forEach((pane) => {
      pane.classList.toggle('hidden', pane.dataset.helpPane !== tab);
    });
  }

  private refreshMapClearBadges(mode: GameMode): void {
    const store = mode === 'aircraft' ? loadAircraftProgressStore() : null;
    for (const card of this.carouselCards) {
      const id = card.dataset.map as MapId | undefined;
      const badge = card.querySelector<HTMLElement>('.map-card-clear');
      if (!badge || !id) continue;
      const cleared = Boolean(store && (store[id]?.clearedCount ?? 0) > 0);
      badge.classList.toggle('hidden', !cleared);
    }
  }

  private refreshModeProgress(mode: GameMode, mapId: MapId = this.currentMapId): void {
    this.refreshMapClearBadges(mode);
    if (mode === 'aircraft') {
      const progress = getAircraftMapProgress(mapId);
      const played = progress.lastPlayedAt > 0 || progress.bestScore > 0 || progress.clearedCount > 0;
      if (!played) {
        this.modeProgressEl.textContent = '';
        this.modeProgressEl.classList.add('hidden');
      } else {
        this.modeProgressEl.textContent =
          progress.clearedCount > 0
            ? `✓ 已通关 ${progress.clearedCount} 次 · 最高分 ${progress.bestScore}`
            : `最高分 ${progress.bestScore} · 最高波次 ${progress.highestWave}`;
        this.modeProgressEl.classList.remove('hidden');
      }
      return;
    }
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
    for (const m of MODE_ORDER) {
      const match = m === mode;
      this.hotspotBtns[m].classList.toggle('active', match);
      this.hotspotBtns[m].setAttribute('aria-pressed', String(match));
      this.hotspotBtns[m].textContent = MODE_LABELS[m];
      const fb = this.fallbackEl.querySelector<HTMLButtonElement>(`[data-fb-mode="${m}"]`);
      if (fb) {
        fb.classList.toggle('active', match);
        fb.setAttribute('aria-pressed', String(match));
      }
    }
    this.refreshModeProgress(mode, mapId);

    const isCoastalAA = mode === 'coastal_aa';
    const isBeach = mode === 'beach_defense';
    const isFixed = isCoastalAA || isBeach;
    this.carouselWrapEl.classList.toggle('is-fixed', isFixed);
    this.fixedMapHintEl.classList.toggle('hidden', !isFixed);

    if (isCoastalAA) {
      this.stageEyebrowEl.textContent = 'V4 高射炮防空 · 珍珠港福特岛';
      this.stageSubtitleEl.textContent = '纯防空作战：操纵双联高射炮锁定提前量圆点，击退 2 波俯冲敌机保卫福特岛空域！';
    } else if (isBeach) {
      this.stageEyebrowEl.textContent = 'V4 抢滩防御 · 珍珠港福特岛南滩';
      this.stageSubtitleEl.textContent = '反登陆作战：用机枪阵地扫射登陆艇与抢滩步兵，切岸防重炮轰击近海支援舰！';
    } else {
      this.setMapState(mapId);
    }
    this.setHelpTab(mode === 'coastal_aa' || mode === 'beach_defense' ? mode : 'aircraft');
  }

  setMapState(mapId: MapId): void {
    this.currentMapId = mapId;
    this.updateCarouselLayout(true);
    const mapCfg = getMapConfig(mapId);
    this.mapTitleEl.textContent = mapCfg.briefingTitle;
    if (this.currentMode === 'aircraft') {
      this.stageEyebrowEl.textContent = mapCfg.eyebrow;
      this.stageSubtitleEl.textContent = mapCfg.subtitle;
      this.refreshModeProgress('aircraft', mapId);
    }
    if (!this.mapModalEl.classList.contains('hidden')) {
      renderTacticalBriefingMap(this.mapCanvasEl, mapId);
    }
  }

  setAircraftState(id: PlayerAircraftId): void {
    this.aircraftBtns.forEach((btn) => {
      const match = btn.dataset.aircraft === id;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-pressed', String(match));
    });
    this.aircraftSummaryEl.textContent = getAircraftSummary(id);
  }

  setSoundMuted(muted: boolean): void {
    this.soundBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(muted));
      const ico = btn.querySelector('[data-field="sound-ico"]');
      if (ico) ico.textContent = muted ? '🔇' : '🔊';
      const txt = btn.querySelector('[data-field="sound-txt"]');
      if (txt) txt.textContent = muted ? '已静音' : '开启';
    });
  }

  openHelp(): void {
    this.modalOpen = true;
    this.helpModalEl.classList.remove('hidden');
    this.settingsModalEl.classList.add('hidden');
    this.mapModalEl.classList.add('hidden');
  }

  openSettings(): void {
    this.modalOpen = true;
    this.settingsModalEl.classList.remove('hidden');
    this.helpModalEl.classList.add('hidden');
    this.mapModalEl.classList.add('hidden');
  }

  openTacticalMap(): void {
    this.modalOpen = true;
    this.mapModalEl.classList.remove('hidden');
    this.helpModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
    requestAnimationFrame(() => renderTacticalBriefingMap(this.mapCanvasEl, this.currentMapId));
  }

  closeOverlays(): void {
    this.modalOpen = false;
    this.helpModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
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
    this.fsTipEl.classList.add('visible');
  }

  showTitle(): void {
    this.closeOverlays();
    this.titleEl.classList.remove('hidden');
    this.pauseEl.classList.add('hidden');
    requestAnimationFrame(() => {
      this.buildThumbnailsOnce();
      this.updateCarouselLayout(false);
    });
  }

  showPause(): void {
    this.closeOverlays();
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.remove('hidden');
  }

  hideAll(): void {
    this.closeOverlays();
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('pointermove', this.handleWindowPointerMove);
    window.removeEventListener('pointerup', this.handleWindowPointerUp);
    window.removeEventListener('pointercancel', this.handleWindowPointerUp);
    this.titleEl.remove();
    this.helpModalEl.remove();
    this.settingsModalEl.remove();
    this.pauseEl.remove();
    this.mapModalEl.remove();
  }
}
