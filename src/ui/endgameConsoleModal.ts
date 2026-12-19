import { ShipLog } from '../core/shipLog';
import { ClueId, EndingKind, RELIC_LIST, ResonanceCode } from '../core/types';
import { mkEl as mk } from './hud';

type ResonanceSymbol = '▲' | '◆' | '✦' | '●';

const SYMBOLS: ResonanceSymbol[] = ['▲', '◆', '✦', '●'];

interface SlotSpec {
  clueIds: ClueId[];
  code: ResonanceCode;
  title: string;
  planetHint: string;
  accentClass: string;
  targetSymbol: ResonanceSymbol;
  targetNumber: number;
}

const SLOT_SPECS: SlotSpec[] = (
  [
    [['homeworld_freq'], '▲-04', '槽位 I · 焰脉频率', '壁炉星 · 溪谷地热腔', 'slot-flame', '▲', 4],
    [['hourglass_freq'], '◆-19', '槽位 II · 流沙频率', '沙漏星 · 流沙神殿上殿', 'slot-sand', '◆', 19],
    [['comet_core_freq'], '✦-82', '槽位 III · 霜轨频率', '冰彗星 · 寒核圣殿', 'slot-frost', '✦', 82],
    [['hollow_freq', 'hollow_debris'], '●-61', '槽位 IV · 碎空频率', '碎空星 · 奇点圣殿 / 白洞残骸', 'slot-hollow', '●', 61],
  ] as const
).map(([clueIds, code, title, planetHint, accentClass, targetSymbol, targetNumber]) => ({
  clueIds: [...clueIds],
  code,
  title,
  planetHint,
  accentClass,
  targetSymbol,
  targetNumber,
}));

interface SlotRuntime {
  spec: SlotSpec;
  symbolIdx: number;
  numVal: number;
  cardEl: HTMLDivElement;
  symBtn: HTMLButtonElement;
  numInput: HTMLInputElement;
  readoutEl: HTMLDivElement;
  hintEl: HTMLDivElement;
  fillBtn: HTMLButtonElement;
}

export function createEndgameConsoleModal(
  container: HTMLElement,
  log: ShipLog,
  callbacks: {
    onSuccess: (kind: EndingKind) => void;
    onError: () => void;
    onTone: () => void;
    onPreviewFrequency: (code: ResonanceCode, isHover: boolean) => void;
    onClose: () => void;
  }
) {
  const { onSuccess, onError, onTone, onPreviewFrequency, onClose } = callbacks;
  const relicSlotEls: HTMLDivElement[] = [];
  const slots: SlotRuntime[] = [];

  let openFlag = false;
  let fourthExpanded = false;
  let relicMask = 0;
  let isActivating = false;
  let pendingTimer: number | null = null;

  const backdrop = mk('div', 'modal-backdrop');
  const card = mk('div', 'modal-card wide endgame-console-card');

  const header = mk('div', 'modal-header');
  const title = mk('div', 'modal-title', '✦ 恒星回响调谐核心 — 古代共鸣频率');
  const closeBtn = mk('button', 'modal-close', '✕');
  closeBtn.addEventListener('click', () => close());
  header.append(title, closeBtn);

  const body = mk('div', 'modal-body endgame-console-body');

  const relicWrap = mk('div', 'console-relics');
  const relicCountEl = mk('span', 'console-relic-tag');

  const relicList = mk('div', 'console-relic-list');
  for (const r of RELIC_LIST) {
    const slot = mk('div', `console-relic-slot ${r.cls}`, `${r.icon} ${r.name}`);
    relicSlotEls.push(slot);
    relicList.append(slot);
  }
  relicWrap.append(relicCountEl, relicList);

  const intro = mk(
    'div',
    'console-intro',
    '三频暂定星云，四频唤起星环余晖；同循环带齐三核并奏四频，终结循环。'
  );

  const slotsGrid = mk('div', 'console-slots-grid');

  for (let i = 0; i < SLOT_SPECS.length; i++) {
    const spec = SLOT_SPECS[i];
    const slotCard = mk('div', `console-slot ${spec.accentClass}`);
    const slotHead = mk('div', 'console-slot-title', spec.title);
    const readoutEl = mk('div', 'console-slot-readout');
    const dialRow = mk('div', 'console-dial-row');

    const symBtn = mk('button', 'console-sym-btn');
    symBtn.title = '点击切换古代共鸣符文';

    const numGroup = mk('div', 'console-num-group');
    const decBtn = mk('button', 'console-step-btn', '−');
    decBtn.setAttribute('aria-label', `${spec.title} 数值减一`);

    const numInput = document.createElement('input');
    numInput.type = 'text';
    numInput.inputMode = 'numeric';
    numInput.maxLength = 2;
    numInput.className = 'console-num-input';
    numInput.setAttribute('aria-label', `${spec.title} 两位频率数值`);

    const incBtn = mk('button', 'console-step-btn', '+');
    incBtn.setAttribute('aria-label', `${spec.title} 数值加一`);

    numGroup.append(decBtn, numInput, incBtn);
    dialRow.append(symBtn, numGroup);

    const hintEl = mk('div', 'console-slot-hint');
    const fillBtn = mk('button', 'console-fill-btn', '一键共振填入');

    slotCard.append(slotHead, readoutEl, dialRow, hintEl, fillBtn);
    slotsGrid.append(slotCard);

    const rt: SlotRuntime = {
      spec,
      symbolIdx: 0,
      numVal: 0,
      cardEl: slotCard,
      symBtn,
      numInput,
      readoutEl,
      hintEl,
      fillBtn,
    };
    slots.push(rt);

    const preview = (hover: boolean) => {
      if (!isActivating && isSlotKnown(rt.spec)) onPreviewFrequency(rt.spec.code, hover);
    };
    const stepNum = (delta: number, tone = true) => {
      if (isActivating) return;
      rt.numVal = (rt.numVal + delta + 100) % 100;
      clearSlotErrors();
      renderSlot(rt);
      if (tone) onTone();
    };

    symBtn.addEventListener('click', () => {
      if (isActivating) return;
      rt.symbolIdx = (rt.symbolIdx + 1) % SYMBOLS.length;
      clearSlotErrors();
      renderSlot(rt);
      if (isSlotKnown(rt.spec) && SYMBOLS[rt.symbolIdx] === rt.spec.targetSymbol) {
        onPreviewFrequency(rt.spec.code, false);
      } else {
        onTone();
      }
    });

    symBtn.addEventListener('mouseenter', () => preview(true));
    readoutEl.addEventListener('mouseenter', () => preview(true));
    readoutEl.addEventListener('click', () => preview(false));
    hintEl.addEventListener('click', () => preview(false));
    decBtn.addEventListener('click', () => stepNum(-1));
    incBtn.addEventListener('click', () => stepNum(1));

    numInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        stepNum(e.key === 'ArrowUp' ? 1 : -1, false);
      }
    });

    numInput.addEventListener('input', () => {
      const digits = numInput.value.replace(/\D/g, '').slice(0, 2);
      rt.numVal = digits.length > 0 ? Math.min(99, parseInt(digits, 10)) : 0;
      clearSlotErrors();
      const sym = SYMBOLS[rt.symbolIdx];
      rt.readoutEl.textContent = `${sym}-${digits.padStart(2, '0')}`;
    });

    numInput.addEventListener('blur', () => {
      renderSlot(rt);
    });

    fillBtn.addEventListener('click', () => {
      if (isActivating) return;
      fillSlotFromLog(rt);
      clearSlotErrors();
      onPreviewFrequency(rt.spec.code, false);
    });
  }

  const fourthToggleBtn = mk('button', 'console-fourth-toggle');
  fourthToggleBtn.addEventListener('click', () => {
    if (isActivating) return;
    fourthExpanded = !fourthExpanded;
    clearSlotErrors();
    syncFourthSlotUI();
    onTone();
    refreshStatusHint();
  });

  const statusBar = mk('div', 'console-status');
  const footerActions = mk('div', 'console-actions');

  const fillAllBtn = mk('button', 'console-btn secondary', '✦ 一键填入已发现频率');
  fillAllBtn.addEventListener('click', () => {
    if (isActivating) return;
    const active = getActiveSlots();
    let filled = 0;
    for (const rt of active) {
      if (isSlotKnown(rt.spec)) {
        fillSlotFromLog(rt);
        filled++;
      }
    }
    clearSlotErrors();
    if (filled > 0) {
      onTone();
      const need = active.length;
      setStatus(
        filled === need
          ? `已从飞船日志共振填入全部 ${need} 段频率！点击右侧启动调谐。`
          : `已填入 ${filled} / ${need} 段已记录频率，其余槽位可手动调谐或继续探索。`,
        'info'
      );
    }
  });

  const submitBtn = mk('button', 'console-btn primary', '✦ 启动恒星回响调谐');
  submitBtn.addEventListener('click', () => submit());

  footerActions.append(fillAllBtn, submitBtn);

  body.append(relicWrap, intro, slotsGrid, fourthToggleBtn, statusBar, footerActions);
  card.append(header, body);
  backdrop.append(card);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  container.append(backdrop);

  function open(nextRelicMask = 0): void {
    clearPendingTimer();
    openFlag = true;
    isActivating = false;
    relicMask = nextRelicMask & 7;

    const allRelics = hasAllRelics();
    let ownedCount = 0;
    for (let i = 0; i < RELIC_LIST.length; i++) {
      const r = RELIC_LIST[i];
      const owned = (relicMask & r.bit) !== 0;
      if (owned) ownedCount++;
      const el = relicSlotEls[i];
      el.classList.toggle('owned', owned);
      el.title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '本轮已携带' : '本轮未获取'}）`;
    }
    relicWrap.classList.toggle('all-ready', allRelics);
    relicCountEl.textContent = allRelics ? '✦ 核心 3/3 就位' : `实体核心 ${ownedCount}/3`;

    // Auto-expand 4th slot if hollow_freq/hollow_debris is recorded or all 3 relics are carried
    fourthExpanded = isSlotKnown(slots[3].spec) || allRelics;

    for (let i = 0; i < slots.length; i++) {
      const rt = slots[i];
      const known = isSlotKnown(rt.spec);

      // Default to neutral symbols/00 so player actively clicks 一键填入 or dials manually
      rt.symbolIdx = i % SYMBOLS.length;
      rt.numVal = 0;
      rt.cardEl.classList.remove('error', 'matched');

      if (known) {
        const code = `${rt.spec.targetSymbol}-${String(rt.spec.targetNumber).padStart(2, '0')}`;
        rt.hintEl.textContent = `日志已收录：${code}`;
        rt.hintEl.className = 'console-slot-hint known';
        rt.fillBtn.style.display = 'block';
      } else {
        rt.hintEl.textContent = `未收录：${rt.spec.planetHint}`;
        rt.hintEl.className = 'console-slot-hint';
        rt.fillBtn.style.display = 'none';
      }
      renderSlot(rt);
    }

    syncFourthSlotUI();
    refreshStatusHint();
    backdrop.classList.add('visible');
  }

  function isSlotKnown(spec: SlotSpec): boolean {
    return spec.clueIds.some((id) => log.has(id));
  }

  function getActiveSlots(): SlotRuntime[] {
    return fourthExpanded ? slots : slots.slice(0, 3);
  }

  function hasAllRelics(): boolean {
    return relicMask === 7;
  }

  function getRelicCount(): number {
    const m = relicMask;
    return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
  }

  function syncFourthSlotUI(): void {
    const fourth = slots[3];
    const expanded = fourthExpanded;
    const trueReady = expanded && hasAllRelics();
    fourth.cardEl.style.display = expanded ? 'flex' : 'none';
    slotsGrid.classList.toggle('has-four', expanded);
    card.classList.toggle('tetrad-mode', expanded);
    card.classList.toggle('true-mode', trueReady);
    submitBtn.classList.toggle('true-mode', trueReady);
    fourthToggleBtn.classList.toggle('expanded', expanded);
    fourthToggleBtn.textContent = expanded
      ? '[ − 收起第四谐振槽（回三频调谐） ]'
      : '[ + 展开第四谐振槽 · 碎空（●） ]';
    submitBtn.textContent = trueReady
      ? '✦ 嵌入三核 · 终结时间循环'
      : expanded
        ? '✦ 启动四频星环谐振'
        : '✦ 启动恒星回响调谐';
    const knownActive = getActiveSlots().filter((rt) => isSlotKnown(rt.spec)).length;
    fillAllBtn.style.display = knownActive > 0 ? 'inline-flex' : 'none';
  }

  function refreshStatusHint(): void {
    const active = getActiveSlots();
    const need = active.length;
    const knownCount = active.filter((rt) => isSlotKnown(rt.spec)).length;
    const trueReady = need === 4 && hasAllRelics();
    if (knownCount === need) {
      setStatus(
        trueReady
          ? '✦ 三核就位、四频齐鸣！填入即可嵌入三核终结循环（真结局）。'
          : need === 4
            ? `已集齐 4 频（核心 ${getRelicCount()}/3）：可启星环结局，携齐三核进真结局。`
            : '日志已集齐 3 段共鸣频率！可一键填入并启动调谐。',
        'ready'
      );
    } else if (knownCount > 0) {
      setStatus(`已收录 ${knownCount}/${need} 段频率，也可手动输入调谐。`, 'info');
    } else {
      setStatus('日志尚未收录频率，懂规律者可直接手动调谐。', 'info');
    }
  }

  function close(): void {
    clearPendingTimer();
    if (!openFlag) return;
    openFlag = false;
    isActivating = false;
    backdrop.classList.remove('visible');
    onClose();
  }

  function clearPendingTimer(): void {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  }

  function fillSlotFromLog(rt: SlotRuntime): void {
    const idx = SYMBOLS.indexOf(rt.spec.targetSymbol);
    rt.symbolIdx = idx >= 0 ? idx : 0;
    rt.numVal = rt.spec.targetNumber;
    renderSlot(rt);
  }

  function renderSlot(rt: SlotRuntime): void {
    const sym = SYMBOLS[rt.symbolIdx];
    const numStr = String(rt.numVal).padStart(2, '0');
    rt.symBtn.textContent = sym;
    rt.numInput.value = numStr;
    rt.readoutEl.textContent = `${sym}-${numStr}`;
  }

  function clearSlotErrors(): void {
    for (const rt of slots) {
      rt.cardEl.classList.remove('error');
    }
  }

  function setStatus(msg: string, tone: 'info' | 'ready' | 'error' | 'success'): void {
    statusBar.textContent = msg;
    statusBar.className = `console-status ${tone}`;
  }

  function submit(): void {
    if (!openFlag || isActivating) return;

    const active = getActiveSlots();
    let mismatchCount = 0;
    for (const rt of active) {
      const sym = SYMBOLS[rt.symbolIdx];
      const ok = sym === rt.spec.targetSymbol && rt.numVal === rt.spec.targetNumber;
      rt.cardEl.classList.toggle('error', !ok);
      rt.cardEl.classList.toggle('matched', ok);
      if (!ok) mismatchCount++;
    }

    if (mismatchCount > 0) {
      onError();
      setStatus(
        `共鸣失谐（${mismatchCount} 处频率不匹配）— 请核对符文与两位数值，或退出查看飞船日志。`,
        'error'
      );
      return;
    }

    const kind: EndingKind = !fourthExpanded
      ? 'triad'
      : hasAllRelics()
        ? 'true'
        : 'tetrad';
    isActivating = true;
    setStatus(
      kind === 'true'
        ? '✦ 三核归位 · 四频闭合！正在彻底终结时间循环...'
        : kind === 'tetrad'
          ? '✦ 四频圆满共振！正在点亮黄金乡星环余晖...'
          : '✦ 三频完美共振！正在唤醒赫利俄斯回响场...',
      'success'
    );
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      if (!openFlag) return;
      openFlag = false;
      isActivating = false;
      backdrop.classList.remove('visible');
      onSuccess(kind);
    }, 520);
  }

  return {
    get isOpen() { return openFlag; },
    open,
    close,
  };
}
export type EndgameConsoleModal = ReturnType<typeof createEndgameConsoleModal>;
