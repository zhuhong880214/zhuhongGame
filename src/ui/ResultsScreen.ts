import { DEFAULT_MAP_ID, getMapConfig, type MapId } from '../config/maps';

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
  bestScore?: number;
  isNewRecord?: boolean;
  labels?: {
    kills?: string;
    ships?: string;
    victoryEyebrow?: string;
    victoryTitle?: string;
    baseDefeatTitle?: string;
  };
}

export class ResultsScreen {
  readonly root: HTMLElement;

  private readonly eyebrowEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly killsLabelEl: HTMLElement;
  private readonly shipsLabelEl: HTMLElement;
  private readonly killsEl: HTMLElement;
  private readonly shipsEl: HTMLElement;
  private readonly accuracyEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly recordEl: HTMLElement;

  constructor(parent: HTMLElement, onReplay: () => void, onReturnTitle: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'overlay hidden';
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-eyebrow" data-field="eyebrow">SORTIE COMPLETE</div>
        <h2 class="menu-title" data-field="title">海空大捷！</h2>
        <div class="stats-grid">
          <div class="stat-tile">
            <div class="stat-tile-label" data-label="kills">击落敌机</div>
            <div class="stat-tile-val" data-field="kills">0 / 5</div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-label" data-label="ships">击沉敌舰</div>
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
            <div class="score-record-note hidden" data-field="record"></div>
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
    this.killsLabelEl = this.root.querySelector('[data-label="kills"]')!;
    this.shipsLabelEl = this.root.querySelector('[data-label="ships"]')!;
    this.killsEl = this.root.querySelector('[data-field="kills"]')!;
    this.shipsEl = this.root.querySelector('[data-field="ships"]')!;
    this.accuracyEl = this.root.querySelector('[data-field="accuracy"]')!;
    this.timeEl = this.root.querySelector('[data-field="time"]')!;
    this.scoreEl = this.root.querySelector('[data-field="score"]')!;
    this.recordEl = this.root.querySelector('[data-field="record"]')!;

    this.root.querySelector('[data-btn="replay"]')!.addEventListener('click', onReplay);
    this.root.querySelector('[data-btn="title"]')!.addEventListener('click', onReturnTitle);
  }

  show(summary: SortieSummary): void {
    const labels = summary.labels;
    this.killsLabelEl.textContent = labels?.kills ?? '击落敌机';
    this.shipsLabelEl.textContent = labels?.ships ?? '击沉敌舰';
    if (summary.victory) {
      const cfg = getMapConfig(summary.mapId ?? DEFAULT_MAP_ID);
      this.eyebrowEl.textContent = labels?.victoryEyebrow ?? cfg.victoryEyebrow;
      this.titleEl.textContent = labels?.victoryTitle ?? cfg.victoryTitle;
    } else if (summary.reason === 'base') {
      const cfg = getMapConfig(summary.mapId ?? DEFAULT_MAP_ID);
      this.eyebrowEl.textContent = 'DEFEAT · 基地失守';
      this.titleEl.textContent = labels?.baseDefeatTitle ?? cfg.baseDefeatTitle;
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
    if (typeof summary.bestScore === 'number' && summary.bestScore > 0) {
      this.recordEl.textContent = summary.isNewRecord
        ? `★ 新纪录！历史最高 ${summary.bestScore}`
        : `历史最高 ${summary.bestScore}`;
      this.recordEl.classList.toggle('is-new', Boolean(summary.isNewRecord));
      this.recordEl.classList.remove('hidden');
    } else {
      this.recordEl.textContent = '';
      this.recordEl.classList.remove('is-new');
      this.recordEl.classList.add('hidden');
    }
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  dispose(): void {
    this.root.remove();
  }
}
