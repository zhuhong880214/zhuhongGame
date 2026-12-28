import type { MapId } from '../world/World';

export interface SortieSummary {
  victory: boolean;
  reason?: 'hp' | 'fuel' | 'cleared' | 'base';
  mapId?: MapId;
  kills: number;
  totalEnemies: number;
  shipsSunk: number;
  totalShips: number;
  accuracyPct: number;
  elapsedSec: number;
  score: number;
}

export class ResultsScreen {
  readonly root: HTMLElement;

  private readonly eyebrowEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly killsEl: HTMLElement;
  private readonly shipsEl: HTMLElement;
  private readonly accuracyEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly scoreEl: HTMLElement;

  constructor(parent: HTMLElement, onReplay: () => void, onReturnTitle: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'overlay hidden';
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow" data-field="eyebrow">SORTIE COMPLETE</div>
        <h2 class="menu-title" data-field="title">海空大捷！</h2>
        <div class="stats-grid">
          <div class="stat-tile">
            <div class="stat-tile-label">击落敌机</div>
            <div class="stat-tile-val" data-field="kills">0 / 5</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">击沉敌舰</div>
            <div class="stat-tile-val" data-field="ships">0 / 4</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">命中率</div>
            <div class="stat-tile-val" data-field="accuracy">0%</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">耗时</div>
            <div class="stat-tile-val" data-field="time">0.0s</div>
          </div>
          <div class="stat-tile" style="grid-column: span 2;">
            <div class="stat-tile-label">总得分</div>
            <div class="stat-tile-val" data-field="score">0</div>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="menu-btn primary" data-btn="replay">再来一局</button>
          <button type="button" class="menu-btn" data-btn="title">返回标题</button>
        </div>
      </div>
    `;
    parent.appendChild(this.root);

    this.eyebrowEl = this.root.querySelector('[data-field="eyebrow"]')!;
    this.titleEl = this.root.querySelector('[data-field="title"]')!;
    this.killsEl = this.root.querySelector('[data-field="kills"]')!;
    this.shipsEl = this.root.querySelector('[data-field="ships"]')!;
    this.accuracyEl = this.root.querySelector('[data-field="accuracy"]')!;
    this.timeEl = this.root.querySelector('[data-field="time"]')!;
    this.scoreEl = this.root.querySelector('[data-field="score"]')!;

    this.root.querySelector('[data-btn="replay"]')!.addEventListener('click', onReplay);
    this.root.querySelector('[data-btn="title"]')!.addEventListener('click', onReturnTitle);
  }

  show(summary: SortieSummary): void {
    if (summary.victory) {
      if (summary.mapId === 'pearl_harbor') {
        this.eyebrowEl.textContent = 'VICTORY · 珍珠港防空大捷';
        this.titleEl.textContent = '三波突袭击退 · 港口保全！';
      } else if (summary.mapId === 'midway_atoll') {
        this.eyebrowEl.textContent = 'VICTORY · 中途岛航母大捷';
        this.titleEl.textContent = '敌机动航母全灭 · 双岛与船队保全！';
      } else if (summary.mapId === 'guadalcanal') {
        this.eyebrowEl.textContent = 'VICTORY · 瓜岛峡谷大捷';
        this.titleEl.textContent = '低空突防成功 · 亨德森机场保全！';
      } else {
        this.eyebrowEl.textContent = 'VICTORY · 海空大捷';
        this.titleEl.textContent = '舰队全灭 · 出击胜利！';
      }
    } else if (summary.reason === 'base') {
      if (summary.mapId === 'midway_atoll') {
        this.eyebrowEl.textContent = 'DEFEAT · 基地失守';
        this.titleEl.textContent = '中途岛机场与补给船队失守';
      } else if (summary.mapId === 'guadalcanal') {
        this.eyebrowEl.textContent = 'DEFEAT · 基地失守';
        this.titleEl.textContent = '亨德森机场遭敌摧毁';
      } else {
        this.eyebrowEl.textContent = 'DEFEAT · 基地失守';
        this.titleEl.textContent = '珍珠港基地遭敌摧毁';
      }
    } else if (summary.reason === 'fuel') {
      this.eyebrowEl.textContent = 'DEFEAT · 燃油耗尽';
      this.titleEl.textContent = '紧急迫降失败';
    } else {
      this.eyebrowEl.textContent = 'DEFEAT · 战机坠毁';
      this.titleEl.textContent = '出击失败';
    }
    this.killsEl.textContent = `${summary.kills} / ${summary.totalEnemies}`;
    this.shipsEl.textContent = `${summary.shipsSunk} / ${summary.totalShips}`;
    this.accuracyEl.textContent = `${summary.accuracyPct}%`;
    this.timeEl.textContent = `${summary.elapsedSec.toFixed(1)}s`;
    this.scoreEl.textContent = `${summary.score}`;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  dispose(): void {
    this.root.remove();
  }
}
