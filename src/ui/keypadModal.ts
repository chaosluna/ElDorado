import { LAUNCH_CODE } from '../core/types';
import { mkEl } from './hud';

export function createKeypadModal(
  container: HTMLElement,
  callbacks: { onSuccess: () => void; onClose: () => void; onError?: () => void }
) {
  let entered = '';
  let openFlag = false;
  let isSubmitting = false;
  let pendingTimer: number | null = null;

  const backdrop = mkEl('div', 'modal-backdrop');
  const card = mkEl('div', 'modal-card');
  const header = mkEl('div', 'modal-header');
  const closeBtn = mkEl('button', 'modal-close', '✕');
  closeBtn.addEventListener('click', close);
  header.append(mkEl('div', 'modal-title', '飞船发射密码锁'), closeBtn);

  const body = mkEl('div', 'modal-body');
  const display = mkEl('div', 'keypad-display', '____');
  const errorText = mkEl('div', 'keypad-error');
  errorText.setAttribute('role', 'alert');
  errorText.setAttribute('aria-live', 'polite');

  const hintBar = mkEl('div', 'keypad-hint-bar');
  const hintText = mkEl('span', '');
  const autoFillBtn = mkEl('button', 'keypad-autofill', '一键填入');
  autoFillBtn.addEventListener('click', () => {
    if (isSubmitting) return;
    clearError();
    entered = LAUNCH_CODE;
    renderDisplay();
    submit();
  });
  hintBar.append(hintText, autoFillBtn);

  const grid = mkEl('div', 'keypad-grid');
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清除', '0', '确认']) {
    const btn = mkEl('button', k === '清除' ? 'key-btn action-clear' : k === '确认' ? 'key-btn action-ok' : 'key-btn', k);
    btn.addEventListener('click', () => (k === '清除' ? clear() : k === '确认' ? submit() : appendDigit(k)));
    grid.append(btn);
  }

  body.append(display, errorText, hintBar, grid);
  card.append(header, body);
  backdrop.append(card);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  container.append(backdrop);

  window.addEventListener('keydown', (e) => {
    if (!openFlag) return;
    if (e.key >= '0' && e.key <= '9') { e.preventDefault(); appendDigit(e.key); }
    else if (e.key === 'Backspace') {
      e.preventDefault();
      if (isSubmitting) return;
      clearError();
      entered = entered.slice(0, -1);
      renderDisplay();
    } else if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });

  function clearPendingTimer(): void {
    if (pendingTimer !== null) { window.clearTimeout(pendingTimer); pendingTimer = null; }
    isSubmitting = false;
  }

  function clearError(): void {
    display.classList.remove('error');
    errorText.textContent = '';
    errorText.classList.remove('visible');
  }

  function renderDisplay(): void {
    display.textContent = entered.padEnd(4, '_');
  }

  function showError(msg: string): void {
    display.classList.remove('error', 'success');
    void display.offsetWidth;
    display.classList.add('error');
    errorText.textContent = msg;
    errorText.classList.add('visible');
    callbacks.onError?.();
  }

  function appendDigit(d: string): void {
    if (!openFlag || isSubmitting || entered.length >= 4) return;
    clearError();
    entered += d;
    display.className = 'keypad-display';
    renderDisplay();
    if (entered.length === 4) submit();
  }

  function clear(): void {
    if (!openFlag) return;
    clearPendingTimer();
    clearError();
    entered = '';
    display.className = 'keypad-display';
    renderDisplay();
  }

  function submit(): void {
    if (!openFlag || isSubmitting) return;
    clearPendingTimer();
    if (entered.length < 4) { showError('请输入完整 4 位发射密码'); return; }
    isSubmitting = true;
    if (entered === LAUNCH_CODE) {
      clearError();
      display.className = 'keypad-display success';
      display.textContent = 'OK!!';
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        isSubmitting = false;
        if (!openFlag) return;
        close();
        callbacks.onSuccess();
      }, 260);
    } else {
      showError('发射密码错误，请核对观测站终端');
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        isSubmitting = false;
        if (!openFlag) return;
        entered = '';
        display.className = 'keypad-display';
        renderDisplay();
      }, 650);
    }
  }

  function open(codeKnown: boolean): void {
    clearPendingTimer();
    entered = '';
    openFlag = true;
    display.className = 'keypad-display';
    clearError();
    renderDisplay();
    hintText.textContent = codeKnown ? `飞船日志记录密码：${LAUNCH_CODE}` : '未知密码：请前往东侧村庄观测站清理沙堆并扫描终端';
    autoFillBtn.style.display = codeKnown ? 'inline-block' : 'none';
    backdrop.classList.add('visible');
  }

  function close(): void {
    clearPendingTimer();
    clearError();
    if (!openFlag) return;
    openFlag = false;
    backdrop.classList.remove('visible');
    callbacks.onClose();
  }

  return { get isOpen() { return openFlag; }, open, close };
}
