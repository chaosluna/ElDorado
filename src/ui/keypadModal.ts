import { LAUNCH_CODE } from '../core/types';

export class KeypadModal {
  private readonly backdrop: HTMLDivElement;
  private readonly display: HTMLDivElement;
  private readonly hintText: HTMLSpanElement;
  private readonly autoFillBtn: HTMLButtonElement;

  private entered = '';
  private openFlag = false;
  private isSubmitting = false;
  private pendingTimer: number | null = null;
  private onSuccess: () => void;
  private onClose: () => void;

  constructor(
    container: HTMLElement,
    callbacks: { onSuccess: () => void; onClose: () => void }
  ) {
    this.onSuccess = callbacks.onSuccess;
    this.onClose = callbacks.onClose;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card';

    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('div');
    title.className = 'modal-title';
    title.textContent = '飞船发射密码锁';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'modal-body';

    this.display = document.createElement('div');
    this.display.className = 'keypad-display';
    this.display.textContent = '____';

    const hintBar = document.createElement('div');
    hintBar.className = 'keypad-hint-bar';
    this.hintText = document.createElement('span');
    this.autoFillBtn = document.createElement('button');
    this.autoFillBtn.type = 'button';
    this.autoFillBtn.className = 'keypad-autofill';
    this.autoFillBtn.textContent = '一键填入';
    this.autoFillBtn.addEventListener('click', () => {
      this.entered = LAUNCH_CODE;
      this.renderDisplay();
      this.submit();
    });
    hintBar.append(this.hintText, this.autoFillBtn);

    const grid = document.createElement('div');
    grid.className = 'keypad-grid';

    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清除', '0', '确认'];
    for (const k of keys) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-btn';
      btn.textContent = k;
      if (k === '清除') {
        btn.classList.add('action-clear');
        btn.addEventListener('click', () => this.clear());
      } else if (k === '确认') {
        btn.classList.add('action-ok');
        btn.addEventListener('click', () => this.submit());
      } else {
        btn.addEventListener('click', () => this.appendDigit(k));
      }
      grid.append(btn);
    }

    body.append(this.display, hintBar, grid);
    card.append(header, body);
    this.backdrop.append(card);
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    container.append(this.backdrop);

    // Physical keyboard number entry when open
    window.addEventListener('keydown', (e) => {
      if (!this.openFlag) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        this.appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        this.entered = this.entered.slice(0, -1);
        this.renderDisplay();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.submit();
      }
    });
  }

  public get isOpen(): boolean {
    return this.openFlag;
  }

  public open(codeKnown: boolean): void {
    this.clearPendingTimer();
    this.entered = '';
    this.openFlag = true;
    this.display.className = 'keypad-display';
    this.renderDisplay();

    if (codeKnown) {
      this.hintText.textContent = `飞船日志记录密码：${LAUNCH_CODE}`;
      this.autoFillBtn.style.display = 'inline-block';
    } else {
      this.hintText.textContent = '未知密码：请前往东侧村庄观测站清理沙堆并扫描终端';
      this.autoFillBtn.style.display = 'none';
    }

    this.backdrop.classList.add('visible');
  }

  public close(): void {
    this.clearPendingTimer();
    if (!this.openFlag) return;
    this.openFlag = false;
    this.backdrop.classList.remove('visible');
    this.onClose();
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.isSubmitting = false;
  }

  private appendDigit(d: string): void {
    if (!this.openFlag || this.isSubmitting || this.entered.length >= 4) return;
    this.entered += d;
    this.display.className = 'keypad-display';
    this.renderDisplay();
    if (this.entered.length === 4) {
      this.submit();
    }
  }

  private clear(): void {
    if (!this.openFlag) return;
    this.clearPendingTimer();
    this.entered = '';
    this.display.className = 'keypad-display';
    this.renderDisplay();
  }

  private submit(): void {
    if (!this.openFlag || this.isSubmitting) return;
    this.clearPendingTimer();
    this.isSubmitting = true;

    if (this.entered === LAUNCH_CODE) {
      this.display.className = 'keypad-display success';
      this.display.textContent = 'OK!!';
      this.pendingTimer = window.setTimeout(() => {
        this.pendingTimer = null;
        this.isSubmitting = false;
        if (!this.openFlag) return;
        this.close();
        this.onSuccess();
      }, 260);
    } else {
      this.display.className = 'keypad-display error';
      this.pendingTimer = window.setTimeout(() => {
        this.pendingTimer = null;
        this.isSubmitting = false;
        if (!this.openFlag) return;
        this.entered = '';
        this.display.className = 'keypad-display';
        this.renderDisplay();
      }, 420);
    }
  }

  private renderDisplay(): void {
    this.display.textContent = this.entered.padEnd(4, '_');
  }
}
