import { EndingState } from '../core/gameState';
import { EndingKind } from '../core/types';

export class EndingOverlayUI {
  private readonly root: HTMLDivElement;
  private readonly subtitleEl: HTMLDivElement;
  private readonly panelEl: HTMLDivElement;
  private readonly endingTitleEl: HTMLDivElement;
  private readonly endingBadgeEl: HTMLDivElement;
  private readonly poemEl: HTMLDivElement;
  private readonly freqRowEl: HTMLDivElement;
  private readonly hollowPillEl: HTMLSpanElement;
  private readonly loopValEl: HTMLDivElement;
  private readonly timeValEl: HTMLDivElement;
  private readonly logValEl: HTMLDivElement;
  private readonly newJourneyBtn: HTMLButtonElement;

  private visible = false;
  private armedNewJourney = false;
  private lastStage = -1;
  private currentKind: EndingKind = 'triad';

  constructor(
    container: HTMLElement,
    callbacks: {
      onContinueExplore: () => void;
      onNewJourney: () => void;
    }
  ) {
    this.root = document.createElement('div');
    this.root.className = 'ending-overlay';

    // Top poetic subtitle banner
    this.subtitleEl = document.createElement('div');
    this.subtitleEl.className = 'ending-subtitle';

    // Completion stats panel
    this.panelEl = document.createElement('div');
    this.panelEl.className = 'ending-panel';

    const header = document.createElement('div');
    header.className = 'ending-header';
    this.endingTitleEl = document.createElement('div');
    this.endingTitleEl.className = 'ending-title';
    this.endingTitleEl.textContent = '✦ 恒星回响 · 黄金乡的黎明';
    this.endingBadgeEl = document.createElement('div');
    this.endingBadgeEl.className = 'ending-badge';
    header.append(this.endingTitleEl, this.endingBadgeEl);

    const poem = document.createElement('div');
    poem.className = 'ending-poem';
    this.poemEl = poem;

    // Illuminated 3/4 Resonance Frequency Badges
    const freqRow = document.createElement('div');
    freqRow.className = 'ending-freq-row';
    freqRow.innerHTML = `
      <span class="ending-freq-pill flame">▲-04 焰脉频率</span>
      <span class="ending-freq-pill sand">◆-19 流沙频率</span>
      <span class="ending-freq-pill frost">✦-82 霜轨频率</span>
      <span class="ending-freq-pill hollow">●-61 碎空频率</span>
    `;
    this.freqRowEl = freqRow;
    this.hollowPillEl = freqRow.querySelector('.hollow') as HTMLSpanElement;

    // Completion Stats Grid
    const statsGrid = document.createElement('div');
    statsGrid.className = 'ending-stats-grid';

    const loopBox = this.createStatBox('经历时间循环');
    this.loopValEl = loopBox.val;

    const timeBox = this.createStatBox('本次冲刺耗时');
    this.timeValEl = timeBox.val;

    const logBox = this.createStatBox('推理日志探索度');
    this.logValEl = logBox.val;

    statsGrid.append(loopBox.box, timeBox.box, logBox.box);

    // Action buttons: Continue Exploring / New Journey
    const actions = document.createElement('div');
    actions.className = 'ending-actions';

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'ending-btn primary';
    continueBtn.textContent = '继续探索太阳系';
    continueBtn.addEventListener('click', () => {
      this.hide();
      callbacks.onContinueExplore();
    });

    this.newJourneyBtn = document.createElement('button');
    this.newJourneyBtn.type = 'button';
    this.newJourneyBtn.className = 'ending-btn secondary';
    this.newJourneyBtn.textContent = '开启新周目（清空日志）';
    this.newJourneyBtn.addEventListener('click', () => {
      if (!this.armedNewJourney) {
        this.armedNewJourney = true;
        this.newJourneyBtn.textContent = '再次点击确认清空日志重开';
        this.newJourneyBtn.classList.add('armed');
        return;
      }
      this.hide();
      callbacks.onNewJourney();
    });

    actions.append(continueBtn, this.newJourneyBtn);

    this.panelEl.append(header, poem, freqRow, statsGrid, actions);
    this.root.append(this.subtitleEl, this.panelEl);
    container.append(this.root);
  }

  public show(state: EndingState): void {
    this.visible = true;
    this.armedNewJourney = false;
    this.lastStage = -1;
    this.currentKind = state.kind;
    const isTetrad = state.kind === 'tetrad';

    this.newJourneyBtn.textContent = '开启新周目（清空日志）';
    this.newJourneyBtn.classList.remove('armed');
    this.panelEl.classList.toggle('tetrad', isTetrad);
    this.freqRowEl.classList.toggle('four', isTetrad);
    this.hollowPillEl.style.display = isTetrad ? 'inline-block' : 'none';

    if (isTetrad) {
      this.endingTitleEl.textContent = '✦ 真终局 · 黄金乡的黎明';
      this.poemEl.textContent =
        '三分钟的倒数终于停了下来。索伦与莱拉留在石碑上的遗憾，由你亲手画上了圆环——篝火不必再熄灭，明天真的来了。';
      this.endingBadgeEl.textContent = state.isOneLoopSpeedrun
        ? '⚡ 单循环四频真终局速通'
        : state.isFullLog
          ? `✦ ${state.discoveredCount}/${state.totalCount} 全星图真终局`
          : '✦ 四频齐鸣 · 真终局';
    } else {
      this.endingTitleEl.textContent = '✦ 恒星回响 · 静止的黄昏';
      this.poemEl.textContent =
        '焰脉、流沙与霜轨在最后一刻扣住了太阳的呼吸。星系赢得了喘息，可外环那粒沉默的奇点，仍在等待圆环归位。';
      this.endingBadgeEl.textContent = state.isOneLoopSpeedrun
        ? '⚡ 单循环纯知识速通达成'
        : state.isFullLog
          ? `✦ ${state.discoveredCount}/${state.totalCount} 全线索探索完成`
          : '三频普通终局 · 恒星回响';
    }
    this.endingBadgeEl.style.display = 'inline-block';

    this.loopValEl.textContent = `第 ${state.loopCount} 循环`;
    const mins = Math.floor(state.runSeconds / 60);
    const secs = state.runSeconds % 60;
    this.timeValEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.logValEl.textContent = `${state.discoveredCount} / ${state.totalCount}`;

    this.panelEl.classList.remove('revealed');
    this.root.classList.add('visible');
    this.update(0);
  }

  public update(elapsed: number): void {
    if (!this.visible) return;
    const stage = elapsed < 1.8 ? 0 : elapsed < 3.6 ? 1 : 2;
    if (stage !== this.lastStage) {
      this.lastStage = stage;
      const isTetrad = this.currentKind === 'tetrad';
      if (stage === 0) {
        this.subtitleEl.textContent = isTetrad
          ? '四段频率连成完整的环，碎空奇点向太阳伸出紫金长桥……'
          : '三段回响越过星海，轻轻碰到了发红的太阳……';
        this.subtitleEl.classList.add('visible');
      } else if (stage === 1) {
        this.subtitleEl.textContent = isTetrad
          ? '失控的余焰涌入白洞重归平静——新的星环在深空缓缓睁眼。'
          : '坍缩被短暂摁在了这一秒，余烬化作安静的星云。';
        this.subtitleEl.classList.add('visible');
        this.panelEl.classList.add('revealed');
      } else {
        this.subtitleEl.textContent = isTetrad
          ? '✦ 黄金乡的新纪元已启幕 · 感谢走完这片星系 ✦'
          : '✦ 恒星回响已奏响 · 外环的奇点仍在黑暗里低鸣 ✦';
        this.subtitleEl.classList.add('visible');
        this.panelEl.classList.add('revealed');
      }
    }
  }

  public hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.armedNewJourney = false;
    this.root.classList.remove('visible');
    this.panelEl.classList.remove('revealed');
  }

  private createStatBox(label: string) {
    const box = document.createElement('div');
    box.className = 'ending-stat-box';
    const lbl = document.createElement('div');
    lbl.className = 'ending-stat-label';
    lbl.textContent = label;
    const val = document.createElement('div');
    val.className = 'ending-stat-val';
    box.append(lbl, val);
    return { box, val };
  }
}
