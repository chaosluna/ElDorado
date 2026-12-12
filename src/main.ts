import './styles/main.css';
import { SoundEngine } from './audio/soundEngine';
import { GameStateMachine } from './core/gameState';
import { ShipLog } from './core/shipLog';
import { LAUNCH_CODE, LOOP_DURATION_SECONDS, OxygenStatus } from './core/types';
import { Astronaut } from './entities/astronaut';
import { SamplingGun } from './entities/samplingGun';
import { BeaconTelemetrySummary, ScoutBeacon } from './entities/scoutBeacon';
import { InputManager } from './input/inputManager';
import { DynamicLightContext } from './planet/lighting';
import { OxygenVent, PlanetId, PlanetInteractable } from './planet/planetTypes';
import { PlanetWorld, VIEW_H, VIEW_W } from './planet/planetWorld';
import { EndingScene } from './space/endingScene';
import {
  COMET_MELT_HEAT_THRESHOLD,
  OrreryPreviewState,
  PlanetBeaconBadge,
  PlanetBody,
  PlanetExploreBadgeMap,
  SolarSystem,
} from './space/solarSystem';
import { SOI_SYNC_THRESHOLD, SpaceShip } from './space/spaceShip';
import { EndgameConsoleModal } from './ui/endgameConsoleModal';
import { EndingOverlayUI } from './ui/endingOverlay';
import { HudBeaconState, HudUI, HudUpdateData, MicroTelemetryUIState } from './ui/hud';
import { KeypadModal } from './ui/keypadModal';
import { LogModal } from './ui/logModal';
import { TouchControlsUI, TouchSyncData } from './ui/touchControls';

const FIXED_DT = 1 / 60;
const BASE_TARGET_CYCLE: Array<PlanetBody['id'] | null> = [
  'hourglass',
  'homeworld',
  'comet',
  'hollow',
];

interface ViewportLayout {
  isPortrait: boolean;
  vw: number;
  vh: number;
  dpr: number;
  topHudCss: number;
  vpTopCss: number;
  vpHCss: number;
  bottomControlsCss: number;
  vpX: number;
  vpY: number;
  vpW: number;
  vpH: number;
}

class ElDoradoGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly uiRoot: HTMLElement;

  private readonly sound: SoundEngine;
  private readonly log: ShipLog;
  private readonly state: GameStateMachine;
  private readonly planet: PlanetWorld;
  private readonly astronaut: Astronaut;
  private readonly gun: SamplingGun;
  private readonly beacon: ScoutBeacon;
  private readonly solar: SolarSystem;
  private readonly ship: SpaceShip;
  private readonly endingScene: EndingScene;

  private readonly input: InputManager;
  private readonly hud: HudUI;
  private readonly keypad: KeypadModal;
  private readonly endgameConsole: EndgameConsoleModal;
  private readonly endingOverlay: EndingOverlayUI;
  private readonly logModal: LogModal;
  private readonly touchUI: TouchControlsUI;

  private currentInteractable: PlanetInteractable | null = null;
  private activeOxygenVent: OxygenVent | null = null;
  private lockedPlanetId: PlanetBody['id'] | null = null;
  private exploreBadges: PlanetExploreBadgeMap = {};
  private lastSpaceViewport = { x: 0, y: 0, w: 320, h: 180, scale: 1 };
  private layout: ViewportLayout = {
    isPortrait: false,
    vw: 1280,
    vh: 720,
    dpr: 1,
    topHudCss: 0,
    vpTopCss: 0,
    vpHCss: 720,
    bottomControlsCss: 0,
    vpX: 0,
    vpY: 0,
    vpW: 1280,
    vpH: 720,
  };
  private lastVentId: string | null = null;
  private lowO2WarnCooldown = 0;
  private dozeOverlayTimer = 0;
  private dozeOverlayLabel = '';
  private lastCountdownPulseSec = -1;
  private supernovaBoomPlayed = false;
  private wasUndergroundHomeworld = false;
  private wasCometPerihelion = false;
  private wasDebrisOpen = false;
  private beaconTelemetry: BeaconTelemetrySummary | null = null;
  private remoteSyncAccum = 0;
  private microTelemetryState: MicroTelemetryUIState | null = null;
  private touchTelemetryFadeTimer = 0;
  private wasTouchRightActive = false;
  private orreryScrubSec: number | null = null;

  private accumulator = 0;
  private lastTime = 0;
  private spaceCamX = 0;
  private spaceCamY = 0;
  private prevSpaceCamX = 0;
  private prevSpaceCamY = 0;
  private uiTick = 0;
  private cachedSpaceTelemetry: string | null = null;
  private lastSpaceTelLockedId: PlanetBody['id'] | null | undefined = undefined;
  private lastSpaceTelMatching: boolean | null = null;
  private lastSpaceTelTouch: boolean | null = null;
  private lastSpaceTelSoiSync: boolean | null = null;
  private lastSpaceTelSoiId: PlanetBody['id'] | null = null;
  private lastEndingClass = false;
  private lastSpaceBodyClass = false;
  private readonly interactLabelsOut: {
    desktop: string | null;
    secondary: string | null;
    touch: string | null;
    touchDoze: string | null;
  } = { desktop: null, secondary: null, touch: null, touchDoze: null };
  private readonly hudBeaconOut: HudBeaconState = { mode: 'hidden' };
  private readonly hudDataOut: HudUpdateData = {
    mode: 'PLANET',
    planetName: '',
    planetSubStatus: null,
    oxygen: 100,
    oxygenStatus: 'surface',
    inSteamUpdraft: false,
    inAntigravity: false,
    fuel: 100,
    sand: 0,
    maxSand: 100,
    gunMode: 'vacuum',
    audioMuted: false,
    loopPhase: 'PRELUDE',
    loopProgress: 0,
    loopRemainingText: '03:00',
    loopCritical: false,
    loopCount: 1,
    timelineHourglass: false,
    timelineComet: false,
    timelineHollow: false,
    timelineDebris: false,
    orreryScrubSec: null,
    hasUnreadLog: false,
    interactPrompt: null,
    secondaryPrompt: null,
    modalOpen: false,
    spaceTelemetry: null,
    spaceMatching: false,
    beacon: { mode: 'hidden' },
  };
  private readonly touchSyncOut: TouchSyncData = {
    mode: 'PLANET',
    gunMode: 'vacuum',
    interactTouchLabel: null,
    dozeTouchLabel: null,
    lockedTargetShortName: null,
    beaconActive: false,
    beaconCooldown: false,
  };
  private readonly spaceBeaconBadge: PlanetBeaconBadge = {
    planetId: 'homeworld',
    text: '',
    alert: false,
  };
  private readonly spaceOrreryPreview: OrreryPreviewState = {
    scrubSec: 0,
    knowledge: { homeworld: true, hourglass: false, comet: false, hollow: false, debris: false },
    beaconPlanetId: null,
  };
  private readonly portraitSpaceSafeInsets = { top: 34, bottom: 20, left: 32, right: 32 };
  private readonly lightCtxState: DynamicLightContext = {
    loopPhase: 'PRELUDE',
    loopElapsed: 0,
    loopProgress: 0,
    ambientHeat: 0,
    shipUnlocked: false,
    statueLinked: false,
    memoryPulse: 0,
    astroX: 0,
    astroY: 0,
    astroFacing: 1,
    astroJetpacking: false,
    beaconActive: false,
    beaconOnPlanet: false,
    beaconX: 0,
    beaconY: 0,
    beaconState: 'flying',
  };

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    const uiRoot = document.getElementById('ui-root');
    if (!canvas || !uiRoot) {
      throw new Error('Missing root DOM elements (#game-canvas / #ui-root)');
    }
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    ctx.imageSmoothingEnabled = false;
    this.ctx = ctx;

    // Core modules
    this.sound = new SoundEngine();
    this.log = new ShipLog();
    this.planet = new PlanetWorld();
    this.astronaut = new Astronaut(this.planet.meta.spawnX, this.planet.meta.spawnY);
    this.gun = new SamplingGun();
    this.beacon = new ScoutBeacon();
    this.solar = new SolarSystem();
    this.ship = new SpaceShip();
    this.endingScene = new EndingScene();

    this.state = new GameStateMachine(
      this.log,
      () => this.handleWorldReset(),
      (target, targetPlanetId, whiteHole) => this.handleWorldSwap(target, targetPlanetId, whiteHole)
    );

    // Unified Input + UI
    this.input = new InputManager(this.canvas, {
      onInputModeChange: (isTouch) => {
        document.body.classList.toggle('touch-active', isTouch);
        if (!isTouch) {
          this.touchUI.resetTouches();
        }
        this.handleResize();
      },
      onToggleLog: () => {
        if (this.keypad.isOpen || this.endgameConsole.isOpen || this.state.mode === 'ENDING') return;
        if (!this.logModal.isOpen) {
          this.resetInputAndTouches();
        }
        this.sound.playUiClick(true);
        this.logModal.toggle();
      },
      onEscape: () => {
        if (this.keypad.isOpen) this.keypad.close();
        else if (this.endgameConsole.isOpen) this.endgameConsole.close();
        else if (this.logModal.isOpen) this.logModal.close();
        else if (this.orreryScrubSec !== null) {
          this.orreryScrubSec = null;
          this.hud.showToast('已退出星象推演，恢复实时循环时刻');
        } else if (this.state.mode === 'SPACE' && this.lockedPlanetId) {
          this.lockedPlanetId = null;
          this.hud.showToast('已取消天体目标锁定');
        } else {
          this.hud.hideDialogue(true);
        }
      },
      onCanvasClick: (canvasX, canvasY) => {
        this.handleCanvasClick(canvasX, canvasY);
      },
    });

    this.hud = new HudUI(this.uiRoot, {
      onToggleGunMode: () => {
        this.input.toggleGunMode();
        this.sound.playUiClick(true);
      },
      onToggleMute: () => {
        const muted = this.sound.toggleMute();
        this.hud.showToast(muted ? '🔇 游戏音效已静音' : '🔊 游戏音效已开启');
      },
      onOpenLog: () => {
        if (this.keypad.isOpen || this.endgameConsole.isOpen || this.state.mode === 'ENDING') return;
        if (!this.logModal.isOpen) {
          this.resetInputAndTouches();
        }
        this.sound.playUiClick(true);
        this.logModal.toggle();
      },
      onResetLoop: () => {
        if (this.state.mode === 'ENDING') return;
        if (this.keypad.isOpen) this.keypad.close();
        if (this.endgameConsole.isOpen) this.endgameConsole.close();
        if (this.logModal.isOpen) this.logModal.close();
        this.orreryScrubSec = null;
        this.resetInputAndTouches();
        this.sound.stopAllContinuous();
        this.state.triggerManualReset();
      },
      onInteractClick: () => this.input.triggerInteract(),
      onSecondaryClick: () => this.input.triggerDoze(),
      onRecallBeacon: () => this.recallBeacon(true),
      onScrubTimeline: (sec) => {
        if (this.state.mode !== 'SPACE' || this.state.loop.phase !== 'ACTIVE') {
          this.orreryScrubSec = null;
          return;
        }
        this.orreryScrubSec = sec;
      },
    });

    this.keypad = new KeypadModal(this.uiRoot, {
      onSuccess: () => {
        this.sound.playClueChime(false);
        this.state.shipUnlocked = true;
        this.log.discover('launch_code');
        this.log.markShipUnlocked();
        if (this.log.hasLinkedStatue) {
          this.hud.showToast('✦ 飞船已解锁！再次按交互键即可登船起飞');
          this.hud.showDialogue({
            speaker: '飞船中控系统',
            text: '发射权限已认证，记忆雕像回溯场已同步。现在可随时登船升空探索微型太阳系！',
          });
        } else {
          this.hud.showToast('✦ 密码已认证，请先激活观测站记忆雕像后再起飞');
          this.hud.showDialogue({
            speaker: '飞船中控系统 · 安全起飞锁',
            text: '发射密码已通过验证！但首次启航前必须先前往东侧村庄观测站密室，融化薄冰门并激活「古代记忆雕像」绑定时间回溯场。',
          });
        }
      },
      onClose: () => {
        this.resetInputAndTouches();
      },
      onError: () => {
        this.sound.playErrorBuzz();
      },
    });

    this.endgameConsole = new EndgameConsoleModal(this.uiRoot, this.log, {
      onSuccess: (kind) => {
        this.resetInputAndTouches();
        this.hud.hideDialogue();
        this.orreryScrubSec = null;
        this.sound.stopAllContinuous();
        this.log.discover('echo_core');
        this.state.triggerEnding(kind);
        if (this.state.ending) {
          this.endingOverlay.show(this.state.ending);
        }
        this.syncUI();
        this.sound.playEndingSymphony(kind);
      },
      onError: () => {
        this.sound.playErrorBuzz();
      },
      onTone: () => {
        this.sound.playUiClick(true);
      },
      onPreviewFrequency: (code, isHover) => {
        this.sound.playFrequencyChord(code, isHover);
      },
      onClose: () => {
        this.resetInputAndTouches();
      },
    });

    this.endingOverlay = new EndingOverlayUI(this.uiRoot, {
      onContinueExplore: () => {
        this.sound.stopEndingSymphony();
        this.sound.playUiClick(true);
        this.state.exitEndingContinue();
        this.syncUI();
        this.hud.showToast(
          `✦ 已返回壁炉星营地（日志进度 ${this.log.getDiscoveredCount()}/${this.log.getTotalCount()} 已保留）`
        );
      },
      onNewJourney: () => {
        this.sound.stopEndingSymphony();
        this.sound.playUiClick(false);
        this.state.hardResetAll();
        this.syncUI();
        this.hud.showToast('✦ 已开启新周目！知识在心，随时挑战单循环速通');
      },
    });

    this.logModal = new LogModal(
      this.uiRoot,
      this.log,
      () => {
        this.orreryScrubSec = null;
        this.resetInputAndTouches();
        this.sound.stopAllContinuous();
        this.endingOverlay.hide();
        this.state.hardResetAll();
        this.hud.showToast('存档已清空，重新开始母星引导阶段');
      },
      {
        solar: this.solar,
        getLiveElapsed: () => this.state.loop.elapsed,
        getBeaconPlanetId: () => (this.beacon.active ? this.beacon.planetId : null),
        onPreviewFrequency: (code, isHover) => this.sound.playFrequencyChord(code, isHover),
      }
    );

    this.touchUI = new TouchControlsUI(this.uiRoot, this.input);
    document.body.classList.toggle('touch-active', this.input.isTouchDevice);

    // Toast + Procedural Chime when a new Ship Log entry or Resonance Frequency is recorded
    this.refreshExploreBadges();
    this.log.onChange((newClue) => {
      this.refreshExploreBadges();
      if (newClue) {
        this.sound.playClueChime(Boolean(newClue.frequencyCode));
        const prefix = newClue.frequencyCode
          ? `✦ 共鸣频率 ${newClue.frequencyCode} 已收录：`
          : '✦ 飞船日志已更新：';
        this.hud.showToast(`${prefix}${newClue.title}`);
      }
    });

    this.handleResize();
    this.planet.snapCameraTo(this.astronaut.x, this.astronaut.y);
    window.addEventListener('resize', () => this.handleResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.handleResize(), 60);
    });
    window.visualViewport?.addEventListener('resize', () => this.handleResize());

    // Welcome intro dialogue on first wake-up (respects persisted manual dismissal)
    if (!this.log.hasLinkedStatue && !this.log.campIntroDismissed) {
      const gunHint = this.input.isTouchDevice
        ? '右侧摇杆瞄准发射、点按按钮切换吸/喷'
        : '左键吸沙/融冰、右键喷沙';
      this.hud.showDialogue(
        {
          speaker: '营地提示 · 时间静止中',
          text: `你在壁炉星的篝火旁醒来（地表拥有可呼吸大气）。向右前行可查看上锁的飞船，再用便携式采样枪（${gunHint}）清理东侧村庄观测站西门的沙堆，寻找发射密码与记忆雕像！`,
        },
        9500,
        () => this.log.markCampIntroDismissed()
      );
    } else if (this.state.shipUnlocked) {
      this.hud.showToast(`循环 #${this.log.loopCount} 已开始 · 密码已记录，可直接登船飞往沙漏星或冰彗星`);
    }

    this.syncUI();
    this.render(1);
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  private refreshExploreBadges(): void {
    const debrisDone = this.log.has('hollow_debris');
    this.exploreBadges = {
      homeworld: this.log.getRegionExplorationStatus('homeworld'),
      hourglass: this.log.getRegionExplorationStatus('hourglass'),
      comet: this.log.getRegionExplorationStatus('comet'),
      hollow: this.log.getRegionExplorationStatus('hollow'),
      debris: { hasMoreToExplore: !debrisDone, completed: debrisDone },
    };
  }

  private resetInputAndTouches(): void {
    this.input.clearTransient();
    this.touchUI.resetTouches();
  }

  private computePlanetViewport(cw: number, ch: number): {
    offsetX: number;
    offsetY: number;
    drawW: number;
    drawH: number;
    scale: number;
    logicalW: number;
    logicalH: number;
  } {
    if (!this.layout.isPortrait) {
      const scale = Math.min(cw / VIEW_W, ch / VIEW_H);
      const drawW = Math.floor(VIEW_W * scale);
      const drawH = Math.floor(VIEW_H * scale);
      const offsetX = Math.floor((cw - drawW) * 0.5);
      const offsetY = Math.floor((ch - drawH) * 0.5);
      return { offsetX, offsetY, drawW, drawH, scale, logicalW: VIEW_W, logicalH: VIEW_H };
    }

    const { vpX, vpY, vpW, vpH } = this.layout;
    // Scale pixel art by portrait game viewport height (~176 logical px), keeping visible width in [150, 320]
    // and strictly square pixels (~1.8x-2.2x larger than letterboxed 16:9 on mobile portrait).
    let scale = vpH / 176;
    if (vpW / scale < 150) {
      scale = vpW / 150;
    } else if (vpW / scale > VIEW_W) {
      scale = vpW / VIEW_W;
    }
    const maxLogicalH = Math.min(204, this.planet.grid.height);
    if (vpH / scale > maxLogicalH) {
      scale = vpH / maxLogicalH;
    }
    const logicalW = vpW / scale;
    const logicalH = vpH / scale;
    return { offsetX: vpX, offsetY: vpY, drawW: vpW, drawH: vpH, scale, logicalW, logicalH };
  }

  private computeSpaceScale(isPortrait: boolean, vpW: number, vpH: number): number {
    return isPortrait
      ? Math.max(1, Math.min(vpW / 320, vpH / 340))
      : Math.max(1, Math.min(vpW / 560, vpH / 330));
  }

  private handleResize(): void {
    const vw = Math.max(320, window.visualViewport?.width ?? window.innerWidth);
    const vh = Math.max(180, window.visualViewport?.height ?? window.innerHeight);
    const isPortrait = vh > vw;
    const rawDpr = window.devicePixelRatio || 1;
    // Cap main canvas DPR on mobile/touch/portrait (1.25x cuts pixel fill-rate by ~61% vs 2x while staying crisp)
    const maxDpr = this.input.isTouchDevice || isPortrait ? 1.25 : 1.5;
    const dpr = Math.min(rawDpr, maxDpr);
    const cw = Math.max(320, Math.floor(vw * dpr));
    const ch = Math.max(180, Math.floor(vh * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.ctx.imageSmoothingEnabled = false;

    document.body.classList.toggle('is-portrait', isPortrait);

    const uiStyle = window.getComputedStyle(this.uiRoot);
    const safeTop = parseFloat(uiStyle.paddingTop) || 0;
    const safeBottom = parseFloat(uiStyle.paddingBottom) || 0;

    let topHudCss = 0;
    let vpTopCss = 0;
    let vpHCss = vh;
    let bottomControlsCss = 0;
    let vpX = 0;
    let vpY = 0;
    let vpW = cw;
    let vpH = ch;

    if (isPortrait) {
      const usableH = Math.max(320, vh - safeTop - safeBottom);
      topHudCss = Math.round(Math.max(84, Math.min(104, usableH * 0.115)));
      const deckInnerH = this.input.isTouchDevice
        ? Math.round(Math.max(212, Math.min(286, usableH * 0.33)))
        : Math.round(Math.max(52, Math.min(72, usableH * 0.085)));

      vpTopCss = Math.round(safeTop + topHudCss);
      bottomControlsCss = Math.round(safeBottom + deckInnerH);
      vpHCss = Math.max(180, Math.round(vh - vpTopCss - bottomControlsCss));

      const minVpH = Math.round(usableH * 0.48);
      if (vpHCss < minVpH && this.input.isTouchDevice) {
        const deficit = minVpH - vpHCss;
        bottomControlsCss = Math.round(Math.max(184 + safeBottom, bottomControlsCss - deficit));
        vpHCss = Math.max(180, Math.round(vh - vpTopCss - bottomControlsCss));
      }

      const scaleY = ch / vh;
      vpX = 0;
      vpW = cw;
      vpY = Math.max(0, Math.round(vpTopCss * scaleY));
      vpH = Math.max(120, Math.min(ch - vpY, Math.round(vpHCss * scaleY)));

      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--portrait-hud-h', `${topHudCss}px`);
      rootStyle.setProperty('--portrait-vp-top', `${vpTopCss}px`);
      rootStyle.setProperty('--portrait-vp-h', `${vpHCss}px`);
      rootStyle.setProperty('--portrait-controls-h', `${bottomControlsCss}px`);
    }

    this.layout = {
      isPortrait,
      vw,
      vh,
      dpr,
      topHudCss,
      vpTopCss,
      vpHCss,
      bottomControlsCss,
      vpX,
      vpY,
      vpW,
      vpH,
    };

    this.hud.setPortraitLayout(isPortrait, vpTopCss, vpTopCss + vpHCss);
    this.touchUI.setPortraitLayout(isPortrait);

    const pVp = this.computePlanetViewport(cw, ch);
    this.planet.setViewportSize(pVp.logicalW, pVp.logicalH);
    this.input.setViewportRect(
      pVp.offsetX,
      pVp.offsetY,
      pVp.drawW,
      pVp.drawH,
      pVp.logicalW,
      pVp.logicalH
    );

    const spaceVpW = isPortrait ? vpW : cw;
    const spaceVpH = isPortrait ? vpH : ch;
    if (this.state.mode === 'SPACE') {
      this.solar.prewarmSpaceCaches(
        spaceVpW,
        spaceVpH,
        this.computeSpaceScale(isPortrait, spaceVpW, spaceVpH),
        this.lockedPlanetId
      );
    } else {
      this.solar.ensureBg(spaceVpW, spaceVpH);
    }
    this.input.refreshCanvasRect();
  }

  private handleCanvasClick(canvasX: number, canvasY: number): void {
    if (
      this.state.mode !== 'SPACE' ||
      this.keypad.isOpen ||
      this.endgameConsole.isOpen ||
      this.logModal.isOpen
    ) {
      return;
    }
    const vp = this.lastSpaceViewport;
    if (
      canvasX < vp.x ||
      canvasX > vp.x + vp.w ||
      canvasY < vp.y ||
      canvasY > vp.y + vp.h
    ) {
      return;
    }
    const lx = (canvasX - vp.x) / Math.max(0.1, vp.scale);
    const ly = (canvasY - vp.y) / Math.max(0.1, vp.scale);
    const picked = this.solar.pickPlanetAtLogical(lx, ly);
    if (!picked) return;

    this.sound.playUiClick(true);
    const labelName =
      picked.id === 'debris' && !this.solar.isDebrisActive(this.state.loop.elapsed)
        ? '外环奇点带'
        : picked.name;
    if (this.lockedPlanetId === picked.id) {
      this.lockedPlanetId = null;
      this.hud.showToast(`已取消锁定 ${picked.id === 'debris' ? labelName : picked.shortName}`);
    } else {
      this.lockedPlanetId = picked.id;
      this.hud.showToast(`◎ 已锁定目标：${labelName}（按 Shift/Space/V 匹配相对速度）`);
    }
  }

  private cycleLockedTarget(): void {
    const includeDebris =
      this.solar.isDebrisActive(this.state.loop.elapsed) || this.lockedPlanetId === 'debris';
    const order: Array<PlanetBody['id'] | null> = includeDebris
      ? [...BASE_TARGET_CYCLE, 'debris', null]
      : [...BASE_TARGET_CYCLE, null];
    const idx = order.indexOf(this.lockedPlanetId);
    const nextId = order[(idx + 1) % order.length];
    this.lockedPlanetId = nextId;
    const nextPlanet = this.solar.getPlanetById(nextId);
    this.sound.playUiClick(true);
    if (nextPlanet) {
      const labelName =
        nextPlanet.id === 'debris' && !this.solar.isDebrisActive(this.state.loop.elapsed)
          ? '外环奇点带'
          : nextPlanet.name;
      this.hud.showToast(`◎ 已锁定目标：${labelName}`);
    } else {
      this.hud.showToast('已取消目标锁定（恢复恒星系惯性减速）');
    }
  }

  private handleWorldReset(): void {
    this.sound.stopAllContinuous();
    this.orreryScrubSec = null;
    this.logModal.clearScrub();
    this.planet.resetForNewLoop();
    this.astronaut.reset(this.planet.meta.spawnX, this.planet.meta.spawnY);
    this.gun.reset();
    this.beacon.reset();
    this.beaconTelemetry = null;
    this.remoteSyncAccum = 0;
    this.ship.clearTrail();
    this.ship.syncPrev();
    this.prevSpaceCamX = this.spaceCamX;
    this.prevSpaceCamY = this.spaceCamY;
    this.clearMicroTelemetry();
    this.solar.reset();
    this.lockedPlanetId = null;
    this.cachedSpaceTelemetry = null;
    this.lastSpaceTelLockedId = undefined;
    this.lastSpaceTelMatching = null;
    this.lastSpaceTelSoiSync = null;
    this.lastSpaceTelSoiId = null;
    this.activeOxygenVent = null;
    this.lastVentId = null;
    this.lowO2WarnCooldown = 0;
    this.dozeOverlayTimer = 0;
    this.lastCountdownPulseSec = -1;
    this.supernovaBoomPlayed = false;
    this.wasUndergroundHomeworld = false;
    this.wasCometPerihelion = false;
    this.wasDebrisOpen = false;
    this.endingOverlay.hide();
    this.hud.hideDialogue();
    this.hud.clearOxygenWarningToast();
    this.resetInputAndTouches();

    if (this.state.shipUnlocked && this.log.hasLinkedStatue) {
      this.hud.showToast(`记忆已回溯（循环 #${this.log.loopCount}）· 密码已保存，可直接登船`);
    } else if (this.log.hasLinkedStatue) {
      this.hud.showToast(
        `记忆已回溯（循环 #${this.log.loopCount}）· ${LOOP_DURATION_SECONDS} 秒倒计时重启`
      );
    }
  }

  private handleWorldSwap(
    target: 'PLANET' | 'SPACE',
    targetPlanetId?: PlanetId,
    whiteHole = false
  ): void {
    this.hud.hideDialogue();
    this.hud.clearOxygenWarningToast();
    this.orreryScrubSec = null;
    this.resetInputAndTouches();
    this.sound.setSteamUpdraftActive(false);
    this.sound.setCometThermalAmbient(0);
    this.gun.clearAirborneOnPlanetSwap();
    this.clearMicroTelemetry();
    this.activeOxygenVent = null;
    this.lastVentId = null;

    if (target === 'SPACE') {
      this.solar.syncPrev();
      if (whiteHole) {
        const debris = this.solar.getPlanetById('debris') ?? this.solar.getHomeworld();
        this.ship.warpToWhiteHole(debris);
        this.lockedPlanetId = 'debris';
      } else {
        const originBody =
          this.solar.getPlanetById(this.planet.planetId) ?? this.solar.getHomeworld();
        this.ship.launchFrom(originBody);
      }
      this.spaceCamX = this.prevSpaceCamX = this.ship.x;
      this.spaceCamY = this.prevSpaceCamY = this.ship.y;
      this.lastSpaceTelLockedId = undefined;
      // Pre-warm Space background & orbit map during transition midpoint so first visible space frame is stutter-free
      const sVpW = this.layout.isPortrait ? this.layout.vpW : this.canvas.width;
      const sVpH = this.layout.isPortrait ? this.layout.vpH : this.canvas.height;
      const sScale = this.computeSpaceScale(this.layout.isPortrait, sVpW, sVpH);
      this.solar.prewarmSpaceCaches(sVpW, sVpH, sScale, this.lockedPlanetId);
      // Defer remote beacon sync slightly past the swap frame
      this.remoteSyncAccum = this.beacon.active ? 0.85 : 0;
      if (whiteHole) {
        const debrisOpen = this.solar.isDebrisActive(this.state.loop.elapsed);
        if (debrisOpen) this.wasDebrisOpen = true;
        this.hud.showToast(
          debrisOpen
            ? '✦ 已被奇点白洞抛射至外环残骸带！'
            : '✦ 已被奇点白洞抛射至外环奇点带！（尚无实体残骸抛射）'
        );
      }
    } else {
      this.ship.clearTrail();
      const destId: PlanetId = targetPlanetId ?? 'homeworld';
      this.planet.switchToPlanet(destId, this.state.loop.elapsed);
      const meta = this.planet.meta;
      const def = this.planet.def;

      // Place astronaut cleanly beside the parked ship on landing pad
      this.astronaut.x = meta.shipX - 18;
      this.astronaut.y = meta.shipY;
      this.astronaut.syncPrev();
      this.astronaut.vx = 0;
      this.astronaut.vy = 0;
      this.astronaut.oxygen = 100;
      this.astronaut.oxygenStatus = def.hasAtmosphere ? 'surface' : 'vent';
      this.astronaut.fuel = 100;
      this.planet.snapCameraTo(this.astronaut.x, this.astronaut.y);

      if (this.beacon.active) {
        this.beacon.planetId === destId ? this.syncLocalBeacon(true) : this.syncRemoteBeaconTelemetry();
      }

      if (destId === 'hourglass') {
        const winLabel = this.getHourglassWindowLabel();
        this.hud.showToast(
          `✦ 已着陆沙漏星（${winLabel}）· 无大气耗氧，飞船与地下晶簇可补氧`
        );
      } else if (destId === 'comet') {
        const cometHeat = this.solar.getPlanetAmbientHeat('comet');
        this.wasCometPerihelion = cometHeat >= 0.65;
        const cometLabel = this.getCometWindowLabel();
        this.hud.showToast(
          `✦ 已着陆冰彗星（${cometLabel}）· 低重力无大气，飞船与晶簇可补氧`
        );
      } else if (destId === 'hollow') {
        this.hud.showToast(
          `✦ 已着陆碎空星（${this.getHollowWindowLabel()}）· 低重力无大气，喷沙可护桥隔热`
        );
      }
    }
  }

  private getHollowWindowLabel(): string {
    const t = this.state.loop.elapsed;
    if (t >= 105) return '1:45 悬桥已崩 · 圣殿裂隙敞开';
    if (t >= 75) return '中窗 · 熔岩蚀裂悬桥中';
    return '早窗 · 悬桥可通行（1:45 崩塌）';
  }

  private getHourglassWindowLabel(): string {
    const t = this.state.loop.elapsed;
    if (t < 55) return '流沙早窗 · 下殿畅通';
    if (t < 115) return '流沙中窗 · 沙坡已升';
    return '晚窗 · 漏斗塔已显露';
  }

  private getCometWindowLabel(): string {
    const t = this.state.loop.elapsed;
    const heat = this.solar.getPlanetAmbientHeat('comet');
    const heatPct = Math.round(heat * 100);
    if (t < 65 && heat < 0.65) {
      return `远星冰封 · 热力 ${heatPct}%（1:05 融冰）`;
    }
    if (heat >= 0.65) {
      return `☀ 近星融冰 · 热力 ${heatPct}%`;
    }
    return `退离近星 · 裂隙已通 · 热力 ${heatPct}%`;
  }

  private loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.accumulator += dt;

    let stepped = false;
    while (this.accumulator >= FIXED_DT) {
      this.fixedUpdate(FIXED_DT);
      this.accumulator -= FIXED_DT;
      stepped = true;
    }

    if (stepped) {
      this.syncUI();
    }

    const alpha = Math.min(1, Math.max(0, this.accumulator / FIXED_DT));
    this.render(alpha);
    requestAnimationFrame((t) => this.loop(t));
  }

  private fixedUpdate(dt: number): void {
    const modalOpen = this.keypad.isOpen || this.endgameConsole.isOpen || this.logModal.isOpen;
    const prevMode = this.state.mode;
    this.state.update(dt, modalOpen);

    if (this.state.mode === 'ENDING' && this.state.ending) {
      this.sound.setSteamUpdraftActive(false);
      this.endingOverlay.update(this.state.ending.elapsed);
      this.syncUI();
      return;
    }

    // Trigger Supernova audio boom upon entering SUPERNOVA
    if (this.state.mode === 'SUPERNOVA' && !this.supernovaBoomPlayed) {
      this.supernovaBoomPlayed = true;
      this.hud.clearOxygenWarningToast();
      this.orreryScrubSec = null;
      this.logModal.clearScrub();
      this.sound.stopAllContinuous();
      this.sound.playSupernovaBoom();
    } else if (prevMode === 'SUPERNOVA' && this.state.mode !== 'SUPERNOVA') {
      this.supernovaBoomPlayed = false;
    }

    // Dynamic 180s soundscape: 150s-180s Red Giant tension pad + Ice Comet perihelion thermal pulse
    if (
      modalOpen ||
      this.state.loop.phase !== 'ACTIVE' ||
      this.state.mode === 'SUPERNOVA' ||
      this.state.mode === 'TRANSITION'
    ) {
      this.sound.setLoopTensionPad(0);
      this.sound.setCometThermalAmbient(0);
    } else {
      const elapsed = this.state.loop.elapsed;
      const tension = elapsed >= 150 ? Math.min(1, (elapsed - 150) / 20) : 0;
      this.sound.setLoopTensionPad(tension);

      let thermalIntensity = 0;
      const cometHeat = this.solar.getPlanetAmbientHeat('comet');
      if (this.state.mode === 'PLANET' && this.planet.planetId === 'comet') {
        if (cometHeat >= 0.42) {
          thermalIntensity = Math.min(1, (cometHeat - 0.42) / 0.46);
        }
      } else if (this.state.mode === 'SPACE' && cometHeat >= 0.5) {
        const comet = this.solar.getPlanetById('comet');
        if (comet) {
          const dist = Math.hypot(comet.x - this.ship.x, comet.y - this.ship.y);
          if (dist < 120) {
            thermalIntensity = Math.min(1, (1 - dist / 120) * cometHeat * 0.85);
          }
        }
      }
      this.sound.setCometThermalAmbient(thermalIntensity);
    }

    // Final 30s Supernova countdown prelude pulse
    if (
      !modalOpen &&
      this.state.loop.phase === 'ACTIVE' &&
      this.state.mode !== 'SUPERNOVA' &&
      this.state.loop.remaining <= 30 &&
      this.state.loop.remaining > 0
    ) {
      const sec = Math.ceil(this.state.loop.remaining);
      const shouldPulse = sec <= 12 || sec % 2 === 0;
      if (shouldPulse && sec !== this.lastCountdownPulseSec) {
        this.lastCountdownPulseSec = sec;
        this.sound.playSupernovaPulse(sec);
      }
    }

    if (this.dozeOverlayTimer > 0) {
      this.dozeOverlayTimer = Math.max(0, this.dozeOverlayTimer - dt);
    }
    if (this.lowO2WarnCooldown > 0) {
      this.lowO2WarnCooldown = Math.max(0, this.lowO2WarnCooldown - dt);
    }

    // Keep solar system orbiting continuously during active loop
    if (!modalOpen && this.state.loop.phase === 'ACTIVE' && this.state.mode !== 'SUPERNOVA') {
      this.solar.update(dt);
      // 1Hz lightweight remote patrol when Scout Beacon is deployed on another planet (or player is in SPACE)
      if (
        this.beacon.active &&
        this.beacon.planetId &&
        (this.state.mode === 'SPACE' || this.beacon.planetId !== this.planet.planetId)
      ) {
        this.remoteSyncAccum += dt;
        if (this.remoteSyncAccum >= 1.0) {
          this.remoteSyncAccum -= 1.0;
          this.syncRemoteBeaconTelemetry();
        }
      }
    }

    if (this.state.mode === 'PLANET') {
      this.updatePlanetMode(dt, modalOpen);
    } else if (this.state.mode === 'SPACE') {
      this.sound.setSteamUpdraftActive(false);
      this.updateSpaceMode(dt, modalOpen);
    } else {
      this.sound.setSteamUpdraftActive(false);
    }
    this.uiTick = (this.uiTick + 1) & 0xffff;
  }

  private updatePlanetMode(dt: number, modalOpen: boolean): void {
    this.planet.syncRenderCameraToCurrent();
    const shoulder = this.astronaut.getShoulderPos();
    const shoulderScreen = this.planet.worldToScreen(shoulder.x, shoulder.y);
    const snap = this.input.sample(shoulderScreen.sx, shoulderScreen.sy, modalOpen);

    if (modalOpen) {
      this.sound.setSteamUpdraftActive(false);
      this.clearMicroTelemetry();
      return;
    }

    const def = this.planet.def;
    const meta = this.planet.meta;
    const grid = this.planet.grid;

    // Fuel & O2 recharge near campfire or landed spaceship (radius 40px)
    const dCamp =
      meta.campfireX !== undefined && meta.campfireY !== undefined
        ? Math.hypot(
            grid.shortestDeltaX(this.astronaut.x, meta.campfireX),
            this.astronaut.y - meta.campfireY
          )
        : Infinity;
    const dShip = Math.hypot(
      grid.shortestDeltaX(this.astronaut.x, meta.shipX),
      this.astronaut.y - meta.shipY
    );
    const nearShipOrCamp = dCamp < 34 || dShip < 40;

    // Oxygen zone logic: Homeworld surface has atmosphere; underground & airless planets consume O2 except near ship/vents!
    const activeVent = this.planet.findActiveOxygenVent(this.astronaut.x, this.astronaut.y);
    this.activeOxygenVent = activeVent;
    const hasSurfaceAtmo = def.hasAtmosphere && this.astronaut.y <= def.surfaceAtmoMaxY;
    const nearOxygenSupply = activeVent !== null || (!def.hasAtmosphere && dShip < 40);

    // Subtle toast upon descending into Homeworld underground cavern
    if (def.id === 'homeworld') {
      const undergroundNow = !hasSurfaceAtmo;
      if (undergroundNow && !this.wasUndergroundHomeworld && !activeVent) {
        this.hud.showToast('进入地下地热腔 · 氧气开始消耗，靠近发光晶簇可补氧');
      }
      this.wasUndergroundHomeworld = undergroundNow;
    }

    if (activeVent && this.lastVentId !== activeVent.id) {
      this.lastVentId = activeVent.id;
      if (this.astronaut.oxygen < 96) {
        this.hud.showToast(`✦ 靠近${activeVent.label} · 正在快速补充氧气与燃料`);
      }
    } else if (!activeVent) {
      this.lastVentId = null;
    }

    const antigravityZone = this.planet.findAntigravityZone(this.astronaut.x, this.astronaut.y);
    const deathReason = this.astronaut.update(
      dt,
      grid,
      {
        moveX: snap.moveX,
        jumpPressed: snap.jumpPressed,
        jumpHeld: snap.jumpHeld,
        jetpackHeld: snap.jetpackHeld,
        aimAngle: snap.aimAngle,
      },
      {
        hasPlanetAtmo: def.hasAtmosphere,
        hasSurfaceAtmo,
        nearOxygenVent: nearOxygenSupply,
        nearFuelSource: nearShipOrCamp,
        gravityScale: def.gravityScale,
        antigravityZone,
      }
    );

    // Continuous steam / antigravity updraft wind SFX
    this.sound.setSteamUpdraftActive(this.astronaut.inSteamUpdraft || this.astronaut.inAntigravity);

    if (deathReason) {
      this.hud.clearOxygenWarningToast();
      this.resetInputAndTouches();
      this.planet.capturePrevCamera();
      this.planet.syncRenderCameraToCurrent();
      this.astronaut.syncPrev();
      this.state.triggerSupernova(deathReason);
      return;
    }

    // Singularity bottom core contact (Phase 4A: safe memory rewind; Phase 4B upgrades to white-hole warp!)
    const sz = meta.singularityZone;
    if (sz && this.astronaut.y >= sz.y && this.astronaut.x >= sz.x0 && this.astronaut.x <= sz.x1) {
      this.handleSingularityContact();
      return;
    }

    // Clear any residual low-O2 warning toast as soon as safe atmosphere/supply or safe O2 level is restored
    if (
      this.astronaut.oxygenStatus === 'surface' ||
      this.astronaut.oxygenStatus === 'vent' ||
      this.astronaut.oxygen >= 35
    ) {
      this.hud.clearOxygenWarningToast();
      if (this.astronaut.oxygen >= 50) {
        this.lowO2WarnCooldown = 0;
      }
    }

    // Low O2 alert while draining
    if (
      (this.astronaut.oxygenStatus === 'underground' ||
        this.astronaut.oxygenStatus === 'vacuum' ||
        this.astronaut.oxygenStatus === 'water') &&
      this.astronaut.oxygen < 28 &&
      this.lowO2WarnCooldown <= 0
    ) {
      this.lowO2WarnCooldown = 7;
      this.hud.showToast(
        this.astronaut.oxygenStatus === 'water'
          ? '⚠ 水下氧气不足！请尽快浮出水面呼吸'
          : this.astronaut.oxygenStatus === 'vacuum'
            ? `⚠ ${def.shortName}无大气低氧！请尽快靠近飞船或古代补氧晶簇`
            : '⚠ 氧气不足！请靠近地下发光晶簇或沿东侧阶台返回地表',
        'oxygen-warning'
      );
    }

    const updatedShoulder = this.astronaut.getShoulderPos();
    const gunEvents = this.gun.update(
      dt,
      grid,
      updatedShoulder.x,
      updatedShoulder.y,
      snap.aimAngle,
      snap.gunFiring,
      snap.effectiveGunMode
    );
    if (gunEvents.feedback) {
      this.hud.showToast(gunEvents.feedback);
    }
    if (gunEvents.vacuumed > 0) {
      this.sound.playSandVacuum();
    }
    if (gunEvents.sprayed > 0) {
      this.sound.playSandSpray();
    }
    if (gunEvents.meltedIce > 0) {
      this.sound.playIceMelt();
    }

    // Scout Beacon deploy / recall ([B] or touch button)
    if (snap.beaconPressed) {
      if (this.beacon.active) {
        this.recallBeacon(true);
      } else {
        const deployed = this.beacon.deploy(
          def.id,
          updatedShoulder.x,
          updatedShoulder.y,
          snap.aimAngle,
          grid
        );
        if (!deployed) {
          this.hud.showToast(`⚠ 探测信标熔毁冷却中（${this.beacon.cooldown.toFixed(1)}s）`);
        } else {
          this.sound.playBeaconChirp(true);
          this.remoteSyncAccum = 0;
          this.syncLocalBeacon(true);
          this.hud.showToast('📡 已抛射探测信标（再次按 [B] 收回）');
        }
      }
    }

    // Step cellular automata simulation + 10Hz mechanisms
    const ambientHeat = this.solar.getPlanetAmbientHeat(def.id);
    if (def.id === 'comet') {
      const inPerihelion = ambientHeat >= 0.65;
      if (inPerihelion && !this.wasCometPerihelion) {
        this.wasCometPerihelion = true;
        this.sound.playIceMelt();
        this.hud.showToast('☀ 冰彗星掠过近星点！恒星强辐射正在融化北裂隙万年玄冰！');
      } else if (!inPerihelion && this.wasCometPerihelion) {
        this.wasCometPerihelion = false;
        this.hud.showToast('冰彗星渐离近星点 · 已融通的寒核裂隙与蓄水保持畅通');
      }

      // Auto-unlock Sanctuary East One-Way Return Gate once astronaut is truly inside Frost Core Sanctuary
      // (interior chamber in cometBuilder.ts: x = 336..481, y = 68..103; roof slab y = 62..67, floor y = 104, east gate x = 482..485)
      const astroHeadY = this.astronaut.y - this.astronaut.height;
      if (
        this.astronaut.x >= 384 &&
        this.astronaut.x <= 480 &&
        astroHeadY >= 68 &&
        this.astronaut.y <= 105
      ) {
        if (this.planet.openDoorById('comet_sanctuary_exit')) {
          this.sound.playGateToggle(true);
          this.hud.showToast('✦ 已抵达寒核圣殿！东侧返程光门已从内侧解封');
        }
      }
    } else if (def.id === 'hollow') {
      if (meta.extras.bridgeCollapsed && !meta.extras.collapseAnnounced) {
        meta.extras.collapseAnnounced = true;
        this.sound.playGateToggle(false);
        this.hud.showToast('✦ 1:45 奇点潮汐脉冲！熔核悬桥崩塌，奇点圣殿顶盖裂隙已敞开！');
      }
      // Late-window inner-side safety unlock so players descending through 1:45 roof chasm can return via Observatory stairs
      if (
        this.astronaut.x >= 434 &&
        this.astronaut.x <= 459 &&
        this.astronaut.y >= 106 &&
        this.astronaut.y <= 148
      ) {
        const scSensor = meta.sensors.find((s) => s.id === 'hollow_steam_sensor');
        if (scSensor && !scSensor.active) {
          scSensor.active = true;
          scSensor.ratio = 1;
        }
        if (this.planet.openDoorById('hollow_shortcut_gate')) {
          this.sound.playGateToggle(true);
          this.hud.showToast('✦ 维护光门已从圣殿内侧解封，可沿阶返回天文台与飞船！');
        }
      }
    }

    // Sync strong-light state before 10Hz mechanism evaluation so LightSensors see live beacon & skylight
    const beaconOnPlanetPre = this.beacon.active && this.beacon.planetId === def.id;
    this.planet.syncStrongLightState(
      this.state.loop.phase,
      this.state.loop.elapsed,
      this.state.loop.progress,
      ambientHeat,
      this.beacon.active,
      beaconOnPlanetPre,
      this.beacon.x,
      this.beacon.y,
      this.beacon.state
    );

    const mechEvents = this.planet.update(
      this.state.loop.phase === 'ACTIVE',
      this.state.loop.elapsed,
      ambientHeat
    );

    if (grid.waterLavaReactionsThisStep > 0) {
      this.sound.playSteamBoil();
    }

    if (mechEvents) {
      for (const p of mechEvents.sensorProgressed) {
        this.sound.playSensorProgress(p.ratio, p.kind);
      }
      for (const act of mechEvents.sensorActivated) {
        this.sound.playSensorProgress(1, act.kind);
        const s = act.sensor;
        if (s.id === 'obs_sand_lamp') {
          this.sound.playClueChime(false);
          this.hud.showToast(
            '✦ 试验感应皿已注满金沙！观测站穹顶星图灯点亮——沙漏星也有同源机关'
          );
        } else if (s.id === 'hg_sand_scale') {
          this.hud.showToast('✦ 左秤压重感应皿已充能满格！上殿古代光门已开启！');
        } else if (s.id === 'hw_hydro_sensor') {
          this.hud.showToast('✦ 沉沙水感皿蓄水达标！深层隐藏密室光门已开启！');
        } else if (s.id === 'comet_hydro_sensor') {
          this.hud.showToast('✦ 寒核水感皿蓄水达标！再激活汽压皿即可开启双联光门');
        } else if (s.id === 'comet_steam_sensor') {
          this.hud.showToast('✦ 寒核汽压皿稳压达标！');
        } else if (s.id === 'hg_hydro_sensor') {
          this.hud.showToast('✦ 沙下水感皿蓄水达标！沙下秘室光门已开启！');
        } else if (s.id === 'hw_sunwell_light') {
          this.hud.showToast('✦ 日晷光敏晶皿充能满格！地下日晷密室光门已开启！');
        } else if (s.id === 'hollow_steam_sensor') {
          this.hud.showToast('✦ 暗腔汽压皿稳压达标！天文台西下方维护光门已开启！');
        }
      }
      for (const d of mechEvents.doorsToggled) {
        this.sound.playGateToggle(d.open);
      }
    }

    // Camera smooth wrap-around follow (with prev snapshot for fixed-step alpha interpolation)
    this.planet.capturePrevCamera();
    this.planet.followCamera(this.astronaut.x, this.astronaut.y - 9, dt, this.astronaut.grounded);
    this.planet.syncRenderCameraToCurrent();

    // Update Scout Beacon (local physics + 20Hz periscope)
    if (this.beacon.active && this.beacon.planetId === def.id) {
      if (this.beacon.updateOnPlanet(dt, grid, def.gravityScale)) {
        this.sound.playBeaconMeltdown();
        this.beaconTelemetry = null;
        this.hud.showToast('🔥 探测信标触及熔岩已熔毁回收（冷却 2.0s）');
      } else {
        if (this.planet.animTick % 3 === 0) this.refreshLocalBeaconPeriscope();
        if (this.planet.animTick % 6 === 0) this.syncLocalBeacon(false);
      }
    } else {
      this.beacon.tickCooldown(dt);
    }

    // Update Hover / Aim Micro-Telemetry (10Hz sampling + touch 1.5s auto-fade)
    this.updateMicroTelemetry(dt, updatedShoulder.x, updatedShoulder.y, snap.aimAngle, snap.touchRightActive);

    // Sync strong-light context (atmosphere + Scout Beacon) before interactable checks
    // so hidden Hollow steles only activate when illuminated by strong light
    const beaconOnPlanet = this.beacon.active && this.beacon.planetId === def.id;
    this.planet.syncStrongLightState(
      this.state.loop.phase,
      this.state.loop.elapsed,
      this.state.loop.progress,
      ambientHeat,
      this.beacon.active,
      beaconOnPlanet,
      this.beacon.x,
      this.beacon.y,
      this.beacon.state
    );

    // Check nearby interactables
    this.currentInteractable = this.planet.findNearestInteractable(
      this.astronaut.x,
      this.astronaut.y
    );

    // Outer-Wilds-style auto-resonance on Homeworld Memory Statue
    if (
      this.currentInteractable?.kind === 'memory_statue' &&
      this.log.launchCodeKnown &&
      !this.log.hasLinkedStatue
    ) {
      this.activateMemoryStatue();
    }

    if (snap.dozePressed) {
      const dozeCtx = this.getDozeContext();
      if (dozeCtx) {
        this.performDoze(dozeCtx.placeName, dozeCtx.safeX, dozeCtx.safeY);
      } else if (
        this.state.loop.phase === 'ACTIVE' &&
        this.activeOxygenVent &&
        !this.planet.isVentDozeSafe(this.activeOxygenVent)
      ) {
        this.hud.showToast('⚠ 该补氧晶簇位于易掩埋区域，无法安全打盹快进！');
      } else if (
        this.state.loop.phase !== 'ACTIVE' &&
        (this.activeOxygenVent ||
          this.currentInteractable?.kind === 'campfire' ||
          this.currentInteractable?.kind === 'ship')
      ) {
        this.hud.showToast('时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进');
      } else if (
        this.state.loop.phase === 'ACTIVE' &&
        this.currentInteractable?.kind === 'ship' &&
        this.planet.planetId === 'homeworld' &&
        !this.state.shipUnlocked
      ) {
        this.hud.showToast('飞船尚未解锁，请先输入发射密码或在篝火、补氧晶簇旁打盹快进');
      } else {
        this.hud.showToast('需在篝火、船舱或补氧晶簇旁才可打盹快进');
      }
    } else if (snap.interactPressed && this.currentInteractable) {
      this.handlePlanetInteract(this.currentInteractable);
    }
  }

  private updateSpaceMode(dt: number, modalOpen: boolean): void {
    const snap = this.input.sample(0, 0, modalOpen);
    this.clearMicroTelemetry();
    if (modalOpen) return;

    this.beacon.tickCooldown(dt);
    if (snap.beaconPressed) {
      if (this.beacon.active) this.recallBeacon(true);
      else this.hud.showToast('太空模式下无法发射探测信标（着陆后按 [B] 部署）');
    }

    if (snap.cycleTargetPressed) {
      this.cycleLockedTarget();
    }

    const lockedPlanet = this.solar.getPlanetById(this.lockedPlanetId);
    const hazard = this.ship.update(
      dt,
      {
        thrustX: snap.moveX,
        thrustY: snap.moveY,
        brakeHeld: snap.brakeHeld,
        matchVelocityPressed: snap.matchVelocityPressed,
      },
      this.solar,
      this.state.loop.progress,
      lockedPlanet
    );

    if (hazard) {
      this.hud.clearOxygenWarningToast();
      this.resetInputAndTouches();
      this.ship.syncPrev();
      this.solar.syncPrev();
      this.prevSpaceCamX = this.spaceCamX;
      this.prevSpaceCamY = this.spaceCamY;
      this.state.triggerSupernova(hazard);
      return;
    }

    if (this.ship.oxygen >= 35) {
      this.hud.clearOxygenWarningToast();
    }

    if (this.ship.oxygen < 25 && this.lowO2WarnCooldown <= 0) {
      this.lowO2WarnCooldown = 8;
      this.hud.showToast(
        '⚠ 飞船维生氧气偏低！请着陆壁炉星、沙漏星或冰彗星停机坪补氧',
        'oxygen-warning'
      );
    }

    this.prevSpaceCamX = this.spaceCamX;
    this.prevSpaceCamY = this.spaceCamY;
    const lerp = 1 - Math.exp(-6.5 * dt);
    this.spaceCamX += (this.ship.x - this.spaceCamX) * lerp;
    this.spaceCamY += (this.ship.y - this.spaceCamY) * lerp;

    // Notify Space pilot once outer White-Hole Debris erupts at 1:52 (beacon telemetry or unlocked knowledge)
    const debrisOpenNow = this.solar.isDebrisActive(this.state.loop.elapsed);
    if (debrisOpenNow && !this.wasDebrisOpen) {
      this.wasDebrisOpen = true;
      const beaconOnHollowBridge =
        this.beacon.active &&
        this.beacon.planetId === 'hollow' &&
        this.beacon.x >= 190 &&
        this.beacon.x <= 450 &&
        this.beacon.y <= 145;
      if (beaconOnHollowBridge) {
        this.syncRemoteBeaconTelemetry();
        this.sound.playBeaconChirp(true);
        this.hud.showToast('📡 封匣已抛射至外环残骸带！可前往外环对接扫描');
      } else if (this.log.getTimelineKnowledge().debris) {
        this.hud.showToast('✦ 1:52 外环白洞漂流残骸带现身！可锁定伴飞并按 [E] 对接');
      }
    }

    const interactTarget = this.getSpaceInteractTarget();
    if (snap.interactPressed && interactTarget) {
      const target = interactTarget;
      if (target.landable && target.id !== 'debris' && this.planet.manager.isLandable(target.id)) {
        if (target.scanClue) {
          this.log.discover(target.scanClue);
        }
        this.resetInputAndTouches();
        this.sound.playUiClick(false);
        const label =
          target.id === 'homeworld'
            ? '正在再入 壁炉星 大气层...'
            : `正在减速降落至 ${target.name} 地表...`;
        this.state.beginTransition('PLANET', label, target.id);
      } else if (target.id === 'debris') {
        if (!debrisOpenNow) {
          this.sound.playUiClick(true);
          this.hud.showDialogue({
            speaker: '飞船轨道扫描仪 · 外环奇点带',
            text: '【微弱白洞引力残波】此处存在与碎空星奇点相连的外环白洞出口，但当前尚无实体残骸抛射。',
          });
        } else {
          const isNew = this.log.discover('hollow_debris');
          if (!isNew) this.sound.playFrequencyChord('●-61', false);
          this.hud.showDialogue({
            speaker: '白洞漂流残骸 · 先民真钥档案',
            text: '【先民真钥已入库 · 同步收录备份频率 ●-61】经白洞抛射摔裂的奇点封匣显露最终铭文：“壁炉、沙漏、冰彗星三处残碑皆指向外环奇点。三频齐鸣仅能暂缓坍缩；唯有在寒核调谐台展开第四谐振槽并接入碎空频率「●-61」，以紫金引力虹吸桥平衡赫利俄斯，方能平息超新星、重塑黄金乡新生星环！”',
          });
        }
      } else {
        if (target.scanClue) {
          this.log.discover(target.scanClue);
        }
        if (target.id === 'comet') {
          const heat = this.solar.getPlanetAmbientHeat('comet');
          const heatDesc =
            heat >= 0.65
              ? '当前正处于恒星近星点高温窗口，表层万年玄冰剧烈融化！'
              : '当前位于远星点，表层万年玄冰致密封锁；推算每轮 1:05–2:05 掠过近星点时将自融。';
          this.hud.showDialogue({
            speaker: '飞船轨道扫描仪 · 冰彗星',
            text: `【轨道遥测已入库】${heatDesc}深层读数指向第三段共鸣频率「霜轨 ✦-82」与恒星回响调谐核心。`,
          });
        } else {
          this.hud.showDialogue({
            speaker: `飞船轨道扫描仪 · ${target.name}`,
            text: '【轨道遥测已入库】检测到地壳深处存在沉眠中的强引力奇点与熔岩蚀桥活动，极强潮汐扰动使当前无法安全降落。相关轨迹已记入推理星图。',
          });
        }
      }
    }
  }

  private getDozeContext(): {
    desktop: string;
    touch: string;
    placeName: string;
    safeX: number;
    safeY: number;
    viaPrimary: boolean;
  } | null {
    if (this.state.mode !== 'PLANET' || this.state.loop.phase !== 'ACTIVE') return null;
    const meta = this.planet.meta;

    if (this.currentInteractable?.kind === 'campfire') {
      return {
        desktop: '篝火打盹（快进 30s）',
        touch: '打盹 +30s',
        placeName: '篝火旁',
        safeX: meta.spawnX,
        safeY: meta.spawnY,
        viaPrimary: true,
      };
    }

    const onAlien = this.planet.planetId !== 'homeworld';
    if (
      this.currentInteractable?.kind === 'ship' &&
      (onAlien || (this.state.shipUnlocked && this.log.hasLinkedStatue))
    ) {
      return {
        desktop: '船舱打盹（快进 30s）',
        touch: '打盹 +30s',
        placeName: '飞船舱内',
        safeX: meta.shipX - 18,
        safeY: meta.shipY,
        viaPrimary: false,
      };
    }

    if (this.activeOxygenVent && this.planet.isVentDozeSafe(this.activeOxygenVent)) {
      return {
        desktop: '晶簇旁打盹（快进 30s）',
        touch: '晶簇打盹 +30s',
        placeName: this.activeOxygenVent.label,
        safeX: this.activeOxygenVent.x,
        safeY: this.activeOxygenVent.y,
        viaPrimary: false,
      };
    }

    return null;
  }

  private performDoze(placeLabel: string, safeX: number, safeY: number): void {
    if (this.state.loop.phase !== 'ACTIVE') {
      this.hud.showToast('时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进');
      return;
    }
    this.orreryScrubSec = null;
    this.logModal.clearScrub();

    const advanced = this.state.loop.fastForward(30);
    if (advanced <= 0) {
      this.resetInputAndTouches();
      this.sound.setSteamUpdraftActive(false);
      this.state.triggerSupernova('太阳坍缩并爆发超新星 — 记忆正在回溯');
      return;
    }

    // Synchronize solar system orbits, ambient heat AND current planet macroscopic time slice!
    this.solar.update(advanced);
    this.solar.syncPrev();
    const newHeat = this.solar.getPlanetAmbientHeat(this.planet.planetId);
    this.planet.fastForwardCurrentPlanet(this.state.loop.elapsed, newHeat);
    this.astronaut.ensureSafePosition(this.planet.grid, safeX, safeY);
    this.astronaut.oxygen = 100;
    this.astronaut.fuel = 100;
    this.hud.clearOxygenWarningToast();

    if (this.planet.planetId === 'comet') {
      this.wasCometPerihelion = newHeat >= COMET_MELT_HEAT_THRESHOLD;
    }

    // Also advance remote Scout Beacon planet idempotently on +30s doze!
    if (this.beacon.active && this.beacon.planetId) {
      this.beacon.planetId === this.planet.planetId ? this.syncLocalBeacon(true) : this.syncRemoteBeaconTelemetry();
    }

    // If fast-forward crossed 180s, trigger the normal supernova loop-end spectacle & reset
    if (this.state.loop.remaining <= 0) {
      this.resetInputAndTouches();
      this.sound.setSteamUpdraftActive(false);
      this.state.triggerSupernova('打盹跨越循环终点 — 太阳坍缩并爆发超新星，记忆正在回溯');
      return;
    }

    this.sound.playUiClick(true);

    const secs = Math.round(advanced);
    this.dozeOverlayTimer = 0.85;
    this.dozeOverlayLabel = `✦ 在${placeLabel}打盹 · 时间快进 +${secs} 秒...`;
    const extra =
      this.planet.planetId === 'hourglass'
        ? ` · ${this.getHourglassWindowLabel()}`
        : this.planet.planetId === 'comet'
          ? ` · ${this.getCometWindowLabel()}`
          : this.planet.planetId === 'hollow'
            ? ` · ${this.getHollowWindowLabel()}`
            : ' · 太阳系轨道同步推进';
    this.hud.showToast(
      `✦ 已快进 +${secs} 秒（剩余 ${this.state.loop.formatRemaining()}）${extra}`
    );
  }

  private handlePlanetInteract(item: PlanetInteractable): void {
    switch (item.kind) {
      case 'campfire':
        this.astronaut.oxygen = 100;
        this.astronaut.fuel = 100;
        if (this.state.loop.phase === 'ACTIVE') {
          this.performDoze('篝火旁', this.planet.meta.spawnX, this.planet.meta.spawnY);
        } else {
          this.hud.showDialogue({
            speaker: '篝火营地',
            text: '温暖的火光补满了你的喷气燃料。壁炉星地表自带可呼吸大气；一旦激活观测站记忆雕像开启 180 秒时间循环，还可在此打盹快进时间（+30 秒）！',
          });
        }
        break;

      case 'npc_ela':
        if (this.log.launchCodeKnown && this.log.hasLinkedStatue) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `你拿到发射密码 ${LAUNCH_CODE} 并且唤醒了古代雕像？快去发射台登船飞向沙漏星吧！对了，溪谷地下的地热腔里藏着先民留下的第一段共鸣频率，听说融化溪底薄冰就能借助水岩蒸汽飞上密龛！`,
          });
        } else if (this.log.launchCodeKnown) {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: `太棒了，密码就是 ${LAUNCH_CODE}！别忘了用采样枪融化观测站里面的薄冰门，先激活那尊古代记忆雕像，飞船安全锁才会放行起飞！`,
          });
        } else {
          this.hud.showDialogue({
            speaker: '领航员 艾拉',
            text: '早安，探险家！飞船的发射密码锁在东边山坡的村庄观测站里，可入口被滑坡金沙彻底堵死了。用你的采样枪（吸沙/融冰）清出一条路吧——放心，先民的古代遗迹基岩坚不可摧。对了，壁炉星地表空气充足，但下到深层洞穴或飞去外星时一定要留意氧气表！',
          });
        }
        break;

      case 'ship':
        this.log.discover('ship_locked');
        if (this.planet.planetId !== 'homeworld') {
          this.resetInputAndTouches();
          this.sound.playUiClick(false);
          this.state.beginTransition('SPACE', `主引擎点火 — 正在脱离${this.planet.def.name}...`);
          return;
        }
        if (this.state.shipUnlocked) {
          if (!this.log.hasLinkedStatue) {
            this.hud.showDialogue({
              speaker: '飞船中控系统 · 首次启航安全锁',
              text: '检测到尚未与东侧村庄观测站密室中的「古代记忆雕像」建立同步链接！请先清理西门沙堆进入观测站，融化薄冰激活记忆雕像后再登船起飞。',
            });
            this.hud.showToast('请先激活观测站内的古代记忆雕像，再登船起飞');
            return;
          }
          this.resetInputAndTouches();
          this.sound.playUiClick(false);
          this.state.beginTransition('SPACE', '主引擎点火 — 正在脱离壁炉星大气层...');
        } else {
          this.resetInputAndTouches();
          this.keypad.open(this.log.launchCodeKnown);
        }
        break;

      case 'obs_sensor_stele': {
        const lamp = this.planet.meta.sensors.find((s) => s.id === 'obs_sand_lamp');
        this.hud.showDialogue({
          speaker: '试验感应皿短碑',
          text: lamp?.active
            ? '“金沙已盈石皿，穹顶星图灯应声而亮。沙漏星神殿中的压重光门亦循此理。”'
            : '“以金沙注满脚下石皿，可点亮穹顶星图灯。”——试试切换采样枪为 [喷射模式]（右键或 Q 键），把刚吸进仓里的沙子喷入石槽吧！',
        });
        break;
      }

      case 'code_terminal': {
        const isNew = this.log.discover('launch_code');
        this.hud.showDialogue({
          speaker: '村庄观测站 · 发射密码终端',
          text: `【发射授权码：${LAUNCH_CODE}】已写入飞船推理日志！东侧隔间的薄冰后方供奉着「古代记忆雕像」，用采样枪的吸取/热流光束即可融化薄冰进入。`,
        });
        if (!isNew) {
          this.hud.showToast(`发射密码：${LAUNCH_CODE}（已记入日志）`);
        }
        break;
      }

      case 'memory_statue':
        this.activateMemoryStatue();
        break;

      case 'geothermal_stele':
        this.log.discover('geothermal_stele');
        this.hud.showDialogue({
          speaker: '古代相变石碑',
          text: '先民手记：“薄冰遇热化水，水触熔岩则凝为玄武岩桥，并激起足以托举身躯的炽热蒸汽。我们曾在熔池左上方凿出一间密龛，唯借蒸汽升力方可登临。”——抬头看看头顶溪底的薄冰吧！',
        });
        break;

      case 'homeworld_freq':
        this.log.discover('homeworld_freq');
        this.hud.showDialogue({
          speaker: '焰脉频率碑 · 共鸣符文 I',
          text: '【古代共鸣频率 I · 焰脉：▲-04】已记入飞船日志！铭文附注：“若想踏足冰彗星深处的寒核圣殿，记住方才水与熔岩赋予你的玄武岩桥与蒸汽之翼——那是冰与火交汇的唯一阶梯。”',
        });
        break;

      case 'ruin_chronicle':
        this.log.discover('ruin_chronicle');
        this.hud.showDialogue({
          speaker: '太阳系星图残碑',
          text: `恒星赫利俄斯每 ${LOOP_DURATION_SECONDS} 秒走向寂灭。先民在三处奇观埋下共鸣频率：壁炉星地热腔藏有「焰脉」、沙漏星流沙神殿封存「流沙」、冰彗星近星融开的寒核中藏有「霜轨」与终局调谐核心。至于外环的碎空星，其重力奇点仍在沉眠。继续向右前行，即可环绕星球回到篝火营地。`,
        });
        break;

      // ===== Hourglass Planet Interactables =====
      case 'hg_obs_stele':
        this.log.discover('hourglass_surface');
        this.hud.showDialogue({
          speaker: '沙漏星 · 先民观测碑',
          text: '“无氧沙海之上，天穹裂隙每 180 秒倾泻不绝。早窗下殿畅通，中窗流沙筑坡可登高台，晚窗 1:55 后东侧巨沙丘抽空，逆向漏斗塔将重见天日。”（可在飞船舱内或中/上层安全补氧晶簇旁按 C 打盹快进，观察不同时间窗！）',
        });
        break;

      case 'hg_guide_stele':
        this.log.discover('hourglass_hall');
        this.hud.showDialogue({
          speaker: '流沙神殿 · 导沙实验手记碑',
          text: '“中殿正中立有不朽分流楔石，默认七成半沙流倾向右翼填埋下殿，唯余少量落入左秤感应皿。若在楔石右侧喷沙筑堤改道，或直接吸取右翼金沙注入左皿（满 420 粒），上殿古代光门便会洞开！”',
        });
        break;

      case 'hg_freq_stele':
        this.log.discover('hourglass_freq');
        this.hud.showDialogue({
          speaker: '流沙频率碑 · 共鸣符文 II',
          text: '【古代共鸣频率 II · 流沙：◆-19】已记入飞船日志！旁侧星象铭文刻道：“循大椭圆轨道巡行的冰彗星将于每轮 1:05–2:05 贴近赫利俄斯，炽热星光会自行融穿其北裂隙的万年玄冰。”',
        });
        break;

      case 'hg_tower_scroll':
        this.log.discover('hourglass_tower');
        this.hud.showDialogue({
          speaker: '逆向漏斗塔 · 先民时间回溯残卷',
          text: '“巨沙丘抽空之时，这座尖塔便为迟来的探索者敞开。我们立下三段共鸣频率，正是为了在 180 秒坍缩之前于冰彗星寒核奏响回响、定格星云。”——沿西侧地下坡道可直抵上殿光门外侧回廊！',
        });
        break;

      // ===== Ice Comet Interactables =====
      case 'comet_obs_stele': {
        this.log.discover('comet_surface');
        const heat = this.solar.getPlanetAmbientHeat('comet');
        const statusNote =
          heat >= 0.65
            ? '【当前已进入近星点融冰窗口】北裂隙万年玄冰正在融穿泄洪，快下入中层融开薄冰栓引水浇灭熔岩！'
            : this.state.loop.elapsed > 125
              ? '【近星点已过】北裂隙已融通且中层冰槽留有蓄水，可立即下入地核完成终局冲刺！'
              : '【当前处于远星冰封态】可在飞船旁或东侧裂隙口补氧晶簇旁按 [C] 打盹快进至 1:05 左右，迎接近星点融冰窗口！';
        this.hud.showDialogue({
          speaker: '冰彗星 · 冰壳观测台终端',
          text: `“北裂隙被致密的万年玄冰封锁，采样枪热束无法融化。唯待循环 1:05–2:05 掠过恒星近星点时，炽热星光方能融穿冰塞、灌满中层蓄水槽。切记融开中层薄冰栓，让冰水直浇地核熔岩海以凝出玄武岩桥与登顶蒸汽柱！”${statusNote}`,
        });
        break;
      }

      case 'comet_freq_stele':
        this.log.discover('comet_core_freq');
        this.hud.showDialogue({
          speaker: '霜轨频率碑 · 共鸣符文 III',
          text: '【古代共鸣频率 III · 霜轨：✦-82】已记入飞船日志！你已乘水岩蒸汽之翼登临寒核圣殿——右侧即是汇聚三段共鸣频率的「恒星回响调谐核心」。若尚未集齐其他两段频率，可从东侧已解封的光门安全返回飞船！',
        });
        break;

      case 'echo_core_console':
        this.log.discover('echo_core');
        this.resetInputAndTouches();
        this.sound.playUiClick(true);
        this.endgameConsole.open();
        break;

      case 'hw_hollow_tablet':
        this.log.discover('hollow_dormancy_log');
        this.hud.showDialogue({
          speaker: '沉沙密室 · 碎空奇点残碑',
          text: '【碎空星伏笔 I 已入库】碑文刻录着先民对外环碎空星的观测：“我们在碎空星地核监测到沉眠中的微型引力奇点。它与赫利俄斯 180 秒脉动同频，待红巨星潮汐临界，表层熔蚀古桥将松动崩塌。”',
        });
        break;

      case 'comet_hollow_archive':
        this.log.discover('hollow_tidal_archive');
        this.hud.showDialogue({
          speaker: '寒核密室 · 碎空潮汐档案碑',
          text: '【碎空星伏笔 III 已入库】双联水汽光门后的密藏档案记载：“先民在冰彗星寒核布设回响场以缓冲外环潮汐。当奇点从休眠苏醒，碎空星的崩塌古桥将敞开通往奇点圣殿的裂隙。”',
        });
        break;

      case 'hg_hollow_seal':
        this.log.discover('hollow_gravity_seal');
        this.hud.showDialogue({
          speaker: '沙下秘室 · 碎空引力碑文',
          text: '【碎空星伏笔 II 已入库】先民在此封存了外环重力测绘：“碎空星深层遗迹存在局部反重力奇点场，令行者与砂石倒悬于穹顶；控制台早已为它预留第四枚圆环符文（●）。”',
        });
        break;

      case 'hw_sunwell_stele':
        this.hud.showDialogue({
          speaker: '日晷密室 · 星光刻铭碑',
          text: '“白昼拨去天窗金沙可引恒星直射，入夜则唯借探测信标强光替日开闸。若密室光门闭合，向门楣水晶窗内侧抛射信标即可重开。”——附注：地热腔东壁薄冰后方沉睡着一尊磷光残碑，唯有强光照射方显真容！',
        });
        break;

      // ===== Hollow Planet Interactables =====
      case 'hollow_surface_stele':
        this.log.discover('hollow_surface');
        this.hud.showDialogue({
          speaker: '碎空星 · 熔核悬桥观测碑',
          text: '“无氧碎壳之上，三跨脆蚀古岩悬桥正遭上方熔岩持续滴蚀，且将于每轮 1:45 潮汐脉冲中彻底崩落奇点、砸穿下方圣殿顶盖。若在桥面喷覆厚沙隔热（或融开桥头薄冰水囊凝出玄武岩盾），便可抢在崩塌前驰抵东侧熔核天文台！”',
        });
        break;

      case 'hollow_obs_stele':
        this.log.discover('hollow_observatory');
        this.hud.showDialogue({
          speaker: '熔核天文台 · 奇点抛射录',
          text: '“天文台东端地板留有一道 6px 窄缝（足下安稳，唯探测信标可直落下方暗腔）。投入信标照亮暗腔薄冰水袋与熔岩铁栅，隔缝融冰起汽触发汽压皿，即可提前敞开西下方维护光门直抵奇点圣殿！另记：1:45 断桥时中跨焊死的奇点封匣将被黑洞吞噬并抛射向外环。”',
        });
        break;

      case 'hollow_freq_stele':
        this.log.discover('hollow_freq');
        this.hud.showDialogue({
          speaker: '碎空频率碑 · 共鸣符文 IV',
          text: '【古代共鸣频率 IV · 碎空：●-61】已记入飞船日志！你已借奇点中央反重力升流区无耗燃料登临圣殿西台。沿东侧阶梯可直通维护光门安全返回天文台与飞船。',
        });
        break;
    }
  }

  private handleSingularityContact(): void {
    this.hud.clearOxygenWarningToast();
    this.resetInputAndTouches();
    this.sound.setSteamUpdraftActive(false);
    this.sound.playWhiteHoleWarp();
    this.planet.capturePrevCamera();
    this.planet.syncRenderCameraToCurrent();
    this.astronaut.syncPrev();
    this.state.beginTransition('SPACE', '✦ 奇点白洞跃迁 — 正在抛射至外环残骸带...', undefined, true);
  }

  private activateMemoryStatue(): void {
    const activated = this.state.triggerMemoryLink();
    const gateOpened = this.planet.openObservatoryEastGate();
    if (gateOpened) {
      this.sound.playGateToggle(true);
    }
    if (activated) {
      this.hud.showToast(
        `✦ 记忆雕像已激活！${LOOP_DURATION_SECONDS} 秒时间循环启动 · 东侧光门已解封`
      );
      this.hud.showDialogue({
        speaker: '古代记忆雕像 · 记忆同步完成',
        text: `雕像的三只眼睛骤然亮起青紫色光芒，你的记忆被刻录进古代时间回溯场！恒星赫利俄斯 ${LOOP_DURATION_SECONDS} 秒倒计时正式启动——观测站东门也随之解封。每当超新星吞没星系，万物重置，唯有飞船日志中的知识伴你归来。`,
      });
    } else if (gateOpened) {
      this.hud.showToast('✦ 观测站东侧古代光门已从内侧解封！');
      this.hud.showDialogue({
        speaker: '古代记忆雕像',
        text: '雕像再次与你共鸣，观测站东侧古代光门已缓缓开启。你可以从东门直通星图残碑与环星步道。',
      });
    } else {
      this.hud.showDialogue({
        speaker: '古代记忆雕像',
        text: '雕像正与你的飞船日志保持共振。无论超新星重置世界多少次，你发现的密码、线索与共鸣频率都将伴随你归来。',
      });
    }
  }

  private getSpaceInteractTarget(): PlanetBody | null {
    return this.solar.resolveInteractTarget(this.ship.x, this.ship.y, this.lockedPlanetId);
  }

  private setInteractLabels(
    desktop: string | null,
    secondary: string | null,
    touch: string | null,
    touchDoze: string | null
  ): {
    desktop: string | null;
    secondary: string | null;
    touch: string | null;
    touchDoze: string | null;
  } {
    const out = this.interactLabelsOut;
    out.desktop = desktop;
    out.secondary = secondary;
    out.touch = touch;
    out.touchDoze = touchDoze;
    return out;
  }

  private getInteractLabels(): {
    desktop: string | null;
    secondary: string | null;
    touch: string | null;
    touchDoze: string | null;
  } {
    if (this.state.mode === 'SPACE') {
      const p = this.getSpaceInteractTarget();
      if (!p) return this.setInteractLabels(null, null, null, null);
      if (p.id === 'debris') {
        return this.solar.isDebrisActive(this.state.loop.elapsed)
          ? this.setInteractLabels('对接扫描 · 白洞漂流残骸', null, '对接', null)
          : this.setInteractLabels('轨道扫描 · 外环奇点带', null, '扫描', null);
      }
      if (p.landable && this.planet.manager.isLandable(p.id)) {
        return this.setInteractLabels(`着陆 · ${p.name}`, null, '着陆', null);
      }
      return this.setInteractLabels(`轨道扫描 · ${p.name}`, null, '扫描', null);
    }

    if (this.state.mode !== 'PLANET') {
      return this.setInteractLabels(null, null, null, null);
    }

    const activeLoop = this.state.loop.phase === 'ACTIVE';
    const dozeCtx = this.getDozeContext();
    const secondary = dozeCtx && !dozeCtx.viaPrimary ? dozeCtx.desktop : null;
    const touchDoze = dozeCtx && !dozeCtx.viaPrimary ? dozeCtx.touch : null;

    if (!this.currentInteractable) {
      return this.setInteractLabels(null, secondary, null, touchDoze);
    }

    const kind = this.currentInteractable.kind;
    if (kind === 'ship') {
      const onAlien = this.planet.planetId !== 'homeworld';
      const canLaunch = onAlien || (this.state.shipUnlocked && this.log.hasLinkedStatue);
      if (canLaunch) {
        return this.setInteractLabels(
          onAlien ? `登船升空（离开${this.planet.def.shortName}）` : '登船起飞（进入太阳系）',
          secondary,
          '登船',
          touchDoze
        );
      }
      return this.state.shipUnlocked && !this.log.hasLinkedStatue
        ? this.setInteractLabels('查看飞船（需先激活记忆雕像）', null, '查看飞船', null)
        : this.setInteractLabels('输入飞船发射密码', null, '输入密码', null);
    }
    if (kind === 'campfire') {
      return activeLoop
        ? this.setInteractLabels('篝火打盹（快进 30s）', null, '打盹 +30s', null)
        : this.setInteractLabels('靠近篝火（补满燃料）', null, '篝火', null);
    }

    let desktop: string;
    let touch: string;
    switch (kind) {
      case 'npc_ela': desktop = '与 领航员艾拉 对话'; touch = '对话'; break;
      case 'obs_sensor_stele': desktop = '阅读 试验感应皿短碑'; touch = '阅读'; break;
      case 'code_terminal': desktop = '扫描 发射密码终端'; touch = '扫描'; break;
      case 'memory_statue':
        desktop = this.log.hasLinkedStatue ? '观察 古代记忆雕像' : '激活 古代记忆雕像';
        touch = this.log.hasLinkedStatue ? '扫描' : '激活雕像';
        break;
      case 'geothermal_stele': desktop = '扫描 古代相变石碑'; touch = '扫描'; break;
      case 'homeworld_freq': desktop = '扫描 焰脉频率碑（▲-04）'; touch = '收录频率'; break;
      case 'ruin_chronicle': desktop = '扫描 太阳系星图残碑'; touch = '扫描'; break;
      case 'hg_obs_stele': desktop = '扫描 沙漏星观测碑'; touch = '扫描'; break;
      case 'hg_guide_stele': desktop = '扫描 导沙实验手记碑'; touch = '扫描'; break;
      case 'hg_freq_stele': desktop = '扫描 流沙频率碑（◆-19）'; touch = '收录频率'; break;
      case 'hg_tower_scroll': desktop = '阅读 先民时间回溯残卷'; touch = '阅读'; break;
      case 'comet_obs_stele': desktop = '扫描 冰壳观测台终端'; touch = '扫描'; break;
      case 'comet_freq_stele': desktop = '扫描 霜轨频率碑（✦-82）'; touch = '收录频率'; break;
      case 'echo_core_console': desktop = '激活 恒星回响调谐核心'; touch = '调谐核心'; break;
      case 'comet_exit_switch': desktop = '开启 圣殿返程光门'; touch = '开光门'; break;
      case 'hw_hollow_tablet': desktop = '扫描 碎空奇点残碑'; touch = '扫描'; break;
      case 'comet_hollow_archive': desktop = '扫描 碎空潮汐档案碑'; touch = '扫描'; break;
      case 'hg_hollow_seal': desktop = '扫描 碎空引力碑文'; touch = '扫描'; break;
      case 'hw_sunwell_stele': desktop = '阅读 星光刻铭碑'; touch = '阅读'; break;
      case 'hollow_surface_stele': desktop = '扫描 熔核悬桥观测碑'; touch = '扫描'; break;
      case 'hollow_obs_stele': desktop = '扫描 熔核天文台档案碑'; touch = '扫描'; break;
      case 'hollow_freq_stele': desktop = '扫描 碎空频率碑（●-61）'; touch = '收录频率'; break;
    }
    return this.setInteractLabels(desktop, secondary, touch, touchDoze);
  }

  private clearMicroTelemetry(): void {
    this.microTelemetryState = null;
    this.touchTelemetryFadeTimer = 0;
    this.wasTouchRightActive = false;
  }

  private recallBeacon(withFeedback: boolean): void {
    if (!this.beacon.active) return;
    this.beacon.recall();
    this.beaconTelemetry = null;
    this.remoteSyncAccum = 0;
    if (withFeedback) {
      this.sound.playBeaconChirp(false);
      this.hud.showToast('📡 已收回探测信标');
    }
  }

  private syncLocalBeacon(drawPeriscope: boolean): void {
    this.beaconTelemetry = this.beacon.evaluateTelemetry(
      this.planet.grid,
      this.planet.meta,
      this.solar.getPlanetAmbientHeat(this.planet.planetId),
      this.state.loop.elapsed
    );
    if (drawPeriscope) this.refreshLocalBeaconPeriscope();
  }

  private refreshLocalBeaconPeriscope(): void {
    if (!this.beacon.active || this.beacon.planetId !== this.planet.planetId) return;
    const peri = this.hud.getPeriscopeBuffer();
    this.beacon.renderPeriscope(
      peri.buf32,
      this.planet.grid,
      this.planet.def.theme,
      this.planet.animTick,
      this.state.loop.progress,
      this.planet.atmosphere
    );
    peri.flush();
  }

  private syncRemoteBeaconTelemetry(): void {
    if (!this.beacon.active || !this.beacon.planetId) return;
    const pid = this.beacon.planetId;
    const heat = this.solar.getPlanetAmbientHeat(pid);
    const cached = this.planet.manager.getCachedState(pid);
    if (!cached) return;
    this.beaconTelemetry = this.beacon.evaluateRemoteTelemetry(
      cached.grid,
      cached.meta,
      heat,
      this.state.loop.elapsed,
      cached.lastSyncedElapsed
    );
  }

  private updateMicroTelemetry(
    dt: number,
    shoulderX: number,
    shoulderY: number,
    aimAngle: number,
    touchRightActive: boolean
  ): void {
    const isTouch = this.input.isTouchDevice;

    if (isTouch) {
      if (touchRightActive) {
        this.touchTelemetryFadeTimer = 1.5;
      } else {
        if (this.touchTelemetryFadeTimer > 0) {
          this.touchTelemetryFadeTimer = Math.max(0, this.touchTelemetryFadeTimer - dt);
          if (this.touchTelemetryFadeTimer <= 0) {
            this.microTelemetryState = null;
          } else if (this.microTelemetryState) {
            this.microTelemetryState = {
              ...this.microTelemetryState,
              fading: this.touchTelemetryFadeTimer <= 0.35,
            };
          }
        }
        this.wasTouchRightActive = false;
        return;
      }
    }

    const justStartedTouch = isTouch && touchRightActive && !this.wasTouchRightActive;
    this.wasTouchRightActive = isTouch && touchRightActive;

    // Strict 10Hz sampling (every 6 frames) unless touch aiming just began
    if (!justStartedTouch && this.planet.animTick % 6 !== 0) {
      return;
    }

    const grid = this.planet.grid;
    if (!isTouch) {
      const mouse = this.input.getMouseScreenPos();
      if (mouse) {
        const mw = this.planet.screenToWorld(mouse.sx, mouse.sy);
        const ms = this.planet.sampleMicroTelemetry(mw.wx, mw.wy);
        if (ms) {
          this.microTelemetryState = {
            ...ms,
            clientX: mouse.clientX,
            clientY: mouse.clientY,
            fading: false,
            isTouch: false,
          };
          return;
        }
      }
    }

    const aimHit = this.gun.probeAimRay(grid, shoulderX, shoulderY, aimAngle);
    const rs = this.planet.sampleMicroTelemetry(aimHit.wx, aimHit.wy);
    if (rs) {
      const sp = this.planet.worldToScreen(aimHit.wx, aimHit.wy);
      const cl = this.input.internalToClient(sp.sx, sp.sy);
      this.microTelemetryState = { ...rs, clientX: cl.clientX, clientY: cl.clientY, fading: false, isTouch };
      if (isTouch) this.touchTelemetryFadeTimer = 1.5;
    } else if (!isTouch) {
      this.microTelemetryState = null;
    } else if (this.microTelemetryState) {
      // On touch, right-stick auto-fires vacuum/melt which consumes targeted sand/ice;
      // preserve the last hit pill smoothly while held, then auto-fade 1.5s after release.
      this.microTelemetryState = { ...this.microTelemetryState, fading: false };
    }
  }

  private shouldRenderSpace(): boolean {
    if (this.state.mode === 'SPACE') return true;
    if (this.state.mode === 'TRANSITION' && this.state.transition) {
      return (
        (this.state.transition.swapped && this.state.transition.to === 'SPACE') ||
        (!this.state.transition.swapped && this.state.transition.from === 'SPACE')
      );
    }
    if (this.state.mode === 'SUPERNOVA' && this.state.supernova) {
      return !this.state.supernova.resetDone && this.state.supernova.originMode === 'SPACE';
    }
    return false;
  }

  private getSpaceTelemetry(): string | null {
    if (this.state.mode !== 'SPACE') {
      this.cachedSpaceTelemetry = null;
      this.lastSpaceTelLockedId = undefined;
      this.lastSpaceTelMatching = null;
      this.lastSpaceTelTouch = null;
      this.lastSpaceTelSoiSync = null;
      this.lastSpaceTelSoiId = null;
      return null;
    }
    const matching = this.ship.isMatchingVelocity;
    const isTouch = this.input.isTouchDevice;
    const soiSync = this.ship.soiWeight >= SOI_SYNC_THRESHOLD && this.ship.soiPlanet !== null;
    const soiPlanetId = soiSync && this.ship.soiPlanet ? this.ship.soiPlanet.id : null;
    // Throttle numeric velocity/distance to 10Hz (every 6 ticks), or refresh immediately on target/mode change
    if (
      this.cachedSpaceTelemetry !== null &&
      this.lockedPlanetId === this.lastSpaceTelLockedId &&
      matching === this.lastSpaceTelMatching &&
      isTouch === this.lastSpaceTelTouch &&
      soiSync === this.lastSpaceTelSoiSync &&
      soiPlanetId === this.lastSpaceTelSoiId &&
      this.uiTick % 6 !== 0
    ) {
      return this.cachedSpaceTelemetry;
    }
    this.lastSpaceTelLockedId = this.lockedPlanetId;
    this.lastSpaceTelMatching = matching;
    this.lastSpaceTelTouch = isTouch;
    this.lastSpaceTelSoiSync = soiSync;
    this.lastSpaceTelSoiId = soiPlanetId;
    const locked = this.solar.getPlanetById(this.lockedPlanetId);
    if (locked) {
      const dist = Math.round(Math.hypot(locked.x - this.ship.x, locked.y - this.ship.y));
      const relV = Math.hypot(this.ship.vx - locked.vx, this.ship.vy - locked.vy).toFixed(1);
      const statusTag = matching
        ? ' · 匹配速度中'
        : soiSync && soiPlanetId === locked.id
          ? ' · 伴飞同步'
          : '';
      this.cachedSpaceTelemetry = `◎ 锁定：${locked.shortName} | 距离 ${dist}m | 相对速度 ${relV} m/s${statusTag}`;
      return this.cachedSpaceTelemetry;
    }
    if (soiSync && this.ship.soiPlanet) {
      const sp = this.ship.soiPlanet;
      const relV = Math.hypot(this.ship.vx - sp.vx, this.ship.vy - sp.vy).toFixed(1);
      this.cachedSpaceTelemetry = `◎ 伴飞同步：${sp.shortName} | 相对速度 ${relV} m/s`;
      return this.cachedSpaceTelemetry;
    }
    const absV = Math.hypot(this.ship.vx, this.ship.vy).toFixed(1);
    const hint = isTouch ? '点按天体或[锁定目标]' : '点击天体或按 [T] 锁定';
    this.cachedSpaceTelemetry = `未锁定目标（${hint}）| 航速 ${absV} m/s`;
    return this.cachedSpaceTelemetry;
  }

  private syncUI(): void {
    const isEnding = this.state.mode === 'ENDING';
    if (isEnding !== this.lastEndingClass) {
      this.lastEndingClass = isEnding;
      document.body.classList.toggle('ending-active', isEnding);
    }

    const inSpace = this.state.mode === 'SPACE';
    const renderSpace = this.shouldRenderSpace();
    if (renderSpace !== this.lastSpaceBodyClass) {
      this.lastSpaceBodyClass = renderSpace;
      document.body.classList.toggle('space-mode', renderSpace);
    }

    const labels = this.getInteractLabels();
    const lockedPlanet = inSpace ? this.solar.getPlanetById(this.lockedPlanetId) : null;
    const oxygenStatus: OxygenStatus = inSpace ? 'space' : this.astronaut.oxygenStatus;
    const planetSubStatus = !inSpace
      ? this.planet.planetId === 'hourglass'
        ? this.getHourglassWindowLabel()
        : this.planet.planetId === 'comet'
          ? this.getCometWindowLabel()
          : this.planet.planetId === 'hollow'
            ? this.getHollowWindowLabel()
            : null
      : null;

    const timelineKnowledge = this.log.getTimelineKnowledge();
    const modalOpen = this.keypad.isOpen || this.endgameConsole.isOpen || this.logModal.isOpen;

    const hudBeacon = this.hudBeaconOut;
    hudBeacon.mode = 'hidden';
    hudBeacon.state = undefined;
    hudBeacon.statusText = undefined;
    hudBeacon.remoteLabel = undefined;
    hudBeacon.alert = undefined;
    if (this.state.mode === 'PLANET' && this.beacon.active && this.beacon.planetId) {
      if (this.beacon.planetId === this.planet.planetId) {
        hudBeacon.mode = 'live';
        hudBeacon.state = this.beacon.state;
        hudBeacon.statusText = this.beaconTelemetry?.localStatus ?? '信号稳定';
        hudBeacon.alert = this.beaconTelemetry?.alert;
      } else {
        const remoteDef = this.planet.manager.getDefinition(this.beacon.planetId);
        const remoteName = remoteDef ? remoteDef.shortName : this.beacon.planetId;
        const tag = this.beaconTelemetry?.spaceTag ?? '📡 信标在线';
        hudBeacon.mode = 'remote';
        hudBeacon.remoteLabel = `${remoteName} · ${tag.replace(/^📡\s*/, '')}`;
        hudBeacon.alert = this.beaconTelemetry?.alert;
      }
    }

    const hd = this.hudDataOut;
    hd.mode = this.state.mode;
    hd.planetName = this.planet.def.shortName;
    hd.planetSubStatus = planetSubStatus;
    hd.oxygen = inSpace ? this.ship.oxygen : this.astronaut.oxygen;
    hd.oxygenStatus = oxygenStatus;
    hd.inSteamUpdraft = !inSpace && this.astronaut.inSteamUpdraft;
    hd.inAntigravity = !inSpace && this.astronaut.inAntigravity;
    hd.fuel = inSpace ? this.ship.fuel : this.astronaut.fuel;
    hd.sand = this.gun.sandStored;
    hd.maxSand = this.gun.maxSand;
    hd.gunMode = this.input.gunMode;
    hd.audioMuted = this.sound.isMuted;
    hd.loopPhase = this.state.loop.phase;
    hd.loopProgress = this.state.loop.progress;
    hd.loopRemainingText = this.state.loop.formatRemaining();
    hd.loopCritical = this.state.loop.isCritical;
    hd.loopCount = this.log.loopCount;
    hd.timelineHourglass = timelineKnowledge.hourglass;
    hd.timelineComet = timelineKnowledge.comet;
    hd.timelineHollow = timelineKnowledge.hollow;
    hd.timelineDebris = timelineKnowledge.debris;
    hd.orreryScrubSec = inSpace && this.state.loop.phase === 'ACTIVE' ? this.orreryScrubSec : null;
    hd.hasUnreadLog = this.log.hasUnread;
    hd.interactPrompt = labels.desktop;
    hd.secondaryPrompt = labels.secondary;
    hd.modalOpen = modalOpen;
    hd.spaceTelemetry = this.getSpaceTelemetry();
    hd.spaceMatching = inSpace && this.ship.isMatchingVelocity;
    hd.beacon = hudBeacon;
    this.hud.update(hd);

    this.hud.updateMicroTelemetry(
      this.state.mode === 'PLANET' && !modalOpen ? this.microTelemetryState : null
    );

    const ts = this.touchSyncOut;
    ts.mode = this.state.mode;
    ts.gunMode = this.input.gunMode;
    ts.interactTouchLabel = labels.touch;
    ts.dozeTouchLabel = labels.touchDoze;
    ts.lockedTargetShortName = lockedPlanet ? lockedPlanet.shortName : null;
    ts.beaconActive = this.beacon.active;
    ts.beaconCooldown = this.beacon.cooldown > 0;
    this.touchUI.sync(ts);
  }

  private render(alpha = 1): void {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    if (this.state.mode === 'ENDING' && this.state.ending) {
      this.endingScene.render(
        ctx,
        cw,
        ch,
        this.solar,
        this.state.ending.elapsed,
        this.state.ending.kind
      );
      return;
    }

    const renderSpace = this.shouldRenderSpace();

    if (renderSpace) {
      this.renderSpaceView(ctx, cw, ch, alpha);
    } else {
      this.renderPlanetView(ctx, cw, ch, alpha);
    }

    const overlayCenterY = this.layout.isPortrait
      ? this.layout.vpY + this.layout.vpH * 0.5
      : ch * 0.5;
    const overlayFontBase = this.layout.isPortrait ? Math.min(cw, this.layout.vpH) : cw;

    // Smooth Doze / Time Fast-Forward Overlay
    if (this.dozeOverlayTimer > 0) {
      const p = 1 - this.dozeOverlayTimer / 0.85;
      const alpha = Math.sin(p * Math.PI) * 0.78;
      ctx.fillStyle = `rgba(6, 10, 24, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
      if (alpha > 0.25) {
        ctx.fillStyle = `rgba(235, 224, 255, ${Math.min(1, alpha * 1.3).toFixed(3)})`;
        ctx.font = `bold ${Math.max(13, Math.floor(overlayFontBase * 0.022))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(this.dozeOverlayLabel, cw * 0.5, overlayCenterY, cw * 0.9);
      }
    }

    // Atmosphere / White-Hole Warp Transition Overlay
    if (this.state.mode === 'TRANSITION' && this.state.transition) {
      const tr = this.state.transition;
      const p = tr.progress;
      if (tr.whiteHole) {
        // 0.00..0.42 ramp to full cover, 0.42..0.58 100% opaque violet-white plateau (zero swap flash!), 0.58..1.00 fade out
        const veilAlpha = p < 0.42 ? p / 0.42 : p <= 0.58 ? 1 : Math.max(0, (1 - p) / 0.42);
        const maxR = Math.hypot(cw, ch) * 0.75;
        const flashR = Math.max(12, maxR * (p < 0.5 ? 0.18 + p * 1.9 : 1.15 - (p - 0.5) * 0.6));
        const g = ctx.createRadialGradient(cw * 0.5, overlayCenterY, flashR * 0.08, cw * 0.5, overlayCenterY, flashR);
        g.addColorStop(0, `rgba(252, 244, 255, ${veilAlpha.toFixed(3)})`);
        g.addColorStop(0.45, `rgba(182, 126, 255, ${(veilAlpha * 0.96).toFixed(3)})`);
        g.addColorStop(1, `rgba(26, 12, 62, ${(veilAlpha * 0.94).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, cw, ch);
        if (veilAlpha >= 0.98) {
          ctx.fillStyle = 'rgba(244, 232, 255, 0.98)';
          ctx.fillRect(0, 0, cw, ch);
        }
        if (veilAlpha > 0.35) {
          ctx.fillStyle = veilAlpha > 0.85 ? '#26124d' : `rgba(255, 245, 255, ${veilAlpha.toFixed(3)})`;
          ctx.font = `bold ${Math.max(13, Math.floor(overlayFontBase * 0.022))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(tr.label, cw * 0.5, overlayCenterY, cw * 0.9);
        }
      } else {
        const alpha = p < 0.5 ? p * 2 : (1 - p) * 2;
        ctx.fillStyle = `rgba(5, 10, 22, ${Math.min(1, alpha)})`;
        ctx.fillRect(0, 0, cw, ch);
        if (alpha > 0.35) {
          ctx.fillStyle = `rgba(225, 245, 255, ${alpha})`;
          ctx.font = `bold ${Math.max(13, Math.floor(overlayFontBase * 0.022))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(tr.label, cw * 0.5, overlayCenterY, cw * 0.9);
        }
      }
    }

    // Supernova Shockwave & Memory Rewind Overlay
    // 0.00..0.68: shockwave over frozen origin scene + whiteout ramps to alpha = 1.0
    // 0.68..0.80: 100% opaque cover while world resets cleanly to Homeworld camp at p >= 0.74
    // 0.80..1.00: smooth fade-out revealing the freshly reset camp (zero pre-cover camp flash!)
    if (this.state.mode === 'SUPERNOVA' && this.state.supernova) {
      const sn = this.state.supernova;
      const p = Math.max(0, Math.min(1, sn.progress));

      if (!sn.resetDone) {
        const shockP = Math.min(1, p / 0.68);
        const maxR = Math.hypot(cw, ch) * 0.85;
        const r = Math.min(maxR, (0.04 + shockP * 1.45) * maxR);

        const grad = ctx.createRadialGradient(
          cw * 0.5,
          overlayCenterY,
          r * 0.1,
          cw * 0.5,
          overlayCenterY,
          Math.max(1, r)
        );
        grad.addColorStop(0, `rgba(235, 252, 255, ${Math.min(1, shockP * 1.6)})`);
        grad.addColorStop(0.55, `rgba(110, 200, 255, ${Math.min(0.95, shockP * 1.4)})`);
        grad.addColorStop(1, 'rgba(30, 60, 140, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);
      }

      let veilAlpha = 0;
      if (p <= 0.68) {
        if (p > 0.32) {
          veilAlpha = Math.min(1, (p - 0.32) / 0.36);
        }
      } else if (p <= 0.8) {
        veilAlpha = 1;
      } else {
        const outT = (p - 0.8) / 0.2;
        veilAlpha = 1 - outT * outT * (3 - 2 * outT);
      }

      if (veilAlpha > 0.001) {
        ctx.fillStyle = `rgba(240, 250, 255, ${veilAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, cw, ch);

        ctx.fillStyle = `rgba(14, 24, 48, ${veilAlpha.toFixed(3)})`;
        ctx.font = `bold ${Math.max(14, Math.floor(overlayFontBase * 0.024))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(sn.reason, cw * 0.5, overlayCenterY, cw * 0.9);
      }
    }
  }

  private renderPlanetView(ctx: CanvasRenderingContext2D, cw: number, ch: number, alpha: number): void {
    const aimAngle = this.input.getCurrentAimAngle();
    const modalOpen = this.keypad.isOpen || this.endgameConsole.isOpen || this.logModal.isOpen;
    const interpAlpha = modalOpen || this.state.mode !== 'PLANET' ? 1 : alpha;

    const vp = this.computePlanetViewport(cw, ch);
    this.planet.setViewportSize(vp.logicalW, vp.logicalH);

    const ambientHeat = this.solar.getPlanetAmbientHeat(this.planet.planetId);
    const grid = this.planet.grid;
    const beaconOnPlanet = this.beacon.active && this.beacon.planetId === this.planet.planetId;
    const interpBeaconX = beaconOnPlanet
      ? grid.wrapX(
          this.beacon.prevX + grid.shortestDeltaX(this.beacon.prevX, this.beacon.x) * interpAlpha
        )
      : this.beacon.x;
    const interpBeaconY = beaconOnPlanet
      ? this.beacon.prevY + (this.beacon.y - this.beacon.prevY) * interpAlpha
      : this.beacon.y;
    this.planet.syncStrongLightState(
      this.state.loop.phase,
      this.state.loop.elapsed,
      this.state.loop.progress,
      ambientHeat,
      this.beacon.active,
      beaconOnPlanet,
      interpBeaconX,
      interpBeaconY,
      this.beacon.state
    );
    this.planet.updateRenderCamera(interpAlpha);
    const frame = this.planet.renderToOffscreen(
      this.state.loop.progress,
      this.state.loop.elapsed,
      this.state.shipUnlocked,
      this.log.hasLinkedStatue,
      this.state.memoryPulseTimer,
      this.state.loop.phase,
      ambientHeat
    );

    ctx.fillStyle = '#050811';
    ctx.fillRect(0, 0, cw, ch);

    const { offsetX, offsetY, drawW, drawH, scale } = vp;
    this.input.setViewportRect(
      offsetX,
      offsetY,
      drawW,
      drawH,
      this.planet.viewW,
      this.planet.viewH
    );

    // Clip to exact viewport and blit overscanned terrain + static props at continuous sub-pixel camera offset
    ctx.save();
    ctx.beginPath();
    ctx.rect(offsetX, offsetY, drawW, drawH);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      frame.canvas,
      0,
      0,
      frame.offW,
      frame.offH,
      offsetX - frame.fracX * scale,
      offsetY - frame.fracY * scale,
      frame.offW * scale,
      frame.offH * scale
    );

    // Draw dynamic entities in the exact same continuous sub-pixel camera space (zero background/entity desync!)
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    const w2s = (wx: number, wy: number) => this.planet.worldToScreen(wx, wy);
    const interpAstro = this.astronaut.getInterpolatedPos(interpAlpha, grid);
    const interpShoulderX = grid.wrapX(interpAstro.x + this.astronaut.facing * 2);
    const interpShoulderY = interpAstro.y - 8;
    this.astronaut.render(ctx, w2s, aimAngle, interpAstro.x, interpAstro.y);
    this.gun.render(ctx, w2s, interpShoulderX, interpShoulderY, aimAngle);
    if (beaconOnPlanet) {
      this.beacon.render(ctx, w2s, this.planet.animTick, interpAlpha, grid);
    }
    ctx.restore();

    // Composite dynamic day/night + cave shadow occlusion + point lights strictly inside the clipped planet viewport
    const lcs = this.lightCtxState;
    lcs.loopPhase = this.state.loop.phase;
    lcs.loopElapsed = this.state.loop.elapsed;
    lcs.loopProgress = this.state.loop.progress;
    lcs.ambientHeat = ambientHeat;
    lcs.shipUnlocked = this.state.shipUnlocked;
    lcs.statueLinked = this.log.hasLinkedStatue;
    lcs.memoryPulse = this.state.memoryPulseTimer;
    lcs.astroX = interpAstro.x;
    lcs.astroY = interpAstro.y;
    lcs.astroFacing = this.astronaut.facing;
    lcs.astroJetpacking = this.astronaut.jetpacking;
    lcs.beaconActive = this.beacon.active;
    lcs.beaconOnPlanet = beaconOnPlanet;
    if (beaconOnPlanet) {
      lcs.beaconX = interpBeaconX;
      lcs.beaconY = interpBeaconY;
      lcs.beaconState = this.beacon.state;
    }

    this.planet.renderLightingToViewport(
      ctx,
      offsetX,
      offsetY,
      scale,
      frame.fracX,
      frame.fracY,
      lcs
    );
    ctx.restore();
  }

  private renderSpaceView(ctx: CanvasRenderingContext2D, cw: number, ch: number, alpha: number): void {
    const isPortrait = this.layout.isPortrait;
    const vpX = isPortrait ? this.layout.vpX : 0;
    const vpY = isPortrait ? this.layout.vpY : 0;
    const vpW = isPortrait ? this.layout.vpW : cw;
    const vpH = isPortrait ? this.layout.vpH : ch;

    const scale = this.computeSpaceScale(isPortrait, vpW, vpH);
    this.lastSpaceViewport.x = vpX;
    this.lastSpaceViewport.y = vpY;
    this.lastSpaceViewport.w = vpW;
    this.lastSpaceViewport.h = vpH;
    this.lastSpaceViewport.scale = scale;
    const logicalW = vpW / scale;
    const logicalH = vpH / scale;
    const modalOpen = this.keypad.isOpen || this.endgameConsole.isOpen || this.logModal.isOpen;
    const t = modalOpen || this.state.mode !== 'SPACE' ? 1 : alpha;

    const camX = this.prevSpaceCamX + (this.spaceCamX - this.prevSpaceCamX) * t;
    const camY = this.prevSpaceCamY + (this.spaceCamY - this.prevSpaceCamY) * t;
    const renderOrbitTime =
      this.solar.prevOrbitTime + (this.solar.orbitTime - this.solar.prevOrbitTime) * t;
    const interpShip = this.ship.getInterpolated(t);

    const lockedPlanet = this.solar.getPlanetById(this.lockedPlanetId);
    const interactTarget = this.getSpaceInteractTarget();
    let beaconBadge: PlanetBeaconBadge | null = null;
    if (this.beacon.active && this.beacon.planetId && this.beaconTelemetry) {
      this.spaceBeaconBadge.planetId = this.beacon.planetId;
      this.spaceBeaconBadge.text = this.beaconTelemetry.spaceTag;
      this.spaceBeaconBadge.alert = this.beaconTelemetry.alert;
      beaconBadge = this.spaceBeaconBadge;
    }

    let orreryPreview: OrreryPreviewState | null = null;
    if (this.orreryScrubSec !== null && this.state.loop.phase === 'ACTIVE') {
      this.spaceOrreryPreview.scrubSec = this.orreryScrubSec;
      this.log.fillOrreryKnowledge(this.spaceOrreryPreview.knowledge);
      this.spaceOrreryPreview.beaconPlanetId = this.beacon.active ? this.beacon.planetId : null;
      orreryPreview = this.spaceOrreryPreview;
    }

    // Single-pass direct rendering onto DPR-capped main canvas (eliminates offscreen spaceCanvas TBDR flush & double-blit!)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.solar.drawBg(ctx, vpW, vpH, vpX, vpY);
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(scale, 0, 0, scale, vpX, vpY);

    const safeInsets = isPortrait ? this.portraitSpaceSafeInsets : undefined;

    this.solar.render(
      ctx,
      logicalW,
      logicalH,
      camX,
      camY,
      this.state.loop.progress,
      interactTarget ? interactTarget.id : null,
      this.lockedPlanetId,
      interpShip.x,
      interpShip.y,
      this.ship.vx,
      this.ship.vy,
      this.exploreBadges,
      beaconBadge,
      orreryPreview,
      renderOrbitTime,
      safeInsets,
      scale
    );
    this.ship.render(
      ctx,
      logicalW,
      logicalH,
      camX,
      camY,
      lockedPlanet,
      this.solar,
      t,
      renderOrbitTime,
      scale
    );

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (isPortrait) {
      // Mask top & bottom strips cleanly with 2 solid fillRects (zero ctx.clip() & zero offscreen buffer!)
      ctx.fillStyle = '#050814';
      if (vpY > 0) ctx.fillRect(0, 0, cw, vpY);
      const botY = vpY + vpH;
      if (botY < ch) ctx.fillRect(0, botY, cw, ch - botY);
    }
    ctx.imageSmoothingEnabled = false;
  }
}

new ElDoradoGame();
