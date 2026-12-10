import { DialoguePayload, GameMode, GunMode } from '../core/types';

export interface HudUpdateData {
  mode: GameMode;
  oxygen: number;
  fuel: number;
  sand: number;
  maxSand: number;
  gunMode: GunMode;
  loopPhase: 'PRELUDE' | 'ACTIVE';
  loopRemainingText: string;
  loopCritical: boolean;
  loopCount: number;
  hasUnreadLog: boolean;
  interactPrompt: string | null;
}

export class HudUI {
  private readonly o2Fill: HTMLDivElement;
  private readonly o2Val: HTMLSpanElement;
  private readonly fuelFill: HTMLDivElement;
  private readonly fuelVal: HTMLSpanElement;
  private readonly sandRow: HTMLDivElement;
  private readonly sandFill: HTMLDivElement;
  private readonly sandVal: HTMLSpanElement;
  private readonly gunPill: HTMLButtonElement;
  private readonly timerMain: HTMLDivElement;
  private readonly timerSub: HTMLDivElement;
  private readonly unreadDot: HTMLSpanElement;
  private readonly toastEl: HTMLDivElement;
  private readonly dialogueBox: HTMLDivElement;
  private readonly dialogueSpeaker: HTMLSpanElement;
  private readonly dialogueText: HTMLDivElement;
  private readonly interactPromptEl: HTMLButtonElement;
  private readonly controlsFooter: HTMLDivElement;

  private toastTimer: number | null = null;
  private dialogueTimer: number | null = null;

  constructor(
    container: HTMLElement,
    callbacks: {
      onToggleGunMode: () => void;
      onOpenLog: () => void;
      onResetLoop: () => void;
      onInteractClick: () => void;
    }
  ) {
    const top = document.createElement('div');
    top.className = 'hud-top';

    // Left gauges
    const gauges = document.createElement('div');
    gauges.className = 'hud-gauges';

    const o2 = this.createGaugeRow('O₂', 'o2');
    this.o2Fill = o2.fill;
    this.o2Val = o2.val;

    const fuel = this.createGaugeRow('燃料', 'fuel');
    this.fuelFill = fuel.fill;
    this.fuelVal = fuel.val;

    const sand = this.createGaugeRow('沙仓', 'sand');
    this.sandRow = sand.row;
    this.sandFill = sand.fill;
    this.sandVal = sand.val;

    this.gunPill = document.createElement('button');
    this.gunPill.type = 'button';
    this.gunPill.className = 'gun-mode-pill';
    this.gunPill.innerHTML = '<span>采样枪：吸取/融冰</span><span>[Q]</span>';
    this.gunPill.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleGunMode();
    });

    gauges.append(o2.row, fuel.row, sand.row, this.gunPill);

    // Center timer
    const timer = document.createElement('div');
    timer.className = 'hud-timer';
    this.timerMain = document.createElement('div');
    this.timerMain.className = 'timer-main prelude';
    this.timerSub = document.createElement('div');
    this.timerSub.className = 'timer-sub';
    timer.append(this.timerMain, this.timerSub);

    // Top-right quick buttons: [日志] and [重置]
    const actions = document.createElement('div');
    actions.className = 'hud-actions';

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'hud-btn';
    logBtn.innerHTML = '<span>日志</span>';
    this.unreadDot = document.createElement('span');
    this.unreadDot.className = 'unread-dot';
    logBtn.append(this.unreadDot);
    logBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onOpenLog();
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'hud-btn';
    resetBtn.textContent = '重置';
    resetBtn.title = '立即结束当前循环并回到篝火';
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onResetLoop();
    });

    actions.append(logBtn, resetBtn);
    top.append(gauges, timer, actions);

    // Toast notification
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast-banner';

    // Dialogue box
    this.dialogueBox = document.createElement('div');
    this.dialogueBox.className = 'dialogue-box';
    const speakerBar = document.createElement('div');
    speakerBar.className = 'dialogue-speaker';
    this.dialogueSpeaker = document.createElement('span');
    const dismissHint = document.createElement('span');
    dismissHint.className = 'dialogue-hint';
    dismissHint.textContent = '点击关闭';
    speakerBar.append(this.dialogueSpeaker, dismissHint);
    this.dialogueText = document.createElement('div');
    this.dialogueText.className = 'dialogue-text';
    this.dialogueBox.append(speakerBar, this.dialogueText);
    this.dialogueBox.addEventListener('click', () => this.hideDialogue());

    // Desktop interact prompt
    this.interactPromptEl = document.createElement('button');
    this.interactPromptEl.type = 'button';
    this.interactPromptEl.className = 'interact-prompt';
    this.interactPromptEl.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onInteractClick();
    });

    // Desktop keybind footer
    this.controlsFooter = document.createElement('div');
    this.controlsFooter.className = 'controls-footer';

    container.append(
      top,
      this.toastEl,
      this.dialogueBox,
      this.interactPromptEl,
      this.controlsFooter
    );
  }

  public update(data: HudUpdateData): void {
    const o2Pct = Math.round(data.oxygen);
    this.o2Fill.style.width = `${o2Pct}%`;
    this.o2Fill.classList.toggle('low', o2Pct < 28);
    this.o2Val.textContent = `${o2Pct}%`;

    const fuelPct = Math.round(data.fuel);
    this.fuelFill.style.width = `${fuelPct}%`;
    this.fuelFill.classList.toggle('low', fuelPct < 20);
    this.fuelVal.textContent = `${fuelPct}%`;

    const inSpace = data.mode === 'SPACE';
    this.sandRow.style.display = inSpace ? 'none' : 'flex';
    this.gunPill.style.display = inSpace ? 'none' : 'flex';

    const sandPct = Math.round((data.sand / Math.max(1, data.maxSand)) * 100);
    this.sandFill.style.width = `${sandPct}%`;
    this.sandVal.textContent = `${data.sand}`;

    if (data.gunMode === 'vacuum') {
      this.gunPill.className = 'gun-mode-pill';
      this.gunPill.innerHTML = '<span>采样枪：吸沙 / 融冰</span><span>[Q]</span>';
    } else {
      this.gunPill.className = 'gun-mode-pill spray';
      this.gunPill.innerHTML = '<span>采样枪：喷射沙粒</span><span>[Q]</span>';
    }

    if (data.loopPhase === 'PRELUDE') {
      this.timerMain.className = 'timer-main prelude';
      this.timerMain.textContent = '✦ 时间静止 · 新手引导';
      this.timerSub.textContent = `循环 #${data.loopCount} · 探索东侧村庄观测站`;
    } else {
      this.timerMain.className = `timer-main${data.loopCritical ? ' critical' : ''}`;
      this.timerMain.textContent = `⏳ ${data.loopRemainingText}`;
      this.timerSub.textContent = inSpace
        ? `循环 #${data.loopCount} · 太阳系太空层`
        : `循环 #${data.loopCount} · 壁炉星地表`;
    }

    this.unreadDot.classList.toggle('visible', data.hasUnreadLog);

    if (data.interactPrompt) {
      this.interactPromptEl.textContent = `[E] ${data.interactPrompt}`;
      this.interactPromptEl.classList.add('visible');
    } else {
      this.interactPromptEl.classList.remove('visible');
    }

    this.controlsFooter.textContent = inSpace
      ? 'WASD 惯性推进 · Shift/Space 轨道减速 · E 着陆/轨道扫描 · Tab 飞船日志'
      : 'A/D 移动 · W/Space 跳跃与喷气 · 左键吸沙/融冰 · 右键喷沙 · Q 切换模式 · E 交互 · Tab 日志';
  }

  public showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 3600);
  }

  public showDialogue(payload: DialoguePayload, autoHideMs = 8000): void {
    this.dialogueSpeaker.textContent = payload.speaker;
    this.dialogueText.textContent = payload.text;
    this.dialogueBox.classList.add('visible');
    if (this.dialogueTimer !== null) window.clearTimeout(this.dialogueTimer);
    this.dialogueTimer = window.setTimeout(() => {
      this.hideDialogue();
    }, autoHideMs);
  }

  public hideDialogue(): void {
    this.dialogueBox.classList.remove('visible');
    if (this.dialogueTimer !== null) {
      window.clearTimeout(this.dialogueTimer);
      this.dialogueTimer = null;
    }
  }

  private createGaugeRow(label: string, fillClass: string) {
    const row = document.createElement('div');
    row.className = 'gauge-row';
    const lbl = document.createElement('span');
    lbl.className = 'gauge-label';
    lbl.textContent = label;
    const track = document.createElement('div');
    track.className = 'gauge-track';
    const fill = document.createElement('div');
    fill.className = `gauge-fill ${fillClass}`;
    track.append(fill);
    const val = document.createElement('span');
    val.className = 'gauge-val';
    val.textContent = '100%';
    row.append(lbl, track, val);
    return { row, fill, val };
  }
}
