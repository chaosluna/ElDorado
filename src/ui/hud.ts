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
  upgradeMask: number;
}

const ATMO_SPECS: Record<OxygenStatus, readonly [string, string, string?]> = {
  surface: ['surface', '地表大气 · 自动供氧'],
  vent: ['vent', '✦ 补氧区 · 快速补氧中'],
  underground: ['draining', '地下洞穴 · 耗氧中', '⚠ 低氧！寻找晶簇或返回地表'],
  vacuum: ['draining', '无大气外星 · 耗氧中', '⚠ 无大气低氧！靠近飞船或晶簇'],
  water: ['draining', '水下屏息 · 耗氧中', '⚠ 水下缺氧！快浮出水面'],
  space: ['space', '太空船舱 · 维生耗氧', '⚠ 船舱氧气不足！请着陆补氧'],
};

function mkEl<K extends 'div' | 'span' | 'button'>(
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

export class HudUI {
  private readonly gaugesEl: HTMLDivElement;
  private readonly centerColEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly portraitBarsRow: HTMLDivElement;
  private readonly portraitMetaRow: HTMLDivElement;
  private readonly o2Row: HTMLDivElement;
  private readonly o2Fill: HTMLDivElement;
  private readonly o2Val: HTMLSpanElement;
  private readonly atmoRow: HTMLDivElement;
  private readonly atmoBadge: HTMLDivElement;
  private readonly gravityBadge: HTMLSpanElement;
  private readonly overchargeBadge: HTMLDivElement;
  private readonly fuelRow: HTMLDivElement;
  private readonly fuelFill: HTMLDivElement;
  private readonly fuelVal: HTMLSpanElement;
  private readonly sandRow: HTMLDivElement;
  private readonly sandFill: HTMLDivElement;
  private readonly sandVal: HTMLSpanElement;
  private readonly gunPill: HTMLButtonElement;
  private readonly gunPillText: HTMLSpanElement;
  private readonly badgeStrip: HTMLDivElement;
  private readonly upgradeBar: HTMLDivElement;
  private readonly upgradeSlots: HTMLButtonElement[] = [];
  private readonly relicBar: HTMLDivElement;
  private readonly relicSlots: HTMLButtonElement[] = [];
  private readonly timerMain: HTMLDivElement;
  private readonly timelineEl: HTMLDivElement;
  private readonly timelineTrack: HTMLDivElement;
  private readonly timelineFill: HTMLDivElement;
  private readonly timelineNeedleRail: HTMLDivElement;
  private readonly timelineNeedle: HTMLDivElement;
  private readonly timelineScrubRail: HTMLDivElement;
  private readonly timelineScrubNeedle: HTMLDivElement;
  private readonly scrubPill: HTMLButtonElement;
  private readonly timerSub: HTMLDivElement;
  private readonly spaceTelemetryEl: HTMLDivElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly unreadDot: HTMLSpanElement;
  private readonly toastEl: HTMLDivElement;
  private readonly dialogueBox: HTMLDivElement;
  private readonly dialogueSpeaker: HTMLSpanElement;
  private readonly dialogueHint: HTMLSpanElement;
  private readonly dialogueText: HTMLDivElement;
  private readonly dialogueChoices: HTMLDivElement;
  private readonly promptStack: HTMLDivElement;
  private readonly interactPromptEl: HTMLButtonElement;
  private readonly secondaryPromptEl: HTMLButtonElement;
  private readonly controlsFooter: HTMLDivElement;
  private readonly microPill: HTMLDivElement;
  private readonly periBox: HTMLDivElement;
  private readonly periLed: HTMLSpanElement;
  private readonly periTag: HTMLSpanElement;
  private readonly periCtx: CanvasRenderingContext2D;
  private readonly periImg: ImageData;
  private readonly periBuf32: Uint32Array;
  private readonly periStatus: HTMLDivElement;
  private readonly remotePill: HTMLButtonElement;

  private toastTimer: number | null = null;
  private activeToastCategory: ToastCategory | null = null;
  private dialogueTimer: number | null = null;
  private dialogueVisible = false;
  private activeChoices: DialogueChoice[] = [];
  private choiceButtons: HTMLButtonElement[] = [];
  private modalVisible = false;
  private lastPromptSuppressed: boolean | null = null;
  private onDialogueManualDismiss: (() => void) | null = null;

  // Value cache for dirty-checking (eliminates 60Hz DOM thrashing)
  private lastO2Pct = -1;
  private lastO2Low: boolean | null = null;
  private lastAtmoStatus: OxygenStatus | null = null;
  private lastAtmoLow: boolean | null = null;
  private lastAtmoSteam: boolean | null = null;
  private lastAtmoAntigrav: boolean | null = null;
  private lastAtmoCoreBoost: boolean | null = null;
  private lastGravityCenti = -2;
  private lastFuelPct = -1;
  private lastFuelLow: boolean | null = null;
  private lastInSpace: boolean | null = null;
  private lastSand = -1;
  private lastMaxSand = -1;
  private lastGunMode: GunMode | null = null;
  private lastAudioMuted: boolean | null = null;
  private lastTimerClass = '';
  private lastTimerMain = '';
  private lastTimerSub = '';
  private lastTimelineMask = -1;
  private lastTimelineStep = -1;
  private lastScrubRounded = -2;
  private scrubEnabled = false;
  private scrubDraggingMouse = false;
  private scrubTouchId: number | null = null;
  private scrubTrackRect: { left: number; width: number } | null = null;
  private lastUnreadLog: boolean | null = null;
  private lastInteractPrompt: string | null | undefined = undefined;
  private lastSecondaryPrompt: string | null | undefined = undefined;
  private lastControlsFooter = '';
  private lastSpaceTelemetry: string | null | undefined = undefined;
  private lastSpaceMatching: boolean | null = null;
  private lastBeaconMode: HudBeaconState['mode'] | '' = '';
  private lastBeaconState: ScoutBeaconState | undefined = undefined;
  private lastBeaconStatus: string | undefined = undefined;
  private lastBeaconRemote: string | undefined = undefined;
  private lastBeaconAlert: boolean | undefined = undefined;
  private lastMicroKey = '';
  private lastMicroPos = '';
  private lastRelicMask = -1;
  private lastRelicVisible: boolean | null = null;
  private lastUpgradeMask = -1;
  private lastUpgradeVisible: boolean | null = null;
  private lastBadgeStripVisible: boolean | null = null;
  private lastOverchargeKey = '';
  private lastAnchorDetached: boolean | null = null;
  private isPortrait = false;
  private lastPortraitLayout: boolean | null = null;
  private vpTopCss = 0;
  private vpBottomCss = 0;

  constructor(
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
    const mk = mkEl;
    const top = mk('div', 'hud-top');
    const gauges = mk('div', 'hud-gauges');
    this.gaugesEl = gauges;
    this.portraitBarsRow = mk('div', 'hud-portrait-bars');
    this.portraitMetaRow = mk('div', 'hud-portrait-meta');

    const o2 = this.createGaugeRow('O₂', 'o2');
    this.o2Row = o2.row;
    this.o2Fill = o2.fill;
    this.o2Val = o2.val;

    this.atmoRow = mk('div', 'hud-atmo-row');
    this.atmoBadge = mk('div', 'atmo-badge surface', '地表大气 · 自动供氧');
    this.gravityBadge = mk('span', 'gravity-badge norm', '1.00G', '当前有效重力（随深入地心衰减）');
    this.atmoRow.append(this.atmoBadge, this.gravityBadge);

    this.overchargeBadge = mk('div', 'overcharge-badge', '', '星核过载 / 太空超频充能倒计时');

    const fuel = this.createGaugeRow('燃料', 'fuel');
    this.fuelRow = fuel.row;
    this.fuelFill = fuel.fill;
    this.fuelVal = fuel.val;

    const sand = this.createGaugeRow('沙仓', 'sand');
    this.sandRow = sand.row;
    this.sandFill = sand.fill;
    this.sandVal = sand.val;

    this.gunPill = mk('button', 'gun-mode-pill');
    this.gunPillText = mk('span', '', '采样枪：吸沙 / 融冰');
    this.gunPill.append(this.gunPillText, mk('span', '', '[Q]'));
    this.gunPill.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleGunMode();
    });

    this.badgeStrip = mk('div', 'hud-badge-strip');
    this.upgradeBar = mk('div', 'upgrade-bar');
    for (let i = 0; i < UPGRADE_LIST.length; i++) {
      const u = UPGRADE_LIST[i];
      const slot = mk('button', `upgrade-slot ${u.cls}`, u.icon, `${u.icon} ${u.name}（${u.origin} · 未解锁）`);
      slot.addEventListener('click', (e) => {
        e.stopPropagation();
        const owned = (this.lastUpgradeMask & u.bit) !== 0;
        this.showToast(
          owned ? `${u.icon} ${u.name}（永久强化）：${u.effect}` : `${u.icon} ${u.name}（未解锁 · 需星核过载破封秘库）`
        );
      });
      this.upgradeSlots.push(slot);
      this.upgradeBar.append(slot);
    }

    this.relicBar = mk('div', 'relic-bar');
    for (let i = 0; i < RELIC_LIST.length; i++) {
      const r = RELIC_LIST[i];
      const slot = mk('button', `relic-slot ${r.cls}`, r.icon, `${r.icon} ${r.name}（${r.origin} · 未获取）`);
      slot.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showToast(`${r.icon} ${r.name}（${r.origin} · ${(this.lastRelicMask & r.bit) ? '本轮已持有' : '本轮未获取'}）`);
      });
      this.relicSlots.push(slot);
      this.relicBar.append(slot);
    }

    this.badgeStrip.append(this.upgradeBar, this.relicBar);
    gauges.append(o2.row, this.atmoRow, this.overchargeBadge, fuel.row, sand.row, this.gunPill, this.badgeStrip);

    const centerCol = mk('div', 'hud-center-col');
    this.centerColEl = centerCol;

    const timer = mk('div', 'hud-timer');
    this.timerEl = timer;
    this.timerMain = mk('div', 'timer-main prelude');

    const pct = (sec: number) => `${((sec / TIMELINE_WINDOWS.durationSec) * 100).toFixed(3)}%`;
    this.timelineEl = mk('div', 'hud-timeline');
    this.timelineEl.setAttribute('aria-label', '210秒天体时间轴');
    const tlTrack = mk('div', 'tl-track');
    this.timelineTrack = tlTrack;
    this.timelineFill = mk('div', 'tl-fill gpu-fill');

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

    this.timelineNeedleRail = mk('div', 'tl-needle-rail');
    this.timelineNeedle = mk('div', 'tl-needle');
    this.timelineNeedleRail.append(this.timelineNeedle);
    this.timelineScrubRail = mk('div', 'tl-scrub-rail');
    this.timelineScrubNeedle = mk('div', 'tl-scrub-needle');
    this.timelineScrubRail.append(this.timelineScrubNeedle);
    tlTrack.append(
      this.timelineFill,
      tlComet,
      tlDanger,
      tlHgMid,
      tlHgLate,
      tlHollow,
      tlDebris,
      this.timelineNeedleRail,
      this.timelineScrubRail
    );
    this.timelineEl.append(mk('span', 'tl-end', '0:00'), tlTrack, mk('span', 'tl-end', '3:30'));

    this.scrubPill = mk('button', 'tl-scrub-pill', undefined, '点击退出星象推演，恢复实时循环时刻');
    const resetScrub = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onScrubTimeline(null);
    };
    this.scrubPill.addEventListener('click', resetScrub);
    this.scrubPill.addEventListener('touchstart', resetScrub, { passive: false });
    this.scrubPill.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.bindTimelineScrub(callbacks.onScrubTimeline);

    this.timerSub = mk('div', 'timer-sub');
    timer.append(this.timerMain, this.timelineEl, this.scrubPill, this.timerSub);

    this.spaceTelemetryEl = mk('div', 'space-telemetry');
    centerCol.append(timer, this.spaceTelemetryEl);

    const actions = mk('div', 'hud-actions');
    this.muteBtn = mk('button', 'hud-btn icon-btn', '🔊', '切换音效静音 / 开启');
    this.muteBtn.setAttribute('aria-label', '切换音效静音');
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleMute();
    });

    const logBtn = mk('button', 'hud-btn');
    this.unreadDot = mk('span', 'unread-dot');
    logBtn.append(mk('span', '', '日志'), this.unreadDot);
    logBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onOpenLog();
    });

    const resetBtn = mk('button', 'hud-btn', '重置', '立即结束当前循环并回到篝火');
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onResetLoop();
    });

    actions.append(this.muteBtn, logBtn, resetBtn);

    const rightCol = mk('div', 'hud-right-col');
    this.periBox = mk('div', 'beacon-periscope');
    this.periBox.innerHTML =
      `<div class="beacon-peri-head"><span class="beacon-peri-title"><span class="beacon-led"></span><span class="beacon-tag">LIVE</span></span><button type="button" class="beacon-recall-btn">[B] 收回</button></div>` +
      `<canvas class="beacon-canvas" width="${BEACON_VIEW_W}" height="${BEACON_VIEW_H}"></canvas><div class="beacon-status"></div>`;
    this.periLed = this.periBox.querySelector('.beacon-led') as HTMLSpanElement;
    this.periTag = this.periBox.querySelector('.beacon-tag') as HTMLSpanElement;
    this.periStatus = this.periBox.querySelector('.beacon-status') as HTMLDivElement;
    this.periBox.querySelector('.beacon-recall-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRecallBeacon();
    });
    const pCanvas = this.periBox.querySelector('.beacon-canvas') as HTMLCanvasElement;
    const pCtx = pCanvas.getContext('2d', { alpha: false })!;
    pCtx.imageSmoothingEnabled = false;
    this.periCtx = pCtx;
    this.periImg = pCtx.createImageData(BEACON_VIEW_W, BEACON_VIEW_H);
    this.periBuf32 = new Uint32Array(this.periImg.data.buffer);

    this.remotePill = mk('button', 'beacon-remote-pill');
    this.remotePill.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRecallBeacon();
    });

    rightCol.append(actions, this.periBox, this.remotePill);
    top.append(gauges, centerCol, rightCol);

    this.microPill = mk('div', 'micro-telemetry-pill');
    this.toastEl = mk('div', 'toast-banner');

    this.dialogueBox = mk('div', 'dialogue-box');
    const speakerBar = mk('div', 'dialogue-speaker');
    this.dialogueSpeaker = mk('span', '');
    this.dialogueHint = mk('span', 'dialogue-hint', '点击关闭');
    speakerBar.append(this.dialogueSpeaker, this.dialogueHint);
    this.dialogueText = mk('div', 'dialogue-text');
    this.dialogueChoices = mk('div', 'dialogue-choices');
    this.dialogueBox.append(speakerBar, this.dialogueText, this.dialogueChoices);
    this.dialogueBox.addEventListener('click', () => {
      if (this.activeChoices.length === 0) {
        this.hideDialogue(true);
      }
    });

    this.promptStack = mk('div', 'prompt-stack');
    this.interactPromptEl = mk('button', 'interact-prompt');
    this.interactPromptEl.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onInteractClick();
    });

    this.secondaryPromptEl = mk('button', 'interact-prompt secondary');
    this.secondaryPromptEl.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onSecondaryClick();
    });

    this.promptStack.append(this.interactPromptEl, this.secondaryPromptEl);
    this.controlsFooter = mk('div', 'controls-footer');

    container.append(
      top,
      this.microPill,
      this.toastEl,
      this.dialogueBox,
      this.promptStack,
      this.controlsFooter
    );
  }

  public getPeriscopeBuffer(): { buf32: Uint32Array; flush: () => void } {
    return { buf32: this.periBuf32, flush: () => this.periCtx.putImageData(this.periImg, 0, 0) };
  }

  public setPortraitLayout(isPortrait: boolean, vpTopCss: number, vpBottomCss: number): void {
    this.isPortrait = isPortrait;
    this.vpTopCss = vpTopCss;
    this.vpBottomCss = vpBottomCss;
    this.lastMicroPos = '';
    this.scrubTrackRect = null;

    if (this.lastPortraitLayout === isPortrait) return;
    this.lastPortraitLayout = isPortrait;
    this.lastOverchargeKey = '';

    if (isPortrait) {
      this.portraitBarsRow.replaceChildren(this.o2Row, this.fuelRow, this.sandRow);
      this.portraitMetaRow.replaceChildren(
        this.atmoBadge,
        this.gravityBadge,
        this.overchargeBadge,
        this.timelineEl,
        this.upgradeBar,
        this.relicBar
      );
      this.gaugesEl.replaceChildren(this.portraitBarsRow, this.portraitMetaRow, this.gunPill);
      this.timerEl.replaceChildren(this.timerMain, this.timerSub);
      this.centerColEl.replaceChildren(this.timerEl, this.spaceTelemetryEl, this.scrubPill);
    } else {
      this.atmoRow.replaceChildren(this.atmoBadge, this.gravityBadge);
      this.badgeStrip.replaceChildren(this.upgradeBar, this.relicBar);
      this.gaugesEl.replaceChildren(
        this.o2Row,
        this.atmoRow,
        this.overchargeBadge,
        this.fuelRow,
        this.sandRow,
        this.gunPill,
        this.badgeStrip
      );
      this.timerEl.replaceChildren(this.timerMain, this.timelineEl, this.scrubPill, this.timerSub);
      this.centerColEl.replaceChildren(this.timerEl, this.spaceTelemetryEl);
    }
  }

  /**
   * Strict dirty-checked floating micro-telemetry label anchored ~14px above crosshair/mouse
   * with viewport edge & bottom touch-zone anti-clipping.
   */
  public updateMicroTelemetry(s: MicroTelemetryUIState | null): void {
    if (!s) {
      if (this.lastMicroKey) {
        this.lastMicroKey = '';
        this.microPill.className = 'micro-telemetry-pill';
      }
      return;
    }

    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const padX = Math.min(vw * 0.42, Math.min(130, Math.max(58, s.text.length * 5.6 + 16)) + 8);
    const minY = this.isPortrait
      ? Math.max(40, this.vpTopCss + 26)
      : vh <= 460
        ? 52
        : 70;
    const maxY = this.isPortrait
      ? Math.max(minY + 12, this.vpBottomCss - 8)
      : Math.max(minY + 12, vh - (s.isTouch ? 134 : 46));
    const tx = Math.round(Math.max(padX, Math.min(vw - padX, s.clientX)));
    const ty = Math.round(Math.max(minY, Math.min(maxY, s.clientY - 14)));

    const key = `${s.tone}|${s.fading ? 1 : 0}|${s.text}`;
    if (key !== this.lastMicroKey) {
      this.lastMicroKey = key;
      this.microPill.className = `micro-telemetry-pill visible tone-${s.tone}${s.fading ? ' fading' : ''}`;
      this.microPill.textContent = s.text;
    }
    const pos = `${tx},${ty}`;
    if (pos !== this.lastMicroPos) {
      this.lastMicroPos = pos;
      this.microPill.style.transform = `translate3d(${tx}px,${ty}px,0) translate(-50%,-100%)`;
    }
  }

  public update(data: HudUpdateData): void {
    const o2Pct = Math.max(0, Math.min(100, Math.round(data.oxygen)));
    if (o2Pct !== this.lastO2Pct) {
      this.lastO2Pct = o2Pct;
      this.o2Fill.style.transform = `scaleX(${(o2Pct * 0.01).toFixed(3)})`;
      this.o2Val.textContent = `${o2Pct}%`;
    }
    const o2Low = o2Pct < 28;
    if (o2Low !== this.lastO2Low) {
      this.lastO2Low = o2Low;
      this.o2Fill.classList.toggle('low', o2Low);
    }

    if (
      data.oxygenStatus !== this.lastAtmoStatus ||
      o2Low !== this.lastAtmoLow ||
      data.inSteamUpdraft !== this.lastAtmoSteam ||
      data.inAntigravity !== this.lastAtmoAntigrav ||
      data.inCoreBoost !== this.lastAtmoCoreBoost
    ) {
      this.lastAtmoStatus = data.oxygenStatus;
      this.lastAtmoLow = o2Low;
      this.lastAtmoSteam = data.inSteamUpdraft;
      this.lastAtmoAntigrav = data.inAntigravity;
      this.lastAtmoCoreBoost = data.inCoreBoost;
      this.applyAtmoBadge(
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
    if (gravCenti !== this.lastGravityCenti) {
      this.lastGravityCenti = gravCenti;
      if (gravCenti < 0) {
        this.gravityBadge.style.display = 'none';
      } else {
        this.gravityBadge.style.display = 'inline-flex';
        this.gravityBadge.textContent = `${(gravCenti * 0.01).toFixed(2)}G`;
        this.gravityBadge.className =
          gravCenti <= 45
            ? 'gravity-badge low'
            : gravCenti <= 80
              ? 'gravity-badge light'
              : gravCenti <= 115
                ? 'gravity-badge norm'
                : 'gravity-badge high';
      }
    }

    const safeO2Now =
      (data.mode === 'PLANET' &&
        (data.oxygenStatus === 'surface' || data.oxygenStatus === 'vent' || data.oxygen >= 35)) ||
      (data.mode === 'SPACE' && data.oxygen >= 35);
    if (safeO2Now) {
      this.clearOxygenWarningToast();
    }

    const fuelPct = Math.max(0, Math.min(100, Math.round(data.fuel)));
    if (fuelPct !== this.lastFuelPct) {
      this.lastFuelPct = fuelPct;
      this.fuelFill.style.transform = `scaleX(${(fuelPct * 0.01).toFixed(3)})`;
      this.fuelVal.textContent = `${fuelPct}%`;
    }
    const fuelLow = fuelPct < 20;
    if (fuelLow !== this.lastFuelLow) {
      this.lastFuelLow = fuelLow;
      this.fuelFill.classList.toggle('low', fuelLow);
    }

    if (inSpace !== this.lastInSpace) {
      this.lastInSpace = inSpace;
      this.sandRow.style.display = inSpace ? 'none' : 'flex';
      this.gunPill.style.display = inSpace ? 'none' : 'flex';
    }

    if (data.sand !== this.lastSand || data.maxSand !== this.lastMaxSand) {
      this.lastSand = data.sand;
      this.lastMaxSand = data.maxSand;
      const sandRatio = Math.max(0, Math.min(1, data.sand / Math.max(1, data.maxSand)));
      this.sandFill.style.transform = `scaleX(${sandRatio.toFixed(3)})`;
      this.sandVal.textContent = `${data.sand}`;
    }

    if (data.gunMode !== this.lastGunMode) {
      this.lastGunMode = data.gunMode;
      if (data.gunMode === 'vacuum') {
        this.gunPill.className = 'gun-mode-pill';
        this.gunPillText.textContent = '采样枪：吸沙 / 融冰';
      } else {
        this.gunPill.className = 'gun-mode-pill spray';
        this.gunPillText.textContent = '采样枪：喷射沙粒';
      }
    }

    if (data.audioMuted !== this.lastAudioMuted) {
      this.lastAudioMuted = data.audioMuted;
      this.muteBtn.textContent = data.audioMuted ? '🔇' : '🔊';
      this.muteBtn.classList.toggle('muted', data.audioMuted);
      this.muteBtn.title = data.audioMuted ? '音效已静音（点击开启）' : '音效已开启（点击静音）';
    }

    const ocKind =
      inSpace && data.spaceOverclockSec > 0
        ? 'space'
        : !inSpace && data.coreOverchargeSec > 0
          ? 'core'
          : 'none';
    const ocSec =
      ocKind === 'space'
        ? Math.ceil(data.spaceOverclockSec)
        : ocKind === 'core'
          ? Math.ceil(data.coreOverchargeSec)
          : 0;
    const ocUrgent = ocKind === 'space' ? ocSec <= 4 : ocKind === 'core' ? ocSec <= 6 : false;
    const ocKey = `${ocKind}|${ocSec}|${ocUrgent ? 1 : 0}|${this.isPortrait ? 1 : 0}`;
    if (ocKey !== this.lastOverchargeKey) {
      this.lastOverchargeKey = ocKey;
      if (ocKind === 'none') {
        this.overchargeBadge.className = 'overcharge-badge';
        this.overchargeBadge.textContent = '';
      } else {
        this.overchargeBadge.className = `overcharge-badge visible${ocKind === 'space' ? ' space' : ''}${ocUrgent ? ' urgent' : ''}`;
        this.overchargeBadge.textContent = this.isPortrait
          ? `⚡ ${ocSec}s`
          : ocKind === 'space'
            ? `⚡ 太空超频 ${ocSec}s`
            : `⚡ 星核过载 ${ocSec}s`;
        this.overchargeBadge.title =
          ocKind === 'space'
            ? `太空超频推进中（推力 +35%，剩余 ${ocSec}s）`
            : `星核过载充能态（照明r=36 · 喷气+25% · 油耗-35% · 可破封星核秘库，剩余 ${ocSec}s）`;
      }
    }

    const showUpgrades = data.upgradeMask > 0;
    if (showUpgrades !== this.lastUpgradeVisible) {
      this.lastUpgradeVisible = showUpgrades;
      this.upgradeBar.classList.toggle('visible', showUpgrades);
    }
    if (data.upgradeMask !== this.lastUpgradeMask) {
      this.lastUpgradeMask = data.upgradeMask;
      for (let i = 0; i < UPGRADE_LIST.length; i++) {
        const u = UPGRADE_LIST[i];
        const owned = (data.upgradeMask & u.bit) !== 0;
        const slot = this.upgradeSlots[i];
        slot.classList.toggle('owned', owned);
        slot.title = owned ? `${u.icon} ${u.name}（永久强化 · ${u.effect}）` : `${u.icon} ${u.name}（未解锁）`;
      }
    }

    const showRelics = data.loopPhase === 'ACTIVE' && data.showRelics;
    if (showRelics !== this.lastRelicVisible) {
      this.lastRelicVisible = showRelics;
      this.relicBar.classList.toggle('visible', showRelics);
    }
    const showBadgeStrip = showUpgrades || showRelics;
    if (showBadgeStrip !== this.lastBadgeStripVisible) {
      this.lastBadgeStripVisible = showBadgeStrip;
      this.badgeStrip.classList.toggle('visible', showBadgeStrip);
    }
    if (data.relicMask !== this.lastRelicMask) {
      this.lastRelicMask = data.relicMask;
      for (let i = 0; i < RELIC_LIST.length; i++) {
        const r = RELIC_LIST[i];
        const owned = (data.relicMask & r.bit) !== 0;
        const slot = this.relicSlots[i];
        slot.classList.toggle('owned', owned);
        slot.title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '已持有' : '未获取'}）`;
      }
    }

    const detached = data.loopPhase === 'ACTIVE' && data.anchorDetached;
    if (detached !== this.lastAnchorDetached) {
      this.lastAnchorDetached = detached;
      this.timerEl.classList.toggle('anchor-detached', detached);
    }

    let timerClass: string;
    let timerMain: string;
    let timerSub: string;
    if (data.loopPhase === 'PRELUDE') {
      timerClass = 'timer-main prelude';
      timerMain = '✦ 时间静止 · 新手引导';
      timerSub = `循环 #${data.loopCount} · 探索东侧村庄观测站`;
    } else {
      timerClass = `timer-main${data.loopCritical ? ' critical' : detached ? ' detached' : ''}`;
      timerMain = `⏳ ${data.loopRemainingText}`;
      const locText = inSpace
        ? '太阳系太空层'
        : data.planetSubStatus
          ? `${data.planetName} · ${data.planetSubStatus}`
          : data.oxygenStatus === 'underground' || data.oxygenStatus === 'vent'
            ? `${data.planetName}地下`
            : `${data.planetName}地表`;
      timerSub = detached ? `⚠ 回溯场已断开 · ${locText}` : `循环 #${data.loopCount} · ${locText}`;
    }

    if (timerClass !== this.lastTimerClass) {
      this.lastTimerClass = timerClass;
      this.timerMain.className = timerClass;
    }
    if (timerMain !== this.lastTimerMain) {
      this.lastTimerMain = timerMain;
      this.timerMain.textContent = timerMain;
    }
    if (timerSub !== this.lastTimerSub) {
      this.lastTimerSub = timerSub;
      this.timerSub.textContent = timerSub;
    }

    const timelineActive = data.loopPhase === 'ACTIVE';
    const scrubbable = timelineActive && inSpace;
    this.scrubEnabled = scrubbable;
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
    if (timelineMask !== this.lastTimelineMask) {
      this.lastTimelineMask = timelineMask;
      this.timelineEl.classList.toggle('visible', timelineActive);
      this.timelineEl.classList.toggle('has-hourglass', data.timelineHourglass);
      this.timelineEl.classList.toggle('has-comet', data.timelineComet);
      this.timelineEl.classList.toggle('has-hollow', data.timelineHollow);
      this.timelineEl.classList.toggle('has-debris', data.timelineDebris);
      this.timelineEl.classList.toggle('critical', data.loopCritical);
      this.timelineEl.classList.toggle('scrubbable', scrubbable);
      this.timelineEl.classList.toggle('scrubbing', isScrubbing);
      this.timelineEl.title = scrubbable ? '点击或拖动推演 0:00–3:30 星象轨道' : '';
    }
    const scrubRounded = isScrubbing && data.orreryScrubSec !== null ? Math.round(data.orreryScrubSec) : -1;
    if (scrubRounded !== this.lastScrubRounded) {
      this.lastScrubRounded = scrubRounded;
      if (scrubRounded >= 0) {
        const sp = `${((scrubRounded / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%`;
        this.timelineScrubRail.style.transform = `translate3d(${sp}, 0, 0)`;
        this.timelineEl.dataset.scrubSec = String(scrubRounded);
        const mm = Math.floor(scrubRounded / 60);
        const ss = String(scrubRounded % 60).padStart(2, '0');
        this.scrubPill.textContent = `✦ 星象推演 T+${mm}:${ss} · ↺ 复位实时`;
        this.scrubPill.classList.add('visible');
      } else {
        delete this.timelineEl.dataset.scrubSec;
        this.scrubPill.classList.remove('visible');
      }
    }
    if (timelineActive) {
      const clampedP = Math.max(0, Math.min(1, data.loopProgress));
      // Quantize to 0.5s ticks (~0.24% steps across 210s) & drive strictly via GPU transform (zero Layout reflow!)
      const step = Math.round(clampedP * 420);
      if (step !== this.lastTimelineStep) {
        this.lastTimelineStep = step;
        const frac = step / 420;
        this.timelineFill.style.transform = `scaleX(${frac.toFixed(4)})`;
        this.timelineNeedleRail.style.transform = `translate3d(${(frac * 100).toFixed(2)}%, 0, 0)`;
      }
    } else if (this.lastTimelineStep !== 0) {
      this.lastTimelineStep = 0;
      this.timelineFill.style.transform = 'scaleX(0)';
      this.timelineNeedleRail.style.transform = 'translate3d(0%, 0, 0)';
    }

    const telemetry = inSpace ? data.spaceTelemetry : null;
    if (telemetry !== this.lastSpaceTelemetry || data.spaceMatching !== this.lastSpaceMatching) {
      this.lastSpaceTelemetry = telemetry;
      this.lastSpaceMatching = data.spaceMatching;
      if (telemetry) {
        this.spaceTelemetryEl.textContent = telemetry;
        this.spaceTelemetryEl.classList.add('visible');
        this.spaceTelemetryEl.classList.toggle('matching', data.spaceMatching);
      } else {
        this.spaceTelemetryEl.classList.remove('visible', 'matching');
      }
    }

    if (data.hasUnreadLog !== this.lastUnreadLog) {
      this.lastUnreadLog = data.hasUnreadLog;
      this.unreadDot.classList.toggle('visible', data.hasUnreadLog);
    }

    this.modalVisible = Boolean(data.modalOpen);
    this.syncPromptVisibility();

    if (data.interactPrompt !== this.lastInteractPrompt) {
      this.lastInteractPrompt = data.interactPrompt;
      if (data.interactPrompt) {
        this.interactPromptEl.textContent = `[E] ${data.interactPrompt}`;
        this.interactPromptEl.classList.add('visible');
      } else {
        this.interactPromptEl.classList.remove('visible');
      }
    }

    if (data.secondaryPrompt !== this.lastSecondaryPrompt) {
      this.lastSecondaryPrompt = data.secondaryPrompt;
      if (data.secondaryPrompt) {
        this.secondaryPromptEl.textContent = `[C] ${data.secondaryPrompt}`;
        this.secondaryPromptEl.classList.add('visible');
      } else {
        this.secondaryPromptEl.classList.remove('visible');
      }
    }

    const footerText = inSpace
      ? 'WASD 惯性推进 · 左键点击天体/[T] 锁定目标 · Shift/Space/V 匹配相对速度 · E 着陆/扫描 · Tab 日志'
      : 'A/D 移动 · W/Space 跳跃/喷气 · 左键吸沙/融冰 · 右键喷沙 · Q 切换 · B 探测信标 · E 交互 · C 打盹 · Tab 日志';
    if (footerText !== this.lastControlsFooter) {
      this.lastControlsFooter = footerText;
      this.controlsFooter.textContent = footerText;
    }

    // Scout Beacon Periscope / Remote Pill (strictly field-dirty-checked -> zero per-frame string allocs)
    const b = data.beacon;
    if (
      b.mode !== this.lastBeaconMode ||
      b.state !== this.lastBeaconState ||
      b.statusText !== this.lastBeaconStatus ||
      b.remoteLabel !== this.lastBeaconRemote ||
      b.alert !== this.lastBeaconAlert
    ) {
      this.lastBeaconMode = b.mode;
      this.lastBeaconState = b.state;
      this.lastBeaconStatus = b.statusText;
      this.lastBeaconRemote = b.remoteLabel;
      this.lastBeaconAlert = b.alert;
      const live = b.mode === 'live';
      const rem = b.mode === 'remote';
      this.periBox.classList.toggle('visible', live);
      this.periBox.classList.toggle('alert', live && Boolean(b.alert));
      if (live) {
        this.periTag.textContent = b.state === 'buried' ? 'BURIED' : b.state === 'floating' ? 'FLOAT' : 'LIVE';
        this.periLed.className = `beacon-led${b.state === 'buried' || b.alert ? ' alert' : ''}`;
        this.periStatus.textContent = b.statusText ?? '信号稳定';
      }
      this.remotePill.classList.toggle('visible', rem);
      this.remotePill.classList.toggle('alert', rem && Boolean(b.alert));
      if (rem && b.remoteLabel) this.remotePill.textContent = b.remoteLabel;
    }
  }

  private applyAtmoBadge(
    status: OxygenStatus,
    isLow: boolean,
    inSteam: boolean,
    inAntigrav: boolean,
    inCoreBoost: boolean
  ): void {
    if ((inCoreBoost || inAntigrav || inSteam) && !isLow) {
      this.atmoBadge.className = inCoreBoost
        ? 'atmo-badge core-boost'
        : inAntigrav
          ? 'atmo-badge antigrav'
          : 'atmo-badge steam';
      this.atmoBadge.textContent = inCoreBoost
        ? '↑ 地心反推升流护航'
        : inAntigrav
          ? '↑ 奇点反重力升流（不耗燃料）'
          : '↑ 蒸汽气流托举中（不耗燃料）';
      return;
    }
    const spec = ATMO_SPECS[status];
    const crit = isLow && spec[2] !== undefined;
    this.atmoBadge.className = `atmo-badge ${spec[0]}${crit ? ' critical' : ''}`;
    this.atmoBadge.textContent = crit ? spec[2]! : spec[1];
  }

  public showToast(msg: string, category: ToastCategory = 'default'): void {
    this.activeToastCategory = category;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.clearToast();
    }, 3600);
  }

  public clearToast(): void {
    this.activeToastCategory = null;
    this.toastEl.classList.remove('visible');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  public clearOxygenWarningToast(): void {
    if (this.activeToastCategory === 'oxygen-warning') {
      this.clearToast();
    }
  }

  public get isChoiceDialogueOpen(): boolean {
    return this.dialogueVisible && this.activeChoices.length > 0;
  }

  public selectDialogueChoice(index: number): boolean {
    if (!this.isChoiceDialogueOpen || index < 0 || index >= this.activeChoices.length) {
      return false;
    }
    const choice = this.activeChoices[index];
    for (let i = 0; i < this.choiceButtons.length; i++) {
      this.choiceButtons[i].classList.toggle('active', i === index);
    }
    choice.action();
    return true;
  }

  public updateDialogueText(text: string): void {
    this.dialogueText.textContent = text;
  }

  public showDialogue(
    payload: DialoguePayload,
    autoHideMs = 8500,
    onManualDismiss?: () => void
  ): void {
    this.dialogueSpeaker.textContent = payload.speaker;
    this.dialogueText.textContent = payload.text;
    const choices = payload.choices && payload.choices.length > 0 ? payload.choices : [];
    this.activeChoices = choices;
    this.choiceButtons = [];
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
          this.selectDialogueChoice(i);
        });
        this.choiceButtons.push(btn);
        frag.append(btn);
      }
      this.dialogueChoices.replaceChildren(frag);
    } else {
      this.dialogueChoices.replaceChildren();
    }

    this.dialogueHint.textContent = hasChoices ? '1–4 快捷 · Esc 关闭' : '点击关闭';
    this.dialogueBox.classList.toggle('has-choices', hasChoices);
    this.dialogueVisible = true;
    this.onDialogueManualDismiss = onManualDismiss ?? null;
    this.dialogueBox.classList.add('visible');
    this.syncPromptVisibility();
    if (this.dialogueTimer !== null) {
      window.clearTimeout(this.dialogueTimer);
      this.dialogueTimer = null;
    }
    if (!hasChoices && autoHideMs > 0) {
      this.dialogueTimer = window.setTimeout(() => {
        this.hideDialogue(false);
      }, autoHideMs);
    }
  }

  public hideDialogue(manual = false): void {
    const wasVisible = this.dialogueVisible;
    this.dialogueVisible = false;
    this.activeChoices = [];
    this.choiceButtons = [];
    this.dialogueChoices.replaceChildren();
    this.dialogueBox.classList.remove('visible', 'has-choices');
    this.syncPromptVisibility();
    if (this.dialogueTimer !== null) {
      window.clearTimeout(this.dialogueTimer);
      this.dialogueTimer = null;
    }
    const cb = this.onDialogueManualDismiss;
    this.onDialogueManualDismiss = null;
    if (manual && wasVisible && cb) {
      cb();
    }
  }

  private syncPromptVisibility(): void {
    const suppressed = this.dialogueVisible || this.modalVisible;
    if (suppressed !== this.lastPromptSuppressed) {
      this.lastPromptSuppressed = suppressed;
      this.promptStack.classList.toggle('hidden-by-overlay', suppressed);
    }
  }

  private bindTimelineScrub(onScrub: (sec: number | null) => void): void {
    const measureTrack = () => {
      const r = this.timelineTrack.getBoundingClientRect();
      this.scrubTrackRect = r.width > 1 ? { left: r.left, width: r.width } : null;
    };
    const scrubAtClientX = (clientX: number) => {
      if (!this.scrubTrackRect) measureTrack();
      const rect = this.scrubTrackRect;
      if (!rect || rect.width <= 1) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onScrub(Math.round(ratio * TIMELINE_WINDOWS.durationSec));
    };

    this.timelineEl.addEventListener('pointerdown', (e) => {
      if (!this.scrubEnabled) return;
      e.stopPropagation();
    });
    this.timelineEl.addEventListener('pointermove', (e) => {
      if (!this.scrubEnabled) return;
      if (this.scrubDraggingMouse || this.scrubTouchId !== null) e.stopPropagation();
    });

    this.timelineEl.addEventListener('mousedown', (e) => {
      if (!this.scrubEnabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.scrubDraggingMouse = true;
      measureTrack();
      scrubAtClientX(e.clientX);
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.scrubDraggingMouse) return;
      if (!this.scrubEnabled) {
        this.scrubDraggingMouse = false;
        this.scrubTrackRect = null;
        return;
      }
      e.preventDefault();
      scrubAtClientX(e.clientX);
    });
    window.addEventListener('mouseup', () => {
      this.scrubDraggingMouse = false;
      this.scrubTrackRect = null;
    });

    this.timelineEl.addEventListener(
      'touchstart',
      (e) => {
        if (!this.scrubEnabled) return;
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        if (!t) return;
        this.scrubTouchId = t.identifier;
        measureTrack();
        scrubAtClientX(t.clientX);
      },
      { passive: false }
    );
    this.timelineEl.addEventListener(
      'touchmove',
      (e) => {
        if (this.scrubTouchId === null) return;
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.scrubTouchId) {
            scrubAtClientX(t.clientX);
            break;
          }
        }
      },
      { passive: false }
    );
    const endScrubTouch = (e: TouchEvent) => {
      if (this.scrubTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.scrubTouchId) {
          this.scrubTouchId = null;
          this.scrubTrackRect = null;
          e.stopPropagation();
          break;
        }
      }
    };
    this.timelineEl.addEventListener('touchend', endScrubTouch, { passive: true });
    this.timelineEl.addEventListener('touchcancel', endScrubTouch, { passive: true });
    window.addEventListener('touchend', endScrubTouch, { passive: true });
    window.addEventListener('touchcancel', endScrubTouch, { passive: true });
  }

  private createGaugeRow(label: string, fillClass: string) {
    const row = mkEl('div', 'gauge-row');
    const track = mkEl('div', 'gauge-track');
    const fill = mkEl('div', `gauge-fill ${fillClass}`);
    track.append(fill);
    const val = mkEl('span', 'gauge-val', '100%');
    row.append(mkEl('span', 'gauge-label', label), track, val);
    return { row, fill, val };
  }
}
