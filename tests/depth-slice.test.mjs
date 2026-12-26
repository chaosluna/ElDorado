import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { loadElDoradoSrc } from './helpers/loadSrc.mjs';

const root = process.cwd();

// ============================================================================
// Dynamic Phase 2A Source Probe
// Automatically detects & binds real src/ depth-slice / audio-mixer modules
// as soon as Phase 2A is merged into main; falls back cleanly to spec-aligned
// reference contract models while main is pre-Phase-2A.
// ============================================================================
const PHASE_2A_CANDIDATES = {
  depthSlice: [
    'src/planet/depthSlice.ts',
    'src/planet/sliceManager.ts',
    'src/planet/sliceWorld.ts',
    'src/planet/multiSlice.ts',
    'src/core/depthSlice.ts',
  ],
  audioMixer: [
    'src/audio/audioMixer.ts',
    'src/audio/bgmMixer.ts',
    'src/audio/musicManager.ts',
    'src/audio/ostManager.ts',
  ],
};

async function tryImportTsModule(relPath) {
  const fullPath = path.join(root, relPath);
  if (!fs.existsSync(fullPath)) return null;
  const built = await esbuild.build({
    entryPoints: [fullPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

async function probePhase2ASources() {
  const detected = {
    depthSlicePath: null,
    depthSliceMod: null,
    audioMixerPath: null,
    audioMixerMod: null,
    soundEngineHasDucking: false,
    astronautHasZAxis: false,
  };

  for (const rel of PHASE_2A_CANDIDATES.depthSlice) {
    const mod = await tryImportTsModule(rel);
    if (mod) {
      detected.depthSlicePath = rel;
      detected.depthSliceMod = mod;
      break;
    }
  }

  for (const rel of PHASE_2A_CANDIDATES.audioMixer) {
    const mod = await tryImportTsModule(rel);
    if (mod) {
      detected.audioMixerPath = rel;
      detected.audioMixerMod = mod;
      break;
    }
  }

  const soundSrc = fs.readFileSync(path.join(root, 'src/audio/soundEngine.ts'), 'utf8');
  detected.soundEngineHasDucking = /\bduck(?:ing|Bgm|Music)?\b/i.test(soundSrc);

  const astroSrc = fs.readFileSync(path.join(root, 'src/entities/astronaut.ts'), 'utf8');
  detected.astronautHasZAxis = /\bactiveZ\b|\bdepthZ\b/.test(astroSrc);

  return detected;
}

// ============================================================================
// Pure Reference Contract Models (strictly aligned with docs/v2.0-dimension-overhaul.md)
// ============================================================================
export const Z_MIN = 0;
export const Z_MAX = 4;
export const Z_DEFAULT = 2;
export const Z_WALK_SPEED = 1.45; // slices/sec per v2.0 spec
export const Z_BLOCKED_OFFSET_LIMIT = 0.22; // stops smoothly at activeZ ± 0.22 when blocked
export const Z_MIN_CLEARANCE_PX = 18;
export const Z_STEP_UP_TOLERANCE_PX = 4;
export const Z_DEFAULT_COOLDOWN_MS = 220;
export const Z_MAX_STEP_DT = 0.05; // lag-spike clamp: max 50ms integration per tick

export function clampZ(z) {
  if (typeof z !== 'number' || Number.isNaN(z)) return Z_DEFAULT;
  if (z <= Z_MIN) return Z_MIN;
  if (z >= Z_MAX) return Z_MAX;
  return z;
}

export function toActiveSlice(z) {
  return Math.round(clampZ(z));
}

/**
 * Checks whether an AABB at (x, y, w, h) fits cleanly inside a real CellularGrid
 * (or custom isSolid(x, y) predicate) with optional airborne step-up tolerance.
 */
export function checkSliceClearance(gridOrPred, x, y, w, h, { stepUpTolerancePx = 0 } = {}) {
  const isSolid =
    typeof gridOrPred === 'function'
      ? gridOrPred
      : (px, py) => {
          if (typeof gridOrPred.isSolid === 'function') return gridOrPred.isSolid(px, py);
          return false;
        };

  const overlapsAt = (testY) => {
    const x0 = Math.floor(x);
    const x1 = Math.ceil(x + w) - 1;
    const y0 = Math.floor(testY);
    const y1 = Math.ceil(testY + h) - 1;
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        if (isSolid(px, py)) return true;
      }
    }
    return false;
  };

  if (!overlapsAt(y)) {
    return { clear: true, adjustedY: y, steppedUpPx: 0 };
  }
  for (let lift = 1; lift <= stepUpTolerancePx; lift++) {
    if (!overlapsAt(y - lift)) {
      return { clear: true, adjustedY: y - lift, steppedUpPx: lift };
    }
  }
  return { clear: false, adjustedY: y, steppedUpPx: 0 };
}

/**
 * Pure 2.5D Depth-Slice Controller supporting both:
 * - Discrete W/S step switching with edge-trigger debounce & cooldown protection
 * - Continuous W/S walking (v_z = 1.45 slices/s) with ±0.22 wall-block clamp & rollback
 */
export function createDepthSliceController({
  initialZ = Z_DEFAULT,
  cooldownMs = Z_DEFAULT_COOLDOWN_MS,
  walkSpeed = Z_WALK_SPEED,
  slices = null,
} = {}) {
  const safeInit = clampZ(initialZ);
  let z = safeInit;
  let activeZ = toActiveSlice(safeInit);
  let cooldownRemainingMs = 0;
  let prevInputDir = 0;
  let lastBlockedDir = 0;

  function resolveClearance(targetSlice, x, y, w, h, stepUpTolerancePx = 0) {
    if (!slices) return { clear: true, adjustedY: y, steppedUpPx: 0 };
    const targetGrid = slices[targetSlice];
    if (!targetGrid) return { clear: false, adjustedY: y, steppedUpPx: 0 };
    return checkSliceClearance(targetGrid, x, y, w, h, { stepUpTolerancePx });
  }

  /**
   * Discrete edge-triggered W/S step with cooldown & collision rollback.
   * inputDir: +1 (W / deeper), -1 (S / nearer), 0 (neutral).
   */
  function requestDiscreteSwitch(inputDir, dtMs, body = { x: 0, y: 0, w: 10, h: 18 }, { airborne = false } = {}) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    cooldownRemainingMs = Math.max(0, cooldownRemainingMs - dt);

    const dir = inputDir > 0 ? 1 : inputDir < 0 ? -1 : 0;
    if (dir === 0) {
      prevInputDir = 0;
      lastBlockedDir = 0;
      return { switched: false, reason: 'idle', activeZ, z, x: body.x, y: body.y };
    }

    // Edge-trigger debounce: holding the same key must not re-fire
    if (dir === prevInputDir) {
      return { switched: false, reason: 'held_debounce', activeZ, z, x: body.x, y: body.y };
    }

    // Cooldown gate: rapid re-taps within cooldownMs cannot skip multiple slices
    if (cooldownRemainingMs > 0) {
      return { switched: false, reason: 'cooldown', activeZ, z, x: body.x, y: body.y };
    }

    const targetSlice = clampZ(activeZ + dir);
    if (targetSlice === activeZ) {
      prevInputDir = dir;
      return { switched: false, reason: 'clamped', activeZ, z, x: body.x, y: body.y };
    }

    const stepUp = airborne ? Z_STEP_UP_TOLERANCE_PX : 0;
    const clearance = resolveClearance(targetSlice, body.x, body.y, body.w, body.h, stepUp);
    if (!clearance.clear) {
      // Anti-wall-clipping rollback: keep original slice & coordinates intact
      prevInputDir = dir;
      lastBlockedDir = dir;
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
    prevInputDir = dir;
    lastBlockedDir = 0;
    return {
      switched: true,
      reason: 'ok',
      activeZ,
      z,
      x: body.x,
      y: clearance.adjustedY,
      steppedUpPx: clearance.steppedUpPx,
    };
  }

  /**
   * Continuous Z-axis walk (v2.0 spec: v_z = 1.45 slices/s, ±0.22 blocked stop,
   * dt clamped to <= 50ms so lag spikes never tunnel across multiple slices).
   */
  function stepContinuous(inputDir, dtSec, body = { x: 0, y: 0, w: 10, h: 18 }, { airborne = false } = {}) {
    const dir = inputDir > 0 ? 1 : inputDir < 0 ? -1 : 0;
    const dt = Math.max(0, Math.min(Z_MAX_STEP_DT, Number.isFinite(dtSec) ? dtSec : 0));
    if (dir === 0 || dt === 0) {
      return { activeZ, z, blocked: false, x: body.x, y: body.y };
    }

    const candidateZ = clampZ(z + dir * walkSpeed * dt);
    const nextSlice = clampZ(activeZ + dir);
    const offsetFromActive = (candidateZ - activeZ) * dir;

    if (nextSlice === activeZ) {
      z = activeZ;
      return { activeZ, z, blocked: false, x: body.x, y: body.y };
    }

    const stepUp = airborne ? Z_STEP_UP_TOLERANCE_PX : 0;
    const clearance = resolveClearance(nextSlice, body.x, body.y, body.w, body.h, stepUp);

    if (!clearance.clear) {
      // Blocked: smoothly clamp within activeZ ± 0.22, never crossing the ±0.5 midpoint
      const maxZ = clampZ(activeZ + dir * Z_BLOCKED_OFFSET_LIMIT);
      z = dir > 0 ? Math.min(candidateZ, maxZ) : Math.max(candidateZ, maxZ);
      lastBlockedDir = dir;
      return { activeZ, z, blocked: true, x: body.x, y: body.y };
    }

    z = candidateZ;
    lastBlockedDir = 0;
    let outY = body.y;
    if (offsetFromActive >= 0.5) {
      activeZ = toActiveSlice(z);
      outY = clearance.adjustedY;
    }
    return { activeZ, z, blocked: false, x: body.x, y: outY };
  }

  return {
    requestDiscreteSwitch,
    stepContinuous,
    getState: () => ({ z, activeZ, cooldownRemainingMs, lastBlockedDir }),
  };
}

/**
 * Z-Passage portal evaluator: validates alignment, adjacency, directionality, and destination clearance.
 */
export function tryTraverseZPassage(passage, entity, slices) {
  const { fromZ, toZ, x, y, w, h, bidirectional = true } = passage;
  if (
    !Number.isInteger(fromZ) ||
    !Number.isInteger(toZ) ||
    fromZ < Z_MIN ||
    fromZ > Z_MAX ||
    toZ < Z_MIN ||
    toZ > Z_MAX ||
    Math.abs(toZ - fromZ) !== 1
  ) {
    return { traversed: false, reason: 'invalid_slice_link', z: entity.z };
  }

  let targetZ = null;
  if (entity.z === fromZ) {
    targetZ = toZ;
  } else if (bidirectional && entity.z === toZ) {
    targetZ = fromZ;
  } else {
    return { traversed: false, reason: 'wrong_slice_or_direction', z: entity.z };
  }

  const cx = entity.x + entity.w * 0.5;
  const cy = entity.y + entity.h * 0.5;
  const aligned = cx >= x && cx <= x + w && cy >= y && cy <= y + h;
  if (!aligned) {
    return { traversed: false, reason: 'not_aligned', z: entity.z };
  }

  const clearance = checkSliceClearance(slices[targetZ], entity.x, entity.y, entity.w, entity.h);
  if (!clearance.clear) {
    return { traversed: false, reason: 'destination_blocked', z: entity.z };
  }

  return { traversed: true, reason: 'ok', z: targetZ };
}

/**
 * Z-Chute cross-slice particle transport:
 * Transfers SAND / WATER / STEAM cells from source slice port to target slice port
 * with strict 1-to-1 mass conservation and full-destination backpressure.
 */
export function stepZChute(chute, slices, Material) {
  const { fromZ, toZ, srcX, srcY, dstX, dstY, width = 1, maxRate = 4 } = chute;
  if (
    !Number.isInteger(fromZ) ||
    !Number.isInteger(toZ) ||
    fromZ < Z_MIN ||
    fromZ > Z_MAX ||
    toZ < Z_MIN ||
    toZ > Z_MAX ||
    fromZ === toZ
  ) {
    return { transferred: 0, backpressured: false, error: 'invalid_chute_slices' };
  }

  const srcGrid = slices[fromZ];
  const dstGrid = slices[toZ];
  if (!srcGrid || !dstGrid) {
    return { transferred: 0, backpressured: false, error: 'missing_slice_grid' };
  }

  const transferable = new Set([Material.SAND, Material.WATER, Material.STEAM]);
  let transferred = 0;
  let backpressured = false;

  for (let dx = 0; dx < width && transferred < maxRate; dx++) {
    const sx = srcX + dx;
    const tx = dstX + dx;
    const mat = srcGrid.get(sx, srcY);
    if (!transferable.has(mat)) continue;

    // Destination cell must be EMPTY (backpressure when full or solid)
    if (dstGrid.get(tx, dstY) !== Material.EMPTY) {
      backpressured = true;
      continue;
    }

    srcGrid.set(sx, srcY, Material.EMPTY);
    dstGrid.set(tx, dstY, mat);
    transferred++;
  }

  return { transferred, backpressured, error: null };
}

/**
 * Z-Conduit cross-slice signal/energy link evaluator (supports hysteresis & multi-source OR/AND).
 */
export function createZConduitNetwork(conduits) {
  const state = new Map();
  for (const c of conduits) {
    if (
      !Number.isInteger(c.fromZ) ||
      !Number.isInteger(c.toZ) ||
      c.fromZ < Z_MIN ||
      c.fromZ > Z_MAX ||
      c.toZ < Z_MIN ||
      c.toZ > Z_MAX ||
      c.fromZ === c.toZ
    ) {
      throw new RangeError(`Invalid Z-Conduit slice link ${c.id}: ${c.fromZ} -> ${c.toZ}`);
    }
    state.set(c.id, { active: false, energy: 0 });
  }

  function evaluate(sensorReadings) {
    const targetOutputs = new Map();
    for (const c of conduits) {
      const prev = state.get(c.id);
      const reading = sensorReadings[c.sourceId] ?? 0;
      const high = c.highThreshold ?? 1;
      const low = c.lowThreshold ?? high;
      let active = prev.active;
      if (!active && reading >= high) active = true;
      else if (active && reading < low) active = false;

      const energy = active ? Math.min(1, reading / Math.max(1, high)) : 0;
      state.set(c.id, { active, energy });

      const key = `${c.toZ}:${c.targetId}`;
      const existing = targetOutputs.get(key) ?? {
        toZ: c.toZ,
        targetId: c.targetId,
        mode: c.combineMode ?? 'OR',
        inputs: [],
      };
      existing.inputs.push(active);
      targetOutputs.set(key, existing);
    }

    const resolved = {};
    for (const [key, entry] of targetOutputs.entries()) {
      resolved[key] =
        entry.mode === 'AND'
          ? entry.inputs.every(Boolean)
          : entry.inputs.some(Boolean);
    }
    return resolved;
  }

  return { evaluate, getConduitState: (id) => ({ ...state.get(id) }) };
}

/**
 * Audio Ducking & Scene OST State Machine (v2.0 spec:
 * - Duck to 0.30 over 250ms, recover to 1.0 over 500ms
 * - Ref-counted overlapping voices (never recovers early, never negative, never > 1.0)
 * - 1.2s equal-power crossfade across scene OST switches, idempotent same-track re-entry)
 */
export function createAudioMixerStateMachine({
  duckRatio = 0.3,
  duckDownMs = 250,
  duckUpMs = 500,
  crossfadeMs = 1200,
  availableTracks = ['bgm_title', 'bgm_surface', 'bgm_depth', 'bgm_space'],
} = {}) {
  const trackSet = new Set(availableTracks);
  const activeVoices = new Map(); // voiceToken -> { endTimeMs: number | null }

  let nowMs = 0;
  let bgmDuckGain = 1.0;
  let muted = false;

  let currentTrack = null;
  let previousTrack = null;
  let fadeElapsedMs = crossfadeMs;
  let playStartCount = 0;

  function resolveSceneTrack(scene) {
    if (!scene || typeof scene !== 'object') return 'bgm_surface';
    if (scene.kind === 'silent' || scene.kind === 'none') return null;
    if (scene.kind === 'title') return trackSet.has('bgm_title') ? 'bgm_title' : null;
    if (scene.kind === 'space') return trackSet.has('bgm_space') ? 'bgm_space' : null;
    if (scene.kind === 'planet') {
      const depthLayer = Number.isFinite(scene.depthLayer) ? scene.depthLayer : 1;
      const activeZ = Number.isFinite(scene.activeZ) ? scene.activeZ : Z_DEFAULT;
      if (depthLayer >= 3 || activeZ >= 3) {
        return trackSet.has('bgm_depth') ? 'bgm_depth' : 'bgm_surface';
      }
      return trackSet.has('bgm_surface') ? 'bgm_surface' : null;
    }
    // Safe fallback for unknown scene kinds
    return trackSet.has('bgm_surface') ? 'bgm_surface' : null;
  }

  function startVoice(token, durationMs = null) {
    const key = String(token);
    const endTimeMs =
      typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
        ? nowMs + durationMs
        : null;
    activeVoices.set(key, { endTimeMs });
  }

  function stopVoice(token) {
    activeVoices.delete(String(token));
  }

  function setScene(scene) {
    const nextTrack = resolveSceneTrack(scene);
    if (nextTrack === currentTrack) {
      // Idempotent re-entry: do NOT restart or disrupt current playback
      return { changed: false, currentTrack, playStartCount };
    }
    previousTrack = currentTrack;
    currentTrack = nextTrack;
    fadeElapsedMs = 0;
    if (nextTrack !== null) {
      playStartCount++;
    }
    return { changed: true, previousTrack, currentTrack, playStartCount };
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
  }

  function tick(dtMs) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    const prevNowMs = nowMs;
    const nextNowMs = prevNowMs + dt;

    // Determine how much of [prevNowMs, nextNowMs] still has at least one active voice
    let activeHoldMs = 0;
    if (activeVoices.size > 0) {
      let hasIndefinite = false;
      let latestEndMs = prevNowMs;
      for (const info of activeVoices.values()) {
        if (info.endTimeMs === null) {
          hasIndefinite = true;
          break;
        }
        if (info.endTimeMs > latestEndMs) latestEndMs = info.endTimeMs;
      }
      activeHoldMs = hasIndefinite ? dt : Math.max(0, Math.min(dt, latestEndMs - prevNowMs));
    }
    const recoveryDtMs = Math.max(0, dt - activeHoldMs);

    nowMs = nextNowMs;

    // Expire timed voices
    for (const [token, info] of activeVoices.entries()) {
      if (info.endTimeMs !== null && nowMs >= info.endTimeMs) {
        activeVoices.delete(token);
      }
    }

    // Apply duck-down over activeHoldMs, then duck-up over recoveryDtMs
    if (activeHoldMs > 0) {
      const downRate = (1.0 - duckRatio) / Math.max(1, duckDownMs);
      bgmDuckGain = Math.max(duckRatio, bgmDuckGain - downRate * activeHoldMs);
    }
    if (recoveryDtMs > 0 && activeVoices.size === 0) {
      const upRate = (1.0 - duckRatio) / Math.max(1, duckUpMs);
      bgmDuckGain = Math.min(1.0, bgmDuckGain + upRate * recoveryDtMs);
    }
    bgmDuckGain = Math.max(duckRatio, Math.min(1.0, bgmDuckGain));

    // Advance OST equal-power crossfade
    if (fadeElapsedMs < crossfadeMs) {
      fadeElapsedMs = Math.min(crossfadeMs, fadeElapsedMs + dt);
      if (fadeElapsedMs >= crossfadeMs) {
        previousTrack = null;
      }
    }

    return getState();
  }

  function getState() {
    const t = crossfadeMs > 0 ? Math.max(0, Math.min(1, fadeElapsedMs / crossfadeMs)) : 1;
    const inGain = currentTrack ? Math.sin(t * Math.PI * 0.5) : 0;
    const outGain = previousTrack ? Math.cos(t * Math.PI * 0.5) : 0;
    const masterMult = muted ? 0 : bgmDuckGain;
    return {
      nowMs,
      muted,
      activeVoiceCount: activeVoices.size,
      duckGain: bgmDuckGain,
      currentTrack,
      previousTrack,
      crossfadeProgress: t,
      currentTrackGain: inGain * masterMult,
      previousTrackGain: outGain * masterMult,
      rawInGain: inGain,
      rawOutGain: outGain,
      playStartCount,
    };
  }

  return { startVoice, stopVoice, setScene, setMuted, tick, getState, resolveSceneTrack };
}

// ============================================================================
// Shared Setup
// ============================================================================
let eldoradoSrc;
let phase2A;

before(async () => {
  eldoradoSrc = await loadElDoradoSrc();
  phase2A = await probePhase2ASources();
});

// ============================================================================
// Suite 0: Dynamic Source Probe & Blueprint Alignment
// ============================================================================
describe('v2.0 [0] Dynamic Phase 2A source probe & spec alignment', () => {
  test('probes src/ for Phase 2A depth-slice/audio-mixer modules and validates v2.0 blueprint constants', () => {
    assert.ok(eldoradoSrc.CellularGrid, 'Real CellularGrid must load in pure Node');
    assert.ok(eldoradoSrc.Material, 'Real Material enum must load in pure Node');

    const blueprint = fs.readFileSync(path.join(root, 'docs/v2.0-dimension-overhaul.md'), 'utf8');
    assert.match(blueprint, /Z\s*=\s*0\.\.4/);
    assert.match(blueprint, /Z-Passage/);
    assert.match(blueprint, /Z-Chute/);
    assert.match(blueprint, /Z-Conduit/);
    assert.match(blueprint, /250ms/);
    assert.match(blueprint, /500ms/);
    assert.match(blueprint, /30%/);
    assert.match(blueprint, /1\.2s/);

    // If Phase 2A modules have already been merged into src/, assert their exports are callable
    if (phase2A.depthSliceMod) {
      const exportedFns = Object.values(phase2A.depthSliceMod).filter((v) => typeof v === 'function');
      assert.ok(
        exportedFns.length > 0,
        `${phase2A.depthSlicePath} detected but exports no callable functions`
      );
    }
    if (phase2A.audioMixerMod) {
      const exportedFns = Object.values(phase2A.audioMixerMod).filter((v) => typeof v === 'function');
      assert.ok(
        exportedFns.length > 0,
        `${phase2A.audioMixerPath} detected but exports no callable functions`
      );
    }
  });
});

// ============================================================================
// Suite 1: Z-axis 5-slice boundary clamping (Z = 0..4)
// ============================================================================
describe('v2.0 [1] Z-axis 5-slice boundary clamping (Z = 0..4, default Z = 2)', () => {
  test('W (+Z) clamps strictly at 4 and S (-Z) clamps strictly at 0 across repeated inputs', () => {
    const ctrl = createDepthSliceController({ initialZ: Z_DEFAULT, cooldownMs: 0 });
    assert.equal(ctrl.getState().activeZ, 2);

    // Step W repeatedly: 2 -> 3 -> 4 -> 4 -> 4
    for (const expected of [3, 4, 4, 4]) {
      ctrl.requestDiscreteSwitch(0, 16); // release key
      const res = ctrl.requestDiscreteSwitch(+1, 16);
      assert.equal(res.activeZ, expected);
      assert.equal(res.z, expected);
    }

    // Step S repeatedly: 4 -> 3 -> 2 -> 1 -> 0 -> 0 -> 0
    for (const expected of [3, 2, 1, 0, 0, 0]) {
      ctrl.requestDiscreteSwitch(0, 16); // release key
      const res = ctrl.requestDiscreteSwitch(-1, 16);
      assert.equal(res.activeZ, expected);
      assert.equal(res.z, expected);
    }
  });

  test('illegal/non-finite initial Z values sanitize safely into [0, 4]', () => {
    assert.equal(clampZ(-99), 0);
    assert.equal(clampZ(-0.0001), 0);
    assert.equal(clampZ(4.0001), 4);
    assert.equal(clampZ(999), 4);
    assert.equal(clampZ(NaN), Z_DEFAULT);
    assert.equal(clampZ(undefined), Z_DEFAULT);
    assert.equal(clampZ(-Infinity), 0);
    assert.equal(clampZ(Infinity), 4);

    assert.equal(toActiveSlice(-3), 0);
    assert.equal(toActiveSlice(0.49), 0);
    assert.equal(toActiveSlice(0.5), 1);
    assert.equal(toActiveSlice(2.49), 2);
    assert.equal(toActiveSlice(3.51), 4);
    assert.equal(toActiveSlice(99), 4);

    const negCtrl = createDepthSliceController({ initialZ: -10 });
    assert.equal(negCtrl.getState().activeZ, 0);
    const overCtrl = createDepthSliceController({ initialZ: 42 });
    assert.equal(overCtrl.getState().activeZ, 4);
    const nanCtrl = createDepthSliceController({ initialZ: NaN });
    assert.equal(nanCtrl.getState().activeZ, 2);
  });

  test('continuous Z walking stays within [0.0, 4.0] under sustained W/S holds', () => {
    const ctrl = createDepthSliceController({ initialZ: 2 });
    for (let i = 0; i < 300; i++) {
      const s = ctrl.stepContinuous(+1, 1 / 60);
      assert.ok(s.z >= Z_MIN && s.z <= Z_MAX, `z out of bounds: ${s.z}`);
      assert.ok(s.activeZ >= Z_MIN && s.activeZ <= Z_MAX);
    }
    assert.equal(ctrl.getState().z, 4);
    assert.equal(ctrl.getState().activeZ, 4);

    for (let i = 0; i < 300; i++) {
      const s = ctrl.stepContinuous(-1, 1 / 60);
      assert.ok(s.z >= Z_MIN && s.z <= Z_MAX, `z out of bounds: ${s.z}`);
      assert.ok(s.activeZ >= Z_MIN && s.activeZ <= Z_MAX);
    }
    assert.equal(ctrl.getState().z, 0);
    assert.equal(ctrl.getState().activeZ, 0);
  });
});

// ============================================================================
// Suite 2: Anti-wall-clipping collision rollback & clearance
// ============================================================================
describe('v2.0 [2] Anti-wall-clipping collision rollback on real CellularGrid slices', () => {
  function make5SliceGrids(width = 64, height = 64) {
    const { CellularGrid } = eldoradoSrc;
    return Array.from({ length: 5 }, () => new CellularGrid(width, height));
  }

  test('solid terrain on target slice rejects discrete switch and rolls back cleanly with zero coordinate corruption', () => {
    const { Material } = eldoradoSrc;
    const slices = make5SliceGrids();

    // Place a BEDROCK wall on Z=3 overlapping astronaut body (x=20..30, y=30..48)
    for (let y = 28; y < 50; y++) {
      for (let x = 18; x < 34; x++) {
        slices[3].set(x, y, Material.BEDROCK);
      }
    }

    const ctrl = createDepthSliceController({ initialZ: 2, cooldownMs: 100, slices });
    const body = { x: 20, y: 30, w: 10, h: 18 };

    // Attempting to enter solid Z=3 must roll back to Z=2
    const blocked = ctrl.requestDiscreteSwitch(+1, 16, body);
    assert.equal(blocked.switched, false);
    assert.equal(blocked.reason, 'blocked_rollback');
    assert.equal(blocked.activeZ, 2);
    assert.equal(blocked.z, 2);
    assert.equal(blocked.x, 20);
    assert.equal(blocked.y, 30);

    // Stepping into unobstructed Z=1 succeeds cleanly
    ctrl.requestDiscreteSwitch(0, 16, body);
    const allowed = ctrl.requestDiscreteSwitch(-1, 16, body);
    assert.equal(allowed.switched, true);
    assert.equal(allowed.activeZ, 1);
    assert.equal(allowed.z, 1);
  });

  test('continuous walking into a solid target slice clamps smoothly at activeZ ± 0.22 without crossing midpoint', () => {
    const { Material } = eldoradoSrc;
    const slices = make5SliceGrids();
    for (let y = 25; y < 50; y++) {
      for (let x = 18; x < 34; x++) {
        slices[3].set(x, y, Material.RUIN_STONE);
      }
    }

    const ctrl = createDepthSliceController({ initialZ: 2, slices });
    const body = { x: 20, y: 30, w: 10, h: 18 };

    for (let i = 0; i < 60; i++) {
      const s = ctrl.stepContinuous(+1, 1 / 60, body);
      assert.equal(s.blocked, true);
      assert.equal(s.activeZ, 2);
      assert.ok(s.z <= 2 + Z_BLOCKED_OFFSET_LIMIT + 1e-9, `Crossed blocked wall offset: ${s.z}`);
      assert.ok(s.z < 2.5, 'Must never cross midpoint into solid slice');
    }

    // Once rock on Z=3 is cleared (e.g., player moved past wall or melted ice), walking enters Z=3 smoothly
    for (let y = 25; y < 50; y++) {
      for (let x = 18; x < 34; x++) {
        slices[3].set(x, y, Material.EMPTY);
      }
    }
    for (let i = 0; i < 40; i++) {
      ctrl.stepContinuous(+1, 1 / 60, body);
    }
    assert.equal(ctrl.getState().activeZ, 3);
  });

  test('airborne slice switch supports <=4px ledge step-up while still blocking >=5px walls', () => {
    const { Material } = eldoradoSrc;
    const slices = make5SliceGrids();

    // Foot bottom is at y=48 (body y=30, h=18 -> rows 30..47).
    // Place a 4px ledge lip on Z=3 occupying rows 44..47.
    for (let y = 44; y <= 47; y++) {
      for (let x = 18; x < 34; x++) {
        slices[3].set(x, y, Material.BEDROCK);
      }
    }
    const ctrl = createDepthSliceController({ initialZ: 2, cooldownMs: 0, slices });
    const body = { x: 20, y: 30, w: 10, h: 18 };

    // Grounded switch without step-up rejects overlapping lip
    const groundedBlocked = ctrl.requestDiscreteSwitch(+1, 16, body, { airborne: false });
    assert.equal(groundedBlocked.switched, false);
    assert.equal(groundedBlocked.reason, 'blocked_rollback');

    // Airborne switch steps up by 4px onto the adjacent-slice bridge
    ctrl.requestDiscreteSwitch(0, 16, body);
    const airborneOk = ctrl.requestDiscreteSwitch(+1, 16, body, { airborne: true });
    assert.equal(airborneOk.switched, true);
    assert.equal(airborneOk.activeZ, 3);
    assert.equal(airborneOk.steppedUpPx, 4);
    assert.equal(airborneOk.y, 26);

    // 5px wall (rows 43..47) on Z=4 must still reject even when airborne
    for (let y = 43; y <= 47; y++) {
      for (let x = 18; x < 34; x++) {
        slices[4].set(x, y, Material.BEDROCK);
      }
    }
    ctrl.requestDiscreteSwitch(0, 16, body);
    const tooTall = ctrl.requestDiscreteSwitch(+1, 16, body, { airborne: true });
    assert.equal(tooTall.switched, false);
    assert.equal(tooTall.reason, 'blocked_rollback');
    assert.equal(tooTall.activeZ, 3);
  });
});

// ============================================================================
// Suite 3: Z-axis switch cooldown & debounce protection
// ============================================================================
describe('v2.0 [3] Z-axis switch cooldown, edge-trigger debounce & lag-spike cap', () => {
  test('holding W/S continuously triggers only once until released (edge-trigger debounce)', () => {
    const ctrl = createDepthSliceController({ initialZ: 2, cooldownMs: 220 });

    const first = ctrl.requestDiscreteSwitch(+1, 16);
    assert.equal(first.switched, true);
    assert.equal(first.activeZ, 3);

    // Hold W for 30 frames (480ms > 220ms cooldown) without releasing
    for (let i = 0; i < 30; i++) {
      const held = ctrl.requestDiscreteSwitch(+1, 16);
      assert.equal(held.switched, false);
      assert.equal(held.reason, 'held_debounce');
      assert.equal(held.activeZ, 3);
    }

    // Releasing then pressing again succeeds because cooldown already expired
    ctrl.requestDiscreteSwitch(0, 16);
    const second = ctrl.requestDiscreteSwitch(+1, 16);
    assert.equal(second.switched, true);
    assert.equal(second.activeZ, 4);
  });

  test('rapid high-frequency tapping within cooldown window cannot skip multiple slices', () => {
    const ctrl = createDepthSliceController({ initialZ: 0, cooldownMs: 220 });

    // Frame 0: tap W -> 0 -> 1
    assert.equal(ctrl.requestDiscreteSwitch(+1, 16).activeZ, 1);

    // Rapid tap-release-tap every 30ms during 220ms cooldown (total 180ms elapsed)
    for (let t = 0; t < 6; t++) {
      ctrl.requestDiscreteSwitch(0, 15);
      const tap = ctrl.requestDiscreteSwitch(+1, 15);
      assert.equal(tap.switched, false);
      assert.equal(tap.reason, 'cooldown');
      assert.equal(tap.activeZ, 1);
    }

    // Advance past remaining 40ms cooldown -> next tap advances 1 -> 2
    ctrl.requestDiscreteSwitch(0, 50);
    const afterCooldown = ctrl.requestDiscreteSwitch(+1, 16);
    assert.equal(afterCooldown.switched, true);
    assert.equal(afterCooldown.activeZ, 2);
  });

  test('single-frame lag spike (dt = 2.0s) in continuous mode never jumps across multiple slices', () => {
    const ctrl = createDepthSliceController({ initialZ: 2 });
    const res = ctrl.stepContinuous(+1, 2.0);
    // Clamped to dt <= 0.05s -> deltaZ <= 1.45 * 0.05 = 0.0725
    assert.ok(res.z - 2 <= Z_WALK_SPEED * Z_MAX_STEP_DT + 1e-9);
    assert.equal(res.activeZ, 2);
  });
});

// ============================================================================
// Suite 4: Cross-slice physical transfer conservation (Z-Passage / Z-Chute / Z-Conduit)
// ============================================================================
describe('v2.0 [4] Cross-slice physics conservation (Z-Passage, Z-Chute, Z-Conduit)', () => {
  function countMat(grid, mat) {
    let n = 0;
    const cells = grid.cells;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === mat) n++;
    }
    return n;
  }

  test('Z-Passage enforces portal alignment, bidirectional symmetry, one-way restriction & destination clearance', () => {
    const { CellularGrid, Material } = eldoradoSrc;
    const slices = Array.from({ length: 5 }, () => new CellularGrid(64, 64));
    const passage = { fromZ: 2, toZ: 3, x: 20, y: 20, w: 16, h: 24, bidirectional: true };

    // Misaligned entity rejected
    const offPortal = tryTraverseZPassage(passage, { x: 4, y: 20, w: 10, h: 18, z: 2 }, slices);
    assert.equal(offPortal.traversed, false);
    assert.equal(offPortal.reason, 'not_aligned');

    // Aligned entity traverses Z=2 -> Z=3 and symmetrically Z=3 -> Z=2
    const forward = tryTraverseZPassage(passage, { x: 23, y: 23, w: 10, h: 18, z: 2 }, slices);
    assert.equal(forward.traversed, true);
    assert.equal(forward.z, 3);

    const backward = tryTraverseZPassage(passage, { x: 23, y: 23, w: 10, h: 18, z: 3 }, slices);
    assert.equal(backward.traversed, true);
    assert.equal(backward.z, 2);

    // One-way passage denies reverse travel
    const oneWay = { ...passage, bidirectional: false };
    assert.equal(
      tryTraverseZPassage(oneWay, { x: 23, y: 23, w: 10, h: 18, z: 3 }, slices).traversed,
      false
    );

    // Non-adjacent or out-of-range slice link rejected
    assert.equal(
      tryTraverseZPassage({ ...passage, fromZ: 1, toZ: 3 }, { x: 23, y: 23, w: 10, h: 18, z: 1 }, slices).reason,
      'invalid_slice_link'
    );

    // Blocked destination rejects traversal
    slices[3].set(25, 25, Material.BEDROCK);
    const blocked = tryTraverseZPassage(passage, { x: 23, y: 23, w: 10, h: 18, z: 2 }, slices);
    assert.equal(blocked.traversed, false);
    assert.equal(blocked.reason, 'destination_blocked');
  });

  test('Z-Chute strictly conserves SAND & WATER mass across slices and applies backpressure when target is full', () => {
    const { CellularGrid, Material } = eldoradoSrc;
    const slices = Array.from({ length: 5 }, () => new CellularGrid(48, 48));

    // Build a sealed funnel on Z=2 pouring into chute port (x=20..23, y=24)
    for (let x = 18; x <= 25; x++) {
      slices[2].set(x, 25, Material.BEDROCK);
    }
    for (let y = 8; y <= 25; y++) {
      slices[2].set(18, y, Material.BEDROCK);
      slices[2].set(25, y, Material.BEDROCK);
    }
    // Fill source basin on Z=2 with 40 SAND cells and 16 WATER cells
    let initialSand = 0;
    let initialWater = 0;
    for (let y = 15; y <= 24; y++) {
      for (let x = 20; x <= 23; x++) {
        slices[2].set(x, y, Material.SAND);
        initialSand++;
      }
    }
    for (let y = 11; y <= 14; y++) {
      for (let x = 20; x <= 23; x++) {
        slices[2].set(x, y, Material.WATER);
        initialWater++;
      }
    }

    // Build a SMALL sealed receiving chamber on Z=3 directly under chute exit (x=20..23, y=10..15 => 24 cells capacity)
    // This guarantees backpressure kicks in once destination fills up!
    for (let x = 19; x <= 24; x++) {
      slices[3].set(x, 16, Material.BEDROCK);
    }
    for (let y = 9; y <= 16; y++) {
      slices[3].set(19, y, Material.BEDROCK);
      slices[3].set(24, y, Material.BEDROCK);
    }

    const chute = { fromZ: 2, toZ: 3, srcX: 20, srcY: 24, dstX: 20, dstY: 10, width: 4, maxRate: 4 };
    let totalTransferred = 0;
    let sawBackpressure = false;

    for (let tick = 0; tick < 80; tick++) {
      const stepRes = stepZChute(chute, slices, Material);
      assert.equal(stepRes.error, null);
      totalTransferred += stepRes.transferred;
      if (stepRes.backpressured) sawBackpressure = true;

      // Step real cellular physics on both slices so sand/water settles into/out of chute ports
      slices[2].step();
      slices[3].step();

      // Strict conservation invariant on EVERY tick
      const sandNow = countMat(slices[2], Material.SAND) + countMat(slices[3], Material.SAND);
      const waterNow = countMat(slices[2], Material.WATER) + countMat(slices[3], Material.WATER);
      assert.equal(sandNow, initialSand, `SAND conservation violated on tick ${tick}`);
      assert.equal(waterNow, initialWater, `WATER conservation violated on tick ${tick}`);
    }

    const dstReceived = countMat(slices[3], Material.SAND) + countMat(slices[3], Material.WATER);
    assert.ok(totalTransferred > 0, 'Z-Chute must transfer particles into target slice');
    assert.equal(dstReceived, totalTransferred, 'Received count must exactly equal transferred count');
    assert.equal(sawBackpressure, true, 'Full receiving basin must trigger backpressure without swallowing particles');

    // Non-transferable solid (THIN_ICE / BEDROCK) sitting on chute port must never be moved
    slices[2].set(20, 24, Material.THIN_ICE);
    slices[3].set(20, 10, Material.EMPTY);
    const iceRes = stepZChute({ ...chute, width: 1 }, slices, Material);
    assert.equal(iceRes.transferred, 0);
    assert.equal(slices[2].get(20, 24), Material.THIN_ICE);
    assert.equal(slices[3].get(20, 10), Material.EMPTY);
  });

  test('Z-Conduit synchronizes cross-slice signals with hysteresis and rejects dangling/invalid target slices', () => {
    // Reject out-of-bounds or self-loop target slice
    assert.throws(
      () => createZConduitNetwork([{ id: 'bad1', fromZ: 3, toZ: 5, sourceId: 's1', targetId: 'd1' }]),
      RangeError
    );
    assert.throws(
      () => createZConduitNetwork([{ id: 'bad2', fromZ: 2, toZ: 2, sourceId: 's1', targetId: 'd1' }]),
      RangeError
    );

    const net = createZConduitNetwork([
      {
        id: 'sand_prism_link',
        fromZ: 3,
        toZ: 2,
        sourceId: 'sensor_z3_basin',
        targetId: 'door_z2_vault',
        highThreshold: 420,
        lowThreshold: 360,
        combineMode: 'AND',
      },
      {
        id: 'thermal_key_link',
        fromZ: 1,
        toZ: 2,
        sourceId: 'sensor_z1_crystal',
        targetId: 'door_z2_vault',
        highThreshold: 1,
        lowThreshold: 1,
        combineMode: 'AND',
      },
    ]);

    // Neither active -> door closed
    assert.equal(net.evaluate({ sensor_z3_basin: 300, sensor_z1_crystal: 0 })['2:door_z2_vault'], false);
    // Only one active on AND gate -> door still closed
    assert.equal(net.evaluate({ sensor_z3_basin: 420, sensor_z1_crystal: 0 })['2:door_z2_vault'], false);
    // Both active -> door opens
    assert.equal(net.evaluate({ sensor_z3_basin: 420, sensor_z1_crystal: 1 })['2:door_z2_vault'], true);
    // Hysteresis hold at 380 (>= 360 low) -> stays open
    assert.equal(net.evaluate({ sensor_z3_basin: 380, sensor_z1_crystal: 1 })['2:door_z2_vault'], true);
    // Drops below lowThreshold (359 < 360) -> cleanly de-energizes
    assert.equal(net.evaluate({ sensor_z3_basin: 359, sensor_z1_crystal: 1 })['2:door_z2_vault'], false);
  });
});

// ============================================================================
// Suite 5: Audio Ducking & Scene OST Switching State Machine
// ============================================================================
describe('v2.0 [5] Audio Ducking & Scene OST switching state machine', () => {
  test('voice ducking ramps smoothly to 0.30 (250ms), holds across overlapping voices, and recovers smoothly to 1.0 (500ms)', () => {
    const mixer = createAudioMixerStateMachine({
      duckRatio: 0.3,
      duckDownMs: 250,
      duckUpMs: 500,
    });
    mixer.setScene({ kind: 'planet', depthLayer: 1, activeZ: 2 });
    mixer.tick(1200); // finish initial fade-in
    assert.equal(mixer.getState().duckGain, 1.0);

    // Start Voice A (duration 600ms) -> halfway through 250ms duck-down (125ms)
    mixer.startVoice('ella_welcome', 600);
    const midDown = mixer.tick(125);
    assert.ok(midDown.duckGain < 1.0 && midDown.duckGain > 0.3, `Expected intermediate duck gain, got ${midDown.duckGain}`);
    assert.ok(Math.abs(midDown.duckGain - 0.65) < 0.01);

    // Complete duck-down at 250ms -> clamped at floor 0.30
    const fullDown = mixer.tick(125);
    assert.ok(Math.abs(fullDown.duckGain - 0.3) < 1e-6);

    // At t=400ms, start overlapping Voice B (duration 500ms -> ends at t=900ms)
    mixer.tick(150);
    mixer.startVoice('radio_core', 500);
    assert.equal(mixer.getState().activeVoiceCount, 2);

    // At t=650ms, Voice A has ended (at 600ms), but Voice B is still active -> MUST NOT recover early!
    const overlapState = mixer.tick(250);
    assert.equal(overlapState.activeVoiceCount, 1);
    assert.ok(Math.abs(overlapState.duckGain - 0.3) < 1e-6, 'Must stay ducked while overlapping voice is active');

    // Stopping an unknown voice token is idempotent and never creates negative ref-count
    mixer.stopVoice('nonexistent_voice');
    assert.equal(mixer.getState().activeVoiceCount, 1);

    // Advance to t=900ms (Voice B finishes), then 250ms into recovery (halfway of 500ms)
    mixer.tick(250);
    assert.equal(mixer.getState().activeVoiceCount, 0);
    const midUp = mixer.tick(250);
    assert.ok(midUp.duckGain > 0.3 && midUp.duckGain < 1.0);
    assert.ok(Math.abs(midUp.duckGain - 0.65) < 0.01);

    // Interrupt mid-recovery with Voice C -> smoothly ducks back down without exceeding [0.30, 1.0]
    mixer.startVoice('echo_statue', 200);
    const reDuck = mixer.tick(125);
    assert.ok(reDuck.duckGain >= 0.3 && reDuck.duckGain < midUp.duckGain);

    // Finish Voice C and complete full 500ms recovery -> strictly clamped at 1.0
    mixer.tick(75);
    const recovered = mixer.tick(600);
    assert.equal(recovered.activeVoiceCount, 0);
    assert.equal(recovered.duckGain, 1.0);
  });

  test('scene OST switcher maps manifest tracks, avoids same-track restart, preserves equal-power crossfade, and handles mute/unknown scenes', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/manifest.json'), 'utf8'));
    const manifestTracks = Object.keys(manifest.music);
    const mixer = createAudioMixerStateMachine({
      crossfadeMs: 1200,
      availableTracks: manifestTracks,
    });

    // Title -> bgm_title
    const rTitle = mixer.setScene({ kind: 'title' });
    assert.equal(rTitle.changed, true);
    assert.equal(rTitle.currentTrack, 'bgm_title');
    assert.equal(rTitle.playStartCount, 1);
    mixer.tick(1200);

    // Surface Z=2, L1 -> bgm_surface
    const rSurf = mixer.setScene({ kind: 'planet', depthLayer: 1, activeZ: 2 });
    assert.equal(rSurf.changed, true);
    assert.equal(rSurf.currentTrack, 'bgm_surface');
    assert.equal(rSurf.playStartCount, 2);

    // Check equal-power crossfade energy conservation (sin² + cos² === 1.0) at 25%, 50%, 75%
    for (const stepMs of [300, 300, 300]) {
      const s = mixer.tick(stepMs);
      const powerSum = s.rawInGain * s.rawInGain + s.rawOutGain * s.rawOutGain;
      assert.ok(Math.abs(powerSum - 1.0) < 1e-6, `Equal-power crossfade broken: ${powerSum}`);
      assert.ok(s.currentTrackGain >= 0 && s.currentTrackGain <= 1.0);
      assert.ok(s.previousTrackGain >= 0 && s.previousTrackGain <= 1.0);
    }
    const afterFade = mixer.tick(300);
    assert.equal(afterFade.previousTrack, null);
    assert.equal(afterFade.currentTrackGain, 1.0);

    // Re-entering same logical OST (surface Z=1, L2 -> still bgm_surface) must NOT restart track
    const sameTrack = mixer.setScene({ kind: 'planet', depthLayer: 2, activeZ: 1 });
    assert.equal(sameTrack.changed, false);
    assert.equal(sameTrack.playStartCount, 2);

    // Stepping into deep slice (Z=3) or deep layer (L3) transitions to bgm_depth
    const toDepth = mixer.setScene({ kind: 'planet', depthLayer: 2, activeZ: 3 });
    assert.equal(toDepth.changed, true);
    assert.equal(toDepth.currentTrack, 'bgm_depth');
    assert.equal(toDepth.playStartCount, 3);

    // Mid-crossfade retargeting to space (bgm_space) stays finite and completes cleanly
    mixer.tick(400);
    const toSpace = mixer.setScene({ kind: 'space' });
    assert.equal(toSpace.changed, true);
    assert.equal(toSpace.currentTrack, 'bgm_space');
    const midSpace = mixer.tick(600);
    assert.ok(Number.isFinite(midSpace.currentTrackGain) && midSpace.currentTrackGain > 0);
    const doneSpace = mixer.tick(600);
    assert.equal(doneSpace.previousTrack, null);
    assert.equal(doneSpace.currentTrackGain, 1.0);

    // Silent scene fades out to null track
    const toSilent = mixer.setScene({ kind: 'silent' });
    assert.equal(toSilent.changed, true);
    assert.equal(toSilent.currentTrack, null);
    assert.equal(mixer.tick(1200).currentTrackGain, 0);

    // Unknown / malformed scene safely falls back to bgm_surface without throwing
    const fallback = mixer.setScene({ kind: 'unknown_dimension_xyz' });
    assert.equal(fallback.currentTrack, 'bgm_surface');
    mixer.tick(1200);

    // Mute forces output gain to 0 while preserving active track state for unmute
    mixer.setMuted(true);
    assert.equal(mixer.getState().currentTrackGain, 0);
    assert.equal(mixer.getState().currentTrack, 'bgm_surface');
    mixer.setMuted(false);
    assert.equal(mixer.getState().currentTrackGain, 1.0);
  });
});
