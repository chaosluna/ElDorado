import { EndingState } from '../core/gameState';
import { EndingKind } from '../core/types';

const SUBTITLES: Record<EndingKind, readonly [string, string, string]> = {
  triad: [
    '三段回响越过星海，轻轻碰到了发红的太阳……',
    '坍缩被短暂摁在了这一秒，余烬化作安静的星云。',
    '✦ 恒星回响已奏响 · 外环奇点仍在低鸣 ✦',
  ],
  tetrad: [
    '四段频率连成圆环，碎空奇点伸出紫金长桥……',
    '失控余焰涌入白洞——星环余晖在深空睁眼。',
    '✦ 黄金乡余晖已点亮 · 三枚核心仍待归位 ✦',
  ],
  true: [
    '青、金、紫三道核心流光汇入赫利俄斯……',
    '屏息后的纯白散去——蓝白新生恒星亮起。',
    '✦ 永不熄灭的篝火 · 时间循环彻底终结 ✦',
  ],
};

function mk<K extends 'div' | 'button'>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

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
    this.root = mk('div', 'ending-overlay');
    this.subtitleEl = mk('div', 'ending-subtitle');
    this.panelEl = mk('div', 'ending-panel');

    const header = mk('div', 'ending-header');
    this.endingTitleEl = mk('div', 'ending-title', '✦ 恒星回响 · 黄金乡的黎明');
    this.endingBadgeEl = mk('div', 'ending-badge');
    header.append(this.endingTitleEl, this.endingBadgeEl);

    const poem = mk('div', 'ending-poem');
    this.poemEl = poem;

    const freqRow = mk('div', 'ending-freq-row');
    freqRow.innerHTML =
      '<span class="ending-freq-pill flame">▲-04 焰脉频率</span>' +
      '<span class="ending-freq-pill sand">◆-19 流沙频率</span>' +
      '<span class="ending-freq-pill frost">✦-82 霜轨频率</span>' +
      '<span class="ending-freq-pill hollow">●-61 碎空频率</span>';
    this.freqRowEl = freqRow;
    this.hollowPillEl = freqRow.querySelector('.hollow') as HTMLSpanElement;

    const statsGrid = mk('div', 'ending-stats-grid');
    const loopBox = this.createStatBox('经历时间循环');
    this.loopValEl = loopBox.val;
    const timeBox = this.createStatBox('本次冲刺耗时');
    this.timeValEl = timeBox.val;
    const logBox = this.createStatBox('推理日志探索度');
    this.logValEl = logBox.val;
    statsGrid.append(loopBox.box, timeBox.box, logBox.box);

    const actions = mk('div', 'ending-actions');
    const continueBtn = mk('button', 'ending-btn primary', '继续探索太阳系');
    continueBtn.addEventListener('click', () => {
      this.hide();
      callbacks.onContinueExplore();
    });

    this.newJourneyBtn = mk('button', 'ending-btn secondary', '开启新周目（清空日志）');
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
    const isTrue = state.kind === 'true';
    const isTetrad = state.kind === 'tetrad';
    const isFour = state.kind !== 'triad';

    this.newJourneyBtn.textContent = '开启新周目（清空日志）';
    this.newJourneyBtn.classList.remove('armed');
    this.panelEl.classList.toggle('tetrad', isTetrad);
    this.panelEl.classList.toggle('true-ending', isTrue);
    this.freqRowEl.classList.toggle('four', isFour);
    this.hollowPillEl.style.display = isFour ? 'inline-block' : 'none';

    if (isTrue) {
      this.endingTitleEl.textContent = '✦ 真结局 · 永不熄灭的篝火';
      this.poemEl.textContent =
        '你背着整个星系的重量跑完了最后一程。记忆不必再倒带，流沙与崩桥都归于安静——艾拉还在篝火边等你讲完这一整片宇宙的故事。';
      this.endingBadgeEl.textContent = '✦ 黄金冲刺达成：3/3 实体核心单循环归位';
    } else if (isTetrad) {
      this.endingTitleEl.textContent = '✦ 星环结局 · 黄金乡余晖';
      this.poemEl.textContent =
        '四段频率虽已齐鸣，却少了三枚活着的先民核心——循环仍留着微弱余震，不妨回篝火找艾拉聊聊。';
      this.endingBadgeEl.textContent = state.isOneLoopSpeedrun
        ? '⚡ 单循环四频星环速通'
        : state.isFullLog
          ? `✦ ${state.discoveredCount}/${state.totalCount} 全星图星环结局`
          : '✦ 四频齐鸣 · 星环结局';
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
    const isTrue = this.currentKind === 'true';
    const stage = elapsed < (isTrue ? 2.15 : 1.8) ? 0 : elapsed < (isTrue ? 3.9 : 3.6) ? 1 : 2;
    if (stage !== this.lastStage) {
      this.lastStage = stage;
      this.subtitleEl.textContent = SUBTITLES[this.currentKind][stage];
      this.subtitleEl.classList.add('visible');
      if (stage >= 1) this.panelEl.classList.add('revealed');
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
    const box = mk('div', 'ending-stat-box');
    const val = mk('div', 'ending-stat-val');
    box.append(mk('div', 'ending-stat-label', label), val);
    return { box, val };
  }
}
