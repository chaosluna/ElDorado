import {
  DialogueChoice,
  DialoguePayload,
  GameMode,
  GunMode,
  OxygenStatus,
  RELIC_LIST,
  TIMELINE_WINDOWS,
  UPGRADE_LIST,
} from '../core/types';
import { BEACON_VIEW_H, BEACON_VIEW_W, ScoutBeaconState } from '../entities/scoutBeacon';
import { TelemetryTone } from '../planet/planetWorld';

export interface MicroTelemetryUIState {
  text: string;
  tone: TelemetryTone;
  clientX: number;
  clientY: number;
  fading: boolean;
  isTouch: boolean;
}

export interface HudBeaconState {
  mode: 'hidden' | 'live' | 'remote';
  state?: ScoutBeaconState;
  statusText?: string;
  remoteLabel?: string;
  alert?: boolean;
}

export type ToastCategory = 'default' | 'oxygen-warning';

export interface HudUpdateData {
  mode: GameMode;
  planetName: string;
  planetSubStatus: string | null;
  oxygen: number;
  oxygenStatus: OxygenStatus;
  inSteamUpdraft: boolean;
  inAntigravity: boolean;
  inCoreBoost: boolean;
  gravityG: number | null;
  depthLayer: number;
  fuel: number;
  sand: number;
  maxSand: number;
  gunMode: GunMode;
  audioMuted: boolean;
  loopPhase: 'PRELUDE' | 'ACTIVE';
  loopProgress: number;
  loopRemainingText: string;
  loopCritical: boolean;
  loopCount: number;
  timelineHourglass: boolean;
  timelineComet: boolean;
  timelineHollow: boolean;
  timelineDebris: boolean;
  orreryScrubSec: number | null;
  hasUnreadLog: boolean;
  interactPrompt: string | null;
  secondaryPrompt: string | null;
  modalOpen?: boolean;
  spaceTelemetry: string | null;
  spaceMatching: boolean;
  beacon: HudBeaconState;
  relicMask: number;
  showRelics: boolean;
  anchorDetached: boolean;
  coreOverchargeSec: number;
  spaceOverclockSec: number;
  thermalBoostSec: number;
  goldenResonance: boolean;
  upgradeMask: number;
  upgradeActiveMask: number;
}

const DEPTH_LAYER_TITLES: readonly string[] = [
  '',
  'L1 地表',
  'L2 浅层遗迹',
  'L3 深地断层',
  'L4 高压深窟',
  'L5 地核穿通腔',
];

const ATMO_SPECS: Record<OxygenStatus, readonly [string, string, string?]> = {
  surface: ['surface', '地表大气 · 自动供氧'],
  vent: ['vent', '✦ 补氧区 · 快速补氧中'],
  underground: ['draining', '地下洞穴 · 耗氧中', '⚠ 低氧！寻找晶簇或返回地表'],
  vacuum: ['draining', '无大气外星 · 耗氧中', '⚠ 无大气低氧！靠近飞船或晶簇'],
  water: ['draining', '水下屏息 · 耗氧中', '⚠ 水下缺氧！快浮出水面'],
  space: ['space', '太空船舱 · 维生耗氧', '⚠ 船舱氧气不足！请着陆补氧'],
};

export function mkEl<K extends 'div' | 'span' | 'button'>(
  tag: K,
  cls: string,
  text?: string,
  title?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  if (title) el.title = title;
  return el;
}

export function createHudUI(
  container: HTMLElement,
  callbacks: {
    onToggleGunMode: () => void;
    onToggleMute: () => void;
    onOpenLog: () => void;
    onResetLoop: () => void;
    onInteractClick: () => void;
    onSecondaryClick: () => void;
    onRecallBeacon: () => void;
    onScrubTimeline: (sec: number | null) => void;
  }
) {
  const upgradeSlots: HTMLButtonElement[] = [];
  const relicSlots: HTMLButtonElement[] = [];

  let toastTimer: number | null = null;
  let activeToastCategory: ToastCategory | null = null;
  let dialogueTimer: number | null = null;
  let dialogueVisible = false;
  let activeChoices: DialogueChoice[] = [];
  let choiceButtons: HTMLButtonElement[] = [];
  let modalVisible = false;
  let lastPromptSuppressed: boolean | null = null;
  let onDialogueManualDismiss: (() => void) | null = null;

  // Value cache for dirty-checking (eliminates 60Hz DOM thrashing)
  let lastO2Pct = -1;
  let lastO2Low: boolean | null = null;
  let lastAtmoStatus: OxygenStatus | null = null;
  let lastAtmoLow: boolean | null = null;
  let lastAtmoSteam: boolean | null = null;
  let lastAtmoAntigrav: boolean | null = null;
  let lastAtmoCoreBoost: boolean | null = null;
  let lastGravityCenti = -2;
  let lastDepthLayer = -1;
  let lastFuelPct = -1;
  let lastFuelLow: boolean | null = null;
  let lastFuelBoosted: boolean | null = null;
  let lastInSpace: boolean | null = null;
  let lastSand = -1;
  let lastMaxSand = -1;
  let lastGunMode: GunMode | null = null;
  let lastAudioMuted: boolean | null = null;
  let lastTimerClass = '';
  let lastTimerMain = '';
  let lastTimerSub = '';
  let lastTimelineMask = -1;
  let lastTimelineStep = -1;
  let lastScrubRounded = -2;
  let scrubEnabled = false;
  let scrubDraggingMouse = false;
  let scrubTouchId: number | null = null;
  let scrubTrackRect: { left: number; width: number } | null = null;
  let lastUnreadLog: boolean | null = null;
  let lastInteractPrompt: string | null | undefined = undefined;
  let lastSecondaryPrompt: string | null | undefined = undefined;
  let lastControlsFooter = '';
  let lastSpaceTelemetry: string | null | undefined = undefined;
  let lastSpaceMatching: boolean | null = null;
  let lastBeaconMode: HudBeaconState['mode'] | '' = '';
  let lastBeaconState: ScoutBeaconState | undefined = undefined;
  let lastBeaconStatus: string | undefined = undefined;
  let lastBeaconRemote: string | undefined = undefined;
  let lastBeaconAlert: boolean | undefined = undefined;
  let lastMicroKey = '';
  let lastMicroPos = '';
  let lastRelicMask = -1;
  let lastRelicVisible: boolean | null = null;
  let lastUpgradeMask = -1;
  let lastUpgradeActiveMask = -1;
  let lastUpgradeVisible: boolean | null = null;
  let lastGoldenResonance: boolean | null = null;
  let lastBadgeStripVisible: boolean | null = null;
  let lastOverchargeKey = '';
  let lastAnchorDetached: boolean | null = null;
  let isPortrait = false;
  let lastPortraitLayout: boolean | null = null;
  let vpTopCss = 0;
  let vpBottomCss = 0;

  const mk = mkEl;
  const top = mk('div', 'hud-top');
  const gaugesEl = mk('div', 'hud-gauges');
  const portraitBarsRow = mk('div', 'hud-portrait-bars');
  const portraitMetaRow = mk('div', 'hud-portrait-meta');

  const o2 = createGaugeRow('O₂', 'o2');
  const o2Row = o2.row;
  const o2Fill = o2.fill;
  const o2Val = o2.val;

  const atmoRow = mk('div', 'hud-atmo-row');
  const atmoBadge = mk('div', 'atmo-badge surface', '地表大气 · 自动供氧');
  const gravityBadge = mk('span', 'gravity-badge norm', '1.00G', '当前有效重力（随深入地心衰减）');
  const depthBadge = mk('span', 'depth-badge');
  depthBadge.style.display = 'none';
  atmoRow.append(atmoBadge, gravityBadge, depthBadge);

  const overchargeBadge = mk('div', 'overcharge-badge', '', '星核过载 / 太空超频充能倒计时');

  const fuel = createGaugeRow('燃料', 'fuel');
  const fuelRow = fuel.row;
  const fuelFill = fuel.fill;
  const fuelVal = fuel.val;

  const sand = createGaugeRow('沙仓', 'sand');
  const sandRow = sand.row;
  const sandFill = sand.fill;
  const sandVal = sand.val;

  const gunPill = mk('button', 'gun-mode-pill');
  const gunPillText = mk('span', '', '采样枪：吸沙 / 融冰');
  gunPill.append(gunPillText, mk('span', '', '[Q]'));
  gunPill.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onToggleGunMode();
  });

  const badgeStrip = mk('div', 'hud-badge-strip');
  const upgradeBar = mk('div', 'upgrade-bar');
  for (let i = 0; i < UPGRADE_LIST.length; i++) {
    const u = UPGRADE_LIST[i];
    const slot = mk('button', `upgrade-slot ${u.cls}`, u.icon, `${u.icon} ${u.name}（${u.origin} · 未解锁）`);
    slot.addEventListener('animationend', () => slot.classList.remove('pop'));
    slot.addEventListener('click', (e) => {
      e.stopPropagation();
      const owned = (lastUpgradeMask & u.bit) !== 0;
      showToast(
        owned ? `${u.icon} ${u.name}（永久强化）：${u.effect}` : `${u.icon} ${u.name}（未解锁 · 需星核过载破封秘库）`
      );
    });
    upgradeSlots.push(slot);
    upgradeBar.append(slot);
  }

  const relicBar = mk('div', 'relic-bar');
  for (let i = 0; i < RELIC_LIST.length; i++) {
    const r = RELIC_LIST[i];
    const slot = mk('button', `relic-slot ${r.cls}`, r.icon, `${r.icon} ${r.name}（${r.origin} · 未获取）`);
    slot.addEventListener('click', (e) => {
      e.stopPropagation();
      showToast(`${r.icon} ${r.name}（${r.origin} · ${(lastRelicMask & r.bit) ? '本轮已持有' : '本轮未获取'}）`);
    });
    relicSlots.push(slot);
    relicBar.append(slot);
  }

  badgeStrip.append(upgradeBar, relicBar);
  gaugesEl.append(o2.row, atmoRow, overchargeBadge, fuel.row, sand.row, gunPill, badgeStrip);

  const centerColEl = mk('div', 'hud-center-col');

  const timerEl = mk('div', 'hud-timer');
  const timerMain = mk('div', 'timer-main prelude');

  const pct = (sec: number) => `${((sec / TIMELINE_WINDOWS.durationSec) * 100).toFixed(3)}%`;
  const timelineEl = mk('div', 'hud-timeline');
  timelineEl.setAttribute('aria-label', '210秒天体时间轴');
  const timelineTrack = mk('div', 'tl-track');
  const timelineFill = mk('div', 'tl-fill gpu-fill');

  const tlComet = mk('div', 'tl-seg tl-comet', undefined, '1:05–2:05 冰彗星近星融冰窗口');
  tlComet.style.left = pct(TIMELINE_WINDOWS.cometMeltStartSec);
  tlComet.style.width = pct(TIMELINE_WINDOWS.cometMeltEndSec - TIMELINE_WINDOWS.cometMeltStartSec);

  const tlDanger = mk('div', 'tl-seg tl-danger', undefined, '3:00–3:30 红巨星警戒区');
  tlDanger.style.left = pct(TIMELINE_WINDOWS.redGiantStartSec);
  tlDanger.style.width = pct(TIMELINE_WINDOWS.durationSec - TIMELINE_WINDOWS.redGiantStartSec);

  const tlHgMid = mk('div', 'tl-mark tl-hg-mid', undefined, '0:55 沙漏星中窗 · 沙坡可登高');
  tlHgMid.style.left = pct(TIMELINE_WINDOWS.hourglassMidSec);
  const tlHgLate = mk('div', 'tl-mark tl-hg-late', undefined, '1:55 沙漏星晚窗 · 漏斗塔显露');
  tlHgLate.style.left = pct(TIMELINE_WINDOWS.hourglassLateSec);
  const tlHollow = mk('div', 'tl-mark tl-hollow', undefined, '1:45 碎空星悬桥崩塌 · 圣殿裂隙敞开');
  tlHollow.style.left = pct(TIMELINE_WINDOWS.hollowBridgeCollapseSec);
  const tlDebris = mk('div', 'tl-mark tl-debris', undefined, '1:52 外环白洞漂流残骸现身 · 可对接');
  tlDebris.style.left = pct(TIMELINE_WINDOWS.hollowDebrisOpenSec);

  const timelineNeedleRail = mk('div', 'tl-needle-rail');
  const timelineNeedle = mk('div', 'tl-needle');
  timelineNeedleRail.append(timelineNeedle);
  const timelineScrubRail = mk('div', 'tl-scrub-rail');
  const timelineScrubNeedle = mk('div', 'tl-scrub-needle');
  timelineScrubRail.append(timelineScrubNeedle);
  timelineTrack.append(
    timelineFill,
    tlComet,
    tlDanger,
    tlHgMid,
    tlHgLate,
    tlHollow,
    tlDebris,
    timelineNeedleRail,
    timelineScrubRail
  );
  timelineEl.append(mk('span', 'tl-end', '0:00'), timelineTrack, mk('span', 'tl-end', '3:30'));

  const scrubPill = mk('button', 'tl-scrub-pill', undefined, '点击退出星象推演，恢复实时循环时刻');
  const resetScrub = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    callbacks.onScrubTimeline(null);
  };
  scrubPill.addEventListener('click', resetScrub);
  scrubPill.addEventListener('touchstart', resetScrub, { passive: false });
  scrubPill.addEventListener('pointerdown', (e) => e.stopPropagation());

  bindTimelineScrub(callbacks.onScrubTimeline);

  const timerSub = mk('div', 'timer-sub');
  timerEl.append(timerMain, timelineEl, scrubPill, timerSub);

  const spaceTelemetryEl = mk('div', 'space-telemetry');
  centerColEl.append(timerEl, spaceTelemetryEl);

  const actions = mk('div', 'hud-actions');
  const muteBtn = mk('button', 'hud-btn icon-btn', '🔊', '切换音效静音 / 开启');
  muteBtn.setAttribute('aria-label', '切换音效静音');
  muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onToggleMute();
  });

  const logBtn = mk('button', 'hud-btn');
  const unreadDot = mk('span', 'unread-dot');
  logBtn.append(mk('span', '', '日志'), unreadDot);
  logBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onOpenLog();
  });

  const resetBtn = mk('button', 'hud-btn', '重置', '立即结束当前循环并回到篝火');
  resetBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onResetLoop();
  });

  actions.append(muteBtn, logBtn, resetBtn);

  const rightCol = mk('div', 'hud-right-col');
  const periBox = mk('div', 'beacon-periscope');
  periBox.innerHTML =
    `<div class="beacon-peri-head"><span class="beacon-peri-title"><span class="beacon-led"></span><span class="beacon-tag">LIVE</span></span><button type="button" class="beacon-recall-btn">[B] 收回</button></div>` +
    `<canvas class="beacon-canvas" width="${BEACON_VIEW_W}" height="${BEACON_VIEW_H}"></canvas><div class="beacon-status"></div>`;
  const periLed = periBox.querySelector('.beacon-led') as HTMLSpanElement;
  const periTag = periBox.querySelector('.beacon-tag') as HTMLSpanElement;
  const periStatus = periBox.querySelector('.beacon-status') as HTMLDivElement;
  periBox.querySelector('.beacon-recall-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onRecallBeacon();
  });
  const pCanvas = periBox.querySelector('.beacon-canvas') as HTMLCanvasElement;
  const periCtx = pCanvas.getContext('2d', { alpha: false })!;
  periCtx.imageSmoothingEnabled = false;
  const periImg = periCtx.createImageData(BEACON_VIEW_W, BEACON_VIEW_H);
  const periBuf32 = new Uint32Array(periImg.data.buffer);

  const remotePill = mk('button', 'beacon-remote-pill');
  remotePill.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onRecallBeacon();
  });

  rightCol.append(actions, periBox, remotePill);
  top.append(gaugesEl, centerColEl, rightCol);

  const microPill = mk('div', 'micro-telemetry-pill');
  const toastEl = mk('div', 'toast-banner');

  const dialogueBox = mk('div', 'dialogue-box');
  const speakerBar = mk('div', 'dialogue-speaker');
  const dialogueSpeaker = mk('span', '');
  const dialogueHint = mk('span', 'dialogue-hint', '点击关闭');
  speakerBar.append(dialogueSpeaker, dialogueHint);
  const dialogueText = mk('div', 'dialogue-text');
  const dialogueChoices = mk('div', 'dialogue-choices');
  dialogueBox.append(speakerBar, dialogueText, dialogueChoices);
  dialogueBox.addEventListener('click', () => {
    if (activeChoices.length === 0) {
      hideDialogue(true);
    }
  });

  const promptStack = mk('div', 'prompt-stack');
  const interactPromptEl = mk('button', 'interact-prompt');
  interactPromptEl.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onInteractClick();
  });

  const secondaryPromptEl = mk('button', 'interact-prompt secondary');
  secondaryPromptEl.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onSecondaryClick();
  });

  promptStack.append(interactPromptEl, secondaryPromptEl);
  const controlsFooter = mk('div', 'controls-footer');

  container.append(
    top,
    microPill,
    toastEl,
    dialogueBox,
    promptStack,
    controlsFooter
  );

  function getPeriscopeBuffer(): { buf32: Uint32Array; flush: () => void } {
    return { buf32: periBuf32, flush: () => periCtx.putImageData(periImg, 0, 0) };
  }

  function setPortraitLayout(portrait: boolean, topCss: number, botCss: number): void {
    isPortrait = portrait;
    vpTopCss = topCss;
    vpBottomCss = botCss;
    lastMicroPos = '';
    scrubTrackRect = null;

    if (lastPortraitLayout === portrait) return;
    lastPortraitLayout = portrait;
    lastOverchargeKey = '';

    if (portrait) {
      portraitBarsRow.replaceChildren(o2Row, fuelRow, sandRow);
      portraitMetaRow.replaceChildren(
        atmoBadge,
        gravityBadge,
        depthBadge,
        overchargeBadge,
        timelineEl,
        upgradeBar,
        relicBar
      );
      gaugesEl.replaceChildren(portraitBarsRow, portraitMetaRow, gunPill);
      timerEl.replaceChildren(timerMain, timerSub);
      centerColEl.replaceChildren(timerEl, spaceTelemetryEl, scrubPill);
    } else {
      atmoRow.replaceChildren(atmoBadge, gravityBadge, depthBadge);
      badgeStrip.replaceChildren(upgradeBar, relicBar);
      gaugesEl.replaceChildren(
        o2Row,
        atmoRow,
        overchargeBadge,
        fuelRow,
        sandRow,
        gunPill,
        badgeStrip
      );
      timerEl.replaceChildren(timerMain, timelineEl, scrubPill, timerSub);
      centerColEl.replaceChildren(timerEl, spaceTelemetryEl);
    }
  }

  /**
   * Strict dirty-checked floating micro-telemetry label anchored ~14px above crosshair/mouse
   * with viewport edge & bottom touch-zone anti-clipping.
   */
  function updateMicroTelemetry(s: MicroTelemetryUIState | null): void {
    if (!s) {
      if (lastMicroKey) {
        lastMicroKey = '';
        microPill.className = 'micro-telemetry-pill';
      }
      return;
    }

    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const padX = Math.min(vw * 0.42, Math.min(130, Math.max(58, s.text.length * 5.6 + 16)) + 8);
    const minY = isPortrait
      ? Math.max(40, vpTopCss + 26)
      : vh <= 460
        ? 52
        : 70;
    const maxY = isPortrait
      ? Math.max(minY + 12, vpBottomCss - 8)
      : Math.max(minY + 12, vh - (s.isTouch ? 134 : 46));
    const tx = Math.round(Math.max(padX, Math.min(vw - padX, s.clientX)));
    const ty = Math.round(Math.max(minY, Math.min(maxY, s.clientY - 14)));

    const key = `${s.tone}|${s.fading ? 1 : 0}|${s.text}`;
    if (key !== lastMicroKey) {
      lastMicroKey = key;
      microPill.className = `micro-telemetry-pill visible tone-${s.tone}${s.fading ? ' fading' : ''}`;
      microPill.textContent = s.text;
    }
    const pos = `${tx},${ty}`;
    if (pos !== lastMicroPos) {
      lastMicroPos = pos;
      microPill.style.transform = `translate3d(${tx}px,${ty}px,0) translate(-50%,-100%)`;
    }
  }

  function update(data: HudUpdateData): void {
    const o2Pct = Math.max(0, Math.min(100, Math.round(data.oxygen)));
    if (o2Pct !== lastO2Pct) {
      lastO2Pct = o2Pct;
      o2Fill.style.transform = `scaleX(${(o2Pct * 0.01).toFixed(3)})`;
      o2Val.textContent = `${o2Pct}%`;
    }
    const o2Low = o2Pct < 28;
    if (o2Low !== lastO2Low) {
      lastO2Low = o2Low;
      o2Fill.classList.toggle('low', o2Low);
    }

    if (
      data.oxygenStatus !== lastAtmoStatus ||
      o2Low !== lastAtmoLow ||
      data.inSteamUpdraft !== lastAtmoSteam ||
      data.inAntigravity !== lastAtmoAntigrav ||
      data.inCoreBoost !== lastAtmoCoreBoost
    ) {
      lastAtmoStatus = data.oxygenStatus;
      lastAtmoLow = o2Low;
      lastAtmoSteam = data.inSteamUpdraft;
      lastAtmoAntigrav = data.inAntigravity;
      lastAtmoCoreBoost = data.inCoreBoost;
      applyAtmoBadge(
        data.oxygenStatus,
        o2Low,
        data.inSteamUpdraft,
        data.inAntigravity,
        data.inCoreBoost
      );
    }

    const inSpace = data.mode === 'SPACE';
    const gravCenti =
      !inSpace && data.gravityG !== null ? Math.max(1, Math.round(data.gravityG * 100)) : -1;
    if (gravCenti !== lastGravityCenti) {
      lastGravityCenti = gravCenti;
      if (gravCenti < 0) {
        gravityBadge.style.display = 'none';
      } else {
        gravityBadge.style.display = 'inline-flex';
        gravityBadge.textContent = `${(gravCenti * 0.01).toFixed(2)}G`;
        gravityBadge.className =
          gravCenti <= 45
            ? 'gravity-badge low'
            : gravCenti <= 80
              ? 'gravity-badge light'
              : gravCenti <= 115
                ? 'gravity-badge norm'
                : 'gravity-badge high';
      }
    }

    const depthLayer = !inSpace && data.depthLayer >= 2 ? data.depthLayer : 0;
    if (depthLayer !== lastDepthLayer) {
      lastDepthLayer = depthLayer;
      if (depthLayer < 2) {
        depthBadge.style.display = 'none';
      } else {
        depthBadge.style.display = 'inline-flex';
        depthBadge.textContent = `L${depthLayer}`;
        depthBadge.className = `depth-badge l${depthLayer}`;
        depthBadge.title = DEPTH_LAYER_TITLES[depthLayer] ?? '';
      }
    }

    const safeO2Now =
      (data.mode === 'PLANET' &&
        (data.oxygenStatus === 'surface' || data.oxygenStatus === 'vent' || data.oxygen >= 35)) ||
      (data.mode === 'SPACE' && data.oxygen >= 35);
    if (safeO2Now) {
      clearOxygenWarningToast();
    }

    const fuelPct = Math.max(0, Math.min(100, Math.round(data.fuel)));
    if (fuelPct !== lastFuelPct) {
      lastFuelPct = fuelPct;
      fuelFill.style.transform = `scaleX(${(fuelPct * 0.01).toFixed(3)})`;
      fuelVal.textContent = `${fuelPct}%`;
    }
    const fuelLow = fuelPct < 20;
    if (fuelLow !== lastFuelLow) {
      lastFuelLow = fuelLow;
      fuelFill.classList.toggle('low', fuelLow);
    }
    const fuelBoosted = !inSpace && data.thermalBoostSec > 0;
    if (fuelBoosted !== lastFuelBoosted) {
      lastFuelBoosted = fuelBoosted;
      fuelFill.classList.toggle('boosted', fuelBoosted);
    }

    if (inSpace !== lastInSpace) {
      lastInSpace = inSpace;
      sandRow.style.display = inSpace ? 'none' : 'flex';
      gunPill.style.display = inSpace ? 'none' : 'flex';
    }

    if (data.sand !== lastSand || data.maxSand !== lastMaxSand) {
      lastSand = data.sand;
      lastMaxSand = data.maxSand;
      const sandRatio = Math.max(0, Math.min(1, data.sand / Math.max(1, data.maxSand)));
      sandFill.style.transform = `scaleX(${sandRatio.toFixed(3)})`;
      sandVal.textContent = `${data.sand}`;
    }

    if (data.gunMode !== lastGunMode) {
      lastGunMode = data.gunMode;
      if (data.gunMode === 'vacuum') {
        gunPill.className = 'gun-mode-pill';
        gunPillText.textContent = '采样枪：吸沙 / 融冰';
      } else {
        gunPill.className = 'gun-mode-pill spray';
        gunPillText.textContent = '采样枪：喷射沙粒';
      }
    }

    if (data.audioMuted !== lastAudioMuted) {
      lastAudioMuted = data.audioMuted;
      muteBtn.textContent = data.audioMuted ? '🔇' : '🔊';
      muteBtn.classList.toggle('muted', data.audioMuted);
      muteBtn.title = data.audioMuted ? '音效已静音（点击开启）' : '音效已开启（点击静音）';
    }

    const tbSec = !inSpace && data.thermalBoostSec > 0 ? Math.ceil(data.thermalBoostSec) : 0;
    const ocKind =
      inSpace && data.spaceOverclockSec > 0
        ? 'space'
        : !inSpace && data.coreOverchargeSec > 0
          ? 'core'
          : tbSec > 0
            ? 'thermal'
            : 'none';
    const ocSec =
      ocKind === 'space'
        ? Math.ceil(data.spaceOverclockSec)
        : ocKind === 'core'
          ? Math.ceil(data.coreOverchargeSec)
          : 0;
    const ocTier =
      ocKind === 'space'
        ? ocSec <= 4
          ? 'tier-crit'
          : ''
        : ocKind === 'core'
          ? data.coreOverchargeSec <= 5
            ? 'tier-crit'
            : data.coreOverchargeSec <= 15
              ? 'tier-warn'
              : 'tier-high'
          : '';
    const ocKey = `${ocKind}|${ocSec}|${tbSec}|${ocTier}|${isPortrait ? 1 : 0}`;
    if (ocKey !== lastOverchargeKey) {
      lastOverchargeKey = ocKey;
      if (ocKind === 'none') {
        overchargeBadge.className = 'overcharge-badge';
        overchargeBadge.textContent = '';
      } else if (ocKind === 'thermal') {
        overchargeBadge.className = 'overcharge-badge visible thermal';
        overchargeBadge.textContent = isPortrait ? `🔥 ${tbSec}s` : `🔥 增压 ${tbSec}s`;
        overchargeBadge.title = `地热增压态（喷气+25% · 移速+8% · 回充2×，剩余 ${tbSec}s）`;
      } else {
        overchargeBadge.className = `overcharge-badge visible${ocKind === 'space' ? ' space' : ''}${ocTier ? ` ${ocTier}` : ''}`;
        if (ocKind === 'core' && tbSec > 0) {
          overchargeBadge.textContent = isPortrait
            ? `⚡${ocSec} 🔥${tbSec}`
            : `⚡ 过载 ${ocSec}s · 🔥${tbSec}s`;
          overchargeBadge.title = `星核过载 ${ocSec}s + 地热增压 ${tbSec}s`;
        } else {
          overchargeBadge.textContent = isPortrait
            ? `⚡ ${ocSec}s`
            : ocKind === 'space'
              ? `⚡ 太空超频 ${ocSec}s`
              : `⚡ 星核过载 ${ocSec}s`;
          overchargeBadge.title =
            ocKind === 'space'
              ? `太空超频推进中（推力 +35%，剩余 ${ocSec}s）`
              : `星核过载充能态（照明r=36 · 喷气+25% · 油耗-35% · 可破封星核秘库，剩余 ${ocSec}s）`;
        }
      }
    }

    const showUpgrades = data.upgradeMask > 0;
    if (showUpgrades !== lastUpgradeVisible) {
      lastUpgradeVisible = showUpgrades;
      upgradeBar.classList.toggle('visible', showUpgrades);
    }
    if (data.goldenResonance !== lastGoldenResonance) {
      lastGoldenResonance = data.goldenResonance;
      upgradeBar.classList.toggle('golden-resonant', data.goldenResonance);
    }
    if (data.upgradeMask !== lastUpgradeMask) {
      const prevMask = lastUpgradeMask;
      lastUpgradeMask = data.upgradeMask;
      for (let i = 0; i < UPGRADE_LIST.length; i++) {
        const u = UPGRADE_LIST[i];
        const owned = (data.upgradeMask & u.bit) !== 0;
        const slot = upgradeSlots[i];
        slot.classList.toggle('owned', owned);
        if (prevMask >= 0 && owned && (prevMask & u.bit) === 0) {
          slot.classList.remove('pop');
          void slot.offsetWidth;
          slot.classList.add('pop');
        }
        slot.title = owned ? `${u.icon} ${u.name}（永久强化 · ${u.effect}）` : `${u.icon} ${u.name}（未解锁）`;
      }
    }
    const activeUpMask = data.upgradeActiveMask & data.upgradeMask;
    if (activeUpMask !== lastUpgradeActiveMask) {
      lastUpgradeActiveMask = activeUpMask;
      for (let i = 0; i < UPGRADE_LIST.length; i++) {
        upgradeSlots[i].classList.toggle('firing', (activeUpMask & UPGRADE_LIST[i].bit) !== 0);
      }
    }

    const showRelics = data.loopPhase === 'ACTIVE' && data.showRelics;
    if (showRelics !== lastRelicVisible) {
      lastRelicVisible = showRelics;
      relicBar.classList.toggle('visible', showRelics);
    }
    const showBadgeStrip = showUpgrades || showRelics;
    if (showBadgeStrip !== lastBadgeStripVisible) {
      lastBadgeStripVisible = showBadgeStrip;
      badgeStrip.classList.toggle('visible', showBadgeStrip);
    }
    if (data.relicMask !== lastRelicMask) {
      lastRelicMask = data.relicMask;
      for (let i = 0; i < RELIC_LIST.length; i++) {
        const r = RELIC_LIST[i];
        const owned = (data.relicMask & r.bit) !== 0;
        const slot = relicSlots[i];
        slot.classList.toggle('owned', owned);
        slot.title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '已持有' : '未获取'}）`;
      }
    }

    const detached = data.loopPhase === 'ACTIVE' && data.anchorDetached;
    if (detached !== lastAnchorDetached) {
      lastAnchorDetached = detached;
      timerEl.classList.toggle('anchor-detached', detached);
    }

    let tClass: string;
    let tMain: string;
    let tSub: string;
    if (data.loopPhase === 'PRELUDE') {
      tClass = 'timer-main prelude';
      tMain = '✦ 时间静止 · 新手引导';
      tSub = `循环 #${data.loopCount} · 探索东侧村庄观测站`;
    } else {
      tClass = `timer-main${data.loopCritical ? ' critical' : detached ? ' detached' : ''}`;
      tMain = `⏳ ${data.loopRemainingText}`;
      const locText = inSpace
        ? '太阳系太空层'
        : data.planetSubStatus
          ? `${data.planetName} · ${data.planetSubStatus}`
          : data.oxygenStatus === 'underground' || data.oxygenStatus === 'vent'
            ? `${data.planetName}地下`
            : `${data.planetName}地表`;
      tSub = detached ? `⚠ 回溯场已断开 · ${locText}` : `循环 #${data.loopCount} · ${locText}`;
    }

    if (tClass !== lastTimerClass) {
      lastTimerClass = tClass;
      timerMain.className = tClass;
    }
    if (tMain !== lastTimerMain) {
      lastTimerMain = tMain;
      timerMain.textContent = tMain;
    }
    if (tSub !== lastTimerSub) {
      lastTimerSub = tSub;
      timerSub.textContent = tSub;
    }

    const timelineActive = data.loopPhase === 'ACTIVE';
    const scrubbable = timelineActive && inSpace;
    scrubEnabled = scrubbable;
    const isScrubbing = scrubbable && data.orreryScrubSec !== null;
    const timelineMask =
      (timelineActive ? 1 : 0) |
      (data.timelineHourglass ? 2 : 0) |
      (data.timelineComet ? 4 : 0) |
      (data.loopCritical ? 8 : 0) |
      (scrubbable ? 16 : 0) |
      (isScrubbing ? 32 : 0) |
      (data.timelineHollow ? 64 : 0) |
      (data.timelineDebris ? 128 : 0);
    if (timelineMask !== lastTimelineMask) {
      lastTimelineMask = timelineMask;
      timelineEl.classList.toggle('visible', timelineActive);
      timelineEl.classList.toggle('has-hourglass', data.timelineHourglass);
      timelineEl.classList.toggle('has-comet', data.timelineComet);
      timelineEl.classList.toggle('has-hollow', data.timelineHollow);
      timelineEl.classList.toggle('has-debris', data.timelineDebris);
      timelineEl.classList.toggle('critical', data.loopCritical);
      timelineEl.classList.toggle('scrubbable', scrubbable);
      timelineEl.classList.toggle('scrubbing', isScrubbing);
      timelineEl.title = scrubbable ? '点击或拖动推演 0:00–3:30 星象轨道' : '';
    }
    const scrubRounded = isScrubbing && data.orreryScrubSec !== null ? Math.round(data.orreryScrubSec) : -1;
    if (scrubRounded !== lastScrubRounded) {
      lastScrubRounded = scrubRounded;
      if (scrubRounded >= 0) {
        const sp = `${((scrubRounded / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%`;
        timelineScrubRail.style.transform = `translate3d(${sp}, 0, 0)`;
        timelineEl.dataset.scrubSec = String(scrubRounded);
        const mm = Math.floor(scrubRounded / 60);
        const ss = String(scrubRounded % 60).padStart(2, '0');
        scrubPill.textContent = `✦ 星象推演 T+${mm}:${ss} · ↺ 复位实时`;
        scrubPill.classList.add('visible');
      } else {
        delete timelineEl.dataset.scrubSec;
        scrubPill.classList.remove('visible');
      }
    }
    if (timelineActive) {
      const clampedP = Math.max(0, Math.min(1, data.loopProgress));
      // Quantize to 0.5s ticks (~0.24% steps across 210s) & drive strictly via GPU transform (zero Layout reflow!)
      const step = Math.round(clampedP * 420);
      if (step !== lastTimelineStep) {
        lastTimelineStep = step;
        const frac = step / 420;
        timelineFill.style.transform = `scaleX(${frac.toFixed(4)})`;
        timelineNeedleRail.style.transform = `translate3d(${(frac * 100).toFixed(2)}%, 0, 0)`;
      }
    } else if (lastTimelineStep !== 0) {
      lastTimelineStep = 0;
      timelineFill.style.transform = 'scaleX(0)';
      timelineNeedleRail.style.transform = 'translate3d(0%, 0, 0)';
    }

    const telemetry = inSpace ? data.spaceTelemetry : null;
    if (telemetry !== lastSpaceTelemetry || data.spaceMatching !== lastSpaceMatching) {
      lastSpaceTelemetry = telemetry;
      lastSpaceMatching = data.spaceMatching;
      if (telemetry) {
        spaceTelemetryEl.textContent = telemetry;
        spaceTelemetryEl.classList.add('visible');
        spaceTelemetryEl.classList.toggle('matching', data.spaceMatching);
      } else {
        spaceTelemetryEl.classList.remove('visible', 'matching');
      }
    }

    if (data.hasUnreadLog !== lastUnreadLog) {
      lastUnreadLog = data.hasUnreadLog;
      unreadDot.classList.toggle('visible', data.hasUnreadLog);
    }

    modalVisible = Boolean(data.modalOpen);
    syncPromptVisibility();

    if (data.interactPrompt !== lastInteractPrompt) {
      lastInteractPrompt = data.interactPrompt;
      if (data.interactPrompt) {
        interactPromptEl.textContent = `[E] ${data.interactPrompt}`;
        interactPromptEl.classList.add('visible');
      } else {
        interactPromptEl.classList.remove('visible');
      }
    }

    if (data.secondaryPrompt !== lastSecondaryPrompt) {
      lastSecondaryPrompt = data.secondaryPrompt;
      if (data.secondaryPrompt) {
        secondaryPromptEl.textContent = `[C] ${data.secondaryPrompt}`;
        secondaryPromptEl.classList.add('visible');
      } else {
        secondaryPromptEl.classList.remove('visible');
      }
    }

    const footerText = inSpace
      ? 'WASD 惯性推进 · 左键点击天体/[T] 锁定目标 · Shift/Space/V 匹配相对速度 · E 着陆/扫描 · Tab 日志'
      : 'A/D 移动 · W/Space 跳跃/喷气 · 左键吸沙/融冰 · 右键喷沙 · Q 切换 · B 探测信标 · E 交互 · C 打盹 · Tab 日志';
    if (footerText !== lastControlsFooter) {
      lastControlsFooter = footerText;
      controlsFooter.textContent = footerText;
    }

    // Scout Beacon Periscope / Remote Pill (strictly field-dirty-checked -> zero per-frame string allocs)
    const b = data.beacon;
    if (
      b.mode !== lastBeaconMode ||
      b.state !== lastBeaconState ||
      b.statusText !== lastBeaconStatus ||
      b.remoteLabel !== lastBeaconRemote ||
      b.alert !== lastBeaconAlert
    ) {
      lastBeaconMode = b.mode;
      lastBeaconState = b.state;
      lastBeaconStatus = b.statusText;
      lastBeaconRemote = b.remoteLabel;
      lastBeaconAlert = b.alert;
      const live = b.mode === 'live';
      const rem = b.mode === 'remote';
      periBox.classList.toggle('visible', live);
      periBox.classList.toggle('alert', live && Boolean(b.alert));
      if (live) {
        periTag.textContent = b.state === 'buried' ? 'BURIED' : b.state === 'floating' ? 'FLOAT' : 'LIVE';
        periLed.className = `beacon-led${b.state === 'buried' || b.alert ? ' alert' : ''}`;
        periStatus.textContent = b.statusText ?? '信号稳定';
      }
      remotePill.classList.toggle('visible', rem);
      remotePill.classList.toggle('alert', rem && Boolean(b.alert));
      if (rem && b.remoteLabel) remotePill.textContent = b.remoteLabel;
    }
  }

  function applyAtmoBadge(
    status: OxygenStatus,
    isLow: boolean,
    inSteam: boolean,
    inAntigrav: boolean,
    inCoreBoost: boolean
  ): void {
    if ((inCoreBoost || inAntigrav || inSteam) && !isLow) {
      atmoBadge.className = inCoreBoost
        ? 'atmo-badge core-boost'
        : inAntigrav
          ? 'atmo-badge antigrav'
          : 'atmo-badge steam';
      atmoBadge.textContent = inCoreBoost
        ? '↑ 地心反推升流护航'
        : inAntigrav
          ? '↑ 奇点反重力升流（不耗燃料）'
          : '↑ 蒸汽气流托举中（不耗燃料）';
      return;
    }
    const spec = ATMO_SPECS[status];
    const crit = isLow && spec[2] !== undefined;
    atmoBadge.className = `atmo-badge ${spec[0]}${crit ? ' critical' : ''}`;
    atmoBadge.textContent = crit ? spec[2]! : spec[1];
  }

  function showToast(msg: string, category: ToastCategory = 'default'): void {
    activeToastCategory = category;
    toastEl.textContent = msg;
    toastEl.classList.add('visible');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      clearToast();
    }, 3600);
  }

  function clearToast(): void {
    activeToastCategory = null;
    toastEl.classList.remove('visible');
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function clearOxygenWarningToast(): void {
    if (activeToastCategory === 'oxygen-warning') {
      clearToast();
    }
  }

  function isChoiceDialogueOpen(): boolean {
    return dialogueVisible && activeChoices.length > 0;
  }

  function selectDialogueChoice(index: number): boolean {
    if (!isChoiceDialogueOpen() || index < 0 || index >= activeChoices.length) {
      return false;
    }
    const choice = activeChoices[index];
    for (let i = 0; i < choiceButtons.length; i++) {
      choiceButtons[i].classList.toggle('active', i === index);
    }
    choice.action();
    return true;
  }

  function updateDialogueText(text: string): void {
    dialogueText.textContent = text;
  }

  function showDialogue(
    payload: DialoguePayload,
    autoHideMs = 8500,
    onManualDismiss?: () => void
  ): void {
    dialogueSpeaker.textContent = payload.speaker;
    dialogueText.textContent = payload.text;
    const choices = payload.choices && payload.choices.length > 0 ? payload.choices : [];
    activeChoices = choices;
    choiceButtons = [];
    const hasChoices = choices.length > 0;

    if (hasChoices) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < choices.length; i++) {
        const ch = choices[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `dialogue-choice-btn${ch.tone && ch.tone !== 'default' ? ` tone-${ch.tone}` : ''}`;
        const keyBadge = document.createElement('span');
        keyBadge.className = 'dialogue-choice-key';
        keyBadge.textContent = i < 4 ? String(i + 1) : 'Esc';
        const lbl = document.createElement('span');
        lbl.className = 'dialogue-choice-label';
        lbl.textContent = ch.label;
        btn.append(keyBadge, lbl);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectDialogueChoice(i);
        });
        choiceButtons.push(btn);
        frag.append(btn);
      }
      dialogueChoices.replaceChildren(frag);
    } else {
      dialogueChoices.replaceChildren();
    }

    dialogueHint.textContent = hasChoices ? '1–4 快捷 · Esc 关闭' : '点击关闭';
    dialogueBox.classList.toggle('has-choices', hasChoices);
    dialogueVisible = true;
    onDialogueManualDismiss = onManualDismiss ?? null;
    dialogueBox.classList.add('visible');
    syncPromptVisibility();
    if (dialogueTimer !== null) {
      window.clearTimeout(dialogueTimer);
      dialogueTimer = null;
    }
    if (!hasChoices && autoHideMs > 0) {
      dialogueTimer = window.setTimeout(() => {
        hideDialogue(false);
      }, autoHideMs);
    }
  }

  function hideDialogue(manual = false): void {
    const wasVisible = dialogueVisible;
    dialogueVisible = false;
    activeChoices = [];
    choiceButtons = [];
    dialogueChoices.replaceChildren();
    dialogueBox.classList.remove('visible', 'has-choices');
    syncPromptVisibility();
    if (dialogueTimer !== null) {
      window.clearTimeout(dialogueTimer);
      dialogueTimer = null;
    }
    const cb = onDialogueManualDismiss;
    onDialogueManualDismiss = null;
    if (manual && wasVisible && cb) {
      cb();
    }
  }

  function syncPromptVisibility(): void {
    const suppressed = dialogueVisible || modalVisible;
    if (suppressed !== lastPromptSuppressed) {
      lastPromptSuppressed = suppressed;
      promptStack.classList.toggle('hidden-by-overlay', suppressed);
    }
  }

  function bindTimelineScrub(onScrub: (sec: number | null) => void): void {
    const measureTrack = () => {
      const r = timelineTrack.getBoundingClientRect();
      scrubTrackRect = r.width > 1 ? { left: r.left, width: r.width } : null;
    };
    const scrubAtClientX = (clientX: number) => {
      if (!scrubTrackRect) measureTrack();
      const rect = scrubTrackRect;
      if (!rect || rect.width <= 1) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onScrub(Math.round(ratio * TIMELINE_WINDOWS.durationSec));
    };

    timelineEl.addEventListener('pointerdown', (e) => {
      if (!scrubEnabled) return;
      e.stopPropagation();
    });
    timelineEl.addEventListener('pointermove', (e) => {
      if (!scrubEnabled) return;
      if (scrubDraggingMouse || scrubTouchId !== null) e.stopPropagation();
    });

    timelineEl.addEventListener('mousedown', (e) => {
      if (!scrubEnabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      scrubDraggingMouse = true;
      measureTrack();
      scrubAtClientX(e.clientX);
    });
    window.addEventListener('mousemove', (e) => {
      if (!scrubDraggingMouse) return;
      if (!scrubEnabled) {
        scrubDraggingMouse = false;
        scrubTrackRect = null;
        return;
      }
      e.preventDefault();
      scrubAtClientX(e.clientX);
    });
    window.addEventListener('mouseup', () => {
      scrubDraggingMouse = false;
      scrubTrackRect = null;
    });

    timelineEl.addEventListener(
      'touchstart',
      (e) => {
        if (!scrubEnabled) return;
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        if (!t) return;
        scrubTouchId = t.identifier;
        measureTrack();
        scrubAtClientX(t.clientX);
      },
      { passive: false }
    );
    timelineEl.addEventListener(
      'touchmove',
      (e) => {
        if (scrubTouchId === null) return;
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === scrubTouchId) {
            scrubAtClientX(t.clientX);
            break;
          }
        }
      },
      { passive: false }
    );
    const endScrubTouch = (e: TouchEvent) => {
      if (scrubTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === scrubTouchId) {
          scrubTouchId = null;
          scrubTrackRect = null;
          e.stopPropagation();
          break;
        }
      }
    };
    timelineEl.addEventListener('touchend', endScrubTouch, { passive: true });
    timelineEl.addEventListener('touchcancel', endScrubTouch, { passive: true });
    window.addEventListener('touchend', endScrubTouch, { passive: true });
    window.addEventListener('touchcancel', endScrubTouch, { passive: true });
  }

  function createGaugeRow(label: string, fillClass: string) {
    const row = mkEl('div', 'gauge-row');
    const track = mkEl('div', 'gauge-track');
    const fill = mkEl('div', `gauge-fill ${fillClass}`);
    track.append(fill);
    const val = mkEl('span', 'gauge-val', '100%');
    row.append(mkEl('span', 'gauge-label', label), track, val);
    return { row, fill, val };
  }

  return {
    get isChoiceDialogueOpen() { return isChoiceDialogueOpen(); },
    getPeriscopeBuffer,
    setPortraitLayout,
    updateMicroTelemetry,
    update,
    showToast,
    clearToast,
    clearOxygenWarningToast,
    selectDialogueChoice,
    updateDialogueText,
    showDialogue,
    hideDialogue,
  };
}
export type HudUI = ReturnType<typeof createHudUI>;
