import { ALL_FOLEY_SFX_IDS, assets, FoleySfxId, MusicTrackId } from '../assets/assetManager';
import type { ElDoradoSettingsV1 } from '../core/settings';
import { EndingKind, ResonanceCode } from '../core/types';

const MUTE_KEY = 'eldorado_audio_muted';
const CHORD_MAP: Record<ResonanceCode, readonly [readonly number[], OscillatorType]> = {
  '▲-04': [[220, 277.18, 329.63], 'triangle'],
  '◆-19': [[293.66, 392, 440], 'triangle'],
  '✦-82': [[523.25, 659.25, 783.99], 'sine'],
  '●-61': [[196, 293.66, 369.99, 440], 'sine'],
};
const SENSOR_SCALES: Record<'sand' | 'water' | 'steam' | 'light', readonly number[]> = {
  light: [587.33, 659.25, 783.99, 880, 1046.5, 1174.66],
  water: [440, 493.88, 587.33, 659.25, 783.99, 880],
  steam: [523.25, 587.33, 698.46, 783.99, 932.33, 1046.5],
  sand: [392, 440, 523.25, 587.33, 659.25, 783.99],
};

export interface VoiceSubtitlePayload {
  id: string;
  speaker: 'ella' | 'radio' | 'echo';
  speakerName: string;
  text: string;
  durationSec: number;
}

interface VoiceMeta {
  priority: number;
  speaker: 'ella' | 'radio' | 'echo';
  speakerName: string;
  durationSec: number;
  transcript: string;
}

const VOICE_CATALOG: Record<string, VoiceMeta> = {
  ending_true: { priority: 0, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 6.87, transcript: '循环终于落幕了。看啊，新的星海正在点亮，这簇篝火永远不会熄灭。' },
  radio_supernova: { priority: 1, speaker: 'radio', speakerName: '飞船无线电', durationSec: 5.02, transcript: '警告！恒星核心正在坍缩，超新星爆发倒计时，立刻寻找掩体！' },
  radio_core: { priority: 2, speaker: 'radio', speakerName: '飞船无线电', durationSec: 4.96, transcript: '检测到星核过载充能，共鸣频率同步完成，请抓紧稳住飞船！' },
  radio_launch: { priority: 2, speaker: 'radio', speakerName: '飞船无线电', durationSec: 4.88, transcript: '黄金乡号点火成功，已脱离重力井，欢迎进入太阳系航道！' },
  echo_statue: { priority: 3, speaker: 'echo', speakerName: '先民回响', durationSec: 5.53, transcript: '睁开双眼吧，旅人……你的记忆已被锚定在循环之中。' },
  echo_hollow: { priority: 3, speaker: 'echo', speakerName: '先民回响', durationSec: 6.78, transcript: '若奇点终将吞噬星桥，愿后来的旅人以四频余晖照亮新世界。' },
  ella_welcome: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 4.29, transcript: '醒啦？烤块棉花糖吧，发射台的飞船已经准备好了。' },
  ella_guide_depth: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 5.3, transcript: '前面的岩壁挡路了？试试按 W 或 S，切进更深的地层绕过去。' },
  ella_guide_beacon: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 5.91, transcript: '暗室太黑看不清吗？往窄缝里投一枚信标，就能照亮里面的机关。' },
  ella_guide_planets: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 4.88, transcript: '升空后去看看沙漏星、冰彗星，还有外环那颗神秘的碎空星吧！' },
  ella_guide_true: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 5.8, transcript: '只要在同一轮循环里集齐三枚星核，我们就能在寒核终结这场循环！' },
  ella_doze: { priority: 4, speaker: 'ella', speakerName: '领航员 艾拉', durationSec: 4.93, transcript: '累了就在篝火边打个盹吧，等风平浪静再出发。' },
};

export interface PlayVoiceOptions {
  interactive?: boolean;
  loopOnce?: boolean;
  cooldownMs?: number;
  showSubtitle?: boolean;
}

interface SteamLoop { src: AudioBufferSourceNode; bp: BiquadFilterNode; gain: GainNode }
interface ThermalLoop { osc: OscillatorNode; lfo: OscillatorNode; lfoGain: GainNode; filter: BiquadFilterNode; gain: GainNode }
interface TensionLoop { oscA: OscillatorNode; oscB: OscillatorNode; filter: BiquadFilterNode; gain: GainNode }

export function createSoundEngine(initialSettings?: Partial<ElDoradoSettingsV1>, onSubtitle?: (sub: VoiceSubtitlePayload | null) => void) {
  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let bgmGain: GainNode | null = null;
  let bgmDuckGain: GainNode | null = null;
  let voiceGain: GainNode | null = null;
  let sfxGain: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;

  let masterVol = initialSettings?.master ?? 0.85;
  let bgmVol = initialSettings?.bgm ?? 0.7;
  let voiceVol = initialSettings?.voice ?? 1.0;
  let sfxVol = initialSettings?.sfx ?? 0.85;
  let muted = typeof initialSettings?.muted === 'boolean'
    ? initialSettings.muted
    : (() => { try { return typeof window !== 'undefined' && window.localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } })();

  let curTrack: MusicTrackId | null = null;
  let desiredTrack: MusicTrackId | null = null;
  let activeBgm: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  let musicSeq = 0;

  let activeVoice: { src: AudioBufferSourceNode; gain: GainNode; priority: number; id: string } | null = null;
  let voiceSeq = 0;
  const playedVoiceInLoop = new Set<string>();
  const lastVoiceTime = new Map<string, number>();

  const foleyBuffers = new Map<FoleySfxId, AudioBuffer>();
  const lastFoleyTime = new Map<FoleySfxId, number>();
  let foleyPrimed = false;

  let steamLoop: SteamLoop | null = null;
  let thermalLoop: ThermalLoop | null = null;
  let tensionLoop: TensionLoop | null = null;
  let endingNodes: AudioNode[] = [];
  let endingGain: GainNode | null = null;

  let unlocked = false;
  let pageHidden = typeof document !== 'undefined' && document.hidden;

  let lastVac = 0, lastSpray = 0, lastMelt = 0, lastBoil = 0, lastChord = 0, lastHover = 0, lastResume = 0;
  let lastHoverCode: ResonanceCode | null = null;
  let steamActive = false, lastThermI = -1, lastTensI = -1, lastThermMs = 0, lastTensMs = 0;

  function applyBusGains(tc = 0.025): void {
    if (!audioCtx || !masterGain || !bgmGain || !voiceGain || !sfxGain) return;
    const now = audioCtx.currentTime;
    try {
      masterGain.gain.setTargetAtTime(muted ? 0 : masterVol * 0.56, now, tc);
      bgmGain.gain.setTargetAtTime(bgmVol, now, tc);
      voiceGain.gain.setTargetAtTime(voiceVol * 1.22, now, tc);
      sfxGain.gain.setTargetAtTime(sfxVol, now, tc);
    } catch { /* ignore */ }
  }

  function primeFoleySfx(ctx: AudioContext): void {
    if (foleyPrimed) return;
    foleyPrimed = true;
    for (const id of ALL_FOLEY_SFX_IDS) {
      void assets.loadSfxBuffer(id, ctx).then((buf) => {
        if (buf) foleyBuffers.set(id, buf);
      });
    }
  }

  const unlockAudio = () => {
    const wasRunning = unlocked && audioCtx?.state === 'running';
    const ctx = ensureContext(true);
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (desiredTrack && (!curTrack || !activeBgm)) setMusicTrack(desiredTrack, 1.2);
      }).catch(() => {});
    } else if (ctx && ctx.state === 'running' && !wasRunning && desiredTrack && (!curTrack || !activeBgm)) {
      setMusicTrack(desiredTrack, 1.2);
    }
    unlocked = true;
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    window.addEventListener('touchstart', unlockAudio, { passive: true });
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      pageHidden = document.hidden;
      if (pageHidden) {
        stopAllContinuous();
        if (audioCtx?.state === 'running') audioCtx.suspend().catch(() => {});
      } else if (!muted && audioCtx?.state === 'suspended' && unlocked) {
        audioCtx.resume().then(() => {
          if (desiredTrack && !activeBgm) setMusicTrack(desiredTrack, 1.2);
        }).catch(() => {});
      }
    });
  }

  function ensureContext(allowWhenMuted = false): AudioContext | null {
    if ((muted && !allowWhenMuted) || pageHidden || typeof window === 'undefined') return null;
    if (!audioCtx) {
      try {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        audioCtx = new Ctor();
        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 6;
        masterGain = audioCtx.createGain(); masterGain.gain.value = muted ? 0 : masterVol * 0.56;
        bgmDuckGain = audioCtx.createGain(); bgmDuckGain.gain.value = 1;
        bgmGain = audioCtx.createGain(); bgmGain.gain.value = bgmVol;
        bgmGain.connect(bgmDuckGain); bgmDuckGain.connect(masterGain);
        voiceGain = audioCtx.createGain(); voiceGain.gain.value = voiceVol * 1.22; voiceGain.connect(masterGain);
        sfxGain = audioCtx.createGain(); sfxGain.gain.value = sfxVol; sfxGain.connect(masterGain);
        masterGain.connect(comp); comp.connect(audioCtx.destination);
        const len = Math.floor(audioCtx.sampleRate * 1.2);
        noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        const d = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        primeFoleySfx(audioCtx);
      } catch { return null; }
    }
    if (audioCtx.state === 'suspended') {
      const now = performance.now();
      if (now - lastResume >= 350) { lastResume = now; audioCtx.resume().catch(() => {}); }
    }
    if (audioCtx.state === 'running') primeFoleySfx(audioCtx);
    return audioCtx.state === 'running' ? audioCtx : null;
  }

  const withCtx = (fn: (ctx: AudioContext, t: number) => void) => {
    const ctx = ensureContext();
    if (ctx && sfxGain) fn(ctx, ctx.currentTime);
  };

  const rampGain = (g: GainNode, target: number, dur: number, exp = false) => {
    if (!audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    try {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
      if (exp) g.gain.exponentialRampToValueAtTime(Math.max(0.0001, target), now + dur);
      else g.gain.linearRampToValueAtTime(target, now + dur);
    } catch { /* ignore */ }
  };

  function fadeAndDispose(gain: GainNode, stoppables: Array<OscillatorNode | AudioBufferSourceNode>, nodes: AudioNode[], fadeDur = 0.07): void {
    const running = audioCtx?.state === 'running';
    const stopAt = running ? audioCtx!.currentTime + fadeDur + 0.015 : undefined;
    if (running) rampGain(gain, 0.0001, fadeDur, true);
    for (const s of stoppables) { try { s.stop(stopAt); } catch { /* */ } }
    const disc = () => { for (const n of nodes) { try { n.disconnect(); } catch { /* */ } } };
    if (running) window.setTimeout(disc, Math.round((fadeDur + 0.05) * 1000)); else disc();
  }

  const mkOsc = (ctx: AudioContext, type: OscillatorType, freq: number, t: number) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); return o;
  };
  const mkFilter = (ctx: AudioContext, type: BiquadFilterType, freq: number, q: number, t: number) => {
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (q > 0) f.Q.value = q; return f;
  };
  const envGain = (ctx: AudioContext, t: number, peak: number, att: number, dur: number, dest: AudioNode = sfxGain!) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(peak, t + att);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    g.connect(dest);
    return g;
  };
  const playTone = (ctx: AudioContext, type: OscillatorType, f0: number, f1: number | null, peak: number, att: number, dur: number, t: number, dest: AudioNode = sfxGain!) => {
    const osc = mkOsc(ctx, type, f0, t);
    if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.85);
    osc.connect(envGain(ctx, t, peak, att, dur, dest));
    osc.start(t); osc.stop(t + dur + 0.03);
  };
  const playNoise = (freq: number, q: number, peak: number, att: number, dur: number, type: BiquadFilterType = 'bandpass') => {
    withCtx((ctx, t) => {
      if (!noiseBuffer) return;
      const src = ctx.createBufferSource(); src.buffer = noiseBuffer;
      const f = mkFilter(ctx, type, freq, q, t);
      src.connect(f); f.connect(envGain(ctx, t, peak, att, dur));
      src.start(t, Math.random() * 0.7, dur + 0.015);
    });
  };
  const playSweep = (specs: readonly (readonly [OscillatorType, number, number | null, number, number, number, number])[], noise?: readonly [number, number, number, number, number]) => {
    withCtx((ctx, t) => {
      for (const [tp, f0, f1, pk, att, dur, dt] of specs) playTone(ctx, tp, f0, f1, pk, att, dur, t + dt);
    });
    if (noise) playNoise(noise[0], noise[1], noise[2], noise[3], noise[4]);
  };

  function playFoleySfx(id: FoleySfxId, gainVal = 0.72, rate = 1, cooldownMs = 140, fallback?: () => void): boolean {
    if (muted || pageHidden || sfxVol <= 0.001) return false;
    const nowMs = performance.now();
    const prevMs = lastFoleyTime.get(id) ?? -99999;
    if (nowMs - prevMs < cooldownMs) return false;
    lastFoleyTime.set(id, nowMs);

    const ctx = ensureContext();
    if (!ctx || !sfxGain) return false;
    const buf = foleyBuffers.get(id);
    if (!buf) {
      void assets.loadSfxBuffer(id, ctx).then((b) => { if (b) foleyBuffers.set(id, b); });
      if (fallback) fallback();
      return false;
    }
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, t);
    src.connect(g);
    g.connect(sfxGain);
    src.onended = () => { try { src.disconnect(); g.disconnect(); } catch { /* */ } };
    src.start(t);
    return true;
  }

  function disposeSteamLoop(): void {
    steamActive = false;
    const l = steamLoop; if (!l) return; steamLoop = null;
    fadeAndDispose(l.gain, [l.src], [l.src, l.bp, l.gain]);
  }
  function disposeThermalLoop(): void {
    lastThermI = -1; lastThermMs = 0;
    const l = thermalLoop; if (!l) return; thermalLoop = null;
    fadeAndDispose(l.gain, [l.osc, l.lfo], [l.osc, l.lfo, l.lfoGain, l.filter, l.gain]);
  }
  function disposeTensionLoop(): void {
    lastTensI = -1; lastTensMs = 0;
    const l = tensionLoop; if (!l) return; tensionLoop = null;
    fadeAndDispose(l.gain, [l.oscA, l.oscB], [l.oscA, l.oscB, l.filter, l.gain]);
  }
  function stopBgm(fadeSec = 0.35): void {
    musicSeq++;
    const cur = activeBgm;
    activeBgm = null;
    curTrack = null;
    if (cur) fadeAndDispose(cur.gain, [cur.src], [cur.src, cur.gain], Math.max(0.06, fadeSec));
  }
  function stopVoice(): void {
    voiceSeq++;
    const cur = activeVoice;
    activeVoice = null;
    if (cur) fadeAndDispose(cur.gain, [cur.src], [cur.src, cur.gain], 0.06);
    if (bgmDuckGain) rampGain(bgmDuckGain, 1, 0.45);
    onSubtitle?.(null);
  }
  function stopEndingSymphony(): void {
    if (endingGain && audioCtx) { try { endingGain.gain.cancelScheduledValues(audioCtx.currentTime); endingGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.05); } catch { /* */ } }
    for (const n of endingNodes) {
      try { if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') (n as OscillatorNode).stop(); n.disconnect(); } catch { /* */ }
    }
    endingNodes = []; endingGain = null;
  }
  function stopAllContinuous(): void {
    disposeSteamLoop(); disposeThermalLoop(); disposeTensionLoop(); stopEndingSymphony(); stopBgm(0.25); stopVoice();
  }

  function applySettings(s: Pick<ElDoradoSettingsV1, 'master' | 'bgm' | 'voice' | 'sfx' | 'muted'>): void {
    const wasMuted = muted;
    masterVol = Math.max(0, Math.min(1, s.master));
    bgmVol = Math.max(0, Math.min(1, s.bgm));
    voiceVol = Math.max(0, Math.min(1, s.voice));
    sfxVol = Math.max(0, Math.min(1, s.sfx));
    muted = Boolean(s.muted);
    try { window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* */ }
    applyBusGains(0.02);
    if (muted && !wasMuted) {
      stopAllContinuous();
    } else if (!muted && wasMuted) {
      ensureContext();
      if (desiredTrack) { const tr = desiredTrack; curTrack = null; setMusicTrack(tr, 1.2); }
    }
  }

  function setMuted(nextMuted: boolean): boolean {
    if (muted === nextMuted) return muted;
    muted = nextMuted;
    try { window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* */ }
    applyBusGains(0.02);
    if (muted) stopAllContinuous();
    else {
      ensureContext();
      playUiClick(true);
      if (desiredTrack) { const tr = desiredTrack; curTrack = null; setMusicTrack(tr, 1.2); }
    }
    return muted;
  }

  function toggleMute(): boolean {
    return setMuted(!muted);
  }

  function setSteamUpdraftActive(active: boolean): void {
    if (muted || pageHidden || !active) { disposeSteamLoop(); return; }
    withCtx((ctx, t) => {
      if (!noiseBuffer) return;
      if (!steamLoop) {
        const src = ctx.createBufferSource(); src.buffer = noiseBuffer; src.loop = true;
        const bp = mkFilter(ctx, 'bandpass', 540, 1.8, t);
        const gain = ctx.createGain(); gain.gain.setValueAtTime(0.0001, t);
        src.connect(bp); bp.connect(gain); gain.connect(sfxGain!); src.start();
        steamLoop = { src, bp, gain }; steamActive = false;
      }
      if (!steamActive) { steamActive = true; steamLoop.gain.gain.setTargetAtTime(0.18, t, 0.07); }
    });
  }

  function setCometThermalAmbient(intensity: number): void {
    const c = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    if (muted || pageHidden || c <= 0.02) { disposeThermalLoop(); return; }
    withCtx((ctx, t) => {
      if (!thermalLoop) {
        const osc = mkOsc(ctx, 'triangle', 58, t), filter = mkFilter(ctx, 'lowpass', 190, 1.6, t);
        const gain = ctx.createGain(); gain.gain.setValueAtTime(0.0001, t);
        const lfo = mkOsc(ctx, 'sine', 1.2, t), lfoGain = ctx.createGain(); lfoGain.gain.setValueAtTime(18, t);
        lfo.connect(lfoGain); lfoGain.connect(filter.frequency);
        osc.connect(filter); filter.connect(gain); gain.connect(sfxGain!);
        osc.start(t); lfo.start(t);
        thermalLoop = { osc, lfo, lfoGain, filter, gain }; lastThermI = -1;
      }
      const now = performance.now();
      if (lastThermI >= 0 && (now - lastThermMs < 60 || Math.abs(c - lastThermI) < 0.02)) return;
      lastThermI = c; lastThermMs = now;
      thermalLoop.osc.frequency.setTargetAtTime(56 + c * 16, t, 0.15);
      thermalLoop.filter.frequency.setTargetAtTime(170 + c * 190, t, 0.15);
      thermalLoop.lfo.frequency.setTargetAtTime(1 + c * 1.4, t, 0.2);
      thermalLoop.gain.gain.setTargetAtTime(0.015 + c * 0.075, t, 0.16);
    });
  }

  function setLoopTensionPad(intensity: number): void {
    const c = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0;
    if (muted || pageHidden || c <= 0.01) { disposeTensionLoop(); return; }
    withCtx((ctx, t) => {
      if (!tensionLoop) {
        const oscA = mkOsc(ctx, 'sine', 146.83, t), oscB = mkOsc(ctx, 'triangle', 155.56, t);
        const filter = mkFilter(ctx, 'lowpass', 240, 1.2, t);
        const gain = ctx.createGain(); gain.gain.setValueAtTime(0.0001, t);
        oscA.connect(filter); oscB.connect(filter); filter.connect(gain); gain.connect(sfxGain!);
        oscA.start(t); oscB.start(t);
        tensionLoop = { oscA, oscB, filter, gain }; lastTensI = -1;
      }
      const now = performance.now();
      if (lastTensI >= 0 && (now - lastTensMs < 60 || Math.abs(c - lastTensI) < 0.02)) return;
      lastTensI = c; lastTensMs = now;
      tensionLoop.oscB.frequency.setTargetAtTime(155.56 + c * 19.05, t, 0.25);
      tensionLoop.filter.frequency.setTargetAtTime(240 + c * 680, t, 0.25);
      tensionLoop.gain.gain.setTargetAtTime(0.012 + c * 0.075, t, 0.22);
    });
  }

  function playFrequencyChord(code: ResonanceCode, isHover = false): void {
    const now = performance.now();
    if (isHover) {
      if (now - lastHover < 280 || (code === lastHoverCode && now - lastHover < 550)) return;
      lastHover = now; lastHoverCode = code;
    } else {
      if (now - lastChord < 110) return;
      lastChord = now;
    }
    withCtx((ctx, t0) => {
      const [notes, wave] = CHORD_MAP[code];
      const peak = isHover ? 0.075 : 0.13, dur = isHover ? 0.36 : 0.62, step = isHover ? 0.032 : 0.045;
      notes.forEach((f, i) => playTone(ctx, i >= 2 ? 'sine' : wave, f, null, peak * (1 - i * 0.12), 0.02, dur, t0 + i * step));
    });
  }

  function playEndingSymphony(kind: EndingKind = 'triad'): void {
    stopEndingSymphony();
    withCtx((ctx, now) => {
      const isTrue = kind === 'true', isFour = kind !== 'triad', t0 = now + 0.04;
      const bus = ctx.createGain();
      bus.gain.setValueAtTime(0.001, t0); bus.gain.linearRampToValueAtTime(isFour ? 0.84 : 0.75, t0 + 0.35);
      bus.connect(bgmGain ?? masterGain!); endingGain = bus;
      const tracked: AudioNode[] = [bus];
      const addNote = (tp: OscillatorType, freq: number, pk: number, att: number, dur: number, st: number) => {
        const osc = mkOsc(ctx, tp, freq, st), g = envGain(ctx, st, pk, att, dur, bus);
        osc.connect(g); osc.start(st); osc.stop(st + dur + 0.05); tracked.push(osc, g);
      };
      (isFour ? [261.63, 392, 587.33, 739.99] : [261.63, 392, 587.33]).forEach((f, i) =>
        addNote(i === 3 ? 'sine' : 'triangle', f, i === 3 ? 0.2 : 0.18, 0.08, isTrue ? 1.55 : isFour ? 2.8 : 2.4, t0 + i * (isFour ? 0.34 : 0.42))
      );
      const padStart = t0 + (isTrue ? 2.02 : 1.2);
      const padNotes = isTrue ? [130.81, 196, 261.63, 329.63, 392, 493.88, 587.33] : isFour ? [65.41, 130.81, 196, 246.94, 293.66, 369.99, 493.88] : [130.81, 196, 246.94, 293.66, 329.63, 392];
      const lp = mkFilter(ctx, 'lowpass', 420, 0, padStart);
      lp.frequency.exponentialRampToValueAtTime(isFour ? 2800 : 2200, padStart + 3.2);
      lp.frequency.exponentialRampToValueAtTime(isFour ? 1280 : 980, padStart + 12.3);
      lp.connect(bus); tracked.push(lp);
      padNotes.forEach((f, i) => {
        const osc = mkOsc(ctx, i < 2 ? 'sine' : 'triangle', f, padStart);
        osc.detune.setValueAtTime((i % 2 === 0 ? -4 : 4) * (1 + i * 0.2), padStart);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, padStart);
        g.gain.linearRampToValueAtTime(i < 2 ? 0.14 : 0.075, padStart + 2);
        g.gain.setValueAtTime(i < 2 ? 0.12 : 0.065, padStart + (isFour ? 8.3 : 7.3));
        g.gain.exponentialRampToValueAtTime(0.001, padStart + (isFour ? 14.3 : 12.8));
        osc.connect(g); g.connect(lp); osc.start(padStart); osc.stop(padStart + (isFour ? 14.5 : 13)); tracked.push(osc, g);
      });
      const arpNotes = isTrue
        ? [261.63, 329.63, 392, 493.88, 523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 783.99, 1046.5, 1318.51, 1046.5]
        : isFour
          ? [523.25, 659.25, 739.99, 987.77, 1174.66, 1479.98, 1318.51, 1174.66, 1567.98, 1479.98, 1975.53]
          : [523.25, 659.25, 783.99, 987.77, 1174.66, 1046.5, 987.77, 783.99, 1318.51, 1174.66, 1567.98];
      arpNotes.forEach((f, i) => addNote(isTrue && (i & 1) === 0 ? 'triangle' : 'sine', f, isTrue ? 0.1 : isFour ? 0.095 : 0.085, 0.035, isTrue ? 1.85 : 1.55, t0 + (isTrue ? 2.25 : 2.4) + i * (isTrue ? 0.46 : isFour ? 0.56 : 0.62)));
      endingNodes = tracked;
    });
  }

  function setMusicTrack(track: MusicTrackId, fadeSec = 1.2): void {
    desiredTrack = track;
    if (muted || pageHidden || (curTrack === track && activeBgm)) return;
    const ctx = ensureContext();
    if (!ctx || !bgmGain) return;
    const seq = ++musicSeq;
    void assets.loadMusicBuffer(track, ctx).then((buffer) => {
      if (seq !== musicSeq || !buffer || muted || pageHidden || !audioCtx || audioCtx.state !== 'running' || !bgmGain) return;
      const now = audioCtx.currentTime, prev = activeBgm;
      const fd = Math.max(0.15, fadeSec);
      if (prev) {
        rampGain(prev.gain, 0.0001, fd);
        try { prev.src.stop(now + fd + 0.06); } catch { /* */ }
        window.setTimeout(() => { try { prev.src.disconnect(); prev.gain.disconnect(); } catch { /* */ } }, Math.round((fd + 0.16) * 1000));
      }
      const src = audioCtx.createBufferSource(); src.buffer = buffer; src.loop = true;
      const g = audioCtx.createGain(); g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.68, now + fd);
      src.connect(g); g.connect(bgmGain); src.start(now);
      activeBgm = { src, gain: g }; curTrack = track;
    });
  }

  function playVoice(voiceId: string, opts: PlayVoiceOptions = {}): boolean {
    if (!voiceId || pageHidden) return false;
    const meta = VOICE_CATALOG[voiceId];
    const prio = meta?.priority ?? 4;
    const interactive = Boolean(opts.interactive);
    const loopOnce = opts.loopOnce !== false && !interactive;
    const nowMs = performance.now();

    if (loopOnce && playedVoiceInLoop.has(voiceId)) return false;
    const cd = opts.cooldownMs ?? (interactive ? 1200 : 18000);
    const lastMs = lastVoiceTime.get(voiceId) ?? -999999;
    if (!interactive && nowMs - lastMs < cd) return false;

    if (activeVoice) {
      if (activeVoice.priority === 0 && prio > 0) return false;
      if (prio > activeVoice.priority) return false;
      if (prio === activeVoice.priority && !interactive) return false;
    }

    if (loopOnce) playedVoiceInLoop.add(voiceId);
    lastVoiceTime.set(voiceId, nowMs);

    if (meta && opts.showSubtitle !== false) {
      onSubtitle?.({
        id: voiceId,
        speaker: meta.speaker,
        speakerName: meta.speakerName,
        text: meta.transcript,
        durationSec: meta.durationSec + 0.65,
      });
    }

    if (muted || voiceVol <= 0.001) return true;
    const ctx = ensureContext();
    if (!ctx || !voiceGain || !bgmDuckGain) return true;
    const seq = ++voiceSeq;
    void assets.loadVoiceBuffer(voiceId, ctx).then((buffer) => {
      if (seq !== voiceSeq || !buffer || muted || pageHidden || !audioCtx || audioCtx.state !== 'running' || !voiceGain || !bgmDuckGain) return;
      if (activeVoice) {
        const old = activeVoice; activeVoice = null;
        fadeAndDispose(old.gain, [old.src], [old.src, old.gain], 0.06);
      }
      rampGain(bgmDuckGain, 0.28, 0.16);
      const now = audioCtx.currentTime, src = audioCtx.createBufferSource(); src.buffer = buffer;
      const g = audioCtx.createGain(); g.gain.setValueAtTime(0.0005, now); g.gain.linearRampToValueAtTime(1, now + 0.025);
      src.connect(g); g.connect(voiceGain);
      const entry = { src, gain: g, priority: prio, id: voiceId };
      activeVoice = entry;
      src.onended = () => {
        try { src.disconnect(); g.disconnect(); } catch { /* */ }
        if (activeVoice === entry) {
          activeVoice = null;
          if (bgmDuckGain) rampGain(bgmDuckGain, 1, 0.55);
        }
      };
      src.start(now);
    });
    return true;
  }

  function resetLoopVoices(): void {
    playedVoiceInLoop.clear();
  }

  const playUiClick = (soft = false) => withCtx((ctx, t) => playTone(ctx, 'sine', soft ? 540 : 680, 420, 0.08, 0.003, 0.045, t));

  return {
    get isMuted() { return muted; },
    get activeContinuousCount() { return (steamLoop ? 1 : 0) + (thermalLoop ? 1 : 0) + (tensionLoop ? 1 : 0); },
    unlockAudio,
    applySettings,
    setMuted,
    toggleMute,
    stopAllContinuous,
    stopMusic: (fadeSec = 0.45) => { desiredTrack = null; stopBgm(fadeSec); },
    stopVoice,
    resetLoopVoices,
    playSandVacuum() { const n = performance.now(); if (n - lastVac >= 58) { lastVac = n; playNoise(1900 + Math.random() * 900, 2.4, 0.14, 0.012, 0.065); } },
    playSandSpray() { const n = performance.now(); if (n - lastSpray >= 62) { lastSpray = n; playNoise(850 + Math.random() * 350, 1.6, 0.15, 0.01, 0.07); } },
    playIceMelt() {
      const n = performance.now(); if (n - lastMelt < 85) return; lastMelt = n;
      playNoise(3400, 0, 0.11, 0.015, 0.09, 'highpass');
      withCtx((ctx, t) => playTone(ctx, 'sine', 1600 + Math.random() * 500, 980, 0.04, 0.004, 0.075, t));
    },
    playSteamBoil() { const n = performance.now(); if (n - lastBoil >= 130) { lastBoil = n; playNoise(1350 + Math.random() * 500, 1.1, 0.16, 0.03, 0.22); } },
    setSteamUpdraftActive,
    setCometThermalAmbient,
    setLoopTensionPad,
    playFrequencyChord,
    playWhiteHoleWarp: () => playSweep([['sine', 165, 58, 0.24, 0.03, 0.38, 0], ['triangle', 196, 784, 0.14, 0.06, 0.72, 0.06], ['sine', 293.66, 1174.66, 0.12, 0.08, 0.78, 0.14]], [1200, 1.4, 0.14, 0.06, 0.55]),
    playCoreTransit: () => playSweep([['sine', 130.81, 65.41, 0.22, 0.03, 0.28, 0], ['triangle', 196, 392, 0.14, 0.05, 0.42, 0.08], ['sine', 293.66, 587.33, 0.11, 0.06, 0.44, 0.14]], [680, 1.3, 0.12, 0.04, 0.38]),
    playCoreOvercharge: () => playSweep([['sine', 92.5, 185, 0.2, 0.04, 0.46, 0], ['triangle', 277.18, 554.37, 0.13, 0.05, 0.42, 0.06], ['sine', 554.37, 830.61, 0.1, 0.04, 0.38, 0.12]], [1600, 2.2, 0.09, 0.03, 0.28]),
    playOverchargeTick(remSec: number) {
      withCtx((ctx, t) => {
        if (remSec > 5) { playTone(ctx, 'sine', 330, 440, 0.055, 0.008, 0.07, t); return; }
        const half = (Math.round(remSec * 2) & 1) === 1, u = Math.max(0, Math.min(1, (5 - remSec) / 5));
        playTone(ctx, 'sine', 140, 96, 0.085 + u * 0.03, 0.01, 0.11, t);
        playTone(ctx, 'triangle', half ? 880 : 660 + u * 110, null, 0.05 + u * 0.02, 0.006, 0.065, t + 0.02);
      });
    },
    playOverchargeFade: () => playSweep([['sine', 420, 110, 0.13, 0.015, 0.28, 0], ['triangle', 260, 82, 0.08, 0.02, 0.26, 0.02]]),
    playCoreSealBreak: () => {
      playFoleySfx('sfx_seal_unlock', 0.85, 1, 280, () => {
        playSweep([['sine', 130.81, 261.63, 0.22, 0.03, 0.56, 0], ['triangle', 329.63, 493.88, 0.14, 0.04, 0.54, 0.04], ['sine', 523.25, 783.99, 0.13, 0.04, 0.58, 0.1]], [2200, 1.8, 0.16, 0.015, 0.24]);
      });
    },
    playSpaceOverclock: () => playSweep([['triangle', 164.81, 523.25, 0.16, 0.03, 0.48, 0], ['sine', 329.63, 659.25, 0.12, 0.05, 0.44, 0.06]], [1400, 1.1, 0.13, 0.03, 0.36]),
    playUpgradeUnlock: () => {
      playFoleySfx('sfx_item_pickup', 0.8, 1, 200);
      withCtx((ctx, t) => [329.63, 440, 554.37, 659.25, 880].forEach((f, i) => playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', f, null, 0.14, 0.018, 0.55, t + i * 0.075)));
    },
    playThermalBoostPickup: () => {
      playFoleySfx('sfx_item_pickup', 0.78, 1.06, 180, () => {
        playSweep([['triangle', 523.25, null, 0.14, 0.008, 0.18, 0], ['sine', 659.25, null, 0.14, 0.008, 0.2, 0.055], ['sine', 987.77, null, 0.15, 0.008, 0.26, 0.11]], [920, 1.5, 0.11, 0.015, 0.1]);
      });
    },
    playItemPickup: () => {
      playFoleySfx('sfx_item_pickup', 0.78, 0.98 + Math.random() * 0.06, 180, () => {
        withCtx((ctx, t) => [523.25, 659.25, 880].forEach((f, i) => playTone(ctx, 'sine', f, null, 0.14, 0.01, 0.32, t + i * 0.06)));
      });
    },
    playGoldenResonance: () => {
      playFoleySfx('sfx_seal_unlock', 0.88, 1.04, 300);
      withCtx((ctx, t) => [261.63, 329.63, 392, 493.88, 587.33, 783.99].forEach((f, i) => playTone(ctx, i < 2 ? 'triangle' : 'sine', f, null, 0.15 - i * 0.012, 0.02, 0.85, t + i * 0.065)));
    },
    playSensorProgress(ratio: number, kind: 'sand' | 'water' | 'steam' | 'light' = 'sand') {
      withCtx((ctx, t) => {
        const sc = SENSOR_SCALES[kind], freq = sc[Math.min(sc.length - 1, Math.max(0, Math.floor(ratio * 5)))];
        playTone(ctx, kind === 'sand' ? 'triangle' : 'sine', kind === 'water' ? freq * 0.92 : freq, kind === 'water' ? freq * 1.08 : null, kind === 'steam' ? 0.13 : kind === 'light' ? 0.14 : 0.16, 0.015, kind === 'light' ? 0.28 : 0.24, t);
        if (kind === 'light') playTone(ctx, 'triangle', freq * 1.5, null, 0.055, 0.012, 0.22, t + 0.02);
        else if (kind === 'steam') playNoise(1400 + ratio * 900, 2.6, 0.06, 0.02, 0.16);
      });
    },
    playGateToggle(open: boolean) {
      if (open) playFoleySfx('sfx_seal_unlock', 0.58, 1.08, 320);
      withCtx((ctx, t) => {
        const b = open ? [130.81, 196, 261.63] : [220, 164.81, 110], e = open ? [196, 293.66, 392] : [130.81, 98, 73.42];
        for (let i = 0; i < 3; i++) playTone(ctx, i === 0 ? 'sine' : 'triangle', b[i], e[i], i === 0 ? 0.18 : 0.1, 0.06, 0.54, t);
      });
    },
    playClueChime(isFreq = false) {
      withCtx((ctx, t) => (isFreq ? [523.25, 659.25, 783.99, 987.77, 1174.66] : [440, 554.37, 659.25, 880]).forEach((f, i) =>
        playTone(ctx, i % 2 === 0 ? 'triangle' : 'sine', f, null, isFreq ? 0.19 : 0.14, 0.018, isFreq ? 0.65 : 0.42, t + i * 0.085)
      ));
    },
    playSupernovaPulse(rem: number) {
      withCtx((ctx, t) => {
        const u = Math.max(0, Math.min(1, (30 - rem) / 30));
        playTone(ctx, 'sine', 78 + u * 32, 52, 0.14 + u * 0.12, 0.03, 0.42, t);
        if (rem <= 12) playTone(ctx, 'triangle', rem <= 5 ? 880 : 659.25, null, 0.08, 0.015, 0.25, t);
      });
    },
    playSupernovaBoom() {
      withCtx((ctx, t) => {
        if (!noiseBuffer) return;
        playTone(ctx, 'sine', 115, 28, 0.42, 0.08, 1.9, t);
        const src = ctx.createBufferSource(); src.buffer = noiseBuffer; src.loop = true;
        const lp = mkFilter(ctx, 'lowpass', 950, 0, t); lp.frequency.exponentialRampToValueAtTime(180, t + 1.8);
        src.connect(lp); lp.connect(envGain(ctx, t, 0.32, 0.14, 1.9)); src.start(t); src.stop(t + 1.95);
      });
    },
    playErrorBuzz() {
      withCtx((ctx, t) => {
        for (const f of [175, 162]) { const lp = mkFilter(ctx, 'lowpass', 640, 0, t); lp.connect(sfxGain!); playTone(ctx, 'sawtooth', f, f * 0.78, 0.11, 0.02, 0.26, t, lp); }
      });
    },
    playEndingSymphony,
    stopEndingSymphony,
    playBeaconChirp: (deploy: boolean) => withCtx((ctx, t) => playTone(ctx, deploy ? 'triangle' : 'sine', deploy ? 560 : 840, deploy ? 1120 : 460, 0.13, 0.012, 0.1, t)),
    playBeaconMeltdown() {
      withCtx((ctx, t) => {
        for (const f of [740, 520]) {
          const lp = mkFilter(ctx, 'lowpass', 1600, 0, t); lp.frequency.exponentialRampToValueAtTime(420, t + 0.32); lp.connect(sfxGain!);
          playTone(ctx, 'sawtooth', f, 170, 0.12, 0.015, 0.34, t, lp);
        }
      });
      playNoise(1600, 1.4, 0.15, 0.02, 0.3);
    },
    setMusicTrack,
    playVoice,
    playFootstep(surface: 'earth' | 'crystal') {
      const id: FoleySfxId = surface === 'crystal' ? 'sfx_footstep_crystal' : 'sfx_footstep_earth';
      const rate = 0.92 + Math.random() * 0.16;
      playFoleySfx(id, 0.34, rate, 210, () => {
        playNoise(surface === 'crystal' ? 1400 : 320, 1.5, 0.055, 0.005, 0.045);
      });
    },
    playJetpackIgnite() {
      playFoleySfx('sfx_jetpack_ignite', 0.56, 0.96 + Math.random() * 0.08, 240, () => {
        playNoise(620, 1.4, 0.09, 0.01, 0.12);
      });
    },
    playSliceStep(dir: 'in' | 'out' | 'blocked') {
      if (dir === 'blocked') {
        playFoleySfx('sfx_slice_blocked', 0.65, 0.96 + Math.random() * 0.08, 260, () => {
          withCtx((ctx, t) => playTone(ctx, 'triangle', 155, 92, 0.09, 0.005, 0.08, t));
        });
      } else {
        const id: FoleySfxId = dir === 'in' ? 'sfx_slice_in' : 'sfx_slice_out';
        playFoleySfx(id, 0.72, dir === 'in' ? 1.02 : 0.96, 170, () => {
          withCtx((ctx, t) => playTone(ctx, 'sine', dir === 'in' ? 320 : 420, dir === 'in' ? 480 : 300, 0.075, 0.005, 0.07, t));
        });
      }
    },
    playUiClick,
  };
}
export type SoundEngine = ReturnType<typeof createSoundEngine>;
