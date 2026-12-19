import './styles/main.css';
import { SoundEngine } from './audio/soundEngine';
import { DETACHED_REWIND_MSG, GameStateMachine } from './core/gameState';
import { ShipLog } from './core/shipLog';
import {
  ClueId,
  CORE_OVERCHARGE_SECONDS,
  DialogueChoice,
  LAUNCH_CODE,
  LOOP_DURATION_SECONDS,
  OxygenStatus,
  RelicId,
  SPACE_OVERCLOCK_SECONDS,
  TIMELINE_WINDOWS,
  UPGRADE_LIST,
  UpgradeId,
} from './core/types';
import { Astronaut } from './entities/astronaut';
import { SamplingGun } from './entities/samplingGun';
import { BeaconTelemetrySummary, ScoutBeacon } from './entities/scoutBeacon';
import { InputManager } from './input/inputManager';
import { DynamicLightContext } from './planet/lighting';
import { CoreTransitZone, OxygenVent, PlanetId, PlanetInteractable } from './planet/planetTypes';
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
  private coreTransitCooldown = 0;
  private coreSealHintCooldown = 0;
  private pendingCoreTransitZone: CoreTransitZone | null = null;
  private cameraShakeTimer = 0;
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
    inCoreBoost: false,
    gravityG: 1.0,
    fuel: 100,
    sand: 0,
    maxSand: 100,
    gunMode: 'vacuum',
    audioMuted: false,
    loopPhase: 'PRELUDE',
    loopProgress: 0,
    loopRemainingText: '03:30',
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
    relicMask: 0,
    showRelics: false,
    anchorDetached: false,
    coreOverchargeSec: 0,
    spaceOverclockSec: 0,
    upgradeMask: 0,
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
    relicMask: 0,
    upgradeMask: 0,
    astroX: 0,
    astroY: 0,
    astroFacing: 1,
    astroJetpacking: false,
    astroCoreOvercharge: false,
    astroOverchargeTimer: 0,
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
    this.gun.setResonantNozzle(this.log.hasUpgrade('resonant_nozzle'));
    this.beacon = new ScoutBeacon();
    this.solar = new SolarSystem();
    this.ship = new SpaceShip();
    this.endingScene = new EndingScene();

    this.state = new GameStateMachine(
      this.log,
      () => this.handleWorldReset(),
      (target, targetPlanetId, whiteHole, spaceOverclockSec) =>
        this.handleWorldSwap(target, targetPlanetId, whiteHole, spaceOverclockSec),
      () => this.executeCoreTransitMidpoint()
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
        if (this.isAnyModalOpen() || this.state.mode === 'ENDING') return;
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
        else if (this.hud.isChoiceDialogueOpen) {
          this.hud.hideDialogue(true);
          this.resetInputAndTouches();
        } else if (this.orreryScrubSec !== null) {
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
      onKeyDownIntercept: (e) => {
        if (!this.hud.isChoiceDialogueOpen) return false;
        if (e.code === 'Escape') {
          e.preventDefault();
          this.sound.playUiClick(true);
          this.hud.hideDialogue(true);
          this.resetInputAndTouches();
          return true;
        }
        if (!e.repeat) {
          const idx = '12345'.indexOf(e.key);
          if (idx >= 0 && this.hud.selectDialogueChoice(idx)) {
            e.preventDefault();
            return true;
          }
        }
        if (
          e.code === 'Tab' ||
          e.code === 'Space' ||
          e.code.startsWith('Arrow')
        ) {
          e.preventDefault();
        }
        return true;
      },
      isWheelBlocked: () => this.isAnyModalOpen(),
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
        if (this.hud.isChoiceDialogueOpen) {
          this.hud.hideDialogue(true);
        }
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
        this.astronaut.clearCoreOvercharge();
        this.ship.clearOverclock();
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
          this.say('黄金乡号 · 飞控', '权限已认证，回溯场在线。随时可以登船升空。');
        } else {
          this.hud.showToast('✦ 密码已认证，请先激活观测站记忆雕像后再起飞');
          this.say('黄金乡号 · 飞控', '密码通过了。但主控还在等东侧观测站密室里那尊古代雕像的信号，先去激活它再起飞。');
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
        this.astronaut.clearCoreOvercharge();
        this.ship.clearOverclock();
        this.sound.stopAllContinuous();
        this.log.discover('echo_core');
        this.log.discover('true_ending_rite');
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

    // Lightweight intro toast on first wake-up (guides player naturally to Ela)
    if (!this.log.hasLinkedStatue && !this.log.campIntroDismissed) {
      this.hud.showToast('篝火旁醒来 · 右侧找艾拉聊聊');
      this.log.markCampIntroDismissed();
    } else if (this.state.shipUnlocked) {
      this.hud.showToast(`循环 #${this.log.loopCount} 已开始 · 密码已记录，可直接登船`);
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

  private isAnyModalOpen(includeChoice = true): boolean {
    return (
      this.keypad.isOpen ||
      this.endgameConsole.isOpen ||
      this.logModal.isOpen ||
      (includeChoice && this.hud.isChoiceDialogueOpen)
    );
  }

  private hasAllFourFreqs(): boolean {
    return (
      this.log.has('homeworld_freq') &&
      this.log.has('hourglass_freq') &&
      this.log.has('comet_core_freq') &&
      (this.log.has('hollow_freq') || this.log.has('hollow_debris'))
    );
  }

  private say(speaker: string, text: string): void {
    this.hud.showDialogue({ speaker, text });
  }

  private syncPlanetLight(ambientHeat: number, bx = this.beacon.x, by = this.beacon.y): void {
    const onPlanet = this.beacon.active && this.beacon.planetId === this.planet.planetId;
    this.planet.syncStrongLightState(
      this.state.loop.phase,
      this.state.loop.elapsed,
      this.state.loop.progress,
      ambientHeat,
      this.beacon.active,
      onPlanet,
      bx,
      by,
      this.beacon.state
    );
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
    if (this.state.mode !== 'SPACE' || this.isAnyModalOpen(false)) return;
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
    this.gun.setResonantNozzle(this.log.hasUpgrade('resonant_nozzle'));
    this.beacon.reset();
    this.beaconTelemetry = null;
    this.remoteSyncAccum = 0;
    this.ship.clearTrail();
    this.ship.clearOverclock();
    this.ship.syncPrev();
    this.prevSpaceCamX = this.spaceCamX;
    this.prevSpaceCamY = this.spaceCamY;
    this.clearMicroTelemetry();
    this.solar.reset();
    this.lockedPlanetId = null;
    this.activeOxygenVent = null;
    this.lastVentId = null;
    this.lowO2WarnCooldown = 0;
    this.coreTransitCooldown = 0;
    this.coreSealHintCooldown = 0;
    this.pendingCoreTransitZone = null;
    this.cameraShakeTimer = 0;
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

    if (this.state.lastResetHadDetachedAnchor) {
      this.state.lastResetHadDetachedAnchor = false;
      this.hud.showToast(`${DETACHED_REWIND_MSG}（日志已保留）`);
    } else if (this.state.shipUnlocked && this.log.hasLinkedStatue) {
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
    whiteHole = false,
    spaceOverclockSec = 0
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
    this.coreTransitCooldown = 0;
    this.coreSealHintCooldown = 0;
    this.pendingCoreTransitZone = null;

    if (target === 'SPACE') {
      this.astronaut.clearCoreOvercharge();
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
      if (spaceOverclockSec > 0) {
        this.ship.activateOverclock(spaceOverclockSec);
        this.sound.playSpaceOverclock();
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
          spaceOverclockSec > 0
            ? `⚡ 奇点弹射至外环！自带 ${Math.round(spaceOverclockSec)}s 太空超频推进（推力 +35%）`
            : debrisOpen
              ? '✦ 已被奇点白洞抛射至外环残骸带！'
              : '✦ 已被奇点白洞抛射至外环奇点带！（尚无实体残骸抛射）'
        );
      } else if (spaceOverclockSec > 0) {
        this.hud.showToast(
          `⚡ 星核余能注入推进器！获得 ${Math.round(spaceOverclockSec)}s 太空超频推进（推力 +35%）`
        );
      }
    } else {
      this.ship.clearTrail();
      this.ship.clearOverclock();
      this.astronaut.clearCoreOvercharge();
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
          `✦ 已着陆沙漏星 1.38G（${winLabel}）· 高重力无大气，飞船与地下晶簇可补氧`
        );
      } else if (destId === 'comet') {
        const cometHeat = this.solar.getPlanetAmbientHeat('comet');
        this.wasCometPerihelion = cometHeat >= 0.65;
        const cometLabel = this.getCometWindowLabel();
        this.hud.showToast(
          `✦ 已着陆冰彗星 0.35G（${cometLabel}）· 低重力无大气，飞船与晶簇可补氧`
        );
      } else if (destId === 'hollow') {
        if (this.log.hollowBackLauncherUnlocked) {
          this.planet.openDoorById('hollow_core_seal_door');
        }
        this.hud.showToast(
          `✦ 已着陆碎空星 0.62G（${this.getHollowWindowLabel()}）· 轻重力无大气，喷沙可护桥隔热`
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
    const modalOpen = this.isAnyModalOpen();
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
      const tension =
        elapsed >= TIMELINE_WINDOWS.redGiantStartSec
          ? Math.min(1, (elapsed - TIMELINE_WINDOWS.redGiantStartSec) / 20)
          : 0;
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
    if (!modalOpen && this.state.mode === 'PLANET' && this.coreTransitCooldown > 0) {
      this.coreTransitCooldown = Math.max(0, this.coreTransitCooldown - dt);
    }
    if (!modalOpen && this.state.mode === 'PLANET' && this.coreSealHintCooldown > 0) {
      this.coreSealHintCooldown = Math.max(0, this.coreSealHintCooldown - dt);
    }
    if (this.cameraShakeTimer > 0) {
      this.cameraShakeTimer = Math.max(0, this.cameraShakeTimer - dt);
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
    const effG = this.planet.getEffectiveGravity(this.astronaut.y);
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
        gravityScale: effG,
        antigravityZone,
        upgradeMask: this.log.upgradeBitmask,
      }
    );

    // Continuous steam / antigravity / core-boost updraft wind SFX
    this.sound.setSteamUpdraftActive(
      this.astronaut.inSteamUpdraft || this.astronaut.inAntigravity || this.astronaut.inCoreBoost
    );

    if (deathReason) {
      this.astronaut.clearCoreOvercharge();
      this.hud.clearOxygenWarningToast();
      this.resetInputAndTouches();
      this.planet.capturePrevCamera();
      this.planet.syncRenderCameraToCurrent();
      this.astronaut.syncPrev();
      this.state.triggerSupernova(deathReason);
      return;
    }

    // Singularity bottom core contact (Phase 4A/4B white-hole warp — strictly bounded to Sanctum vortex well, isolated from L3/L4 CoreTransitZone)
    const sz = meta.singularityZone;
    if (
      sz &&
      this.astronaut.y >= sz.y &&
      this.astronaut.y <= (sz.maxY ?? sz.y + 18) &&
      this.astronaut.x >= sz.x0 &&
      this.astronaut.x <= sz.x1
    ) {
      this.handleSingularityContact(sz.spaceOverclockSec ?? 0);
      return;
    }

    // Backside Singularity Launcher Well (unlocked permanently after breaking Hollow's CoreSealDoor -> 20s Space Overclock!)
    const bsz = meta.backSingularityZone;
    if (
      bsz &&
      this.astronaut.y >= bsz.y &&
      this.astronaut.y <= (bsz.maxY ?? bsz.y + 18) &&
      this.astronaut.x >= bsz.x0 &&
      this.astronaut.x <= bsz.x1
    ) {
      let bOpen = !bsz.requiresDoorId;
      if (!bOpen) {
        const doors = meta.doors;
        for (let i = 0; i < doors.length; i++) {
          if (doors[i].id === bsz.requiresDoorId && doors[i].open) {
            bOpen = true;
            break;
          }
        }
      }
      if (bOpen) {
        this.handleSingularityContact(bsz.spaceOverclockSec ?? 20);
        return;
      }
    }

    // Generic L4 CoreTransitZone antipodal core traversal (0.45s flash-free flip -> (x + W/2) % W, vy=-78, 1.4s escort, 1.8s cooldown)
    const ctz = meta.coreTransitZone;
    if (ctz && this.coreTransitCooldown <= 0 && this.astronaut.y >= ctz.triggerY) {
      this.handleCoreTransitTrigger(ctz);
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
      snap.effectiveGunMode,
      this.planet.getEffectiveGravity(updatedShoulder.y)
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
    if (def.id === 'homeworld') {
      // Auto-unlock Sunken Star Basin surface gate once player rises from the antipodal shaft into the sealed ruin
      if (
        this.astronaut.x >= 1034 &&
        this.astronaut.x <= 1116 &&
        this.astronaut.y >= 164 &&
        this.astronaut.y <= 212
      ) {
        if (this.planet.openDoorById('hw_antipode_gate')) {
          this.sound.playGateToggle(true);
          this.hud.showToast('✦ 已抵达沉星盆地遗迹底层！地表封门光门已从内侧永久解封');
        }
      }
    } else if (def.id === 'hourglass') {
      // Auto-unlock West Cliff one-way return gate from the back continent side (x < 1388)
      if (
        this.astronaut.x >= 1344 &&
        this.astronaut.x <= 1385 &&
        this.astronaut.y >= 64 &&
        this.astronaut.y <= 96
      ) {
        if (this.planet.openDoorById('hg_cliff_gate')) {
          this.sound.playGateToggle(true);
          this.hud.showToast('✦ 西断崖单向返程光门已从背面解封，可直返着陆区飞船！');
        }
      }
    } else if (def.id === 'comet') {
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

    // CoreSealDoor (星核共鸣锁) exclusive proximity check (dist <= 28px)
    const nearSealDoor = this.planet.findNearestClosedCoreSealDoor(
      this.astronaut.x,
      this.astronaut.y - 7,
      28
    );
    if (nearSealDoor) {
      if (this.astronaut.isCoreOvercharged) {
        if (this.planet.openDoorById(nearSealDoor.id)) {
          this.sound.playCoreSealBreak();
          this.cameraShakeTimer = 0.35;
          if (nearSealDoor.id === 'hollow_core_seal_door') {
            this.log.markHollowBackLauncherUnlocked();
            this.sound.playUpgradeUnlock();
            this.hud.showToast(
              '⚡ 星核共鸣锁已破封！永久解锁「背面奇点弹射井」（直出太空 + 20s 超频推进 · 跨循环保留）'
            );
          } else {
            this.hud.showToast('⚡ 星核过载电荷注入！星核共鸣锁已破封！');
          }
        }
      } else if (this.coreSealHintCooldown <= 0) {
        this.coreSealHintCooldown = 5;
        this.hud.showToast('⚡ 星核共鸣锁已封印 — 需穿过星核携带过载电荷破封');
      }
    }

    // Sync strong-light state before 10Hz mechanism evaluation so LightSensors see live beacon & skylight
    this.syncPlanetLight(ambientHeat);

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
        const sid = act.sensor.id;
        if (sid === 'obs_sand_lamp') this.sound.playClueChime(false);
        const msg = SENSOR_TOASTS[sid];
        if (msg) this.hud.showToast(msg);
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
      if (this.beacon.updateOnPlanet(dt, grid, this.planet.getEffectiveGravity(this.beacon.y))) {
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
    this.syncPlanetLight(ambientHeat);

    // Check nearby interactables
    this.currentInteractable = this.planet.findNearestInteractable(
      this.astronaut.x,
      this.astronaut.y,
      this.state.inventory.bitmask,
      this.log.upgradeBitmask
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
      } else {
        const k = this.currentInteractable?.kind;
        const active = this.state.loop.phase === 'ACTIVE';
        const msg =
          active && this.activeOxygenVent && !this.planet.isVentDozeSafe(this.activeOxygenVent)
            ? '⚠ 该补氧晶簇位于易掩埋区域，无法安全打盹快进！'
            : !active && (this.activeOxygenVent || k === 'campfire' || k === 'ship')
              ? '时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进'
              : active && k === 'ship' && this.planet.planetId === 'homeworld' && !this.state.shipUnlocked
                ? '飞船尚未解锁，请先输入发射密码或在篝火、补氧晶簇旁打盹快进'
                : '需在篝火、船舱或补氧晶簇旁才可打盹快进';
        this.hud.showToast(msg);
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
      lockedPlanet,
      this.log.upgradeBitmask
    );

    if (hazard) {
      this.ship.clearOverclock();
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
    const lerp = 1 - Math.exp(-9.5 * dt);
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
          this.say('飞船雷达 · 外环空域', '雷达扫到一阵细弱的白洞引力波，但眼前只有零星尘埃，暂时什么也没吐出来。');
        } else {
          const isNew = this.log.discover('hollow_debris');
          if (!isNew) this.sound.playFrequencyChord('●-61', false);
          this.say('漂流残骸 · 索伦终卷', '摔裂的石匣里静静躺着 碎空 ●-61 与索伦最后的字迹：“三段频率只能把爆炸摁住一瞬；若有人在寒核调谐台展开第四个圆环槽、借碎空奇点接住太阳的余焰，这一次，太阳系或许不必再重来。”');
        }
      } else {
        if (target.scanClue) {
          this.log.discover(target.scanClue);
        }
        if (target.id === 'comet') {
          const heat = this.solar.getPlanetAmbientHeat('comet');
          const heatDesc =
            heat >= 0.65
              ? '当前正擦过太阳近旁，北口冰壳正在剧烈融化。'
              : '此刻尚在远星冻封；推算每轮 1:05–2:05 擦过太阳近旁时会自行化开。';
          this.say('飞船雷达 · 冰彗星', `${heatDesc}深层读数指向第三段共鸣：霜轨 ✦-82。`);
        } else {
          this.say(`飞船雷达 · ${target.name}`, '地壳深处存在沉眠中的强引力奇点与熔岩蚀桥，相关轨迹已记入日志。');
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
    const k = this.currentInteractable?.kind;
    if (k === 'campfire') {
      return { desktop: '篝火打盹（快进 30s）', touch: '打盹 +30s', placeName: '篝火旁', safeX: meta.spawnX, safeY: meta.spawnY, viaPrimary: true };
    }
    if (k === 'ship' && (this.planet.planetId !== 'homeworld' || (this.state.shipUnlocked && this.log.hasLinkedStatue))) {
      return { desktop: '船舱打盹（快进 30s）', touch: '打盹 +30s', placeName: '飞船舱内', safeX: meta.shipX - 18, safeY: meta.shipY, viaPrimary: false };
    }
    if (this.activeOxygenVent && this.planet.isVentDozeSafe(this.activeOxygenVent)) {
      const v = this.activeOxygenVent;
      return { desktop: '晶簇旁打盹（快进 30s）', touch: '晶簇打盹 +30s', placeName: v.label, safeX: v.x, safeY: v.y, viaPrimary: false };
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
    if (this.astronaut.coreOverchargeTimer > 0) {
      this.astronaut.coreOverchargeTimer = Math.max(0, this.astronaut.coreOverchargeTimer - advanced);
    }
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

  private openElaGuideDialogue(): void {
    this.resetInputAndTouches();
    this.sound.playUiClick(true);

    const hasHomeFreq = this.log.has('homeworld_freq');
    const hasHgFreq = this.log.has('hourglass_freq');
    const hasCometFreq = this.log.has('comet_core_freq');
    const hasHollowFreq = this.log.has('hollow_freq') || this.log.has('hollow_debris');
    const hasThreeBaseFreqs = hasHomeFreq && hasHgFreq && hasCometFreq;
    const hasAllFourFreqs = hasThreeBaseFreqs && hasHollowFreq;
    const hasAllRelics = this.state.inventory.hasAll;
    const relicCount = this.state.inventory.count;
    const readyForTrueRite =
      hasAllFourFreqs || this.log.has('echo_core') || this.log.has('true_ending_rite');

    let greeting: string;
    if (!this.log.launchCodeKnown) {
      greeting = '“醒了？柴火刚旺起来。飞船还泊在东边台子上，真要出远门前，先聊两句？”';
    } else if (!this.log.hasLinkedStatue) {
      greeting = '“刚才东边观测站挺安静嘛——密码到手了？别急着点火，还有件怪事没看呢。”';
    } else if (hasAllRelics && hasAllFourFreqs) {
      greeting = '“三核全齐了？快飞冰彗星寒核——这一回，把循环画上句号。”';
    } else if (relicCount > 0) {
      greeting = '“核心已经揣在兜里了。趁太阳还没炸，抓紧收齐剩下的直奔冰彗星。”';
    } else if (hasAllFourFreqs) {
      greeting = '“四段频率全齐了。可想彻底停下循环，光靠纸上的频率还差一口气。”';
    } else if (hasThreeBaseFreqs) {
      greeting = '“风越来越烫了。前三段频率都在本子上了吧……外环那颗裂壳星，你还没去转转？”';
    } else {
      greeting = '“又回篝火边了。船壳上沾了不少异星灰，这趟出去顺不顺？”';
    }

    let nextStepReply: string;
    if (!this.log.launchCodeKnown) {
      nextStepReply = '“飞船锁着，启动码留在东边村庄观测站。昨夜滑坡把西门埋了，拿采样枪清开就行。”';
    } else if (!this.log.hasLinkedStatue) {
      nextStepReply = '“密码有了也别硬飞。观测站里间那扇薄冰后面，先民留了尊三眼石像，先去照个面。”';
    } else if (!hasHomeFreq) {
      nextStepReply = '“上天前不妨去东边溪底的地热洞瞧瞧。头顶结着薄冰、底下淌着岩浆，先民在那儿藏了个好东西。”';
    } else if (!hasHgFreq) {
      nextStepReply = '“内环那颗黄澄澄的沙漏星挺邪门，天上沙子一刻不停往神殿灌。早去和晚去，里头完全是两副光景。”';
    } else if (!hasCometFreq) {
      nextStepReply = '“椭圆轨上那颗冰彗星平时冻得铁板一块，可每过一分多钟贴近太阳时，冰壳会自己裂开一条缝。”';
    } else if (!readyForTrueRite) {
      nextStepReply =
        '“三段频率够去冰彗星核心试试了。不过外环碎空星那几座快被岩浆咬断的旧桥，还有落进深坑的东西，兴许藏着最后一块拼图。”';
    } else if (!hasAllRelics) {
      nextStepReply =
        '“光把四段频率记在纸上，最多只能暂时摁住太阳。索伦的旧账里写过，想彻底停下循环，得在同一轮里凑齐三件活着的实体核心——观测站雕像里的「记忆锚芯」、沙漏上殿的「时砂棱芯」、还有碎空圣殿的「奇点星核」——一口气背进冰彗星寒核。记住，时间一重来，口袋就空了。”';
    } else {
      nextStepReply = '“三枚核心和四段频率全齐了！趁冰彗星近星融通北裂隙，冲进寒核调谐台彻底终结循环吧。”';
    }

    const coreUpgradeHint =
      this.log.hasAnyCoreLog && !this.log.hasAllUpgrades
        ? '钻穿星核带出来的那股过载电劲别浪费，趁热冲上星球背面，能冲开先民锁着的装备暗库。'
        : '';
    const toolsReply = `“采样枪正着吸松沙、烤薄冰，翻过来能喷沙——别小看喷沙，垫脚、改沙路、往脆桥上铺一层挡岩浆都靠它。遇到黑洞洞的深地幔或钻不进的小缝？甩颗探测信标进去，既当照明弹，屏上还能远远盯着里头的动静。${coreUpgradeHint}”`;

    let loreReply: string;
    if (!this.log.hasLinkedStatue) {
      loreReply = '“太阳看着稳当，可老一辈总念叨它亮得发慌。你要是在观测站碰见什么古怪玩意，回来告诉我。”';
    } else if (this.log.has('hollow_debris')) {
      loreReply =
        '“原来三段频率只能硬摁住爆炸，外环那粒奇点才是真正的泄压口。索伦和莱拉当年没走完最后一步，现在轮到我们了。”';
    } else if (
      this.log.has('hw_core_log') ||
      this.log.has('hg_core_log') ||
      this.log.has('comet_core_log') ||
      this.log.has('hollow_core_log')
    ) {
      loreReply =
        '“你是说每隔三分半太阳就炸一次，连地心另一面的旧遗迹你都钻过去了？听着像天方夜谭……可你连旧飞船的启动码都背得出来，我信你。先民留下雕像和共鸣频率，八成就是为了拦住这一刻。”';
    } else {
      loreReply =
        '“你是说每隔三分半太阳就炸一次，只有你记着一切？听着像胡话……可你连旧飞船的启动码都背得出来，我信你。先民留下雕像和共鸣频率，八成就是为了拦住这一刻。”';
    }

    const ask = (label: string, reply: string): DialogueChoice => ({
      label,
      action: () => {
        this.sound.playUiClick(true);
        this.hud.updateDialogueText(reply);
      },
    });
    const choices: DialogueChoice[] = [
      ask('下一步去哪逛逛？', nextStepReply),
      ask('采样枪和信标怎么顺手？', toolsReply),
      ask('太阳和循环是怎么回事？', loreReply),
    ];

    if (this.state.loop.phase === 'ACTIVE') {
      choices.push({
        label: '烤会儿火打个盹（+30s）',
        tone: 'doze',
        action: () => {
          this.hud.hideDialogue(true);
          this.resetInputAndTouches();
          this.performDoze('篝火旁', this.planet.meta.spawnX, this.planet.meta.spawnY);
        },
      });
    }

    choices.push({
      label: '先去忙了',
      tone: 'close',
      action: () => {
        this.sound.playUiClick(true);
        this.hud.hideDialogue(true);
        this.resetInputAndTouches();
      },
    });

    this.hud.showDialogue(
      { speaker: '领航员 艾拉', text: greeting, choices },
      0,
      () => this.resetInputAndTouches()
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
          this.say('营地篝火', '火星噼啪作响，氧气和喷气燃料很快就补满了。顺着营地一直往东走，绕完一整圈还能回到这堆火边。');
        }
        break;

      case 'npc_ela':
        this.openElaGuideDialogue();
        break;

      case 'ship': {
        this.log.discover('ship_locked');
        const overclockSec = this.astronaut.isCoreOvercharged ? SPACE_OVERCLOCK_SECONDS : 0;
        if (this.planet.planetId !== 'homeworld') {
          this.resetInputAndTouches();
          this.sound.playUiClick(false);
          this.state.beginTransition(
            'SPACE',
            overclockSec > 0
              ? `⚡ 星核超频点火 — 正在脱离${this.planet.def.name}...`
              : `主引擎点火 — 正在脱离${this.planet.def.name}...`,
            undefined,
            false,
            overclockSec
          );
          return;
        }
        if (this.state.shipUnlocked) {
          if (!this.log.hasLinkedStatue) {
            this.say('黄金乡号 · 飞控', '密码通过了。但主控还在等东侧观测站密室里那尊古代雕像的信号，先去激活它再起飞。');
            this.hud.showToast('请先激活观测站内的古代记忆雕像，再登船起飞');
            return;
          }
          this.resetInputAndTouches();
          this.sound.playUiClick(false);
          this.state.beginTransition(
            'SPACE',
            overclockSec > 0
              ? '⚡ 星核超频点火 — 正在脱离壁炉星大气层...'
              : '主引擎点火 — 正在脱离壁炉星大气层...',
            undefined,
            false,
            overclockSec
          );
        } else {
          this.resetInputAndTouches();
          this.keypad.open(this.log.launchCodeKnown);
        }
        break;
      }

      case 'code_terminal': {
        const isNew = this.log.discover('launch_code');
        this.say('观测站 · 发射终端', `旧航行记录上留着发射码 ${LAUNCH_CODE}。东边薄冰门后面摆着从遗迹搬来的三眼雕像，烤化薄冰就能过去。`);
        if (!isNew) this.hud.showToast(`发射密码：${LAUNCH_CODE}（已记入日志）`);
        break;
      }

      case 'memory_statue':
        this.activateMemoryStatue();
        break;

      case 'comet_obs_stele': {
        this.log.discover('comet_surface');
        const heat = this.solar.getPlanetAmbientHeat('comet');
        const statusNote =
          heat >= 0.65
            ? '当前冰壳正剧烈融化。'
            : this.state.loop.elapsed > 125
              ? '北裂隙已融通。'
              : '此刻尚在远星冻封，可在船舱或晶簇旁小憩片刻。';
        this.say('冰彗星 · 索伦观测台', `索伦记：采样枪烘不动北口这层万年玄冰，唯有等彗星在 1:05–2:05 擦过太阳，强光才会把冰壳烤穿、把水灌进腹地。剩下的，就看下面那片熔岩海了。${statusNote}`);
        break;
      }

      case 'echo_core_console':
        this.log.discover('echo_core');
        this.resetInputAndTouches();
        this.sound.playUiClick(true);
        this.endgameConsole.open(this.state.inventory.bitmask);
        break;

      case 'relic_sand_prism':
        this.collectRelic('sand_prism', 'sandSurge', '◫ 已拾取「时砂棱芯」', '沙漏失衡，神殿正在加速淹没！');
        break;

      case 'relic_singularity_core':
        this.collectRelic('singularity_core', 'singularitySurge', '◎ 已拾取「奇点星核」', '奇点失去约束——纵身跃入底心可借白洞直抵外环！');
        break;

      case 'upgrade_thruster_booster':
        this.collectUpgrade('thruster_booster');
        break;

      case 'upgrade_thermal_coil':
        this.collectUpgrade('thermal_coil');
        break;

      case 'upgrade_resonant_nozzle':
        this.collectUpgrade('resonant_nozzle');
        break;

      default: {
        const stele = STELE_DIALOGUES[item.kind];
        if (stele) {
          if (stele[0]) this.log.discover(stele[0]);
          this.say(stele[1], stele[2]);
        }
        break;
      }
    }
  }

  private collectRelic(id: RelicId, extraFlag: string, prefix: string, effect: string): void {
    if (!this.state.inventory.add(id)) return;
    this.log.discover('true_ending_rite');
    this.planet.meta.extras[extraFlag] = true;
    this.cameraShakeTimer = 0.45;
    this.sound.playClueChime(true);
    if (id === 'sand_prism') this.sound.playSandSpray();
    else this.sound.playFrequencyChord('●-61', false);
    this.hud.showToast(`${prefix}（${this.state.inventory.count}/3）· ${effect}`);
  }

  private collectUpgrade(id: UpgradeId): void {
    if (!this.log.unlockUpgrade(id)) return;
    if (id === 'resonant_nozzle') {
      this.gun.setResonantNozzle(true);
    }
    this.cameraShakeTimer = 0.3;
    this.sound.playUpgradeUnlock();
    const meta = UPGRADE_LIST.find((u) => u.id === id);
    if (meta) {
      this.hud.showToast(`✦ 永久强化解锁：${meta.icon} ${meta.name}（${meta.effect} · 跨循环保留）`);
    }
  }

  private handleSingularityContact(spaceOverclockSec = 0): void {
    this.hud.clearOxygenWarningToast();
    this.resetInputAndTouches();
    this.sound.setSteamUpdraftActive(false);
    this.sound.playWhiteHoleWarp();
    this.planet.capturePrevCamera();
    this.planet.syncRenderCameraToCurrent();
    this.astronaut.syncPrev();
    this.state.beginTransition(
      'SPACE',
      spaceOverclockSec > 0
        ? `⚡ 背面奇点弹射 — 正在超频抛射至外环太空（+${Math.round(spaceOverclockSec)}s 超频）...`
        : '✦ 奇点白洞跃迁 — 正在抛射至外环残骸带...',
      undefined,
      true,
      spaceOverclockSec
    );
  }

  private handleCoreTransitTrigger(zone: CoreTransitZone): void {
    this.pendingCoreTransitZone = zone;
    this.hud.clearOxygenWarningToast();
    this.resetInputAndTouches();
    this.sound.setSteamUpdraftActive(false);
    this.sound.playCoreTransit();
    this.planet.capturePrevCamera();
    this.planet.syncRenderCameraToCurrent();
    this.astronaut.syncPrev();
    this.state.beginCoreTransit('✦ 穿过地心 — 抵达星球另一面', zone.glowRGB);
  }

  private executeCoreTransitMidpoint(): void {
    const zone = this.pendingCoreTransitZone ?? this.planet.meta.coreTransitZone;
    this.pendingCoreTransitZone = null;
    if (!zone) return;

    const grid = this.planet.grid;
    const shiftX = zone.antipodeShiftX || grid.width * 0.5;
    const destX = grid.wrapX(this.astronaut.x + shiftX);
    const destY = Math.max(this.astronaut.height + 2, zone.triggerY - 14);

    // Map astronaut to antipodal shaft (preserving LoopInventory, O2, fuel, sand, beacon, and 210s time loop)
    this.astronaut.x = destX;
    this.astronaut.y = destY;
    this.astronaut.ensureSafePosition(grid, destX, destY);
    this.astronaut.startCoreTransitBoost(1.4, -78);
    this.astronaut.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
    this.astronaut.syncPrev();
    this.planet.snapCameraTo(this.astronaut.x, this.astronaut.y - 9);
    this.coreTransitCooldown = 1.8;
    this.sound.playCoreOvercharge();
    this.hud.showToast(
      `⚡ 穿过地心 — 星核过载充能 ${CORE_OVERCHARGE_SECONDS}s！（强照明 · 喷气+25% · 油耗-35%）`
    );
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
      this.say('古代记忆雕像', '雕像的三只眼骤然亮起青光，记忆被拉进一阵遥远的回声里——头顶太阳开始倒数三分半，观测站东门也随之敞开。');
      return;
    }
    if (this.state.inventory.has('memory_core')) {
      this.say('古代记忆雕像', '石像三眼已熄灭，「记忆锚芯」正贴在你的行囊里。');
      return;
    }
    this.resetInputAndTouches();
    this.sound.playUiClick(true);
    this.hud.showDialogue(
      {
        speaker: '古代记忆雕像',
        text: '三只石眼浮着幽青微光，胸腔里嵌着一枚实体核心。拔出它会断开本轮回溯场。',
        choices: [
          {
            label: '拔出「记忆锚芯」（断开本轮回溯场）',
            action: () => {
              this.hud.hideDialogue(true);
              this.resetInputAndTouches();
              if (this.state.inventory.add('memory_core')) {
                this.log.discover('true_ending_rite');
                this.planet.openObservatoryEastGate();
                this.sound.playGateToggle(false);
                this.hud.showToast(
                  `◈ 已拔出「记忆锚芯」（${this.state.inventory.count}/3）· 回溯场已断开，东门已解封`
                );
              }
            },
          },
          {
            label: '静静凝视',
            tone: 'close',
            action: () => {
              this.sound.playUiClick(true);
              this.hud.hideDialogue(true);
              this.resetInputAndTouches();
              this.say('古代记忆雕像', '三只石眼安静地注视着你。无论星系重来多少次，你写进日志的东西都不会散。');
            },
          },
        ],
      },
      0,
      () => this.resetInputAndTouches()
    );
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
        const gTag = p.gravityG !== undefined ? `（${p.gravityG.toFixed(2)}G）` : '';
        return this.setInteractLabels(`着陆 · ${p.name}${gTag}`, null, '着陆', null);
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

    if (kind === 'memory_statue') {
      return this.state.inventory.has('memory_core')
        ? this.setInteractLabels('查看 熄灭的记忆雕像', secondary, '查看', touchDoze)
        : this.setInteractLabels(
            this.log.hasLinkedStatue ? '检查 古代记忆雕像' : '激活 古代记忆雕像',
            secondary,
            this.log.hasLinkedStatue ? '雕像' : '激活雕像',
            touchDoze
          );
    }
    const pair = STATIC_INTERACT_LABELS[kind];
    return pair
      ? this.setInteractLabels(pair[0], secondary, pair[1], touchDoze)
      : this.setInteractLabels(null, secondary, null, touchDoze);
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
    const isOvercharged = this.astronaut.isCoreOvercharged;
    if (!isTouch) {
      const mouse = this.input.getMouseScreenPos();
      if (mouse) {
        const mw = this.planet.screenToWorld(mouse.sx, mouse.sy);
        const ms = this.planet.sampleMicroTelemetry(mw.wx, mw.wy, isOvercharged);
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
    const rs = this.planet.sampleMicroTelemetry(aimHit.wx, aimHit.wy, isOvercharged);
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
    const modalOpen = this.isAnyModalOpen();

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
    hd.inCoreBoost = !inSpace && this.astronaut.inCoreBoost;
    hd.gravityG = inSpace ? null : this.planet.getEffectiveGravity(this.astronaut.y);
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
    const relicMask = this.state.inventory.bitmask;
    hd.relicMask = relicMask;
    hd.showRelics =
      relicMask > 0 ||
      this.hasAllFourFreqs() ||
      this.log.has('echo_core') ||
      this.log.has('true_ending_rite');
    hd.anchorDetached = (relicMask & 1) !== 0;
    hd.coreOverchargeSec = this.state.mode === 'PLANET' ? this.astronaut.coreOverchargeTimer : 0;
    hd.spaceOverclockSec = this.state.mode === 'SPACE' ? this.ship.overclockTimer : 0;
    hd.upgradeMask = this.log.upgradeBitmask;
    this.hud.update(hd);

    this.hud.updateMicroTelemetry(
      this.state.mode === 'PLANET' && !modalOpen ? this.microTelemetryState : null
    );

    const ts = this.touchSyncOut;
    ts.mode = this.state.mode;
    ts.gunMode = this.input.gunMode;
    ts.interactTouchLabel = modalOpen ? null : labels.touch;
    ts.dozeTouchLabel = modalOpen ? null : labels.touchDoze;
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
        this.drawOverlayText(ctx, this.dozeOverlayLabel, `rgba(235, 224, 255, ${Math.min(1, alpha * 1.3).toFixed(3)})`, cw, overlayCenterY, overlayFontBase);
      }
    }

    // Atmosphere / White-Hole Warp / Core Transit Overlay
    if (this.state.mode === 'TRANSITION' && this.state.transition) {
      const tr = this.state.transition;
      const p = tr.progress;
      if (tr.coreTransit) {
        // 0.00..0.42 ramp to full cover, 0.42..0.58 opaque core-glow peak (zero swap flash!), 0.58..1.00 fade out
        const veilAlpha = p < 0.42 ? p / 0.42 : p <= 0.58 ? 1 : Math.max(0, (1 - p) / 0.42);
        const rgb = tr.coreGlowRGB ?? [255, 196, 98];
        const r = rgb[0];
        const g = rgb[1];
        const b = rgb[2];
        const maxR = Math.hypot(cw, ch) * 0.72;
        const pulseR = Math.max(12, maxR * (p < 0.5 ? 0.25 + p * 1.65 : 1.08 - (p - 0.5) * 0.55));
        const grad = ctx.createRadialGradient(cw * 0.5, overlayCenterY, pulseR * 0.06, cw * 0.5, overlayCenterY, pulseR);
        grad.addColorStop(0, `rgba(${Math.min(255, r + 60)},${Math.min(255, g + 60)},${Math.min(255, b + 60)},${veilAlpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(${r},${g},${b},${(veilAlpha * 0.96).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${(r * 0.22) | 0},${(g * 0.22) | 0},${(b * 0.28) | 0},${(veilAlpha * 0.95).toFixed(3)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);
        if (veilAlpha >= 0.98) {
          ctx.fillStyle = `rgb(${Math.min(255, (r * 0.45 + 140) | 0)},${Math.min(255, (g * 0.45 + 140) | 0)},${Math.min(255, (b * 0.45 + 140) | 0)})`;
          ctx.fillRect(0, 0, cw, ch);
        }
        if (veilAlpha > 0.35) {
          this.drawOverlayText(
            ctx,
            tr.label,
            veilAlpha > 0.85 ? '#181426' : `rgba(255, 250, 238, ${veilAlpha.toFixed(3)})`,
            cw,
            overlayCenterY,
            overlayFontBase
          );
        }
      } else if (tr.whiteHole) {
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
          this.drawOverlayText(ctx, tr.label, veilAlpha > 0.85 ? '#26124d' : `rgba(255, 245, 255, ${veilAlpha.toFixed(3)})`, cw, overlayCenterY, overlayFontBase);
        }
      } else {
        const alpha = p < 0.5 ? p * 2 : (1 - p) * 2;
        ctx.fillStyle = `rgba(5, 10, 22, ${Math.min(1, alpha)})`;
        ctx.fillRect(0, 0, cw, ch);
        if (alpha > 0.35) {
          this.drawOverlayText(ctx, tr.label, `rgba(225, 245, 255, ${alpha})`, cw, overlayCenterY, overlayFontBase);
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
        this.drawOverlayText(ctx, sn.reason, `rgba(14, 24, 48, ${veilAlpha.toFixed(3)})`, cw, overlayCenterY, overlayFontBase, 0.024, 14);
      }
    }
  }

  private drawOverlayText(
    ctx: CanvasRenderingContext2D,
    text: string,
    color: string,
    cw: number,
    y: number,
    fontBase: number,
    ratio = 0.022,
    minPx = 13
  ): void {
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.max(minPx, Math.floor(fontBase * ratio))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, cw * 0.5, y, cw * 0.9);
  }

  private renderPlanetView(ctx: CanvasRenderingContext2D, cw: number, ch: number, alpha: number): void {
    const aimAngle = this.input.getCurrentAimAngle();
    const modalOpen = this.isAnyModalOpen(false);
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
    this.syncPlanetLight(ambientHeat, interpBeaconX, interpBeaconY);
    this.planet.updateRenderCamera(interpAlpha);
    const relicMask = this.state.inventory.bitmask;
    const upgradeMask = this.log.upgradeBitmask;
    const frame = this.planet.renderToOffscreen(
      this.state.loop.progress,
      this.state.loop.elapsed,
      this.state.shipUnlocked,
      this.log.hasLinkedStatue,
      this.state.memoryPulseTimer,
      this.state.loop.phase,
      ambientHeat,
      relicMask,
      upgradeMask
    );

    ctx.fillStyle = '#050811';
    ctx.fillRect(0, 0, cw, ch);

    const { offsetX: baseOffX, offsetY: baseOffY, drawW, drawH, scale } = vp;
    const shakeMag = this.cameraShakeTimer > 0 ? this.cameraShakeTimer * 4.5 * scale : 0;
    const offsetX =
      shakeMag > 0 ? baseOffX + Math.round(Math.sin(this.cameraShakeTimer * 85) * shakeMag) : baseOffX;
    const offsetY =
      shakeMag > 0 ? baseOffY + Math.round(Math.cos(this.cameraShakeTimer * 68) * shakeMag * 0.7) : baseOffY;
    this.input.setViewportRect(
      baseOffX,
      baseOffY,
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
    lcs.relicMask = relicMask;
    lcs.upgradeMask = upgradeMask;
    lcs.astroX = interpAstro.x;
    lcs.astroY = interpAstro.y;
    lcs.astroFacing = this.astronaut.facing;
    lcs.astroJetpacking = this.astronaut.jetpacking;
    lcs.astroCoreOvercharge = this.astronaut.isCoreOvercharged;
    lcs.astroOverchargeTimer = this.astronaut.coreOverchargeTimer;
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
    const modalOpen = this.isAnyModalOpen(false);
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

const SENSOR_TOASTS: Record<string, string> = {
  obs_sand_lamp: '✦ 试验感应皿已注满金沙！观测站穹顶星图灯点亮——沙漏星也有同源机关',
  hg_sand_scale: '✦ 左秤压重感应皿已充能满格！上殿古代光门已开启！',
  hw_hydro_sensor: '✦ 沉沙水感皿蓄水达标！深层隐藏密室光门已开启！',
  comet_hydro_sensor: '✦ 寒核水感皿蓄水达标！再激活汽压皿即可开启双联光门',
  comet_steam_sensor: '✦ 寒核汽压皿稳压达标！',
  comet_abyss_hydro_sensor: '✦ 寒渊水感皿蓄水达标！深冰闸门已开启，直通极寒晶窟与星核！',
  comet_canal_light_sensor: '✦ 星图磷光晶皿已点亮！暗面冰渠秘室光门已开启！',
  hg_hydro_sensor: '✦ 沙下水感皿蓄水达标！沙下秘室光门已开启！',
  hg_abyss_sand_sensor: '✦ 双楔压重皿蓄沙达标！深渊闸门已开启，直通高压深窟与星核！',
  hg_bridge_hydro_sensor: '✦ 深谷水感皿蓄水达标！风蚀东塔古桥光门已开启！',
  hw_sunwell_light: '✦ 日晷光敏晶皿充能满格！地下日晷密室光门已开启！',
  hw_derrick_sand_sensor: '✦ 钻井架沙秤配重达标！地下补给腔光门已开启！',
  hollow_steam_sensor: '✦ 暗腔汽压皿稳压达标！天文台西下方维护光门已开启！',
  hollow_back_steam_a: '✦ 双联汽压皿·甲稳压达标！再引燃乙室蒸汽即可解锁蓄能秘室',
  hollow_back_steam_b: '✦ 双联汽压皿·乙稳压达标！',
};

const STATIC_INTERACT_LABELS: Record<string, readonly [string, string]> = {
  npc_ela: ['与 领航员艾拉 对话', '对话'],
  obs_sensor_stele: ['阅读 试验感应皿短碑', '阅读'],
  code_terminal: ['扫描 发射密码终端', '扫描'],
  geothermal_stele: ['扫描 古代相变石碑', '扫描'],
  homeworld_freq: ['扫描 焰脉频率碑（▲-04）', '收录频率'],
  ruin_chronicle: ['扫描 太阳系星图残碑', '扫描'],
  hg_obs_stele: ['扫描 沙漏星观测碑', '扫描'],
  hg_guide_stele: ['扫描 导沙实验手记碑', '扫描'],
  hg_freq_stele: ['扫描 流沙频率碑（◆-19）', '收录频率'],
  hg_tower_scroll: ['阅读 先民时间回溯残卷', '阅读'],
  comet_obs_stele: ['扫描 冰壳观测台终端', '扫描'],
  comet_freq_stele: ['扫描 霜轨频率碑（✦-82）', '收录频率'],
  echo_core_console: ['激活 恒星回响调谐核心', '调谐核心'],
  comet_exit_switch: ['开启 圣殿返程光门', '开光门'],
  hw_hollow_tablet: ['扫描 碎空奇点残碑', '扫描'],
  comet_hollow_archive: ['扫描 碎空潮汐档案碑', '扫描'],
  hg_hollow_seal: ['扫描 碎空引力碑文', '扫描'],
  hw_sunwell_stele: ['阅读 星光刻铭碑', '阅读'],
  hw_deep_stele: ['阅读 双溪暗窟 · 莱拉勘探碑', '阅读'],
  hw_derrick_stele: ['阅读 旧钻井腔 · 索伦地质图碑', '阅读'],
  hg_deep_stele: ['阅读 双楔暗窟 · 莱拉勘探碑', '阅读'],
  hg_twin_stele: ['阅读 风蚀双塔 · 索伦勘测碑', '阅读'],
  comet_deep_stele: ['阅读 寒渊三岔 · 莱拉勘探碑', '阅读'],
  comet_canal_stele: ['阅读 暗面星渠 · 索伦勘测碑', '阅读'],
  comet_starchart_stele: ['阅读 冰渠秘室 · 磷光星图碑', '阅读'],
  hollow_deep_stele: ['阅读 环奇点深环 · 莱拉勘探碑', '阅读'],
  hollow_launcher_stele: ['阅读 奇点弹射井 · 莱拉终极铭文', '阅读'],
  hollow_station_stele: ['阅读 残桥蓄能站 · 索伦勘测碑', '阅读'],
  hollow_station_archive: ['阅读 蓄能站秘室 · 莱拉双联汽室录', '阅读'],
  hollow_surface_stele: ['扫描 熔核悬桥观测碑', '扫描'],
  hollow_obs_stele: ['扫描 熔核天文台档案碑', '扫描'],
  hollow_freq_stele: ['扫描 碎空频率碑（●-61）', '收录频率'],
  hw_core_stele: ['阅读 沉星遗迹 · 莱拉钻心碑', '阅读'],
  hg_core_stele: ['阅读 钻探前哨 · 索伦钻心碑', '阅读'],
  comet_core_stele: ['阅读 暗面星象台 · 索伦暗面碑', '阅读'],
  hollow_core_stele: ['阅读 外环残桥 · 莱拉残壁碑', '阅读'],
  relic_sand_prism: ['拾取 时砂棱芯', '拾取棱芯'],
  relic_singularity_core: ['拾取 奇点星核', '拾取星核'],
  upgrade_thruster_booster: ['装备 推力增压喷口（永久强化）', '装备喷口'],
  upgrade_thermal_coil: ['装备 地热快充线圈（永久强化）', '装备线圈'],
  upgrade_resonant_nozzle: ['装备 高频采样核心（永久强化）', '装备核心'],
};

const STELE_DIALOGUES: Record<string, readonly [ClueId | null, string, string]> = {
  obs_sensor_stele: [null, '观测站 · 莱拉短记', '莱拉刻记：往脚下石槽灌满松沙，就能点亮头顶星灯。别急着把沙倒在门外，正好拿来试试手。'],
  geothermal_stele: ['geothermal_stele', '地热腔 · 莱拉实验碑', '莱拉刻记：溪水浇在熔岩上，结出的黑石刚好能落脚；蒸腾的热雾竟把我的工具箱托上了左上方那处高龛。下次别忘了先烤化头顶那片薄冰。'],
  homeworld_freq: ['homeworld_freq', '焰脉频率碑 · ▲-04', '石面亮起温热的赤金刻纹：焰脉 ▲-04。底角小字：记住水与火搭出的黑石桥和热雾——去冰彗星腹地时，那是唯一的梯子。'],
  ruin_chronicle: ['ruin_chronicle', '遗迹高地 · 索伦星图', '索伦刻记：太阳每隔三分半就要崩塌。我们在壁炉地底、沙漏神殿与冰彗星寒核各留下一段共鸣；至于最外环的碎空星，它的地心还在沉睡。往东走就能绕回篝火。'],
  hg_obs_stele: ['hourglass_surface', '沙漏星 · 索伦观测碑', '索伦记：天穹裂缝的沙子停不下来。早一步能走通底层回廊，晚一点沙堆会替你垫起高坡；等东边大沙丘彻底抽空（约 1:55），埋在底下的漏斗尖塔才会探出头来。'],
  hg_guide_stele: ['hourglass_hall', '流沙神殿 · 莱拉手记', '莱拉记：中庭那块尖顶分流石把大半金沙拨去了右边。要是有人肯在右侧堆道沙堤，或者亲手把沙搬进左边秤皿，上殿光门早就开了。'],
  hg_freq_stele: ['hourglass_freq', '流沙频率碑 · ◆-19', '金砂退尽，石柱浮现第二道刻纹：流沙 ◆-19。旁注：冰彗星每轮约 1:05 至 2:05 掠过太阳近旁，只有那时，它北口的万年玄冰才会自己化开。'],
  hg_tower_scroll: ['hourglass_tower', '漏斗尖塔 · 索伦遗卷', '索伦记：沙丘抽干时，这扇窗才为迟来的人敞开。我们留下三段共鸣，只盼有人赶在太阳熄灭前抵达冰彗星腹地，把坠落的星光暂且摁住。西边斜廊能抄近路回上殿。'],
  comet_freq_stele: ['comet_core_freq', '霜轨频率碑 · ✦-82', '冰蓝光晕散开，显出第三道刻纹：霜轨 ✦-82。右侧便是汇聚星系回响的调谐台，东侧返程光门也已解开。'],
  hw_hollow_tablet: ['hollow_dormancy_log', '沉沙密室 · 索伦残碑', '索伦记：外环碎空星的岩壳下藏着一粒沉睡的奇点，呼吸竟与太阳同拍。只怕太阳发红那刻，它表层那几座旧石桥撑不住潮汐。'],
  comet_hollow_archive: ['hollow_tidal_archive', '寒核暗室 · 索伦档案', '索伦记：寒核回响只能帮外环多撑片刻。一旦潮汐抵达临界，碎空星那几座熔蚀旧桥会轰然断落——替后来者砸开直抵奇点圣殿的缺口。'],
  hg_hollow_seal: ['hollow_gravity_seal', '沙下秘室 · 莱拉碑文', '莱拉记：我们在碎空星深处测到一股怪力，连落石和尘埃都会往天上飘。我们在调谐台多留了一个圆环空位（●），万一奇点哪天醒了呢？'],
  hw_sunwell_stele: [null, '日井密室 · 莱拉杂记', '莱拉记：白天拨开天窗上的沙，日光自己就能开门；入夜没了太阳，就得拿一颗亮灯的信标替它值班。另外，地热腔东壁薄冰后面那块石碑，黑灯瞎火里什么也看不见。'],
  hw_deep_stele: [null, '双溪暗窟 · 莱拉勘探碑', '莱拉勘探记：脚下横着一道滚烫的深地熔岩暗河，硬跳绝过不去。甩颗信标照照头顶两侧暗壁——先民在玻璃蓄水囊口只填了松沙，吸开沙栓放双溪浇下去，既能凝出黑石桥，热雾还能直接把人托进东侧深井。'],
  hw_derrick_stele: [null, '旧钻井腔 · 索伦地质图碑', '索伦地质图碑：四颗星球地心都蓄着高能星核电荷。凡是背面被紫金电弧封死的装备暗库，地表绝无捷径——唯有从正面钻穿星核、趁过载电荷未散冲到门前破封。图注标明四处秘库：壁炉沉星盆地（推力喷口）、沙漏风蚀前哨（地热线圈）、冰彗星暗面台（高频采样核）、碎空残桥废墟（奇点弹射井）。'],
  hg_deep_stele: [null, '双楔暗窟 · 莱拉勘探碑', '莱拉勘探记：高重砂岩把下潜主井埋死了。两块串行分流楔石把沙流一路拨向东闸——只要在楔石右侧喷沙筑道小堤，沙瀑就会改道灌进西侧压重皿，顺势冲开深渊闸门。'],
  hg_twin_stele: [null, '风蚀双塔 · 索伦勘测碑', '索伦勘测记：重压之下谁也跃不过前方这道深裂谷。往谷底甩颗信标照亮暗壁：东塔拱下封着冰栓蓄水囊，融冰泄水既能灌满谷底水感皿开东塔古门，还能浇熄熔岩铺出黑石桥，翻过东塔直抵西断崖返程门。'],
  hollow_surface_stele: ['hollow_surface', '碎空星 · 莱拉警示碑', '莱拉记：头顶滴落的岩浆正在咬穿东边三座旧桥，撑不过 1:45 就会连桥带匣一起塌进深渊。往桥面多铺点松沙隔热，或者用西头的冰水浇出黑石盾，兴许来得及抢进东边天文台。'],
  hollow_obs_stele: ['hollow_observatory', '熔核天文台 · 莱拉遗记', '莱拉记：桥怕是撑不到三分半。我在东角地板留了道人钻不进的小缝——底下暗腔里的冰水若能借热雾顶开西闸，就能早一步下圣殿。至于中跨那口焊死的石匣，落进奇点也未必会毁，或许会吐在外环某个角落。'],
  hollow_freq_stele: ['hollow_freq', '碎空频率碑 · ●-61', '紫金光环在失重微尘里荡开，显出第四道刻纹：碎空 ●-61。莱拉留字：不必害怕脚下这片深黑的奇点——它吞下去的东西，都在更外头的星海等着重逢。'],
  hw_core_stele: ['hw_core_log', '沉星遗迹 · 莱拉钻心记', '莱拉钻心记：地表那扇打不开的沉星石门，钥匙就在星球正对面脚下。越往地心走身子越轻，穿过发烫的核心就能从另一头钻出来。'],
  hg_core_stele: ['hg_core_log', '钻探前哨 · 索伦钻心记', '索伦钻心记：沙漏星压得人喘不过气，可一头扎进地心，那股死沉竟散得干干净净。高崖挡得住地面上的腿，挡不住从星核钻过来的人。'],
  comet_core_stele: ['comet_core_log', '永夜暗面星象台 · 索伦暗面记', '索伦暗面记：彗星背光这面冷得连回声都冻住了，脚尖一点就能飘出老远。从冰壳肚子里钻透星核，抬头是全星系最清澈的一片星空。'],
  hollow_core_stele: ['hollow_core_log', '外环残桥废墟 · 莱拉残壁记', '莱拉残壁记：奇点吞下去的东西飞去了外环，可顺着岩壳边缘往最深处钻，竟还能绕到碎空星的另一面。这颗空心石头，比我们想的更耐折腾。'],
  comet_deep_stele: [null, '寒渊三岔 · 莱拉勘探碑', '莱拉记：三条暗冰道藏着冻沙与熔岩陷阱，仅最底一条封着真融水。平射信标探清玻璃后方，只融真水路灌满水感皿即可开闸。'],
  comet_canal_stele: [null, '暗面星渠 · 索伦勘测碑', '索伦记：窄口下是漆黑融水暗渠。投入信标随水漂至渠底照亮磷光星图，即可充能光敏晶皿并开启东侧斜道秘室。'],
  comet_starchart_stele: [null, '冰渠秘室 · 磷光星图碑', '磷光星图铭：东侧 0.35G 浮阶可凌空滑翔绕回北裂隙着陆台；携星核过载电荷破开西侧共鸣锁，可取高频采样核心。'],
  hollow_deep_stele: [null, '环奇点深环 · 莱拉勘探碑', '莱拉记：下方三座脆蚀悬桥正遭岩浆滴蚀。先抛信标探路，再吸沙铺桥隔热或融开左上冰囊凝黑石；东壁微弱升流可托底。'],
  hollow_launcher_stele: [null, '外环残桥 · 莱拉终极钻心铭文', '莱拉终极铭文：这口奇点弹射井已永久解封——今后每轮纵身跃入，白洞都将带 20 秒超频推进把黄金乡号直抛外环太空。'],
  hollow_station_stele: [null, '残桥蓄能站 · 索伦勘测碑', '索伦记：地下暗室仅留 6×8px 窄缝。下井射入信标隔玻璃看清甲乙冰栓与熔岩池，隔缝依次融冰起汽即可开启西侧秘室。'],
  hollow_station_archive: [null, '蓄能站秘室 · 莱拉双联汽室录', '莱拉录：残桥双联汽闸原为外环奇点稳压。东侧碎桥浮阶可借 0.62G 跃行无缝绕回西着陆区。'],
};

new ElDoradoGame();
