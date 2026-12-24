import { DESKTOP_CONTROL_GUIDE, MOBILE_CONTROL_GUIDE } from '../config/controls';
import { isIOSDevice, isStandaloneMode } from '../core/Fullscreen';

export interface MenuCallbacks {
  onStart: () => void;
  onStartFullscreen: () => void;
  onToggleFullscreen: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
}

function renderControlLines(items: readonly { keys: string; action: string }[]): string {
  return items
    .map(
      (it) =>
        `<div class="control-line"><span class="control-key">${it.keys}</span><span>${it.action}</span></div>`
    )
    .join('');
}

export class Menus {
  readonly titleEl: HTMLElement;
  readonly pauseEl: HTMLElement;
  private readonly tipEl: HTMLElement;

  constructor(parent: HTMLElement, callbacks: MenuCallbacks) {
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
        <div class="menu-eyebrow">V3 · 阶段 2 完整战斗系统</div>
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

    this.titleEl.querySelector('[data-btn="start-fs"]')!.addEventListener('click', callbacks.onStartFullscreen);
    this.titleEl.querySelector('[data-btn="start"]')!.addEventListener('click', callbacks.onStart);
    this.pauseEl.querySelector('[data-btn="resume"]')!.addEventListener('click', callbacks.onResume);
    this.pauseEl.querySelector('[data-btn="toggle-fs"]')!.addEventListener('click', callbacks.onToggleFullscreen);
    this.pauseEl.querySelector('[data-btn="restart"]')!.addEventListener('click', callbacks.onRestart);
    this.pauseEl.querySelector('[data-btn="title"]')!.addEventListener('click', callbacks.onReturnTitle);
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
