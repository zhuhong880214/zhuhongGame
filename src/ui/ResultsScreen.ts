export interface SortieSummary {
  victory: boolean;
  kills: number;
  totalEnemies: number;
  accuracyPct: number;
  elapsedSec: number;
  score: number;
}

export class ResultsScreen {
  readonly root: HTMLElement;

  private readonly eyebrowEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly killsEl: HTMLElement;
  private readonly accuracyEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly scoreEl: HTMLElement;

  constructor(parent: HTMLElement, onReplay: () => void, onReturnTitle: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'overlay hidden';
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow" data-field="eyebrow">SORTIE COMPLETE</div>
        <h2 class="menu-title" data-field="title">出击胜利</h2>
        <div class="stats-grid">
          <div class="stat-tile">
            <div class="stat-tile-label">击落敌机</div>
            <div class="stat-tile-val" data-field="kills">0 / 5</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">命中率</div>
            <div class="stat-tile-val" data-field="accuracy">0%</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label">耗时</div>
            <div class="stat-tile-val" data-field="time">0.0s</div>
          </div>
          <div class="stat-tile">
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
    this.accuracyEl = this.root.querySelector('[data-field="accuracy"]')!;
    this.timeEl = this.root.querySelector('[data-field="time"]')!;
    this.scoreEl = this.root.querySelector('[data-field="score"]')!;

    this.root.querySelector('[data-btn="replay"]')!.addEventListener('click', onReplay);
    this.root.querySelector('[data-btn="title"]')!.addEventListener('click', onReturnTitle);
  }

  show(summary: SortieSummary): void {
    this.eyebrowEl.textContent = summary.victory ? 'VICTORY · 制空胜利' : 'DEFEAT · 战机坠毁';
    this.titleEl.textContent = summary.victory ? '空战胜利！' : '出击失败';
    this.killsEl.textContent = `${summary.kills} / ${summary.totalEnemies}`;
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
