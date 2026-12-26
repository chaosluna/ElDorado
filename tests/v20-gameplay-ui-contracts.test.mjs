import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const PUBLIC_ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'manifest.json');
const SPRITES_DIR = path.join(PUBLIC_ASSETS_DIR, 'sprites');

// ============================================================================
// Dynamic Source Probe (Zero third-party imports; auto-detects merged Phase 2A-2D src/)
// ============================================================================
const PHASE2_PROBE_CANDIDATES = Object.freeze({
  depthSlice: [
    'src/planet/depthSlice.ts',
    'src/planet/sliceManager.ts',
    'src/planet/sliceWorld.ts',
    'src/planet/multiSlice.ts',
    'src/core/depthSlice.ts',
  ],
  voiceAudio: [
    'src/audio/voiceChannel.ts',
    'src/audio/voiceManager.ts',
    'src/audio/audioMixer.ts',
    'src/audio/bgmMixer.ts',
    'src/audio/musicManager.ts',
    'src/audio/ostManager.ts',
  ],
  touchLayout: [
    'src/ui/touchControls.ts',
    'src/ui/hud.ts',
    'src/input/inputManager.ts',
  ],
});

/**
 * Pure-Node source probe: detects whether Phase 2A/2B/2C/2D modules have landed
 * in `src/` and inspects exported symbol signatures without requiring any bundler.
 */
export function probePhase2SrcExports(rootDir = ROOT) {
  const findExportedSymbols = (relPaths) => {
    const hits = [];
    for (const rel of relPaths) {
      const full = path.join(rootDir, rel);
      if (!fs.existsSync(full)) continue;
      const text = fs.readFileSync(full, 'utf8');
      const symbols = [];
      for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function|const|class|let)\s+([A-Za-z_$][\w$]*)/g)) {
        symbols.push(m[1]);
      }
      hits.push({ relPath: rel, symbols });
    }
    return hits;
  };

  return {
    depthSlice: findExportedSymbols(PHASE2_PROBE_CANDIDATES.depthSlice),
    voiceAudio: findExportedSymbols(PHASE2_PROBE_CANDIDATES.voiceAudio),
    touchLayout: findExportedSymbols(PHASE2_PROBE_CANDIDATES.touchLayout),
  };
}

// ============================================================================
// 1. 2.5D Z-Axis Multi-Slice State Machine & Render-Depth Contract Model
//    Strictly aligned with docs/v2.0-phase2b-2c-blueprint.md (§1.1, §1.4, §3.3)
//    & docs/v2.0-dimension-overhaul.md (§1.1, §1.3, §1.4)
// ============================================================================
export const Z_SLICE_MIN = 0;
export const Z_SLICE_MAX = 4;
export const Z_SLICE_MAIN = 2;
export const Z_WALK_SPEED_SPS = 1.45; // slices/sec
export const Z_BLOCKED_PROBE_LIMIT = 0.22; // elastic probe offset when blocked
export const Z_SPRING_K = 18; // rebound spring constant back to activeZ
export const Z_SWITCH_COOLDOWN_MS = 220;
export const Z_DT_MAX_SEC = 0.05;
export const Z_STEP_UP_MAX_PX = 4;
export const Z_FOREGROUND_FADE_RADIUS_PX = 56;

export function clampSliceZ(z) {
  if (typeof z !== 'number' || !Number.isFinite(z)) return Z_SLICE_MAIN;
  if (z < Z_SLICE_MIN) return Z_SLICE_MIN;
  if (z > Z_SLICE_MAX) return Z_SLICE_MAX;
  return z;
}

export function resolveActiveSlice(z) {
  return Math.round(clampSliceZ(z));
}

/**
 * Pure bitmap collision grid (5 slices) for deterministic anti-clipping verification.
 */
export function createSliceCollisionField(width, height, sliceCount = Z_SLICE_MAX + 1) {
  const grids = Array.from({ length: sliceCount }, () => new Uint8Array(width * height));

  const setSolidRect = (sliceZ, x0, y0, w, h, solid = 1) => {
    const g = grids[sliceZ];
    assert.ok(g, `Invalid sliceZ ${sliceZ}`);
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
        g[y * width + x] = solid ? 1 : 0;
      }
    }
  };

  const isSolid = (sliceZ, px, py) => {
    const g = grids[sliceZ];
    if (!g) return true;
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || x >= width || y < 0 || y >= height) return true;
    return g[y * width + x] !== 0;
  };

  const hasOverlap = (sliceZ, body) => {
    const x0 = Math.floor(body.x);
    const x1 = Math.ceil(body.x + body.w) - 1;
    const y0 = Math.floor(body.y);
    const y1 = Math.ceil(body.y + body.h) - 1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (isSolid(sliceZ, x, y)) return true;
      }
    }
    return false;
  };

  const testClearance = (sliceZ, body, stepUpTolerancePx = 0) => {
    if (!hasOverlap(sliceZ, body)) {
      return { clear: true, adjustedY: body.y, steppedUpPx: 0 };
    }
    for (let lift = 1; lift <= stepUpTolerancePx; lift++) {
      if (!hasOverlap(sliceZ, { ...body, y: body.y - lift })) {
        return { clear: true, adjustedY: body.y - lift, steppedUpPx: lift };
      }
    }
    return { clear: false, adjustedY: body.y, steppedUpPx: 0 };
  };

  return { width, height, grids, setSolidRect, isSolid, hasOverlap, testClearance };
}

/**
 * Pure 2.5D Z-axis slice state machine supporting discrete W/S switching
 * (with edge-trigger debounce + cooldown + solid rollback) and continuous Z walking
 * (with ±0.22 wall probe + spring rebound + touch stick triple anti-misoperation gate).
 */
export function createZSliceStateMachine({
  initialZ = Z_SLICE_MAIN,
  cooldownMs = Z_SWITCH_COOLDOWN_MS,
  walkSpeed = Z_WALK_SPEED_SPS,
  collisionField = null,
} = {}) {
  const init = clampSliceZ(initialZ);
  let z = init;
  let activeZ = resolveActiveSlice(init);
  let cooldownRemainingMs = 0;
  let lastKeyDir = 0;
  let touchDwellMs = 0;
  let touchDwellDir = 0;

  function checkTarget(targetSlice, body, airborne) {
    if (!collisionField) return { clear: true, adjustedY: body.y, steppedUpPx: 0 };
    return collisionField.testClearance(targetSlice, body, airborne ? Z_STEP_UP_MAX_PX : 0);
  }

  function stepDiscrete(inputDir, dtMs, body, { airborne = false } = {}) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    cooldownRemainingMs = Math.max(0, cooldownRemainingMs - dt);
    const dir = inputDir > 0 ? 1 : inputDir < 0 ? -1 : 0;

    if (dir === 0) {
      lastKeyDir = 0;
      return { switched: false, reason: 'neutral', activeZ, z, x: body.x, y: body.y };
    }
    if (dir === lastKeyDir) {
      return { switched: false, reason: 'debounced_hold', activeZ, z, x: body.x, y: body.y };
    }
    if (cooldownRemainingMs > 0) {
      return { switched: false, reason: 'cooldown_active', activeZ, z, x: body.x, y: body.y };
    }

    const targetSlice = clampSliceZ(activeZ + dir);
    if (targetSlice === activeZ) {
      lastKeyDir = dir;
      return { switched: false, reason: 'boundary_clamped', activeZ, z, x: body.x, y: body.y };
    }

    const clearance = checkTarget(targetSlice, body, airborne);
    if (!clearance.clear) {
      // Strict anti-clipping rollback: keep activeZ & player coordinates completely intact
      lastKeyDir = dir;
      z = activeZ;
      return {
        switched: false,
        reason: 'blocked_rollback',
        activeZ,
        z,
        x: body.x,
        y: body.y,
        blockedTargetZ: targetSlice,
      };
    }

    activeZ = targetSlice;
    z = targetSlice;
    cooldownRemainingMs = cooldownMs;
    lastKeyDir = dir;
    return {
      switched: true,
      reason: 'switched',
      activeZ,
      z,
      x: body.x,
      y: clearance.adjustedY,
      steppedUpPx: clearance.steppedUpPx,
    };
  }

  function stepContinuous(inputDir, dtSec, body, { airborne = false } = {}) {
    const dt = Math.max(0, Math.min(Z_DT_MAX_SEC, Number.isFinite(dtSec) ? dtSec : 0));
    const dir = inputDir > 0 ? 1 : inputDir < 0 ? -1 : 0;

    if (dir === 0) {
      // Elastic spring rebound back to activeZ when input released
      const offset = z - activeZ;
      if (Math.abs(offset) > 1e-6) {
        const decay = Math.exp(-Z_SPRING_K * dt);
        z = activeZ + offset * decay;
        if (Math.abs(z - activeZ) < 1e-4) z = activeZ;
      }
      return { activeZ, z, blocked: false, x: body.x, y: body.y };
    }

    const targetSlice = clampSliceZ(activeZ + dir);
    if (targetSlice === activeZ) {
      z = activeZ;
      return { activeZ, z, blocked: false, x: body.x, y: body.y };
    }

    const clearance = checkTarget(targetSlice, body, airborne);
    const nextZ = clampSliceZ(z + dir * walkSpeed * dt);

    if (!clearance.clear) {
      const probeLimit = clampSliceZ(activeZ + dir * Z_BLOCKED_PROBE_LIMIT);
      z = dir > 0 ? Math.min(nextZ, probeLimit) : Math.max(nextZ, probeLimit);
      return { activeZ, z, blocked: true, x: body.x, y: body.y };
    }

    z = nextZ;
    let outY = body.y;
    if ((z - activeZ) * dir >= 0.5) {
      activeZ = resolveActiveSlice(z);
      outY = clearance.adjustedY;
    }
    return { activeZ, z, blocked: false, x: body.x, y: outY };
  }

  /**
   * Blueprint §3.3 Mobile Left-Stick 2.5D Triple Anti-Misoperation Gate:
   * 1) |ny| > 0.42
   * 2) |ny| > |nx| * 1.15
   * 3) Dwell >= 70ms before emitting +1 (ny < -0.42) or -1 (ny > 0.42)
   */
  function evaluateTouchStickZIntent(nx, ny, dtMs) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    const absX = Math.abs(Number.isFinite(nx) ? nx : 0);
    const absY = Math.abs(Number.isFinite(ny) ? ny : 0);
    const passesCone = absY > 0.42 && absY > absX * 1.15;
    if (!passesCone) {
      touchDwellMs = 0;
      touchDwellDir = 0;
      return { zDir: 0, dwellMs: 0, gated: true };
    }
    const dir = ny < 0 ? +1 : -1;
    if (dir !== touchDwellDir) {
      touchDwellDir = dir;
      touchDwellMs = dt;
    } else {
      touchDwellMs += dt;
    }
    if (touchDwellMs < 70) {
      return { zDir: 0, dwellMs: touchDwellMs, gated: true };
    }
    return { zDir: dir, dwellMs: touchDwellMs, gated: false };
  }

  return {
    stepDiscrete,
    stepContinuous,
    evaluateTouchStickZIntent,
    getState: () => ({ z, activeZ, cooldownRemainingMs }),
  };
}

/**
 * Pure 2.5D depth rendering profile per Blueprint §1.4:
 * - Foreground slices (sliceZ < activeZ): scale > 1.0, opacity strictly decreasing
 *   with foreground distance ahead of activeZ, and softly fading to 0.12 within r=56px of player.
 * - Active slice (sliceZ === activeZ): scale 1.0, parallax 1.0, fogMix 0, opacity 1.0.
 * - Background slices (sliceZ > activeZ): scale, parallax, emissiveKeep strictly decreasing
 *   with depth behind activeZ; atmospheric fogMix strictly increasing in [0, 1).
 */
export function computeSliceRenderProfile(sliceZ, activeZ, playerDistPx = Infinity) {
  const sz = clampSliceZ(sliceZ);
  const az = clampSliceZ(activeZ);
  const delta = sz - az; // < 0 foreground, 0 active, > 0 background

  if (delta === 0) {
    return {
      layerRole: 'active',
      deltaZ: 0,
      scale: 1.0,
      parallax: 1.0,
      opacity: 1.0,
      fogMix: 0.0,
      emissiveKeep: 1.0,
    };
  }

  if (delta < 0) {
    const ahead = -delta; // 1..4
    // Exact blueprint §1.4 anchor at ahead=1: scale 1.06, parallax 1.08, base opacity 0.72
    const scale = 1.0 + 0.06 * ahead;
    const parallax = 1.0 + 0.08 * ahead;
    const baseOpacity = Math.max(0.18, 0.72 * Math.pow(0.68, ahead - 1));
    // Soft-circle proximity fade around astronaut (r = 56px -> fades smoothly to 0.12)
    const dist = Math.max(0, Number.isFinite(playerDistPx) ? playerDistPx : Infinity);
    const t = Math.min(1, dist / Z_FOREGROUND_FADE_RADIUS_PX);
    const minProxOpacity = 0.12 * Math.pow(0.85, ahead - 1);
    const opacity = minProxOpacity + (baseOpacity - minProxOpacity) * t;
    return {
      layerRole: 'foreground',
      deltaZ: delta,
      scale,
      parallax,
      opacity,
      fogMix: 0.0,
      emissiveKeep: Math.max(0.05, 0.15 / ahead),
    };
  }

  // Background (delta > 0): exact blueprint §1.4 anchors at +1 (0.94, 0.92, fog 0.32, emissive 0.65)
  // and +2 (0.88, 0.84, fog 0.58, emissive 0.40), continuing strictly monotonically for +3/+4.
  const behind = delta;
  const scale = 1.0 - 0.06 * behind;
  const parallax = 1.0 - 0.08 * behind;
  const fogTable = [0.0, 0.32, 0.58, 0.76, 0.88];
  const emissiveTable = [1.0, 0.65, 0.40, 0.24, 0.14];
  const idx = Math.min(fogTable.length - 1, Math.round(behind));
  const fogMix = fogTable[idx];
  const emissiveKeep = emissiveTable[idx];
  const opacity = 1.0 - fogMix * 0.5;

  return {
    layerRole: 'background',
    deltaZ: delta,
    scale,
    parallax,
    opacity,
    fogMix,
    emissiveKeep,
  };
}

// ============================================================================
// 2. Voice Priority Scheduler, Single-Loop Dedup, BGM Ducking & Volume Controls
//    Strictly aligned with docs/v2.0-phase2b-2c-blueprint.md (§2.2, §2.3, §2.4)
// ============================================================================
export const VOICE_PRIORITY = Object.freeze({
  P0_ENDING: 0,     // ending_true (highest, channel-locking)
  P1_SUPERNOVA: 1,  // radio_supernova
  P2_KEY_RADIO: 2,  // radio_core, radio_launch
  P3_ECHO: 3,       // echo_statue, echo_hollow
  P4_ELLA_GUIDE: 4, // ella_*
});

export const BLUEPRINT_VOICE_CATALOG = Object.freeze({
  ending_true: { priority: VOICE_PRIORITY.P0_ENDING, duckTarget: 0.55, attackMs: 300, holdMs: 400, releaseMs: 900, durationMs: 6870, lockChannel: true },
  radio_supernova: { priority: VOICE_PRIORITY.P1_SUPERNOVA, duckTarget: 0.22, attackMs: 150, holdMs: 300, releaseMs: 600, durationMs: 5020 },
  radio_core: { priority: VOICE_PRIORITY.P2_KEY_RADIO, duckTarget: 0.25, attackMs: 180, holdMs: 250, releaseMs: 550, durationMs: 4960 },
  radio_launch: { priority: VOICE_PRIORITY.P2_KEY_RADIO, duckTarget: 0.28, attackMs: 200, holdMs: 200, releaseMs: 500, durationMs: 4880 },
  echo_statue: { priority: VOICE_PRIORITY.P3_ECHO, duckTarget: 0.20, attackMs: 220, holdMs: 350, releaseMs: 750, durationMs: 5530 },
  echo_hollow: { priority: VOICE_PRIORITY.P3_ECHO, duckTarget: 0.20, attackMs: 220, holdMs: 350, releaseMs: 800, durationMs: 6780 },
  ella_welcome: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.30, attackMs: 250, holdMs: 200, releaseMs: 550, durationMs: 4290 },
  ella_guide_depth: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.30, attackMs: 250, holdMs: 200, releaseMs: 550, durationMs: 5300 },
  ella_guide_beacon: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.30, attackMs: 250, holdMs: 200, releaseMs: 550, durationMs: 5910 },
  ella_guide_planets: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.30, attackMs: 250, holdMs: 200, releaseMs: 550, durationMs: 4880 },
  ella_guide_true: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.28, attackMs: 250, holdMs: 250, releaseMs: 600, durationMs: 5800 },
  ella_doze: { priority: VOICE_PRIORITY.P4_ELLA_GUIDE, duckTarget: 0.32, attackMs: 250, holdMs: 200, releaseMs: 600, durationMs: 4930 },
});

export const DEFAULT_AUDIO_PREFS_V2 = Object.freeze({
  master: 0.85,
  bgm: 0.72,
  voice: 1.0,
  sfx: 0.85,
  quality: 'high',
});

export function sanitizeUnitVolume(value, fallback) {
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function createVoiceAndVolumeScheduler({
  catalog = BLUEPRINT_VOICE_CATALOG,
  initialLoopId = 1,
  initialPrefs = DEFAULT_AUDIO_PREFS_V2,
} = {}) {
  let loopId = initialLoopId;
  let nowMs = 0;
  let currentVoice = null; // { id, priority, startMs, endMs, duckTarget, attackMs, holdMs, releaseMs, lockChannel }
  let playedInLoop = new Set();
  let interruptFadeMs = 60;
  let preemptHistory = [];

  // Ducking envelope state
  let bgmDuckGain = 1.0;
  let holdRemainingMs = 0;
  let lastDuckTarget = 0.3;
  let lastReleaseMs = 550;

  // Volume sliders & mute (blueprint §2.4: eldorado_audio_prefs_v2 + eldorado_audio_muted)
  const prefs = {
    master: sanitizeUnitVolume(initialPrefs.master, DEFAULT_AUDIO_PREFS_V2.master),
    bgm: sanitizeUnitVolume(initialPrefs.bgm, DEFAULT_AUDIO_PREFS_V2.bgm),
    voice: sanitizeUnitVolume(initialPrefs.voice, DEFAULT_AUDIO_PREFS_V2.voice),
    sfx: sanitizeUnitVolume(initialPrefs.sfx, DEFAULT_AUDIO_PREFS_V2.sfx),
    quality: initialPrefs.quality === 'standard' ? 'standard' : 'high',
  };
  let muted = false;

  function trigger(voiceId, opts = {}) {
    const spec = catalog[voiceId];
    if (!spec) {
      return { accepted: false, reason: 'unknown_voice', activeVoiceId: currentVoice?.id ?? null };
    }

    const interactive = Boolean(opts.interactive);
    const dedupeInLoop = opts.dedupeInLoop !== false;

    if (dedupeInLoop && !interactive && playedInLoop.has(voiceId)) {
      return { accepted: false, reason: 'duplicate_in_loop', activeVoiceId: currentVoice?.id ?? null };
    }

    if (currentVoice) {
      // P0 ending_true locks the channel until completion
      if (currentVoice.lockChannel) {
        return { accepted: false, reason: 'channel_locked', activeVoiceId: currentVoice.id };
      }
      // Strictly lower priority (larger number) can never interrupt higher priority
      if (spec.priority > currentVoice.priority) {
        return { accepted: false, reason: 'lower_priority_rejected', activeVoiceId: currentVoice.id };
      }
      // Same priority: passive triggers are dropped; active interactive clicks interrupt
      if (spec.priority === currentVoice.priority && !interactive) {
        return { accepted: false, reason: 'same_priority_passive_dropped', activeVoiceId: currentVoice.id };
      }
      // Preempt active voice with 60ms anti-click fade-out
      preemptHistory.push({
        atMs: nowMs,
        preempted: currentVoice.id,
        by: voiceId,
        fadeOutMs: interruptFadeMs,
      });
    }

    const durationMs =
      typeof opts.durationMs === 'number' && Number.isFinite(opts.durationMs) && opts.durationMs > 0
        ? opts.durationMs
        : spec.durationMs;

    currentVoice = {
      id: voiceId,
      priority: spec.priority,
      startMs: nowMs,
      endMs: nowMs + durationMs,
      duckTarget: sanitizeUnitVolume(spec.duckTarget, 0.3),
      attackMs: Math.max(1, spec.attackMs),
      holdMs: Math.max(0, spec.holdMs),
      releaseMs: Math.max(1, spec.releaseMs),
      lockChannel: Boolean(spec.lockChannel),
    };
    lastDuckTarget = currentVoice.duckTarget;
    lastReleaseMs = currentVoice.releaseMs;
    holdRemainingMs = currentVoice.holdMs;

    if (dedupeInLoop && !interactive) {
      playedInLoop.add(voiceId);
    }

    return { accepted: true, reason: 'playing', activeVoiceId: voiceId, fadeOutPrevMs: preemptHistory.length ? interruptFadeMs : 0 };
  }

  function tick(dtMs) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    const stepEnd = nowMs + dt;

    // Split dt cleanly across active-voice phase -> hold phase -> release phase
    let activePart = 0;
    if (currentVoice) {
      const remainingVoice = Math.max(0, currentVoice.endMs - nowMs);
      activePart = Math.min(dt, remainingVoice);
      if (nowMs + activePart >= currentVoice.endMs) {
        // Voice finished at exact boundary; hold begins right after
        holdRemainingMs = currentVoice.holdMs;
      }
    }

    const afterVoice = dt - activePart;
    const holdPart = currentVoice && activePart < dt
      ? Math.min(afterVoice, holdRemainingMs)
      : !currentVoice
        ? Math.min(afterVoice, holdRemainingMs)
        : 0;
    const releasePart = Math.max(0, afterVoice - holdPart);

    // Advance duck gain through each sub-phase
    if (activePart > 0 && currentVoice) {
      const target = currentVoice.duckTarget;
      const downRate = (1.0 - target) / currentVoice.attackMs;
      if (bgmDuckGain > target) {
        bgmDuckGain = Math.max(target, bgmDuckGain - downRate * activePart);
      } else if (bgmDuckGain < target) {
        const adjustRate = (1.0 - target) / currentVoice.releaseMs;
        bgmDuckGain = Math.min(target, bgmDuckGain + adjustRate * activePart);
      }
    }

    nowMs = stepEnd;
    if (currentVoice && nowMs >= currentVoice.endMs) {
      currentVoice = null;
    }

    if (holdPart > 0) {
      holdRemainingMs = Math.max(0, holdRemainingMs - holdPart);
    }

    if (releasePart > 0 && !currentVoice && holdRemainingMs === 0) {
      const upRate = (1.0 - lastDuckTarget) / lastReleaseMs;
      bgmDuckGain = Math.min(1.0, bgmDuckGain + upRate * releasePart);
    }

    bgmDuckGain = sanitizeUnitVolume(bgmDuckGain, 1.0);
    return getState();
  }

  function resetLoop(nextLoopId = loopId + 1) {
    loopId = nextLoopId;
    playedInLoop.clear();
    currentVoice = null;
    holdRemainingMs = 0;
  }

  function setVolume(channel, value) {
    if (!Object.prototype.hasOwnProperty.call(prefs, channel) || channel === 'quality') {
      throw new RangeError(`Unknown volume channel: ${channel}`);
    }
    prefs[channel] = sanitizeUnitVolume(value, prefs[channel]);
    return prefs[channel];
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    return muted;
  }

  function toggleMute() {
    muted = !muted;
    return muted;
  }

  function getOutputs() {
    if (muted) {
      return { master: 0, bgm: 0, voice: 0, sfx: 0 };
    }
    return {
      master: prefs.master,
      bgm: sanitizeUnitVolume(prefs.master * prefs.bgm * bgmDuckGain, 0),
      voice: sanitizeUnitVolume(prefs.master * prefs.voice, 0),
      sfx: sanitizeUnitVolume(prefs.master * prefs.sfx, 0),
    };
  }

  function serializePrefs() {
    return {
      eldorado_audio_muted: muted ? '1' : '0',
      eldorado_audio_prefs_v2: JSON.stringify({ ...prefs }),
    };
  }

  function getState() {
    return {
      loopId,
      nowMs,
      activeVoiceId: currentVoice?.id ?? null,
      activePriority: currentVoice?.priority ?? null,
      bgmDuckGain,
      holdRemainingMs,
      muted,
      prefs: { ...prefs },
      outputs: getOutputs(),
      playedInLoopCount: playedInLoop.size,
      preemptHistory: [...preemptHistory],
    };
  }

  return {
    trigger,
    tick,
    resetLoop,
    setVolume,
    setMuted,
    toggleMute,
    getOutputs,
    serializePrefs,
    getState,
  };
}

// ============================================================================
// 3. Four-OST Scene State Machine with Debounce Hysteresis & Equal-Power Crossfade
//    Strictly aligned with docs/v2.0-phase2b-2c-blueprint.md (§2.4)
// ============================================================================
export const OST_TRACKS = Object.freeze({
  TITLE: 'bgm_title',
  SURFACE: 'bgm_surface',
  DEPTH: 'bgm_depth',
  SPACE: 'bgm_space',
  SILENT_EVENT: null,
});

export const OST_DEBOUNCE_MS = Object.freeze({
  ENTER_DEPTH_MS: 800,
  RETURN_SURFACE_MS: 1200,
});

export const OST_CROSSFADE_MATRIX_MS = Object.freeze({
  'bgm_title->bgm_surface': 1500,
  'bgm_title->bgm_depth': 1500,
  'bgm_surface->bgm_title': 1000,
  'bgm_surface->bgm_depth': 1200,
  'bgm_surface->bgm_space': 1200,
  'bgm_depth->bgm_title': 1000,
  'bgm_depth->bgm_surface': 1400,
  'bgm_depth->bgm_space': 1100,
  'bgm_space->bgm_title': 1000,
  'bgm_space->bgm_surface': 1200,
  'silent->bgm_title': 1200,
  'silent->bgm_surface': 1200,
});

export function equalPowerCrossfadeGains(progress) {
  const t = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
  if (t <= 0) return { gainOut: 1.0, gainIn: 0.0 };
  if (t >= 1) return { gainOut: 0.0, gainIn: 1.0 };
  const angle = t * Math.PI * 0.5;
  return {
    gainOut: Math.cos(angle),
    gainIn: Math.sin(angle),
  };
}

export function createOstSceneStateMachine({ initialState = 'TITLE' } = {}) {
  let sceneState = initialState;
  let currentTrack = OST_TRACKS[initialState] ?? null;
  let previousTrack = null;
  let fadeDurationMs = 1200;
  let fadeElapsedMs = fadeDurationMs;
  let playStartCount = currentTrack ? 1 : 0;

  let pendingState = null;
  let pendingElapsedMs = 0;

  function resolveCrossfadeDuration(fromTrack, toTrack, eventKind = null) {
    if (toTrack === null) {
      return eventKind === 'ENDING' ? 800 : 350; // Supernova 350ms, Ending 800ms
    }
    if (fromTrack === null && eventKind === 'ENDING_RESUME') {
      return 1400;
    }
    const key = `${fromTrack ?? 'silent'}->${toTrack}`;
    return OST_CROSSFADE_MATRIX_MS[key] ?? 1200;
  }

  function commitTransition(nextState, eventKind = null) {
    pendingState = null;
    pendingElapsedMs = 0;
    const nextTrack = OST_TRACKS[nextState] ?? null;
    sceneState = nextState;

    if (nextTrack === currentTrack) {
      // Idempotent same-track re-entry: never restarts audio buffer
      return { changed: false, sceneState, currentTrack, playStartCount };
    }

    previousTrack = currentTrack;
    currentTrack = nextTrack;
    fadeDurationMs = resolveCrossfadeDuration(previousTrack, currentTrack, eventKind);
    fadeElapsedMs = 0;
    if (nextTrack !== null) {
      playStartCount++;
    }
    return {
      changed: true,
      sceneState,
      previousTrack,
      currentTrack,
      fadeDurationMs,
      playStartCount,
    };
  }

  /**
   * Evaluates game telemetry against Blueprint §2.4 thresholds & debounce timers.
   * input: { mode: 'TITLE'|'PLANET'|'SPACE'|'SUPERNOVA'|'ENDING', depthLayer?: 1..5, z?: 0..4, immediate?: boolean, eventKind?: string }
   */
  function update(input, dtMs = 16) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    const mode = input?.mode ?? 'PLANET';
    let transition = { changed: false, sceneState, currentTrack, playStartCount };

    if (mode === 'TITLE') {
      transition = commitTransition('TITLE');
    } else if (mode === 'SPACE') {
      transition = commitTransition('SPACE');
    } else if (mode === 'SUPERNOVA' || mode === 'ENDING') {
      transition = commitTransition('SILENT_EVENT', mode);
    } else if (mode === 'PLANET') {
      const depthLayer = Number.isFinite(input.depthLayer) ? input.depthLayer : 1;
      const z = Number.isFinite(input.z) ? input.z : Z_SLICE_MAIN;

      if (input.immediate || sceneState === 'TITLE' || sceneState === 'SPACE' || sceneState === 'SILENT_EVENT') {
        const directTarget = depthLayer >= 3 || (depthLayer === 2 && z >= 2.55) ? 'DEPTH' : 'SURFACE';
        transition = commitTransition(directTarget, input.eventKind ?? null);
      } else if (sceneState === 'SURFACE') {
        const wantsDepth = depthLayer >= 3 || (depthLayer === 2 && z >= 2.55);
        if (wantsDepth) {
          if (pendingState !== 'DEPTH') {
            pendingState = 'DEPTH';
            pendingElapsedMs = dt;
          } else {
            pendingElapsedMs += dt;
          }
          if (pendingElapsedMs >= OST_DEBOUNCE_MS.ENTER_DEPTH_MS) {
            transition = commitTransition('DEPTH');
          }
        } else {
          pendingState = null;
          pendingElapsedMs = 0;
        }
      } else if (sceneState === 'DEPTH') {
        const wantsSurface = depthLayer === 1 && z <= 2.3;
        if (wantsSurface) {
          if (pendingState !== 'SURFACE') {
            pendingState = 'SURFACE';
            pendingElapsedMs = dt;
          } else {
            pendingElapsedMs += dt;
          }
          if (pendingElapsedMs >= OST_DEBOUNCE_MS.RETURN_SURFACE_MS) {
            transition = commitTransition('SURFACE');
          }
        } else {
          pendingState = null;
          pendingElapsedMs = 0;
        }
      }
    }

    // Advance equal-power crossfade clock
    if (fadeElapsedMs < fadeDurationMs) {
      fadeElapsedMs = Math.min(fadeDurationMs, fadeElapsedMs + dt);
      if (fadeElapsedMs >= fadeDurationMs) {
        previousTrack = null;
      }
    }

    return { ...transition, state: getState() };
  }

  function getState() {
    const progress = fadeDurationMs > 0 ? Math.min(1, fadeElapsedMs / fadeDurationMs) : 1;
    const { gainOut, gainIn } = equalPowerCrossfadeGains(progress);
    return {
      sceneState,
      currentTrack,
      previousTrack,
      fadeDurationMs,
      fadeElapsedMs,
      crossfadeProgress: progress,
      currentGain: currentTrack ? gainIn : 0,
      previousGain: previousTrack ? gainOut : 0,
      rawGainIn: gainIn,
      rawGainOut: gainOut,
      playStartCount,
      pendingState,
      pendingElapsedMs,
    };
  }

  return { update, getState };
}

// ============================================================================
// 4. PC & Mobile (Landscape / Portrait) Touch Hitbox Geometry Contract
//    Strictly aligned with docs/v2.0-phase2b-2c-blueprint.md (§3.2 & §3.3)
// ============================================================================
export const MIN_TOUCH_TARGET_PX = 44; // Apple HIG & WCAG 2.5.5 minimum
export const MIN_PRIMARY_JUMP_PX = 60; // Blueprint §3.3 primary jump/jetpack spec

export function makeRectControl(id, x, y, w, h, shape = 'rect') {
  return {
    id,
    shape,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    w,
    h,
    cx: x + w * 0.5,
    cy: y + h * 0.5,
    r: shape === 'circle' ? Math.min(w, h) * 0.5 : null,
  };
}

export function rectsOverlap(a, b) {
  return !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
}

export function circlesOverlap(a, b) {
  const dx = a.cx - b.cx;
  const dy = a.cy - b.cy;
  const minDist = a.r + b.r;
  return dx * dx + dy * dy < minDist * minDist - 1e-9;
}

export function isInsideSafeArea(ctrl, viewport, safe = { top: 0, right: 0, bottom: 0, left: 0 }) {
  return (
    ctrl.left >= safe.left - 1e-9 &&
    ctrl.right <= viewport.width - safe.right + 1e-9 &&
    ctrl.top >= safe.top - 1e-9 &&
    ctrl.bottom <= viewport.height - safe.bottom + 1e-9
  );
}

/**
 * Deterministic responsive layout calculator for PC & Mobile (Landscape / Portrait)
 * interactive controls, strictly respecting safe-area insets and WCAG/Apple >=44px hit targets.
 */
export function computeControlsLayout(
  viewport,
  safe = { top: 0, right: 0, bottom: 0, left: 0 },
  { profile = 'auto' } = {}
) {
  const { width, height } = viewport;
  const resolvedProfile =
    profile !== 'auto'
      ? profile
      : width >= 1024 && height >= 600
        ? 'pc'
        : height > width
          ? 'mobile-portrait'
          : 'mobile-landscape';

  const safeLeft = safe.left ?? 0;
  const safeRight = safe.right ?? 0;
  const safeTop = safe.top ?? 0;
  const safeBottom = safe.bottom ?? 0;

  const usableLeft = safeLeft + 12;
  const usableRight = width - safeRight - 12;
  const usableTop = safeTop + 10;
  const usableBottom = height - safeBottom - 12;
  const controls = [];

  if (resolvedProfile === 'pc') {
    // PC HUD quick-action buttons (top-right) + clickable Z-axis depth steppers (right-center)
    // + bottom-left quick interact / beacon / jump-hint controls (all >= 44x44 for hybrid touch laptops)
    const btnSize = 44;
    const gap = 10;
    controls.push(
      makeRectControl('audioSettingsBtn', usableRight - btnSize, usableTop, btnSize, btnSize),
      makeRectControl('logMapBtn', usableRight - btnSize * 2 - gap, usableTop, btnSize, btnSize),
      makeRectControl('loopResetBtn', usableRight - btnSize * 3 - gap * 2, usableTop, btnSize, btnSize)
    );
    const centerY = Math.round((usableTop + usableBottom) * 0.5);
    controls.push(
      makeRectControl('depthInBtn', usableRight - btnSize, centerY - btnSize - 6, btnSize, btnSize),
      makeRectControl('depthOutBtn', usableRight - btnSize, centerY + 6, btnSize, btnSize)
    );
    return { profile: resolvedProfile, controls };
  }

  if (resolvedProfile === 'mobile-landscape') {
    // Blueprint §3.3 Mobile Landscape:
    // - Bottom-left: virtual joystick (112x112) + adjacent vertical W/S depth buttons (46x46 each)
    // - Bottom-right: primary Jump/Jetpack (64x64) + right aim joystick (96x96) + arc of 4 action buttons (>=44x44)
    // - Top-right: Log/Map & Audio/Settings quick buttons (44x44)
    const gap = 10;
    const leftStickSize = Math.min(112, Math.floor((usableBottom - usableTop) * 0.34));
    const depthBtnSize = 46;
    const jumpSize = 64;
    const rightStickSize = Math.min(96, Math.floor((usableBottom - usableTop) * 0.29));
    const actionSize = 44;

    // Left cluster
    const leftStickX = usableLeft;
    const leftStickY = usableBottom - leftStickSize;
    controls.push(makeRectControl('leftJoystick', leftStickX, leftStickY, leftStickSize, leftStickSize, 'circle'));

    const depthX = leftStickX + leftStickSize + gap;
    const depthOutY = usableBottom - depthBtnSize;
    const depthInY = depthOutY - depthBtnSize - gap;
    controls.push(
      makeRectControl('depthInBtn', depthX, depthInY, depthBtnSize, depthBtnSize),
      makeRectControl('depthOutBtn', depthX, depthOutY, depthBtnSize, depthBtnSize)
    );

    // Right cluster
    const jumpX = usableRight - jumpSize;
    const jumpY = usableBottom - jumpSize;
    controls.push(makeRectControl('jumpJetpackBtn', jumpX, jumpY, jumpSize, jumpSize, 'circle'));

    const rightStickX = jumpX - rightStickSize - gap;
    const rightStickY = usableBottom - rightStickSize;
    controls.push(makeRectControl('rightAimJoystick', rightStickX, rightStickY, rightStickSize, rightStickSize, 'circle'));

    // Secondary action buttons neatly stacked above right cluster with guaranteed clearance
    const upperRowY = Math.min(jumpY, rightStickY) - actionSize - gap;
    controls.push(
      makeRectControl('interactBtn', usableRight - actionSize, upperRowY, actionSize, actionSize),
      makeRectControl('gunModeBtn', usableRight - actionSize * 2 - gap, upperRowY, actionSize, actionSize),
      makeRectControl('beaconBtn', usableRight - actionSize * 3 - gap * 2, upperRowY, actionSize, actionSize),
      makeRectControl('dozeBtn', usableRight - actionSize * 4 - gap * 3, upperRowY, actionSize, actionSize)
    );

    // Top-right HUD quick icons
    controls.push(
      makeRectControl('audioSettingsBtn', usableRight - actionSize, usableTop, actionSize, actionSize),
      makeRectControl('logMapBtn', usableRight - actionSize * 2 - gap, usableTop, actionSize, actionSize)
    );

    return { profile: resolvedProfile, controls };
  }

  // Blueprint §3.3 Mobile Portrait (390x844 etc.):
  // - Top bar right: Log/Map & Audio/Settings (44x44)
  // - Bottom touch deck (below unobstructed middle gameplay viewport):
  //   Row 1 (top action bar): gunMode, beacon, doze, interact (each >=44x44)
  //   Row 2 (depth stepper strip): depthIn (W/Z+) & depthOut (S/Z-) (48x44 each)
  //   Row 3 (thumb zone): leftJoystick (100x100) | center jumpJetpackBtn (60x60) | rightAimJoystick (100x100)
  const gap = 8;
  const usableW = usableRight - usableLeft;
  const topBtn = 44;
  controls.push(
    makeRectControl('audioSettingsBtn', usableRight - topBtn, usableTop, topBtn, topBtn),
    makeRectControl('logMapBtn', usableRight - topBtn * 2 - gap, usableTop, topBtn, topBtn)
  );

  const stickSize = Math.min(104, Math.floor((usableW - MIN_PRIMARY_JUMP_PX - gap * 4) * 0.5));
  const jumpSize = 62;
  const thumbRowY = usableBottom - stickSize;
  const centerX = usableLeft + (usableW - jumpSize) * 0.5;
  const jumpY = usableBottom - jumpSize - Math.floor((stickSize - jumpSize) * 0.5);

  controls.push(
    makeRectControl('leftJoystick', usableLeft, thumbRowY, stickSize, stickSize, 'circle'),
    makeRectControl('jumpJetpackBtn', centerX, jumpY, jumpSize, jumpSize, 'circle'),
    makeRectControl('rightAimJoystick', usableRight - stickSize, thumbRowY, stickSize, stickSize, 'circle')
  );

  // Depth W/S buttons above left joystick
  const depthH = 44;
  const depthW = Math.max(44, Math.floor((stickSize - gap) * 0.5));
  const depthRowY = thumbRowY - depthH - gap;
  controls.push(
    makeRectControl('depthInBtn', usableLeft, depthRowY, depthW, depthH),
    makeRectControl('depthOutBtn', usableLeft + depthW + gap, depthRowY, depthW, depthH)
  );

  // Top action bar above depth row (4 equal buttons spanning usableW)
  const actionH = 44;
  const actionW = Math.floor((usableW - gap * 3) / 4);
  const actionRowY = depthRowY - actionH - gap;
  const actionIds = ['gunModeBtn', 'beaconBtn', 'dozeBtn', 'interactBtn'];
  actionIds.forEach((id, idx) => {
    controls.push(makeRectControl(id, usableLeft + idx * (actionW + gap), actionRowY, actionW, actionH));
  });

  return { profile: resolvedProfile, controls };
}

export function validateLayoutGeometry(controls, viewport, safe = { top: 0, right: 0, bottom: 0, left: 0 }) {
  const violations = [];
  for (const c of controls) {
    if (c.w < MIN_TOUCH_TARGET_PX || c.h < MIN_TOUCH_TARGET_PX) {
      violations.push(`${c.id}: hitbox ${c.w}x${c.h} < ${MIN_TOUCH_TARGET_PX}x${MIN_TOUCH_TARGET_PX}`);
    }
    if (!isInsideSafeArea(c, viewport, safe)) {
      violations.push(
        `${c.id}: [${c.left},${c.top},${c.right},${c.bottom}] outside safe area ` +
          `[${safe.left},${safe.top},${viewport.width - safe.right},${viewport.height - safe.bottom}]`
      );
    }
  }
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i];
      const b = controls[j];
      if (rectsOverlap(a, b)) {
        violations.push(`AABB overlap between ${a.id} and ${b.id}`);
      }
      if (a.shape === 'circle' && b.shape === 'circle' && circlesOverlap(a, b)) {
        violations.push(`Circle overlap between ${a.id} and ${b.id}`);
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

// ============================================================================
// 5. Static Performance Hygiene & Asset JSON Path/Schema Validators
// ============================================================================
export function listFilesRecursive(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, predicate));
    } else if (!predicate || predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Strips JS/TS `//` line comments and `/* ... *\/` block comments while preserving
 * single-, double-, and backtick-quoted string literals so comment notes never false-trigger.
 */
export function stripTsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote = null;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

export function validateNormalizedAssetPath(rawPath, label) {
  const errors = [];
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return [`${label}: path must be a non-empty string`];
  }
  if (rawPath !== rawPath.trim()) {
    errors.push(`${label}: path contains leading/trailing whitespace: '${rawPath}'`);
  }
  if (rawPath.includes('\\')) {
    errors.push(`${label}: path must use forward slashes only (found backslash): '${rawPath}'`);
  }
  if (/(^|\/)\.\.(\/|$)/.test(rawPath)) {
    errors.push(`${label}: path traversal ('..') forbidden: '${rawPath}'`);
  }
  if (/^[a-zA-Z]+:/.test(rawPath)) {
    errors.push(`${label}: protocol or Windows drive prefix forbidden: '${rawPath}'`);
  }
  if (rawPath.includes('//')) {
    errors.push(`${label}: duplicate slash ('//') forbidden: '${rawPath}'`);
  }
  if (/\/assets\/assets\//i.test(rawPath)) {
    errors.push(`${label}: duplicate '/assets/assets/' prefix forbidden: '${rawPath}'`);
  }
  return errors;
}

function resolveInsidePublicAssets(refPath, fallbackDir = PUBLIC_ASSETS_DIR) {
  if (refPath.startsWith('/assets/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.slice('/assets/'.length));
  }
  if (refPath.startsWith('assets/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.slice('assets/'.length));
  }
  if (refPath.includes('/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.replace(/^\/+/, ''));
  }
  return path.join(fallbackDir, refPath);
}

// ============================================================================
// TEST SUITES
// ============================================================================

describe('v2.0 Contract [1] 2.5D Z-axis slice state machine & visual depth monotonicity', () => {
  test('probes src/ for Phase 2A/2B exports cleanly without third-party dependencies', () => {
    const probed = probePhase2SrcExports();
    assert.ok(Array.isArray(probed.depthSlice));
    assert.ok(Array.isArray(probed.voiceAudio));
    assert.ok(probed.touchLayout.length >= 1, 'Expected existing input/ui modules in src/');
    for (const hit of [...probed.depthSlice, ...probed.voiceAudio]) {
      assert.ok(hit.symbols.length > 0, `${hit.relPath} should export at least one symbol`);
    }
  });

  test('clamps Z strictly to [0, 4] with default main slice Z = 2 and sanitizes non-finite inputs', () => {
    assert.equal(Z_SLICE_MIN, 0);
    assert.equal(Z_SLICE_MAX, 4);
    assert.equal(Z_SLICE_MAIN, 2);

    assert.equal(clampSliceZ(-100), 0);
    assert.equal(clampSliceZ(-0.01), 0);
    assert.equal(clampSliceZ(4.01), 4);
    assert.equal(clampSliceZ(999), 4);
    assert.equal(clampSliceZ(NaN), Z_SLICE_MAIN);
    assert.equal(clampSliceZ(Infinity), Z_SLICE_MAIN);
    assert.equal(clampSliceZ(-Infinity), Z_SLICE_MAIN);
    assert.equal(clampSliceZ(undefined), Z_SLICE_MAIN);

    const sm = createZSliceStateMachine({ initialZ: Z_SLICE_MAIN, cooldownMs: 0 });
    const body = { x: 10, y: 10, w: 10, h: 18 };
    assert.equal(sm.getState().activeZ, 2);

    for (const expected of [3, 4, 4, 4]) {
      sm.stepDiscrete(0, 16, body);
      const res = sm.stepDiscrete(+1, 16, body);
      assert.equal(res.activeZ, expected);
      assert.equal(res.z, expected);
    }
    for (const expected of [3, 2, 1, 0, 0, 0]) {
      sm.stepDiscrete(0, 16, body);
      const res = sm.stepDiscrete(-1, 16, body);
      assert.equal(res.activeZ, expected);
      assert.equal(res.z, expected);
    }
  });

  test('enforces W/S continuous hold debounce, cooldown gate, lag-spike dt clamp, and mobile left-stick triple gate', () => {
    const sm = createZSliceStateMachine({ initialZ: 2, cooldownMs: 220 });
    const body = { x: 10, y: 10, w: 10, h: 18 };

    // Hold W continuously across 30 frames (> cooldown): must trigger only once
    const first = sm.stepDiscrete(+1, 16, body);
    assert.equal(first.switched, true);
    assert.equal(first.activeZ, 3);
    for (let i = 0; i < 30; i++) {
      const held = sm.stepDiscrete(+1, 16, body);
      assert.equal(held.switched, false);
      assert.equal(held.reason, 'debounced_hold');
      assert.equal(held.activeZ, 3);
    }

    // Rapid tap-release-tap within 220ms cooldown cannot skip multiple slices
    sm.stepDiscrete(0, 16, body);
    assert.equal(sm.stepDiscrete(-1, 16, body).activeZ, 2); // starts 220ms cooldown
    for (let i = 0; i < 6; i++) {
      sm.stepDiscrete(0, 15, body);
      const rapid = sm.stepDiscrete(-1, 15, body);
      assert.equal(rapid.switched, false);
      assert.equal(rapid.reason, 'cooldown_active');
      assert.equal(rapid.activeZ, 2);
    }
    sm.stepDiscrete(0, 60, body);
    assert.equal(sm.stepDiscrete(-1, 16, body).activeZ, 1);

    // Continuous mode: huge 3.0s lag spike clamped to dt <= 0.05s (never jumps >1 slice)
    const cont = createZSliceStateMachine({ initialZ: 2 });
    const lagStep = cont.stepContinuous(+1, 3.0, body);
    assert.ok(lagStep.z - 2 <= Z_WALK_SPEED_SPS * Z_DT_MAX_SEC + 1e-9);
    assert.equal(lagStep.activeZ, 2);

    // Blueprint §3.3 mobile left-stick triple anti-misoperation gate
    assert.equal(cont.evaluateTouchStickZIntent(0.0, -0.35, 100).zDir, 0, '|ny| <= 0.42 must stay gated');
    assert.equal(cont.evaluateTouchStickZIntent(0.5, -0.5, 100).zDir, 0, '|ny| <= |nx|*1.15 diagonal run must stay gated');
    assert.equal(cont.evaluateTouchStickZIntent(0.1, -0.8, 35).zDir, 0, 'dwell 35ms < 70ms must stay gated');
    assert.equal(cont.evaluateTouchStickZIntent(0.1, -0.8, 40).zDir, +1, 'dwell 75ms >= 70ms unlocks +Z walk-in');
    assert.equal(cont.evaluateTouchStickZIntent(0.1, +0.8, 70).zDir, -1, 'downward pull unlocks -Z walk-out');
  });

  test('rolls back cleanly on solid target slice, clamps continuous probe to ±0.22 with spring rebound, and preserves zero-clipping invariant', () => {
    const field = createSliceCollisionField(80, 64);
    // Solid wall on Z=3 overlapping astronaut at (24, 24, 10x18)
    field.setSolidRect(3, 22, 20, 16, 26, 1);
    // Solid ceiling lip (4px tall at bottom of body y=38..41) on Z=1 for airborne step-up test
    field.setSolidRect(1, 22, 38, 16, 4, 1);

    const sm = createZSliceStateMachine({ initialZ: 2, cooldownMs: 0, collisionField: field });
    const body = { x: 24, y: 24, w: 10, h: 18 };

    // Discrete switch into blocked Z=3 rolls back without mutating activeZ or (x, y)
    const blocked = sm.stepDiscrete(+1, 16, body);
    assert.equal(blocked.switched, false);
    assert.equal(blocked.reason, 'blocked_rollback');
    assert.equal(blocked.activeZ, 2);
    assert.equal(blocked.x, 24);
    assert.equal(blocked.y, 24);
    assert.equal(field.hasOverlap(blocked.activeZ, { ...body, x: blocked.x, y: blocked.y }), false);

    // Continuous walk against blocked Z=3 stops at <= 2.22 and springs back to 2.0 on release
    for (let i = 0; i < 40; i++) {
      const s = sm.stepContinuous(+1, 1 / 60, body);
      assert.equal(s.blocked, true);
      assert.equal(s.activeZ, 2);
      assert.ok(s.z <= 2 + Z_BLOCKED_PROBE_LIMIT + 1e-9);
    }
    assert.ok(sm.getState().z > 2.15, 'Should probe out smoothly toward +0.22');
    for (let i = 0; i < 40; i++) {
      sm.stepContinuous(0, 1 / 60, body);
    }
    assert.equal(sm.getState().z, 2, 'Spring rebound should return z cleanly to activeZ');

    // Airborne switch into Z=1 steps up <=4px cleanly and stays overlap-free
    sm.stepDiscrete(0, 16, body);
    const airborne = sm.stepDiscrete(-1, 16, body, { airborne: true });
    assert.equal(airborne.switched, true);
    assert.equal(airborne.activeZ, 1);
    assert.equal(airborne.steppedUpPx, 4);
    assert.equal(airborne.y, 20);
    assert.equal(field.hasOverlap(airborne.activeZ, { ...body, x: airborne.x, y: airborne.y }), false);
  });

  test('enforces strict foreground opacity monotonicity and background scale/parallax/depth monotonicity across all Z=0..4', () => {
    for (let activeZ = Z_SLICE_MIN; activeZ <= Z_SLICE_MAX; activeZ++) {
      const activeProf = computeSliceRenderProfile(activeZ, activeZ);
      assert.equal(activeProf.scale, 1.0);
      assert.equal(activeProf.parallax, 1.0);
      assert.equal(activeProf.opacity, 1.0);
      assert.equal(activeProf.fogMix, 0.0);

      // Foreground slices (sliceZ < activeZ): opacity strictly decreases as slice gets closer to camera
      let prevFgOpacity = activeProf.opacity;
      let prevFgScale = activeProf.scale;
      for (let sz = activeZ - 1; sz >= Z_SLICE_MIN; sz--) {
        const p = computeSliceRenderProfile(sz, activeZ, Infinity);
        assert.equal(p.layerRole, 'foreground');
        assert.ok(p.opacity < prevFgOpacity, `Foreground Z=${sz} (active=${activeZ}) opacity must strictly decrease`);
        assert.ok(p.scale > prevFgScale, `Foreground Z=${sz} scale must strictly increase`);
        assert.ok(p.opacity > 0 && p.opacity < 1);
        prevFgOpacity = p.opacity;
        prevFgScale = p.scale;

        // Proximity soft-circle fade around player (r = 56px -> 0px): opacity decreases monotonically toward player
        const far = computeSliceRenderProfile(sz, activeZ, 60).opacity;
        const mid = computeSliceRenderProfile(sz, activeZ, 28).opacity;
        const near = computeSliceRenderProfile(sz, activeZ, 0).opacity;
        assert.ok(far > mid && mid > near && near > 0, 'Foreground soft-circle fade must decrease monotonically near player');
      }

      // Background slices (sliceZ > activeZ): scale, parallax, emissiveKeep strictly decrease; fogMix strictly increases
      let prevScale = activeProf.scale;
      let prevParallax = activeProf.parallax;
      let prevEmissive = activeProf.emissiveKeep;
      let prevFog = activeProf.fogMix;
      for (let sz = activeZ + 1; sz <= Z_SLICE_MAX; sz++) {
        const p = computeSliceRenderProfile(sz, activeZ);
        assert.equal(p.layerRole, 'background');
        assert.ok(p.scale < prevScale, `Background Z=${sz} scale must strictly decrease`);
        assert.ok(p.parallax < prevParallax, `Background Z=${sz} parallax must strictly decrease`);
        assert.ok(p.emissiveKeep < prevEmissive, `Background Z=${sz} emissive brightness must strictly decrease`);
        assert.ok(p.fogMix > prevFog && p.fogMix < 1.0, `Background Z=${sz} fogMix must strictly increase in (0, 1)`);
        prevScale = p.scale;
        prevParallax = p.parallax;
        prevEmissive = p.emissiveKeep;
        prevFog = p.fogMix;
      }
    }

    // Exact Blueprint §1.4 anchor points at activeZ = 2
    const z1 = computeSliceRenderProfile(1, 2, Infinity);
    const z3 = computeSliceRenderProfile(3, 2);
    const z4 = computeSliceRenderProfile(4, 2);
    assert.ok(Math.abs(z1.scale - 1.06) < 1e-9);
    assert.ok(Math.abs(z1.parallax - 1.08) < 1e-9);
    assert.ok(Math.abs(z1.opacity - 0.72) < 1e-9);
    assert.ok(Math.abs(computeSliceRenderProfile(1, 2, 0).opacity - 0.12) < 1e-9);
    assert.ok(Math.abs(z3.scale - 0.94) < 1e-9 && Math.abs(z3.parallax - 0.92) < 1e-9 && Math.abs(z3.fogMix - 0.32) < 1e-9);
    assert.ok(Math.abs(z4.scale - 0.88) < 1e-9 && Math.abs(z4.parallax - 0.84) < 1e-9 && Math.abs(z4.fogMix - 0.58) < 1e-9);
  });

  test('pure mathematical invariant: deterministic adversarial 5-slice traversal never leaves player embedded in solid geometry', () => {
    const field = createSliceCollisionField(64, 64);
    // Construct alternating obstacles across Z=0..4
    field.setSolidRect(0, 10, 10, 20, 24, 1);
    field.setSolidRect(1, 28, 12, 18, 22, 1);
    field.setSolidRect(3, 14, 14, 16, 20, 1);
    field.setSolidRect(4, 20, 10, 22, 24, 1);

    const sm = createZSliceStateMachine({ initialZ: 2, cooldownMs: 40, collisionField: field });
    let body = { x: 18, y: 16, w: 10, h: 18 };
    assert.equal(field.hasOverlap(2, body), false);

    // Deterministic LCG input stress sequence (200 steps mixing discrete & continuous switches + safe X moves)
    let seed = 0x5eed1234;
    const nextRand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let step = 0; step < 200; step++) {
      const r = nextRand();
      const dir = r < 0.33 ? -1 : r < 0.66 ? 0 : +1;
      if (step % 2 === 0) {
        const res = sm.stepDiscrete(dir, 30, body, { airborne: (step & 4) !== 0 });
        body = { ...body, x: res.x, y: res.y };
      } else {
        const res = sm.stepContinuous(dir, 1 / 60, body, { airborne: (step & 4) !== 0 });
        body = { ...body, x: res.x, y: res.y };
      }
      const st = sm.getState();
      assert.ok(Number.isInteger(st.activeZ) && st.activeZ >= Z_SLICE_MIN && st.activeZ <= Z_SLICE_MAX);
      assert.ok(Number.isFinite(st.z) && st.z >= Z_SLICE_MIN && st.z <= Z_SLICE_MAX);
      assert.equal(
        field.hasOverlap(st.activeZ, body),
        false,
        `Wall-clipping invariant violated at step ${step} on Z=${st.activeZ}`
      );
    }
  });
});

describe('v2.0 Contract [2] Voice priority scheduler, single-loop dedup, BGM ducking & volume controls', () => {
  test('aligns all 12 manifest voice lines with Blueprint §2.2/§2.3 priority tiers and enforces strict preemption', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    for (const id of Object.keys(BLUEPRINT_VOICE_CATALOG)) {
      assert.ok(manifest.voice[id], `Blueprint voice ID '${id}' must exist in public/assets/manifest.json`);
    }

    const sched = createVoiceAndVolumeScheduler();

    // Start lowest priority P4 (ella_welcome)
    assert.equal(sched.trigger('ella_welcome').accepted, true);
    assert.equal(sched.getState().activeVoiceId, 'ella_welcome');

    // Passive same-priority P4 is dropped while P4 is playing
    const samePassive = sched.trigger('ella_guide_depth');
    assert.equal(samePassive.accepted, false);
    assert.equal(samePassive.reason, 'same_priority_passive_dropped');

    // Interactive same-priority P4 click interrupts cleanly with 60ms fade-out
    const sameInteractive = sched.trigger('ella_guide_depth', { interactive: true });
    assert.equal(sameInteractive.accepted, true);
    assert.equal(sameInteractive.fadeOutPrevMs, 60);
    assert.equal(sched.getState().activeVoiceId, 'ella_guide_depth');

    // P3 (echo_statue) preempts P4
    assert.equal(sched.trigger('echo_statue').accepted, true);
    assert.equal(sched.getState().activeVoiceId, 'echo_statue');

    // Lower priority P4 cannot interrupt P3 (even interactively)
    const lowRejected = sched.trigger('ella_doze', { interactive: true });
    assert.equal(lowRejected.accepted, false);
    assert.equal(lowRejected.reason, 'lower_priority_rejected');

    // P2 (radio_core) preempts P3 -> P1 (radio_supernova) preempts P2 -> P0 (ending_true) preempts P1
    assert.equal(sched.trigger('radio_core').accepted, true);
    assert.equal(sched.trigger('radio_supernova').accepted, true);
    assert.equal(sched.trigger('radio_launch').accepted, false, 'P2 must not preempt P1');
    assert.equal(sched.trigger('ending_true').accepted, true);
    assert.equal(sched.getState().activeVoiceId, 'ending_true');

    // P0 locks channel against every trigger (including supernova & interactive clicks) until finished
    assert.equal(sched.trigger('radio_supernova', { interactive: true }).reason, 'channel_locked');
    assert.equal(sched.trigger('ella_welcome', { interactive: true }).reason, 'channel_locked');
  });

  test('deduplicates repeated voice IDs within the same loop and resets cleanly on new loop', () => {
    const sched = createVoiceAndVolumeScheduler({ initialLoopId: 1 });

    assert.equal(sched.trigger('radio_core', { durationMs: 500 }).accepted, true);
    sched.tick(600);
    assert.equal(sched.getState().activeVoiceId, null);

    // Same loop: re-triggering radio_core is deduplicated
    const dup = sched.trigger('radio_core', { durationMs: 500 });
    assert.equal(dup.accepted, false);
    assert.equal(dup.reason, 'duplicate_in_loop');

    // Different voice ID still plays in the same loop
    assert.equal(sched.trigger('radio_supernova', { durationMs: 500 }).accepted, true);
    sched.tick(600);

    // New loop resets per-loop dedup registry
    sched.resetLoop(2);
    assert.equal(sched.getState().loopId, 2);
    assert.equal(sched.getState().playedInLoopCount, 0);
    assert.equal(sched.trigger('radio_core', { durationMs: 500 }).accepted, true);
  });

  test('ducks BGM smoothly, holds without premature recovery across chained/preempted voices, and stays inside [0, 1]', () => {
    const sched = createVoiceAndVolumeScheduler();

    // Trigger ella_welcome: duckTarget=0.30, attack=250ms, hold=200ms, release=550ms
    sched.trigger('ella_welcome', { durationMs: 600 });
    const midAttack = sched.tick(125);
    assert.ok(midAttack.bgmDuckGain < 1.0 && midAttack.bgmDuckGain > 0.30);
    const fullDuck = sched.tick(125);
    assert.ok(Math.abs(fullDuck.bgmDuckGain - 0.30) < 1e-6);

    // Preempt mid-playback at t=400ms with higher-priority radio_core (duckTarget=0.25, hold=250ms, release=550ms)
    sched.tick(150);
    assert.equal(sched.trigger('radio_core', { durationMs: 500 }).accepted, true);

    // Advance past ella_welcome's old end (600ms) -> radio_core still active, MUST NOT recover early!
    const duringSecond = sched.tick(300);
    assert.equal(duringSecond.activeVoiceId, 'radio_core');
    assert.ok(duringSecond.bgmDuckGain <= 0.30 + 1e-6 && duringSecond.bgmDuckGain >= 0.25 - 1e-6);

    // Finish radio_core (200ms left) + 150ms into its 250ms hold -> still ducked, NOT recovering yet
    sched.tick(200);
    const inHold = sched.tick(150);
    assert.equal(inHold.activeVoiceId, null);
    assert.ok(inHold.holdRemainingMs > 0);
    assert.ok(inHold.bgmDuckGain <= 0.25 + 1e-6, 'Must remain ducked throughout hold window');

    // Finish remaining 100ms hold + half of 550ms release (275ms) -> smoothly recovering
    sched.tick(100);
    const midRelease = sched.tick(275);
    assert.ok(midRelease.bgmDuckGain > 0.25 && midRelease.bgmDuckGain < 1.0);

    // Complete release + extreme lag/negative/NaN dt guards -> strictly clamped in [0, 1]
    for (const weirdDt of [500, 999999, 0, -50, NaN]) {
      const s = sched.tick(weirdDt);
      assert.ok(Number.isFinite(s.bgmDuckGain) && s.bgmDuckGain >= 0 && s.bgmDuckGain <= 1);
    }
    assert.equal(sched.getState().bgmDuckGain, 1.0);
  });

  test('enforces independent volume slider clamping (<0, >1, NaN), mute zeroing, unmute restoration & prefs persistence', () => {
    const sched = createVoiceAndVolumeScheduler();

    // Blueprint §2.4 defaults
    assert.deepEqual(sched.getState().prefs, DEFAULT_AUDIO_PREFS_V2);

    // Boundary clamping & NaN resilience across all 4 sliders
    for (const ch of ['master', 'bgm', 'voice', 'sfx']) {
      assert.equal(sched.setVolume(ch, -0.5), 0);
      assert.equal(sched.setVolume(ch, -Infinity), 0);
      assert.equal(sched.setVolume(ch, 1.8), 1);
      assert.equal(sched.setVolume(ch, Infinity), 1);
      assert.equal(sched.setVolume(ch, 0.65), 0.65);
      // NaN preserves previous valid slider value
      assert.equal(sched.setVolume(ch, NaN), 0.65);
      assert.equal(sched.setVolume(ch, undefined), 0.65);
    }

    // Custom non-trivial mix
    sched.setVolume('master', 0.8);
    sched.setVolume('bgm', 0.5);
    sched.setVolume('voice', 0.9);
    sched.setVolume('sfx', 0.75);
    const beforeMute = sched.getOutputs();
    assert.ok(Math.abs(beforeMute.bgm - 0.4) < 1e-9);
    assert.ok(Math.abs(beforeMute.voice - 0.72) < 1e-9);
    assert.ok(Math.abs(beforeMute.sfx - 0.6) < 1e-9);

    // Mute forces ALL effective outputs to exact 0 without clobbering underlying sliders
    sched.setMuted(true);
    assert.deepEqual(sched.getOutputs(), { master: 0, bgm: 0, voice: 0, sfx: 0 });
    assert.equal(sched.getState().prefs.bgm, 0.5);
    assert.equal(sched.serializePrefs().eldorado_audio_muted, '1');

    // Unmute restores exact previous volumes immediately
    sched.setMuted(false);
    assert.deepEqual(sched.getOutputs(), beforeMute);
    const saved = sched.serializePrefs();
    assert.equal(saved.eldorado_audio_muted, '0');
    const parsedPrefs = JSON.parse(saved.eldorado_audio_prefs_v2);
    assert.equal(parsedPrefs.master, 0.8);
    assert.equal(parsedPrefs.bgm, 0.5);
    assert.equal(parsedPrefs.voice, 0.9);
    assert.equal(parsedPrefs.sfx, 0.75);
  });
});

describe('v2.0 Contract [3] Four-OST scene state machine, debounce hysteresis & equal-power crossfade', () => {
  test('switches cleanly across Title / Surface / Depth / Space / SilentEvent aligned with Blueprint §2.4 thresholds', () => {
    const ost = createOstSceneStateMachine({ initialState: 'TITLE' });
    assert.equal(ost.getState().currentTrack, 'bgm_title');
    assert.equal(ost.getState().playStartCount, 1);

    // Title -> Surface (1500ms crossfade)
    const toSurface = ost.update({ mode: 'PLANET', depthLayer: 1, z: 2 }, 16);
    assert.equal(toSurface.changed, true);
    assert.equal(toSurface.currentTrack, 'bgm_surface');
    assert.equal(toSurface.fadeDurationMs, 1500);
    ost.update({ mode: 'PLANET', depthLayer: 1, z: 2 }, 1500);

    // L1 surface brief walk into Z=3 (hw_zp_obs_bypass teaching corridor) must NOT abruptly switch to bgm_depth!
    for (let i = 0; i < 10; i++) {
      const bypass = ost.update({ mode: 'PLANET', depthLayer: 1, z: 3 }, 200);
      assert.equal(bypass.changed, false);
      assert.equal(bypass.state.currentTrack, 'bgm_surface');
    }

    // Entering L2 & z >= 2.55 sustained >= 800ms transitions to bgm_depth (1200ms crossfade)
    assert.equal(ost.update({ mode: 'PLANET', depthLayer: 2, z: 2.6 }, 400).changed, false);
    const toDepth = ost.update({ mode: 'PLANET', depthLayer: 2, z: 2.6 }, 400);
    assert.equal(toDepth.changed, true);
    assert.equal(toDepth.currentTrack, 'bgm_depth');
    assert.equal(toDepth.fadeDurationMs, 1200);
    ost.update({ mode: 'PLANET', depthLayer: 3, z: 2 }, 1200);

    // Depth -> Space (1100ms crossfade)
    const toSpace = ost.update({ mode: 'SPACE' }, 16);
    assert.equal(toSpace.changed, true);
    assert.equal(toSpace.currentTrack, 'bgm_space');
    assert.equal(toSpace.fadeDurationMs, 1100);
    ost.update({ mode: 'SPACE' }, 1100);

    // Same-track re-entry is strictly idempotent (playStartCount unchanged)
    const countBefore = ost.getState().playStartCount;
    const sameSpace = ost.update({ mode: 'SPACE' }, 100);
    assert.equal(sameSpace.changed, false);
    assert.equal(ost.getState().playStartCount, countBefore);

    // Space -> Supernova silent event (350ms fast fade-out) -> Recovery to Surface (1200ms fade-in)
    const toSupernova = ost.update({ mode: 'SUPERNOVA' }, 16);
    assert.equal(toSupernova.changed, true);
    assert.equal(toSupernova.currentTrack, null);
    assert.equal(toSupernova.fadeDurationMs, 350);
    ost.update({ mode: 'SUPERNOVA' }, 350);
    assert.equal(ost.getState().currentGain, 0);

    const resumeSurface = ost.update({ mode: 'PLANET', depthLayer: 1, z: 2 }, 16);
    assert.equal(resumeSurface.changed, true);
    assert.equal(resumeSurface.currentTrack, 'bgm_surface');
    assert.equal(resumeSurface.fadeDurationMs, 1200);
  });

  test('suppresses high-frequency boundary jitter across Surface <-> Depth hysteresis thresholds', () => {
    const ost = createOstSceneStateMachine({ initialState: 'SURFACE' });
    const startCount = ost.getState().playStartCount;

    // Rapid oscillation around depth threshold (each excursion < 800ms) -> zero track switches
    for (let i = 0; i < 12; i++) {
      ost.update({ mode: 'PLANET', depthLayer: 2, z: 2.7 }, 350);
      ost.update({ mode: 'PLANET', depthLayer: 2, z: 2.5 }, 100);
      assert.equal(ost.getState().currentTrack, 'bgm_surface');
    }
    assert.equal(ost.getState().playStartCount, startCount);

    // Sustain L3 for 800ms -> switches cleanly to bgm_depth
    ost.update({ mode: 'PLANET', depthLayer: 3, z: 2 }, 800);
    assert.equal(ost.getState().currentTrack, 'bgm_depth');
    const depthCount = ost.getState().playStartCount;

    // Rapid jitter back into L1 z=2.2 for < 1200ms (e.g. 700ms bursts) -> stays on bgm_depth
    for (let i = 0; i < 6; i++) {
      ost.update({ mode: 'PLANET', depthLayer: 1, z: 2.2 }, 700);
      ost.update({ mode: 'PLANET', depthLayer: 2, z: 2.4 }, 100);
      assert.equal(ost.getState().currentTrack, 'bgm_depth');
    }
    assert.equal(ost.getState().playStartCount, depthCount);

    // Sustained L1 & z <= 2.3 for full 1200ms -> cleanly returns to bgm_surface (1400ms crossfade)
    const back = ost.update({ mode: 'PLANET', depthLayer: 1, z: 2.0 }, 1200);
    assert.equal(back.changed, true);
    assert.equal(back.currentTrack, 'bgm_surface');
    assert.equal(back.fadeDurationMs, 1400);
  });

  test('preserves equal-power crossfade energy conservation (gainA^2 + gainB^2 === 1) and exact [0, 1] endpoints', () => {
    // Pure curve endpoint & dense conservation assertions
    const start = equalPowerCrossfadeGains(0);
    const end = equalPowerCrossfadeGains(1);
    assert.equal(start.gainOut, 1);
    assert.equal(start.gainIn, 0);
    assert.equal(end.gainOut, 0);
    assert.equal(end.gainIn, 1);

    let prevOut = 1.0001;
    let prevIn = -0.0001;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const { gainOut, gainIn } = equalPowerCrossfadeGains(t);
      assert.ok(gainOut >= 0 && gainOut <= 1);
      assert.ok(gainIn >= 0 && gainIn <= 1);
      const power = gainOut * gainOut + gainIn * gainIn;
      assert.ok(Math.abs(power - 1.0) < 1e-12, `Equal-power violated at t=${t}: ${power}`);
      assert.ok(gainOut < prevOut, `gainOut must strictly decrease at t=${t}`);
      assert.ok(gainIn > prevIn, `gainIn must strictly increase at t=${t}`);
      prevOut = gainOut;
      prevIn = gainIn;
    }

    // Live state machine crossfade check across full 1200ms Surface -> Space transition
    const ost = createOstSceneStateMachine({ initialState: 'SURFACE' });
    ost.update({ mode: 'SPACE' }, 0);
    for (let step = 1; step < 12; step++) {
      const { state } = ost.update({ mode: 'SPACE' }, 100);
      const power = state.currentGain ** 2 + state.previousGain ** 2;
      assert.ok(Math.abs(power - 1.0) < 1e-9, `Crossfade power drift at step ${step}: ${power}`);
    }
    const done = ost.update({ mode: 'SPACE' }, 100).state;
    assert.equal(done.previousTrack, null);
    assert.equal(done.previousGain, 0);
    assert.equal(done.currentGain, 1);
  });
});

describe('v2.0 Contract [4] PC & Mobile (Landscape / Portrait) touch hitbox geometry', () => {
  const VIEWPORT_CASES = [
    { name: 'PC 1920x1080', viewport: { width: 1920, height: 1080 }, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
    { name: 'PC 1280x720', viewport: { width: 1280, height: 720 }, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
    { name: 'Mobile Landscape 844x390 (no notch)', viewport: { width: 844, height: 390 }, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
    { name: 'Mobile Landscape 844x390 (safe-area notch + home bar)', viewport: { width: 844, height: 390 }, safe: { top: 0, right: 47, bottom: 21, left: 47 } },
    { name: 'Mobile Portrait 390x844 (no notch)', viewport: { width: 390, height: 844 }, safe: { top: 0, right: 0, bottom: 0, left: 0 } },
    { name: 'Mobile Portrait 390x844 (safe-area Dynamic Island + home bar)', viewport: { width: 390, height: 844 }, safe: { top: 47, right: 0, bottom: 34, left: 0 } },
    { name: 'Compact Phone Landscape 667x375', viewport: { width: 667, height: 375 }, safe: { top: 0, right: 20, bottom: 12, left: 20 } },
    { name: 'Compact Phone Portrait 360x640', viewport: { width: 360, height: 640 }, safe: { top: 24, right: 0, bottom: 16, left: 0 } },
  ];

  for (const tc of VIEWPORT_CASES) {
    test(`${tc.name}: all controls >=44x44px, zero AABB/circle overlap, and strictly inside safe area`, () => {
      const { profile, controls } = computeControlsLayout(tc.viewport, tc.safe);
      assert.ok(controls.length >= 5, `${tc.name}: expected interactive controls`);

      const check = validateLayoutGeometry(controls, tc.viewport, tc.safe);
      assert.equal(check.ok, true, `${tc.name} layout violations:\n${check.violations.join('\n')}`);

      // Verify essential controls exist per profile
      const byId = new Map(controls.map((c) => [c.id, c]));
      assert.ok(byId.has('depthInBtn') && byId.has('depthOutBtn'), 'W/S Z-axis depth buttons required');
      assert.ok(byId.has('logMapBtn') && byId.has('audioSettingsBtn'), 'HUD log/map & audio buttons required');

      if (profile !== 'pc') {
        assert.ok(byId.has('leftJoystick'), 'Mobile profile must include virtual movement joystick');
        assert.ok(byId.has('rightAimJoystick'), 'Mobile profile must include aim joystick');
        const jump = byId.get('jumpJetpackBtn');
        assert.ok(jump, 'Mobile profile must include dedicated Jump/Jetpack button');
        assert.ok(
          jump.w >= MIN_PRIMARY_JUMP_PX && jump.h >= MIN_PRIMARY_JUMP_PX,
          `Jump/Jetpack primary target ${jump.w}x${jump.h} must be >= ${MIN_PRIMARY_JUMP_PX}x${MIN_PRIMARY_JUMP_PX}`
        );
      }

      // Ensure central gameplay focus window remains 100% unobstructed by any control
      const focusBox = makeRectControl(
        'centerViewport',
        Math.round(tc.viewport.width * 0.35),
        Math.round(tc.viewport.height * 0.25),
        Math.round(tc.viewport.width * 0.30),
        Math.round(tc.viewport.height * 0.25)
      );
      for (const c of controls) {
        assert.equal(
          rectsOverlap(c, focusBox),
          false,
          `${tc.name}: control '${c.id}' obstructs central gameplay focus box`
        );
      }
    });
  }

  test('geometry validator self-test: detects undersized (<44px), overlapping AABB/circle, and safe-area overflow', () => {
    const vp = { width: 390, height: 844 };
    const safe = { top: 47, right: 0, bottom: 34, left: 0 };

    const badControls = [
      makeRectControl('tinyBtn', 20, 100, 32, 32),                        // < 44x44
      makeRectControl('stickA', 20, 600, 100, 100, 'circle'),
      makeRectControl('stickB', 90, 620, 100, 100, 'circle'),             // overlaps stickA (AABB + circle)
      makeRectControl('clippedBottom', 200, 790, 60, 60),                 // bottom=850 > 844-34=810
    ];

    const res = validateLayoutGeometry(badControls, vp, safe);
    assert.equal(res.ok, false);
    assert.ok(res.violations.some((v) => v.includes('tinyBtn') && v.includes('44')));
    assert.ok(res.violations.some((v) => v.includes('AABB overlap between stickA and stickB')));
    assert.ok(res.violations.some((v) => v.includes('Circle overlap between stickA and stickB')));
    assert.ok(res.violations.some((v) => v.includes('clippedBottom') && v.includes('safe area')));
  });
});

describe('v2.0 Contract [5] Static code performance hygiene & asset JSON schema/path gates', () => {
  test('comment stripper self-test: ignores comments mentioning shadowBlur while catching real code usage', () => {
    const sample = [
      '// Performance note: ctx.shadowBlur = 12 is banned',
      '/* block comment: .shadowBlur = 8; ctx.filter = "blur(4px)" */',
      'const label = "safe // string";',
      'ctx.fillRect(0, 0, 10, 10);',
    ].join('\n');
    const clean = stripTsComments(sample);
    assert.equal(/shadowBlur/.test(clean), false);
    assert.equal(/ctx\.filter/.test(clean), false);

    const guilty = '/* ok */ ctx.shadowBlur = 6; // real violation';
    assert.equal(/\.shadowBlur\b/.test(stripTsComments(guilty)), true);
  });

  test('recursive src/**/*.ts hygiene gate: zero shadowBlur/shadowColor/ctx.filter/eval and clean hot-path renderers', () => {
    const tsFiles = listFilesRecursive(SRC_DIR, (full) => full.endsWith('.ts'));
    assert.ok(tsFiles.length > 0, 'Expected TypeScript source files under src/');

    const hotPathFiles = new Set([
      'src/planet/cellularGrid.ts',
      'src/planet/lighting.ts',
      'src/planet/planetWorld.ts',
      'src/space/solarSystem.ts',
      'src/space/spaceShip.ts',
      'src/entities/astronaut.ts',
    ]);

    const violations = [];
    for (const full of tsFiles) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      const stripped = stripTsComments(fs.readFileSync(full, 'utf8'));

      // Global Canvas software-blur & dynamic-code bans across ALL src/**/*.ts
      if (/\bshadowBlur\b/.test(stripped)) {
        violations.push(`${rel}: forbidden shadowBlur usage detected`);
      }
      if (/\bshadowColor\b/.test(stripped)) {
        violations.push(`${rel}: forbidden shadowColor usage detected`);
      }
      if (/\bctx\.filter\b/.test(stripped)) {
        violations.push(`${rel}: forbidden ctx.filter usage detected`);
      }
      if (/\b(?:eval|document\.write)\s*\(|\bnew\s+Function\s*\(/.test(stripped)) {
        violations.push(`${rel}: forbidden dynamic eval/Function/document.write detected`);
      }

      // Hot-path renderer strict no-DOM-reflow & no-external-URL rules
      if (hotPathFiles.has(rel)) {
        if (/\bgetBoundingClientRect\s*\(/.test(stripped)) {
          violations.push(`${rel}: forbidden getBoundingClientRect() in hot-path renderer`);
        }
        if (/\.innerHTML\b/.test(stripped)) {
          violations.push(`${rel}: forbidden innerHTML mutation in hot-path renderer`);
        }
        const urls = stripped.match(/https?:\/\/[^\s'"`)]+/g) ?? [];
        for (const u of urls) {
          if (u !== 'http://www.w3.org/2000/svg') {
            violations.push(`${rel}: forbidden external network URL in hot-path renderer (${u})`);
          }
        }
      }
    }

    assert.equal(violations.length, 0, `Static perf hygiene violations:\n${violations.join('\n')}`);
  });

  test('public/assets/manifest.json schema & path hygiene gate (count-agnostic, zero hardcoded totals)', () => {
    assert.equal(fs.existsSync(MANIFEST_PATH), true, 'public/assets/manifest.json must exist');
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

    assert.ok(manifest && typeof manifest === 'object' && !Array.isArray(manifest));
    assert.ok(typeof manifest.version === 'string' && manifest.version.trim().length > 0, 'manifest.version required');
    if (manifest.base_path !== undefined) {
      assert.deepEqual(validateNormalizedAssetPath(manifest.base_path, 'manifest.base_path'), []);
    }

    const reservedMetaKeys = new Set(['version', 'project', 'base_path', 'summary', 'generated_at', 'notes']);
    const categoryKeys = Object.keys(manifest).filter((k) => !reservedMetaKeys.has(k));
    assert.ok(categoryKeys.length > 0, 'manifest.json must declare at least one asset category');

    const seenIds = new Set();
    const seenPaths = new Set();
    const errors = [];

    for (const cat of categoryKeys) {
      const group = manifest[cat];
      if (!group || typeof group !== 'object' || Array.isArray(group)) {
        errors.push(`manifest.${cat}: category must be a key->entry object`);
        continue;
      }
      const entries = Object.entries(group);
      if (entries.length === 0) {
        errors.push(`manifest.${cat}: category must not be empty`);
        continue;
      }
      for (const [id, entry] of entries) {
        if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
          errors.push(`manifest.${cat}.${id}: invalid asset ID characters`);
        }
        if (seenIds.has(id)) {
          errors.push(`manifest.${cat}.${id}: duplicate asset ID across manifest`);
        }
        seenIds.add(id);

        const rawPath = typeof entry === 'string' ? entry : (entry?.path ?? entry?.atlas ?? entry?.file);
        errors.push(...validateNormalizedAssetPath(rawPath, `manifest.${cat}.${id}`));

        if (typeof rawPath === 'string' && rawPath.trim().length > 0 && !rawPath.includes('\\') && !rawPath.includes('..')) {
          const resolved = resolveInsidePublicAssets(rawPath);
          const relFromAssets = path.relative(PUBLIC_ASSETS_DIR, resolved);
          if (relFromAssets.startsWith('..') || path.isAbsolute(relFromAssets)) {
            errors.push(`manifest.${cat}.${id}: resolved path escapes public/assets (${rawPath})`);
          } else {
            const normKey = relFromAssets.replace(/\\/g, '/').toLowerCase();
            if (seenPaths.has(normKey)) {
              errors.push(`manifest.${cat}.${id}: duplicate asset path '${rawPath}'`);
            }
            seenPaths.add(normKey);
            if (!fs.existsSync(resolved) || fs.statSync(resolved).size === 0) {
              errors.push(`manifest.${cat}.${id}: referenced file missing or empty (${rawPath})`);
            }
          }
        }

        if (entry && typeof entry === 'object') {
          for (const intKey of ['width', 'height', 'size_bytes', 'channels', 'sample_rate_hz']) {
            if (entry[intKey] !== undefined && (!Number.isInteger(entry[intKey]) || entry[intKey] <= 0)) {
              errors.push(`manifest.${cat}.${id}.${intKey}: must be a positive integer`);
            }
          }
          if (entry.duration_sec !== undefined && (typeof entry.duration_sec !== 'number' || !Number.isFinite(entry.duration_sec) || entry.duration_sec <= 0)) {
            errors.push(`manifest.${cat}.${id}.duration_sec: must be a positive finite number`);
          }
        }
      }
    }

    assert.equal(errors.length, 0, `manifest.json hygiene errors:\n${errors.join('\n')}`);
  });

  test('public/assets/sprites/*_atlas.json schema, frame-bounds & path hygiene gate (graceful when absent, count-agnostic)', () => {
    if (!fs.existsSync(SPRITES_DIR)) {
      return; // Graceful compatibility when sprites directory is not present yet
    }
    const atlasFiles = listFilesRecursive(SPRITES_DIR, (_full, name) => name.endsWith('_atlas.json'));
    if (atlasFiles.length === 0) {
      return; // Graceful compatibility when no atlases exist yet
    }

    const errors = [];
    for (const atlasPath of atlasFiles) {
      const label = path.relative(ROOT, atlasPath).replace(/\\/g, '/');
      let atlas;
      try {
        atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
      } catch (err) {
        errors.push(`${label}: invalid JSON (${err.message})`);
        continue;
      }

      if (!atlas || typeof atlas !== 'object' || Array.isArray(atlas)) {
        errors.push(`${label}: root must be an object`);
        continue;
      }

      // Image path hygiene + existence
      const imageRef = atlas.image ?? atlas.sheet ?? atlas.meta?.image;
      errors.push(...validateNormalizedAssetPath(imageRef, `${label}.image`));

      let actualSheetW = null;
      let actualSheetH = null;
      if (typeof imageRef === 'string' && !imageRef.includes('\\') && !imageRef.includes('..')) {
        const imgPath = resolveInsidePublicAssets(imageRef, path.dirname(atlasPath));
        if (!fs.existsSync(imgPath) || fs.statSync(imgPath).size === 0) {
          errors.push(`${label}: backing sheet missing or empty (${imageRef})`);
        } else {
          const buf = fs.readFileSync(imgPath);
          // Parse PNG IHDR dimensions if PNG
          if (buf.length >= 24 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG' && buf.toString('ascii', 12, 16) === 'IHDR') {
            actualSheetW = buf.readUInt32BE(16);
            actualSheetH = buf.readUInt32BE(20);
          }
        }
      }

      // Frame width/height: supports both frameSize:{w,h} (Blender v2.0) and flat frameWidth/frameHeight
      const frameW = atlas.frameSize?.w ?? atlas.frameWidth ?? atlas.meta?.frameWidth ?? atlas.grid?.frameWidth;
      const frameH = atlas.frameSize?.h ?? atlas.frameHeight ?? atlas.meta?.frameHeight ?? atlas.grid?.frameHeight;
      if (!Number.isInteger(frameW) || frameW <= 0) {
        errors.push(`${label}: frame width must be a positive integer (got ${frameW})`);
      }
      if (!Number.isInteger(frameH) || frameH <= 0) {
        errors.push(`${label}: frame height must be a positive integer (got ${frameH})`);
      }

      // Optional declared sheet size validation against PNG IHDR
      const declaredW = atlas.size?.w ?? atlas.meta?.size?.w ?? actualSheetW;
      const declaredH = atlas.size?.h ?? atlas.meta?.size?.h ?? actualSheetH;
      if (atlas.size) {
        if (!Number.isInteger(atlas.size.w) || atlas.size.w <= 0 || !Number.isInteger(atlas.size.h) || atlas.size.h <= 0) {
          errors.push(`${label}: size.{w,h} must be positive integers`);
        } else if (actualSheetW !== null && (atlas.size.w !== actualSheetW || atlas.size.h !== actualSheetH)) {
          errors.push(`${label}: size (${atlas.size.w}x${atlas.size.h}) mismatches PNG IHDR (${actualSheetW}x${actualSheetH})`);
        }
      }

      // Animations schema validation (supports rect frames, index frames, start/count, row/count)
      if (!atlas.animations || typeof atlas.animations !== 'object' || Array.isArray(atlas.animations)) {
        errors.push(`${label}: animations must be a non-empty object`);
        continue;
      }
      const animEntries = Object.entries(atlas.animations);
      if (animEntries.length === 0) {
        errors.push(`${label}: animations object must not be empty`);
        continue;
      }

      for (const [animName, def] of animEntries) {
        if (!def || typeof def !== 'object') {
          errors.push(`${label}.animations.${animName}: must be an array or object`);
          continue;
        }
        const framesList = Array.isArray(def) ? def : Array.isArray(def.frames) ? def.frames : null;
        if (framesList) {
          if (framesList.length === 0) {
            errors.push(`${label}.animations.${animName}: frames array must not be empty`);
          }
          for (let i = 0; i < framesList.length; i++) {
            const f = framesList[i];
            if (Number.isInteger(f) && f >= 0) continue;
            if (f && typeof f === 'object') {
              const fw = f.w ?? f.width;
              const fh = f.h ?? f.height;
              if (!Number.isInteger(f.x) || f.x < 0 || !Number.isInteger(f.y) || f.y < 0 || !Number.isInteger(fw) || fw <= 0 || !Number.isInteger(fh) || fh <= 0) {
                errors.push(`${label}.animations.${animName}.frames[${i}]: invalid frame rect`);
              } else if (declaredW && declaredH && (f.x + fw > declaredW || f.y + fh > declaredH)) {
                errors.push(`${label}.animations.${animName}.frames[${i}]: rect exceeds sheet bounds ${declaredW}x${declaredH}`);
              }
              continue;
            }
            errors.push(`${label}.animations.${animName}.frames[${i}]: unsupported frame entry`);
          }
        } else {
          const validCount =
            (Number.isInteger(def.frames) && def.frames > 0) ||
            (Number.isInteger(def.start) && def.start >= 0 && Number.isInteger(def.count) && def.count > 0) ||
            (Number.isInteger(def.row) && def.row >= 0 && Number.isInteger(def.count) && def.count > 0);
          if (!validCount) {
            errors.push(`${label}.animations.${animName}: missing valid frames definition`);
          }
        }

        if (!Array.isArray(def)) {
          if (def.fps !== undefined && (typeof def.fps !== 'number' || !Number.isFinite(def.fps) || def.fps <= 0)) {
            errors.push(`${label}.animations.${animName}.fps: must be a positive finite number`);
          }
          if (def.loop !== undefined && typeof def.loop !== 'boolean') {
            errors.push(`${label}.animations.${animName}.loop: must be a boolean`);
          }
        }
      }
    }

    assert.equal(errors.length, 0, `Sprite atlas hygiene errors:\n${errors.join('\n')}`);
  });

  test('asset path hygiene self-test: rejects backslashes, traversal, duplicate slashes, protocols & duplicate prefixes', () => {
    assert.deepEqual(validateNormalizedAssetPath('/assets/art/title_bg.webp', 'good'), []);
    assert.deepEqual(validateNormalizedAssetPath('astronaut_sheet.png', 'rel'), []);
    assert.ok(validateNormalizedAssetPath('assets\\art\\bg.webp', 'win').length > 0);
    assert.ok(validateNormalizedAssetPath('../secret.json', 'trav').length > 0);
    assert.ok(validateNormalizedAssetPath('/assets//art/bg.webp', 'dupSlash').length > 0);
    assert.ok(validateNormalizedAssetPath('https://cdn.example.com/a.png', 'url').length > 0);
    assert.ok(validateNormalizedAssetPath('C:/assets/a.png', 'drive').length > 0);
    assert.ok(validateNormalizedAssetPath('/assets/assets/art/bg.webp', 'dupPrefix').length > 0);
  });
});

// ============================================================================
// 6. First-90s FTUE State Machine Contract Model
//    Strictly aligned with docs/v2.0-release-polish-spec.md (§1.1 & §1.2)
// ============================================================================
export const FTUE_SPEC = Object.freeze({
  TITLE_FADE_MS: 450,
  TITLE_FADE_REDUCED_MS: 200,
  BGM_TITLE_TO_SURFACE_MS: 1500,
  SWOOP_MS: 1400,
  SWOOP_REDUCED_MS: 300,
  SWOOP_INPUT_LOCK_MS: 900,
  IDLE_HINT_TIMEOUT_MS: 15000,
  IDLE_MOVE_TOLERANCE_PX: 6,
  IDLE_DISMISS_MOVE_PX: 8,
  IDLE_DISMISS_FADE_MS: 200,
  ELLA_POS: Object.freeze({ x: 126, y: 156 }),
  ELLA_INTERACT_DIST_PX: 28,
  PORTRAIT_CROSSFADE_MS: 160,
  OBS_BYPASS_ZONE: Object.freeze({ id: 'hw_zp_obs_bypass', xMin: 382, xMax: 416, yMin: 124, yMax: 158 }),
  GEO_SANCTUM_ZONE: Object.freeze({ id: 'hw_zp_geo_sanctum', xMin: 560, xMax: 596, yMin: 220, yMax: 256 }),
  PORTAL_BUBBLE_FADE_IN_MS: 220,
  PORTAL_BUBBLE_DISMISS_MS: 180,
  MIN_Z_CLEARANCE_PX: 18,
  Z_FOCUS_SHIFT_MS: 140,
  Z_AHA_PARTICLES: 8,
  Z_AHA_SHAKE_PX: 0.6,
  Z_AHA_SHAKE_MS: 120,
  Z_BLOCKED_SHAKE_PX: 1.2,
  Z_BLOCKED_SHAKE_MS: 90,
  Z_BLOCKED_FLASH_MS: 180,
  Z_BLOCKED_SFX_COOLDOWN_MS: 260,
  OBS_TERMINAL_POS: Object.freeze({ x: 452, y: 152 }),
  LAUNCH_CODE: '7319',
});

export const FTUE_STATES = Object.freeze({
  TITLE_LAUNCH: 'TITLE_LAUNCH',
  CAMPFIRE_WAKE: 'CAMPFIRE_WAKE',
  IDLE_EXPLORE: 'IDLE_EXPLORE',
  ELLA_WELCOME: 'ELLA_WELCOME',
  DEPTH_PORTAL_APPROACH: 'DEPTH_PORTAL_APPROACH',
  DEPTH_AHA: 'DEPTH_AHA',
  OBSERVATORY_GOAL: 'OBSERVATORY_GOAL',
  COMPLETE: 'COMPLETE',
});

export function createFtueStateMachine({
  shipLog = { loopCount: 1, hasLinkedStatue: false },
  settings = { ftueZDone: false, ftueWelcomePlayed: false, shakeIntensity: 1 },
  prefersReducedMotion = false,
  platform = 'pc',
} = {}) {
  const isVeteran = Boolean((shipLog?.loopCount ?? 1) > 1 || shipLog?.hasLinkedStatue);
  const reducedMotion = Boolean(prefersReducedMotion || settings?.shakeIntensity === 0);
  const shakeScale = reducedMotion ? 0 : Math.max(0, Math.min(1, Number.isFinite(settings?.shakeIntensity) ? settings.shakeIntensity : 1));

  let phase = FTUE_STATES.TITLE_LAUNCH;
  let elapsedMs = 0;
  let phaseElapsedMs = 0;
  let titleStarted = false;
  let titleFadeRemainingMs = 0;
  let swoopRemainingMs = 0;
  let inputLocked = true;
  let mode = 'TITLE';

  // Idle 15s move hint tracking
  let idleElapsedMs = 0;
  let totalDisplacementPx = 0;
  let hasEverMovedKey = false;
  let idleHintVisible = false;
  let idleHintDismissed = isVeteran; // veteran saves skip 15s move hint
  let idleHintDismissFadeMs = 0;

  // Ella dialogue & portrait tracking
  let dialogueOpen = false;
  let ellaPortrait = 'ella_portrait';
  let ellaEmotion = 'neutral';
  let ftueWelcomePlayed = Boolean(settings?.ftueWelcomePlayed);
  let ellaAutoTriggered = isVeteran || ftueWelcomePlayed;

  // Depth portal & Z-shift tracking
  let ftueZDone = Boolean(settings?.ftueZDone);
  let depthGuidePlayed = ftueZDone;
  let portalBubbleVisible = false;
  let portalBubbleFadeMs = 0;
  let activeZ = Z_SLICE_MAIN;
  let blockedSfxCooldownMs = 0;
  let lastBlockedFeedback = null;

  // Observatory terminal & completion tracking
  let launchCodeDiscovered = false;
  let logUnreadDot = false;

  const events = [];
  const emittedVoiceCounts = new Map();

  function recordVoice(voiceId) {
    emittedVoiceCounts.set(voiceId, (emittedVoiceCounts.get(voiceId) ?? 0) + 1);
    events.push({ type: 'voice', voiceId, atMs: elapsedMs, phase });
  }

  function startFromTitle({ triggerKey = 'click' } = {}) {
    if (phase !== FTUE_STATES.TITLE_LAUNCH || titleStarted) {
      return { accepted: false, reason: 'already_started', phase };
    }
    const validTriggers = new Set(['click', 'touch', 'Enter', 'Space']);
    if (!validTriggers.has(triggerKey)) {
      return { accepted: false, reason: 'invalid_trigger', phase };
    }
    titleStarted = true;
    titleFadeRemainingMs = reducedMotion ? FTUE_SPEC.TITLE_FADE_REDUCED_MS : FTUE_SPEC.TITLE_FADE_MS;
    events.push({ type: 'audio_unlock', atMs: elapsedMs });
    events.push({ type: 'sfx', id: 'sfx_ui_bell', gain: 0.70, atMs: elapsedMs });
    events.push({ type: 'bgm_crossfade', from: 'bgm_title', to: 'bgm_surface', durationMs: FTUE_SPEC.BGM_TITLE_TO_SURFACE_MS, atMs: elapsedMs });
    return { accepted: true, fadeMs: titleFadeRemainingMs, phase };
  }

  function isInsideZone(pos, zone) {
    if (!pos) return false;
    return pos.x >= zone.xMin && pos.x <= zone.xMax && pos.y >= zone.yMin && pos.y <= zone.yMax;
  }

  function step(dtMs, action = {}) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    elapsedMs += dt;
    phaseElapsedMs += dt;
    blockedSfxCooldownMs = Math.max(0, blockedSfxCooldownMs - dt);

    // Beat 1: Title fade-out -> Beat 2: Campfire Wake
    if (phase === FTUE_STATES.TITLE_LAUNCH) {
      if (titleStarted) {
        titleFadeRemainingMs = Math.max(0, titleFadeRemainingMs - dt);
        if (titleFadeRemainingMs === 0) {
          phase = FTUE_STATES.CAMPFIRE_WAKE;
          phaseElapsedMs = 0;
          mode = 'PLANET';
          swoopRemainingMs = reducedMotion ? FTUE_SPEC.SWOOP_REDUCED_MS : FTUE_SPEC.SWOOP_MS;
          inputLocked = true;
          events.push({ type: 'toast', text: '篝火旁醒来 · 往东找艾拉聊聊', fadeInMs: 220, durationMs: 3200, atMs: elapsedMs });
        }
      }
      return getState();
    }

    // Beat 2: Campfire Wake swoop (first 0.9s locked; directional key can interrupt after lock)
    if (phase === FTUE_STATES.CAMPFIRE_WAKE) {
      swoopRemainingMs = Math.max(0, swoopRemainingMs - dt);
      const lockWindowMs = Math.min(FTUE_SPEC.SWOOP_INPUT_LOCK_MS, reducedMotion ? FTUE_SPEC.SWOOP_REDUCED_MS : FTUE_SPEC.SWOOP_MS);
      if (phaseElapsedMs >= lockWindowMs) {
        inputLocked = false;
      }
      const wantsEarlyControl = !inputLocked && (Boolean(action.moveX) || Boolean(action.jump) || Boolean(action.jetpack));
      if (swoopRemainingMs === 0 || wantsEarlyControl) {
        swoopRemainingMs = 0;
        inputLocked = false;
        phase = FTUE_STATES.IDLE_EXPLORE;
        phaseElapsedMs = 0;
        events.push({ type: 'control_ready', atMs: elapsedMs });
      }
      return getState();
    }

    // Gameplay actions after control is handed to the player
    const movedDx = Math.abs(Number.isFinite(action.moveDxPx) ? action.moveDxPx : 0);
    if (movedDx > 0) totalDisplacementPx += movedDx;
    if (action.moveX || action.jump || action.jetpack || action.interact || action.zDir || action.sampleGun) {
      hasEverMovedKey = true;
    }

    // Beat 2B: 15s idle move hint (non-blocking, suppressed on veteran save or after first movement)
    if (!idleHintDismissed) {
      if (!idleHintVisible) {
        if (totalDisplacementPx < FTUE_SPEC.IDLE_MOVE_TOLERANCE_PX && !hasEverMovedKey) {
          idleElapsedMs += dt;
          if (idleElapsedMs >= FTUE_SPEC.IDLE_HINT_TIMEOUT_MS) {
            idleHintVisible = true;
            events.push({
              type: 'idle_move_hint_show',
              fadeInMs: 260,
              hintText: platform === 'mobile' ? '拖动左摇杆移动' : '[A / D] 移动 · [Space] 跳跃',
              atMs: elapsedMs,
            });
          }
        } else if (totalDisplacementPx >= FTUE_SPEC.IDLE_DISMISS_MOVE_PX || hasEverMovedKey) {
          idleHintDismissed = true;
        }
      } else if (totalDisplacementPx >= FTUE_SPEC.IDLE_DISMISS_MOVE_PX) {
        idleHintVisible = false;
        idleHintDismissed = true;
        idleHintDismissFadeMs = FTUE_SPEC.IDLE_DISMISS_FADE_MS;
        events.push({ type: 'idle_move_hint_dismiss', fadeOutMs: FTUE_SPEC.IDLE_DISMISS_FADE_MS, atMs: elapsedMs });
      }
    }

    // Beat 3: Ella welcome dialogue (proximity <= 28px or manual E interact)
    const pos = action.pos ?? null;
    if (pos) {
      const distElla = Math.hypot(pos.x - FTUE_SPEC.ELLA_POS.x, pos.y - FTUE_SPEC.ELLA_POS.y);
      const nearElla = distElla <= FTUE_SPEC.ELLA_INTERACT_DIST_PX;
      const shouldOpenAuto = nearElla && !ellaAutoTriggered;
      const shouldOpenManual = nearElla && Boolean(action.interact) && !dialogueOpen;

      if (shouldOpenAuto || shouldOpenManual) {
        dialogueOpen = true;
        ellaAutoTriggered = true;
        ellaEmotion = 'neutral';
        ellaPortrait = 'ella_portrait';
        if (phase === FTUE_STATES.IDLE_EXPLORE) {
          phase = FTUE_STATES.ELLA_WELCOME;
          phaseElapsedMs = 0;
        }
        if (!ftueWelcomePlayed) {
          ftueWelcomePlayed = true;
          recordVoice('ella_welcome');
        }
        events.push({ type: 'dialogue_open', emotion: ellaEmotion, portrait: ellaPortrait, crossfadeMs: FTUE_SPEC.PORTRAIT_CROSSFADE_MS, atMs: elapsedMs });
      }
    }

    if (dialogueOpen && action.dialogueChoice !== undefined) {
      const choiceMap = {
        1: { emotion: 'excited', portrait: 'ella_portrait_happy' },
        2: { emotion: 'ponder', portrait: 'ella_portrait_ponder' },
        3: { emotion: 'worried', portrait: 'ella_portrait_worried' },
      };
      const picked = choiceMap[action.dialogueChoice];
      if (picked) {
        ellaEmotion = picked.emotion;
        ellaPortrait = picked.portrait;
        events.push({
          type: 'dialogue_choice',
          choice: action.dialogueChoice,
          emotion: ellaEmotion,
          portrait: ellaPortrait,
          crossfadeMs: FTUE_SPEC.PORTRAIT_CROSSFADE_MS,
          sfx: 'sfx_ui_bell',
          sfxGain: 0.45,
          atMs: elapsedMs,
        });
      }
    }

    if (dialogueOpen && action.closeDialogue) {
      dialogueOpen = false;
      events.push({ type: 'dialogue_close', atMs: elapsedMs });
    }

    // Beat 4A: Approach Z-Passage (hw_zp_obs_bypass or any fallback Z-Passage if sand-bypassed)
    const inPortalZone =
      Boolean(action.inAnyZPassage) ||
      isInsideZone(pos, FTUE_SPEC.OBS_BYPASS_ZONE) ||
      isInsideZone(pos, FTUE_SPEC.GEO_SANCTUM_ZONE);

    if (inPortalZone && !ftueZDone && phase !== FTUE_STATES.COMPLETE) {
      if (!portalBubbleVisible) {
        portalBubbleVisible = true;
        portalBubbleFadeMs = FTUE_SPEC.PORTAL_BUBBLE_FADE_IN_MS;
        events.push({
          type: 'portal_bubble_show',
          fadeInMs: FTUE_SPEC.PORTAL_BUBBLE_FADE_IN_MS,
          label: platform === 'mobile' ? '▲ 摇杆上推 Z3' : '[W] 走入纵深',
          atMs: elapsedMs,
        });
      }
      if (!depthGuidePlayed) {
        depthGuidePlayed = true;
        ellaEmotion = 'ponder';
        ellaPortrait = 'ella_portrait_ponder';
        recordVoice('ella_guide_depth');
      }
      if (phase === FTUE_STATES.IDLE_EXPLORE || phase === FTUE_STATES.ELLA_WELCOME) {
        phase = FTUE_STATES.DEPTH_PORTAL_APPROACH;
        phaseElapsedMs = 0;
      }
    }

    // Beat 4B: First W/S Z-Slice Crossing ("Aha!") & Solid Wall Guard
    const zDir = action.zDir > 0 ? 1 : action.zDir < 0 ? -1 : 0;
    if (zDir !== 0) {
      const clearancePx = Number.isFinite(action.targetClearancePx) ? action.targetClearancePx : FTUE_SPEC.MIN_Z_CLEARANCE_PX;
      const targetZ = clampSliceZ(activeZ + zDir);
      if (targetZ !== activeZ) {
        if (clearancePx < FTUE_SPEC.MIN_Z_CLEARANCE_PX) {
          // Blocked by solid wall: probe ±0.22 & rebound; NEVER mark ftueZDone!
          const sfxPlayed = blockedSfxCooldownMs === 0;
          if (sfxPlayed) blockedSfxCooldownMs = FTUE_SPEC.Z_BLOCKED_SFX_COOLDOWN_MS;
          lastBlockedFeedback = {
            probeOffset: zDir * Z_BLOCKED_PROBE_LIMIT,
            flashMs: FTUE_SPEC.Z_BLOCKED_FLASH_MS,
            shakePx: FTUE_SPEC.Z_BLOCKED_SHAKE_PX * shakeScale,
            shakeMs: FTUE_SPEC.Z_BLOCKED_SHAKE_MS,
            sfxPlayed,
          };
          events.push({ type: 'z_shift_blocked', ...lastBlockedFeedback, atMs: elapsedMs });
        } else {
          activeZ = targetZ;
          if (!ftueZDone && phase !== FTUE_STATES.COMPLETE) {
            ftueZDone = true;
            if (portalBubbleVisible) {
              portalBubbleVisible = false;
              portalBubbleFadeMs = FTUE_SPEC.PORTAL_BUBBLE_DISMISS_MS;
              events.push({ type: 'portal_bubble_dismiss', fadeOutMs: FTUE_SPEC.PORTAL_BUBBLE_DISMISS_MS, atMs: elapsedMs });
            }
            phase = FTUE_STATES.DEPTH_AHA;
            phaseElapsedMs = 0;
            events.push({
              type: 'z_shift_aha',
              activeZ,
              sfx: 'sfx_z_shift',
              sfxGain: 0.78,
              focusShiftMs: FTUE_SPEC.Z_FOCUS_SHIFT_MS,
              particles: FTUE_SPEC.Z_AHA_PARTICLES,
              shakePx: FTUE_SPEC.Z_AHA_SHAKE_PX * shakeScale,
              shakeMs: FTUE_SPEC.Z_AHA_SHAKE_MS,
              atMs: elapsedMs,
            });
          } else if (phase === FTUE_STATES.DEPTH_AHA && activeZ === Z_SLICE_MAIN) {
            phase = FTUE_STATES.OBSERVATORY_GOAL;
            phaseElapsedMs = 0;
          }
        }
      }
    }

    // Beat 5: Observatory terminal (code 7319) -> COMPLETE
    if (action.readCodeTerminal && !launchCodeDiscovered) {
      launchCodeDiscovered = true;
      logUnreadDot = true;
      phase = FTUE_STATES.COMPLETE;
      phaseElapsedMs = 0;
      events.push({
        type: 'terminal_code_discovered',
        code: FTUE_SPEC.LAUNCH_CODE,
        sfx: 'sfx_ui_bell',
        atMs: elapsedMs,
      });
    }

    return getState();
  }

  function getState() {
    return {
      phase,
      mode,
      elapsedMs,
      phaseElapsedMs,
      inputLocked,
      reducedMotion,
      isVeteran,
      activeZ,
      idleHintVisible,
      idleHintDismissed,
      idleHintDismissFadeMs,
      dialogueOpen,
      ellaEmotion,
      ellaPortrait,
      ftueWelcomePlayed,
      ftueZDone,
      portalBubbleVisible,
      portalBubbleFadeMs,
      launchCodeDiscovered,
      logUnreadDot,
      lastBlockedFeedback,
      emittedVoiceCounts: Object.fromEntries(emittedVoiceCounts),
      events: [...events],
    };
  }

  return { startFromTitle, step, getState };
}

// ============================================================================
// 7. `eldorado_settings_v1` Persistence & Auto/High/Eco Quality Contract Model
//    Strictly aligned with docs/v2.0-release-polish-spec.md (§0.2 & §3.1)
// ============================================================================
export const SETTINGS_STORAGE_KEY = 'eldorado_settings_v1';
export const LEGACY_MUTE_STORAGE_KEY = 'eldorado_audio_muted';
export const LEGACY_AUDIO_PREFS_V2_KEY = 'eldorado_audio_prefs_v2';
export const SHIP_LOG_STORAGE_KEY = 'eldorado_ship_log_v1';

export const SETTINGS_ALLOWED_KEYS = Object.freeze([
  'version',
  'master',
  'bgm',
  'voice',
  'sfx',
  'muted',
  'subtitleEnabled',
  'subtitleSize',
  'shakeIntensity',
  'quality',
  'ftueZDone',
  'ftueWelcomePlayed',
]);

export const QUALITY_LEVELS = Object.freeze(['auto', 'high', 'eco']);
export const SUBTITLE_SIZES = Object.freeze(['standard', 'large']);
export const SHAKE_INTENSITIES = Object.freeze([1, 0.5, 0]);
export const VOLUME_SLIDER_STEP = 0.05;

export function createDefaultSettingsV1({ prefersReducedMotion = false } = {}) {
  return {
    version: 1,
    master: 0.85,
    bgm: 0.70,
    voice: 1.00,
    sfx: 0.85,
    muted: false,
    subtitleEnabled: true,
    subtitleSize: 'standard',
    shakeIntensity: prefersReducedMotion ? 0 : 1,
    quality: 'auto',
    ftueZDone: false,
    ftueWelcomePlayed: false,
  };
}

export function clampVolumeUnit(val, fallback) {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  if (val <= 0) return 0;
  if (val >= 1) return 1;
  return val;
}

export function snapVolumeStep(val, fallback = 0.85, step = VOLUME_SLIDER_STEP) {
  const clamped = clampVolumeUnit(val, fallback);
  const snapped = Math.round(clamped / step) * step;
  return Math.round(Math.max(0, Math.min(1, snapped)) * 100) / 100;
}

export function sanitizeSettingsV1(raw, { prefersReducedMotion = false } = {}) {
  const defaults = createDefaultSettingsV1({ prefersReducedMotion });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...defaults };
  }

  const pickOwn = (k) => (Object.prototype.hasOwnProperty.call(raw, k) ? raw[k] : undefined);
  const rawQuality = pickOwn('quality');
  const rawSubtitleSize = pickOwn('subtitleSize');
  const rawShake = pickOwn('shakeIntensity');

  // Construct strictly with the exact 12 whitelisted schema keys (zero dirty-field / prototype pollution)
  return {
    version: 1,
    master: clampVolumeUnit(pickOwn('master'), defaults.master),
    bgm: clampVolumeUnit(pickOwn('bgm'), defaults.bgm),
    voice: clampVolumeUnit(pickOwn('voice'), defaults.voice),
    sfx: clampVolumeUnit(pickOwn('sfx'), defaults.sfx),
    muted: typeof pickOwn('muted') === 'boolean' ? pickOwn('muted') : defaults.muted,
    subtitleEnabled: typeof pickOwn('subtitleEnabled') === 'boolean' ? pickOwn('subtitleEnabled') : defaults.subtitleEnabled,
    subtitleSize: SUBTITLE_SIZES.includes(rawSubtitleSize) ? rawSubtitleSize : defaults.subtitleSize,
    shakeIntensity: SHAKE_INTENSITIES.includes(rawShake) ? rawShake : defaults.shakeIntensity,
    quality: QUALITY_LEVELS.includes(rawQuality) ? rawQuality : defaults.quality,
    ftueZDone: typeof pickOwn('ftueZDone') === 'boolean' ? pickOwn('ftueZDone') : defaults.ftueZDone,
    ftueWelcomePlayed: typeof pickOwn('ftueWelcomePlayed') === 'boolean' ? pickOwn('ftueWelcomePlayed') : defaults.ftueWelcomePlayed,
  };
}

export function createSettingsStore(storageMap = new Map(), { prefersReducedMotion = false } = {}) {
  const readKey = (k) => (storageMap.has(k) ? storageMap.get(k) : null);
  const writeKey = (k, v) => storageMap.set(k, String(v));

  function load() {
    const rawV1 = readKey(SETTINGS_STORAGE_KEY);
    if (typeof rawV1 === 'string') {
      try {
        const parsed = JSON.parse(rawV1);
        const sanitized = sanitizeSettingsV1(parsed, { prefersReducedMotion });
        // Bidirectional check: if eldorado_audio_muted exists and was externally toggled, keep consistent on explicit sync
        return sanitized;
      } catch {
        return createDefaultSettingsV1({ prefersReducedMotion });
      }
    }

    // First boot migration from legacy eldorado_audio_prefs_v2 + eldorado_audio_muted
    const defaults = createDefaultSettingsV1({ prefersReducedMotion });
    let migrated = { ...defaults };
    let didMigrate = false;

    const rawLegacyV2 = readKey(LEGACY_AUDIO_PREFS_V2_KEY);
    if (typeof rawLegacyV2 === 'string') {
      try {
        const legacy = JSON.parse(rawLegacyV2);
        if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
          migrated = sanitizeSettingsV1(
            {
              ...defaults,
              master: legacy.master,
              bgm: legacy.bgm,
              voice: legacy.voice,
              sfx: legacy.sfx,
              quality: QUALITY_LEVELS.includes(legacy.quality) ? legacy.quality : 'auto',
            },
            { prefersReducedMotion }
          );
          didMigrate = true;
        }
      } catch {
        // Corrupted legacy JSON degrades cleanly to defaults
      }
    }

    const legacyMuted = readKey(LEGACY_MUTE_STORAGE_KEY);
    if (legacyMuted === '1' || legacyMuted === '0') {
      migrated.muted = legacyMuted === '1';
      didMigrate = true;
    }

    if (didMigrate) {
      save(migrated);
    }
    return migrated;
  }

  function save(settings) {
    const clean = sanitizeSettingsV1(settings, { prefersReducedMotion });
    writeKey(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    writeKey(LEGACY_MUTE_STORAGE_KEY, clean.muted ? '1' : '0');
    return clean;
  }

  let current = load();

  function setField(key, value) {
    if (!SETTINGS_ALLOWED_KEYS.includes(key) || key === 'version') {
      return { ...current };
    }
    const next = { ...current, [key]: value };
    current = save(next);
    return { ...current };
  }

  function handleKeyM({ inputFocused = false, modalFocused = false } = {}) {
    if (inputFocused || modalFocused) {
      return { toggled: false, muted: current.muted };
    }
    current = save({ ...current, muted: !current.muted });
    return { toggled: true, muted: current.muted };
  }

  function resetNewLoopShipLogOnly() {
    storageMap.delete(SHIP_LOG_STORAGE_KEY);
    return {
      shipLogPresent: storageMap.has(SHIP_LOG_STORAGE_KEY),
      settingsPreserved: storageMap.has(SETTINGS_STORAGE_KEY),
      settings: load(),
    };
  }

  return {
    get: () => ({ ...current }),
    load,
    save: (s) => {
      current = save(s);
      return { ...current };
    },
    setField,
    handleKeyM,
    resetNewLoopShipLogOnly,
  };
}

export const QUALITY_PROFILE_MATRIX = Object.freeze({
  high: Object.freeze({
    particleScale: 1.0,
    envParticlesMax: 32,
    endingParticlesMax: 190,
    zSubSimHz: 30,
    zChuteSimHz: 30,
    showZPlus2Bg: true,
    terrainEdgeLut: true,
    lightingRays: 64,
    maxDpr: 2.0,
    shadowBlur: 0,
  }),
  eco: Object.freeze({
    particleScale: 0.45,
    envParticlesMax: 14,
    endingParticlesMax: 84,
    zSubSimHz: 12,
    zChuteSimHz: 30,
    showZPlus2Bg: false,
    terrainEdgeLut: false,
    lightingRays: 36,
    maxDpr: 1.25,
    shadowBlur: 0,
  }),
});

export function createAutoQualityController({ mode = 'auto' } = {}) {
  let qualityMode = QUALITY_LEVELS.includes(mode) ? mode : 'auto';
  let activeTier = qualityMode === 'eco' ? 'eco' : 'high';
  let lowFpsAccumSec = 0;
  let highFpsAccumSec = 0;
  let ecoLockRemainingSec = 0;
  let roundTrips = 0;
  let lockedInEco = false;

  function setMode(nextMode) {
    qualityMode = QUALITY_LEVELS.includes(nextMode) ? nextMode : 'auto';
    if (qualityMode === 'high') activeTier = 'high';
    else if (qualityMode === 'eco') activeTier = 'eco';
    else activeTier = lockedInEco ? 'eco' : 'high';
    lowFpsAccumSec = 0;
    highFpsAccumSec = 0;
    return getState();
  }

  function sample(avgFps, dtSec, { paused = false, hidden = false } = {}) {
    const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0);
    if (qualityMode !== 'auto' || paused || hidden || !Number.isFinite(avgFps) || dt === 0) {
      return getState();
    }

    if (ecoLockRemainingSec > 0) {
      ecoLockRemainingSec = Math.max(0, ecoLockRemainingSec - dt);
    }

    if (activeTier === 'high') {
      if (avgFps < 48) {
        lowFpsAccumSec += dt;
        if (lowFpsAccumSec >= 3.0) {
          activeTier = 'eco';
          lowFpsAccumSec = 0;
          highFpsAccumSec = 0;
          ecoLockRemainingSec = 5.0;
        }
      } else {
        lowFpsAccumSec = 0;
      }
    } else if (!lockedInEco) {
      if (ecoLockRemainingSec === 0 && avgFps > 57) {
        highFpsAccumSec += dt;
        if (highFpsAccumSec >= 5.0) {
          roundTrips += 1;
          if (roundTrips >= 3) {
            // Session cap reached (3 round-trips -> lock Eco for smooth framerate)
            activeTier = 'eco';
            lockedInEco = true;
          } else {
            activeTier = 'high';
          }
          highFpsAccumSec = 0;
          lowFpsAccumSec = 0;
        }
      } else {
        highFpsAccumSec = 0;
      }
    }

    return getState();
  }

  function getState() {
    return {
      mode: qualityMode,
      activeTier,
      profile: QUALITY_PROFILE_MATRIX[activeTier],
      ecoLockRemainingSec,
      roundTrips,
      lockedInEco,
    };
  }

  return { setMode, sample, getState };
}

// ============================================================================
// 8. True Ending 3-Act Timeline Pure Logic Contract Model
//    Strictly aligned with docs/v2.0-release-polish-spec.md (§2.4 & §3.1)
// ============================================================================
export const TRUE_ENDING_TIMELINE_SPEC = Object.freeze({
  TOTAL_SEC: 14.50,
  ACT1_END_SEC: 2.05,
  ACT2_END_SEC: 6.20,
  ACT3_END_SEC: 14.50,
  LETTERBOX_PCT: 10,
  LETTERBOX_OPEN_MS: 400,
  BGM_FADEOUT_MS: 800,
  SYMPHONY_START_SEC: 0.04,
  SYMPHONY_PAD_SEC: 2.02,
  VOICE_START_SEC: 2.45,
  VOICE_DURATION_SEC: 6.87,
  VOICE_END_SEC: 9.32,
  VOICE_DUCK_TARGET: 0.55,
  SUBTITLE_ACT1_START: 0.15,
  SUBTITLE_ACT1_END: 2.00,
  SUBTITLE_ACT2_START: 2.45,
  SUBTITLE_ACT2_END: 6.05,
  SUBTITLE_ACT3_START: 6.20,
  SUBTITLE_ACT3_END: 9.95,
  SEAL_SFX_SEC: 1.50,
  WHITEOUT_RAMP_START_SEC: 1.50,
  WHITEOUT_HOLD_START_SEC: 1.65,
  WHITEOUT_HOLD_END_SEC: 2.05,
  WHITEOUT_FADEOUT_END_SEC: 2.65,
  CG_DAWN_FADEIN_MS: 900,
  ELLA_HAPPY_SEC: 7.60,
  PANEL_REVEAL_SEC: 10.20,
  SKIP_LOCK_SEC: 3.00,
  SKIP_HOLD_REQUIRED_MS: 1200,
  SKIP_AUDIO_FADEOUT_MS: 180,
  EXIT_CAMPFIRE_BGM_FADE_MS: 1400,
  EXIT_TITLE_BGM_FADE_MS: 1200,
});

export const TRUE_ENDING_CUES = Object.freeze([
  { id: 'bgm_fadeout', atSec: 0.00, kind: 'audio', durationMs: 800 },
  { id: 'letterbox_open', atSec: 0.00, kind: 'ui', pct: 10, durationMs: 400 },
  { id: 'cg_supernova_enter', atSec: 0.00, kind: 'cg', asset: 'cg_supernova', durationMs: 400 },
  { id: 'symphony_start', atSec: 0.04, kind: 'audio', track: 'ending_symphony_true' },
  { id: 'subtitle_act1', atSec: 0.15, kind: 'subtitle', text: '青、金、紫三道核心流光撞进发红的太阳，四段频率扣成了完整的环……', endSec: 2.00 },
  { id: 'sfx_seal_unlock', atSec: 1.50, kind: 'sfx', asset: 'sfx_seal_unlock', gain: 0.65 },
  { id: 'symphony_pad_bloom', atSec: 2.02, kind: 'audio', section: 'cmaj9_pad' },
  { id: 'act2_rebirth_enter', atSec: 2.05, kind: 'stage', act: 2 },
  { id: 'cg_supernova_unload', atSec: 2.05, kind: 'cg', asset: 'cg_supernova', action: 'unload' },
  { id: 'voice_ending_true_start', atSec: 2.45, kind: 'voice', asset: 'ending_true', priority: 'P0', duckTarget: 0.55 },
  { id: 'subtitle_act2', atSec: 2.45, kind: 'subtitle', text: '循环终于落幕了。屏息后的纯白散开——新的星海正在点亮。', endSec: 6.05 },
  { id: 'act3_dawn_enter', atSec: 6.20, kind: 'stage', act: 3 },
  { id: 'cg_ending_true_enter', atSec: 6.20, kind: 'cg', asset: 'cg_ending_true', durationMs: 900 },
  { id: 'subtitle_act3', atSec: 6.20, kind: 'subtitle', text: '看啊，这簇篝火永远不会熄灭——明天真的来了。', endSec: 9.95 },
  { id: 'portrait_ella_happy_enter', atSec: 7.60, kind: 'portrait', asset: 'ella_portrait_happy', durationMs: 450 },
  { id: 'voice_ending_true_end', atSec: 9.32, kind: 'voice', asset: 'ending_true', action: 'end', releaseMs: 900 },
  { id: 'subtitle_fadeout', atSec: 9.95, kind: 'fadeout', target: 'subtitle', durationMs: 400 },
  { id: 'ending_panel_reveal', atSec: 10.20, kind: 'ui', panel: 'true-ending', durationMs: 500 },
  { id: 'timeline_complete', atSec: 14.50, kind: 'stage', action: 'complete' },
]);

export function computeTrueEndingVisualAt(elapsedSec, { reducedMotion = false } = {}) {
  const t = Math.max(0, Math.min(TRUE_ENDING_TIMELINE_SPEC.TOTAL_SEC, Number.isFinite(elapsedSec) ? elapsedSec : 0));

  let act = 1;
  let actName = 'ACT1_CRITICAL';
  let actProgress = 0;
  if (t < TRUE_ENDING_TIMELINE_SPEC.ACT1_END_SEC) {
    act = 1;
    actName = 'ACT1_CRITICAL';
    actProgress = t / TRUE_ENDING_TIMELINE_SPEC.ACT1_END_SEC;
  } else if (t < TRUE_ENDING_TIMELINE_SPEC.ACT2_END_SEC) {
    act = 2;
    actName = 'ACT2_REBIRTH';
    actProgress = (t - TRUE_ENDING_TIMELINE_SPEC.ACT1_END_SEC) / (TRUE_ENDING_TIMELINE_SPEC.ACT2_END_SEC - TRUE_ENDING_TIMELINE_SPEC.ACT1_END_SEC);
  } else {
    act = 3;
    actName = 'ACT3_DAWN_FINALE';
    actProgress = (t - TRUE_ENDING_TIMELINE_SPEC.ACT2_END_SEC) / (TRUE_ENDING_TIMELINE_SPEC.ACT3_END_SEC - TRUE_ENDING_TIMELINE_SPEC.ACT2_END_SEC);
  }

  // Whiteout flash curve (exact match to EndingScene.ts + reduced-motion warm gold downgrade)
  let whiteoutAlpha = 0;
  if (t >= 1.50 && t < 1.65) {
    whiteoutAlpha = (t - 1.50) / 0.15;
  } else if (t >= 1.65 && t <= 2.05) {
    whiteoutAlpha = 1.0;
  } else if (t > 2.05 && t <= 2.65) {
    const u = (t - 2.05) / 0.60;
    whiteoutAlpha = 1 - u * u * (3 - 2 * u);
  }
  const flashColor = reducedMotion ? '#ffe4a8' : '#ffffff';
  const effectiveFlashAlpha = reducedMotion ? Math.min(0.55, whiteoutAlpha * 0.55) : whiteoutAlpha;

  // Ken Burns scales (frozen at 1.00 under reducedMotion)
  const supernovaScale = reducedMotion ? 1.0 : 1.0 + 0.07 * Math.min(1, t / 1.65);
  const dawnScale =
    t < 6.20 || reducedMotion
      ? 1.0
      : 1.06 - 0.06 * Math.min(1, (t - 6.20) / 6.0);

  return {
    elapsedSec: t,
    progress: t / TRUE_ENDING_TIMELINE_SPEC.TOTAL_SEC,
    act,
    actName,
    actProgress: Math.max(0, Math.min(1, actProgress)),
    cgSupernovaOpacity: t < 2.05 ? Math.min(0.68, (t / 0.40) * 0.68) : 0,
    cgEndingTrueOpacity: t >= 6.20 ? Math.min(1.0, (t - 6.20) / 0.90) : 0,
    flashColor,
    effectiveFlashAlpha,
    supernovaScale,
    dawnScale,
  };
}

export function createTrueEndingTimeline({ reducedMotion = false } = {}) {
  let elapsedSec = 0;
  let nextCueIdx = 0;
  let gameplayInputLocked = true;
  let letterboxPct = TRUE_ENDING_TIMELINE_SPEC.LETTERBOX_PCT;
  let skipHoldMs = 0;
  let skipped = false;
  let completed = false;
  let panelRevealed = false;
  let exitOutcome = null;

  const firedCues = [];
  const firedIds = new Set();

  function emitCue(cue) {
    if (firedIds.has(cue.id)) return;
    firedIds.add(cue.id);
    firedCues.push({ ...cue, triggeredAtSec: elapsedSec });
    if (cue.id === 'ending_panel_reveal') panelRevealed = true;
    if (cue.id === 'timeline_complete') completed = true;
  }

  function flushDueCues() {
    while (nextCueIdx < TRUE_ENDING_CUES.length && TRUE_ENDING_CUES[nextCueIdx].atSec <= elapsedSec + 1e-9) {
      emitCue(TRUE_ENDING_CUES[nextCueIdx]);
      nextCueIdx++;
    }
  }

  // Emit t=0 entry cues immediately upon timeline creation
  flushDueCues();

  function tick(dtSec, { holdSkip = false } = {}) {
    const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0);
    if (skipped || completed || exitOutcome !== null) {
      return getState();
    }

    elapsedSec = Math.min(TRUE_ENDING_TIMELINE_SPEC.TOTAL_SEC, elapsedSec + dt);
    flushDueCues();

    // Skip protection: strictly locked before T=3.0s; requires 1200ms continuous hold after T>=3.0s
    if (elapsedSec < TRUE_ENDING_TIMELINE_SPEC.SKIP_LOCK_SEC) {
      skipHoldMs = 0;
    } else if (holdSkip) {
      skipHoldMs += dt * 1000;
      if (skipHoldMs >= TRUE_ENDING_TIMELINE_SPEC.SKIP_HOLD_REQUIRED_MS) {
        skipped = true;
        completed = true;
        panelRevealed = true;
        skipHoldMs = TRUE_ENDING_TIMELINE_SPEC.SKIP_HOLD_REQUIRED_MS;
        emitCue({
          id: 'skip_settled',
          atSec: elapsedSec,
          kind: 'skip',
          audioFadeOutMs: TRUE_ENDING_TIMELINE_SPEC.SKIP_AUDIO_FADEOUT_MS,
          cgSettled: 'cg_ending_true',
          panelRevealed: true,
        });
      }
    } else {
      // Smoothly reset hold progress to 0 upon early release
      skipHoldMs = 0;
    }

    return getState();
  }

  function finishExit(action) {
    if (exitOutcome !== null) {
      return { accepted: false, reason: 'already_exited', exitOutcome };
    }
    if (!panelRevealed && !completed && !skipped) {
      return { accepted: false, reason: 'panel_not_ready', exitOutcome: null };
    }
    if (action !== 'return_campfire' && action !== 'return_title') {
      return { accepted: false, reason: 'invalid_exit_action', exitOutcome: null };
    }

    const bgmTarget = action === 'return_campfire' ? 'bgm_surface' : 'bgm_title';
    const bgmFadeInMs =
      action === 'return_campfire'
        ? TRUE_ENDING_TIMELINE_SPEC.EXIT_CAMPFIRE_BGM_FADE_MS
        : TRUE_ENDING_TIMELINE_SPEC.EXIT_TITLE_BGM_FADE_MS;

    letterboxPct = 0;
    gameplayInputLocked = false;
    exitOutcome = {
      action,
      sfx: 'sfx_ui_bell',
      bgmTarget,
      bgmFadeInMs,
      letterboxPct: 0,
      gameplayInputLocked: false,
    };
    return { accepted: true, exitOutcome };
  }

  function getState() {
    const visual = skipped
      ? {
          ...computeTrueEndingVisualAt(TRUE_ENDING_TIMELINE_SPEC.TOTAL_SEC, { reducedMotion }),
          cgSupernovaOpacity: 0,
          cgEndingTrueOpacity: 1,
          dawnScale: 1.0,
          effectiveFlashAlpha: 0,
        }
      : computeTrueEndingVisualAt(elapsedSec, { reducedMotion });

    return {
      ...visual,
      gameplayInputLocked,
      letterboxPct,
      skipUnlocked: elapsedSec >= TRUE_ENDING_TIMELINE_SPEC.SKIP_LOCK_SEC,
      skipHoldMs,
      skipProgress: Math.min(1, skipHoldMs / TRUE_ENDING_TIMELINE_SPEC.SKIP_HOLD_REQUIRED_MS),
      skipped,
      completed,
      panelRevealed,
      exitOutcome,
      firedCues: [...firedCues],
    };
  }

  return { tick, finishExit, getState };
}

// ============================================================================
// NEW TEST SUITES [6], [7], [8] — Aligned with docs/v2.0-release-polish-spec.md
// ============================================================================

describe('v2.0 Contract [6] First-90s FTUE state machine, idle hint, Z-shift Aha! & veteran/reduced-motion rules', () => {
  test('walks through full 90s FTUE progression (Title -> Wake -> Ella -> Portal -> Z-Shift Aha! -> Code 7319 Complete)', () => {
    const ftue = createFtueStateMachine({ platform: 'pc' });
    assert.equal(ftue.getState().phase, FTUE_STATES.TITLE_LAUNCH);
    assert.equal(ftue.getState().inputLocked, true);

    // Beat 1: Title launch (450ms fade + sfx_ui_bell + 1500ms BGM crossfade)
    assert.equal(ftue.startFromTitle({ triggerKey: 'invalid' }).accepted, false);
    const launch = ftue.startFromTitle({ triggerKey: 'Enter' });
    assert.equal(launch.accepted, true);
    assert.equal(launch.fadeMs, 450);
    // Double-click start is idempotent
    assert.equal(ftue.startFromTitle({ triggerKey: 'click' }).accepted, false);

    ftue.step(450);
    assert.equal(ftue.getState().phase, FTUE_STATES.CAMPFIRE_WAKE);
    assert.equal(ftue.getState().mode, 'PLANET');
    assert.equal(ftue.getState().inputLocked, true);

    // Beat 2: First 0.9s input lock prevents accidental jump; directional input after 900ms hands control over
    ftue.step(500, { jump: true });
    assert.equal(ftue.getState().inputLocked, true);
    assert.equal(ftue.getState().phase, FTUE_STATES.CAMPFIRE_WAKE);

    ftue.step(450, { moveX: 1, moveDxPx: 10 });
    assert.equal(ftue.getState().inputLocked, false);
    assert.equal(ftue.getState().phase, FTUE_STATES.IDLE_EXPLORE);

    // Beat 3: Approach npc_ela (126, 156) within <= 28px -> neutral + ella_welcome, choices switch excited/ponder/worried
    ftue.step(500, { pos: { x: 112, y: 156 }, moveX: 1, moveDxPx: 14 });
    let st = ftue.getState();
    assert.equal(st.phase, FTUE_STATES.ELLA_WELCOME);
    assert.equal(st.dialogueOpen, true);
    assert.equal(st.ellaEmotion, 'neutral');
    assert.equal(st.ellaPortrait, 'ella_portrait');
    assert.equal(st.ftueWelcomePlayed, true);
    assert.equal(st.emittedVoiceCounts.ella_welcome, 1);

    ftue.step(200, { dialogueChoice: 1 });
    assert.equal(ftue.getState().ellaEmotion, 'excited');
    assert.equal(ftue.getState().ellaPortrait, 'ella_portrait_happy');
    ftue.step(200, { dialogueChoice: 3 });
    assert.equal(ftue.getState().ellaEmotion, 'worried');
    assert.equal(ftue.getState().ellaPortrait, 'ella_portrait_worried');
    ftue.step(200, { dialogueChoice: 2 });
    assert.equal(ftue.getState().ellaEmotion, 'ponder');
    assert.equal(ftue.getState().ellaPortrait, 'ella_portrait_ponder');
    ftue.step(100, { closeDialogue: true });
    assert.equal(ftue.getState().dialogueOpen, false);

    // Beat 4A: Enter hw_zp_obs_bypass (382..416, 124..158) -> W bubble (220ms) + ella_guide_depth
    ftue.step(1000, { pos: { x: 400, y: 140 }, moveX: 1, moveDxPx: 12 });
    st = ftue.getState();
    assert.equal(st.phase, FTUE_STATES.DEPTH_PORTAL_APPROACH);
    assert.equal(st.portalBubbleVisible, true);
    assert.equal(st.portalBubbleFadeMs, 220);
    assert.equal(st.emittedVoiceCounts.ella_guide_depth, 1);

    // Beat 4B: Press W with >= 18px clearance -> Z=3 Aha! burst (140ms focus, 8 particles, 0.6px shake, ftueZDone=true)
    ftue.step(200, { pos: { x: 400, y: 140 }, zDir: +1, targetClearancePx: 24 });
    st = ftue.getState();
    assert.equal(st.phase, FTUE_STATES.DEPTH_AHA);
    assert.equal(st.activeZ, 3);
    assert.equal(st.ftueZDone, true);
    assert.equal(st.portalBubbleVisible, false);
    assert.equal(st.portalBubbleFadeMs, 180);
    const ahaEvt = st.events.find((e) => e.type === 'z_shift_aha');
    assert.ok(ahaEvt);
    assert.equal(ahaEvt.sfx, 'sfx_z_shift');
    assert.equal(ahaEvt.focusShiftMs, 140);
    assert.equal(ahaEvt.particles, 8);
    assert.equal(ahaEvt.shakePx, 0.6);

    // Step back to Z=2 at observatory atrium -> OBSERVATORY_GOAL -> Read code terminal 7319 -> COMPLETE
    ftue.step(300, { pos: { x: 428, y: 140 }, zDir: -1, targetClearancePx: 24 });
    assert.equal(ftue.getState().phase, FTUE_STATES.OBSERVATORY_GOAL);
    assert.equal(ftue.getState().activeZ, 2);

    ftue.step(300, { pos: { x: 452, y: 152 }, readCodeTerminal: true });
    st = ftue.getState();
    assert.equal(st.phase, FTUE_STATES.COMPLETE);
    assert.equal(st.launchCodeDiscovered, true);
    assert.equal(st.logUnreadDot, true);
    assert.ok(st.events.some((e) => e.type === 'terminal_code_discovered' && e.code === '7319'));
  });

  test('triggers 15s idle move hint on no-input standstill and dismisses permanently in 200ms after >=8px movement', () => {
    const ftue = createFtueStateMachine({ platform: 'mobile' });
    ftue.startFromTitle({ triggerKey: 'touch' });
    ftue.step(450);
    ftue.step(1400); // complete swoop cleanly without pressing any key
    assert.equal(ftue.getState().phase, FTUE_STATES.IDLE_EXPLORE);
    assert.equal(ftue.getState().idleHintVisible, false);

    // 14.9s standstill (< 6px drift): hint still hidden
    ftue.step(14900, { moveDxPx: 5 });
    assert.equal(ftue.getState().idleHintVisible, false);

    // Cross 15.0s threshold -> mobile pulse hint appears with zero voice interruption
    ftue.step(100);
    let st = ftue.getState();
    assert.equal(st.idleHintVisible, true);
    assert.deepEqual(st.emittedVoiceCounts, {});
    const showEvt = st.events.find((e) => e.type === 'idle_move_hint_show');
    assert.equal(showEvt.hintText, '拖动左摇杆移动');

    // Moving >= 8px dismisses hint within 200ms; subsequent 20s idle NEVER re-triggers it
    ftue.step(100, { moveX: 1, moveDxPx: 8 });
    st = ftue.getState();
    assert.equal(st.idleHintVisible, false);
    assert.equal(st.idleHintDismissed, true);
    assert.equal(st.idleHintDismissFadeMs, 200);

    ftue.step(20000);
    assert.equal(ftue.getState().idleHintVisible, false);
    assert.equal(ftue.getState().events.filter((e) => e.type === 'idle_move_hint_show').length, 1);
  });

  test('guards solid-wall Z-shift (<18px) against false ftueZDone, supports sand-bypass fallback & prevents re-entry duplicates', () => {
    const ftue = createFtueStateMachine();
    ftue.startFromTitle({ triggerKey: 'Space' });
    ftue.step(450);
    ftue.step(1400);

    // Player uses sample gun to vacuum sand & skips hw_zp_obs_bypass -> ftueZDone remains false
    ftue.step(200, { pos: { x: 405, y: 150 }, sampleGun: 'vacuum' });
    assert.equal(ftue.getState().ftueZDone, false);

    // Later approaches hw_zp_geo_sanctum -> reuses 220ms bubble + single ella_guide_depth
    ftue.step(200, { pos: { x: 575, y: 240 } });
    assert.equal(ftue.getState().portalBubbleVisible, true);
    assert.equal(ftue.getState().emittedVoiceCounts.ella_guide_depth, 1);

    // Leave and re-enter portal multiple times -> ZERO duplicate ella_guide_depth playback
    ftue.step(200, { pos: { x: 500, y: 240 } });
    ftue.step(200, { pos: { x: 575, y: 240 } });
    assert.equal(ftue.getState().emittedVoiceCounts.ella_guide_depth, 1);

    // Attempt W into solid wall (clearance 10px < 18px): probe ±0.22 + 260ms SFX cooldown, ftueZDone stays false
    ftue.step(50, { pos: { x: 575, y: 240 }, zDir: +1, targetClearancePx: 10 });
    let st = ftue.getState();
    assert.equal(st.ftueZDone, false);
    assert.equal(st.activeZ, 2);
    assert.equal(st.lastBlockedFeedback.probeOffset, 0.22);
    assert.equal(st.lastBlockedFeedback.sfxPlayed, true);

    // Immediate retry within 260ms throttles SFX
    ftue.step(100, { pos: { x: 575, y: 240 }, zDir: +1, targetClearancePx: 10 });
    assert.equal(ftue.getState().lastBlockedFeedback.sfxPlayed, false);

    // Valid crossing sets ftueZDone = true; re-entering portal afterward never re-shows bubble
    ftue.step(200, { pos: { x: 575, y: 240 }, zDir: +1, targetClearancePx: 20 });
    assert.equal(ftue.getState().ftueZDone, true);
    assert.equal(ftue.getState().portalBubbleVisible, false);

    ftue.step(200, { pos: { x: 400, y: 140 } });
    assert.equal(ftue.getState().portalBubbleVisible, false);
    assert.equal(ftue.getState().emittedVoiceCounts.ella_guide_depth, 1);
  });

  test('applies veteran-save streamlining (keeps first-time Z bubble if upgrading) and reduced-motion timings/zero shake', () => {
    const veteran = createFtueStateMachine({
      shipLog: { loopCount: 3, hasLinkedStatue: true },
      settings: { ftueZDone: false, ftueWelcomePlayed: false, shakeIntensity: 0 },
      prefersReducedMotion: true,
    });

    // Reduced-motion title fade (200ms) & swoop (300ms)
    const launch = veteran.startFromTitle({ triggerKey: 'click' });
    assert.equal(launch.fadeMs, 200);
    veteran.step(200);
    assert.equal(veteran.getState().phase, FTUE_STATES.CAMPFIRE_WAKE);
    veteran.step(300);
    assert.equal(veteran.getState().phase, FTUE_STATES.IDLE_EXPLORE);

    // Veteran skips 15s idle move hint and skips auto ella_welcome
    veteran.step(16000);
    assert.equal(veteran.getState().idleHintVisible, false);
    veteran.step(100, { pos: { x: 120, y: 156 } });
    assert.equal(veteran.getState().dialogueOpen, false);
    assert.equal(veteran.getState().emittedVoiceCounts.ella_welcome, undefined);

    // Upgrading veteran with ftueZDone=false still gets single-time W bubble + ella_guide_depth, with 0 shake
    veteran.step(100, { pos: { x: 400, y: 140 } });
    assert.equal(veteran.getState().portalBubbleVisible, true);
    assert.equal(veteran.getState().emittedVoiceCounts.ella_guide_depth, 1);

    veteran.step(100, { pos: { x: 400, y: 140 }, zDir: +1, targetClearancePx: 22 });
    const ahaEvt = veteran.getState().events.find((e) => e.type === 'z_shift_aha');
    assert.equal(ahaEvt.shakePx, 0);
    assert.equal(veteran.getState().ftueZDone, true);
  });
});

describe('v2.0 Contract [7] eldorado_settings_v1 persistence, clamping, corruption recovery & quality matrix', () => {
  test('enforces exact 12-key schema defaults, prefers-reduced-motion default, round-trip & ShipLog decoupling', () => {
    const defNormal = createDefaultSettingsV1({ prefersReducedMotion: false });
    const defReduced = createDefaultSettingsV1({ prefersReducedMotion: true });

    assert.deepEqual(Object.keys(defNormal).sort(), [...SETTINGS_ALLOWED_KEYS].sort());
    assert.equal(defNormal.version, 1);
    assert.equal(defNormal.master, 0.85);
    assert.equal(defNormal.bgm, 0.70);
    assert.equal(defNormal.voice, 1.00);
    assert.equal(defNormal.sfx, 0.85);
    assert.equal(defNormal.muted, false);
    assert.equal(defNormal.subtitleEnabled, true);
    assert.equal(defNormal.subtitleSize, 'standard');
    assert.equal(defNormal.shakeIntensity, 1);
    assert.equal(defReduced.shakeIntensity, 0);
    assert.equal(defNormal.quality, 'auto');
    assert.equal(defNormal.ftueZDone, false);
    assert.equal(defNormal.ftueWelcomePlayed, false);

    // Round-trip persistence + ShipLog v7 strict decoupling on new-loop reset
    const storage = new Map();
    storage.set(SHIP_LOG_STORAGE_KEY, JSON.stringify({ version: 7, loopCount: 4 }));
    const store = createSettingsStore(storage);
    store.save({
      ...defNormal,
      master: 0.60,
      bgm: 0.45,
      voice: 0.90,
      sfx: 0.50,
      muted: true,
      subtitleEnabled: false,
      subtitleSize: 'large',
      shakeIntensity: 0.5,
      quality: 'eco',
      ftueZDone: true,
      ftueWelcomePlayed: true,
    });

    const reloaded = createSettingsStore(storage).get();
    assert.deepEqual(reloaded, {
      version: 1,
      master: 0.60,
      bgm: 0.45,
      voice: 0.90,
      sfx: 0.50,
      muted: true,
      subtitleEnabled: false,
      subtitleSize: 'large',
      shakeIntensity: 0.5,
      quality: 'eco',
      ftueZDone: true,
      ftueWelcomePlayed: true,
    });
    assert.equal(storage.get(LEGACY_MUTE_STORAGE_KEY), '1');

    // Resetting new loop clears ONLY eldorado_ship_log_v1 and preserves eldorado_settings_v1 intact
    const resetRes = store.resetNewLoopShipLogOnly();
    assert.equal(resetRes.shipLogPresent, false);
    assert.equal(resetRes.settingsPreserved, true);
    assert.deepEqual(resetRes.settings, reloaded);
  });

  test('clamps volume sliders, enforces 5% step snapping, syncs KeyM/eldorado_audio_muted & migrates legacy v2 prefs', () => {
    // Slider clamping & 5% stepping
    assert.equal(clampVolumeUnit(-0.5, 0.85), 0);
    assert.equal(clampVolumeUnit(-Infinity, 0.85), 0);
    assert.equal(clampVolumeUnit(1.5, 0.85), 1);
    assert.equal(clampVolumeUnit(Infinity, 0.85), 1);
    assert.equal(clampVolumeUnit(NaN, 0.70), 0.70);
    assert.equal(clampVolumeUnit('0.4', 0.70), 0.70);
    assert.equal(snapVolumeStep(0.73), 0.75);
    assert.equal(snapVolumeStep(0.02), 0);
    assert.equal(snapVolumeStep(1.2), 1);

    // First-boot auto-migration from eldorado_audio_prefs_v2 + eldorado_audio_muted
    const storage = new Map();
    storage.set(
      LEGACY_AUDIO_PREFS_V2_KEY,
      JSON.stringify({ master: 0.95, bgm: 0.40, voice: 1.5, sfx: -0.2, quality: 'high', extraJunk: 'drop-me' })
    );
    storage.set(LEGACY_MUTE_STORAGE_KEY, '1');

    const store = createSettingsStore(storage);
    const migrated = store.get();
    assert.equal(migrated.master, 0.95);
    assert.equal(migrated.bgm, 0.40);
    assert.equal(migrated.voice, 1.00);
    assert.equal(migrated.sfx, 0.00);
    assert.equal(migrated.muted, true);
    assert.equal(migrated.quality, 'high');
    assert.equal(Object.prototype.hasOwnProperty.call(migrated, 'extraJunk'), false);
    assert.equal(storage.has(SETTINGS_STORAGE_KEY), true);

    // KeyM toggles mute + syncs eldorado_audio_muted while preserving slider values; ignored when input/modal focused
    assert.equal(store.handleKeyM({ inputFocused: true }).toggled, false);
    assert.equal(store.handleKeyM({ modalFocused: true }).toggled, false);
    assert.equal(store.get().muted, true);

    const unmuted = store.handleKeyM();
    assert.equal(unmuted.toggled, true);
    assert.equal(unmuted.muted, false);
    assert.equal(storage.get(LEGACY_MUTE_STORAGE_KEY), '0');
    assert.equal(store.get().bgm, 0.40, 'Unmuting must preserve underlying slider value');
  });

  test('validates enums strictly and recovers gracefully from corrupted JSON & prototype-pollution payloads (zero crash, zero dirty fields)', () => {
    const corruptPayloads = [
      '{broken json',
      '',
      'null',
      '[]',
      '42',
      '"hello"',
      '{"version":999,"quality":"ultra","subtitleSize":"huge","shakeIntensity":0.75,"master":"bad","muted":"yes"}',
    ];

    const expectedDefaults = createDefaultSettingsV1();
    for (const payload of corruptPayloads) {
      const storage = new Map([[SETTINGS_STORAGE_KEY, payload]]);
      const loaded = createSettingsStore(storage).get();
      assert.deepEqual(loaded, expectedDefaults, `Failed clean fallback for payload: ${payload}`);
      assert.deepEqual(Object.keys(loaded).sort(), [...SETTINGS_ALLOWED_KEYS].sort());
    }

    // Prototype pollution & unknown extra keys stripped completely
    const hostileJson =
      '{"version":2,"master":0.5,"quality":"eco","__proto__":{"polluted":true},"constructor":{"bad":1},"unknownKey":"dirty","bgm":null}';
    const storage = new Map([[SETTINGS_STORAGE_KEY, hostileJson]]);
    const loaded = createSettingsStore(storage).get();
    assert.equal(({}).polluted, undefined, 'Object.prototype must never be polluted');
    assert.deepEqual(Object.keys(loaded).sort(), [...SETTINGS_ALLOWED_KEYS].sort());
    assert.equal(loaded.version, 1);
    assert.equal(loaded.master, 0.5);
    assert.equal(loaded.bgm, 0.70);
    assert.equal(loaded.quality, 'eco');
    assert.equal(Object.prototype.hasOwnProperty.call(loaded, 'unknownKey'), false);
  });

  test('enforces High/Eco degradation matrix and Auto dynamic FPS hysteresis (3s <48fps -> Eco, 5s lock, 5s >57fps -> High, 3-trip cap)', () => {
    // Matrix contract checks
    assert.equal(QUALITY_PROFILE_MATRIX.high.envParticlesMax, 32);
    assert.equal(QUALITY_PROFILE_MATRIX.high.endingParticlesMax, 190);
    assert.equal(QUALITY_PROFILE_MATRIX.high.lightingRays, 64);
    assert.equal(QUALITY_PROFILE_MATRIX.high.maxDpr, 2.0);
    assert.equal(QUALITY_PROFILE_MATRIX.high.shadowBlur, 0);

    assert.equal(QUALITY_PROFILE_MATRIX.eco.particleScale, 0.45);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.envParticlesMax, 14);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.endingParticlesMax, 84);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.zSubSimHz, 12);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.zChuteSimHz, 30);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.showZPlus2Bg, false);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.terrainEdgeLut, false);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.lightingRays, 36);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.maxDpr, 1.25);
    assert.equal(QUALITY_PROFILE_MATRIX.eco.shadowBlur, 0);

    const ctrl = createAutoQualityController({ mode: 'auto' });
    assert.equal(ctrl.getState().activeTier, 'high');

    // Paused / backgrounded low-FPS frames must NOT trigger downgrade
    ctrl.sample(20, 5.0, { paused: true });
    ctrl.sample(20, 5.0, { hidden: true });
    assert.equal(ctrl.getState().activeTier, 'high');

    // 2.9s < 48 FPS does not downgrade yet; 3.0s downgrades to Eco with 5.0s lock
    ctrl.sample(44, 2.9);
    assert.equal(ctrl.getState().activeTier, 'high');
    ctrl.sample(44, 0.1);
    assert.equal(ctrl.getState().activeTier, 'eco');
    assert.equal(ctrl.getState().ecoLockRemainingSec, 5.0);

    // High FPS during 5.0s lock does not recover prematurely
    ctrl.sample(60, 4.9);
    assert.equal(ctrl.getState().activeTier, 'eco');
    ctrl.sample(60, 0.1); // finishes 5.0s lock
    assert.equal(ctrl.getState().activeTier, 'eco');

    // Sustained > 57 FPS for 5.0s recovers to High (roundTrip 1)
    ctrl.sample(59, 5.0);
    assert.equal(ctrl.getState().activeTier, 'high');
    assert.equal(ctrl.getState().roundTrips, 1);

    // Round-trip 2 -> High, then Round-trip 3 -> locked permanently in Eco for session
    ctrl.sample(40, 3.0);
    ctrl.sample(60, 5.0);
    ctrl.sample(60, 5.0);
    assert.equal(ctrl.getState().activeTier, 'high');
    assert.equal(ctrl.getState().roundTrips, 2);

    ctrl.sample(40, 3.0);
    ctrl.sample(60, 5.0);
    ctrl.sample(60, 5.0);
    assert.equal(ctrl.getState().activeTier, 'eco');
    assert.equal(ctrl.getState().lockedInEco, true);
    assert.equal(ctrl.getState().roundTrips, 3);
  });
});

describe('v2.0 Contract [8] True Ending 3-act timeline, monotonic cue dispatch, skip lock & terminal closure', () => {
  test('aligns 3-act boundaries, normalized progress, ending_true manifest duration (6.87s) & reduced-motion flash downgrade', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    assert.equal(manifest.voice.ending_true.duration_sec, TRUE_ENDING_TIMELINE_SPEC.VOICE_DURATION_SEC);
    assert.ok(
      Math.abs(
        TRUE_ENDING_TIMELINE_SPEC.VOICE_START_SEC +
          TRUE_ENDING_TIMELINE_SPEC.VOICE_DURATION_SEC -
          TRUE_ENDING_TIMELINE_SPEC.VOICE_END_SEC
      ) < 1e-9
    );

    // Act 1 / Act 2 / Act 3 exact boundaries & monotonic normalized progress [0, 1]
    const samples = [0, 1.0, 1.65, 2.049, 2.05, 4.0, 6.199, 6.20, 10.20, 14.50];
    let prevProgress = -1;
    for (const t of samples) {
      const v = computeTrueEndingVisualAt(t);
      assert.ok(v.progress >= 0 && v.progress <= 1 && v.progress >= prevProgress);
      assert.ok(v.actProgress >= 0 && v.actProgress <= 1);
      prevProgress = v.progress;
    }

    assert.equal(computeTrueEndingVisualAt(0.0).act, 1);
    assert.equal(computeTrueEndingVisualAt(2.04).act, 1);
    assert.equal(computeTrueEndingVisualAt(2.05).act, 2);
    assert.equal(computeTrueEndingVisualAt(6.19).act, 2);
    assert.equal(computeTrueEndingVisualAt(6.20).act, 3);
    assert.equal(computeTrueEndingVisualAt(14.50).act, 3);
    assert.equal(computeTrueEndingVisualAt(14.50).progress, 1);
    assert.equal(computeTrueEndingVisualAt(999).progress, 1);

    // Pure white 0.40s breath-hold (1.65..2.05) + smoothstep fadeout (2.05..2.65)
    assert.equal(computeTrueEndingVisualAt(1.65).effectiveFlashAlpha, 1.0);
    assert.equal(computeTrueEndingVisualAt(2.05).effectiveFlashAlpha, 1.0);
    assert.equal(computeTrueEndingVisualAt(2.05).cgSupernovaOpacity, 0);
    const midFade = computeTrueEndingVisualAt(2.35).effectiveFlashAlpha;
    assert.ok(Math.abs(midFade - 0.5) < 1e-9);
    assert.equal(computeTrueEndingVisualAt(2.65).effectiveFlashAlpha, 0);

    // Reduced-motion mode: warm gold #ffe4a8 alpha <= 0.55 & Ken Burns frozen at 1.00
    const rmHold = computeTrueEndingVisualAt(1.85, { reducedMotion: true });
    assert.equal(rmHold.flashColor, '#ffe4a8');
    assert.ok(rmHold.effectiveFlashAlpha <= 0.55 + 1e-9);
    assert.equal(rmHold.supernovaScale, 1.0);
    assert.equal(computeTrueEndingVisualAt(8.0, { reducedMotion: true }).dawnScale, 1.0);
  });

  test('fires every event/subtitle/voice/portrait/fadeout cue strictly monotonically with zero misses or duplicates across stepping cadences', () => {
    const cadences = [
      { name: '60fps fine steps', steps: Array(900).fill(1 / 60) },
      { name: 'coarse 250ms steps', steps: Array(65).fill(0.25) },
      { name: 'irregular lag spikes + weird dt', steps: [0, -1, NaN, 2.1, 0.35, 3.8, 0, 4.1, 4.5, 2.0] },
    ];

    const expectedIds = TRUE_ENDING_CUES.map((c) => c.id);

    for (const c of cadences) {
      const tl = createTrueEndingTimeline();
      for (const dt of c.steps) {
        tl.tick(dt);
      }
      const st = tl.getState();
      assert.equal(st.completed, true, `${c.name}: must reach completed terminal state`);
      assert.equal(st.panelRevealed, true, `${c.name}: ending panel must be revealed`);
      assert.equal(st.progress, 1, `${c.name}: normalized progress must reach 1`);

      const firedIds = st.firedCues.map((e) => e.id);
      assert.deepEqual(firedIds, expectedIds, `${c.name}: exact cue list must fire once in exact order`);

      // Verify strictly non-decreasing trigger timestamps and zero duplicates
      assert.equal(new Set(firedIds).size, expectedIds.length);
      for (let i = 1; i < st.firedCues.length; i++) {
        assert.ok(
          st.firedCues[i].triggeredAtSec >= st.firedCues[i - 1].triggeredAtSec,
          `${c.name}: cue timestamps must be monotonic`
        );
      }

      // Extra ticks after completion never fire duplicate cues
      tl.tick(5.0);
      assert.equal(tl.getState().firedCues.length, expectedIds.length);
    }
  });

  test('enforces 3.0s skip lock, 1200ms continuous hold-to-skip with early-release reset, and clean instant settlement', () => {
    const tl = createTrueEndingTimeline();

    // Holding skip during 0..2.9s is completely blocked
    for (let i = 0; i < 29; i++) {
      tl.tick(0.1, { holdSkip: true });
    }
    assert.equal(tl.getState().skipUnlocked, false);
    assert.equal(tl.getState().skipHoldMs, 0);
    assert.equal(tl.getState().skipped, false);

    // At T=3.0s skip unlocks; partial hold (800ms < 1200ms) then release resets progress to 0
    tl.tick(0.1, { holdSkip: false }); // T = 3.0s
    assert.equal(tl.getState().skipUnlocked, true);
    tl.tick(0.8, { holdSkip: true });
    assert.ok(Math.abs(tl.getState().skipHoldMs - 800) < 1e-6);
    assert.equal(tl.getState().skipped, false);

    tl.tick(0.1, { holdSkip: false }); // release resets smoothly
    assert.equal(tl.getState().skipHoldMs, 0);
    assert.equal(tl.getState().skipped, false);

    // Continuous 1200ms hold settles immediately into Dawn CG + Ending Panel with 180ms audio fadeout
    tl.tick(0.6, { holdSkip: true });
    assert.equal(tl.getState().skipped, false);
    tl.tick(0.6, { holdSkip: true });

    const settled = tl.getState();
    assert.equal(settled.skipped, true);
    assert.equal(settled.completed, true);
    assert.equal(settled.panelRevealed, true);
    assert.equal(settled.cgSupernovaOpacity, 0);
    assert.equal(settled.cgEndingTrueOpacity, 1);
    assert.equal(settled.dawnScale, 1.0);
    assert.equal(settled.effectiveFlashAlpha, 0);
    const skipEvt = settled.firedCues.find((e) => e.id === 'skip_settled');
    assert.ok(skipEvt);
    assert.equal(skipEvt.audioFadeOutMs, 180);

    // Post-skip ticks emit zero trailing cues
    const countAfterSkip = settled.firedCues.length;
    tl.tick(10.0);
    assert.equal(tl.getState().firedCues.length, countAfterSkip);
  });

  test('closes terminal state cleanly on return_campfire (1400ms bgm_surface) & return_title (1200ms bgm_title) with idempotent guard', () => {
    // Reject exit before panel is revealed
    const earlyTl = createTrueEndingTimeline();
    earlyTl.tick(2.0);
    assert.equal(earlyTl.finishExit('return_campfire').accepted, false);

    // Campfire roam exit after natural completion
    const campfireTl = createTrueEndingTimeline();
    campfireTl.tick(14.5);
    assert.equal(campfireTl.finishExit('invalid_action').accepted, false);
    const campExit = campfireTl.finishExit('return_campfire');
    assert.equal(campExit.accepted, true);
    assert.deepEqual(campExit.exitOutcome, {
      action: 'return_campfire',
      sfx: 'sfx_ui_bell',
      bgmTarget: 'bgm_surface',
      bgmFadeInMs: 1400,
      letterboxPct: 0,
      gameplayInputLocked: false,
    });
    assert.equal(campfireTl.getState().letterboxPct, 0);
    assert.equal(campfireTl.getState().gameplayInputLocked, false);
    // Double-click exit is idempotent
    assert.equal(campfireTl.finishExit('return_title').accepted, false);

    // Title exit after skip settlement
    const titleTl = createTrueEndingTimeline();
    titleTl.tick(3.2, { holdSkip: false });
    titleTl.tick(1.2, { holdSkip: true });
    const titleExit = titleTl.finishExit('return_title');
    assert.equal(titleExit.accepted, true);
    assert.deepEqual(titleExit.exitOutcome, {
      action: 'return_title',
      sfx: 'sfx_ui_bell',
      bgmTarget: 'bgm_title',
      bgmFadeInMs: 1200,
      letterboxPct: 0,
      gameplayInputLocked: false,
    });
  });
});
