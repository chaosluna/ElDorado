import { ElDoradoSettingsV1, saveSettings } from '../core/settings';
import type { QualityTier } from '../core/types';
import { mkEl } from './hud';

export interface SettingsModalCallbacks {
  onChange: (settings: ElDoradoSettingsV1) => void;
  onTone: () => void;
  onClose: () => void;
}

const QUALITY_OPTIONS: ReadonlyArray<readonly [QualityTier, string, string]> = [
  ['high', '高画质', '全视差 · 全景深切面 · 完整粒子'],
  ['medium', '均衡', '1.25× DPR · 精选景深 · 稳定流畅'],
  ['eco', '省电', '1.0× DPR · 轻量粒子 · 护航续航'],
];

const SHAKE_OPTIONS: ReadonlyArray<readonly [1 | 0.5 | 0, string]> = [
  [1, '100%'],
  [0.5, '50%'],
  [0, '关闭'],
];

export function createSettingsModal(
  container: HTMLElement,
  settings: ElDoradoSettingsV1,
  cb: SettingsModalCallbacks
) {
  let openFlag = false;

  const backdrop = mkEl('div', 'modal-backdrop settings-backdrop');
  const drawer = mkEl('div', 'modal-card settings-drawer');
  const header = mkEl('div', 'modal-header');
  const closeBtn = mkEl('button', 'modal-close', '✕');
  closeBtn.setAttribute('aria-label', '关闭音画设置');
  closeBtn.onclick = () => close();
  header.append(mkEl('div', 'modal-title', '⚙ 黄铜星象仪 · 音画设置'), closeBtn);

  const body = mkEl('div', 'modal-body settings-body');

  function emitChange(withTone = false): void {
    saveSettings(settings);
    cb.onChange(settings);
    if (withTone) cb.onTone();
  }

  // Section 1: Audio Mix
  const audioSec = mkEl('div', 'settings-section');
  audioSec.append(mkEl('div', 'settings-sec-title', '声景混音'));

  const muteRow = mkEl('div', 'settings-toggle-row');
  const muteLabel = mkEl('span', 'settings-label', '全局静音 [M]');
  const muteBtn = mkEl('button', 'settings-toggle-btn');
  muteBtn.onclick = () => {
    settings.muted = !settings.muted;
    syncUi();
    emitChange(!settings.muted);
  };
  muteRow.append(muteLabel, muteBtn);
  audioSec.append(muteRow);

  type VolKey = 'master' | 'bgm' | 'voice' | 'sfx';
  const sliderRefs: Array<{ key: VolKey; input: HTMLInputElement; valEl: HTMLSpanElement }> = [];
  for (const [key, label] of [
    ['master', '主音量'],
    ['bgm', '音乐音量'],
    ['voice', '语音音量'],
    ['sfx', '音效音量'],
  ] as const) {
    const row = mkEl('div', 'settings-slider-row');
    const head = mkEl('div', 'settings-slider-head');
    const valEl = mkEl('span', 'settings-slider-val');
    head.append(mkEl('span', 'settings-label', label), valEl);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '5';
    input.className = 'settings-slider';
    input.setAttribute('aria-label', label);
    input.oninput = () => {
      const pct = Math.max(0, Math.min(100, Number(input.value) || 0));
      settings[key] = Math.round(pct) / 100;
      if (settings.muted && pct > 0 && key === 'master') settings.muted = false;
      valEl.textContent = `${pct}%`;
      emitChange(false);
    };
    input.onchange = () => {
      if (!settings.muted) cb.onTone();
    };
    row.append(head, input);
    audioSec.append(row);
    sliderRefs.push({ key, input, valEl });
  }

  // Section 2: Visual Quality
  const gfxSec = mkEl('div', 'settings-section');
  gfxSec.append(mkEl('div', 'settings-sec-title', '画质与性能'));
  const qualitySeg = mkEl('div', 'settings-seg-group');
  const qualityHint = mkEl('div', 'settings-sub-hint');
  const qualityBtns: Array<{ tier: QualityTier; btn: HTMLButtonElement; desc: string }> = [];
  for (const [tier, label, desc] of QUALITY_OPTIONS) {
    const btn = mkEl('button', 'settings-seg-btn', label);
    btn.onclick = () => {
      settings.quality = tier;
      syncUi();
      emitChange(true);
    };
    qualitySeg.append(btn);
    qualityBtns.push({ tier, btn, desc });
  }
  gfxSec.append(qualitySeg, qualityHint);

  // Section 3: Subtitles & Motion
  const accSec = mkEl('div', 'settings-section');
  accSec.append(mkEl('div', 'settings-sec-title', '字幕与动效'));

  const subRow = mkEl('div', 'settings-toggle-row');
  const subBtn = mkEl('button', 'settings-toggle-btn');
  subBtn.onclick = () => {
    settings.subtitleEnabled = !settings.subtitleEnabled;
    syncUi();
    emitChange(true);
  };
  subRow.append(mkEl('span', 'settings-label', '语音字幕显示'), subBtn);

  const shakeRow = mkEl('div', 'settings-inline-seg');
  const shakeSeg = mkEl('div', 'settings-seg-group compact');
  const shakeBtns: Array<{ val: 1 | 0.5 | 0; btn: HTMLButtonElement }> = [];
  for (const [val, label] of SHAKE_OPTIONS) {
    const btn = mkEl('button', 'settings-seg-btn', label);
    btn.onclick = () => {
      settings.shakeIntensity = val;
      syncUi();
      emitChange(true);
    };
    shakeSeg.append(btn);
    shakeBtns.push({ val, btn });
  }
  shakeRow.append(mkEl('span', 'settings-label', '镜头微震'), shakeSeg);
  accSec.append(subRow, shakeRow);

  const footNote = mkEl('div', 'settings-foot-note', '偏好设置自动保存至本地（不随循环重置清空）。');
  body.append(audioSec, gfxSec, accSec, footNote);
  drawer.append(header, body);
  backdrop.append(drawer);
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
  container.append(backdrop);

  function syncUi(): void {
    muteBtn.textContent = settings.muted ? '🔇 已静音' : '🔊 声音开启';
    muteBtn.classList.toggle('active', settings.muted);
    for (const s of sliderRefs) {
      const pct = Math.round(settings[s.key] * 100);
      s.input.value = String(pct);
      s.valEl.textContent = `${pct}%`;
    }
    for (const q of qualityBtns) {
      const active = settings.quality === q.tier;
      q.btn.classList.toggle('active', active);
      if (active) qualityHint.textContent = q.desc;
    }
    subBtn.textContent = settings.subtitleEnabled ? '开启' : '关闭';
    subBtn.classList.toggle('active', settings.subtitleEnabled);
    for (const sh of shakeBtns) {
      sh.btn.classList.toggle('active', settings.shakeIntensity === sh.val);
    }
  }

  function open(): void {
    openFlag = true;
    syncUi();
    backdrop.classList.add('visible');
  }

  function close(): void {
    if (!openFlag) return;
    openFlag = false;
    backdrop.classList.remove('visible');
    cb.onClose();
  }

  return {
    get isOpen() { return openFlag; },
    open,
    close,
    toggle: () => (openFlag ? close() : open()),
    syncUi,
  };
}
export type SettingsModal = ReturnType<typeof createSettingsModal>;
