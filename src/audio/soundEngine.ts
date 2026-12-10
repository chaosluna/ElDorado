const MUTE_STORAGE_KEY = 'eldorado_audio_muted';

/**
 * Zero-asset procedural Web Audio API synthesizer for ElDorado.
 * Strictly obeys browser Autoplay policy (unlocks lazily on first user gesture),
 * rate-limits granular SFX to prevent harsh stacking, and persists mute state.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous smooth steam updraft loop nodes
  private steamGain: GainNode | null = null;
  private steamRunning = false;

  // Active ending symphony nodes (cleanly stopped on exit or mute)
  private endingNodes: AudioNode[] = [];
  private endingGain: GainNode | null = null;

  private muted = false;
  private unlocked = false;

  // Rate-limiting timestamps (ms)
  private lastVacuumMs = 0;
  private lastSprayMs = 0;
  private lastMeltMs = 0;
  private lastBoilMs = 0;

  constructor() {
    this.muted = this.loadMuteState();
    this.bindAutoplayUnlock();
  }

  public get isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.saveMuteState(this.muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
    if (this.muted) {
      this.stopEndingSymphony();
    }
    if (!this.muted) {
      this.ensureContext();
      this.playUiClick(true);
    }
    return this.muted;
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
    if (this.muted) return null;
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
      this.ctx.resume().catch(() => {});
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

  /** Crisp granular rustle when vacuuming loose sand */
  public playSandVacuum(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastVacuumMs < 58) return;
    this.lastVacuumMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900 + Math.random() * 900, t);
    filter.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(t, Math.random() * 0.8, 0.075);
  }

  /** Warm sandy puff when spraying stored sand */
  public playSandSpray(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastSprayMs < 62) return;
    this.lastSprayMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(850 + Math.random() * 350, t);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.15, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(t, Math.random() * 0.8, 0.08);
  }

  /** High crystalline thermal sizzle when melting thin ice */
  public playIceMelt(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastMeltMs < 85) return;
    this.lastMeltMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3400, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.masterGain);
    src.start(t, Math.random() * 0.7, 0.1);

    // Subtle crystalline droplet ping
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1600 + Math.random() * 500, t);
    osc.frequency.exponentialRampToValueAtTime(980, t + 0.07);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.04, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.08);
  }

  /** Boiling hiss & basalt hiss when water hits molten lava */
  public playSteamBoil(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastBoilMs < 130) return;
    this.lastBoilMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1350 + Math.random() * 500, t);
    bp.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    src.start(t, Math.random() * 0.6, 0.24);
  }

  /** Smooth continuous wind whoosh while astronaut rides a SteamUpdraft column */
  public setSteamUpdraftActive(active: boolean): void {
    if (this.muted || !active) {
      if (this.steamGain && this.ctx) {
        this.steamGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    if (!this.steamRunning) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 540;
      bp.Q.value = 1.8;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.masterGain);
      src.start();

      this.steamGain = gain;
      this.steamRunning = true;
    }

    if (this.steamGain) {
      this.steamGain.gain.setTargetAtTime(0.18, ctx.currentTime, 0.07);
    }
  }

  /** Stepped pentatonic chime as a PixelSensorRegion charges up (ratio 0..1) */
  public playSensorProgress(ratio: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const scale = [392, 440, 523.25, 587.33, 659.25, 783.99];
    const idx = Math.min(scale.length - 1, Math.max(0, Math.floor(ratio * 5)));
    const freq = scale[idx];

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.26);
  }

  /** Deep ancient harmonic resonance when a GridDoor opens or closes */
  public playGateToggle(open: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const t = ctx.currentTime;
    const baseFreqs = open ? [130.81, 196.0, 261.63] : [220.0, 164.81, 110.0];
    const targetFreqs = open ? [196.0, 293.66, 392.0] : [130.81, 98.0, 73.42];

    for (let i = 0; i < baseFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseFreqs[i], t);
      osc.frequency.exponentialRampToValueAtTime(targetFreqs[i], t + 0.48);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.22 : 0.11, t + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.58);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.62);
    }
  }

  /** Warm Outer-Wilds-style arpeggio chime on new ShipLog clue or Resonance Frequency discovery */
  public playClueChime(isFrequency = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const t0 = ctx.currentTime;
    const notes = isFrequency
      ? [523.25, 659.25, 783.99, 987.77, 1174.66] // C5 E5 G5 B5 D6
      : [440.0, 554.37, 659.25, 880.0]; // A4 C#5 E5 A5

    notes.forEach((freq, i) => {
      const t = t0 + i * 0.085;
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(isFrequency ? 0.19 : 0.14, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (isFrequency ? 0.65 : 0.42));

      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.7);
    });
  }

  /** Haunting rhythmic prelude pulse during final 30 seconds before Supernova */
  public playSupernovaPulse(remainingSec: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const t = ctx.currentTime;
    const urgency = Math.max(0, Math.min(1, (30 - remainingSec) / 30));

    // Deep resonant pulse
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78 + urgency * 32, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.36);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14 + urgency * 0.12, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.45);

    // High crystalline warning overtone during last 12 seconds
    if (remainingSec <= 12) {
      const hi = ctx.createOscillator();
      hi.type = 'triangle';
      hi.frequency.setValueAtTime(remainingSec <= 5 ? 880 : 659.25, t);
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.001, t);
      hg.gain.linearRampToValueAtTime(0.08, t + 0.015);
      hg.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      hi.connect(hg);
      hg.connect(this.masterGain);
      hi.start(t);
      hi.stop(t + 0.28);
    }
  }

  /** Deep cosmic sub-bass roar when Supernova shockwave detonates */
  public playSupernovaBoom(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const t = ctx.currentTime;

    // Sub-bass shockwave drop
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 1.6);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, t);
    sg.gain.linearRampToValueAtTime(0.42, t + 0.08);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.9);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(t);
    sub.stop(t + 1.95);

    // Lowpass cosmic noise swell
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 1.8);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.linearRampToValueAtTime(0.32, t + 0.14);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 1.9);

    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.masterGain);
    src.start(t);
    src.stop(t + 1.95);
  }

  /** Subtle dissonant buzz when resonance frequency validation fails */
  public playErrorBuzz(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const freqs = [175, 162];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.78, t + 0.24);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 640;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    }
  }

  /**
   * Lush procedural Stellar Echo Ending Symphony:
   * 3-planet resonance triad -> warm golden Cmaj9 nebula pad -> crystalline starlight arpeggio.
   * Strictly obeys mute state and cleans up cleanly on stopEndingSymphony().
   */
  public playEndingSymphony(): void {
    this.stopEndingSymphony();
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const t0 = ctx.currentTime + 0.04;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, t0);
    bus.gain.linearRampToValueAtTime(0.75, t0 + 0.35);
    bus.connect(this.masterGain);
    this.endingGain = bus;

    const tracked: AudioNode[] = [bus];

    // 1. Three planetary resonance chimes (Homeworld ▲, Hourglass ◆, Ice Comet ✦)
    const triad = [261.63, 392.0, 587.33]; // C4, G4, D5
    triad.forEach((freq, idx) => {
      const start = t0 + idx * 0.42;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.18, start + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, start + 2.4);

      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + 2.45);
      tracked.push(osc, g);
    });

    // 2. Blooming golden cosmic nebula pad (Cmaj9: C3, G3, B3, D4, E4, G4)
    const padNotes = [130.81, 196.0, 246.94, 293.66, 329.63, 392.0];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, t0 + 1.2);
    lp.frequency.exponentialRampToValueAtTime(2200, t0 + 4.4);
    lp.frequency.exponentialRampToValueAtTime(980, t0 + 12.5);
    lp.connect(bus);
    tracked.push(lp);

    padNotes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i < 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t0 + 1.2);
      osc.detune.setValueAtTime((i % 2 === 0 ? -4 : 4) * (1 + i * 0.2), t0 + 1.2);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0 + 1.2);
      g.gain.linearRampToValueAtTime(i < 2 ? 0.14 : 0.075, t0 + 3.2);
      g.gain.setValueAtTime(i < 2 ? 0.12 : 0.065, t0 + 8.5);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 14.0);

      osc.connect(g);
      g.connect(lp);
      osc.start(t0 + 1.2);
      osc.stop(t0 + 14.2);
      tracked.push(osc, g);
    });

    // 3. Delicate crystalline nebula starlight arpeggio
    const arpNotes = [
      523.25, 659.25, 783.99, 987.77, 1174.66, 1046.5, 987.77, 783.99, 1318.51, 1174.66, 1567.98,
    ];
    arpNotes.forEach((freq, i) => {
      const start = t0 + 2.5 + i * 0.62;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.085, start + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, start + 1.45);

      osc.connect(g);
      g.connect(bus);
      osc.start(start);
      osc.stop(start + 1.5);
      tracked.push(osc, g);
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
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = deploy ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(deploy ? 560 : 840, t);
    osc.frequency.exponentialRampToValueAtTime(deploy ? 1120 : 460, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.13, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  /** Sizzling thermal alarm when Scout Beacon melts in LAVA */
  public playBeaconMeltdown(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    for (const f of [740, 520]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(170, t + 0.32);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(420, t + 0.32);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.36);
    }
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, t);
      bp.frequency.exponentialRampToValueAtTime(700, t + 0.28);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.15, t + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, Math.random() * 0.5, 0.32);
    }
  }

  public playUiClick(soft = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(soft ? 540 : 680, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.05);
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
