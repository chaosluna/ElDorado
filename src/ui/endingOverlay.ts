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
      this.endingTitleEl.textContent = '✦ 真终局 · 黄金乡的黎明（四频圆满谐振）';
      this.poemEl.textContent =
        '焰脉、流沙、霜轨与碎空四频齐鸣！紫金引力虹吸桥将红巨星赫利俄斯的过载能量导入外环白洞归于平衡，超新星坍缩彻底平息，金青紫白四色「黄金乡新生星环」于深空永恒绽放。';
      this.endingBadgeEl.textContent = state.isOneLoopSpeedrun
        ? '⚡ 单循环四频真终局速通'
        : state.isFullLog
          ? `✦ ${state.discoveredCount}/${state.totalCount} 全星图真终局圆满`
          : '✦ 四频圆满谐振 · 真终局';
    } else {
      this.endingTitleEl.textContent = '✦ 恒星回响已奏响';
      this.poemEl.textContent =
        '焰脉、流沙与霜轨在寒核齐鸣，濒临坍缩的红巨星赫利俄斯暂时定格为金色回响星云——然外环碎空星的奇点仍在脉动，似乎还藏着第四段圆满和声……';
      this.endingBadgeEl.textContent = state.isOneLoopSpeedrun
        ? '⚡ 单循环纯知识速通达成'
        : state.isFullLog
          ? `✦ ${state.discoveredCount}/${state.totalCount} 全线索探索圆满`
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
          ? '四段古代共鸣频率贯穿内外环，紫金引力虹吸桥正在连接赫利俄斯……'
          : '三段古代共鸣频率跨越星海，汇向赫利俄斯……';
        this.subtitleEl.classList.add('visible');
      } else if (stage === 1) {
        this.subtitleEl.textContent = isTetrad
          ? '超新星坍缩彻底平息——四色「黄金乡新生星环」于深空璀璨诞生！'
          : '超新星坍缩被温柔定格——金色回响星云于深空绽放。';
        this.subtitleEl.classList.add('visible');
        this.panelEl.classList.add('revealed');
      } else {
        this.subtitleEl.textContent = isTetrad
          ? '✦ 真终局 · 黄金乡的新纪元已启幕 · 感谢探索 ElDorado 太阳系 ✦'
          : '✦ 恒星回响调谐完成 · 外环奇点仍在脉动，静候四频圆满 ✦';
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
