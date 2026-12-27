import './styles/main.css';
import { assets, MusicTrackId } from './assets/assetManager';
import { createSoundEngine } from './audio/soundEngine';
import { DETACHED_REWIND_MSG, GameStateMachine } from './core/gameState';
import { ElDoradoSettingsV1, getQualityDprCap, loadSettings, saveSettings } from './core/settings';
import { CORE_SEAL_BIT_HOLLOW, ShipLog } from './core/shipLog';
import {
  ClueId,
  CORE_OVERCHARGE_SECONDS,
  DialogueChoice,
  EllaEmotion,
  LAUNCH_CODE,
  LOOP_DURATION_SECONDS,
  OxygenStatus,
  RelicId,
  SPACE_OVERCLOCK_SECONDS,
  THERMAL_BOOST_SECONDS,
  TIMELINE_WINDOWS,
  UPGRADE_BIT_NOZZLE,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
  UPGRADE_LIST,
  UpgradeId,
} from './core/types';
import { Astronaut } from './entities/astronaut';
import { SamplingGun } from './entities/samplingGun';
import { BeaconTelemetrySummary, ScoutBeacon } from './entities/scoutBeacon';
import { createInputManager } from './input/inputManager';
import { DynamicLightContext } from './planet/lighting';
import { DEFAULT_SLICE_Z } from './planet/depthSlices';
import { CoreTransitZone, OxygenVent, PlanetId, PlanetInteractable } from './planet/planetTypes';
import { applyOverchargeThermalPulse, PlanetWorld, VIEW_H, VIEW_W } from './planet/planetWorld';
import { createEndingScene } from './space/endingScene';
import {
  COMET_MELT_HEAT_THRESHOLD,
  OrreryPreviewState,
  PlanetBeaconBadge,
  PlanetBody,
  PlanetExploreBadgeMap,
  SolarSystem,
} from './space/solarSystem';
import { SOI_SYNC_THRESHOLD, SpaceShip } from './space/spaceShip';
import { createEndgameConsoleModal } from './ui/endgameConsoleModal';
import { createEndingOverlayUI } from './ui/endingOverlay';
import { createHudUI, HudBeaconState, HudUpdateData, MicroTelemetryUIState } from './ui/hud';
import { createKeypadModal } from './ui/keypadModal';
import { createLogModal } from './ui/logModal';
import { createSettingsModal } from './ui/settingsModal';
import { createTitleScreen } from './ui/titleScreen';
import { createTouchControlsUI, TouchSyncData } from './ui/touchControls';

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

function startGame(): void {
  const canvasEl = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRootEl = document.getElementById('ui-root');
  if (!canvasEl || !uiRootEl) {
    throw new Error('Missing root DOM elements (#game-canvas / #ui-root)');
  }
  const canvas: HTMLCanvasElement = canvasEl;
  const uiRoot: HTMLElement = uiRootEl;
  const ctx2d = canvas.getContext('2d', { alpha: false });
  if (!ctx2d) throw new Error('Unable to acquire 2D canvas context');
  ctx2d.imageSmoothingEnabled = false;
  const ctx: CanvasRenderingContext2D = ctx2d;

  let currentInteractable: PlanetInteractable | null = null;
  let activeOxygenVent: OxygenVent | null = null;
  let lockedPlanetId: PlanetBody['id'] | null = null;
  let exploreBadges: PlanetExploreBadgeMap = {};
  let lastSpaceViewport = { x: 0, y: 0, w: 320, h: 180, scale: 1 };
  let layout: ViewportLayout = {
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
  let lastVentId: string | null = null, lowO2WarnCooldown = 0, coreTransitCooldown = 0, coreSealHintCooldown = 0, zBlockHintCooldown = 0;
  let pendingCoreTransitZone: CoreTransitZone | null = null, activeMusicTrack: MusicTrackId | null = null;
  let musicHysteresisTimer = 0, campfireFadeTimer = 0, pendingWelcomeTimer = 0;
  let supernovaWarnVoicePlayed = false, trueEndingVoicePlayed = false, depthGuideAutoPlayed = false, beaconGuideAutoPlayed = false;
  let cameraShakeTimer = 0, dozeOverlayTimer = 0, dozeOverlayLabel = '', lastCountdownPulseSec = -1;
  let supernovaBoomPlayed = false, wasUndergroundHomeworld = false, wasCometPerihelion = false, wasDebrisOpen = false;
  let beaconTelemetry: BeaconTelemetrySummary | null = null, remoteSyncAccum = 0;
  let microTelemetryState: MicroTelemetryUIState | null = null, touchTelemetryFadeTimer = 0, wasTouchRightActive = false, orreryScrubSec: number | null = null;
  let accumulator = 0, lastTime = 0, spaceCamX = 0, spaceCamY = 0, prevSpaceCamX = 0, prevSpaceCamY = 0, uiTick = 0;
  let cachedSpaceTelemetry: string | null = null, lastSpaceTelLockedId: PlanetBody['id'] | null | undefined;
  let lastSpaceTelMatching: boolean | null = null, lastSpaceTelTouch: boolean | null = null, lastSpaceTelSoiSync: boolean | null = null;
  let lastSpaceTelSoiId: PlanetBody['id'] | null = null, lastEndingClass = false, lastSpaceBodyClass = false, lastTitleClass = false;
  const sliceClearanceOut = { inClear: false, outClear: false };
  const interactLabelsOut: { desktop: string | null; secondary: string | null; touch: string | null; touchDoze: string | null } = { desktop: null, secondary: null, touch: null, touchDoze: null };
  const hudBeaconOut: HudBeaconState = { mode: 'hidden' };
  const hudDataOut = { mode: 'TITLE', planetId: 'homeworld', planetName: '', planetSubStatus: null, oxygen: 100, oxygenStatus: 'surface', inSteamUpdraft: false, inAntigravity: false, inCoreBoost: false, gravityG: 1, depthLayer: 1, sliceZ: DEFAULT_SLICE_Z, sliceInClear: false, sliceOutClear: false, fuel: 100, sand: 0, maxSand: 100, gunMode: 'vacuum', audioMuted: false, loopPhase: 'PRELUDE', loopProgress: 0, loopRemainingText: '03:30', loopCritical: false, loopCount: 1, timelineHourglass: false, timelineComet: false, timelineHollow: false, timelineDebris: false, orreryScrubSec: null, hasUnreadLog: false, interactPrompt: null, secondaryPrompt: null, modalOpen: false, spaceTelemetry: null, spaceMatching: false, beacon: hudBeaconOut, relicMask: 0, showRelics: false, anchorDetached: false, coreOverchargeSec: 0, spaceOverclockSec: 0, thermalBoostSec: 0, goldenResonance: false, upgradeMask: 0, coreSealMask: 0, upgradeActiveMask: 0, ftueHint: null } as HudUpdateData;
  const touchSyncOut: TouchSyncData = { mode: 'PLANET', gunMode: 'vacuum', interactTouchLabel: null, dozeTouchLabel: null, lockedTargetShortName: null, beaconActive: false, beaconCooldown: false };
  const spaceBeaconBadge: PlanetBeaconBadge = { planetId: 'homeworld', text: '', alert: false };
  const spaceOrreryPreview: OrreryPreviewState = { scrubSec: 0, knowledge: { homeworld: true, hourglass: false, comet: false, hollow: false, debris: false }, beaconPlanetId: null };
  const portraitSpaceSafeInsets = { top: 34, bottom: 20, left: 32, right: 32 };
  const lightCtxState = { loopPhase: 'PRELUDE', loopElapsed: 0, loopProgress: 0, ambientHeat: 0, shipUnlocked: false, statueLinked: false, memoryPulse: 0, relicMask: 0, upgradeMask: 0, astroX: 0, astroY: 0, astroFacing: 1, astroJetpacking: false, astroCoreOvercharge: false, astroOverchargeTimer: 0, astroGoldenResonance: false, beaconActive: false, beaconOnPlanet: false, beaconX: 0, beaconY: 0, beaconState: 'flying' } as DynamicLightContext;

  // Core modules
  assets.primeAll();
  const settings: ElDoradoSettingsV1 = loadSettings();
  const sound = createSoundEngine(settings, (sub) => hud.showSubtitle(sub));
  const log = new ShipLog();
  const planet = new PlanetWorld();
  planet.qualityTier = settings.quality;
  const astronaut = new Astronaut(planet.meta.spawnX, planet.meta.spawnY);
  const gun = new SamplingGun();
  gun.setResonantNozzle(log.hasUpgrade('resonant_nozzle'));
  const beacon = new ScoutBeacon();
  const solar = new SolarSystem();
  const ship = new SpaceShip();
  const endingScene = createEndingScene();

  const state = new GameStateMachine(
    log,
    () => handleWorldReset(),
    (target, targetPlanetId, whiteHole, spaceOverclockSec) =>
      handleWorldSwap(target, targetPlanetId, whiteHole, spaceOverclockSec),
    () => executeCoreTransitMidpoint()
  );
  state.enterTitle();

  // Unified Input + UI
  const input = createInputManager(canvas, {
      onInputModeChange: (isTouch) => {
        document.body.classList.toggle('touch-active', isTouch);
        if (!isTouch) {
          touchUI.resetTouches();
        }
        handleResize();
      },
      onToggleLog: () => {
        if (isAnyModalOpen() || state.mode === 'ENDING' || state.mode === 'TITLE') return;
        if (!logModal.isOpen) {
          resetInputAndTouches();
        }
        sound.playUiClick(true);
        logModal.toggle();
      },
      onToggleMute: () => {
        settings.muted = !settings.muted;
        saveSettings(settings);
        sound.setMuted(settings.muted);
        settingsModal.syncUi();
        if (state.mode !== 'TITLE') {
          hud.showToast(settings.muted ? '🔇 游戏音效已静音' : '🔊 游戏音效已开启');
        }
      },
      onEscape: () => {
        if (settingsModal.isOpen) settingsModal.close();
        else if (state.mode === 'TITLE') return;
        else if (keypad.isOpen) keypad.close();
        else if (endgameConsole.isOpen) endgameConsole.close();
        else if (logModal.isOpen) logModal.close();
        else if (hud.isChoiceDialogueOpen) {
          hud.hideDialogue(true);
          resetInputAndTouches();
        } else if (orreryScrubSec !== null) {
          orreryScrubSec = null;
          hud.showToast('已退出星象推演，恢复实时循环时刻');
        } else if (state.mode === 'SPACE' && lockedPlanetId) {
          lockedPlanetId = null;
          hud.showToast('已取消天体目标锁定');
        } else {
          hud.hideDialogue(true);
        }
      },
      onCanvasClick: (canvasX, canvasY) => {
        handleCanvasClick(canvasX, canvasY);
      },
      onKeyDownIntercept: (e) => {
        if (settingsModal.isOpen) {
          if (e.code === 'Escape') {
            e.preventDefault();
            settingsModal.close();
            return true;
          }
          return true;
        }
        if (state.mode === 'TITLE') {
          return titleScreen.handleKeyDown(e);
        }
        if (!hud.isChoiceDialogueOpen) return false;
        if (e.code === 'Escape') {
          e.preventDefault();
          sound.playUiClick(true);
          hud.hideDialogue(true);
          resetInputAndTouches();
          return true;
        }
        if (!e.repeat) {
          const idx = '12345'.indexOf(e.key);
          if (idx >= 0 && hud.selectDialogueChoice(idx)) {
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
      isWheelBlocked: () => isAnyModalOpen() || state.mode === 'TITLE',
    });

    const hud = createHudUI(uiRoot, {
      onToggleGunMode: () => {
        input.toggleGunMode();
        sound.playUiClick(true);
      },
      onToggleMute: () => {
        settings.muted = !settings.muted;
        saveSettings(settings);
        sound.setMuted(settings.muted);
        settingsModal.syncUi();
        hud.showToast(settings.muted ? '🔇 游戏音效已静音' : '🔊 游戏音效已开启');
      },
      onOpenSettings: () => {
        if (state.mode === 'ENDING') return;
        if (hud.isChoiceDialogueOpen) hud.hideDialogue(true);
        resetInputAndTouches();
        sound.playUiClick(true);
        settingsModal.toggle();
      },
      onOpenLog: () => {
        if (keypad.isOpen || endgameConsole.isOpen || settingsModal.isOpen || state.mode === 'ENDING' || state.mode === 'TITLE') return;
        if (hud.isChoiceDialogueOpen) {
          hud.hideDialogue(true);
        }
        if (!logModal.isOpen) {
          resetInputAndTouches();
        }
        sound.playUiClick(true);
        logModal.toggle();
      },
      onResetLoop: () => {
        if (state.mode === 'ENDING' || state.mode === 'TITLE') return;
        if (settingsModal.isOpen) settingsModal.close();
        if (keypad.isOpen) keypad.close();
        if (endgameConsole.isOpen) endgameConsole.close();
        if (logModal.isOpen) logModal.close();
        orreryScrubSec = null;
        astronaut.clearCoreOvercharge();
        astronaut.clearThermalBoost();
        ship.clearOverclock();
        resetInputAndTouches();
        sound.stopAllContinuous();
        state.triggerManualReset();
      },
      onInteractClick: () => input.triggerInteract(),
      onSecondaryClick: () => input.triggerDoze(),
      onRecallBeacon: () => recallBeacon(true),
      onScrubTimeline: (sec) => {
        if (state.mode !== 'SPACE' || state.loop.phase !== 'ACTIVE') {
          orreryScrubSec = null;
          return;
        }
        orreryScrubSec = sec;
      },
      onDismissFtue: () => {
        settings.ftueDismissed = true;
        saveSettings(settings);
        sound.playUiClick(true);
      },
    });
    hud.setSubtitleEnabled(settings.subtitleEnabled);

    const settingsModal = createSettingsModal(uiRoot, settings, {
      onChange: (next) => {
        sound.applySettings(next);
        planet.qualityTier = next.quality;
        hud.setSubtitleEnabled(next.subtitleEnabled);
        titleScreen.setRenderPrefs(next.quality, next.shakeIntensity === 0);
        handleResize();
      },
      onTone: () => sound.playUiClick(true),
      onClose: () => resetInputAndTouches(),
    });

    const beginCampfireJourney = (isRestart: boolean) => {
      sound.unlockAudio();
      sound.playUiClick(false);
      if (isRestart) {
        state.hardResetAll();
      } else {
        state.startFromTitle();
      }
      resetInputAndTouches();
      campfireFadeTimer = settings.shakeIntensity === 0 ? 0.35 : 1.2;
      activeMusicTrack = 'surface';
      musicHysteresisTimer = 0;
      sound.setMusicTrack('surface', 1.2);
      if (!log.hasLinkedStatue && !settings.ftueWelcomePlayed) {
        pendingWelcomeTimer = 0.85;
        settings.ftueWelcomePlayed = true;
        saveSettings(settings);
      }
      if (!log.hasLinkedStatue && !log.campIntroDismissed) {
        hud.showToast('篝火旁醒来 · 往东找艾拉聊聊');
        log.markCampIntroDismissed();
      } else if (state.shipUnlocked) {
        hud.showToast(`循环 #${log.loopCount} · 密码已记录，可直接登船`);
      } else {
        hud.showToast(`欢迎回到壁炉星营地 · 循环 #${log.loopCount}`);
      }
      syncUI();
    };

    const titleScreen = createTitleScreen(uiRoot, log, {
      onFirstInteraction: () => {
        sound.unlockAudio();
        if (state.mode === 'TITLE' && activeMusicTrack !== 'title') {
          activeMusicTrack = 'title';
          sound.setMusicTrack('title', 1.2);
        }
      },
      onStartNew: () => beginCampfireJourney(false),
      onContinue: () => beginCampfireJourney(false),
      onRestartConfirmed: () => beginCampfireJourney(true),
      onOpenSettings: () => {
        sound.playUiClick(true);
        settingsModal.open();
      },
    });
    titleScreen.setRenderPrefs(settings.quality, settings.shakeIntensity === 0);

    const keypad = createKeypadModal(uiRoot, {
      onSuccess: () => {
        sound.playClueChime(false);
        state.shipUnlocked = true;
        log.discover('launch_code');
        log.markShipUnlocked();
        if (log.hasLinkedStatue) {
          sound.playVoice('ella_guide_planets');
          hud.showToast('✦ 飞船已解锁！再次按交互键即可登船起飞');
          say('黄金乡号 · 飞控', '权限已认证，回溯场在线。随时可以登船升空。');
        } else {
          hud.showToast('✦ 密码已认证，请先激活观测站记忆雕像后再起飞');
          say('黄金乡号 · 飞控', '密码通过了。但主控还在等东侧观测站密室里那尊古代雕像的信号，先去激活它再起飞。');
        }
      },
      onClose: () => {
        resetInputAndTouches();
      },
      onError: () => {
        sound.playErrorBuzz();
      },
    });

    const endgameConsole = createEndgameConsoleModal(uiRoot, log, {
      onSuccess: (kind) => {
        resetInputAndTouches();
        hud.hideDialogue();
        orreryScrubSec = null;
        astronaut.clearCoreOvercharge();
        astronaut.clearThermalBoost();
        ship.clearOverclock();
        sound.stopAllContinuous();
        activeMusicTrack = null;
        trueEndingVoicePlayed = false;
        log.discover('echo_core');
        log.discover('true_ending_rite');
        state.triggerEnding(kind);
        if (state.ending) {
          endingOverlay.show(state.ending);
        }
        syncUI();
        sound.playEndingSymphony(kind);
        if (kind !== 'true') {
          sound.playVoice('echo_hollow', { loopOnce: false, showSubtitle: false });
        }
      },
      onError: () => {
        sound.playErrorBuzz();
      },
      onTone: () => {
        sound.playUiClick(true);
      },
      onPreviewFrequency: (code, isHover) => {
        sound.playFrequencyChord(code, isHover);
      },
      onClose: () => {
        resetInputAndTouches();
      },
    });

    const endingOverlay = createEndingOverlayUI(uiRoot, {
      onContinueExplore: () => {
        sound.stopEndingSymphony();
        sound.stopVoice();
        sound.playUiClick(true);
        state.exitEndingContinue();
        activeMusicTrack = 'surface';
        sound.setMusicTrack('surface', 1.2);
        syncUI();
        hud.showToast(
          `✦ 已返回壁炉星营地（日志进度 ${log.getDiscoveredCount()}/${log.getTotalCount()} 已保留）`
        );
      },
      onReturnTitle: () => {
        sound.stopEndingSymphony();
        sound.stopVoice();
        sound.playUiClick(true);
        state.exitEndingContinue();
        state.enterTitle();
        titleScreen.show();
        activeMusicTrack = 'title';
        sound.setMusicTrack('title', 1.2);
        syncUI();
      },
      onNewJourney: () => {
        sound.stopEndingSymphony();
        sound.stopVoice();
        sound.playUiClick(false);
        state.hardResetAll();
        activeMusicTrack = 'surface';
        sound.setMusicTrack('surface', 1.2);
        syncUI();
        hud.showToast('✦ 已开启新周目！知识在心，随时挑战单循环速通');
      },
    });

    const logModal = createLogModal(
      uiRoot,
      log,
      () => {
        orreryScrubSec = null;
        resetInputAndTouches();
        sound.stopAllContinuous();
        endingOverlay.hide();
        state.hardResetAll();
        hud.showToast('存档已清空，重新开始母星引导阶段');
      },
      {
        solar: solar,
        getLiveElapsed: () => state.loop.elapsed,
        getBeaconPlanetId: () => (beacon.active ? beacon.planetId : null),
        getDoors: (pid) => planet.manager.getCachedState(pid)?.meta.doors,
        onPreviewFrequency: (code, isHover) => sound.playFrequencyChord(code, isHover),
      }
    );

    const touchUI = createTouchControlsUI(uiRoot, input);
    document.body.classList.toggle('touch-active', input.isTouchDevice);

    // Toast + Procedural Chime when a new Ship Log entry or Resonance Frequency is recorded
    refreshExploreBadges();
    log.onChange((newClue) => {
      refreshExploreBadges();
      if (newClue) {
        sound.playClueChime(Boolean(newClue.frequencyCode));
        const prefix = newClue.frequencyCode
          ? `✦ 共鸣频率 ${newClue.frequencyCode} 已收录：`
          : '✦ 飞船日志已更新：';
        hud.showToast(`${prefix}${newClue.title}`);
      }
    });

    handleResize();
    planet.snapCameraTo(astronaut.x, astronaut.y);
    window.addEventListener('resize', () => handleResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => handleResize(), 60);
    });
    window.visualViewport?.addEventListener('resize', () => handleResize());

    titleScreen.show();
    syncUI();
    render(1);
    lastTime = performance.now();
    requestAnimationFrame((t) => loop(t));

  function refreshExploreBadges(): void {
    const debrisDone = log.has('hollow_debris');
    const knowsCore = log.hasAnyCoreLog || log.coreSealCount > 0;
    const withSeal = (pid: PlanetId, done: boolean) => ({
      ...log.getRegionExplorationStatus(pid),
      ...(knowsCore ? { coreSealDone: done } : {}),
    });
    exploreBadges = {
      homeworld: withSeal('homeworld', log.hasUpgrade('thruster_booster')),
      hourglass: withSeal('hourglass', log.hasUpgrade('thermal_coil')),
      comet: withSeal('comet', log.hasUpgrade('resonant_nozzle')),
      hollow: withSeal('hollow', log.hollowBackLauncherUnlocked),
      debris: { hasMoreToExplore: !debrisDone, completed: debrisDone },
    };
  }

  function isAnyModalOpen(includeChoice = true): boolean {
    return (
      settingsModal.isOpen ||
      keypad.isOpen ||
      endgameConsole.isOpen ||
      logModal.isOpen ||
      (includeChoice && hud.isChoiceDialogueOpen)
    );
  }

  function computeFtueHint(): string | null {
    if (settings.ftueDismissed || state.mode !== 'PLANET' || planet.planetId !== 'homeworld') return null;
    const isVeteran = log.loopCount > 1 || log.hasLinkedStatue;
    if (isVeteran && settings.ftueZDone) return null;
    const isTouch = input.isTouchDevice;
    if (!isVeteran && !settings.ftueMoveDone) {
      return isTouch ? '轻引导 · 拖动左下摇杆横向移动' : '轻引导 · 按 [A / D] 横向移动探索营地';
    }
    if (!isVeteran && !settings.ftueEllaDone) {
      return '轻引导 · 往东走近篝火旁的「艾拉」按 [E] 对话';
    }
    if (!isVeteran && !settings.ftueJumpDone) {
      return isTouch ? '轻引导 · 按住 [跳跃/喷气] 越过阶台' : '轻引导 · 按 [Space] 跳跃或长按喷气攀升';
    }
    if (!settings.ftueZDone) {
      return isTouch ? '轻引导 · 左摇杆上推/下拉切入 2.5D 纵深切面' : '轻引导 · 按 [W / S] 走入或走出 2.5D 纵深切面';
    }
    return null;
  }

  function hasAllFourFreqs(): boolean {
    return (
      log.has('homeworld_freq') &&
      log.has('hourglass_freq') &&
      log.has('comet_core_freq') &&
      (log.has('hollow_freq') || log.has('hollow_debris'))
    );
  }

  function say(speaker: string, text: string): void {
    hud.showDialogue({ speaker, text });
  }

  function syncPlanetLight(ambientHeat: number, bx = beacon.x, by = beacon.y): void {
    const onPlanet = beacon.active && beacon.planetId === planet.planetId;
    planet.syncStrongLightState(
      state.loop.phase,
      state.loop.elapsed,
      state.loop.progress,
      ambientHeat,
      beacon.active,
      onPlanet,
      bx,
      by,
      beacon.state
    );
  }

  function resetInputAndTouches(): void {
    input.clearTransient();
    touchUI.resetTouches();
  }

  function computePlanetViewport(cw: number, ch: number): {
    offsetX: number;
    offsetY: number;
    drawW: number;
    drawH: number;
    scale: number;
    logicalW: number;
    logicalH: number;
  } {
    if (!layout.isPortrait) {
      const scale = Math.min(cw / VIEW_W, ch / VIEW_H);
      const drawW = Math.floor(VIEW_W * scale);
      const drawH = Math.floor(VIEW_H * scale);
      const offsetX = Math.floor((cw - drawW) * 0.5);
      const offsetY = Math.floor((ch - drawH) * 0.5);
      return { offsetX, offsetY, drawW, drawH, scale, logicalW: VIEW_W, logicalH: VIEW_H };
    }

    const { vpX, vpY, vpW, vpH } = layout;
    // Scale pixel art by portrait game viewport height (~176 logical px), keeping visible width in [150, 320]
    // and strictly square pixels (~1.8x-2.2x larger than letterboxed 16:9 on mobile portrait).
    let scale = vpH / 176;
    if (vpW / scale < 150) {
      scale = vpW / 150;
    } else if (vpW / scale > VIEW_W) {
      scale = vpW / VIEW_W;
    }
    const maxLogicalH = Math.min(204, planet.grid.height);
    if (vpH / scale > maxLogicalH) {
      scale = vpH / maxLogicalH;
    }
    const logicalW = vpW / scale;
    const logicalH = vpH / scale;
    return { offsetX: vpX, offsetY: vpY, drawW: vpW, drawH: vpH, scale, logicalW, logicalH };
  }

  function computeSpaceScale(isPortrait: boolean, vpW: number, vpH: number): number {
    return isPortrait
      ? Math.max(1, Math.min(vpW / 320, vpH / 340))
      : Math.max(1, Math.min(vpW / 560, vpH / 330));
  }

  function handleResize(): void {
    const vw = Math.max(320, window.visualViewport?.width ?? window.innerWidth);
    const vh = Math.max(180, window.visualViewport?.height ?? window.innerHeight);
    const isPortrait = vh > vw;
    const rawDpr = window.devicePixelRatio || 1;
    // Cap main canvas DPR based on user quality tier & device form-factor
    const maxDpr = getQualityDprCap(settings.quality, input.isTouchDevice || isPortrait);
    const dpr = Math.min(rawDpr, maxDpr);
    const cw = Math.max(320, Math.floor(vw * dpr));
    const ch = Math.max(180, Math.floor(vh * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    ctx.imageSmoothingEnabled = false;

    document.body.classList.toggle('is-portrait', isPortrait);

    const uiStyle = window.getComputedStyle(uiRoot);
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
      const deckInnerH = input.isTouchDevice
        ? Math.round(Math.max(212, Math.min(286, usableH * 0.33)))
        : Math.round(Math.max(52, Math.min(72, usableH * 0.085)));

      vpTopCss = Math.round(safeTop + topHudCss);
      bottomControlsCss = Math.round(safeBottom + deckInnerH);
      vpHCss = Math.max(180, Math.round(vh - vpTopCss - bottomControlsCss));

      const minVpH = Math.round(usableH * 0.48);
      if (vpHCss < minVpH && input.isTouchDevice) {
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

    layout = {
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

    hud.setPortraitLayout(isPortrait, vpTopCss, vpTopCss + vpHCss);
    touchUI.setPortraitLayout(isPortrait);

    const pVp = computePlanetViewport(cw, ch);
    planet.setViewportSize(pVp.logicalW, pVp.logicalH);
    input.setViewportRect(
      pVp.offsetX,
      pVp.offsetY,
      pVp.drawW,
      pVp.drawH,
      pVp.logicalW,
      pVp.logicalH
    );

    const spaceVpW = isPortrait ? vpW : cw;
    const spaceVpH = isPortrait ? vpH : ch;
    if (state.mode === 'SPACE') {
      solar.prewarmSpaceCaches(
        spaceVpW,
        spaceVpH,
        computeSpaceScale(isPortrait, spaceVpW, spaceVpH),
        lockedPlanetId
      );
    } else {
      solar.ensureBg(spaceVpW, spaceVpH);
    }
    titleScreen.resize();
    input.refreshCanvasRect();
  }

  function handleCanvasClick(canvasX: number, canvasY: number): void {
    if (state.mode !== 'SPACE' || isAnyModalOpen(false)) return;
    const vp = lastSpaceViewport;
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
    const picked = solar.pickPlanetAtLogical(lx, ly);
    if (!picked) return;

    sound.playUiClick(true);
    const labelName =
      picked.id === 'debris' && !solar.isDebrisActive(state.loop.elapsed)
        ? '外环奇点带'
        : picked.name;
    if (lockedPlanetId === picked.id) {
      lockedPlanetId = null;
      hud.showToast(`已取消锁定 ${picked.id === 'debris' ? labelName : picked.shortName}`);
    } else {
      lockedPlanetId = picked.id;
      hud.showToast(`◎ 已锁定目标：${labelName}（按 Shift/Space/V 匹配相对速度）`);
    }
  }

  function cycleLockedTarget(): void {
    const includeDebris =
      solar.isDebrisActive(state.loop.elapsed) || lockedPlanetId === 'debris';
    const order: Array<PlanetBody['id'] | null> = includeDebris
      ? [...BASE_TARGET_CYCLE, 'debris', null]
      : [...BASE_TARGET_CYCLE, null];
    const idx = order.indexOf(lockedPlanetId);
    const nextId = order[(idx + 1) % order.length];
    lockedPlanetId = nextId;
    const nextPlanet = solar.getPlanetById(nextId);
    sound.playUiClick(true);
    if (nextPlanet) {
      const labelName =
        nextPlanet.id === 'debris' && !solar.isDebrisActive(state.loop.elapsed)
          ? '外环奇点带'
          : nextPlanet.name;
      hud.showToast(`◎ 已锁定目标：${labelName}`);
    } else {
      hud.showToast('已取消目标锁定（恢复恒星系惯性减速）');
    }
  }

  function handleWorldReset(): void {
    sound.stopAllContinuous();
    sound.resetLoopVoices();
    activeMusicTrack = null;
    musicHysteresisTimer = 0;
    supernovaWarnVoicePlayed = false;
    trueEndingVoicePlayed = false;
    orreryScrubSec = null;
    logModal.clearScrub();
    planet.resetForNewLoop();
    astronaut.reset(planet.meta.spawnX, planet.meta.spawnY);
    gun.reset();
    gun.setResonantNozzle(log.hasUpgrade('resonant_nozzle'));
    beacon.reset();
    beaconTelemetry = null;
    remoteSyncAccum = 0;
    ship.clearTrail();
    ship.clearOverclock();
    ship.syncPrev();
    prevSpaceCamX = spaceCamX;
    prevSpaceCamY = spaceCamY;
    clearMicroTelemetry();
    solar.reset();
    lockedPlanetId = null;
    activeOxygenVent = null;
    lastVentId = null;
    lowO2WarnCooldown = 0;
    coreTransitCooldown = 0;
    coreSealHintCooldown = 0;
    pendingCoreTransitZone = null;
    cameraShakeTimer = 0;
    dozeOverlayTimer = 0;
    lastCountdownPulseSec = -1;
    supernovaBoomPlayed = false;
    wasUndergroundHomeworld = false;
    wasCometPerihelion = false;
    wasDebrisOpen = false;
    endingOverlay.hide();
    hud.hideDialogue();
    hud.clearOxygenWarningToast();
    resetInputAndTouches();

    if (state.lastResetHadDetachedAnchor) {
      state.lastResetHadDetachedAnchor = false;
      hud.showToast(`${DETACHED_REWIND_MSG}（日志已保留）`);
    } else if (state.shipUnlocked && log.hasLinkedStatue) {
      hud.showToast(`记忆已回溯（循环 #${log.loopCount}）· 密码已保存，可直接登船`);
    } else if (log.hasLinkedStatue) {
      hud.showToast(
        `记忆已回溯（循环 #${log.loopCount}）· ${LOOP_DURATION_SECONDS} 秒倒计时重启`
      );
    }
  }

  function handleWorldSwap(
    target: 'PLANET' | 'SPACE',
    targetPlanetId?: PlanetId,
    whiteHole = false,
    spaceOverclockSec = 0
  ): void {
    hud.hideDialogue();
    hud.clearOxygenWarningToast();
    orreryScrubSec = null;
    resetInputAndTouches();
    sound.setSteamUpdraftActive(false);
    sound.setCometThermalAmbient(0);
    gun.clearAirborneOnPlanetSwap();
    clearMicroTelemetry();
    activeOxygenVent = null;
    lastVentId = null;
    coreTransitCooldown = 0;
    coreSealHintCooldown = 0;
    pendingCoreTransitZone = null;

    if (target === 'SPACE') {
      astronaut.clearCoreOvercharge();
      astronaut.clearThermalBoost();
      solar.syncPrev();
      if (whiteHole) {
        const debris = solar.getPlanetById('debris') ?? solar.getHomeworld();
        ship.warpToWhiteHole(debris);
        lockedPlanetId = 'debris';
      } else {
        const originBody =
          solar.getPlanetById(planet.planetId) ?? solar.getHomeworld();
        ship.launchFrom(originBody);
      }
      if (spaceOverclockSec > 0) {
        ship.activateOverclock(spaceOverclockSec);
        sound.playSpaceOverclock();
      }
      spaceCamX = prevSpaceCamX = ship.x;
      spaceCamY = prevSpaceCamY = ship.y;
      lastSpaceTelLockedId = undefined;
      // Pre-warm Space background & orbit map during transition midpoint so first visible space frame is stutter-free
      const sVpW = layout.isPortrait ? layout.vpW : canvas.width;
      const sVpH = layout.isPortrait ? layout.vpH : canvas.height;
      const sScale = computeSpaceScale(layout.isPortrait, sVpW, sVpH);
      solar.prewarmSpaceCaches(sVpW, sVpH, sScale, lockedPlanetId);
      // Defer remote beacon sync slightly past the swap frame
      remoteSyncAccum = beacon.active ? 0.85 : 0;
      if (whiteHole) {
        const debrisOpen = solar.isDebrisActive(state.loop.elapsed);
        if (debrisOpen) wasDebrisOpen = true;
        hud.showToast(
          spaceOverclockSec > 0
            ? `⚡ 奇点弹射至外环！自带 ${Math.round(spaceOverclockSec)}s 太空超频推进（推力 +35%）`
            : debrisOpen
              ? '✦ 已被奇点白洞抛射至外环残骸带！'
              : '✦ 已被奇点白洞抛射至外环奇点带！（尚无实体残骸抛射）'
        );
      } else {
        if (spaceOverclockSec > 0) {
          sound.playVoice('radio_core');
          hud.showToast(
            `⚡ 星核余能注入推进器！获得 ${Math.round(spaceOverclockSec)}s 太空超频推进（推力 +35%）`
          );
        } else {
          sound.playVoice('radio_launch');
        }
      }
    } else {
      ship.clearTrail();
      ship.clearOverclock();
      astronaut.clearCoreOvercharge();
      astronaut.clearThermalBoost();
      const destId: PlanetId = targetPlanetId ?? 'homeworld';
      planet.switchToPlanet(destId, state.loop.elapsed);
      const meta = planet.meta;
      const def = planet.def;

      // Place astronaut cleanly beside the parked ship on landing pad (canonical Z = 2)
      astronaut.x = meta.shipX - 18;
      astronaut.y = meta.shipY;
      astronaut.z = DEFAULT_SLICE_Z;
      astronaut.vz = 0;
      astronaut.syncPrev();
      astronaut.vx = 0;
      astronaut.vy = 0;
      astronaut.oxygen = 100;
      astronaut.oxygenStatus = def.hasAtmosphere ? 'surface' : 'vent';
      astronaut.fuel = 100;
      planet.slices.setActiveZ(DEFAULT_SLICE_Z);
      planet.snapCameraTo(astronaut.x, astronaut.y);

      if (beacon.active) {
        beacon.planetId === destId ? syncLocalBeacon(true) : syncRemoteBeaconTelemetry();
      }

      if (destId === 'hourglass') {
        const winLabel = getHourglassWindowLabel();
        hud.showToast(
          `✦ 已着陆沙漏星 1.38G（${winLabel}）· 高重力无大气，飞船与地下晶簇可补氧`
        );
      } else if (destId === 'comet') {
        const cometHeat = solar.getPlanetAmbientHeat('comet');
        wasCometPerihelion = cometHeat >= 0.65;
        const cometLabel = getCometWindowLabel();
        hud.showToast(
          `✦ 已着陆冰彗星 0.35G（${cometLabel}）· 低重力无大气，飞船与晶簇可补氧`
        );
      } else if (destId === 'hollow') {
        if (log.hollowBackLauncherUnlocked) {
          planet.openDoorById('hollow_core_seal_door');
        }
        hud.showToast(
          `✦ 已着陆碎空星 0.62G（${getHollowWindowLabel()}）· 轻重力无大气，喷沙可护桥隔热`
        );
      }
    }
  }

  function getHollowWindowLabel(): string {
    const t = state.loop.elapsed;
    if (t >= 105) return '1:45 悬桥已崩 · 圣殿裂隙敞开';
    if (t >= 75) return '中窗 · 熔岩蚀裂悬桥中';
    return '早窗 · 悬桥可通行（1:45 崩塌）';
  }

  function getHourglassWindowLabel(): string {
    const t = state.loop.elapsed;
    if (t < 55) return '流沙早窗 · 下殿畅通';
    if (t < 115) return '流沙中窗 · 沙坡已升';
    return '晚窗 · 漏斗塔已显露';
  }

  function getCometWindowLabel(): string {
    const t = state.loop.elapsed;
    const heat = solar.getPlanetAmbientHeat('comet');
    const heatPct = Math.round(heat * 100);
    if (t < 65 && heat < 0.65) {
      return `远星冰封 · 热力 ${heatPct}%（1:05 融冰）`;
    }
    if (heat >= 0.65) {
      return `☀ 近星融冰 · 热力 ${heatPct}%`;
    }
    return `退离近星 · 裂隙已通 · 热力 ${heatPct}%`;
  }

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    accumulator += dt;

    let stepped = false;
    while (accumulator >= FIXED_DT) {
      fixedUpdate(FIXED_DT);
      accumulator -= FIXED_DT;
      stepped = true;
    }

    if (stepped) {
      syncUI();
    }

    const alpha = Math.min(1, Math.max(0, accumulator / FIXED_DT));
    render(alpha);
    requestAnimationFrame((t) => loop(t));
  }

  function fixedUpdate(dt: number): void {
    const modalOpen = isAnyModalOpen();
    if (state.mode === 'TITLE') {
      titleScreen.tick(dt);
      sound.setSteamUpdraftActive(false);
      sound.setLoopTensionPad(0);
      sound.setCometThermalAmbient(0);
      return;
    }

    if (campfireFadeTimer > 0) {
      campfireFadeTimer = Math.max(0, campfireFadeTimer - dt);
    }
    if (pendingWelcomeTimer > 0 && !modalOpen && state.mode === 'PLANET') {
      pendingWelcomeTimer = Math.max(0, pendingWelcomeTimer - dt);
      if (pendingWelcomeTimer <= 0) {
        sound.playVoice('ella_welcome', { loopOnce: true });
      }
    }

    const prevMode = state.mode;
    state.update(dt, modalOpen);

    if (state.mode === 'ENDING' && state.ending) {
      sound.setSteamUpdraftActive(false);
      if (state.ending.kind === 'true' && !trueEndingVoicePlayed && state.ending.elapsed >= 2.45) {
        trueEndingVoicePlayed = true;
        sound.playVoice('ending_true', { loopOnce: false, showSubtitle: false });
      }
      endingOverlay.update(state.ending.elapsed);
      syncUI();
      return;
    }

    // Trigger Supernova audio boom upon entering SUPERNOVA
    if (state.mode === 'SUPERNOVA' && !supernovaBoomPlayed) {
      supernovaBoomPlayed = true;
      hud.clearOxygenWarningToast();
      orreryScrubSec = null;
      logModal.clearScrub();
      sound.stopAllContinuous();
      activeMusicTrack = null;
      sound.playSupernovaBoom();
      if (!supernovaWarnVoicePlayed) {
        supernovaWarnVoicePlayed = true;
        sound.playVoice('radio_supernova', { loopOnce: true });
      }
    } else if (prevMode === 'SUPERNOVA' && state.mode !== 'SUPERNOVA') {
      supernovaBoomPlayed = false;
    }

    // Smooth 4-OST track routing with surface/depth hysteresis (1.2s crossfade)
    if (state.mode === 'SPACE') {
      musicHysteresisTimer = 0;
      if (activeMusicTrack !== 'space') {
        activeMusicTrack = 'space';
        sound.setMusicTrack('space', 1.2);
      }
    } else if (state.mode === 'PLANET') {
      const dl = planet.getDepthLayer(astronaut.y);
      const wantDepth = dl >= 3 || (dl === 2 && planet.activeSliceZ >= 3);
      const wantSurface = dl === 1 && planet.activeSliceZ <= 2;
      if (activeMusicTrack !== 'surface' && activeMusicTrack !== 'abyss') {
        musicHysteresisTimer = 0;
        activeMusicTrack = wantDepth ? 'abyss' : 'surface';
        sound.setMusicTrack(activeMusicTrack, 1.2);
      } else if (activeMusicTrack === 'surface' && wantDepth) {
        musicHysteresisTimer += dt;
        if (musicHysteresisTimer >= 0.8) {
          musicHysteresisTimer = 0;
          activeMusicTrack = 'abyss';
          sound.setMusicTrack('abyss', 1.2);
        }
      } else if (activeMusicTrack === 'abyss' && wantSurface) {
        musicHysteresisTimer += dt;
        if (musicHysteresisTimer >= 1.2) {
          musicHysteresisTimer = 0;
          activeMusicTrack = 'surface';
          sound.setMusicTrack('surface', 1.2);
        }
      } else {
        musicHysteresisTimer = 0;
      }
    }

    // Dynamic 180s soundscape: 150s-180s Red Giant tension pad + Ice Comet perihelion thermal pulse
    if (
      modalOpen ||
      state.loop.phase !== 'ACTIVE' ||
      state.mode === 'SUPERNOVA' ||
      state.mode === 'TRANSITION'
    ) {
      sound.setLoopTensionPad(0);
      sound.setCometThermalAmbient(0);
    } else {
      const elapsed = state.loop.elapsed;
      const tension =
        elapsed >= TIMELINE_WINDOWS.redGiantStartSec
          ? Math.min(1, (elapsed - TIMELINE_WINDOWS.redGiantStartSec) / 20)
          : 0;
      sound.setLoopTensionPad(tension);

      let thermalIntensity = 0;
      const cometHeat = solar.getPlanetAmbientHeat('comet');
      if (state.mode === 'PLANET' && planet.planetId === 'comet') {
        if (cometHeat >= 0.42) {
          thermalIntensity = Math.min(1, (cometHeat - 0.42) / 0.46);
        }
      } else if (state.mode === 'SPACE' && cometHeat >= 0.5) {
        const comet = solar.getPlanetById('comet');
        if (comet) {
          const dist = Math.hypot(comet.x - ship.x, comet.y - ship.y);
          if (dist < 120) {
            thermalIntensity = Math.min(1, (1 - dist / 120) * cometHeat * 0.85);
          }
        }
      }
      sound.setCometThermalAmbient(thermalIntensity);
    }

    // Final 30s Supernova countdown prelude pulse & 28s radio warning voice
    if (
      !modalOpen &&
      state.loop.phase === 'ACTIVE' &&
      state.mode !== 'SUPERNOVA' &&
      state.loop.remaining <= 30 &&
      state.loop.remaining > 0
    ) {
      if (state.loop.remaining <= 28 && !supernovaWarnVoicePlayed) {
        supernovaWarnVoicePlayed = true;
        sound.playVoice('radio_supernova', { loopOnce: true });
      }
      const sec = Math.ceil(state.loop.remaining);
      const shouldPulse = sec <= 12 || sec % 2 === 0;
      if (shouldPulse && sec !== lastCountdownPulseSec) {
        lastCountdownPulseSec = sec;
        sound.playSupernovaPulse(sec);
      }
    }

    if (dozeOverlayTimer > 0) {
      dozeOverlayTimer = Math.max(0, dozeOverlayTimer - dt);
    }
    if (lowO2WarnCooldown > 0) {
      lowO2WarnCooldown = Math.max(0, lowO2WarnCooldown - dt);
    }
    if (!modalOpen && state.mode === 'PLANET' && coreTransitCooldown > 0) {
      coreTransitCooldown = Math.max(0, coreTransitCooldown - dt);
    }
    if (!modalOpen && state.mode === 'PLANET' && coreSealHintCooldown > 0) {
      coreSealHintCooldown = Math.max(0, coreSealHintCooldown - dt);
    }
    if (!modalOpen && state.mode === 'PLANET' && zBlockHintCooldown > 0) {
      zBlockHintCooldown = Math.max(0, zBlockHintCooldown - dt);
    }
    if (cameraShakeTimer > 0) {
      cameraShakeTimer = Math.max(0, cameraShakeTimer - dt);
    }

    // Keep solar system orbiting continuously during active loop
    if (!modalOpen && state.loop.phase === 'ACTIVE' && state.mode !== 'SUPERNOVA') {
      solar.update(dt);
      // 1Hz lightweight remote patrol when Scout Beacon is deployed on another planet (or player is in SPACE)
      if (
        beacon.active &&
        beacon.planetId &&
        (state.mode === 'SPACE' || beacon.planetId !== planet.planetId)
      ) {
        remoteSyncAccum += dt;
        if (remoteSyncAccum >= 1.0) {
          remoteSyncAccum -= 1.0;
          syncRemoteBeaconTelemetry();
        }
      }
    }

    if (state.mode === 'PLANET') {
      updatePlanetMode(dt, modalOpen);
    } else if (state.mode === 'SPACE') {
      sound.setSteamUpdraftActive(false);
      updateSpaceMode(dt, modalOpen);
    } else {
      sound.setSteamUpdraftActive(false);
    }
    uiTick = (uiTick + 1) & 0xffff;
  }

  function updatePlanetMode(dt: number, modalOpen: boolean): void {
    planet.syncRenderCameraToCurrent();
    const shoulder = astronaut.getShoulderPos();
    const shoulderScreen = planet.worldToScreen(shoulder.x, shoulder.y);
    const snap = input.sample(shoulderScreen.sx, shoulderScreen.sy, modalOpen);

    if (modalOpen) {
      sound.setSteamUpdraftActive(false);
      clearMicroTelemetry();
      return;
    }

    const def = planet.def;
    const meta = planet.meta;
    const grid = planet.grid;

    // Fuel & O2 recharge near campfire or landed spaceship (radius 40px)
    const dCamp =
      meta.campfireX !== undefined && meta.campfireY !== undefined
        ? Math.hypot(
            grid.shortestDeltaX(astronaut.x, meta.campfireX),
            astronaut.y - meta.campfireY
          )
        : Infinity;
    const dShip = Math.hypot(
      grid.shortestDeltaX(astronaut.x, meta.shipX),
      astronaut.y - meta.shipY
    );
    const nearShipOrCamp = dCamp < 34 || dShip < 40;

    // Oxygen zone logic: Homeworld surface has atmosphere; underground & airless planets consume O2 except near ship/vents!
    const activeVent = planet.findActiveOxygenVent(astronaut.x, astronaut.y);
    activeOxygenVent = activeVent;
    const hasSurfaceAtmo = def.hasAtmosphere && astronaut.y <= def.surfaceAtmoMaxY;
    const nearOxygenSupply = activeVent !== null || (!def.hasAtmosphere && dShip < 40);

    // Subtle toast upon descending into Homeworld underground cavern
    if (def.id === 'homeworld') {
      const undergroundNow = !hasSurfaceAtmo;
      if (undergroundNow && !wasUndergroundHomeworld && !activeVent) {
        hud.showToast('进入地下地热腔 · 氧气开始消耗，靠近发光晶簇可补氧');
      }
      wasUndergroundHomeworld = undergroundNow;
    }

    if (activeVent && lastVentId !== activeVent.id) {
      lastVentId = activeVent.id;
      if (astronaut.oxygen < 96) {
        hud.showToast(`✦ 靠近${activeVent.label} · 正在快速补充氧气与燃料`);
      }
    } else if (!activeVent) {
      lastVentId = null;
    }

    const antigravityZone = planet.findAntigravityZone(astronaut.x, astronaut.y);
    const effG = planet.getEffectiveGravity(astronaut.y);
    const prevOc = astronaut.coreOverchargeTimer;
    const deathReason = astronaut.update(
      dt,
      grid,
      {
        moveX: snap.moveX,
        moveZ: snap.moveZ,
        jumpPressed: snap.jumpPressed,
        jumpHeld: snap.jumpHeld,
        jetpackHeld: snap.jetpackHeld,
        aimAngle: snap.aimAngle,
        gunFiring: snap.gunFiring,
      },
      {
        hasPlanetAtmo: def.hasAtmosphere,
        hasSurfaceAtmo,
        nearOxygenVent: nearOxygenSupply,
        nearFuelSource: nearShipOrCamp,
        gravityScale: effG,
        antigravityZone,
        upgradeMask: log.upgradeBitmask,
        goldenResonance: log.hasAllCoreSeals,
        sensors: meta.sensors,
        depthSlices: planet.slices,
      }
    );

    if (astronaut.footstepAudioEvent) {
      sound.playFootstep(astronaut.footstepAudioEvent);
    }
    if (astronaut.jetpackIgniteEvent) {
      sound.playJetpackIgnite();
    }
    if (astronaut.zStepAudioEvent === 'in' || astronaut.zStepAudioEvent === 'out') {
      sound.playSliceStep(astronaut.zStepAudioEvent);
      if (!settings.ftueZDone) {
        settings.ftueZDone = true;
        saveSettings(settings);
      }
    } else if (astronaut.zStepAudioEvent === 'blocked') {
      sound.playSliceStep('blocked');
      if (zBlockHintCooldown <= 0) {
        zBlockHintCooldown = 2.6;
        hud.showToast(
          astronaut.zBlockedDir > 0
            ? '后方切面为实心岩壁，无法切入'
            : '前方切面为实心岩壁，无法切出'
        );
      }
    }

    // Lightweight FTUE progress tracking & contextual voice guidance (zero per-frame allocations)
    if (!settings.ftueMoveDone && Math.abs(snap.moveX) > 0.25) {
      settings.ftueMoveDone = true;
      saveSettings(settings);
    }
    if (!settings.ftueJumpDone && (snap.jumpPressed || astronaut.jetpacking)) {
      settings.ftueJumpDone = true;
      saveSettings(settings);
    }
    if (
      def.id === 'homeworld' &&
      !settings.ftueZDone &&
      !depthGuideAutoPlayed &&
      astronaut.x >= 376 &&
      astronaut.x <= 416 &&
      astronaut.y >= 124 &&
      astronaut.y <= 158
    ) {
      depthGuideAutoPlayed = true;
      sound.playVoice('ella_guide_depth', { loopOnce: true });
    }
    if (
      !beacon.active &&
      !beaconGuideAutoPlayed &&
      ((def.id === 'hourglass' && astronaut.x >= 478 && astronaut.x <= 512 && astronaut.y >= 132 && astronaut.y <= 165) ||
        (def.id === 'comet' && astronaut.x >= 160 && astronaut.x <= 195 && astronaut.y >= 140 && astronaut.y <= 175) ||
        (def.id === 'hollow' && astronaut.x >= 538 && astronaut.x <= 570 && astronaut.y >= 80 && astronaut.y <= 112))
    ) {
      beaconGuideAutoPlayed = true;
      sound.playVoice('ella_guide_beacon', { loopOnce: true });
    }

    const activeGrid = planet.grid;

    // Continuous steam / antigravity / core-boost updraft wind SFX
    sound.setSteamUpdraftActive(
      astronaut.inSteamUpdraft || astronaut.inAntigravity || astronaut.inCoreBoost
    );

    if (deathReason) {
      astronaut.clearCoreOvercharge();
      astronaut.clearThermalBoost();
      hud.clearOxygenWarningToast();
      resetInputAndTouches();
      planet.capturePrevCamera();
      planet.syncRenderCameraToCurrent();
      astronaut.syncPrev();
      state.triggerSupernova(deathReason);
      return;
    }

    // 3-stage Core Overcharge audio countdown: 1Hz chirp (15..6s), 2Hz dual-beat (5..0s), natural fade at 0s
    if (prevOc > 0) {
      const curOc = astronaut.coreOverchargeTimer;
      if (curOc <= 0) {
        sound.playOverchargeFade();
      } else if (curOc <= 5) {
        const curHalf = Math.ceil(curOc * 2);
        if (curHalf < Math.ceil(prevOc * 2) && curHalf > 0) {
          sound.playOverchargeTick(curHalf * 0.5);
        }
      } else if (curOc <= 15) {
        const curWhole = Math.ceil(curOc);
        if (curWhole < Math.ceil(prevOc) && curWhole > 5) {
          sound.playOverchargeTick(curWhole);
        }
      }
    }

    // Singularity bottom core contact (Phase 4A/4B white-hole warp — strictly bounded to Sanctum vortex well, isolated from L3/L4 CoreTransitZone)
    const sz = meta.singularityZone;
    if (
      sz &&
      astronaut.y >= sz.y &&
      astronaut.y <= (sz.maxY ?? sz.y + 18) &&
      astronaut.x >= sz.x0 &&
      astronaut.x <= sz.x1
    ) {
      handleSingularityContact(sz.spaceOverclockSec ?? 0);
      return;
    }

    // Backside Singularity Launcher Well (unlocked permanently after breaking Hollow's CoreSealDoor -> 20s Space Overclock!)
    const bsz = meta.backSingularityZone;
    if (
      bsz &&
      astronaut.y >= bsz.y &&
      astronaut.y <= (bsz.maxY ?? bsz.y + 18) &&
      astronaut.x >= bsz.x0 &&
      astronaut.x <= bsz.x1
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
        handleSingularityContact(bsz.spaceOverclockSec ?? 20);
        return;
      }
    }

    // Generic L4 CoreTransitZone antipodal core traversal (0.45s flash-free flip -> (x + W/2) % W, vy=-78, 1.4s escort, 1.8s cooldown)
    const ctz = meta.coreTransitZone;
    if (ctz && coreTransitCooldown <= 0 && astronaut.y >= ctz.triggerY) {
      handleCoreTransitTrigger(ctz);
      return;
    }

    // Clear any residual low-O2 warning toast as soon as safe atmosphere/supply or safe O2 level is restored
    if (
      astronaut.oxygenStatus === 'surface' ||
      astronaut.oxygenStatus === 'vent' ||
      astronaut.oxygen >= 35
    ) {
      hud.clearOxygenWarningToast();
      if (astronaut.oxygen >= 50) {
        lowO2WarnCooldown = 0;
      }
    }

    // Low O2 alert while draining
    if (
      (astronaut.oxygenStatus === 'underground' ||
        astronaut.oxygenStatus === 'vacuum' ||
        astronaut.oxygenStatus === 'water') &&
      astronaut.oxygen < 28 &&
      lowO2WarnCooldown <= 0
    ) {
      lowO2WarnCooldown = 7;
      hud.showToast(
        astronaut.oxygenStatus === 'water'
          ? '⚠ 水下氧气不足！请尽快浮出水面呼吸'
          : astronaut.oxygenStatus === 'vacuum'
            ? `⚠ ${def.shortName}无大气低氧！请尽快靠近飞船或古代补氧晶簇`
            : '⚠ 氧气不足！请靠近地下发光晶簇或沿东侧阶台返回地表',
        'oxygen-warning'
      );
    }

    const updatedShoulder = astronaut.getShoulderPos();
    const gunEvents = gun.update(
      dt,
      activeGrid,
      updatedShoulder.x,
      updatedShoulder.y,
      snap.aimAngle,
      snap.gunFiring,
      snap.effectiveGunMode,
      planet.getEffectiveGravity(updatedShoulder.y)
    );
    if (gunEvents.feedback) {
      hud.showToast(gunEvents.feedback);
    }
    if (gunEvents.vacuumed > 0) {
      sound.playSandVacuum();
    }
    if (gunEvents.sprayed > 0) {
      sound.playSandSpray();
    }
    if (gunEvents.meltedIce > 0) {
      sound.playIceMelt();
    }

    // Scout Beacon deploy / recall ([B] or touch button)
    if (snap.beaconPressed) {
      if (beacon.active) {
        recallBeacon(true);
      } else {
        const deployed = beacon.deploy(
          def.id,
          updatedShoulder.x,
          updatedShoulder.y,
          snap.aimAngle,
          activeGrid
        );
        if (!deployed) {
          hud.showToast(`⚠ 探测信标熔毁冷却中（${beacon.cooldown.toFixed(1)}s）`);
        } else {
          sound.playBeaconChirp(true);
          remoteSyncAccum = 0;
          syncLocalBeacon(true);
          hud.showToast('📡 已抛射探测信标（再次按 [B] 收回）');
        }
      }
    }

    // Step cellular automata simulation + 10Hz mechanisms
    const ambientHeat = solar.getPlanetAmbientHeat(def.id);
    if (def.id === 'homeworld') {
      // Auto-unlock Sunken Star Basin surface gate once player rises from the antipodal shaft into the sealed ruin
      if (
        astronaut.x >= 1034 &&
        astronaut.x <= 1116 &&
        astronaut.y >= 164 &&
        astronaut.y <= 212
      ) {
        if (planet.openDoorById('hw_antipode_gate')) {
          sound.playGateToggle(true);
          hud.showToast('✦ 已抵达沉星盆地遗迹底层！地表封门光门已从内侧永久解封');
        }
      }
    } else if (def.id === 'hourglass') {
      // Auto-unlock West Cliff one-way return gate from the back continent side (x < 1388)
      if (
        astronaut.x >= 1344 &&
        astronaut.x <= 1385 &&
        astronaut.y >= 64 &&
        astronaut.y <= 96
      ) {
        if (planet.openDoorById('hg_cliff_gate')) {
          sound.playGateToggle(true);
          hud.showToast('✦ 西断崖单向返程光门已从背面解封，可直返着陆区飞船！');
        }
      }
    } else if (def.id === 'comet') {
      const inPerihelion = ambientHeat >= 0.65;
      if (inPerihelion && !wasCometPerihelion) {
        wasCometPerihelion = true;
        sound.playIceMelt();
        hud.showToast('☀ 冰彗星掠过近星点！恒星强辐射正在融化北裂隙万年玄冰！');
      } else if (!inPerihelion && wasCometPerihelion) {
        wasCometPerihelion = false;
        hud.showToast('冰彗星渐离近星点 · 已融通的寒核裂隙与蓄水保持畅通');
      }

      // Auto-unlock Sanctuary East One-Way Return Gate once astronaut is truly inside Frost Core Sanctuary
      // (interior chamber in cometBuilder.ts: x = 336..481, y = 68..103; roof slab y = 62..67, floor y = 104, east gate x = 482..485)
      const astroHeadY = astronaut.y - astronaut.height;
      if (
        astronaut.x >= 384 &&
        astronaut.x <= 480 &&
        astroHeadY >= 68 &&
        astronaut.y <= 105
      ) {
        if (planet.openDoorById('comet_sanctuary_exit')) {
          sound.playGateToggle(true);
          hud.showToast('✦ 已抵达寒核圣殿！东侧返程光门已从内侧解封');
        }
      }
    } else if (def.id === 'hollow') {
      if (meta.extras.bridgeCollapsed && !meta.extras.collapseAnnounced) {
        meta.extras.collapseAnnounced = true;
        sound.playGateToggle(false);
        hud.showToast('✦ 1:45 奇点潮汐脉冲！熔核悬桥崩塌，奇点圣殿顶盖裂隙已敞开！');
      }
      // Late-window inner-side safety unlock so players descending through 1:45 roof chasm can return via Observatory stairs
      if (
        astronaut.x >= 434 &&
        astronaut.x <= 459 &&
        astronaut.y >= 106 &&
        astronaut.y <= 148
      ) {
        const scSensor = meta.sensors.find((s) => s.id === 'hollow_steam_sensor');
        if (scSensor && !scSensor.active) {
          scSensor.active = true;
          scSensor.ratio = 1;
        }
        if (planet.openDoorById('hollow_shortcut_gate')) {
          sound.playGateToggle(true);
          hud.showToast('✦ 维护光门已从圣殿内侧解封，可沿阶返回天文台与飞船！');
        }
      }
    }

    // Thermal Boost Crystal pickup (single-loop refill + 15s lift/speed/recharge boost, zero persistence)
    if (planet.collectThermalCrystal(astronaut.x, astronaut.y)) {
      astronaut.triggerThermalBoost(THERMAL_BOOST_SECONDS);
      sound.playThermalBoostPickup();
      hud.showToast(`🔥 采集地热增压晶簇！燃料已回满 · 获得 ${THERMAL_BOOST_SECONDS}s 推力/移速增压`);
    }

    // CoreSealDoor (星核共鸣锁) exclusive proximity check (dist <= 28px)
    const nearSealDoor = planet.findNearestClosedCoreSealDoor(
      astronaut.x,
      astronaut.y - 7,
      28
    );
    if (nearSealDoor) {
      if (astronaut.isCoreOvercharged) {
        if (planet.openDoorById(nearSealDoor.id)) {
          applyOverchargeThermalPulse(
            grid,
            nearSealDoor.x + nearSealDoor.w * 0.5,
            nearSealDoor.y + nearSealDoor.h * 0.5 + 7,
            meta.sensors
          );
          sound.playCoreSealBreak();
          cameraShakeTimer = 0.35;
          if (nearSealDoor.id === 'hollow_core_seal_door') {
            const hadAllSeals = log.hasAllCoreSeals;
            log.markHollowBackLauncherUnlocked();
            if (!hadAllSeals && log.hasAllCoreSeals) {
              announceGoldenResonance();
            } else {
              sound.playUpgradeUnlock();
              hud.showToast(
                '⚡ 星核共鸣锁已破封！永久解锁「背面奇点弹射井」（直出太空 + 20s 超频推进 · 跨循环保留）'
              );
            }
          } else {
            hud.showToast('⚡ 星核过载电荷注入！星核共鸣锁已破封！');
          }
        }
      } else if (coreSealHintCooldown <= 0) {
        coreSealHintCooldown = 5;
        hud.showToast('⚡ 星核共鸣锁已封印 — 需穿过星核携带过载电荷破封');
      }
    }

    // Sync strong-light state before 10Hz mechanism evaluation so LightSensors see live beacon & skylight
    syncPlanetLight(ambientHeat);

    const mechEvents = planet.update(
      state.loop.phase === 'ACTIVE',
      state.loop.elapsed,
      ambientHeat
    );

    if (
      activeGrid.waterLavaReactionsThisStep > 0 ||
      planet.slices.mainGrid.waterLavaReactionsThisStep > 0
    ) {
      sound.playSteamBoil();
    }

    if (mechEvents) {
      for (const p of mechEvents.sensorProgressed) {
        sound.playSensorProgress(p.ratio, p.kind);
      }
      for (const act of mechEvents.sensorActivated) {
        sound.playSensorProgress(1, act.kind);
        const sid = act.sensor.id;
        if (sid === 'obs_sand_lamp') sound.playClueChime(false);
        const msg = SENSOR_TOASTS[sid];
        if (msg) hud.showToast(msg);
      }
      for (const d of mechEvents.doorsToggled) {
        sound.playGateToggle(d.open);
      }
    }

    // Camera smooth wrap-around follow (with prev snapshot for fixed-step alpha interpolation)
    planet.capturePrevCamera();
    planet.followCamera(astronaut.x, astronaut.y - 9, dt, astronaut.grounded, astronaut.z);
    planet.syncRenderCameraToCurrent();

    // Update Scout Beacon (local physics + 20Hz periscope)
    if (beacon.active && beacon.planetId === def.id) {
      if (beacon.updateOnPlanet(dt, activeGrid, planet.getEffectiveGravity(beacon.y))) {
        sound.playBeaconMeltdown();
        beaconTelemetry = null;
        hud.showToast('🔥 探测信标触及熔岩已熔毁回收（冷却 2.0s）');
      } else {
        if (planet.animTick % 3 === 0) refreshLocalBeaconPeriscope();
        if (planet.animTick % 6 === 0) syncLocalBeacon(false);
      }
    } else {
      beacon.tickCooldown(dt);
    }

    // Update Hover / Aim Micro-Telemetry (10Hz sampling + touch 1.5s auto-fade)
    updateMicroTelemetry(dt, updatedShoulder.x, updatedShoulder.y, snap.aimAngle, snap.touchRightActive);

    // Sync strong-light context (atmosphere + Scout Beacon) before interactable checks
    syncPlanetLight(ambientHeat);

    // Check nearby interactables
    currentInteractable = planet.findNearestInteractable(
      astronaut.x,
      astronaut.y,
      state.inventory.bitmask,
      log.upgradeBitmask
    );

    // Outer-Wilds-style auto-resonance on Homeworld Memory Statue
    if (
      currentInteractable?.kind === 'memory_statue' &&
      log.launchCodeKnown &&
      !log.hasLinkedStatue
    ) {
      activateMemoryStatue();
    }

    if (snap.dozePressed) {
      const dozeCtx = getDozeContext();
      if (dozeCtx) {
        performDoze(dozeCtx.placeName, dozeCtx.safeX, dozeCtx.safeY);
      } else {
        const k = currentInteractable?.kind;
        const active = state.loop.phase === 'ACTIVE';
        const msg =
          active && activeOxygenVent && !planet.isVentDozeSafe(activeOxygenVent)
            ? '⚠ 该补氧晶簇位于易掩埋区域，无法安全打盹快进！'
            : !active && (activeOxygenVent || k === 'campfire' || k === 'ship')
              ? '时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进'
              : active && k === 'ship' && planet.planetId === 'homeworld' && !state.shipUnlocked
                ? '飞船尚未解锁，请先输入发射密码或在篝火、补氧晶簇旁打盹快进'
                : '需在篝火、船舱或补氧晶簇旁才可打盹快进';
        hud.showToast(msg);
      }
    } else if (snap.interactPressed && currentInteractable) {
      handlePlanetInteract(currentInteractable);
    }
  }

  function updateSpaceMode(dt: number, modalOpen: boolean): void {
    const snap = input.sample(0, 0, modalOpen);
    clearMicroTelemetry();
    if (modalOpen) return;

    beacon.tickCooldown(dt);
    if (snap.beaconPressed) {
      if (beacon.active) recallBeacon(true);
      else hud.showToast('太空模式下无法发射探测信标（着陆后按 [B] 部署）');
    }

    if (snap.cycleTargetPressed) {
      cycleLockedTarget();
    }

    const lockedPlanet = solar.getPlanetById(lockedPlanetId);
    const hazard = ship.update(
      dt,
      {
        thrustX: snap.moveX,
        thrustY: snap.moveY,
        brakeHeld: snap.brakeHeld,
        matchVelocityPressed: snap.matchVelocityPressed,
      },
      solar,
      state.loop.progress,
      lockedPlanet,
      log.upgradeBitmask,
      log.hasAllCoreSeals
    );

    if (hazard) {
      ship.clearOverclock();
      hud.clearOxygenWarningToast();
      resetInputAndTouches();
      ship.syncPrev();
      solar.syncPrev();
      prevSpaceCamX = spaceCamX;
      prevSpaceCamY = spaceCamY;
      state.triggerSupernova(hazard);
      return;
    }

    if (ship.oxygen >= 35) {
      hud.clearOxygenWarningToast();
    }

    if (ship.oxygen < 25 && lowO2WarnCooldown <= 0) {
      lowO2WarnCooldown = 8;
      hud.showToast(
        '⚠ 飞船维生氧气偏低！请着陆壁炉星、沙漏星或冰彗星停机坪补氧',
        'oxygen-warning'
      );
    }

    prevSpaceCamX = spaceCamX;
    prevSpaceCamY = spaceCamY;
    const lerp = 1 - Math.exp(-9.5 * dt);
    spaceCamX += (ship.x - spaceCamX) * lerp;
    spaceCamY += (ship.y - spaceCamY) * lerp;

    // Notify Space pilot once outer White-Hole Debris erupts at 1:52 (beacon telemetry or unlocked knowledge)
    const debrisOpenNow = solar.isDebrisActive(state.loop.elapsed);
    if (debrisOpenNow && !wasDebrisOpen) {
      wasDebrisOpen = true;
      const beaconOnHollowBridge =
        beacon.active &&
        beacon.planetId === 'hollow' &&
        beacon.x >= 190 &&
        beacon.x <= 450 &&
        beacon.y <= 145;
      if (beaconOnHollowBridge) {
        syncRemoteBeaconTelemetry();
        sound.playBeaconChirp(true);
        hud.showToast('📡 封匣已抛射至外环残骸带！可前往外环对接扫描');
      } else if (log.getTimelineKnowledge().debris) {
        hud.showToast('✦ 1:52 外环白洞漂流残骸带现身！可锁定伴飞并按 [E] 对接');
      }
    }

    const interactTarget = getSpaceInteractTarget();
    if (snap.interactPressed && interactTarget) {
      const target = interactTarget;
      if (target.landable && target.id !== 'debris' && planet.manager.isLandable(target.id)) {
        if (target.scanClue) {
          log.discover(target.scanClue);
        }
        resetInputAndTouches();
        sound.playUiClick(false);
        const label =
          target.id === 'homeworld'
            ? '正在再入 壁炉星 大气层...'
            : `正在减速降落至 ${target.name} 地表...`;
        state.beginTransition('PLANET', label, target.id);
      } else if (target.id === 'debris') {
        if (!debrisOpenNow) {
          sound.playUiClick(true);
          say('飞船雷达 · 外环空域', '雷达扫到一阵细弱的白洞引力波，但眼前只有零星尘埃，暂时什么也没吐出来。');
        } else {
          const isNew = log.discover('hollow_debris');
          sound.playVoice('echo_hollow', { loopOnce: true });
          if (!isNew) sound.playFrequencyChord('●-61', false);
          say('漂流残骸 · 索伦终卷', '摔裂的石匣里静静躺着 碎空 ●-61 与索伦最后的字迹：“三段频率只能把爆炸摁住一瞬；若有人在寒核调谐台展开第四个圆环槽、借碎空奇点接住太阳的余焰，这一次，太阳系或许不必再重来。”');
        }
      } else {
        if (target.scanClue) {
          log.discover(target.scanClue);
        }
        if (target.id === 'comet') {
          const heat = solar.getPlanetAmbientHeat('comet');
          const heatDesc =
            heat >= 0.65
              ? '当前正擦过太阳近旁，北口冰壳正在剧烈融化。'
              : '此刻尚在远星冻封；推算每轮 1:05–2:05 擦过太阳近旁时会自行化开。';
          say('飞船雷达 · 冰彗星', `${heatDesc}深层读数指向第三段共鸣：霜轨 ✦-82。`);
        } else {
          say(`飞船雷达 · ${target.name}`, '地壳深处存在沉眠中的强引力奇点与熔岩蚀桥，相关轨迹已记入日志。');
        }
      }
    }
  }

  function getDozeContext(): {
    desktop: string;
    touch: string;
    placeName: string;
    safeX: number;
    safeY: number;
    viaPrimary: boolean;
  } | null {
    if (state.mode !== 'PLANET' || state.loop.phase !== 'ACTIVE') return null;
    const meta = planet.meta;
    const k = currentInteractable?.kind;
    if (k === 'campfire') {
      return { desktop: '篝火打盹（快进 30s）', touch: '打盹 +30s', placeName: '篝火旁', safeX: meta.spawnX, safeY: meta.spawnY, viaPrimary: true };
    }
    if (k === 'ship' && (planet.planetId !== 'homeworld' || (state.shipUnlocked && log.hasLinkedStatue))) {
      return { desktop: '船舱打盹（快进 30s）', touch: '打盹 +30s', placeName: '飞船舱内', safeX: meta.shipX - 18, safeY: meta.shipY, viaPrimary: false };
    }
    if (activeOxygenVent && planet.isVentDozeSafe(activeOxygenVent)) {
      const v = activeOxygenVent;
      return { desktop: '晶簇旁打盹（快进 30s）', touch: '晶簇打盹 +30s', placeName: v.label, safeX: v.x, safeY: v.y, viaPrimary: false };
    }
    return null;
  }

  function performDoze(placeLabel: string, safeX: number, safeY: number): void {
    if (state.loop.phase !== 'ACTIVE') {
      hud.showToast('时间静止中，激活观测站记忆雕像开启时间循环后可打盹快进');
      return;
    }
    orreryScrubSec = null;
    logModal.clearScrub();

    const advanced = state.loop.fastForward(30);
    if (advanced <= 0) {
      resetInputAndTouches();
      sound.setSteamUpdraftActive(false);
      state.triggerSupernova('太阳坍缩并爆发超新星 — 记忆正在回溯');
      return;
    }

    // Synchronize solar system orbits, ambient heat AND current planet macroscopic time slice!
    solar.update(advanced);
    solar.syncPrev();
    const newHeat = solar.getPlanetAmbientHeat(planet.planetId);
    planet.fastForwardCurrentPlanet(state.loop.elapsed, newHeat);
    astronaut.ensureSafePosition(planet.grid, safeX, safeY);
    astronaut.oxygen = 100;
    astronaut.fuel = 100;
    if (astronaut.coreOverchargeTimer > 0) {
      astronaut.coreOverchargeTimer = Math.max(0, astronaut.coreOverchargeTimer - advanced);
    }
    if (astronaut.thermalBoostTimer > 0) {
      astronaut.thermalBoostTimer = Math.max(0, astronaut.thermalBoostTimer - advanced);
    }
    hud.clearOxygenWarningToast();

    if (planet.planetId === 'comet') {
      wasCometPerihelion = newHeat >= COMET_MELT_HEAT_THRESHOLD;
    }

    // Also advance remote Scout Beacon planet idempotently on +30s doze!
    if (beacon.active && beacon.planetId) {
      beacon.planetId === planet.planetId ? syncLocalBeacon(true) : syncRemoteBeaconTelemetry();
    }

    // If fast-forward crossed 180s, trigger the normal supernova loop-end spectacle & reset
    if (state.loop.remaining <= 0) {
      resetInputAndTouches();
      sound.setSteamUpdraftActive(false);
      state.triggerSupernova('打盹跨越循环终点 — 太阳坍缩并爆发超新星，记忆正在回溯');
      return;
    }

    sound.playUiClick(true);
    sound.playVoice('ella_doze');

    const secs = Math.round(advanced);
    dozeOverlayTimer = 0.85;
    dozeOverlayLabel = `✦ 在${placeLabel}打盹 · 时间快进 +${secs} 秒...`;
    const extra =
      planet.planetId === 'hourglass'
        ? ` · ${getHourglassWindowLabel()}`
        : planet.planetId === 'comet'
          ? ` · ${getCometWindowLabel()}`
          : planet.planetId === 'hollow'
            ? ` · ${getHollowWindowLabel()}`
            : ' · 太阳系轨道同步推进';
    hud.showToast(
      `✦ 已快进 +${secs} 秒（剩余 ${state.loop.formatRemaining()}）${extra}`
    );
  }

  function openElaGuideDialogue(): void {
    resetInputAndTouches();
    sound.playUiClick(true);
    if (!settings.ftueEllaDone) {
      settings.ftueEllaDone = true;
      saveSettings(settings);
    }

    const hasHomeFreq = log.has('homeworld_freq');
    const hasHgFreq = log.has('hourglass_freq');
    const hasCometFreq = log.has('comet_core_freq');
    const hasHollowFreq = log.has('hollow_freq') || log.has('hollow_debris');
    const hasThreeBaseFreqs = hasHomeFreq && hasHgFreq && hasCometFreq;
    const hasAllFourFreqs = hasThreeBaseFreqs && hasHollowFreq;
    const hasAllRelics = state.inventory.hasAll;
    const relicCount = state.inventory.count;
    const readyForTrueRite =
      hasAllFourFreqs || log.has('echo_core') || log.has('true_ending_rite');

    let greeting: string;
    if (!log.launchCodeKnown) {
      greeting = '“醒了？柴火刚旺起来。飞船还泊在东边台子上，真要出远门前，先聊两句？”';
    } else if (!log.hasLinkedStatue) {
      greeting = '“刚才东边观测站挺安静嘛——密码到手了？别急着点火，还有件怪事没看呢。”';
    } else if (hasAllRelics && hasAllFourFreqs) {
      greeting = '“三核全齐了？快飞冰彗星寒核——这一回，把循环画上句号。”';
    } else if (relicCount > 0) {
      greeting = '“核心已经揣在兜里了。趁太阳还没炸，抓紧收齐剩下的直奔冰彗星。”';
    } else if (log.hasAllCoreSeals) {
      greeting =
        '“哟，你身上这层金光差点把篝火都比下去了。四颗星的地心暗库全让你撬开了？真行啊，连索伦和莱拉当年都没把这四趟全跑穿。”';
    } else if (hasAllFourFreqs) {
      greeting = '“四段频率全齐了。可想彻底停下循环，光靠纸上的频率还差一口气。”';
    } else if (hasThreeBaseFreqs) {
      greeting = '“风越来越烫了。前三段频率都在本子上了吧……外环那颗裂壳星，你还没去转转？”';
    } else {
      greeting = '“又回篝火边了。船壳上沾了不少异星灰，这趟出去顺不顺？”';
    }

    let nextStepReply: string;
    if (!log.launchCodeKnown) {
      nextStepReply = '“飞船锁着，启动码留在东边村庄观测站。昨夜滑坡把西门埋了，拿采样枪清开就行。”';
    } else if (!log.hasLinkedStatue) {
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

    const coreUpgradeHint = log.hasAllCoreSeals
      ? '不过这套家当在你手里早就练出花了，我也没什么好教的啦。'
      : log.hasAnyCoreLog && !log.hasAllUpgrades
        ? '钻穿星核带出来的那股过载电劲别浪费，趁热冲上星球背面，能冲开先民锁着的装备暗库。'
        : '';
    const toolsReply = `“采样枪正着吸松沙、烤薄冰，翻过来能喷沙——别小看喷沙，垫脚、改沙路、往脆桥上铺一层挡岩浆都靠它。遇到黑洞洞的深地幔或钻不进的小缝？甩颗探测信标进去，既当照明弹，屏上还能远远盯着里头的动静。${coreUpgradeHint}”`;

    let loreReply: string;
    if (!log.hasLinkedStatue) {
      loreReply = '“太阳看着稳当，可老一辈总念叨它亮得发慌。你要是在观测站碰见什么古怪玩意，回来告诉我。”';
    } else if (log.has('hollow_debris')) {
      loreReply =
        '“原来三段频率只能硬摁住爆炸，外环那粒奇点才是真正的泄压口。索伦和莱拉当年没走完最后一步，现在轮到我们了。”';
    } else if (
      log.has('hw_core_log') ||
      log.has('hg_core_log') ||
      log.has('comet_core_log') ||
      log.has('hollow_core_log')
    ) {
      loreReply =
        '“你是说每隔三分半太阳就炸一次，连地心另一面的旧遗迹你都钻过去了？听着像天方夜谭……可你连旧飞船的启动码都背得出来，我信你。先民留下雕像和共鸣频率，八成就是为了拦住这一刻。”';
    } else {
      loreReply =
        '“你是说每隔三分半太阳就炸一次，只有你记着一切？听着像胡话……可你连旧飞船的启动码都背得出来，我信你。先民留下雕像和共鸣频率，八成就是为了拦住这一刻。”';
    }

    const ask = (label: string, reply: string, voiceId: string, emotion: EllaEmotion): DialogueChoice => ({
      label,
      emotion,
      action: () => {
        sound.playUiClick(true);
        sound.playVoice(voiceId, { interactive: true, showSubtitle: false });
        hud.updateDialogueText(reply, emotion);
      },
    });
    const choices: DialogueChoice[] = [
      ask(
        '下一步去哪逛逛？',
        nextStepReply,
        readyForTrueRite ? 'ella_guide_true' : hasHomeFreq ? 'ella_guide_planets' : 'ella_guide_depth',
        hasAllRelics ? 'happy' : readyForTrueRite ? 'ponder' : hasHomeFreq ? 'happy' : 'ponder'
      ),
      ask('采样枪和信标怎么顺手？', toolsReply, 'ella_guide_beacon', 'ponder'),
      ask('太阳和循环是怎么回事？', loreReply, 'echo_hollow', 'worried'),
    ];

    if (state.loop.phase === 'ACTIVE') {
      choices.push({
        label: '烤会儿火打个盹（+30s）',
        tone: 'doze',
        emotion: 'happy',
        action: () => {
          hud.hideDialogue(true);
          resetInputAndTouches();
          performDoze('篝火旁', planet.meta.spawnX, planet.meta.spawnY);
        },
      });
    }

    choices.push({
      label: '先去忙了',
      tone: 'close',
      action: () => {
        sound.playUiClick(true);
        hud.hideDialogue(true);
        resetInputAndTouches();
      },
    });

    const initialEmotion: EllaEmotion =
      hasAllRelics || log.hasAllCoreSeals ? 'happy' : hasThreeBaseFreqs && !hasAllFourFreqs ? 'worried' : 'neutral';
    sound.playVoice('ella_welcome', { interactive: true, showSubtitle: false });
    hud.showDialogue(
      { speaker: '领航员 艾拉', text: greeting, emotion: initialEmotion, choices },
      0,
      () => resetInputAndTouches()
    );
  }

  function handlePlanetInteract(item: PlanetInteractable): void {
    switch (item.kind) {
      case 'campfire':
        astronaut.oxygen = 100;
        astronaut.fuel = 100;
        if (state.loop.phase === 'ACTIVE') {
          performDoze('篝火旁', planet.meta.spawnX, planet.meta.spawnY);
        } else {
          say('营地篝火', '火星噼啪作响，氧气和喷气燃料很快就补满了。顺着营地一直往东走，绕完一整圈还能回到这堆火边。');
        }
        break;

      case 'npc_ela':
        openElaGuideDialogue();
        break;

      case 'ship': {
        log.discover('ship_locked');
        const overclockSec = astronaut.isCoreOvercharged ? SPACE_OVERCLOCK_SECONDS : 0;
        if (planet.planetId !== 'homeworld') {
          resetInputAndTouches();
          sound.playUiClick(false);
          state.beginTransition(
            'SPACE',
            overclockSec > 0
              ? `⚡ 星核超频点火 — 正在脱离${planet.def.name}...`
              : `主引擎点火 — 正在脱离${planet.def.name}...`,
            undefined,
            false,
            overclockSec
          );
          return;
        }
        if (state.shipUnlocked) {
          if (!log.hasLinkedStatue) {
            say('黄金乡号 · 飞控', '密码通过了。但主控还在等东侧观测站密室里那尊古代雕像的信号，先去激活它再起飞。');
            hud.showToast('请先激活观测站内的古代记忆雕像，再登船起飞');
            return;
          }
          resetInputAndTouches();
          sound.playUiClick(false);
          state.beginTransition(
            'SPACE',
            overclockSec > 0
              ? '⚡ 星核超频点火 — 正在脱离壁炉星大气层...'
              : '主引擎点火 — 正在脱离壁炉星大气层...',
            undefined,
            false,
            overclockSec
          );
        } else {
          resetInputAndTouches();
          keypad.open(log.launchCodeKnown);
        }
        break;
      }

      case 'code_terminal': {
        const isNew = log.discover('launch_code');
        say('观测站 · 发射终端', `旧航行记录上留着发射码 ${LAUNCH_CODE}。东边薄冰门后面摆着从遗迹搬来的三眼雕像，烤化薄冰就能过去。`);
        if (!isNew) hud.showToast(`发射密码：${LAUNCH_CODE}（已记入日志）`);
        break;
      }

      case 'memory_statue':
        activateMemoryStatue();
        break;

      case 'comet_obs_stele': {
        log.discover('comet_surface');
        const heat = solar.getPlanetAmbientHeat('comet');
        const statusNote =
          heat >= 0.65
            ? '当前冰壳正剧烈融化。'
            : state.loop.elapsed > 125
              ? '北裂隙已融通。'
              : '此刻尚在远星冻封，可在船舱或晶簇旁小憩片刻。';
        say('冰彗星 · 索伦观测台', `索伦记：采样枪烘不动北口这层万年玄冰，唯有等彗星在 1:05–2:05 擦过太阳，强光才会把冰壳烤穿、把水灌进腹地。剩下的，就看下面那片熔岩海了。${statusNote}`);
        break;
      }

      case 'echo_core_console':
        log.discover('echo_core');
        resetInputAndTouches();
        sound.playUiClick(true);
        endgameConsole.open(state.inventory.bitmask);
        break;

      case 'relic_sand_prism':
        collectRelic('sand_prism', 'sandSurge', '◫ 已拾取「时砂棱芯」', '沙漏失衡，神殿正在加速淹没！');
        break;

      case 'relic_singularity_core':
        collectRelic('singularity_core', 'singularitySurge', '◎ 已拾取「奇点星核」', '奇点失去约束——纵身跃入底心可借白洞直抵外环！');
        break;

      case 'upgrade_thruster_booster':
        collectUpgrade('thruster_booster');
        break;

      case 'upgrade_thermal_coil':
        collectUpgrade('thermal_coil');
        break;

      case 'upgrade_resonant_nozzle':
        collectUpgrade('resonant_nozzle');
        break;

      default: {
        const stele = STELE_DIALOGUES[item.kind];
        if (stele) {
          if (stele[0]) log.discover(stele[0]);
          if (item.kind === 'hollow_freq_stele') {
            sound.playVoice('echo_hollow', { loopOnce: true });
          }
          say(stele[1], stele[2]);
        }
        break;
      }
    }
  }

  function collectRelic(id: RelicId, extraFlag: string, prefix: string, effect: string): void {
    if (!state.inventory.add(id)) return;
    log.discover('true_ending_rite');
    planet.meta.extras[extraFlag] = true;
    cameraShakeTimer = 0.45;
    sound.playItemPickup();
    sound.playClueChime(true);
    sound.playVoice('ella_guide_true', { loopOnce: true });
    if (id === 'sand_prism') sound.playSandSpray();
    else sound.playFrequencyChord('●-61', false);
    hud.showToast(`${prefix}（${state.inventory.count}/3）· ${effect}`);
  }

  function announceGoldenResonance(): void {
    cameraShakeTimer = 0.35;
    sound.playGoldenResonance();
    hud.showToast('✦ 四星地心共鸣贯通！已觉醒「黄金星核共鸣态」（回篝火找艾拉聊聊）');
  }

  function collectUpgrade(id: UpgradeId): void {
    const hadAllSeals = log.hasAllCoreSeals;
    if (!log.unlockUpgrade(id)) return;
    if (id === 'resonant_nozzle') {
      gun.setResonantNozzle(true);
    }
    if (!hadAllSeals && log.hasAllCoreSeals) {
      announceGoldenResonance();
      return;
    }
    cameraShakeTimer = 0.3;
    sound.playUpgradeUnlock();
    const meta = UPGRADE_LIST.find((u) => u.id === id);
    if (meta) {
      hud.showToast(`✦ 永久强化解锁：${meta.icon} ${meta.name}（${meta.effect} · 跨循环保留）`);
    }
  }

  function handleSingularityContact(spaceOverclockSec = 0): void {
    hud.clearOxygenWarningToast();
    resetInputAndTouches();
    sound.setSteamUpdraftActive(false);
    sound.playWhiteHoleWarp();
    planet.capturePrevCamera();
    planet.syncRenderCameraToCurrent();
    astronaut.syncPrev();
    state.beginTransition(
      'SPACE',
      spaceOverclockSec > 0
        ? `⚡ 背面奇点弹射 — 正在超频抛射至外环太空（+${Math.round(spaceOverclockSec)}s 超频）...`
        : '✦ 奇点白洞跃迁 — 正在抛射至外环残骸带...',
      undefined,
      true,
      spaceOverclockSec
    );
  }

  function handleCoreTransitTrigger(zone: CoreTransitZone): void {
    pendingCoreTransitZone = zone;
    hud.clearOxygenWarningToast();
    resetInputAndTouches();
    sound.setSteamUpdraftActive(false);
    sound.playCoreTransit();
    planet.capturePrevCamera();
    planet.syncRenderCameraToCurrent();
    astronaut.syncPrev();
    state.beginCoreTransit('✦ 穿过地心 — 抵达星球另一面', zone.glowRGB);
  }

  function executeCoreTransitMidpoint(): void {
    const zone = pendingCoreTransitZone ?? planet.meta.coreTransitZone;
    pendingCoreTransitZone = null;
    if (!zone) return;

    const grid = planet.slices.mainGrid;
    planet.slices.setActiveZ(DEFAULT_SLICE_Z);
    const shiftX = zone.antipodeShiftX || grid.width * 0.5;
    const destX = grid.wrapX(astronaut.x + shiftX);
    const destY = Math.max(astronaut.height + 2, zone.triggerY - 14);

    // Map astronaut to antipodal shaft (preserving LoopInventory, O2, fuel, sand, beacon, and 210s time loop)
    astronaut.x = destX;
    astronaut.y = destY;
    astronaut.z = DEFAULT_SLICE_Z;
    astronaut.vz = 0;
    astronaut.ensureSafePosition(grid, destX, destY);
    astronaut.startCoreTransitBoost(1.4, -78);
    astronaut.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
    applyOverchargeThermalPulse(grid, astronaut.x, astronaut.y, planet.meta.sensors);
    astronaut.syncPrev();
    planet.snapCameraTo(astronaut.x, astronaut.y - 9);
    coreTransitCooldown = 1.8;
    sound.playCoreOvercharge();
    sound.playVoice('radio_core');
    hud.showToast(
      `⚡ 穿过地心 — 星核过载充能 ${CORE_OVERCHARGE_SECONDS}s！（强照明 · 喷气+25% · 油耗-35%）`
    );
  }

  function activateMemoryStatue(): void {
    const activated = state.triggerMemoryLink();
    const gateOpened = planet.openObservatoryEastGate();
    if (gateOpened) {
      sound.playGateToggle(true);
    }
    if (activated) {
      sound.playVoice('echo_statue');
      hud.showToast(
        `✦ 记忆雕像已激活！${LOOP_DURATION_SECONDS} 秒时间循环启动 · 东侧光门已解封`
      );
      say('古代记忆雕像', '雕像的三只眼骤然亮起青光，记忆被拉进一阵遥远的回声里——头顶太阳开始倒数三分半，观测站东门也随之敞开。');
      return;
    }
    if (state.inventory.has('memory_core')) {
      say('古代记忆雕像', '石像三眼已熄灭，「记忆锚芯」正贴在你的行囊里。');
      return;
    }
    resetInputAndTouches();
    sound.playUiClick(true);
    hud.showDialogue(
      {
        speaker: '古代记忆雕像',
        text: '三只石眼浮着幽青微光，胸腔里嵌着一枚实体核心。拔出它会断开本轮回溯场。',
        choices: [
          {
            label: '拔出「记忆锚芯」（断开本轮回溯场）',
            action: () => {
              hud.hideDialogue(true);
              resetInputAndTouches();
              if (state.inventory.add('memory_core')) {
                log.discover('true_ending_rite');
                planet.openObservatoryEastGate();
                sound.playGateToggle(false);
                hud.showToast(
                  `◈ 已拔出「记忆锚芯」（${state.inventory.count}/3）· 回溯场已断开，东门已解封`
                );
              }
            },
          },
          {
            label: '静静凝视',
            tone: 'close',
            action: () => {
              sound.playUiClick(true);
              hud.hideDialogue(true);
              resetInputAndTouches();
              say('古代记忆雕像', '三只石眼安静地注视着你。无论星系重来多少次，你写进日志的东西都不会散。');
            },
          },
        ],
      },
      0,
      () => resetInputAndTouches()
    );
  }

  function getSpaceInteractTarget(): PlanetBody | null {
    return solar.resolveInteractTarget(ship.x, ship.y, lockedPlanetId);
  }

  function setInteractLabels(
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
    const out = interactLabelsOut;
    out.desktop = desktop;
    out.secondary = secondary;
    out.touch = touch;
    out.touchDoze = touchDoze;
    return out;
  }

  function getInteractLabels(): {
    desktop: string | null;
    secondary: string | null;
    touch: string | null;
    touchDoze: string | null;
  } {
    if (state.mode === 'SPACE') {
      const p = getSpaceInteractTarget();
      if (!p) return setInteractLabels(null, null, null, null);
      if (p.id === 'debris') {
        return solar.isDebrisActive(state.loop.elapsed)
          ? setInteractLabels('对接扫描 · 白洞漂流残骸', null, '对接', null)
          : setInteractLabels('轨道扫描 · 外环奇点带', null, '扫描', null);
      }
      if (p.landable && planet.manager.isLandable(p.id)) {
        const gTag = p.gravityG !== undefined ? `（${p.gravityG.toFixed(2)}G）` : '';
        return setInteractLabels(`着陆 · ${p.name}${gTag}`, null, '着陆', null);
      }
      return setInteractLabels(`轨道扫描 · ${p.name}`, null, '扫描', null);
    }

    if (state.mode !== 'PLANET') {
      return setInteractLabels(null, null, null, null);
    }

    const activeLoop = state.loop.phase === 'ACTIVE';
    const dozeCtx = getDozeContext();
    const secondary = dozeCtx && !dozeCtx.viaPrimary ? dozeCtx.desktop : null;
    const touchDoze = dozeCtx && !dozeCtx.viaPrimary ? dozeCtx.touch : null;

    if (!currentInteractable) {
      return setInteractLabels(null, secondary, null, touchDoze);
    }

    const kind = currentInteractable.kind;
    if (kind === 'ship') {
      const onAlien = planet.planetId !== 'homeworld';
      const canLaunch = onAlien || (state.shipUnlocked && log.hasLinkedStatue);
      if (canLaunch) {
        return setInteractLabels(
          onAlien ? `登船升空（离开${planet.def.shortName}）` : '登船起飞（进入太阳系）',
          secondary,
          '登船',
          touchDoze
        );
      }
      return state.shipUnlocked && !log.hasLinkedStatue
        ? setInteractLabels('查看飞船（需先激活记忆雕像）', null, '查看飞船', null)
        : setInteractLabels('输入飞船发射密码', null, '输入密码', null);
    }
    if (kind === 'campfire') {
      return activeLoop
        ? setInteractLabels('篝火打盹（快进 30s）', null, '打盹 +30s', null)
        : setInteractLabels('靠近篝火（补满燃料）', null, '篝火', null);
    }

    if (kind === 'memory_statue') {
      return state.inventory.has('memory_core')
        ? setInteractLabels('查看 熄灭的记忆雕像', secondary, '查看', touchDoze)
        : setInteractLabels(
            log.hasLinkedStatue ? '检查 古代记忆雕像' : '激活 古代记忆雕像',
            secondary,
            log.hasLinkedStatue ? '雕像' : '激活雕像',
            touchDoze
          );
    }
    const pair = STATIC_INTERACT_LABELS[kind];
    return pair
      ? setInteractLabels(pair[0], secondary, pair[1], touchDoze)
      : setInteractLabels(null, secondary, null, touchDoze);
  }

  function clearMicroTelemetry(): void {
    microTelemetryState = null;
    touchTelemetryFadeTimer = 0;
    wasTouchRightActive = false;
  }

  function recallBeacon(withFeedback: boolean): void {
    if (!beacon.active) return;
    beacon.recall();
    beaconTelemetry = null;
    remoteSyncAccum = 0;
    if (withFeedback) {
      sound.playBeaconChirp(false);
      hud.showToast('📡 已收回探测信标');
    }
  }

  function syncLocalBeacon(drawPeriscope: boolean): void {
    beaconTelemetry = beacon.evaluateTelemetry(
      planet.grid,
      planet.meta,
      solar.getPlanetAmbientHeat(planet.planetId),
      state.loop.elapsed
    );
    if (drawPeriscope) refreshLocalBeaconPeriscope();
  }

  function refreshLocalBeaconPeriscope(): void {
    if (!beacon.active || beacon.planetId !== planet.planetId) return;
    const peri = hud.getPeriscopeBuffer();
    beacon.renderPeriscope(
      peri.buf32,
      planet.grid,
      planet.def.theme,
      planet.animTick,
      state.loop.progress,
      planet.atmosphere
    );
    peri.flush();
  }

  function syncRemoteBeaconTelemetry(): void {
    if (!beacon.active || !beacon.planetId) return;
    const pid = beacon.planetId;
    const heat = solar.getPlanetAmbientHeat(pid);
    const cached = planet.manager.getCachedState(pid);
    if (!cached) return;
    beaconTelemetry = beacon.evaluateRemoteTelemetry(
      cached.grid,
      cached.meta,
      heat,
      state.loop.elapsed,
      cached.lastSyncedElapsed
    );
  }

  function updateMicroTelemetry(
    dt: number,
    shoulderX: number,
    shoulderY: number,
    aimAngle: number,
    touchRightActive: boolean
  ): void {
    const isTouch = input.isTouchDevice;

    if (isTouch) {
      if (touchRightActive) {
        touchTelemetryFadeTimer = 1.5;
      } else {
        if (touchTelemetryFadeTimer > 0) {
          touchTelemetryFadeTimer = Math.max(0, touchTelemetryFadeTimer - dt);
          if (touchTelemetryFadeTimer <= 0) {
            microTelemetryState = null;
          } else if (microTelemetryState) {
            microTelemetryState = {
              ...microTelemetryState,
              fading: touchTelemetryFadeTimer <= 0.35,
            };
          }
        }
        wasTouchRightActive = false;
        return;
      }
    }

    const justStartedTouch = isTouch && touchRightActive && !wasTouchRightActive;
    wasTouchRightActive = isTouch && touchRightActive;

    // Strict 10Hz sampling (every 6 frames) unless touch aiming just began
    if (!justStartedTouch && planet.animTick % 6 !== 0) {
      return;
    }

    const grid = planet.grid;
    const isOvercharged = astronaut.isCoreOvercharged;
    if (!isTouch) {
      const mouse = input.getMouseScreenPos();
      if (mouse) {
        const mw = planet.screenToWorld(mouse.sx, mouse.sy);
        const ms = planet.sampleMicroTelemetry(mw.wx, mw.wy, isOvercharged);
        if (ms) {
          microTelemetryState = {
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

    const aimHit = gun.probeAimRay(grid, shoulderX, shoulderY, aimAngle);
    const rs = planet.sampleMicroTelemetry(aimHit.wx, aimHit.wy, isOvercharged);
    if (rs) {
      const sp = planet.worldToScreen(aimHit.wx, aimHit.wy);
      const cl = input.internalToClient(sp.sx, sp.sy);
      microTelemetryState = { ...rs, clientX: cl.clientX, clientY: cl.clientY, fading: false, isTouch };
      if (isTouch) touchTelemetryFadeTimer = 1.5;
    } else if (!isTouch) {
      microTelemetryState = null;
    } else if (microTelemetryState) {
      // On touch, right-stick auto-fires vacuum/melt which consumes targeted sand/ice;
      // preserve the last hit pill smoothly while held, then auto-fade 1.5s after release.
      microTelemetryState = { ...microTelemetryState, fading: false };
    }
  }

  function shouldRenderSpace(): boolean {
    if (state.mode === 'SPACE') return true;
    if (state.mode === 'TRANSITION' && state.transition) {
      return (
        (state.transition.swapped && state.transition.to === 'SPACE') ||
        (!state.transition.swapped && state.transition.from === 'SPACE')
      );
    }
    if (state.mode === 'SUPERNOVA' && state.supernova) {
      return !state.supernova.resetDone && state.supernova.originMode === 'SPACE';
    }
    return false;
  }

  function getSpaceTelemetry(): string | null {
    if (state.mode !== 'SPACE') {
      cachedSpaceTelemetry = null;
      lastSpaceTelLockedId = undefined;
      lastSpaceTelMatching = null;
      lastSpaceTelTouch = null;
      lastSpaceTelSoiSync = null;
      lastSpaceTelSoiId = null;
      return null;
    }
    const matching = ship.isMatchingVelocity;
    const isTouch = input.isTouchDevice;
    const soiSync = ship.soiWeight >= SOI_SYNC_THRESHOLD && ship.soiPlanet !== null;
    const soiPlanetId = soiSync && ship.soiPlanet ? ship.soiPlanet.id : null;
    // Throttle numeric velocity/distance to 10Hz (every 6 ticks), or refresh immediately on target/mode change
    if (
      cachedSpaceTelemetry !== null &&
      lockedPlanetId === lastSpaceTelLockedId &&
      matching === lastSpaceTelMatching &&
      isTouch === lastSpaceTelTouch &&
      soiSync === lastSpaceTelSoiSync &&
      soiPlanetId === lastSpaceTelSoiId &&
      uiTick % 6 !== 0
    ) {
      return cachedSpaceTelemetry;
    }
    lastSpaceTelLockedId = lockedPlanetId;
    lastSpaceTelMatching = matching;
    lastSpaceTelTouch = isTouch;
    lastSpaceTelSoiSync = soiSync;
    lastSpaceTelSoiId = soiPlanetId;
    const locked = solar.getPlanetById(lockedPlanetId);
    if (locked) {
      const dist = Math.round(Math.hypot(locked.x - ship.x, locked.y - ship.y));
      const relV = Math.hypot(ship.vx - locked.vx, ship.vy - locked.vy).toFixed(1);
      const statusTag = matching
        ? ' · 匹配速度中'
        : soiSync && soiPlanetId === locked.id
          ? ' · 伴飞同步'
          : '';
      cachedSpaceTelemetry = `◎ 锁定：${locked.shortName} | 距离 ${dist}m | 相对速度 ${relV} m/s${statusTag}`;
      return cachedSpaceTelemetry;
    }
    if (soiSync && ship.soiPlanet) {
      const sp = ship.soiPlanet;
      const relV = Math.hypot(ship.vx - sp.vx, ship.vy - sp.vy).toFixed(1);
      cachedSpaceTelemetry = `◎ 伴飞同步：${sp.shortName} | 相对速度 ${relV} m/s`;
      return cachedSpaceTelemetry;
    }
    const absV = Math.hypot(ship.vx, ship.vy).toFixed(1);
    const hint = isTouch ? '点按天体或[锁定目标]' : '点击天体或按 [T] 锁定';
    cachedSpaceTelemetry = `未锁定目标（${hint}）| 航速 ${absV} m/s`;
    return cachedSpaceTelemetry;
  }

  function syncUI(): void {
    const isTitle = state.mode === 'TITLE';
    if (isTitle !== lastTitleClass) {
      lastTitleClass = isTitle;
      document.body.classList.toggle('title-active', isTitle);
    }

    const isEnding = state.mode === 'ENDING';
    if (isEnding !== lastEndingClass) {
      lastEndingClass = isEnding;
      document.body.classList.toggle('ending-active', isEnding);
    }

    const inSpace = state.mode === 'SPACE';
    const renderSpace = shouldRenderSpace();
    if (renderSpace !== lastSpaceBodyClass) {
      lastSpaceBodyClass = renderSpace;
      document.body.classList.toggle('space-mode', renderSpace);
    }

    const labels = getInteractLabels();
    const lockedPlanet = inSpace ? solar.getPlanetById(lockedPlanetId) : null;
    const oxygenStatus: OxygenStatus = inSpace ? 'space' : astronaut.oxygenStatus;
    const planetSubStatus = !inSpace
      ? planet.planetId === 'hourglass'
        ? getHourglassWindowLabel()
        : planet.planetId === 'comet'
          ? getCometWindowLabel()
          : planet.planetId === 'hollow'
            ? getHollowWindowLabel()
            : null
      : null;

    const timelineKnowledge = log.getTimelineKnowledge();
    const modalOpen = isAnyModalOpen();

    const hudBeacon = hudBeaconOut;
    hudBeacon.mode = 'hidden';
    hudBeacon.state = undefined;
    hudBeacon.statusText = undefined;
    hudBeacon.remoteLabel = undefined;
    hudBeacon.alert = undefined;
    if (state.mode === 'PLANET' && beacon.active && beacon.planetId) {
      if (beacon.planetId === planet.planetId) {
        hudBeacon.mode = 'live';
        hudBeacon.state = beacon.state;
        hudBeacon.statusText = beaconTelemetry?.localStatus ?? '信号稳定';
        hudBeacon.alert = beaconTelemetry?.alert;
      } else {
        const remoteDef = planet.manager.getDefinition(beacon.planetId);
        const remoteName = remoteDef ? remoteDef.shortName : beacon.planetId;
        const tag = beaconTelemetry?.spaceTag ?? '📡 信标在线';
        hudBeacon.mode = 'remote';
        hudBeacon.remoteLabel = `${remoteName} · ${tag.replace(/^📡\s*/, '')}`;
        hudBeacon.alert = beaconTelemetry?.alert;
      }
    }

    if (!inSpace && state.mode === 'PLANET') {
      astronaut.checkAdjacentSliceClearance(planet.slices, sliceClearanceOut);
    } else {
      sliceClearanceOut.inClear = false;
      sliceClearanceOut.outClear = false;
    }

    const hd = hudDataOut;
    Object.assign(hd, {
      mode: state.mode, planetId: planet.planetId, planetName: planet.def.shortName, planetSubStatus,
      oxygen: inSpace ? ship.oxygen : astronaut.oxygen, oxygenStatus,
      inSteamUpdraft: !inSpace && astronaut.inSteamUpdraft, inAntigravity: !inSpace && astronaut.inAntigravity,
      inCoreBoost: !inSpace && astronaut.inCoreBoost, gravityG: inSpace ? null : planet.getEffectiveGravity(astronaut.y),
      depthLayer: inSpace ? 0 : planet.getDepthLayer(astronaut.y), sliceZ: inSpace ? DEFAULT_SLICE_Z : planet.activeSliceZ,
      sliceInClear: sliceClearanceOut.inClear, sliceOutClear: sliceClearanceOut.outClear,
      fuel: inSpace ? ship.fuel : astronaut.fuel, sand: gun.sandStored, maxSand: gun.maxSand,
      gunMode: input.gunMode, audioMuted: sound.isMuted, loopPhase: state.loop.phase, loopProgress: state.loop.progress,
      loopRemainingText: state.loop.formatRemaining(), loopCritical: state.loop.isCritical, loopCount: log.loopCount,
      timelineHourglass: timelineKnowledge.hourglass, timelineComet: timelineKnowledge.comet,
      timelineHollow: timelineKnowledge.hollow, timelineDebris: timelineKnowledge.debris,
      orreryScrubSec: inSpace && state.loop.phase === 'ACTIVE' ? orreryScrubSec : null, hasUnreadLog: log.hasUnread,
      interactPrompt: labels.desktop, secondaryPrompt: labels.secondary, modalOpen,
      spaceTelemetry: getSpaceTelemetry(), spaceMatching: inSpace && ship.isMatchingVelocity, beacon: hudBeacon,
      relicMask: state.inventory.bitmask,
      showRelics: state.inventory.bitmask > 0 || hasAllFourFreqs() || log.has('echo_core') || log.has('true_ending_rite'),
      anchorDetached: (state.inventory.bitmask & 1) !== 0,
      coreOverchargeSec: state.mode === 'PLANET' ? astronaut.coreOverchargeTimer : 0,
      spaceOverclockSec: state.mode === 'SPACE' ? ship.overclockTimer : 0,
      thermalBoostSec: state.mode === 'PLANET' ? astronaut.thermalBoostTimer : 0,
      goldenResonance: log.hasAllCoreSeals, upgradeMask: log.upgradeBitmask, coreSealMask: log.coreSealBitmask,
      upgradeActiveMask:
        (((!inSpace && astronaut.jetpacking) || (inSpace && (ship.isThrusting || ship.isMatchingVelocity))) ? UPGRADE_BIT_THRUSTER : 0) |
        (!inSpace && (astronaut.inThermalCharge || (astronaut.grounded && astronaut.fuel < 99 && !astronaut.jetpacking)) ? UPGRADE_BIT_THERMAL : 0) |
        (!inSpace && gun.isFiring ? UPGRADE_BIT_NOZZLE : 0) |
        (inSpace && ship.overclockTimer > 0 ? CORE_SEAL_BIT_HOLLOW : 0),
      ftueHint: computeFtueHint(),
    });
    hud.update(hd);
    hud.updateMicroTelemetry(state.mode === 'PLANET' && !modalOpen ? microTelemetryState : null);
    Object.assign(touchSyncOut, {
      mode: state.mode, gunMode: input.gunMode, interactTouchLabel: modalOpen ? null : labels.touch,
      dozeTouchLabel: modalOpen ? null : labels.touchDoze, lockedTargetShortName: lockedPlanet ? lockedPlanet.shortName : null,
      beaconActive: beacon.active, beaconCooldown: beacon.cooldown > 0,
    });
    touchUI.sync(touchSyncOut);
  }

  function render(alpha = 1): void {
    const cw = canvas.width;
    const ch = canvas.height;
    ctx.imageSmoothingEnabled = false;

    if (state.mode === 'ENDING' && state.ending) {
      endingScene.render(
        ctx,
        cw,
        ch,
        solar,
        state.ending.elapsed,
        state.ending.kind,
        settings.shakeIntensity === 0
      );
      return;
    }

    const renderSpace = shouldRenderSpace();

    if (renderSpace) {
      renderSpaceView(ctx, cw, ch, alpha);
    } else {
      renderPlanetView(ctx, cw, ch, alpha);
    }

    // 1.2s Campfire Reveal Fade-In from Title Screen
    if (campfireFadeTimer > 0) {
      const fadeDur = settings.shakeIntensity === 0 ? 0.35 : 1.2;
      const fa = Math.min(1, campfireFadeTimer / fadeDur);
      const eased = fa * fa;
      ctx.fillStyle = `rgba(6, 9, 19, ${eased.toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
    }

    const overlayCenterY = layout.isPortrait
      ? layout.vpY + layout.vpH * 0.5
      : ch * 0.5;
    const overlayFontBase = layout.isPortrait ? Math.min(cw, layout.vpH) : cw;

    // Smooth Doze / Time Fast-Forward Overlay
    if (dozeOverlayTimer > 0) {
      const p = 1 - dozeOverlayTimer / 0.85;
      const alpha = Math.sin(p * Math.PI) * 0.78;
      ctx.fillStyle = `rgba(6, 10, 24, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
      if (alpha > 0.25) {
        drawOverlayText(ctx, dozeOverlayLabel, `rgba(235, 224, 255, ${Math.min(1, alpha * 1.3).toFixed(3)})`, cw, overlayCenterY, overlayFontBase);
      }
    }

    // Atmosphere / White-Hole Warp / Core Transit Overlay
    if (state.mode === 'TRANSITION' && state.transition) {
      const tr = state.transition, p = tr.progress;
      if (tr.coreTransit || tr.whiteHole) {
        const va = p < 0.42 ? p / 0.42 : p <= 0.58 ? 1 : Math.max(0, (1 - p) / 0.42);
        const [r, g, b] = tr.coreTransit ? (tr.coreGlowRGB ?? [255, 196, 98]) : [182, 126, 255];
        const rad = Math.max(12, Math.hypot(cw, ch) * 0.74 * (p < 0.5 ? 0.22 + p * 1.75 : 1.1 - (p - 0.5) * 0.58));
        const gr = ctx.createRadialGradient(cw * 0.5, overlayCenterY, rad * 0.07, cw * 0.5, overlayCenterY, rad);
        gr.addColorStop(0, `rgba(${Math.min(255, r + 65)},${Math.min(255, g + 65)},${Math.min(255, b + 65)},${va.toFixed(3)})`);
        gr.addColorStop(0.48, `rgba(${r},${g},${b},${(va * 0.96).toFixed(3)})`);
        gr.addColorStop(1, `rgba(${(r * 0.2) | 0},${(g * 0.16) | 0},${(b * 0.26) | 0},${(va * 0.95).toFixed(3)})`);
        ctx.fillStyle = gr; ctx.fillRect(0, 0, cw, ch);
        if (va >= 0.98) {
          ctx.fillStyle = tr.coreTransit ? `rgb(${Math.min(255, (r * 0.45 + 140) | 0)},${Math.min(255, (g * 0.45 + 140) | 0)},${Math.min(255, (b * 0.45 + 140) | 0)})` : 'rgba(244,232,255,.98)';
          ctx.fillRect(0, 0, cw, ch);
        }
        if (va > 0.35) drawOverlayText(ctx, tr.label, va > 0.85 ? (tr.coreTransit ? '#181426' : '#26124d') : `rgba(255,248,244,${va.toFixed(3)})`, cw, overlayCenterY, overlayFontBase);
      } else {
        const a = p < 0.5 ? p * 2 : (1 - p) * 2;
        ctx.fillStyle = `rgba(5,10,22,${Math.min(1, a)})`; ctx.fillRect(0, 0, cw, ch);
        if (a > 0.35) drawOverlayText(ctx, tr.label, `rgba(225,245,255,${a})`, cw, overlayCenterY, overlayFontBase);
      }
    }

    if (state.mode === 'SUPERNOVA' && state.supernova) {
      const sn = state.supernova, p = Math.max(0, Math.min(1, sn.progress));
      if (!sn.resetDone) {
        const sp = Math.min(1, p / 0.68);
        const snCg = assets.getCgArt('supernova');
        if (snCg && snCg.complete && snCg.naturalWidth > 0) {
          const cgIn = Math.min(1, sp / 0.25);
          const cgOut = sp > 0.72 ? Math.max(0, 1 - (sp - 0.72) / 0.28) : 1;
          const kb = settings.shakeIntensity === 0 ? 1.0 : 1.0 + sp * 0.08;
          const bScale = Math.max(cw / snCg.naturalWidth, ch / snCg.naturalHeight) * kb;
          const dw = snCg.naturalWidth * bScale, dh = snCg.naturalHeight * bScale;
          ctx.save();
          ctx.globalAlpha = cgIn * cgOut * 0.72;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(snCg, (cw - dw) * 0.5, (ch - dh) * 0.44, dw, dh);
          ctx.restore();
          const vig = ctx.createRadialGradient(cw * 0.5, overlayCenterY, Math.min(cw, ch) * 0.16, cw * 0.5, overlayCenterY, Math.max(cw, ch) * 0.75);
          vig.addColorStop(0, 'rgba(6,10,22,0)');
          vig.addColorStop(1, `rgba(6,10,22,${(0.65 * cgIn * cgOut).toFixed(3)})`);
          ctx.fillStyle = vig;
          ctx.fillRect(0, 0, cw, ch);
        }
        const maxR = Math.hypot(cw, ch) * 0.85, r = Math.max(1, Math.min(maxR, (0.04 + sp * 1.45) * maxR));
        const gr = ctx.createRadialGradient(cw * 0.5, overlayCenterY, r * 0.1, cw * 0.5, overlayCenterY, r);
        gr.addColorStop(0, `rgba(235,252,255,${Math.min(1, sp * 1.6)})`);
        gr.addColorStop(0.55, `rgba(110,200,255,${Math.min(0.95, sp * 1.4)})`);
        gr.addColorStop(1, 'rgba(30,60,140,0)');
        ctx.fillStyle = gr; ctx.fillRect(0, 0, cw, ch);
      }
      const va = p <= 0.68 ? (p > 0.32 ? Math.min(1, (p - 0.32) / 0.36) : 0) : p <= 0.8 ? 1 : (() => { const t = (p - 0.8) / 0.2; return 1 - t * t * (3 - 2 * t); })();
      if (va > 0.001) {
        ctx.fillStyle = settings.shakeIntensity === 0
          ? `rgba(248,226,184,${(va * 0.82).toFixed(3)})`
          : `rgba(240,250,255,${va.toFixed(3)})`;
        ctx.fillRect(0, 0, cw, ch);
        drawOverlayText(ctx, sn.reason, `rgba(14,24,48,${va.toFixed(3)})`, cw, overlayCenterY, overlayFontBase, 0.024, 14);
      }
    }
  }

  function drawOverlayText(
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

  function renderPlanetView(ctx: CanvasRenderingContext2D, cw: number, ch: number, alpha: number): void {
    const aimAngle = input.getCurrentAimAngle();
    const modalOpen = isAnyModalOpen(false);
    const interpAlpha = modalOpen || state.mode !== 'PLANET' ? 1 : alpha;

    const vp = computePlanetViewport(cw, ch);
    planet.setViewportSize(vp.logicalW, vp.logicalH);

    const ambientHeat = solar.getPlanetAmbientHeat(planet.planetId);
    const grid = planet.grid;
    const beaconOnPlanet = beacon.active && beacon.planetId === planet.planetId;
    const interpBeaconX = beaconOnPlanet
      ? grid.wrapX(
          beacon.prevX + grid.shortestDeltaX(beacon.prevX, beacon.x) * interpAlpha
        )
      : beacon.x;
    const interpBeaconY = beaconOnPlanet
      ? beacon.prevY + (beacon.y - beacon.prevY) * interpAlpha
      : beacon.y;
    syncPlanetLight(ambientHeat, interpBeaconX, interpBeaconY);
    planet.updateRenderCamera(interpAlpha);
    const relicMask = state.inventory.bitmask;
    const upgradeMask = log.upgradeBitmask;
    const frame = planet.renderToOffscreen(
      state.loop.progress,
      state.loop.elapsed,
      state.shipUnlocked,
      log.hasLinkedStatue,
      state.memoryPulseTimer,
      state.loop.phase,
      ambientHeat,
      relicMask,
      upgradeMask
    );

    ctx.fillStyle = '#050811';
    ctx.fillRect(0, 0, cw, ch);

    const { offsetX: baseOffX, offsetY: baseOffY, drawW, drawH, scale } = vp;
    const shakeMag = cameraShakeTimer > 0 && settings.shakeIntensity > 0 ? cameraShakeTimer * 4.5 * scale * settings.shakeIntensity : 0;
    const offsetX =
      shakeMag > 0 ? baseOffX + Math.round(Math.sin(cameraShakeTimer * 85) * shakeMag) : baseOffX;
    const offsetY =
      shakeMag > 0 ? baseOffY + Math.round(Math.cos(cameraShakeTimer * 68) * shakeMag * 0.7) : baseOffY;
    input.setViewportRect(
      baseOffX,
      baseOffY,
      drawW,
      drawH,
      planet.viewW,
      planet.viewH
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
    const w2s = (wx: number, wy: number) => planet.worldToScreen(wx, wy);
    const interpAstro = astronaut.getInterpolatedPos(interpAlpha, grid);
    const interpShoulderX = grid.wrapX(interpAstro.x + astronaut.facing * 2);
    const interpShoulderY = interpAstro.y - 8;
    astronaut.render(
      ctx,
      w2s,
      aimAngle,
      interpAstro.x,
      interpAstro.y,
      log.hasAllCoreSeals,
      interpAstro.z,
      planet.renderCamZ
    );
    gun.render(ctx, w2s, interpShoulderX, interpShoulderY, aimAngle);
    if (beaconOnPlanet) {
      beacon.render(ctx, w2s, planet.animTick, interpAlpha, grid);
    }
    ctx.restore();

    // Foreground depth slice (Z - 1) silhouette with radial soft player cutout window
    planet.renderForegroundSliceToViewport(
      ctx,
      offsetX,
      offsetY,
      scale,
      frame.fracX,
      frame.fracY,
      interpAstro.x,
      interpAstro.y
    );

    // Composite dynamic day/night + cave shadow occlusion + point lights strictly inside the clipped planet viewport
    const lcs = lightCtxState;
    lcs.loopPhase = state.loop.phase; lcs.loopElapsed = state.loop.elapsed; lcs.loopProgress = state.loop.progress;
    lcs.ambientHeat = ambientHeat; lcs.shipUnlocked = state.shipUnlocked; lcs.statueLinked = log.hasLinkedStatue;
    lcs.memoryPulse = state.memoryPulseTimer; lcs.relicMask = relicMask; lcs.upgradeMask = upgradeMask;
    lcs.astroX = interpAstro.x; lcs.astroY = interpAstro.y; lcs.astroFacing = astronaut.facing;
    lcs.astroJetpacking = astronaut.jetpacking; lcs.astroCoreOvercharge = astronaut.isCoreOvercharged;
    lcs.astroOverchargeTimer = astronaut.coreOverchargeTimer; lcs.astroGoldenResonance = log.hasAllCoreSeals;
    lcs.beaconActive = beacon.active; lcs.beaconOnPlanet = beaconOnPlanet;
    if (beaconOnPlanet) { lcs.beaconX = interpBeaconX; lcs.beaconY = interpBeaconY; lcs.beaconState = beacon.state; }
    planet.renderLightingToViewport(ctx, offsetX, offsetY, scale, frame.fracX, frame.fracY, lcs);
    if (state.mode === 'PLANET' && astronaut.isCoreOvercharged) {
      planet.renderOverchargeOverlay(ctx, offsetX, offsetY, scale, interpAstro.x, interpAstro.y, astronaut.coreOverchargeTimer);
    }
    ctx.restore();
  }

  function renderSpaceView(ctx: CanvasRenderingContext2D, cw: number, ch: number, alpha: number): void {
    const isPortrait = layout.isPortrait;
    const vpX = isPortrait ? layout.vpX : 0;
    const vpY = isPortrait ? layout.vpY : 0;
    const vpW = isPortrait ? layout.vpW : cw;
    const vpH = isPortrait ? layout.vpH : ch;

    const scale = computeSpaceScale(isPortrait, vpW, vpH);
    lastSpaceViewport.x = vpX;
    lastSpaceViewport.y = vpY;
    lastSpaceViewport.w = vpW;
    lastSpaceViewport.h = vpH;
    lastSpaceViewport.scale = scale;
    const logicalW = vpW / scale;
    const logicalH = vpH / scale;
    const modalOpen = isAnyModalOpen(false);
    const t = modalOpen || state.mode !== 'SPACE' ? 1 : alpha;

    const camX = prevSpaceCamX + (spaceCamX - prevSpaceCamX) * t;
    const camY = prevSpaceCamY + (spaceCamY - prevSpaceCamY) * t;
    const renderOrbitTime =
      solar.prevOrbitTime + (solar.orbitTime - solar.prevOrbitTime) * t;
    const interpShip = ship.getInterpolated(t);

    const lockedPlanet = solar.getPlanetById(lockedPlanetId);
    const interactTarget = getSpaceInteractTarget();
    let beaconBadge: PlanetBeaconBadge | null = null;
    if (beacon.active && beacon.planetId && beaconTelemetry) {
      spaceBeaconBadge.planetId = beacon.planetId;
      spaceBeaconBadge.text = beaconTelemetry.spaceTag;
      spaceBeaconBadge.alert = beaconTelemetry.alert;
      beaconBadge = spaceBeaconBadge;
    }

    let orreryPreview: OrreryPreviewState | null = null;
    if (orreryScrubSec !== null && state.loop.phase === 'ACTIVE') {
      spaceOrreryPreview.scrubSec = orreryScrubSec;
      log.fillOrreryKnowledge(spaceOrreryPreview.knowledge);
      spaceOrreryPreview.beaconPlanetId = beacon.active ? beacon.planetId : null;
      orreryPreview = spaceOrreryPreview;
    }

    // Single-pass direct rendering onto DPR-capped main canvas (eliminates offscreen spaceCanvas TBDR flush & double-blit!)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    solar.drawBg(ctx, vpW, vpH, vpX, vpY);
    ctx.imageSmoothingEnabled = true;
    ctx.setTransform(scale, 0, 0, scale, vpX, vpY);

    const safeInsets = isPortrait ? portraitSpaceSafeInsets : undefined;

    solar.render(
      ctx,
      logicalW,
      logicalH,
      camX,
      camY,
      state.loop.progress,
      interactTarget ? interactTarget.id : null,
      lockedPlanetId,
      interpShip.x,
      interpShip.y,
      ship.vx,
      ship.vy,
      exploreBadges,
      beaconBadge,
      orreryPreview,
      renderOrbitTime,
      safeInsets,
      scale
    );
    ship.render(
      ctx,
      logicalW,
      logicalH,
      camX,
      camY,
      lockedPlanet,
      solar,
      t,
      renderOrbitTime,
      scale,
      log.hasAllCoreSeals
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
  hw_slice_corridor_stele: ['阅读 先民切面秘廊碑', '阅读'],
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
  hw_slice_corridor_stele: [null, '切面秘廊 · 先民铭文', '先民刻记：岩壁并非世界的尽头。按 [W] 步入更深切面，即可借后方拱廊绕过封墙；地热腔与沉沙密室的后层暗槽还埋着跨切面蓄水池，融化薄冰即可令流水穿层涌入主切面。'],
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

startGame();
