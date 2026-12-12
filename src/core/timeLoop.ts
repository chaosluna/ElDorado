import { LOOP_DURATION_SECONDS, LoopPhase } from './types';

export class TimeLoopManager {
  public readonly duration: number;
  public phase: LoopPhase;
  public remaining: number;
  public elapsed: number;
  private lastFormattedSec = -1;
  private lastFormattedText = '03:00';

  constructor(startActive: boolean, duration = LOOP_DURATION_SECONDS) {
    this.duration = duration;
    this.phase = startActive ? 'ACTIVE' : 'PRELUDE';
    this.remaining = duration;
    this.elapsed = 0;
  }

  public activateLoop(): boolean {
    if (this.phase === 'ACTIVE') return false;
    this.phase = 'ACTIVE';
    this.remaining = this.duration;
    this.elapsed = 0;
    return true;
  }

  public reset(startActive: boolean): void {
    this.phase = startActive ? 'ACTIVE' : 'PRELUDE';
    this.remaining = this.duration;
    this.elapsed = 0;
  }

  /**
   * Advances loop timer. Returns true on the exact tick when remaining reaches 0 (Supernova!).
   */
  public update(dt: number): boolean {
    if (this.phase !== 'ACTIVE') return false;
    this.elapsed += dt;
    this.remaining = Math.max(0, this.remaining - dt);
    return this.remaining <= 0;
  }

  /**
   * Fast-forwards active loop time (e.g. dozing by campfire, ship cabin, or safe oxygen crystal).
   * Advances up to remaining loop time; reaching 0 triggers the normal 180s loop-end sequence.
   * Returns actual seconds advanced.
   */
  public fastForward(seconds: number): number {
    if (this.phase !== 'ACTIVE' || seconds <= 0 || this.remaining <= 0) return 0;
    const actual = Math.min(seconds, this.remaining);
    this.elapsed = Math.min(this.duration, this.elapsed + actual);
    this.remaining = Math.max(0, this.duration - this.elapsed);
    return actual;
  }

  /** Normalized elapsed progress [0, 1] during ACTIVE loop (0 during PRELUDE). */
  public get progress(): number {
    if (this.phase !== 'ACTIVE') return 0;
    return Math.min(1, Math.max(0, this.elapsed / this.duration));
  }

  public get isCritical(): boolean {
    return this.phase === 'ACTIVE' && this.remaining <= 30;
  }

  public formatRemaining(): string {
    const secs = Math.ceil(this.remaining);
    if (secs === this.lastFormattedSec) {
      return this.lastFormattedText;
    }
    this.lastFormattedSec = secs;
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    this.lastFormattedText = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return this.lastFormattedText;
  }
}
