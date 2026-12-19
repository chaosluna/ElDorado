import { EndingKind, ResonanceCode } from '../core/types';

const MUTE_STORAGE_KEY = 'eldorado_audio_muted';

interface SteamLoopNodes {
  src: AudioBufferSourceNode;
  bp: BiquadFilterNode;
  gain: GainNode;
}

interface ThermalLoopNodes {
  osc: OscillatorNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

interface TensionLoopNodes {
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

/**
 * Zero-asset procedural Web Audio API synthesizer for ElDorado.
 * Strictly obeys browser Autoplay policy (unlocks lazily on first user gesture),
 * rate-limits granular SFX to prevent harsh stacking, persists mute state,
 * and cleanly ramps/stops/disconnects all continuous nodes across lifecycle transitions.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous ambient/loop nodes (strictly tracked for leak-free stop + disconnect)
  private steamLoop: SteamLoopNodes | null = null;
  private thermalLoop: ThermalLoopNodes | null = null;
  private tensionLoop: TensionLoopNodes | null = null;

  // Active ending symphony nodes (cleanly stopped on exit or mute)
  private endingNodes: AudioNode[] = [];
  private endingGain: GainNode | null = null;

  private muted = false;
  private unlocked = false;
  private pageHidden = false;

  // Rate-limiting timestamps (ms)
  private lastVacuumMs = 0;
  private lastSprayMs = 0;
  private lastMeltMs = 0;
  private lastBoilMs = 0;
  private lastChordMs = 0;
  private lastHoverChordMs = 0;
  private lastHoverChordCode: ResonanceCode | null = null;
  private lastResumeAttemptMs = 0;
  private steamActiveSent = false;
  private lastThermalIntensity = -1;
  private lastTensionIntensity = -1;
  private lastThermalUpdateMs = 0;
  private lastTensionUpdateMs = 0;

  constructor() {
    this.muted = this.loadMuteState();
    this.pageHidden = typeof document !== 'undefined' && document.hidden;
    this.bindAutoplayUnlock();
    this.bindVisibilityLifecycle();
  }

  public get isMuted(): boolean {
    return this.muted;
  }

  public get activeContinuousCount(): number {
    return (this.steamLoop ? 1 : 0) + (this.thermalLoop ? 1 : 0) + (this.tensionLoop ? 1 : 0);
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.saveMuteState(this.muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
    if (this.muted) {
      this.stopAllContinuous();
    }
    if (!this.muted) {
      this.ensureContext();
      this.playUiClick(true);
    }
    return this.muted;
  }

  public stopAllContinuous(): void {
    this.disposeSteamLoop();
    this.disposeThermalLoop();
    this.disposeTensionLoop();
    this.stopEndingSymphony();
  }

  private bindVisibilityLifecycle(): void {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      this.pageHidden = document.hidden;
      if (this.pageHidden) {
        this.stopAllContinuous();
        if (this.ctx && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      } else if (!this.muted && this.ctx && this.ctx.state === 'suspended' && this.unlocked) {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  private fadeAndDispose(
    gain: GainNode,
    stoppables: Array<OscillatorNode | AudioBufferSourceNode>,
    disconnectables: AudioNode[]
  ): void {
    const ctx = this.ctx;
    const running = Boolean(ctx && ctx.state === 'running');
    const stopAt = running ? ctx!.currentTime + 0.085 : undefined;
    if (running) {
      const now = ctx!.currentTime;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
      } catch {
        // Ignore ramp edge cases
      }
    }
    for (const s of stoppables) {
      try {
        s.stop(stopAt);
      } catch {
        // Already stopped
      }
    }
    const disconnectAll = () => {
      for (const n of disconnectables) {
        try {
          n.disconnect();
        } catch {
          // Already disconnected
        }
      }
    };
    if (running) window.setTimeout(disconnectAll, 120);
    else disconnectAll();
  }

  private disposeSteamLoop(): void {
    this.steamActiveSent = false;
    const loop = this.steamLoop;
    if (!loop) return;
    this.steamLoop = null;
    this.fadeAndDispose(loop.gain, [loop.src], [loop.src, loop.bp, loop.gain]);
  }

  private disposeThermalLoop(): void {
    this.lastThermalIntensity = -1;
    this.lastThermalUpdateMs = 0;
    const loop = this.thermalLoop;
    if (!loop) return;
    this.thermalLoop = null;
    this.fadeAndDispose(
      loop.gain,
      [loop.osc, loop.lfo],
      [loop.osc, loop.lfo, loop.lfoGain, loop.filter, loop.gain]
    );
  }

  private disposeTensionLoop(): void {
    this.lastTensionIntensity = -1;
    this.lastTensionUpdateMs = 0;
    const loop = this.tensionLoop;
    if (!loop) return;
    this.tensionLoop = null;
    this.fadeAndDispose(
      loop.gain,
      [loop.oscA, loop.oscB],
      [loop.oscA, loop.oscB, loop.filter, loop.gain]
    );
  }

  private bindAutoplayUnlock(): void {
    const unlock = () => {
      if (this.unlocked && this.ctx && this.ctx.state === 'running') return;
      this.ensureContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.pageHidden) return null;
    if (!this.ctx) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 6;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.42;

        this.masterGain.connect(comp);
        comp.connect(this.ctx.destination);

        this.noiseBuffer = this.createWhiteNoiseBuffer(this.ctx, 1.2);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      const nowMs = performance.now();
      if (nowMs - this.lastResumeAttemptMs >= 500) {
        this.lastResumeAttemptMs = nowMs;
        this.ctx.resume().catch(() => {});
      }
    }
    return this.ctx.state === 'running' ? this.ctx : null;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private mkOsc(ctx: AudioContext, type: OscillatorType, freq: number, t: number): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    return o;
  }

  private mkFilter(ctx: AudioContext, type: BiquadFilterType, freq: number, q: number, t: number): BiquadFilterNode {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (q > 0) f.Q.value = q;
    return f;
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    f0: number,
    f1: number | null,
    peak: number,
    attack: number,
    dur: number,
    t: number,
    dest: AudioNode = this.masterGain!
  ): void {
    const osc = this.mkOsc(ctx, type, f0, t);
    if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.85);
    const g = this.envGain(ctx, t, peak, attack, dur, dest);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  private envGain(
    ctx: AudioContext,
    t: number,
    peak: number,
    attack: number,
    dur: number,
    dest: AudioNode = this.masterGain!
  ): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    g.connect(dest);
    return g;
  }

  private playNoiseBurst(freq: number, q: number, peak: number, attack: number, dur: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.mkFilter(ctx, type, freq, q, t);
    const g = this.envGain(ctx, t, peak, attack, dur);
    src.connect(f);
    f.connect(g);
    src.start(t, Math.random() * 0.7, dur + 0.015);
  }

  /** Crisp granular rustle when vacuuming loose sand */
  public playSandVacuum(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastVacuumMs < 58) return;
    this.lastVacuumMs = nowMs;
    this.playNoiseBurst(1900 + Math.random() * 900, 2.4, 0.14, 0.012, 0.065);
  }

  /** Warm sandy puff when spraying stored sand */
  public playSandSpray(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastSprayMs < 62) return;
    this.lastSprayMs = nowMs;
    this.playNoiseBurst(850 + Math.random() * 350, 1.6, 0.15, 0.01, 0.07);
  }

  /** High crystalline thermal sizzle when melting thin ice */
  public playIceMelt(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastMeltMs < 85) return;
    this.lastMeltMs = nowMs;
    this.playNoiseBurst(3400, 0, 0.11, 0.015, 0.09, 'highpass');
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.playTone(ctx, 'sine', 1600 + Math.random() * 500, 980, 0.04, 0.004, 0.075, ctx.currentTime);
  }

  /** Boiling hiss & basalt hiss when water hits molten lava */
  public playSteamBoil(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastBoilMs < 130) return;
    this.lastBoilMs = nowMs;
    this.playNoiseBurst(1350 + Math.random() * 500, 1.1, 0.16, 0.03, 0.22);
  }

  /** Smooth continuous wind whoosh while astronaut rides a SteamUpdraft column */
  public setSteamUpdraftActive(active: boolean): void {
    if (this.muted || this.pageHidden || !active) {
      this.disposeSteamLoop();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    if (!this.steamLoop) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 540;
      bp.Q.value = 1.8;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.masterGain);
      src.start();

      this.steamLoop = { src, bp, gain };
      this.steamActiveSent = false;
    }

    if (!this.steamActiveSent) {
      this.steamActiveSent = true;
      this.steamLoop.gain.gain.setTargetAtTime(0.18, ctx.currentTime, 0.07);
    }
  }

  /** Low-frequency pulsing thermal ambient bed when Ice Comet approaches/enters perihelion heat zone */
  public setCometThermalAmbient(intensity: number): void {
    const clamped = Math.max(0, Math.min(1, intensity));
    if (this.muted || this.pageHidden || clamped <= 0.02) {
      this.disposeThermalLoop();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (!this.thermalLoop) {
      const t = ctx.currentTime;
      const osc = this.mkOsc(ctx, 'triangle', 58, t);
      const filter = this.mkFilter(ctx, 'lowpass', 190, 1.6, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      const lfo = this.mkOsc(ctx, 'sine', 1.2, t);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(18, t);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      lfo.start(t);
      this.thermalLoop = { osc, lfo, lfoGain, filter, gain };
      this.lastThermalIntensity = -1;
    }

    const nowMs = performance.now();
    if (
      this.lastThermalIntensity >= 0 &&
      (nowMs - this.lastThermalUpdateMs < 60 || Math.abs(clamped - this.lastThermalIntensity) < 0.02)
    ) {
      return;
    }
    this.lastThermalIntensity = clamped;
    this.lastThermalUpdateMs = nowMs;
    const t = ctx.currentTime;
    this.thermalLoop.osc.frequency.setTargetAtTime(56 + clamped * 16, t, 0.15);
    this.thermalLoop.filter.frequency.setTargetAtTime(170 + clamped * 190, t, 0.15);
    this.thermalLoop.lfo.frequency.setTargetAtTime(1.0 + clamped * 1.4, t, 0.2);
    this.thermalLoop.gain.gain.setTargetAtTime(0.015 + clamped * 0.075, t, 0.16);
  }

  /** Dual-scale harmonic tension pad during final 150s-180s Red Giant phase (bridges seamlessly to 2:49 alarm) */
  public setLoopTensionPad(intensity: number): void {
    const clamped = Math.max(0, Math.min(1, intensity));
    if (this.muted || this.pageHidden || clamped <= 0.01) {
      this.disposeTensionLoop();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (!this.tensionLoop) {
      const t = ctx.currentTime;
      const oscA = this.mkOsc(ctx, 'sine', 146.83, t);
      const oscB = this.mkOsc(ctx, 'triangle', 155.56, t);
      const filter = this.mkFilter(ctx, 'lowpass', 240, 1.2, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      oscA.start(t);
      oscB.start(t);
      this.tensionLoop = { oscA, oscB, filter, gain };
      this.lastTensionIntensity = -1;
    }

    const nowMs = performance.now();
    if (
      this.lastTensionIntensity >= 0 &&
      (nowMs - this.lastTensionUpdateMs < 60 || Math.abs(clamped - this.lastTensionIntensity) < 0.02)
    ) {
      return;
    }
    this.lastTensionIntensity = clamped;
    this.lastTensionUpdateMs = nowMs;
    const t = ctx.currentTime;
    // Slowly bend second scale upward toward F3/A3 shimmer as collapse nears
    this.tensionLoop.oscB.frequency.setTargetAtTime(155.56 + clamped * 19.05, t, 0.25);
    this.tensionLoop.filter.frequency.setTargetAtTime(240 + clamped * 680, t, 0.25);
    this.tensionLoop.gain.gain.setTargetAtTime(0.012 + clamped * 0.075, t, 0.22);
  }

  /** Distinct 3-interval resonance chord preview for unlocked ▲-04, ◆-19, ✦-82 runes (with hover throttling) */
  public playFrequencyChord(code: ResonanceCode, isHover = false): void {
    const nowMs = performance.now();
    if (isHover) {
      if (nowMs - this.lastHoverChordMs < 280) return;
      if (code === this.lastHoverChordCode && nowMs - this.lastHoverChordMs < 550) return;
      this.lastHoverChordMs = nowMs;
      this.lastHoverChordCode = code;
    } else {
      if (nowMs - this.lastChordMs < 110) return;
      this.lastChordMs = nowMs;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const chordMap: Record<ResonanceCode, readonly [readonly number[], OscillatorType]> = {
      '▲-04': [[220, 277.18, 329.63], 'triangle'],
      '◆-19': [[293.66, 392, 440], 'triangle'],
      '✦-82': [[523.25, 659.25, 783.99], 'sine'],
      '●-61': [[196, 293.66, 369.99, 440], 'sine'],
    };
    const [notes, wave] = chordMap[code];
    const t0 = ctx.currentTime;
    const peak = isHover ? 0.075 : 0.13;
    const dur = isHover ? 0.36 : 0.62;

    notes.forEach((freq, idx) => {
      const start = t0 + idx * (isHover ? 0.032 : 0.045);
      this.playTone(ctx, idx >= 2 ? 'sine' : wave, freq, null, peak * (1 - idx * 0.12), 0.02, dur, start);
    });
  }

  /** Violet-white spatial warp sweep when ejected from The Hollow singularity to the outer white hole */
  public playWhiteHoleWarp(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    this.playTone(ctx, 'sine', 165, 58, 0.24, 0.03, 0.38, t);
    this.playTone(ctx, 'triangle', 196, 784, 0.14, 0.06, 0.72, t + 0.06);
    this.playTone(ctx, 'sine', 293.66, 1174.66, 0.12, 0.08, 0.78, t + 0.14);
    this.playNoiseBurst(1200, 1.4, 0.14, 0.06, 0.55);
  }

  /** Warm resonant core-inversion whoosh when traversing a planet's CoreTransitZone */
  public playCoreTransit(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    this.playTone(ctx, 'sine', 130.81, 65.41, 0.22, 0.03, 0.28, t);
    this.playTone(ctx, 'triangle', 196, 392, 0.14, 0.05, 0.42, t + 0.08);
    this.playTone(ctx, 'sine', 293.66, 587.33, 0.11, 0.06, 0.44, t + 0.14);
    this.playNoiseBurst(680, 1.3, 0.12, 0.04, 0.38);
  }

  /** Deep electromagnetic surge when Core Overcharge (45s) charges up */
  public playCoreOvercharge(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    this.playTone(ctx, 'sine', 92.5, 185, 0.2, 0.04, 0.46, t);
    this.playTone(ctx, 'triangle', 277.18, 554.37, 0.13, 0.05, 0.42, t + 0.06);
    this.playTone(ctx, 'sine', 554.37, 830.61, 0.1, 0.04, 0.38, t + 0.12);
    this.playNoiseBurst(1600, 2.2, 0.09, 0.03, 0.28);
  }

  /** Violet-gold electric discharge + ancient vault resonance when breaking a CoreSealDoor */
  public playCoreSealBreak(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    this.playNoiseBurst(2200, 1.8, 0.16, 0.015, 0.24);
    this.playTone(ctx, 'sine', 130.81, 261.63, 0.22, 0.03, 0.56, t);
    this.playTone(ctx, 'triangle', 329.63, 493.88, 0.14, 0.04, 0.54, t + 0.04);
    this.playTone(ctx, 'sine', 523.25, 783.99, 0.13, 0.04, 0.58, t + 0.1);
  }

  /** Plasma afterburner ignition sweep when Core Overcharge converts into 15s Space Overclock */
  public playSpaceOverclock(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    this.playTone(ctx, 'triangle', 164.81, 523.25, 0.16, 0.03, 0.48, t);
    this.playTone(ctx, 'sine', 329.63, 659.25, 0.12, 0.05, 0.44, t + 0.06);
    this.playNoiseBurst(1400, 1.1, 0.13, 0.03, 0.36);
  }

  /** Triumphant permanent upgrade fanfare arpeggio */
  public playUpgradeUnlock(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t0 = ctx.currentTime;
    const notes = [329.63, 440, 554.37, 659.25, 880];
    notes.forEach((freq, i) => {
      this.playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', freq, null, 0.17, 0.018, 0.62, t0 + i * 0.075);
    });
  }

  /** Stepped pentatonic chime as a PixelSensorRegion charges up (ratio 0..1) */
  public playSensorProgress(ratio: number, kind: 'sand' | 'water' | 'steam' | 'light' = 'sand'): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const scales: Record<'sand' | 'water' | 'steam' | 'light', readonly number[]> = {
      light: [587.33, 659.25, 783.99, 880, 1046.5, 1174.66],
      water: [440, 493.88, 587.33, 659.25, 783.99, 880],
      steam: [523.25, 587.33, 698.46, 783.99, 932.33, 1046.5],
      sand: [392, 440, 523.25, 587.33, 659.25, 783.99],
    };
    const scale = scales[kind];
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor(ratio * 5)));
    const freq = scale[idx];

    const t = ctx.currentTime;
    this.playTone(
      ctx,
      kind === 'sand' ? 'triangle' : 'sine',
      kind === 'water' ? freq * 0.92 : freq,
      kind === 'water' ? freq * 1.08 : null,
      kind === 'steam' ? 0.13 : kind === 'light' ? 0.14 : 0.16,
      0.015,
      kind === 'light' ? 0.28 : 0.24,
      t
    );
    if (kind === 'light') {
      this.playTone(ctx, 'triangle', freq * 1.5, null, 0.055, 0.012, 0.22, t + 0.02);
    } else if (kind === 'steam') {
      this.playNoiseBurst(1400 + ratio * 900, 2.6, 0.06, 0.02, 0.16);
    }
  }

  /** Deep ancient harmonic resonance when a GridDoor opens or closes */
  public playGateToggle(open: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const base = open ? [130.81, 196, 261.63] : [220, 164.81, 110];
    const target = open ? [196, 293.66, 392] : [130.81, 98, 73.42];
    for (let i = 0; i < 3; i++) {
      this.playTone(ctx, i === 0 ? 'sine' : 'triangle', base[i], target[i], i === 0 ? 0.22 : 0.11, 0.06, 0.58, t);
    }
  }

  /** Warm Outer-Wilds-style arpeggio chime on new ShipLog clue or Resonance Frequency discovery */
  public playClueChime(isFrequency = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t0 = ctx.currentTime;
    const notes = isFrequency ? [523.25, 659.25, 783.99, 987.77, 1174.66] : [440, 554.37, 659.25, 880];
    notes.forEach((freq, i) => {
      this.playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', freq, null, isFrequency ? 0.19 : 0.14, 0.018, isFrequency ? 0.65 : 0.42, t0 + i * 0.085);
    });
  }

  /** Haunting rhythmic prelude pulse during final 30 seconds before Supernova */
  public playSupernovaPulse(remainingSec: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const urgency = Math.max(0, Math.min(1, (30 - remainingSec) / 30));
    this.playTone(ctx, 'sine', 78 + urgency * 32, 52, 0.14 + urgency * 0.12, 0.03, 0.42, t);
    if (remainingSec <= 12) {
      this.playTone(ctx, 'triangle', remainingSec <= 5 ? 880 : 659.25, null, 0.08, 0.015, 0.25, t);
    }
  }

  /** Deep cosmic sub-bass roar when Supernova shockwave detonates */
  public playSupernovaBoom(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;

    // Sub-bass shockwave drop
    this.playTone(ctx, 'sine', 115, 28, 0.42, 0.08, 1.9, t);

    // Lowpass cosmic noise swell
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 1.8);

    const ng = this.envGain(ctx, t, 0.32, 0.14, 1.9);
    src.connect(lp);
    lp.connect(ng);
    src.start(t);
    src.stop(t + 1.95);
  }

  /** Subtle dissonant buzz when resonance frequency validation fails */
  public playErrorBuzz(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    for (const f of [175, 162]) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 640;
      lp.connect(this.masterGain);
      this.playTone(ctx, 'sawtooth', f, f * 0.78, 0.11, 0.02, 0.26, t, lp);
    }
  }

  /**
   * Lush procedural Stellar Echo Ending Symphony:
   * - 'triad': 3-planet resonance triad -> warm golden Cmaj9 nebula pad -> crystalline starlight arpeggio.
   * - 'tetrad': 4-planet violet-gold Lydian maj9 harmony with deep sub-foundation & soaring dual overtone arpeggio.
   */
  public playEndingSymphony(kind: EndingKind = 'triad'): void {
    this.stopEndingSymphony();
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const isTrue = kind === 'true';
    const isFour = kind !== 'triad';
    const t0 = ctx.currentTime + 0.04;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, t0);
    bus.gain.linearRampToValueAtTime(isFour ? 0.84 : 0.75, t0 + 0.35);
    bus.connect(this.masterGain);
    this.endingGain = bus;

    const tracked: AudioNode[] = [bus];
    const addNote = (type: OscillatorType, freq: number, peak: number, att: number, dur: number, start: number) => {
      const osc = this.mkOsc(ctx, type, freq, start);
      const g = this.envGain(ctx, start, peak, att, dur, bus);
      osc.connect(g);
      osc.start(start);
      osc.stop(start + dur + 0.05);
      tracked.push(osc, g);
    };

    // 1. Planetary resonance chimes (3-planet triad or 4-planet resonance)
    const chimes = isFour ? [261.63, 392, 587.33, 739.99] : [261.63, 392, 587.33];
    chimes.forEach((freq, idx) => {
      addNote(idx === 3 ? 'sine' : 'triangle', freq, idx === 3 ? 0.2 : 0.18, 0.08, isTrue ? 1.55 : isFour ? 2.8 : 2.4, t0 + idx * (isFour ? 0.34 : 0.42));
    });

    // 2. Blooming cosmic nebula pad (True Ending holds breath through 0.4s whiteout, then blooms in warm Cmaj9)
    const padStart = t0 + (isTrue ? 2.02 : 1.2);
    const padNotes = isTrue
      ? [130.81, 196, 261.63, 329.63, 392, 493.88, 587.33]
      : isFour
        ? [65.41, 130.81, 196, 246.94, 293.66, 369.99, 493.88]
        : [130.81, 196, 246.94, 293.66, 329.63, 392];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, padStart);
    lp.frequency.exponentialRampToValueAtTime(isFour ? 2800 : 2200, padStart + 3.2);
    lp.frequency.exponentialRampToValueAtTime(isFour ? 1280 : 980, padStart + 12.3);
    lp.connect(bus);
    tracked.push(lp);

    padNotes.forEach((freq, i) => {
      const osc = this.mkOsc(ctx, i < 2 ? 'sine' : 'triangle', freq, padStart);
      osc.detune.setValueAtTime((i % 2 === 0 ? -4 : 4) * (1 + i * 0.2), padStart);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, padStart);
      g.gain.linearRampToValueAtTime(i < 2 ? 0.14 : 0.075, padStart + 2);
      g.gain.setValueAtTime(i < 2 ? 0.12 : 0.065, padStart + (isFour ? 8.3 : 7.3));
      g.gain.exponentialRampToValueAtTime(0.001, padStart + (isFour ? 14.3 : 12.8));
      osc.connect(g);
      g.connect(lp);
      osc.start(padStart);
      osc.stop(padStart + (isFour ? 14.5 : 13));
      tracked.push(osc, g);
    });

    // 3. Delicate starlight / True Ending gentle Campfire Major Finale Arpeggio
    const arpNotes = isTrue
      ? [261.63, 329.63, 392, 493.88, 523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 783.99, 1046.5, 1318.51, 1046.5]
      : isFour
        ? [523.25, 659.25, 739.99, 987.77, 1174.66, 1479.98, 1318.51, 1174.66, 1567.98, 1479.98, 1975.53]
        : [523.25, 659.25, 783.99, 987.77, 1174.66, 1046.5, 987.77, 783.99, 1318.51, 1174.66, 1567.98];
    arpNotes.forEach((freq, i) => {
      addNote(
        isTrue && (i & 1) === 0 ? 'triangle' : 'sine',
        freq,
        isTrue ? 0.1 : isFour ? 0.095 : 0.085,
        0.035,
        isTrue ? 1.85 : 1.55,
        t0 + (isTrue ? 2.25 : 2.4) + i * (isTrue ? 0.46 : isFour ? 0.56 : 0.62)
      );
    });

    this.endingNodes = tracked;
  }

  public stopEndingSymphony(): void {
    if (this.endingGain && this.ctx) {
      try {
        this.endingGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.endingGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      } catch {
        // Ignore
      }
    }
    for (const node of this.endingNodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    this.endingNodes = [];
    this.endingGain = null;
  }

  /** Sonar ping for Scout Beacon deploy (upward) or recall (downward) */
  public playBeaconChirp(deploy: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.playTone(ctx, deploy ? 'triangle' : 'sine', deploy ? 560 : 840, deploy ? 1120 : 460, 0.13, 0.012, 0.1, ctx.currentTime);
  }

  /** Sizzling thermal alarm when Scout Beacon melts in LAVA */
  public playBeaconMeltdown(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    for (const f of [740, 520]) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(420, t + 0.32);
      lp.connect(this.masterGain);
      this.playTone(ctx, 'sawtooth', f, 170, 0.12, 0.015, 0.34, t, lp);
    }
    this.playNoiseBurst(1600, 1.4, 0.15, 0.02, 0.3);
  }

  public playUiClick(soft = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    this.playTone(ctx, 'sine', soft ? 540 : 680, 420, 0.08, 0.003, 0.045, ctx.currentTime);
  }

  private loadMuteState(): boolean {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private saveMuteState(muted: boolean): void {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore
    }
  }
}
