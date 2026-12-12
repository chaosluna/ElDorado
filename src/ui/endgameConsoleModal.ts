import { ShipLog } from '../core/shipLog';
import { ClueId, EndingKind, ResonanceCode } from '../core/types';

type ResonanceSymbol = '▲' | '◆' | '✦' | '●';

const SYMBOLS: ResonanceSymbol[] = ['▲', '◆', '✦', '●'];

interface SlotSpec {
  id: string;
  clueIds: ClueId[];
  code: ResonanceCode;
  title: string;
  planetHint: string;
  accentClass: string;
  targetSymbol: ResonanceSymbol;
  targetNumber: number;
  optional?: boolean;
}

const SLOT_SPECS: SlotSpec[] = [
  {
    id: 'flame',
    clueIds: ['homeworld_freq'],
    code: '▲-04',
    title: '槽位 I · 焰脉频率',
    planetHint: '壁炉星 · 溪谷地热腔',
    accentClass: 'slot-flame',
    targetSymbol: '▲',
    targetNumber: 4,
  },
  {
    id: 'sand',
    clueIds: ['hourglass_freq'],
    code: '◆-19',
    title: '槽位 II · 流沙频率',
    planetHint: '沙漏星 · 流沙神殿上殿',
    accentClass: 'slot-sand',
    targetSymbol: '◆',
    targetNumber: 19,
  },
  {
    id: 'frost',
    clueIds: ['comet_core_freq'],
    code: '✦-82',
    title: '槽位 III · 霜轨频率',
    planetHint: '冰彗星 · 寒核圣殿',
    accentClass: 'slot-frost',
    targetSymbol: '✦',
    targetNumber: 82,
  },
  {
    id: 'hollow',
    clueIds: ['hollow_freq', 'hollow_debris'],
    code: '●-61',
    title: '槽位 IV · 碎空频率',
    planetHint: '碎空星 · 奇点圣殿 / 白洞残骸',
    accentClass: 'slot-hollow',
    targetSymbol: '●',
    targetNumber: 61,
    optional: true,
  },
];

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

export class EndgameConsoleModal {
  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly slotsGrid: HTMLDivElement;
  private readonly fourthToggleBtn: HTMLButtonElement;
  private readonly log: ShipLog;
  private readonly statusBar: HTMLDivElement;
  private readonly fillAllBtn: HTMLButtonElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly slots: SlotRuntime[] = [];

  private openFlag = false;
  private fourthExpanded = false;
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

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card wide endgame-console-card';
    this.card = card;

    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('div');
    title.className = 'modal-title';
    title.textContent = '✦ 恒星回响调谐核心 — 古代共鸣频率';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'modal-body endgame-console-body';

    const intro = document.createElement('div');
    intro.className = 'console-intro';
    intro.textContent =
      '调谐三颗星体的古代共鸣符文与数值可奏响恒星回响；亦可展开第四谐振槽接入碎空频率（●）触发四频圆满谐振。';

    const slotsGrid = document.createElement('div');
    slotsGrid.className = 'console-slots-grid';
    this.slotsGrid = slotsGrid;

    for (let i = 0; i < SLOT_SPECS.length; i++) {
      const spec = SLOT_SPECS[i];
      const slotCard = document.createElement('div');
      slotCard.className = `console-slot ${spec.accentClass}`;

      const slotHead = document.createElement('div');
      slotHead.className = 'console-slot-title';
      slotHead.textContent = spec.title;

      const readoutEl = document.createElement('div');
      readoutEl.className = 'console-slot-readout';

      // Dial controls row: Symbol cycle + Number stepper / direct numeric input
      const dialRow = document.createElement('div');
      dialRow.className = 'console-dial-row';

      const symBtn = document.createElement('button');
      symBtn.type = 'button';
      symBtn.className = 'console-sym-btn';
      symBtn.title = '点击切换古代共鸣符文';

      const numGroup = document.createElement('div');
      numGroup.className = 'console-num-group';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'console-step-btn';
      decBtn.textContent = '−';
      decBtn.setAttribute('aria-label', `${spec.title} 数值减一`);

      const numInput = document.createElement('input');
      numInput.type = 'text';
      numInput.inputMode = 'numeric';
      numInput.maxLength = 2;
      numInput.className = 'console-num-input';
      numInput.setAttribute('aria-label', `${spec.title} 两位频率数值`);

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'console-step-btn';
      incBtn.textContent = '+';
      incBtn.setAttribute('aria-label', `${spec.title} 数值加一`);

      numGroup.append(decBtn, numInput, incBtn);
      dialRow.append(symBtn, numGroup);

      const hintEl = document.createElement('div');
      hintEl.className = 'console-slot-hint';

      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'console-fill-btn';
      fillBtn.textContent = '一键共振填入';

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

      const previewHover = () => {
        if (this.isActivating || !this.isSlotKnown(rt.spec)) return;
        this.onPreviewFrequency(rt.spec.code, true);
      };
      symBtn.addEventListener('mouseenter', previewHover);
      readoutEl.addEventListener('mouseenter', previewHover);
      readoutEl.addEventListener('click', () => {
        if (this.isActivating || !this.isSlotKnown(rt.spec)) return;
        this.onPreviewFrequency(rt.spec.code, false);
      });
      hintEl.addEventListener('click', () => {
        if (this.isActivating || !this.isSlotKnown(rt.spec)) return;
        this.onPreviewFrequency(rt.spec.code, false);
      });

      decBtn.addEventListener('click', () => {
        if (this.isActivating) return;
        rt.numVal = (rt.numVal + 99) % 100;
        this.clearSlotErrors();
        this.renderSlot(rt);
        this.onTone();
      });

      incBtn.addEventListener('click', () => {
        if (this.isActivating) return;
        rt.numVal = (rt.numVal + 1) % 100;
        this.clearSlotErrors();
        this.renderSlot(rt);
        this.onTone();
      });

      numInput.addEventListener('keydown', (e) => {
        // Prevent game keyboard bindings while typing directly in frequency input
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          rt.numVal = (rt.numVal + 1) % 100;
          this.renderSlot(rt);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          rt.numVal = (rt.numVal + 99) % 100;
          this.renderSlot(rt);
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

    this.fourthToggleBtn = document.createElement('button');
    this.fourthToggleBtn.type = 'button';
    this.fourthToggleBtn.className = 'console-fourth-toggle';
    this.fourthToggleBtn.addEventListener('click', () => {
      if (this.isActivating) return;
      this.fourthExpanded = !this.fourthExpanded;
      this.clearSlotErrors();
      this.syncFourthSlotUI();
      this.onTone();
      this.refreshStatusHint();
    });

    this.statusBar = document.createElement('div');
    this.statusBar.className = 'console-status';

    const footerActions = document.createElement('div');
    footerActions.className = 'console-actions';

    this.fillAllBtn = document.createElement('button');
    this.fillAllBtn.type = 'button';
    this.fillAllBtn.className = 'console-btn secondary';
    this.fillAllBtn.textContent = '✦ 一键填入已发现频率';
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

    this.submitBtn = document.createElement('button');
    this.submitBtn.type = 'button';
    this.submitBtn.className = 'console-btn primary';
    this.submitBtn.textContent = '✦ 启动恒星回响调谐';
    this.submitBtn.addEventListener('click', () => this.submit());

    footerActions.append(this.fillAllBtn, this.submitBtn);

    body.append(intro, slotsGrid, this.fourthToggleBtn, this.statusBar, footerActions);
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

  public open(): void {
    this.clearPendingTimer();
    this.openFlag = true;
    this.isActivating = false;

    // Auto-expand 4th slot if hollow_freq or hollow_debris is already recorded in ShipLog
    this.fourthExpanded = this.isSlotKnown(this.slots[3].spec);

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

  private syncFourthSlotUI(): void {
    const fourth = this.slots[3];
    const expanded = this.fourthExpanded;
    fourth.cardEl.style.display = expanded ? 'flex' : 'none';
    this.slotsGrid.classList.toggle('has-four', expanded);
    this.card.classList.toggle('tetrad-mode', expanded);
    this.fourthToggleBtn.classList.toggle('expanded', expanded);
    this.fourthToggleBtn.textContent = expanded
      ? '[ − 收起第四谐振槽（切换回三频普通调谐） ]'
      : '[ + 展开第四谐振槽 · 碎空共振（●） ]';
    this.submitBtn.textContent = expanded ? '✦ 启动四频圆满谐振' : '✦ 启动恒星回响调谐';
    const knownActive = this.getActiveSlots().filter((rt) => this.isSlotKnown(rt.spec)).length;
    this.fillAllBtn.style.display = knownActive > 0 ? 'inline-flex' : 'none';
  }

  private refreshStatusHint(): void {
    const active = this.getActiveSlots();
    const need = active.length;
    const knownCount = active.filter((rt) => this.isSlotKnown(rt.spec)).length;
    if (knownCount === need) {
      this.setStatus(
        need === 4
          ? '✦ 已集齐全部 4 段共鸣频率！一键填入并启动四频圆满谐振（真终局）。'
          : '飞船日志已集齐全部 3 段共鸣频率！可一键共振填入并启动调谐。',
        'ready'
      );
    } else if (knownCount > 0) {
      this.setStatus(
        `已收录 ${knownCount} / ${need} 段频率。仍可手动输入全部频率完成纯知识调谐！`,
        'info'
      );
    } else {
      this.setStatus(
        '尚未在日志中收录共鸣频率（懂规律的探索者也可直接手动调谐输入）。',
        'info'
      );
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

    const kind: EndingKind = this.fourthExpanded ? 'tetrad' : 'triad';
    this.isActivating = true;
    this.setStatus(
      kind === 'tetrad'
        ? '✦ 四段古代频率圆满共振！正在拉起紫金引力虹吸桥、重塑黄金乡新生星环...'
        : '✦ 三段古代频率完美共振！正在唤醒恒星赫利俄斯回响场...',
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
