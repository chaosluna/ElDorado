import { assets } from '../assets/assetManager';
import { EndingState } from '../core/gameState';
import { EndingKind } from '../core/types';
import { mkEl } from './hud';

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

export function createEndingOverlayUI(
  container: HTMLElement,
  callbacks: { onContinueExplore: () => void; onReturnTitle?: () => void; onNewJourney: () => void }
) {
  let visible = false;
  let armedNewJourney = false;
  let lastStage = -1;
  let currentKind: EndingKind = 'triad';

  const root = mkEl('div', 'ending-overlay');
  const subtitleEl = mkEl('div', 'ending-subtitle');
  const panelEl = mkEl('div', 'ending-panel');

  const header = mkEl('div', 'ending-header');
  const headerLeft = mkEl('div', 'ending-header-left');
  const portraitImg = document.createElement('img');
  portraitImg.className = 'ending-ella-portrait';
  portraitImg.alt = '领航员 艾拉';
  portraitImg.decoding = 'async';
  portraitImg.onerror = () => { portraitImg.style.display = 'none'; };
  const endingTitleEl = mkEl('div', 'ending-title', '✦ 恒星回响 · 黄金乡的黎明');
  headerLeft.append(portraitImg, endingTitleEl);
  const endingBadgeEl = mkEl('div', 'ending-badge');
  header.append(headerLeft, endingBadgeEl);

  const poemEl = mkEl('div', 'ending-poem');
  const freqRowEl = mkEl('div', 'ending-freq-row');
  freqRowEl.innerHTML =
    '<span class="ending-freq-pill flame">▲-04 焰脉频率</span>' +
    '<span class="ending-freq-pill sand">◆-19 流沙频率</span>' +
    '<span class="ending-freq-pill frost">✦-82 霜轨频率</span>' +
    '<span class="ending-freq-pill hollow">●-61 碎空频率</span>';
  const hollowPillEl = freqRowEl.querySelector('.hollow') as HTMLSpanElement;

  const mkStat = (label: string) => {
    const box = mkEl('div', 'ending-stat-box');
    const val = mkEl('div', 'ending-stat-val');
    box.append(mkEl('div', 'ending-stat-label', label), val);
    return { box, val };
  };
  const statsGrid = mkEl('div', 'ending-stats-grid');
  const loopBox = mkStat('经历时间循环');
  const timeBox = mkStat('本次冲刺耗时');
  const logBox = mkStat('推理日志探索度');
  statsGrid.append(loopBox.box, timeBox.box, logBox.box);

  const actions = mkEl('div', 'ending-actions');
  const continueBtn = mkEl('button', 'ending-btn primary', '继续探索太阳系');
  continueBtn.addEventListener('click', () => { hide(); callbacks.onContinueExplore(); });

  const titleBtn = mkEl('button', 'ending-btn tertiary', '返回标题');
  titleBtn.addEventListener('click', () => { hide(); callbacks.onReturnTitle?.(); });

  const newJourneyBtn = mkEl('button', 'ending-btn secondary', '开启新周目（清空日志）');
  newJourneyBtn.addEventListener('click', () => {
    if (!armedNewJourney) {
      armedNewJourney = true;
      newJourneyBtn.textContent = '再次点击确认清空日志重开';
      newJourneyBtn.classList.add('armed');
      return;
    }
    hide();
    callbacks.onNewJourney();
  });

  actions.append(continueBtn, titleBtn, newJourneyBtn);
  panelEl.append(header, poemEl, freqRowEl, statsGrid, actions);
  root.append(subtitleEl, panelEl);
  container.append(root);

  function show(state: EndingState): void {
    visible = true;
    armedNewJourney = false;
    lastStage = -1;
    currentKind = state.kind;
    const isTrue = state.kind === 'true', isTetrad = state.kind === 'tetrad', isFour = state.kind !== 'triad';

    newJourneyBtn.textContent = '开启新周目（清空日志）';
    newJourneyBtn.classList.remove('armed');
    panelEl.classList.toggle('tetrad', isTetrad);
    panelEl.classList.toggle('true-ending', isTrue);
    freqRowEl.classList.toggle('four', isFour);
    hollowPillEl.style.display = isFour ? 'inline-block' : 'none';

    if (isTrue) {
      portraitImg.src = assets.getPortraitUrl('happy');
      portraitImg.style.display = 'block';
      endingTitleEl.textContent = '✦ 真结局 · 永不熄灭的篝火';
      poemEl.textContent = '你背着整个星系的重量跑完了最后一程。记忆不必再倒带，流沙与崩桥都归于安静——艾拉还在篝火边等你讲完这一整片宇宙的故事。';
      endingBadgeEl.textContent = '✦ 黄金冲刺达成：3/3 实体核心单循环归位';
    } else if (isTetrad) {
      portraitImg.style.display = 'none';
      endingTitleEl.textContent = '✦ 星环结局 · 黄金乡余晖';
      poemEl.textContent = '四段频率虽已齐鸣，却少了三枚活着的先民核心——循环仍留着微弱余震，不妨回篝火找艾拉聊聊。';
      endingBadgeEl.textContent = state.isOneLoopSpeedrun ? '⚡ 单循环四频星环速通' : state.isFullLog ? `✦ ${state.discoveredCount}/${state.totalCount} 全星图星环结局` : '✦ 四频齐鸣 · 星环结局';
    } else {
      portraitImg.style.display = 'none';
      endingTitleEl.textContent = '✦ 恒星回响 · 静止的黄昏';
      poemEl.textContent = '焰脉、流沙与霜轨在最后一刻扣住了太阳的呼吸。星系赢得了喘息，可外环那粒沉默的奇点，仍在等待圆环归位。';
      endingBadgeEl.textContent = state.isOneLoopSpeedrun ? '⚡ 单循环纯知识速通达成' : state.isFullLog ? `✦ ${state.discoveredCount}/${state.totalCount} 全线索探索完成` : '三频普通终局 · 恒星回响';
    }
    endingBadgeEl.style.display = 'inline-block';

    loopBox.val.textContent = `第 ${state.loopCount} 循环`;
    timeBox.val.textContent = `${String(Math.floor(state.runSeconds / 60)).padStart(2, '0')}:${String(state.runSeconds % 60).padStart(2, '0')}`;
    logBox.val.textContent = `${state.discoveredCount} / ${state.totalCount}`;

    panelEl.classList.remove('revealed');
    root.classList.add('visible');
    update(0);
  }

  function update(elapsed: number): void {
    if (!visible) return;
    const isTrue = currentKind === 'true';
    const stage = elapsed < (isTrue ? 2.15 : 1.8) ? 0 : elapsed < (isTrue ? 3.9 : 3.6) ? 1 : 2;
    if (stage !== lastStage) {
      lastStage = stage;
      subtitleEl.textContent = SUBTITLES[currentKind][stage];
      subtitleEl.classList.add('visible');
      if (stage >= 1) panelEl.classList.add('revealed');
    }
  }

  function hide(): void {
    if (!visible) return;
    visible = false;
    armedNewJourney = false;
    root.classList.remove('visible');
    panelEl.classList.remove('revealed');
  }

  return { show, update, hide };
}
