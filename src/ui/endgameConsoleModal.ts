import { ShipLog } from '../core/shipLog';
import { ClueId, EndingKind, RELIC_LIST, ResonanceCode } from '../core/types';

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

function mk<K extends 'div' | 'span' | 'button'>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

export class EndgameConsoleModal {
  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly slotsGrid: HTMLDivElement;
  private readonly relicWrap: HTMLDivElement;
  private readonly relicCountEl: HTMLSpanElement;
  private readonly relicSlotEls: HTMLDivElement[] = [];
  private readonly fourthToggleBtn: HTMLButtonElement;
  private readonly log: ShipLog;
  private readonly statusBar: HTMLDivElement;
  private readonly fillAllBtn: HTMLButtonElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly slots: SlotRuntime[] = [];

  private openFlag = false;
  private fourthExpanded = false;
  private relicMask = 0;
  private isActivating = false;
  private pendingTimer: number | null = null;
  private readonly onSuccess: (kind: EndingKind) => void;
  private readonly onError: () => void;
  private readonly onTone: () => void;
  private readonly onPreviewFrequency: (code: ResonanceCode, isHover: boolean) => void;
  private readonly onClose: () => void;

  constructor(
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
    this.log = log;
    this.onSuccess = callbacks.onSuccess;
    this.onError = callbacks.onError;
    this.onTone = callbacks.onTone;
    this.onPreviewFrequency = callbacks.onPreviewFrequency;
    this.onClose = callbacks.onClose;

    this.backdrop = mk('div', 'modal-backdrop');
    const card = mk('div', 'modal-card wide endgame-console-card');
    this.card = card;

    const header = mk('div', 'modal-header');
    const title = mk('div', 'modal-title', '✦ 恒星回响调谐核心 — 古代共鸣频率');
    const closeBtn = mk('button', 'modal-close', '✕');
    closeBtn.addEventListener('click', () => this.close());
    header.append(title, closeBtn);

    const body = mk('div', 'modal-body endgame-console-body');

    const relicWrap = mk('div', 'console-relics');
    this.relicWrap = relicWrap;
    this.relicCountEl = mk('span', 'console-relic-tag');

    const relicList = mk('div', 'console-relic-list');
    for (const r of RELIC_LIST) {
      const slot = mk('div', `console-relic-slot ${r.cls}`, `${r.icon} ${r.name}`);
      this.relicSlotEls.push(slot);
      relicList.append(slot);
    }
    relicWrap.append(this.relicCountEl, relicList);

    const intro = mk(
      'div',
      'console-intro',
      '三频暂定星云，四频唤起星环余晖；同循环带齐三核并奏四频，终结循环。'
    );

    const slotsGrid = mk('div', 'console-slots-grid');
    this.slotsGrid = slotsGrid;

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
      this.slots.push(rt);

      const preview = (hover: boolean) => {
        if (!this.isActivating && this.isSlotKnown(rt.spec)) this.onPreviewFrequency(rt.spec.code, hover);
      };
      const stepNum = (delta: number, tone = true) => {
        if (this.isActivating) return;
        rt.numVal = (rt.numVal + delta + 100) % 100;
        this.clearSlotErrors();
        this.renderSlot(rt);
        if (tone) this.onTone();
      };

      symBtn.addEventListener('click', () => {
        if (this.isActivating) return;
        rt.symbolIdx = (rt.symbolIdx + 1) % SYMBOLS.length;
        this.clearSlotErrors();
        this.renderSlot(rt);
        if (this.isSlotKnown(rt.spec) && SYMBOLS[rt.symbolIdx] === rt.spec.targetSymbol) {
          this.onPreviewFrequency(rt.spec.code, false);
        } else {
          this.onTone();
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
          this.submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          stepNum(e.key === 'ArrowUp' ? 1 : -1, false);
        }
      });

      numInput.addEventListener('input', () => {
        const digits = numInput.value.replace(/\D/g, '').slice(0, 2);
        rt.numVal = digits.length > 0 ? Math.min(99, parseInt(digits, 10)) : 0;
        this.clearSlotErrors();
        const sym = SYMBOLS[rt.symbolIdx];
        rt.readoutEl.textContent = `${sym}-${digits.padStart(2, '0')}`;
      });

      numInput.addEventListener('blur', () => {
        this.renderSlot(rt);
      });

      fillBtn.addEventListener('click', () => {
        if (this.isActivating) return;
        this.fillSlotFromLog(rt);
        this.clearSlotErrors();
        this.onPreviewFrequency(rt.spec.code, false);
      });
    }

    this.fourthToggleBtn = mk('button', 'console-fourth-toggle');
    this.fourthToggleBtn.addEventListener('click', () => {
      if (this.isActivating) return;
      this.fourthExpanded = !this.fourthExpanded;
      this.clearSlotErrors();
      this.syncFourthSlotUI();
      this.onTone();
      this.refreshStatusHint();
    });

    this.statusBar = mk('div', 'console-status');
    const footerActions = mk('div', 'console-actions');

    this.fillAllBtn = mk('button', 'console-btn secondary', '✦ 一键填入已发现频率');
    this.fillAllBtn.addEventListener('click', () => {
      if (this.isActivating) return;
      const active = this.getActiveSlots();
      let filled = 0;
      for (const rt of active) {
        if (this.isSlotKnown(rt.spec)) {
          this.fillSlotFromLog(rt);
          filled++;
        }
      }
      this.clearSlotErrors();
      if (filled > 0) {
        this.onTone();
        const need = active.length;
        this.setStatus(
          filled === need
            ? `已从飞船日志共振填入全部 ${need} 段频率！点击右侧启动调谐。`
            : `已填入 ${filled} / ${need} 段已记录频率，其余槽位可手动调谐或继续探索。`,
          'info'
        );
      }
    });

    this.submitBtn = mk('button', 'console-btn primary', '✦ 启动恒星回响调谐');
    this.submitBtn.addEventListener('click', () => this.submit());

    footerActions.append(this.fillAllBtn, this.submitBtn);

    body.append(relicWrap, intro, slotsGrid, this.fourthToggleBtn, this.statusBar, footerActions);
    card.append(header, body);
    this.backdrop.append(card);
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    container.append(this.backdrop);
  }

  public get isOpen(): boolean {
    return this.openFlag;
  }

  public open(relicMask = 0): void {
    this.clearPendingTimer();
    this.openFlag = true;
    this.isActivating = false;
    this.relicMask = relicMask & 7;

    const hasAllRelics = this.hasAllRelics();
    let ownedCount = 0;
    for (let i = 0; i < RELIC_LIST.length; i++) {
      const r = RELIC_LIST[i];
      const owned = (this.relicMask & r.bit) !== 0;
      if (owned) ownedCount++;
      const el = this.relicSlotEls[i];
      el.classList.toggle('owned', owned);
      el.title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '本轮已携带' : '本轮未获取'}）`;
    }
    this.relicWrap.classList.toggle('all-ready', hasAllRelics);
    this.relicCountEl.textContent = hasAllRelics ? '✦ 核心 3/3 就位' : `实体核心 ${ownedCount}/3`;

    // Auto-expand 4th slot if hollow_freq/hollow_debris is recorded or all 3 relics are carried
    this.fourthExpanded = this.isSlotKnown(this.slots[3].spec) || hasAllRelics;

    for (let i = 0; i < this.slots.length; i++) {
      const rt = this.slots[i];
      const known = this.isSlotKnown(rt.spec);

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
      this.renderSlot(rt);
    }

    this.syncFourthSlotUI();
    this.refreshStatusHint();
    this.backdrop.classList.add('visible');
  }

  private isSlotKnown(spec: SlotSpec): boolean {
    return spec.clueIds.some((id) => this.log.has(id));
  }

  private getActiveSlots(): SlotRuntime[] {
    return this.fourthExpanded ? this.slots : this.slots.slice(0, 3);
  }

  private hasAllRelics(): boolean {
    return this.relicMask === 7;
  }

  private getRelicCount(): number {
    const m = this.relicMask;
    return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
  }

  private syncFourthSlotUI(): void {
    const fourth = this.slots[3];
    const expanded = this.fourthExpanded;
    const trueReady = expanded && this.hasAllRelics();
    fourth.cardEl.style.display = expanded ? 'flex' : 'none';
    this.slotsGrid.classList.toggle('has-four', expanded);
    this.card.classList.toggle('tetrad-mode', expanded);
    this.card.classList.toggle('true-mode', trueReady);
    this.submitBtn.classList.toggle('true-mode', trueReady);
    this.fourthToggleBtn.classList.toggle('expanded', expanded);
    this.fourthToggleBtn.textContent = expanded
      ? '[ − 收起第四谐振槽（回三频调谐） ]'
      : '[ + 展开第四谐振槽 · 碎空（●） ]';
    this.submitBtn.textContent = trueReady
      ? '✦ 嵌入三核 · 终结时间循环'
      : expanded
        ? '✦ 启动四频星环谐振'
        : '✦ 启动恒星回响调谐';
    const knownActive = this.getActiveSlots().filter((rt) => this.isSlotKnown(rt.spec)).length;
    this.fillAllBtn.style.display = knownActive > 0 ? 'inline-flex' : 'none';
  }

  private refreshStatusHint(): void {
    const active = this.getActiveSlots();
    const need = active.length;
    const knownCount = active.filter((rt) => this.isSlotKnown(rt.spec)).length;
    const trueReady = need === 4 && this.hasAllRelics();
    if (knownCount === need) {
      this.setStatus(
        trueReady
          ? '✦ 三核就位、四频齐鸣！填入即可嵌入三核终结循环（真结局）。'
          : need === 4
            ? `已集齐 4 频（核心 ${this.getRelicCount()}/3）：可启星环结局，携齐三核进真结局。`
            : '日志已集齐 3 段共鸣频率！可一键填入并启动调谐。',
        'ready'
      );
    } else if (knownCount > 0) {
      this.setStatus(`已收录 ${knownCount}/${need} 段频率，也可手动输入调谐。`, 'info');
    } else {
      this.setStatus('日志尚未收录频率，懂规律者可直接手动调谐。', 'info');
    }
  }

  public close(): void {
    this.clearPendingTimer();
    if (!this.openFlag) return;
    this.openFlag = false;
    this.isActivating = false;
    this.backdrop.classList.remove('visible');
    this.onClose();
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  private fillSlotFromLog(rt: SlotRuntime): void {
    const idx = SYMBOLS.indexOf(rt.spec.targetSymbol);
    rt.symbolIdx = idx >= 0 ? idx : 0;
    rt.numVal = rt.spec.targetNumber;
    this.renderSlot(rt);
  }

  private renderSlot(rt: SlotRuntime): void {
    const sym = SYMBOLS[rt.symbolIdx];
    const numStr = String(rt.numVal).padStart(2, '0');
    rt.symBtn.textContent = sym;
    rt.numInput.value = numStr;
    rt.readoutEl.textContent = `${sym}-${numStr}`;
  }

  private clearSlotErrors(): void {
    for (const rt of this.slots) {
      rt.cardEl.classList.remove('error');
    }
  }

  private setStatus(msg: string, tone: 'info' | 'ready' | 'error' | 'success'): void {
    this.statusBar.textContent = msg;
    this.statusBar.className = `console-status ${tone}`;
  }

  private submit(): void {
    if (!this.openFlag || this.isActivating) return;

    const active = this.getActiveSlots();
    let mismatchCount = 0;
    for (const rt of active) {
      const sym = SYMBOLS[rt.symbolIdx];
      const ok = sym === rt.spec.targetSymbol && rt.numVal === rt.spec.targetNumber;
      rt.cardEl.classList.toggle('error', !ok);
      rt.cardEl.classList.toggle('matched', ok);
      if (!ok) mismatchCount++;
    }

    if (mismatchCount > 0) {
      this.onError();
      this.setStatus(
        `共鸣失谐（${mismatchCount} 处频率不匹配）— 请核对符文与两位数值，或退出查看飞船日志。`,
        'error'
      );
      return;
    }

    const kind: EndingKind = !this.fourthExpanded
      ? 'triad'
      : this.hasAllRelics()
        ? 'true'
        : 'tetrad';
    this.isActivating = true;
    this.setStatus(
      kind === 'true'
        ? '✦ 三核归位 · 四频闭合！正在彻底终结时间循环...'
        : kind === 'tetrad'
          ? '✦ 四频圆满共振！正在点亮黄金乡星环余晖...'
          : '✦ 三频完美共振！正在唤醒赫利俄斯回响场...',
      'success'
    );
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null;
      if (!this.openFlag) return;
      this.openFlag = false;
      this.isActivating = false;
      this.backdrop.classList.remove('visible');
      this.onSuccess(kind);
    }, 520);
  }
}
