import { DESKTOP_CONTROL_GUIDE, MOBILE_CONTROL_GUIDE } from '../config/controls';
import { isIOSDevice, isStandaloneMode } from '../core/Fullscreen';
import { QUALITY_PRESETS, type QualityTier } from '../core/QualityManager';

export interface MenuCallbacks {
  onStart: () => void;
  onStartFullscreen: () => void;
  onToggleFullscreen: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onSelectQuality: (tier: QualityTier) => void;
}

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

export class Menus {
  readonly titleEl: HTMLElement;
  readonly pauseEl: HTMLElement;
  private readonly tipEl: HTMLElement;
  private readonly qualityBtns: NodeListOf<HTMLButtonElement>;
  private readonly qualityHints: NodeListOf<HTMLElement>;

  constructor(parent: HTMLElement, callbacks: MenuCallbacks, initialTier: QualityTier = 'medium') {
    const isMobileHint =
      !isStandaloneMode() &&
      (isIOSDevice() || navigator.maxTouchPoints > 0 || window.innerHeight <= 500);

    const tipText = isIOSDevice()
      ? '📺 浏览器地址栏会占用高度：iPhone Safari 请点底部分享按钮 →「添加到主屏幕」，再从桌面图标打开即可真全屏无地址栏！'
      : '📺 浏览器地址栏会占用高度：可点下方「全屏并开始」，或在浏览器菜单中选择「添加到主屏幕 / 安装应用」获得真全屏体验。';

    // Title Screen
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'overlay';
    this.titleEl.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow">V3 · 视觉优化批次 C</div>
        <h1 class="menu-title">太平洋长空 1942</h1>
        <p class="menu-subtitle">击落全部 5 架敌机并击沉 4 艘敌舰（驱逐舰×2、巡洋舰、航母）</p>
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
        ${renderQualityBar(initialTier)}
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="start-fs">⛶ 全屏并开始</button>
          <button type="button" class="menu-btn" data-btn="start">开始出击</button>
        </div>
      </div>
    `;
    parent.appendChild(this.titleEl);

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

    this.tipEl = this.titleEl.querySelector('[data-field="fs-tip"]')!;
    this.qualityBtns = parent.querySelectorAll<HTMLButtonElement>('[data-quality]');
    this.qualityHints = parent.querySelectorAll<HTMLElement>('[data-field="quality-hint"]');

    this.qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = btn.dataset.quality as QualityTier | undefined;
        if (tier === 'low' || tier === 'medium' || tier === 'high') {
          callbacks.onSelectQuality(tier);
        }
      });
    });

    this.titleEl.querySelector('[data-btn="start-fs"]')!.addEventListener('click', callbacks.onStartFullscreen);
    this.titleEl.querySelector('[data-btn="start"]')!.addEventListener('click', callbacks.onStart);
    this.pauseEl.querySelector('[data-btn="resume"]')!.addEventListener('click', callbacks.onResume);
    this.pauseEl.querySelector('[data-btn="toggle-fs"]')!.addEventListener('click', callbacks.onToggleFullscreen);
    this.pauseEl.querySelector('[data-btn="restart"]')!.addEventListener('click', callbacks.onRestart);
    this.pauseEl.querySelector('[data-btn="title"]')!.addEventListener('click', callbacks.onReturnTitle);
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

  showFullscreenHint(): void {
    this.tipEl.classList.add('visible');
  }

  showTitle(): void {
    this.titleEl.classList.remove('hidden');
    this.pauseEl.classList.add('hidden');
  }

  showPause(): void {
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.remove('hidden');
  }

  hideAll(): void {
    this.titleEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
  }

  dispose(): void {
    this.titleEl.remove();
    this.pauseEl.remove();
  }
}
