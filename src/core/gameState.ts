import { PlanetId } from '../planet/planetTypes';
import { EndingKind, GameMode, RelicId, TransitionState } from './types';
import { ShipLog } from './shipLog';
import { TimeLoopManager } from './timeLoop';

export interface SupernovaState {
  progress: number; // 0..1
  duration: number;
  reason: string;
  originMode: 'PLANET' | 'SPACE';
  resetDone: boolean;
}

export interface EndingState {
  kind: EndingKind;
  elapsed: number;
  loopCount: number;
  runSeconds: number;
  discoveredCount: number;
  totalCount: number;
  isOneLoopSpeedrun: boolean;
  isFullLog: boolean;
}

export const DETACHED_REWIND_MSG = '记忆锚芯离位，未能撑过坍缩……时间从旧锚点重新收束';

const RELIC_BITS: Record<RelicId, number> = { memory_core: 1, sand_prism: 2, singularity_core: 4 };

export class LoopInventory {
  private mask = 0;
  public has(id: RelicId): boolean { return (this.mask & RELIC_BITS[id]) !== 0; }
  public add(id: RelicId): boolean {
    const b = RELIC_BITS[id];
    if ((this.mask & b) !== 0) return false;
    this.mask |= b;
    return true;
  }
  public clear(): void { this.mask = 0; }
  public get bitmask(): number { return this.mask; }
  public get count(): number { const m = this.mask; return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1); }
  public get hasAll(): boolean { return this.mask === 7; }
}

export class GameStateMachine {
  public mode: GameMode = 'PLANET';
  public shipUnlocked = false;
  public transition: TransitionState | null = null;
  public supernova: SupernovaState | null = null;
  public ending: EndingState | null = null;
  public memoryPulseTimer = 0;
  public lastResetHadDetachedAnchor = false;

  public readonly log: ShipLog;
  public readonly loop: TimeLoopManager;
  public readonly inventory = new LoopInventory();

  private onWorldReset: () => void;
  private onSwapWorld: (
    target: 'PLANET' | 'SPACE',
    targetPlanetId?: PlanetId,
    whiteHole?: boolean,
    spaceOverclockSec?: number
  ) => void;
  private onCoreTransit?: () => void;

  constructor(
    log: ShipLog,
    onWorldReset: () => void,
    onSwapWorld: (
      target: 'PLANET' | 'SPACE',
      targetPlanetId?: PlanetId,
      whiteHole?: boolean,
      spaceOverclockSec?: number
    ) => void,
    onCoreTransit?: () => void
  ) {
    this.log = log;
    this.loop = new TimeLoopManager(log.hasLinkedStatue);
    this.shipUnlocked = log.shipUnlocked || (log.launchCodeKnown && log.loopCount > 1);
    this.onWorldReset = onWorldReset;
    this.onSwapWorld = onSwapWorld;
    this.onCoreTransit = onCoreTransit;
  }

  public enterTitle(): void {
    this.transition = null;
    this.supernova = null;
    this.ending = null;
    this.mode = 'TITLE';
  }

  public startFromTitle(): void {
    if (this.mode === 'TITLE') {
      this.mode = 'PLANET';
    }
  }

  public beginTransition(
    to: 'PLANET' | 'SPACE',
    label: string,
    targetPlanetId?: PlanetId,
    whiteHole = false,
    spaceOverclockSec = 0
  ): void {
    if (this.mode === 'TITLE' || this.mode === 'TRANSITION' || this.mode === 'SUPERNOVA' || this.mode === 'ENDING') return;
    const from = this.mode === 'SPACE' ? 'SPACE' : 'PLANET';
    this.transition = {
      from,
      to,
      targetPlanetId,
      whiteHole,
      ...(spaceOverclockSec > 0 ? { spaceOverclockSec } : {}),
      progress: 0,
      duration: 0.9,
      label,
      swapped: false,
    };
    this.mode = 'TRANSITION';
  }

  public beginCoreTransit(label: string, glowRGB: [number, number, number]): void {
    if (this.mode === 'TITLE' || this.mode === 'TRANSITION' || this.mode === 'SUPERNOVA' || this.mode === 'ENDING') return;
    this.transition = {
      from: 'PLANET',
      to: 'PLANET',
      coreTransit: true,
      coreGlowRGB: glowRGB,
      progress: 0,
      duration: 0.45,
      label,
      swapped: false,
    };
    this.mode = 'TRANSITION';
  }

  public triggerSupernova(reason = '恒星超新星爆发 — 记忆回溯至篝火营地'): void {
    if (this.mode === 'TITLE' || this.mode === 'SUPERNOVA' || this.mode === 'ENDING') return;
    const originMode: 'PLANET' | 'SPACE' =
      this.mode === 'SPACE' ||
      (this.mode === 'TRANSITION' &&
        this.transition !== null &&
        ((this.transition.swapped && this.transition.to === 'SPACE') ||
          (!this.transition.swapped && this.transition.from === 'SPACE')))
        ? 'SPACE'
        : 'PLANET';
    const finalReason = this.inventory.has('memory_core') ? DETACHED_REWIND_MSG : reason;
    this.transition = null;
    this.supernova = {
      progress: 0,
      duration: 2.6,
      reason: finalReason,
      originMode,
      resetDone: false,
    };
    this.mode = 'SUPERNOVA';
  }

  public triggerEnding(kind: EndingKind = 'triad'): void {
    if (this.mode === 'ENDING') return;
    this.transition = null;
    this.supernova = null;
    const discoveredCount = this.log.getDiscoveredCount();
    const totalCount = this.log.getTotalCount();
    this.ending = {
      kind,
      elapsed: 0,
      loopCount: this.log.loopCount,
      runSeconds: Math.round(this.loop.elapsed),
      discoveredCount,
      totalCount,
      isOneLoopSpeedrun: this.log.loopCount === 1,
      isFullLog: discoveredCount >= totalCount,
    };
    this.mode = 'ENDING';
  }

  public exitEndingContinue(): void {
    if (this.mode !== 'ENDING') return;
    this.ending = null;
    this.supernova = null;
    this.transition = null;
    this.mode = 'PLANET';
    this.shipUnlocked = this.log.launchCodeKnown || this.log.shipUnlocked;
    this.lastResetHadDetachedAnchor = false;
    this.inventory.clear();
    this.loop.reset(this.log.hasLinkedStatue);
    this.onWorldReset();
  }

  public triggerManualReset(): void {
    this.triggerSupernova('冥想回溯 — 重置当前时间循环');
  }

  public triggerMemoryLink(): boolean {
    const firstTime = !this.log.hasLinkedStatue;
    this.log.markStatueLinked();
    const activated = this.loop.activateLoop();
    this.memoryPulseTimer = 2.4;
    return firstTime || activated;
  }

  public update(dt: number, paused: boolean): void {
    if (this.mode === 'TITLE') return;

    if (this.memoryPulseTimer > 0) {
      this.memoryPulseTimer = Math.max(0, this.memoryPulseTimer - dt);
    }

    if (this.mode === 'ENDING' && this.ending) {
      this.ending.elapsed += dt;
      return;
    }

    if (paused) return;

    if (this.mode === 'SUPERNOVA' && this.supernova) {
      this.supernova.progress += dt / this.supernova.duration;
      // Reset world only after whiteout veil is 100% opaque (0.68..0.80 plateau), before fade-out reveal
      if (!this.supernova.resetDone && this.supernova.progress >= 0.74) {
        this.supernova.resetDone = true;
        this.performLoopReset();
      }
      if (this.supernova.progress >= 1) {
        this.completeLoopReset();
      }
      return;
    }

    if (this.mode === 'TRANSITION' && this.transition) {
      this.transition.progress += dt / this.transition.duration;
      if (!this.transition.swapped && this.transition.progress >= 0.5) {
        this.transition.swapped = true;
        if (this.transition.coreTransit) {
          this.onCoreTransit?.();
        } else {
          this.onSwapWorld(
            this.transition.to,
            this.transition.targetPlanetId,
            this.transition.whiteHole,
            this.transition.spaceOverclockSec
          );
        }
      }
      if (this.transition.progress >= 1) {
        const dest = this.transition.to;
        this.transition = null;
        this.mode = dest;
      }
      return;
    }

    // Active simulation tick: advance countdown
    const expired = this.loop.update(dt);
    if (expired) {
      this.triggerSupernova('太阳坍缩并爆发超新星 — 记忆正在回溯');
    }
  }

  private performLoopReset(): void {
    this.lastResetHadDetachedAnchor = this.inventory.has('memory_core');
    this.inventory.clear();
    this.log.incrementLoop();
    // Once the launch code is recorded or ship was unlocked, subsequent loops allow direct boarding!
    this.shipUnlocked = this.log.launchCodeKnown || this.log.shipUnlocked;
    if (this.shipUnlocked) {
      this.log.markShipUnlocked();
    }
    this.loop.reset(this.log.hasLinkedStatue);
    this.onWorldReset();
  }

  public completeLoopReset(): void {
    const alreadyReset = this.supernova?.resetDone === true;
    this.supernova = null;
    this.transition = null;
    this.mode = 'PLANET';
    if (!alreadyReset) {
      this.performLoopReset();
    }
  }

  public hardResetAll(): void {
    this.log.resetAllProgress();
    this.supernova = null;
    this.transition = null;
    this.ending = null;
    this.mode = 'PLANET';
    this.shipUnlocked = false;
    this.lastResetHadDetachedAnchor = false;
    this.inventory.clear();
    this.loop.reset(false);
    this.onWorldReset();
  }
}
