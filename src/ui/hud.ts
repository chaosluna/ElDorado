import { assets, PropIconId } from '../assets/assetManager';
import type { VoiceSubtitlePayload } from '../audio/soundEngine';
import { CORE_SEAL_BIT_HOLLOW } from '../core/shipLog';
import {
  DialogueChoice,
  DialoguePayload,
  EllaEmotion,
  GameMode,
  GunMode,
  OxygenStatus,
  RELIC_LIST,
  TIMELINE_WINDOWS,
  UPGRADE_LIST,
} from '../core/types';
import { BEACON_VIEW_H, BEACON_VIEW_W, ScoutBeaconState } from '../entities/scoutBeacon';
import type { PlanetId } from '../planet/planetTypes';
import { TelemetryTone } from '../planet/planetWorld';

export interface MicroTelemetryUIState {
  text: string; tone: TelemetryTone; clientX: number; clientY: number; fading: boolean; isTouch: boolean;
}
export interface HudBeaconState {
  mode: 'hidden' | 'live' | 'remote'; state?: ScoutBeaconState; statusText?: string; remoteLabel?: string; alert?: boolean;
}
export type ToastCategory = 'default' | 'oxygen-warning';

export interface HudUpdateData {
  mode: GameMode; planetId?: PlanetId; planetName: string; planetSubStatus: string | null;
  oxygen: number; oxygenStatus: OxygenStatus; inSteamUpdraft: boolean; inAntigravity: boolean; inCoreBoost: boolean;
  gravityG: number | null; depthLayer: number; sliceZ?: number; sliceInClear?: boolean; sliceOutClear?: boolean;
  fuel: number; sand: number; maxSand: number; gunMode: GunMode; audioMuted: boolean;
  loopPhase: 'PRELUDE' | 'ACTIVE'; loopProgress: number; loopRemainingText: string; loopCritical: boolean; loopCount: number;
  timelineHourglass: boolean; timelineComet: boolean; timelineHollow: boolean; timelineDebris: boolean;
  orreryScrubSec: number | null; hasUnreadLog: boolean;
  interactPrompt: string | null; secondaryPrompt: string | null; modalOpen?: boolean;
  spaceTelemetry: string | null; spaceMatching: boolean; beacon: HudBeaconState;
  relicMask: number; showRelics: boolean; anchorDetached: boolean;
  coreOverchargeSec: number; spaceOverclockSec: number; thermalBoostSec: number;
  goldenResonance: boolean; upgradeMask: number; coreSealMask: number; upgradeActiveMask: number;
  ftueHint?: string | null;
}

const SEAL_HUD_SLOTS = [
  { ...UPGRADE_LIST[0], propIcon: 'seal_hearth' as PropIconId },
  { ...UPGRADE_LIST[1], propIcon: 'seal_hourglass' as PropIconId },
  { ...UPGRADE_LIST[2], propIcon: 'seal_comet' as PropIconId },
  {
    bit: CORE_SEAL_BIT_HOLLOW,
    icon: '◎',
    name: '奇点弹射井',
    origin: '碎空星背面秘库',
    effect: '直出外环 +20s 超频',
    cls: 'u-hollow',
    propIcon: 'seal_hollow' as PropIconId,
  },
] as const;

const RELIC_PROP_ICONS: readonly PropIconId[] = ['item_echo_key', 'item_fuel_cell', 'item_thruster'];

const PLANET_PROP_ICONS: Record<PlanetId, PropIconId> = {
  homeworld: 'planet_homeworld',
  hourglass: 'planet_hourglass',
  comet: 'planet_comet',
  hollow: 'planet_hollow',
};

const DEPTH_TITLES = ['', 'L1 地表', 'L2 浅层遗迹', 'L3 深地断层', 'L4 高压深窟', 'L5 地核穿通腔'];
const ATMO_SPECS: Record<OxygenStatus, readonly [string, string, string?]> = {
  surface: ['surface', '地表大气 · 自动供氧'],
  vent: ['vent', '✦ 补氧区 · 快速补氧中'],
  underground: ['draining', '地下洞穴 · 耗氧中', '⚠ 低氧！寻找晶簇或返回地表'],
  vacuum: ['draining', '无大气外星 · 耗氧中', '⚠ 无大气低氧！靠近飞船或晶簇'],
  water: ['draining', '水下屏息 · 耗氧中', '⚠ 水下缺氧！快浮出水面'],
  space: ['space', '太空船舱 · 维生耗氧', '⚠ 船舱氧气不足！请着陆补氧'],
};

export function mkEl<K extends 'div' | 'span' | 'button'>(tag: K, cls: string, text?: string, title?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  if (title) el.title = title;
  return el;
}

export function attachPropIcon(host: HTMLElement, propId: PropIconId, fallbackGlyph: string, altText: string): void {
  const fallback = mkEl('span', 'prop-glyph-fallback', fallbackGlyph);
  const img = document.createElement('img');
  img.className = 'prop-icon-img';
  img.src = assets.getPropIconUrl(propId);
  img.alt = altText;
  img.decoding = 'async';
  img.onload = () => { fallback.style.display = 'none'; img.classList.add('loaded'); };
  img.onerror = () => { img.style.display = 'none'; fallback.style.display = 'inline'; };
  host.append(img, fallback);
}

let activeMouseScrub: ((x: number) => void) | null = null;
let activeTouchScrub: { id: number; onEnd: () => void } | null = null;
let globalScrubBound = false;

export function bindScrubControl(
  el: HTMLElement,
  track: HTMLElement,
  isEnabled: () => boolean,
  onClientX: (clientX: number, rect: { left: number; width: number }) => void
): void {
  if (!globalScrubBound) {
    globalScrubBound = true;
    window.addEventListener('mousemove', (e) => { if (activeMouseScrub) { e.preventDefault(); activeMouseScrub(e.clientX); } });
    window.addEventListener('mouseup', () => { activeMouseScrub = null; });
    const endTouch = (e: TouchEvent) => {
      if (!activeTouchScrub) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === activeTouchScrub.id) {
          activeTouchScrub.onEnd(); activeTouchScrub = null; e.stopPropagation(); break;
        }
      }
    };
    window.addEventListener('touchend', endTouch, { passive: true });
    window.addEventListener('touchcancel', endTouch, { passive: true });
  }
  let rect: { left: number; width: number } | null = null;
  const measure = () => { const r = track.getBoundingClientRect(); rect = r.width > 1 ? { left: r.left, width: r.width } : null; };
  const emit = (x: number) => {
    if (!isEnabled()) { activeMouseScrub = null; rect = null; return; }
    if (!rect) measure();
    if (rect && rect.width > 1) onClientX(x, rect);
  };
  el.addEventListener('pointerdown', (e) => { if (isEnabled()) e.stopPropagation(); });
  el.addEventListener('pointermove', (e) => { if (isEnabled() && (activeMouseScrub === emit || activeTouchScrub !== null)) e.stopPropagation(); });
  el.addEventListener('mousedown', (e) => { if (!isEnabled() || e.button !== 0) return; e.preventDefault(); e.stopPropagation(); activeMouseScrub = emit; measure(); emit(e.clientX); });
  el.addEventListener('touchstart', (e) => {
    if (!isEnabled()) return;
    e.preventDefault(); e.stopPropagation();
    const t = e.changedTouches[0]; if (!t) return;
    activeTouchScrub = { id: t.identifier, onEnd: () => { rect = null; } };
    measure(); emit(t.clientX);
  }, { passive: false });
  el.addEventListener('touchmove', (e) => {
    if (!activeTouchScrub) return;
    e.preventDefault(); e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === activeTouchScrub.id) { emit(e.changedTouches[i].clientX); break; }
    }
  }, { passive: false });
}

export function appendTimelineMarks(track: HTMLElement): void {
  const pct = (s: number) => `${((s / TIMELINE_WINDOWS.durationSec) * 100).toFixed(3)}%`;
  for (const [cls, st, dur, title] of [
    ['tl-seg tl-comet', TIMELINE_WINDOWS.cometMeltStartSec, TIMELINE_WINDOWS.cometMeltEndSec - TIMELINE_WINDOWS.cometMeltStartSec, '1:05–2:05 冰彗星近星融冰窗口'],
    ['tl-seg tl-danger', TIMELINE_WINDOWS.redGiantStartSec, TIMELINE_WINDOWS.durationSec - TIMELINE_WINDOWS.redGiantStartSec, '3:00–3:30 红巨星警戒区'],
    ['tl-mark tl-hg-mid', TIMELINE_WINDOWS.hourglassMidSec, undefined, '0:55 沙漏星中窗 · 沙坡可登高'],
    ['tl-mark tl-hg-late', TIMELINE_WINDOWS.hourglassLateSec, undefined, '1:55 沙漏星晚窗 · 漏斗塔显露'],
    ['tl-mark tl-hollow', TIMELINE_WINDOWS.hollowBridgeCollapseSec, undefined, '1:45 碎空星悬桥崩塌 · 圣殿裂隙敞开'],
    ['tl-mark tl-debris', TIMELINE_WINDOWS.hollowDebrisOpenSec, undefined, '1:52 外环白洞漂流残骸现身 · 可对接'],
  ] as const) {
    const el = mkEl('div', cls, undefined, title);
    el.style.left = pct(st);
    if (dur !== undefined) el.style.width = pct(dur);
    track.append(el);
  }
}

export function createHudUI(
  container: HTMLElement,
  cb: {
    onToggleGunMode: () => void; onToggleMute: () => void; onOpenSettings: () => void;
    onOpenLog: () => void; onResetLoop: () => void;
    onInteractClick: () => void; onSecondaryClick: () => void; onRecallBeacon: () => void;
    onScrubTimeline: (sec: number | null) => void;
    onDismissFtue?: () => void;
  }
) {
  const mk = mkEl;
  const upgradeSlots: HTMLButtonElement[] = [];
  const relicSlots: HTMLButtonElement[] = [];

  let toastTimer: number | null = null, activeToastCat: ToastCategory | null = null;
  let subtitleTimer: number | null = null, subtitlesEnabled = true;
  let dialogueTimer: number | null = null, dialogueVisible = false, modalVisible = false;
  let activeChoices: DialogueChoice[] = [], choiceButtons: HTMLButtonElement[] = [];
  let onManualDismiss: (() => void) | null = null;
  let activeSpeaker = '';

  // Dirty-check caches
  let lastO2 = -1, lastO2Low: boolean | null = null, lastAtmoKey = '', lastGrav = -2, lastDepth = -1, lastSliceKey = '';
  let lastFuel = -1, lastFuelLow: boolean | null = null, lastFuelBoost: boolean | null = null, lastInSpace: boolean | null = null;
  let lastSand = -1, lastMaxSand = -1, lastGunMode: GunMode | null = null, lastMuted: boolean | null = null;
  let lastTimerCls = '', lastTimerMain = '', lastTimerSub = '', lastPlanetIconId = '', lastTlMask = -1, lastTlStep = -1, lastScrub = -2, scrubEnabled = false;
  let lastUnread: boolean | null = null, lastPrompt: string | null | undefined, lastSecPrompt: string | null | undefined;
  let lastPromptSup: boolean | null = null, lastFooter = '', lastSpaceTel: string | null | undefined, lastSpaceMatch: boolean | null = null;
  let lastBeaconKey = '', lastMicroKey = '', lastMicroPos = '', lastFtueHint: string | null = null;
  let lastRelicMask = -1, lastRelicVis: boolean | null = null, lastUpMask = -1, lastUpAct = -1, lastUpVis: boolean | null = null;
  let lastGolden: boolean | null = null, lastStripVis: boolean | null = null, lastOcKey = '', lastDetached: boolean | null = null;
  let isPortrait = false, lastPortrait: boolean | null = null, vpTopCss = 0, vpBottomCss = 0;

  const mkGauge = (label: string, cls: string) => {
    const row = mk('div', 'gauge-row'), track = mk('div', 'gauge-track'), fill = mk('div', `gauge-fill ${cls}`), val = mk('span', 'gauge-val', '100%');
    track.append(fill); row.append(mk('span', 'gauge-label', label), track, val);
    return { row, fill, val };
  };
  const onStopClick = (el: HTMLElement, fn: () => void) => el.addEventListener('click', (e) => { e.stopPropagation(); fn(); });

  const top = mk('div', 'hud-top'), gaugesEl = mk('div', 'hud-gauges');
  const portraitBarsRow = mk('div', 'hud-portrait-bars'), portraitMetaRow = mk('div', 'hud-portrait-meta');
  const o2 = mkGauge('O₂', 'o2'), fuel = mkGauge('燃料', 'fuel'), sand = mkGauge('沙仓', 'sand');

  const atmoRow = mk('div', 'hud-atmo-row');
  const atmoBadge = mk('div', 'atmo-badge surface', '地表大气 · 自动供氧');
  const gravityBadge = mk('span', 'gravity-badge norm', '1.00G', '当前有效重力（随深入地心衰减）');
  const depthBadge = mk('span', 'depth-badge'); depthBadge.style.display = 'none';
  const sliceIndicator = mk('span', 'slice-indicator', undefined, '2.5D 纵深标尺 Z0..Z4（亮青点表示可切入/切出，暗红表示实心岩壁）');
  const sliceDots = Array.from({ length: 5 }, (_, i) => mk('span', 'slice-dot', undefined, `Z${i}`));
  const sliceTag = mk('span', 'slice-tag', 'Z2');
  const sliceArrows = mk('span', 'slice-arrows', '');
  sliceIndicator.append(...sliceDots, sliceTag, sliceArrows);
  atmoRow.append(atmoBadge, gravityBadge, depthBadge, sliceIndicator);

  const overchargeBadge = mk('div', 'overcharge-badge', '', '星核过载 / 太空超频充能倒计时');
  const gunPill = mk('button', 'gun-mode-pill'), gunPillText = mk('span', '', '采样枪：吸沙 / 融冰');
  gunPill.append(gunPillText, mk('span', '', '[Q]'));
  onStopClick(gunPill, cb.onToggleGunMode);

  const badgeStrip = mk('div', 'hud-badge-strip'), upgradeBar = mk('div', 'upgrade-bar'), relicBar = mk('div', 'relic-bar');
  for (const u of SEAL_HUD_SLOTS) {
    const slot = mk('button', `upgrade-slot ${u.cls}`, undefined, `${u.icon} ${u.name}（${u.origin} · 未解锁）`);
    attachPropIcon(slot, u.propIcon, u.icon, u.name);
    slot.onanimationend = () => slot.classList.remove('pop');
    onStopClick(slot, () => showToast((lastUpMask & u.bit) ? `${u.icon} ${u.name}（永久解锁）：${u.effect}` : `${u.icon} ${u.name}（未解锁 · ${u.origin}）`));
    upgradeSlots.push(slot); upgradeBar.append(slot);
  }
  RELIC_LIST.forEach((r, idx) => {
    const slot = mk('button', `relic-slot ${r.cls}`, undefined, `${r.icon} ${r.name}（${r.origin} · 未获取）`);
    attachPropIcon(slot, RELIC_PROP_ICONS[idx], r.icon, r.name);
    onStopClick(slot, () => showToast(`${r.icon} ${r.name}（${r.origin} · ${(lastRelicMask & r.bit) ? '本轮已持有' : '本轮未获取'}）`));
    relicSlots.push(slot); relicBar.append(slot);
  });
  badgeStrip.append(upgradeBar, relicBar);
  gaugesEl.append(o2.row, atmoRow, overchargeBadge, fuel.row, sand.row, gunPill, badgeStrip);

  const centerColEl = mk('div', 'hud-center-col'), timerEl = mk('div', 'hud-timer'), timerMain = mk('div', 'timer-main prelude');
  const timelineEl = mk('div', 'hud-timeline'); timelineEl.setAttribute('aria-label', '210秒天体时间轴');
  const timelineTrack = mk('div', 'tl-track'), timelineFill = mk('div', 'tl-fill gpu-fill');
  const timelineNeedleRail = mk('div', 'tl-needle-rail'), timelineScrubRail = mk('div', 'tl-scrub-rail');
  timelineNeedleRail.append(mk('div', 'tl-needle')); timelineScrubRail.append(mk('div', 'tl-scrub-needle'));
  timelineTrack.append(timelineFill); appendTimelineMarks(timelineTrack); timelineTrack.append(timelineNeedleRail, timelineScrubRail);
  timelineEl.append(mk('span', 'tl-end', '0:00'), timelineTrack, mk('span', 'tl-end', '3:30'));

  const scrubPill = mk('button', 'tl-scrub-pill', undefined, '点击退出星象推演，恢复实时循环时刻');
  const resetScrub = (e: Event) => { e.preventDefault(); e.stopPropagation(); cb.onScrubTimeline(null); };
  scrubPill.addEventListener('click', resetScrub);
  scrubPill.addEventListener('touchstart', resetScrub, { passive: false });
  scrubPill.addEventListener('pointerdown', (e) => e.stopPropagation());
  bindScrubControl(timelineEl, timelineTrack, () => scrubEnabled, (cx, r) => cb.onScrubTimeline(Math.round(Math.max(0, Math.min(1, (cx - r.left) / r.width)) * TIMELINE_WINDOWS.durationSec)));

  const timerSubRow = mk('div', 'timer-sub-row');
  const planetMiniIcon = document.createElement('img');
  planetMiniIcon.className = 'timer-planet-icon';
  planetMiniIcon.alt = '';
  planetMiniIcon.decoding = 'async';
  planetMiniIcon.onerror = () => { planetMiniIcon.style.display = 'none'; };
  const timerSub = mk('div', 'timer-sub');
  timerSubRow.append(planetMiniIcon, timerSub);
  const spaceTelemetryEl = mk('div', 'space-telemetry');
  timerEl.append(timerMain, timelineEl, scrubPill, timerSubRow);
  centerColEl.append(timerEl, spaceTelemetryEl);

  const actions = mk('div', 'hud-actions');
  const muteBtn = mk('button', 'hud-btn icon-btn', '🔊', '切换静音 [M]'); muteBtn.setAttribute('aria-label', '切换音效静音');
  onStopClick(muteBtn, cb.onToggleMute);
  const settingsBtn = mk('button', 'hud-btn icon-btn', '⚙', '音画设置'); settingsBtn.setAttribute('aria-label', '音画设置');
  onStopClick(settingsBtn, cb.onOpenSettings);
  const logBtn = mk('button', 'hud-btn'), unreadDot = mk('span', 'unread-dot');
  logBtn.append(mk('span', '', '日志'), unreadDot); onStopClick(logBtn, cb.onOpenLog);
  const resetBtn = mk('button', 'hud-btn', '重置', '立即结束当前循环并回到篝火'); onStopClick(resetBtn, cb.onResetLoop);
  actions.append(muteBtn, settingsBtn, logBtn, resetBtn);

  const rightCol = mk('div', 'hud-right-col'), periBox = mk('div', 'beacon-periscope');
  periBox.innerHTML = `<div class="beacon-peri-head"><span class="beacon-peri-title"><span class="beacon-led"></span><span class="beacon-tag">LIVE</span></span><button type="button" class="beacon-recall-btn">[B] 收回</button></div><canvas class="beacon-canvas" width="${BEACON_VIEW_W}" height="${BEACON_VIEW_H}"></canvas><div class="beacon-status"></div>`;
  const periLed = periBox.querySelector('.beacon-led') as HTMLSpanElement;
  const periTag = periBox.querySelector('.beacon-tag') as HTMLSpanElement;
  const periStatus = periBox.querySelector('.beacon-status') as HTMLDivElement;
  onStopClick(periBox.querySelector('.beacon-recall-btn') as HTMLElement, cb.onRecallBeacon);
  const periCtx = (periBox.querySelector('.beacon-canvas') as HTMLCanvasElement).getContext('2d', { alpha: false })!;
  periCtx.imageSmoothingEnabled = false;
  const periImg = periCtx.createImageData(BEACON_VIEW_W, BEACON_VIEW_H), periBuf32 = new Uint32Array(periImg.data.buffer);
  const remotePill = mk('button', 'beacon-remote-pill'); onStopClick(remotePill, cb.onRecallBeacon);
  rightCol.append(actions, periBox, remotePill);
  top.append(gaugesEl, centerColEl, rightCol);

  const microPill = mk('div', 'micro-telemetry-pill'), toastEl = mk('div', 'toast-banner');

  const ftuePill = mk('div', 'ftue-pill');
  const ftueText = mk('span', 'ftue-text');
  const ftueClose = mk('button', 'ftue-close', '✕', '关闭新手轻引导');
  onStopClick(ftueClose, () => { ftuePill.classList.remove('visible'); cb.onDismissFtue?.(); });
  ftuePill.append(ftueText, ftueClose);

  const subtitleBar = mk('div', 'subtitle-bar');
  const subtitleSpeaker = mk('span', 'subtitle-speaker');
  const subtitleText = mk('span', 'subtitle-text');
  subtitleBar.append(subtitleSpeaker, subtitleText);

  const dialogueBox = mk('div', 'dialogue-box'), dialogueBody = mk('div', 'dialogue-body');
  const dialoguePortrait = document.createElement('img'); dialoguePortrait.className = 'dialogue-portrait'; dialoguePortrait.alt = '';
  dialoguePortrait.onerror = () => { dialogueBox.classList.remove('has-portrait'); };
  const dialogueContent = mk('div', 'dialogue-content'), speakerBar = mk('div', 'dialogue-speaker');
  const dialogueSpeaker = mk('span', ''), dialogueHint = mk('span', 'dialogue-hint', '点击关闭');
  speakerBar.append(dialogueSpeaker, dialogueHint);
  const dialogueText = mk('div', 'dialogue-text'), dialogueChoices = mk('div', 'dialogue-choices');
  dialogueContent.append(speakerBar, dialogueText, dialogueChoices);
  dialogueBody.append(dialoguePortrait, dialogueContent); dialogueBox.append(dialogueBody);
  dialogueBox.onclick = () => { if (!activeChoices.length) hideDialogue(true); };

  const promptStack = mk('div', 'prompt-stack');
  const interactPromptEl = mk('button', 'interact-prompt'); onStopClick(interactPromptEl, cb.onInteractClick);
  const secondaryPromptEl = mk('button', 'interact-prompt secondary'); onStopClick(secondaryPromptEl, cb.onSecondaryClick);
  promptStack.append(interactPromptEl, secondaryPromptEl);
  const controlsFooter = mk('div', 'controls-footer');
  container.append(top, microPill, toastEl, ftuePill, subtitleBar, dialogueBox, promptStack, controlsFooter);

  function setPortraitLayout(portrait: boolean, topCss: number, botCss: number): void {
    isPortrait = portrait; vpTopCss = topCss; vpBottomCss = botCss; lastMicroPos = '';
    if (lastPortrait === portrait) return;
    lastPortrait = portrait; lastOcKey = '';
    if (portrait) {
      portraitBarsRow.replaceChildren(o2.row, fuel.row, sand.row);
      portraitMetaRow.replaceChildren(atmoBadge, gravityBadge, depthBadge, sliceIndicator, overchargeBadge, timelineEl, upgradeBar, relicBar);
      gaugesEl.replaceChildren(portraitBarsRow, portraitMetaRow, gunPill);
      timerEl.replaceChildren(timerMain, timerSubRow);
      centerColEl.replaceChildren(timerEl, spaceTelemetryEl, scrubPill);
    } else {
      atmoRow.replaceChildren(atmoBadge, gravityBadge, depthBadge, sliceIndicator);
      badgeStrip.replaceChildren(upgradeBar, relicBar);
      gaugesEl.replaceChildren(o2.row, atmoRow, overchargeBadge, fuel.row, sand.row, gunPill, badgeStrip);
      timerEl.replaceChildren(timerMain, timelineEl, scrubPill, timerSubRow);
      centerColEl.replaceChildren(timerEl, spaceTelemetryEl);
    }
  }

  function applyPortraitEmotion(speaker: string, emotion: EllaEmotion = 'neutral'): void {
    if (!speaker.includes('艾拉')) {
      dialogueBox.classList.remove('has-portrait');
      return;
    }
    const pImg = assets.getPortrait(emotion);
    const url = pImg && pImg.complete && pImg.naturalWidth > 0 ? pImg.src : assets.getPortraitUrl(emotion);
    if (url) {
      if (dialoguePortrait.src !== url) dialoguePortrait.src = url;
      dialoguePortrait.alt = speaker;
      dialoguePortrait.dataset.emotion = emotion;
      dialogueBox.classList.add('has-portrait');
    } else {
      dialogueBox.classList.remove('has-portrait');
    }
  }

  function showSubtitle(sub: VoiceSubtitlePayload | null): void {
    if (subtitleTimer !== null) { window.clearTimeout(subtitleTimer); subtitleTimer = null; }
    if (!sub || !subtitlesEnabled || dialogueVisible) {
      subtitleBar.classList.remove('visible');
      return;
    }
    subtitleBar.className = `subtitle-bar visible sp-${sub.speaker}`;
    subtitleSpeaker.textContent = sub.speakerName;
    subtitleText.textContent = sub.text;
    subtitleTimer = window.setTimeout(() => {
      subtitleTimer = null;
      subtitleBar.classList.remove('visible');
    }, Math.max(2000, Math.round(sub.durationSec * 1000)));
  }

  function setSubtitleEnabled(enabled: boolean): void {
    subtitlesEnabled = enabled;
    if (!enabled) subtitleBar.classList.remove('visible');
  }

  function updateMicroTelemetry(s: MicroTelemetryUIState | null): void {
    if (!s) { if (lastMicroKey) { lastMicroKey = ''; microPill.className = 'micro-telemetry-pill'; } return; }
    const vw = window.visualViewport?.width ?? window.innerWidth, vh = window.visualViewport?.height ?? window.innerHeight;
    const padX = Math.min(vw * 0.42, Math.min(130, Math.max(58, s.text.length * 5.6 + 16)) + 8);
    const minY = isPortrait ? Math.max(40, vpTopCss + 26) : vh <= 460 ? 52 : 70;
    const maxY = isPortrait ? Math.max(minY + 12, vpBottomCss - 8) : Math.max(minY + 12, vh - (s.isTouch ? 134 : 46));
    const tx = Math.round(Math.max(padX, Math.min(vw - padX, s.clientX))), ty = Math.round(Math.max(minY, Math.min(maxY, s.clientY - 14)));
    const key = `${s.tone}|${s.fading ? 1 : 0}|${s.text}`;
    if (key !== lastMicroKey) { lastMicroKey = key; microPill.className = `micro-telemetry-pill visible tone-${s.tone}${s.fading ? ' fading' : ''}`; microPill.textContent = s.text; }
    const pos = `${tx},${ty}`;
    if (pos !== lastMicroPos) { lastMicroPos = pos; microPill.style.transform = `translate3d(${tx}px,${ty}px,0) translate(-50%,-100%)`; }
  }

  function update(d: HudUpdateData): void {
    const o2Pct = Math.max(0, Math.min(100, Math.round(d.oxygen))), o2Low = o2Pct < 28;
    if (o2Pct !== lastO2) { lastO2 = o2Pct; o2.fill.style.transform = `scaleX(${(o2Pct * 0.01).toFixed(3)})`; o2.val.textContent = `${o2Pct}%`; }
    if (o2Low !== lastO2Low) { lastO2Low = o2Low; o2.fill.classList.toggle('low', o2Low); }

    const atmoKey = `${d.oxygenStatus}|${o2Low ? 1 : 0}|${d.inSteamUpdraft ? 1 : 0}|${d.inAntigravity ? 1 : 0}|${d.inCoreBoost ? 1 : 0}`;
    if (atmoKey !== lastAtmoKey) {
      lastAtmoKey = atmoKey;
      if ((d.inCoreBoost || d.inAntigravity || d.inSteamUpdraft) && !o2Low) {
        atmoBadge.className = d.inCoreBoost ? 'atmo-badge core-boost' : d.inAntigravity ? 'atmo-badge antigrav' : 'atmo-badge steam';
        atmoBadge.textContent = d.inCoreBoost ? '↑ 地心反推升流护航' : d.inAntigravity ? '↑ 奇点反重力升流（不耗燃料）' : '↑ 蒸汽气流托举中（不耗燃料）';
      } else {
        const sp = ATMO_SPECS[d.oxygenStatus], crit = o2Low && sp[2] !== undefined;
        atmoBadge.className = `atmo-badge ${sp[0]}${crit ? ' critical' : ''}`;
        atmoBadge.textContent = crit ? sp[2]! : sp[1];
      }
    }

    const inSpace = d.mode === 'SPACE';
    const gCenti = !inSpace && d.gravityG !== null ? Math.max(1, Math.round(d.gravityG * 100)) : -1;
    if (gCenti !== lastGrav) {
      lastGrav = gCenti;
      gravityBadge.style.display = gCenti < 0 ? 'none' : 'inline-flex';
      if (gCenti >= 0) {
        gravityBadge.textContent = `${(gCenti * 0.01).toFixed(2)}G`;
        gravityBadge.className = `gravity-badge ${gCenti <= 45 ? 'low' : gCenti <= 80 ? 'light' : gCenti <= 115 ? 'norm' : 'high'}`;
      }
    }
    const dl = !inSpace && d.depthLayer >= 2 ? d.depthLayer : 0;
    if (dl !== lastDepth) {
      lastDepth = dl;
      depthBadge.style.display = dl < 2 ? 'none' : 'inline-flex';
      if (dl >= 2) { depthBadge.textContent = `L${dl}`; depthBadge.className = `depth-badge l${dl}`; depthBadge.title = DEPTH_TITLES[dl] ?? ''; }
    }

    const sz = inSpace ? -1 : Math.max(0, Math.min(4, Math.round(d.sliceZ ?? 2)));
    const inOk = !inSpace && sz < 4 && Boolean(d.sliceInClear);
    const outOk = !inSpace && sz > 0 && Boolean(d.sliceOutClear);
    const sliceKey = `${sz}|${inOk ? 1 : 0}|${outOk ? 1 : 0}`;
    if (sliceKey !== lastSliceKey) {
      lastSliceKey = sliceKey;
      sliceIndicator.style.display = sz < 0 ? 'none' : 'inline-flex';
      if (sz >= 0) {
        sliceTag.textContent = `Z${sz}`;
        for (let i = 0; i < 5; i++) {
          const dot = sliceDots[i];
          const isAct = i === sz;
          const isPass = (i === sz + 1 && inOk) || (i === sz - 1 && outOk);
          const isAdjBlocked = (i === sz + 1 && !inOk) || (i === sz - 1 && !outOk);
          dot.className = isAct ? 'slice-dot active' : isPass ? 'slice-dot passable' : isAdjBlocked ? 'slice-dot blocked' : 'slice-dot';
        }
        sliceArrows.textContent = inOk && outOk ? '▲▼' : inOk ? '▲' : outOk ? '▼' : '·';
        sliceArrows.className = `slice-arrows${inOk || outOk ? ' open' : ''}`;
      }
    }

    if (d.oxygen >= 35 || (!inSpace && (d.oxygenStatus === 'surface' || d.oxygenStatus === 'vent'))) {
      if (activeToastCat === 'oxygen-warning') clearToast();
    }

    const fPct = Math.max(0, Math.min(100, Math.round(d.fuel))), fLow = fPct < 20, fBoost = !inSpace && d.thermalBoostSec > 0;
    if (fPct !== lastFuel) { lastFuel = fPct; fuel.fill.style.transform = `scaleX(${(fPct * 0.01).toFixed(3)})`; fuel.val.textContent = `${fPct}%`; }
    if (fLow !== lastFuelLow) { lastFuelLow = fLow; fuel.fill.classList.toggle('low', fLow); }
    if (fBoost !== lastFuelBoost) { lastFuelBoost = fBoost; fuel.fill.classList.toggle('boosted', fBoost); }

    if (inSpace !== lastInSpace) { lastInSpace = inSpace; sand.row.style.display = gunPill.style.display = inSpace ? 'none' : 'flex'; }
    if (d.sand !== lastSand || d.maxSand !== lastMaxSand) {
      lastSand = d.sand; lastMaxSand = d.maxSand;
      sand.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, d.sand / Math.max(1, d.maxSand))).toFixed(3)})`;
      sand.val.textContent = `${d.sand}`;
    }
    if (d.gunMode !== lastGunMode) {
      lastGunMode = d.gunMode;
      gunPill.className = d.gunMode === 'vacuum' ? 'gun-mode-pill' : 'gun-mode-pill spray';
      gunPillText.textContent = d.gunMode === 'vacuum' ? '采样枪：吸沙 / 融冰' : '采样枪：喷射沙粒';
    }
    if (d.audioMuted !== lastMuted) {
      lastMuted = d.audioMuted;
      muteBtn.textContent = d.audioMuted ? '🔇' : '🔊';
      muteBtn.classList.toggle('muted', d.audioMuted);
      muteBtn.title = d.audioMuted ? '音效已静音（[M] 开启）' : '音效已开启（[M] 静音）';
    }

    const tbSec = !inSpace && d.thermalBoostSec > 0 ? Math.ceil(d.thermalBoostSec) : 0;
    const ocKind = inSpace && d.spaceOverclockSec > 0 ? 'space' : !inSpace && d.coreOverchargeSec > 0 ? 'core' : tbSec > 0 ? 'thermal' : 'none';
    const ocSec = ocKind === 'space' ? Math.ceil(d.spaceOverclockSec) : ocKind === 'core' ? Math.ceil(d.coreOverchargeSec) : 0;
    const ocTier = ocKind === 'space' ? (ocSec <= 4 ? 'tier-crit' : '') : ocKind === 'core' ? (d.coreOverchargeSec <= 5 ? 'tier-crit' : d.coreOverchargeSec <= 15 ? 'tier-warn' : 'tier-high') : '';
    const ocKey = `${ocKind}|${ocSec}|${tbSec}|${ocTier}|${isPortrait ? 1 : 0}`;
    if (ocKey !== lastOcKey) {
      lastOcKey = ocKey;
      if (ocKind === 'none') { overchargeBadge.className = 'overcharge-badge'; overchargeBadge.textContent = ''; }
      else if (ocKind === 'thermal') {
        overchargeBadge.className = 'overcharge-badge visible thermal';
        overchargeBadge.textContent = isPortrait ? `🔥 ${tbSec}s` : `🔥 增压 ${tbSec}s`;
        overchargeBadge.title = `地热增压态（喷气+25% · 移速+8% · 回充2×，剩余 ${tbSec}s）`;
      } else {
        overchargeBadge.className = `overcharge-badge visible${ocKind === 'space' ? ' space' : ''}${ocTier ? ` ${ocTier}` : ''}`;
        if (ocKind === 'core' && tbSec > 0) {
          overchargeBadge.textContent = isPortrait ? `⚡${ocSec} 🔥${tbSec}` : `⚡ 过载 ${ocSec}s · 🔥${tbSec}s`;
          overchargeBadge.title = `星核过载 ${ocSec}s + 地热增压 ${tbSec}s`;
        } else {
          overchargeBadge.textContent = isPortrait ? `⚡ ${ocSec}s` : ocKind === 'space' ? `⚡ 太空超频 ${ocSec}s` : `⚡ 星核过载 ${ocSec}s`;
          overchargeBadge.title = ocKind === 'space' ? `太空超频推进中（推力 +35%，剩余 ${ocSec}s）` : `星核过载充能态（照明r=36 · 喷气+25% · 油耗-35% · 可破封星核秘库，剩余 ${ocSec}s）`;
        }
      }
    }

    const sealMask = d.coreSealMask, showUp = sealMask > 0, showRel = d.loopPhase === 'ACTIVE' && d.showRelics;
    if (showUp !== lastUpVis) { lastUpVis = showUp; upgradeBar.classList.toggle('visible', showUp); }
    if (d.goldenResonance !== lastGolden) { lastGolden = d.goldenResonance; upgradeBar.classList.toggle('golden-resonant', d.goldenResonance); }
    if (sealMask !== lastUpMask) {
      const prev = lastUpMask; lastUpMask = sealMask;
      SEAL_HUD_SLOTS.forEach((u, i) => {
        const owned = (sealMask & u.bit) !== 0, sl = upgradeSlots[i];
        sl.classList.toggle('owned', owned);
        if (prev >= 0 && owned && !(prev & u.bit)) { sl.classList.remove('pop'); void sl.offsetWidth; sl.classList.add('pop'); }
        sl.title = owned ? `${u.icon} ${u.name}（永久解锁 · ${u.effect}）` : `${u.icon} ${u.name}（未解锁 · ${u.origin}）`;
      });
    }
    const actUp = d.upgradeActiveMask & sealMask;
    if (actUp !== lastUpAct) { lastUpAct = actUp; SEAL_HUD_SLOTS.forEach((u, i) => upgradeSlots[i].classList.toggle('firing', (actUp & u.bit) !== 0)); }
    if (showRel !== lastRelicVis) { lastRelicVis = showRel; relicBar.classList.toggle('visible', showRel); }
    if ((showUp || showRel) !== lastStripVis) { lastStripVis = showUp || showRel; badgeStrip.classList.toggle('visible', lastStripVis); }
    if (d.relicMask !== lastRelicMask) {
      lastRelicMask = d.relicMask;
      RELIC_LIST.forEach((r, i) => {
        const owned = (d.relicMask & r.bit) !== 0;
        relicSlots[i].classList.toggle('owned', owned);
        relicSlots[i].title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '已持有' : '未获取'}）`;
      });
    }

    const detached = d.loopPhase === 'ACTIVE' && d.anchorDetached;
    if (detached !== lastDetached) { lastDetached = detached; timerEl.classList.toggle('anchor-detached', detached); }
    const pIconKey = !inSpace && d.planetId ? PLANET_PROP_ICONS[d.planetId] : '';
    if (pIconKey !== lastPlanetIconId) {
      lastPlanetIconId = pIconKey;
      if (pIconKey) {
        planetMiniIcon.src = assets.getPropIconUrl(pIconKey as PropIconId);
        planetMiniIcon.style.display = 'inline-block';
      } else {
        planetMiniIcon.style.display = 'none';
      }
    }

    const loc = inSpace ? '太阳系太空层' : d.planetSubStatus ? `${d.planetName} · ${d.planetSubStatus}` : d.oxygenStatus === 'underground' || d.oxygenStatus === 'vent' ? `${d.planetName}地下` : `${d.planetName}地表`;
    const tCls = d.loopPhase === 'PRELUDE' ? 'timer-main prelude' : `timer-main${d.loopCritical ? ' critical' : detached ? ' detached' : ''}`;
    const tMain = d.loopPhase === 'PRELUDE' ? '✦ 时间静止 · 新手引导' : `⏳ ${d.loopRemainingText}`;
    const tSub = d.loopPhase === 'PRELUDE' ? `循环 #${d.loopCount} · 探索东侧村庄观测站` : detached ? `⚠ 回溯场已断开 · ${loc}` : `循环 #${d.loopCount} · ${loc}`;
    if (tCls !== lastTimerCls) { lastTimerCls = tCls; timerMain.className = tCls; }
    if (tMain !== lastTimerMain) { lastTimerMain = tMain; timerMain.textContent = tMain; }
    if (tSub !== lastTimerSub) { lastTimerSub = tSub; timerSub.textContent = tSub; }

    const tlAct = d.loopPhase === 'ACTIVE', scrubbable = tlAct && inSpace; scrubEnabled = scrubbable;
    const isScrub = scrubbable && d.orreryScrubSec !== null;
    const tlMask = (tlAct ? 1 : 0) | (d.timelineHourglass ? 2 : 0) | (d.timelineComet ? 4 : 0) | (d.loopCritical ? 8 : 0) | (scrubbable ? 16 : 0) | (isScrub ? 32 : 0) | (d.timelineHollow ? 64 : 0) | (d.timelineDebris ? 128 : 0);
    if (tlMask !== lastTlMask) {
      lastTlMask = tlMask;
      timelineEl.classList.toggle('visible', tlAct);
      timelineEl.classList.toggle('has-hourglass', d.timelineHourglass);
      timelineEl.classList.toggle('has-comet', d.timelineComet);
      timelineEl.classList.toggle('has-hollow', d.timelineHollow);
      timelineEl.classList.toggle('has-debris', d.timelineDebris);
      timelineEl.classList.toggle('critical', d.loopCritical);
      timelineEl.classList.toggle('scrubbable', scrubbable);
      timelineEl.classList.toggle('scrubbing', isScrub);
      timelineEl.title = scrubbable ? '点击或拖动推演 0:00–3:30 星象轨道' : '';
    }
    const scR = isScrub && d.orreryScrubSec !== null ? Math.round(d.orreryScrubSec) : -1;
    if (scR !== lastScrub) {
      lastScrub = scR;
      if (scR >= 0) {
        timelineScrubRail.style.transform = `translate3d(${((scR / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%,0,0)`;
        timelineEl.dataset.scrubSec = String(scR);
        scrubPill.textContent = `✦ 星象推演 T+${Math.floor(scR / 60)}:${String(scR % 60).padStart(2, '0')} · ↺ 复位实时`;
        scrubPill.classList.add('visible');
      } else { delete timelineEl.dataset.scrubSec; scrubPill.classList.remove('visible'); }
    }
    const step = tlAct ? Math.round(Math.max(0, Math.min(1, d.loopProgress)) * 420) : 0;
    if (step !== lastTlStep) {
      lastTlStep = step; const frac = step / 420;
      timelineFill.style.transform = `scaleX(${frac.toFixed(4)})`;
      timelineNeedleRail.style.transform = `translate3d(${(frac * 100).toFixed(2)}%,0,0)`;
    }

    const tel = inSpace ? d.spaceTelemetry : null;
    if (tel !== lastSpaceTel || d.spaceMatching !== lastSpaceMatch) {
      lastSpaceTel = tel; lastSpaceMatch = d.spaceMatching;
      spaceTelemetryEl.textContent = tel ?? '';
      spaceTelemetryEl.classList.toggle('visible', Boolean(tel));
      spaceTelemetryEl.classList.toggle('matching', Boolean(tel) && d.spaceMatching);
    }
    if (d.hasUnreadLog !== lastUnread) { lastUnread = d.hasUnreadLog; unreadDot.classList.toggle('visible', d.hasUnreadLog); }
    modalVisible = Boolean(d.modalOpen); syncPromptVis();
    if (d.interactPrompt !== lastPrompt) {
      lastPrompt = d.interactPrompt;
      if (d.interactPrompt) { interactPromptEl.textContent = `[E] ${d.interactPrompt}`; interactPromptEl.classList.add('visible'); }
      else interactPromptEl.classList.remove('visible');
    }
    if (d.secondaryPrompt !== lastSecPrompt) {
      lastSecPrompt = d.secondaryPrompt;
      if (d.secondaryPrompt) { secondaryPromptEl.textContent = `[C] ${d.secondaryPrompt}`; secondaryPromptEl.classList.add('visible'); }
      else secondaryPromptEl.classList.remove('visible');
    }
    const ftueNow = !modalVisible && !dialogueVisible && !inSpace && d.ftueHint ? d.ftueHint : null;
    if (ftueNow !== lastFtueHint) {
      lastFtueHint = ftueNow;
      if (ftueNow) { ftueText.textContent = ftueNow; ftuePill.classList.add('visible'); }
      else ftuePill.classList.remove('visible');
    }

    const footer = inSpace
      ? 'WASD 惯性推进 · 左键点击天体/[T] 锁定 · Shift/Space/V 匹配速度 · E 着陆/扫描 · M 静音 · Tab 日志'
      : 'A/D 横移 · W/S 纵深切面 · Space 跳跃/喷气 · 左键吸沙/融冰 · 右键喷沙 · Q 切换 · B 信标 · E 交互 · M 静音 · Tab 日志';
    if (footer !== lastFooter) { lastFooter = footer; controlsFooter.textContent = footer; }

    const b = d.beacon, bKey = `${b.mode}|${b.state ?? ''}|${b.statusText ?? ''}|${b.remoteLabel ?? ''}|${b.alert ? 1 : 0}`;
    if (bKey !== lastBeaconKey) {
      lastBeaconKey = bKey;
      const live = b.mode === 'live', rem = b.mode === 'remote';
      periBox.classList.toggle('visible', live); periBox.classList.toggle('alert', live && Boolean(b.alert));
      if (live) {
        periTag.textContent = b.state === 'buried' ? 'BURIED' : b.state === 'floating' ? 'FLOAT' : 'LIVE';
        periLed.className = `beacon-led${b.state === 'buried' || b.alert ? ' alert' : ''}`;
        periStatus.textContent = b.statusText ?? '信号稳定';
      }
      remotePill.classList.toggle('visible', rem); remotePill.classList.toggle('alert', rem && Boolean(b.alert));
      if (rem && b.remoteLabel) remotePill.textContent = b.remoteLabel;
    }
  }

  function showToast(msg: string, cat: ToastCategory = 'default'): void {
    activeToastCat = cat; toastEl.textContent = msg; toastEl.classList.add('visible');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(clearToast, 3600);
  }
  function clearToast(): void {
    activeToastCat = null; toastEl.classList.remove('visible');
    if (toastTimer !== null) { window.clearTimeout(toastTimer); toastTimer = null; }
  }
  function selectDialogueChoice(i: number): boolean {
    if (!dialogueVisible || i < 0 || i >= activeChoices.length) return false;
    choiceButtons.forEach((b, k) => b.classList.toggle('active', k === i));
    const ch = activeChoices[i];
    if (ch.emotion) applyPortraitEmotion(activeSpeaker, ch.emotion);
    ch.action();
    return true;
  }
  function showDialogue(payload: DialoguePayload, autoHideMs = 8500, onManual?: () => void): void {
    activeSpeaker = payload.speaker;
    dialogueSpeaker.textContent = payload.speaker; dialogueText.textContent = payload.text;
    applyPortraitEmotion(payload.speaker, payload.emotion ?? 'neutral');
    subtitleBar.classList.remove('visible');

    activeChoices = payload.choices?.length ? payload.choices : []; choiceButtons = [];
    const hasCh = activeChoices.length > 0;
    if (hasCh) {
      const frag = document.createDocumentFragment();
      activeChoices.forEach((ch, i) => {
        const btn = mk('button', `dialogue-choice-btn${ch.tone && ch.tone !== 'default' ? ` tone-${ch.tone}` : ''}`);
        btn.append(mk('span', 'dialogue-choice-key', i < 4 ? String(i + 1) : 'Esc'), mk('span', 'dialogue-choice-label', ch.label));
        onStopClick(btn, () => selectDialogueChoice(i));
        choiceButtons.push(btn); frag.append(btn);
      });
      dialogueChoices.replaceChildren(frag);
    } else dialogueChoices.replaceChildren();
    dialogueHint.textContent = hasCh ? '1–4 快捷 · Esc 关闭' : '点击关闭';
    dialogueBox.classList.toggle('has-choices', hasCh);
    dialogueVisible = true; onManualDismiss = onManual ?? null;
    dialogueBox.classList.add('visible'); syncPromptVis();
    if (dialogueTimer !== null) { window.clearTimeout(dialogueTimer); dialogueTimer = null; }
    if (!hasCh && autoHideMs > 0) dialogueTimer = window.setTimeout(() => hideDialogue(false), autoHideMs);
  }
  function hideDialogue(manual = false): void {
    const was = dialogueVisible; dialogueVisible = false; activeChoices = []; choiceButtons = []; activeSpeaker = '';
    dialogueChoices.replaceChildren(); dialogueBox.classList.remove('visible', 'has-choices', 'has-portrait'); syncPromptVis();
    if (dialogueTimer !== null) { window.clearTimeout(dialogueTimer); dialogueTimer = null; }
    const fn = onManualDismiss; onManualDismiss = null;
    if (manual && was && fn) fn();
  }
  function syncPromptVis(): void {
    const sup = dialogueVisible || modalVisible;
    if (sup !== lastPromptSup) { lastPromptSup = sup; promptStack.classList.toggle('hidden-by-overlay', sup); }
  }

  return {
    get isChoiceDialogueOpen() { return dialogueVisible && activeChoices.length > 0; },
    getPeriscopeBuffer: () => ({ buf32: periBuf32, flush: () => periCtx.putImageData(periImg, 0, 0) }),
    setPortraitLayout,
    updateMicroTelemetry,
    update,
    showToast,
    clearToast,
    clearOxygenWarningToast: () => { if (activeToastCat === 'oxygen-warning') clearToast(); },
    showSubtitle,
    setSubtitleEnabled,
    selectDialogueChoice,
    updateDialogueText: (t: string, emotion?: EllaEmotion) => {
      dialogueText.textContent = t;
      if (emotion) applyPortraitEmotion(activeSpeaker, emotion);
    },
    showDialogue,
    hideDialogue,
  };
}
export type HudUI = ReturnType<typeof createHudUI>;
