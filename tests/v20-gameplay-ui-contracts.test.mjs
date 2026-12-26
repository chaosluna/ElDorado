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
