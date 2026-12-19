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
export function createSoundEngine() {
  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;

  let steamLoop: SteamLoopNodes | null = null;
  let thermalLoop: ThermalLoopNodes | null = null;
  let tensionLoop: TensionLoopNodes | null = null;

  let endingNodes: AudioNode[] = [];
  let endingGain: GainNode | null = null;

  let muted = loadMuteState();
  let unlocked = false;
  let pageHidden = typeof document !== 'undefined' && document.hidden;

  let lastVacuumMs = 0;
  let lastSprayMs = 0;
  let lastMeltMs = 0;
  let lastBoilMs = 0;
  let lastChordMs = 0;
  let lastHoverChordMs = 0;
  let lastHoverChordCode: ResonanceCode | null = null;
  let lastResumeAttemptMs = 0;
  let steamActiveSent = false;
  let lastThermalIntensity = -1;
  let lastTensionIntensity = -1;
  let lastThermalUpdateMs = 0;
  let lastTensionUpdateMs = 0;

  bindAutoplayUnlock();
  bindVisibilityLifecycle();

  function toggleMute(): boolean {
    muted = !muted;
    saveMuteState(muted);
    if (masterGain && audioCtx) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, audioCtx.currentTime, 0.02);
    }
    if (muted) {
      stopAllContinuous();
    }
    if (!muted) {
      ensureContext();
      playUiClick(true);
    }
    return muted;
  }

  function stopAllContinuous(): void {
    disposeSteamLoop();
    disposeThermalLoop();
    disposeTensionLoop();
    stopEndingSymphony();
  }

  function bindVisibilityLifecycle(): void {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      pageHidden = document.hidden;
      if (pageHidden) {
        stopAllContinuous();
        if (audioCtx && audioCtx.state === 'running') {
          audioCtx.suspend().catch(() => {});
        }
      } else if (!muted && audioCtx && audioCtx.state === 'suspended' && unlocked) {
        audioCtx.resume().catch(() => {});
      }
    });
  }

  function fadeAndDispose(
    gain: GainNode,
    stoppables: Array<OscillatorNode | AudioBufferSourceNode>,
    disconnectables: AudioNode[]
  ): void {
    const ctx = audioCtx;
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

  function disposeSteamLoop(): void {
    steamActiveSent = false;
    const loop = steamLoop;
    if (!loop) return;
    steamLoop = null;
    fadeAndDispose(loop.gain, [loop.src], [loop.src, loop.bp, loop.gain]);
  }

  function disposeThermalLoop(): void {
    lastThermalIntensity = -1;
    lastThermalUpdateMs = 0;
    const loop = thermalLoop;
    if (!loop) return;
    thermalLoop = null;
    fadeAndDispose(
      loop.gain,
      [loop.osc, loop.lfo],
      [loop.osc, loop.lfo, loop.lfoGain, loop.filter, loop.gain]
    );
  }

  function disposeTensionLoop(): void {
    lastTensionIntensity = -1;
    lastTensionUpdateMs = 0;
    const loop = tensionLoop;
    if (!loop) return;
    tensionLoop = null;
    fadeAndDispose(
      loop.gain,
      [loop.oscA, loop.oscB],
      [loop.oscA, loop.oscB, loop.filter, loop.gain]
    );
  }

  function bindAutoplayUnlock(): void {
    const unlock = () => {
      if (unlocked && audioCtx && audioCtx.state === 'running') return;
      ensureContext();
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      unlocked = true;
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
  }

  function ensureContext(): AudioContext | null {
    if (muted || pageHidden) return null;
    if (!audioCtx) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        audioCtx = new AudioCtx();

        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 6;

        masterGain = audioCtx.createGain();
        masterGain.gain.value = muted ? 0 : 0.42;

        masterGain.connect(comp);
        comp.connect(audioCtx.destination);

        noiseBuffer = createWhiteNoiseBuffer(audioCtx, 1.2);
      } catch {
        return null;
      }
    }
    if (audioCtx.state === 'suspended') {
      const nowMs = performance.now();
      if (nowMs - lastResumeAttemptMs >= 500) {
        lastResumeAttemptMs = nowMs;
        audioCtx.resume().catch(() => {});
      }
    }
    return audioCtx.state === 'running' ? audioCtx : null;
  }

  function createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function mkOsc(ctx: AudioContext, type: OscillatorType, freq: number, t: number): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    return o;
  }

  function mkFilter(ctx: AudioContext, type: BiquadFilterType, freq: number, q: number, t: number): BiquadFilterNode {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (q > 0) f.Q.value = q;
    return f;
  }

  function playTone(
    ctx: AudioContext,
    type: OscillatorType,
    f0: number,
    f1: number | null,
    peak: number,
    attack: number,
    dur: number,
    t: number,
    dest: AudioNode = masterGain!
  ): void {
    const osc = mkOsc(ctx, type, f0, t);
    if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.85);
    const g = envGain(ctx, t, peak, attack, dur, dest);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  function envGain(
    ctx: AudioContext,
    t: number,
    peak: number,
    attack: number,
    dur: number,
    dest: AudioNode = masterGain!
  ): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    g.connect(dest);
    return g;
  }

  function playNoiseBurst(freq: number, q: number, peak: number, attack: number, dur: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain || !noiseBuffer) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const f = mkFilter(ctx, type, freq, q, t);
    const g = envGain(ctx, t, peak, attack, dur);
    src.connect(f);
    f.connect(g);
    src.start(t, Math.random() * 0.7, dur + 0.015);
  }

  /** Crisp granular rustle when vacuuming loose sand */
  function playSandVacuum(): void {
    const nowMs = performance.now();
    if (nowMs - lastVacuumMs < 58) return;
    lastVacuumMs = nowMs;
    playNoiseBurst(1900 + Math.random() * 900, 2.4, 0.14, 0.012, 0.065);
  }

  /** Warm sandy puff when spraying stored sand */
  function playSandSpray(): void {
    const nowMs = performance.now();
    if (nowMs - lastSprayMs < 62) return;
    lastSprayMs = nowMs;
    playNoiseBurst(850 + Math.random() * 350, 1.6, 0.15, 0.01, 0.07);
  }

  /** High crystalline thermal sizzle when melting thin ice */
  function playIceMelt(): void {
    const nowMs = performance.now();
    if (nowMs - lastMeltMs < 85) return;
    lastMeltMs = nowMs;
    playNoiseBurst(3400, 0, 0.11, 0.015, 0.09, 'highpass');
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    playTone(ctx, 'sine', 1600 + Math.random() * 500, 980, 0.04, 0.004, 0.075, ctx.currentTime);
  }

  /** Boiling hiss & basalt hiss when water hits molten lava */
  function playSteamBoil(): void {
    const nowMs = performance.now();
    if (nowMs - lastBoilMs < 130) return;
    lastBoilMs = nowMs;
    playNoiseBurst(1350 + Math.random() * 500, 1.1, 0.16, 0.03, 0.22);
  }

  /** Smooth continuous wind whoosh while astronaut rides a SteamUpdraft column */
  function setSteamUpdraftActive(active: boolean): void {
    if (muted || pageHidden || !active) {
      disposeSteamLoop();
      return;
    }

    const ctx = ensureContext();
    if (!ctx || !masterGain || !noiseBuffer) return;

    if (!steamLoop) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 540;
      bp.Q.value = 1.8;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(masterGain);
      src.start();

      steamLoop = { src, bp, gain };
      steamActiveSent = false;
    }

    if (!steamActiveSent) {
      steamActiveSent = true;
      steamLoop.gain.gain.setTargetAtTime(0.18, ctx.currentTime, 0.07);
    }
  }

  /** Low-frequency pulsing thermal ambient bed when Ice Comet approaches/enters perihelion heat zone */
  function setCometThermalAmbient(intensity: number): void {
    const clamped = Math.max(0, Math.min(1, intensity));
    if (muted || pageHidden || clamped <= 0.02) {
      disposeThermalLoop();
      return;
    }

    const ctx = ensureContext();
    if (!ctx || !masterGain) return;

    if (!thermalLoop) {
      const t = ctx.currentTime;
      const osc = mkOsc(ctx, 'triangle', 58, t);
      const filter = mkFilter(ctx, 'lowpass', 190, 1.6, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      const lfo = mkOsc(ctx, 'sine', 1.2, t);
      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(18, t);
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      osc.start(t);
      lfo.start(t);
      thermalLoop = { osc, lfo, lfoGain, filter, gain };
      lastThermalIntensity = -1;
    }

    const nowMs = performance.now();
    if (
      lastThermalIntensity >= 0 &&
      (nowMs - lastThermalUpdateMs < 60 || Math.abs(clamped - lastThermalIntensity) < 0.02)
    ) {
      return;
    }
    lastThermalIntensity = clamped;
    lastThermalUpdateMs = nowMs;
    const t = ctx.currentTime;
    thermalLoop.osc.frequency.setTargetAtTime(56 + clamped * 16, t, 0.15);
    thermalLoop.filter.frequency.setTargetAtTime(170 + clamped * 190, t, 0.15);
    thermalLoop.lfo.frequency.setTargetAtTime(1.0 + clamped * 1.4, t, 0.2);
    thermalLoop.gain.gain.setTargetAtTime(0.015 + clamped * 0.075, t, 0.16);
  }

  /** Dual-scale harmonic tension pad during final 150s-180s Red Giant phase (bridges seamlessly to 2:49 alarm) */
  function setLoopTensionPad(intensity: number): void {
    const clamped = Math.max(0, Math.min(1, intensity));
    if (muted || pageHidden || clamped <= 0.01) {
      disposeTensionLoop();
      return;
    }

    const ctx = ensureContext();
    if (!ctx || !masterGain) return;

    if (!tensionLoop) {
      const t = ctx.currentTime;
      const oscA = mkOsc(ctx, 'sine', 146.83, t);
      const oscB = mkOsc(ctx, 'triangle', 155.56, t);
      const filter = mkFilter(ctx, 'lowpass', 240, 1.2, t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      oscA.start(t);
      oscB.start(t);
      tensionLoop = { oscA, oscB, filter, gain };
      lastTensionIntensity = -1;
    }

    const nowMs = performance.now();
    if (
      lastTensionIntensity >= 0 &&
      (nowMs - lastTensionUpdateMs < 60 || Math.abs(clamped - lastTensionIntensity) < 0.02)
    ) {
      return;
    }
    lastTensionIntensity = clamped;
    lastTensionUpdateMs = nowMs;
    const t = ctx.currentTime;
    // Slowly bend second scale upward toward F3/A3 shimmer as collapse nears
    tensionLoop.oscB.frequency.setTargetAtTime(155.56 + clamped * 19.05, t, 0.25);
    tensionLoop.filter.frequency.setTargetAtTime(240 + clamped * 680, t, 0.25);
    tensionLoop.gain.gain.setTargetAtTime(0.012 + clamped * 0.075, t, 0.22);
  }

  /** Distinct 3-interval resonance chord preview for unlocked ▲-04, ◆-19, ✦-82 runes (with hover throttling) */
  function playFrequencyChord(code: ResonanceCode, isHover = false): void {
    const nowMs = performance.now();
    if (isHover) {
      if (nowMs - lastHoverChordMs < 280) return;
      if (code === lastHoverChordCode && nowMs - lastHoverChordMs < 550) return;
      lastHoverChordMs = nowMs;
      lastHoverChordCode = code;
    } else {
      if (nowMs - lastChordMs < 110) return;
      lastChordMs = nowMs;
    }

    const ctx = ensureContext();
    if (!ctx || !masterGain) return;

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
      playTone(ctx, idx >= 2 ? 'sine' : wave, freq, null, peak * (1 - idx * 0.12), 0.02, dur, start);
    });
  }

  /** Violet-white spatial warp sweep when ejected from The Hollow singularity to the outer white hole */
  function playWhiteHoleWarp(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'sine', 165, 58, 0.24, 0.03, 0.38, t);
    playTone(ctx, 'triangle', 196, 784, 0.14, 0.06, 0.72, t + 0.06);
    playTone(ctx, 'sine', 293.66, 1174.66, 0.12, 0.08, 0.78, t + 0.14);
    playNoiseBurst(1200, 1.4, 0.14, 0.06, 0.55);
  }

  /** Warm resonant core-inversion whoosh when traversing a planet's CoreTransitZone */
  function playCoreTransit(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'sine', 130.81, 65.41, 0.22, 0.03, 0.28, t);
    playTone(ctx, 'triangle', 196, 392, 0.14, 0.05, 0.42, t + 0.08);
    playTone(ctx, 'sine', 293.66, 587.33, 0.11, 0.06, 0.44, t + 0.14);
    playNoiseBurst(680, 1.3, 0.12, 0.04, 0.38);
  }

  /** Deep electromagnetic surge when Core Overcharge (45s) charges up */
  function playCoreOvercharge(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'sine', 92.5, 185, 0.2, 0.04, 0.46, t);
    playTone(ctx, 'triangle', 277.18, 554.37, 0.13, 0.05, 0.42, t + 0.06);
    playTone(ctx, 'sine', 554.37, 830.61, 0.1, 0.04, 0.38, t + 0.12);
    playNoiseBurst(1600, 2.2, 0.09, 0.03, 0.28);
  }

  /** Core Overcharge countdown tick: 1Hz chirp (15..6s) -> 2Hz dual-beat heartbeat (5..0s) */
  function playOverchargeTick(remSec: number): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    if (remSec > 5) {
      playTone(ctx, 'sine', 330, 440, 0.055, 0.008, 0.07, t);
    } else {
      const halfBeat = (Math.round(remSec * 2) & 1) === 1;
      const urgency = Math.max(0, Math.min(1, (5 - remSec) / 5));
      playTone(ctx, 'sine', 140, 96, 0.085 + urgency * 0.03, 0.01, 0.11, t);
      playTone(ctx, 'triangle', halfBeat ? 880 : 660 + urgency * 110, null, 0.05 + urgency * 0.02, 0.006, 0.065, t + 0.02);
    }
  }

  /** Electromagnetic decay sweep when Core Overcharge expires naturally to 0s */
  function playOverchargeFade(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'sine', 420, 110, 0.13, 0.015, 0.28, t);
    playTone(ctx, 'triangle', 260, 82, 0.08, 0.02, 0.26, t + 0.02);
  }

  /** Violet-gold electric discharge + ancient vault resonance when breaking a CoreSealDoor */
  function playCoreSealBreak(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playNoiseBurst(2200, 1.8, 0.16, 0.015, 0.24);
    playTone(ctx, 'sine', 130.81, 261.63, 0.22, 0.03, 0.56, t);
    playTone(ctx, 'triangle', 329.63, 493.88, 0.14, 0.04, 0.54, t + 0.04);
    playTone(ctx, 'sine', 523.25, 783.99, 0.13, 0.04, 0.58, t + 0.1);
  }

  /** Plasma afterburner ignition sweep when Core Overcharge converts into 15s Space Overclock */
  function playSpaceOverclock(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'triangle', 164.81, 523.25, 0.16, 0.03, 0.48, t);
    playTone(ctx, 'sine', 329.63, 659.25, 0.12, 0.05, 0.44, t + 0.06);
    playNoiseBurst(1400, 1.1, 0.13, 0.03, 0.36);
  }

  /** Triumphant permanent upgrade fanfare arpeggio */
  function playUpgradeUnlock(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t0 = ctx.currentTime;
    const notes = [329.63, 440, 554.37, 659.25, 880];
    notes.forEach((freq, i) => {
      playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', freq, null, 0.17, 0.018, 0.62, t0 + i * 0.075);
    });
  }

  /** Rising 3-note crystal chime (C5-E5-B5) + 0.1s warm thermal rush on ThermalCrystal pickup */
  function playThermalBoostPickup(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    playTone(ctx, 'triangle', 523.25, null, 0.14, 0.008, 0.18, t);
    playTone(ctx, 'sine', 659.25, null, 0.14, 0.008, 0.2, t + 0.055);
    playTone(ctx, 'sine', 987.77, null, 0.15, 0.008, 0.26, t + 0.11);
    playNoiseBurst(920, 1.5, 0.11, 0.015, 0.1);
  }

  /** Warm golden Cmaj9 arpeggio chord when all 4 Core Seals unlock Golden Core Resonance */
  function playGoldenResonance(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t0 = ctx.currentTime;
    [261.63, 329.63, 392, 493.88, 587.33, 783.99].forEach((freq, i) => {
      playTone(ctx, i < 2 ? 'triangle' : 'sine', freq, null, 0.16 - i * 0.012, 0.02, 0.85, t0 + i * 0.065);
    });
  }

  /** Stepped pentatonic chime as a PixelSensorRegion charges up (ratio 0..1) */
  function playSensorProgress(ratio: number, kind: 'sand' | 'water' | 'steam' | 'light' = 'sand'): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;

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
    playTone(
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
      playTone(ctx, 'triangle', freq * 1.5, null, 0.055, 0.012, 0.22, t + 0.02);
    } else if (kind === 'steam') {
      playNoiseBurst(1400 + ratio * 900, 2.6, 0.06, 0.02, 0.16);
    }
  }

  /** Deep ancient harmonic resonance when a GridDoor opens or closes */
  function playGateToggle(open: boolean): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    const base = open ? [130.81, 196, 261.63] : [220, 164.81, 110];
    const target = open ? [196, 293.66, 392] : [130.81, 98, 73.42];
    for (let i = 0; i < 3; i++) {
      playTone(ctx, i === 0 ? 'sine' : 'triangle', base[i], target[i], i === 0 ? 0.22 : 0.11, 0.06, 0.58, t);
    }
  }

  /** Warm Outer-Wilds-style arpeggio chime on new ShipLog clue or Resonance Frequency discovery */
  function playClueChime(isFrequency = false): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t0 = ctx.currentTime;
    const notes = isFrequency ? [523.25, 659.25, 783.99, 987.77, 1174.66] : [440, 554.37, 659.25, 880];
    notes.forEach((freq, i) => {
      playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', freq, null, isFrequency ? 0.19 : 0.14, 0.018, isFrequency ? 0.65 : 0.42, t0 + i * 0.085);
    });
  }

  /** Haunting rhythmic prelude pulse during final 30 seconds before Supernova */
  function playSupernovaPulse(remainingSec: number): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    const urgency = Math.max(0, Math.min(1, (30 - remainingSec) / 30));
    playTone(ctx, 'sine', 78 + urgency * 32, 52, 0.14 + urgency * 0.12, 0.03, 0.42, t);
    if (remainingSec <= 12) {
      playTone(ctx, 'triangle', remainingSec <= 5 ? 880 : 659.25, null, 0.08, 0.015, 0.25, t);
    }
  }

  /** Deep cosmic sub-bass roar when Supernova shockwave detonates */
  function playSupernovaBoom(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain || !noiseBuffer) return;

    const t = ctx.currentTime;

    // Sub-bass shockwave drop
    playTone(ctx, 'sine', 115, 28, 0.42, 0.08, 1.9, t);

    // Lowpass cosmic noise swell
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 1.8);

    const ng = envGain(ctx, t, 0.32, 0.14, 1.9);
    src.connect(lp);
    lp.connect(ng);
    src.start(t);
    src.stop(t + 1.95);
  }

  /** Subtle dissonant buzz when resonance frequency validation fails */
  function playErrorBuzz(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    for (const f of [175, 162]) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 640;
      lp.connect(masterGain);
      playTone(ctx, 'sawtooth', f, f * 0.78, 0.11, 0.02, 0.26, t, lp);
    }
  }

  /**
   * Lush procedural Stellar Echo Ending Symphony:
   * - 'triad': 3-planet resonance triad -> warm golden Cmaj9 nebula pad -> crystalline starlight arpeggio.
   * - 'tetrad': 4-planet violet-gold Lydian maj9 harmony with deep sub-foundation & soaring dual overtone arpeggio.
   */
  function playEndingSymphony(kind: EndingKind = 'triad'): void {
    stopEndingSymphony();
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;

    const isTrue = kind === 'true';
    const isFour = kind !== 'triad';
    const t0 = ctx.currentTime + 0.04;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, t0);
    bus.gain.linearRampToValueAtTime(isFour ? 0.84 : 0.75, t0 + 0.35);
    bus.connect(masterGain);
    endingGain = bus;

    const tracked: AudioNode[] = [bus];
    const addNote = (type: OscillatorType, freq: number, peak: number, att: number, dur: number, start: number) => {
      const osc = mkOsc(ctx, type, freq, start);
      const g = envGain(ctx, start, peak, att, dur, bus);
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
      const osc = mkOsc(ctx, i < 2 ? 'sine' : 'triangle', freq, padStart);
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

    endingNodes = tracked;
  }

  function stopEndingSymphony(): void {
    if (endingGain && audioCtx) {
      try {
        endingGain.gain.cancelScheduledValues(audioCtx.currentTime);
        endingGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.05);
      } catch {
        // Ignore
      }
    }
    for (const node of endingNodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    endingNodes = [];
    endingGain = null;
  }

  /** Sonar ping for Scout Beacon deploy (upward) or recall (downward) */
  function playBeaconChirp(deploy: boolean): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    playTone(ctx, deploy ? 'triangle' : 'sine', deploy ? 560 : 840, deploy ? 1120 : 460, 0.13, 0.012, 0.1, ctx.currentTime);
  }

  /** Sizzling thermal alarm when Scout Beacon melts in LAVA */
  function playBeaconMeltdown(): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    const t = ctx.currentTime;
    for (const f of [740, 520]) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(420, t + 0.32);
      lp.connect(masterGain);
      playTone(ctx, 'sawtooth', f, 170, 0.12, 0.015, 0.34, t, lp);
    }
    playNoiseBurst(1600, 1.4, 0.15, 0.02, 0.3);
  }

  function playUiClick(soft = false): void {
    const ctx = ensureContext();
    if (!ctx || !masterGain) return;
    playTone(ctx, 'sine', soft ? 540 : 680, 420, 0.08, 0.003, 0.045, ctx.currentTime);
  }

  function loadMuteState(): boolean {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveMuteState(m: boolean): void {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, m ? '1' : '0');
    } catch {
      // Ignore
    }
  }

  return {
    get isMuted() { return muted; },
    get activeContinuousCount() { return (steamLoop ? 1 : 0) + (thermalLoop ? 1 : 0) + (tensionLoop ? 1 : 0); },
    toggleMute,
    stopAllContinuous,
    playSandVacuum,
    playSandSpray,
    playIceMelt,
    playSteamBoil,
    setSteamUpdraftActive,
    setCometThermalAmbient,
    setLoopTensionPad,
    playFrequencyChord,
    playWhiteHoleWarp,
    playCoreTransit,
    playCoreOvercharge,
    playOverchargeTick,
    playOverchargeFade,
    playCoreSealBreak,
    playSpaceOverclock,
    playUpgradeUnlock,
    playThermalBoostPickup,
    playGoldenResonance,
    playSensorProgress,
    playGateToggle,
    playClueChime,
    playSupernovaPulse,
    playSupernovaBoom,
    playErrorBuzz,
    playEndingSymphony,
    stopEndingSymphony,
    playBeaconChirp,
    playBeaconMeltdown,
    playUiClick,
  };
}
export type SoundEngine = ReturnType<typeof createSoundEngine>;
