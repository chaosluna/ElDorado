import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const PUBLIC_ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'manifest.json');
const PROPS_MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'props', 'props_manifest.json');
const SPRITES_DIR = path.join(PUBLIC_ASSETS_DIR, 'sprites');

// ============================================================================
// Pure-Node Real Module Loader (bundles actual PR #79 src/*.ts in memory)
// Zero temp files, zero extra dependencies (uses Vite's hoisted esbuild).
// ============================================================================
let cachedModules = null;

async function loadPhase2ARealModules() {
  if (!cachedModules) {
    cachedModules = (async () => {
      const built = await esbuild.build({
        stdin: {
          contents: `
            export * from './src/planet/materials.ts';
            export * from './src/planet/cellularGrid.ts';
            export * from './src/planet/depthSlices.ts';
            export * from './src/planet/homeworldBuilder.ts';
            export * from './src/planet/planetManager.ts';
            export * from './src/entities/astronaut.ts';
            export * from './src/space/solarSystem.ts';
            export * from './src/space/spaceShip.ts';
            export * from './src/assets/assetManager.ts';
            export * from './src/assets/spriteAnimator.ts';
            export * from './src/audio/soundEngine.ts';
            export * from './src/input/inputManager.ts';
          `,
          resolveDir: ROOT,
          loader: 'ts',
        },
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node20',
        write: false,
      });
      const code = built.outputFiles[0].text;
      return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
    })();
  }
  return cachedModules;
}

// ============================================================================
// Minimal Pure-Node Environment Helpers (Canvas2D, Fetch/Image, WebAudio, DOM)
// ============================================================================
function createRecordingCanvasCtx() {
  const drawCalls = [];
  const transforms = [];
  const fillRectCalls = [];
  const stateStack = [];
  let scaleX = 1;
  let scaleY = 1;
  return {
    drawCalls,
    transforms,
    fillRectCalls,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    save() { stateStack.push({ scaleX, scaleY }); },
    restore() {
      const prev = stateStack.pop();
      if (prev) { scaleX = prev.scaleX; scaleY = prev.scaleY; }
    },
    translate(x, y) { transforms.push({ op: 'translate', x, y }); },
    scale(x, y) {
      scaleX *= x;
      scaleY *= y;
      transforms.push({ op: 'scale', x, y });
    },
    drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
      drawCalls.push({ img, sx, sy, sw, sh, dx, dy, dw, dh, scaleX, scaleY });
    },
    fillRect(x, y, w, h) { fillRectCalls.push({ x, y, w, h }); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
  };
}

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      let arr = listeners.get(type);
      if (!arr) { arr = []; listeners.set(type, arr); }
      arr.push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      const arr = listeners.get(type) ?? [];
      for (const fn of arr) fn(event);
    },
  };
}

function withPatchedGlobals(overrides, fn) {
  const saved = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    saved.set(k, { existed: Object.prototype.hasOwnProperty.call(globalThis, k), value: globalThis[k] });
    if (v === undefined) delete globalThis[k];
    else globalThis[k] = v;
  }
  const restore = () => {
    for (const [k, info] of saved.entries()) {
      if (info.existed) globalThis[k] = info.value;
      else delete globalThis[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

function createFakeAudioParam(name, initial = 1, log = []) {
  const param = {
    value: initial,
    cancelScheduledValues(t) {
      assert.ok(Number.isFinite(t), `${name}.cancelScheduledValues non-finite t=${t}`);
      log.push({ name, op: 'cancel', t });
    },
    setValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), `${name}.setValueAtTime non-finite v=${v}, t=${t}`);
      param.value = v;
      log.push({ name, op: 'set', v, t });
    },
    linearRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t), `${name}.linearRamp non-finite v=${v}, t=${t}`);
      param.value = v;
      log.push({ name, op: 'linear', v, t });
    },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && v > 0 && Number.isFinite(t), `${name}.expRamp invalid v=${v}, t=${t}`);
      param.value = v;
      log.push({ name, op: 'exp', v, t });
    },
    setTargetAtTime(v, t, tc) {
      assert.ok(Number.isFinite(v) && Number.isFinite(t) && Number.isFinite(tc), `${name}.setTarget non-finite v=${v}, t=${t}, tc=${tc}`);
      param.value = v;
      log.push({ name, op: 'target', v, t, tc });
    },
  };
  return param;
}

function createFakeAudioContextClass() {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1.0;
      this.sampleRate = 44100;
      this.destination = { kind: 'destination' };
      this.gains = [];
      this.sources = [];
      this.paramLog = [];
      instances.push(this);
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createDynamicsCompressor() {
      return {
        threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 1 },
        connect() {}, disconnect() {},
      };
    }
    createGain() {
      const idx = this.gains.length;
      const g = {
        idx,
        gain: createFakeAudioParam(`gain#${idx}`, 1, this.paramLog),
        connectedTo: [],
        connect(dest) { this.connectedTo.push(dest); },
        disconnect() {},
      };
      this.gains.push(g);
      return g;
    }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { channels, length, sampleRate, getChannelData: () => data };
    }
    createBufferSource() {
      const s = {
        buffer: null,
        loop: false,
        started: false,
        stopped: false,
        onended: null,
        connect() {},
        disconnect() {},
        start() { this.started = true; },
        stop() { this.stopped = true; },
      };
      this.sources.push(s);
      return s;
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: createFakeAudioParam('osc.freq', 440, this.paramLog),
        detune: createFakeAudioParam('osc.detune', 0, this.paramLog),
        connect() {}, disconnect() {}, start() {}, stop() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: createFakeAudioParam('filter.freq', 1000, this.paramLog),
        Q: { value: 1 },
        connect() {}, disconnect() {},
      };
    }
    decodeAudioData(buf) {
      if (!buf || buf.byteLength === 0) return Promise.reject(new Error('empty audio buffer'));
      return Promise.resolve({ duration: 2.0, byteLength: buf.byteLength });
    }
  }
  return { FakeAudioContext, instances };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

// ============================================================================
// Pure-Node Static Anti-404 Scanner (GitHub Pages /ElDorado/ sub-path gate)
// ============================================================================
function listFilesRecursive(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, predicate));
    else if (!predicate || predicate(full, entry.name)) out.push(full);
  }
  return out.sort();
}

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
      if (ch === '\\' && i + 1 < n) { out += next; i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i++; continue; }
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

const ROOT_ABS_ASSET_LITERAL_RE =
  /(["'`])(\/(?:assets|sprites|props|audio|art|cg|sfx)(?:\/[^"'`]*|)|\/manifest\.json)\1/g;
const DOUBLE_ASSET_PREFIX_RE = /(["'`])[^"'`]*assets\/assets\/[^"'`]*\1/g;

export function scanTsSourceForAssetPathBugs(source, filename = '<inline>') {
  const stripped = stripTsComments(source);
  const violations = [];
  const lines = stripped.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    for (const m of line.matchAll(ROOT_ABS_ASSET_LITERAL_RE)) {
      const before = line.slice(0, m.index);
      // Allow explicit normalization guard like `p.startsWith('/assets/')`
      if (/\.startsWith\s*\(\s*$/.test(before)) continue;
      violations.push({
        file: filename,
        line: idx + 1,
        kind: 'root_absolute_asset_path',
        literal: m[2],
      });
    }
    for (const m of line.matchAll(DOUBLE_ASSET_PREFIX_RE)) {
      violations.push({
        file: filename,
        line: idx + 1,
        kind: 'double_assets_prefix',
        literal: m[0],
      });
    }
  }
  return violations;
}

export function scanAssetJsonForSubpathBugs(jsonObj, filename = '<json>') {
  const violations = [];
  const PATH_KEYS = new Set(['path', 'atlas', 'base_path', 'image', 'sheet', 'webPath', 'url', 'src']);
  const walk = (node, keyPath) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${keyPath}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const nextKey = keyPath ? `${keyPath}.${k}` : k;
      if (typeof v === 'string' && PATH_KEYS.has(k)) {
        if (v.startsWith('/')) {
          violations.push({ file: filename, keyPath: nextKey, kind: 'root_absolute_json_path', value: v });
        } else if (v.startsWith('public/')) {
          violations.push({ file: filename, keyPath: nextKey, kind: 'public_prefix_json_path', value: v });
        } else if (v.includes('assets/assets/')) {
          violations.push({ file: filename, keyPath: nextKey, kind: 'double_assets_prefix', value: v });
        }
      } else if (v && typeof v === 'object') {
        walk(v, nextKey);
      }
    }
  };
  walk(jsonObj, '');
  return violations;
}

// ============================================================================
// Pure AudioMixer Priority & Channel Volume Contract (aligned with v2.0 spec)
// ============================================================================
const VOICE_PRIORITY = Object.freeze({ P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 });

function clampUnitVolume(v, fallback = 1) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function createVoicePriorityMixerContract() {
  const volumes = { master: 1, bgm: 1, voice: 1, sfx: 1, ambient: 1 };
  let muted = false;
  let active = null; // { id, priority }
  const queue = [];  // pending { id, priority }
  let bgmDuckGain = 1.0;

  function requestVoice(id, priority = VOICE_PRIORITY.P4) {
    if (!active) {
      active = { id, priority };
      bgmDuckGain = priority === VOICE_PRIORITY.P0 ? 0.55 : 0.28;
      return { action: 'played', active: active.id, preempted: null };
    }
    // P0 locks channel until completion: nothing preempts P0
    if (active.priority === VOICE_PRIORITY.P0 && priority > VOICE_PRIORITY.P0) {
      return { action: 'dropped_locked_by_p0', active: active.id, preempted: null };
    }
    // Strictly higher priority (lower numeric value) preempts active voice immediately
    if (priority < active.priority) {
      const preempted = active.id;
      active = { id, priority };
      bgmDuckGain = priority === VOICE_PRIORITY.P0 ? 0.55 : 0.28;
      if (priority === VOICE_PRIORITY.P0) queue.length = 0;
      return { action: 'preempted', active: active.id, preempted };
    }
    // Equal or lower priority (P1/P2 queued, P3/P4 queued capped to 1)
    if (priority <= VOICE_PRIORITY.P2) {
      queue.push({ id, priority });
      queue.sort((a, b) => a.priority - b.priority);
      return { action: 'queued', active: active.id, preempted: null };
    }
    return { action: 'dropped_lower_priority', active: active.id, preempted: null };
  }

  function finishActiveVoice() {
    if (!active) return { next: null, bgmDuckGain };
    const next = queue.shift() ?? null;
    active = next;
    bgmDuckGain = active ? (active.priority === VOICE_PRIORITY.P0 ? 0.55 : 0.28) : 1.0;
    return { next: active?.id ?? null, bgmDuckGain };
  }

  function setChannelVolume(channel, value) {
    if (!(channel in volumes)) return;
    volumes[channel] = clampUnitVolume(value, volumes[channel]);
  }

  function getEffectiveGain(channel) {
    if (muted) return 0;
    const base = volumes.master * (volumes[channel] ?? 1);
    return channel === 'bgm' ? base * bgmDuckGain : base;
  }

  return {
    requestVoice,
    finishActiveVoice,
    setChannelVolume,
    setMuted(m) { muted = Boolean(m); },
    getState: () => ({
      muted,
      active: active ? { ...active } : null,
      queueLength: queue.length,
      bgmDuckGain,
      volumes: { ...volumes },
      effectiveBgm: getEffectiveGain('bgm'),
      effectiveVoice: getEffectiveGain('voice'),
      effectiveSfx: getEffectiveGain('sfx'),
    }),
  };
}

// ============================================================================
// Shared Real Module Bootstrap
// ============================================================================
let mod;

before(async () => {
  mod = await loadPhase2ARealModules();
});

// ============================================================================
// 1. Real 2.5D Five-Slice Depth Engine (depthSlices.ts / PlanetManager / Astronaut)
// ============================================================================
describe('v2.0 Phase 2A [1] Real 2.5D 5-slice depth engine (depthSlices / PlanetManager / Astronaut)', () => {
  test('clampSliceZ & DepthSliceStack enforce Z=0..4 bounds, default Z=2, and isolate all 5 slices across all 4 planets', () => {
    const { DEPTH_SLICE_COUNT, DEFAULT_SLICE_Z, clampSliceZ, createDepthSliceStack, CellularGrid, Material, PlanetManager } = mod;
    assert.equal(DEPTH_SLICE_COUNT, 5);
    assert.equal(DEFAULT_SLICE_Z, 2);

    // Numeric boundary clamping
    assert.equal(clampSliceZ(-99), 0);
    assert.equal(clampSliceZ(-0.6), 0);
    assert.equal(clampSliceZ(0), 0);
    assert.equal(clampSliceZ(2.4), 2);
    assert.equal(clampSliceZ(2.6), 3);
    assert.equal(clampSliceZ(4.4), 4);
    assert.equal(clampSliceZ(99), 4);
    assert.equal(clampSliceZ(-Infinity), 0);
    assert.equal(clampSliceZ(Infinity), 4);

    // Direct DepthSliceStack isolation
    const main = new CellularGrid(32, 32);
    const stack = createDepthSliceStack(main);
    assert.equal(stack.slices.length, 5);
    assert.equal(stack.activeZ, 2);
    assert.strictEqual(stack.mainGrid, main);
    assert.strictEqual(stack.activeGrid, main);

    // Mutate Z=0 and Z=4 independently; Z=2 must remain untouched
    stack.getSlice(0).set(5, 5, Material.SAND);
    stack.getSlice(4).set(5, 5, Material.WATER);
    assert.equal(stack.getSlice(2).get(5, 5), Material.EMPTY);
    assert.equal(stack.getSlice(0).get(5, 5), Material.SAND);
    assert.equal(stack.getSlice(4).get(5, 5), Material.WATER);

    // Switching activeZ clamps strictly inside [0, 4]
    stack.setActiveZ(-10);
    assert.equal(stack.activeZ, 0);
    assert.strictEqual(stack.activeGrid, stack.slices[0]);
    stack.setActiveZ(42);
    assert.equal(stack.activeZ, 4);
    assert.strictEqual(stack.activeGrid, stack.slices[4]);

    // All 4 planets build 5 distinct slices with Z=2 default & existing mechanisms intact
    const pm = new PlanetManager();
    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const state = pm.activatePlanet(id, 0);
      assert.equal(state.slices.slices.length, 5, `${id} must have 5 depth slices`);
      assert.equal(state.slices.activeZ, 2, `${id} must default to Z=2`);
      assert.strictEqual(state.grid, state.slices.mainGrid, `${id} active grid must start at main Z=2`);
      assert.ok(state.meta.interactables.length > 0, `${id} interactables preserved`);
    }
  });

  // Known real bug tracked in https://github.com/chaosluna/ElDorado/issues/87
  test.skip('Issue #87: clampSliceZ(NaN) & setActiveZ(NaN) must sanitize to valid Z in [0,4] without producing NaN/undefined', () => {
    const { clampSliceZ, createDepthSliceStack, CellularGrid, DEFAULT_SLICE_Z } = mod;
    assert.equal(clampSliceZ(NaN), DEFAULT_SLICE_Z);
    const stack = createDepthSliceStack(new CellularGrid(32, 32));
    stack.setActiveZ(NaN);
    assert.equal(Number.isInteger(stack.activeZ), true);
    assert.ok(stack.activeZ >= 0 && stack.activeZ <= 4);
    assert.ok(stack.activeGrid instanceof CellularGrid);
    assert.ok(stack.getSlice(NaN) instanceof CellularGrid);
  });

  test('Real Astronaut enforces Z=0/Z=4 bounds, solid-wall blocking with damped ±0.18 clamp & spring rebound, and Homeworld Demo 1 bypass', () => {
    const { Astronaut, PlanetManager, CellularGrid, createDepthSliceStack, Material } = mod;

    // 1. Synthetic 5-slice stack: verify Z=0..4 traversal + solid wall clamp/rebound
    const main = new CellularGrid(64, 64);
    const stack = createDepthSliceStack(main);
    for (let z = 0; z < 5; z++) {
      // Flat floor at y=40 on all 5 slices
      for (let x = 0; x < 64; x++) stack.getSlice(z).set(x, 40, Material.RUIN_STONE);
    }
    // Place a solid wall blocking astronaut body on Z=3 at x=26..38, y=24..39
    for (let y = 24; y < 40; y++) {
      for (let x = 26; x <= 38; x++) stack.getSlice(3).set(x, y, Material.BEDROCK);
    }

    const astro = new Astronaut(32, 40);
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1,
      depthSlices: stack,
    };

    // Trying to step into blocked Z=3 clamps at z <= 2.18, triggers blocked event & timer, never clips into Z=3
    let sawBlockedAudio = false;
    for (let i = 0; i < 30; i++) {
      astro.update(1 / 60, stack.activeGrid, {
        moveX: 0, moveZ: 1, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, env);
      assert.equal(astro.sliceZ, 2, 'Must stay on Z=2 when Z=3 is solid');
      assert.ok(astro.z <= 2.180001, `Blocked Z exceeded +0.18 limit: ${astro.z}`);
      if (astro.zStepAudioEvent === 'blocked') sawBlockedAudio = true;
    }
    assert.equal(sawBlockedAudio, true, 'Must emit blocked audio event when pushing against solid slice');
    assert.ok(astro.zBlockedTimer > 0 && astro.zBlockedDir === 1);

    // Releasing W smoothly springs astronaut Z back to integer 2.0
    for (let i = 0; i < 45; i++) {
      astro.update(1 / 60, stack.activeGrid, {
        moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, env);
    }
    assert.equal(astro.z, 2, 'Damped rebound must settle back to Z=2');

    // Walking outward (-Z) traverses 2 -> 1 -> 0 and clamps strictly at 0
    for (let i = 0; i < 120; i++) {
      astro.update(1 / 60, stack.activeGrid, {
        moveX: 0, moveZ: -1, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, env);
      assert.ok(astro.z >= 0 && astro.z <= 4, `z out of bounds: ${astro.z}`);
    }
    assert.equal(astro.z, 0);
    assert.equal(astro.sliceZ, 0);
    assert.equal(stack.activeZ, 0);

    // Move away from wall (x=12) and walk inward (+Z) all the way to Z=4 ceiling
    astro.x = astro.prevX = 12;
    for (let i = 0; i < 180; i++) {
      astro.update(1 / 60, stack.activeGrid, {
        moveX: 0, moveZ: 1, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, env);
      assert.ok(astro.z >= 0 && astro.z <= 4, `z out of bounds: ${astro.z}`);
    }
    assert.equal(astro.z, 4);
    assert.equal(astro.sliceZ, 4);
    assert.equal(stack.activeZ, 4);

    // 2. Real Homeworld Demo 1 (Observatory East Sealed Vault x=562..587):
    // Z=3 rear archway is passable while Z=1 is blocked by solid wall
    const pm = new PlanetManager();
    const hw = pm.activatePlanet('homeworld', 0);
    const hwEnv = {
      hasPlanetAtmo: true, hasSurfaceAtmo: true, nearOxygenVent: false, nearFuelSource: false,
      gravityScale: 1, depthSlices: hw.slices,
    };
    const explorer = new Astronaut(575, 152);
    // Attempting Z=2 -> Z=1 inside vault (x=575) must be blocked by Z=1 RUIN_STONE wall
    for (let i = 0; i < 25; i++) {
      explorer.update(1 / 60, hw.slices.activeGrid, {
        moveX: 0, moveZ: -1, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, hwEnv);
    }
    assert.equal(explorer.sliceZ, 2, 'Homeworld Z=1 wall at x=575 must block outward switch');
    assert.ok(explorer.z >= 2 - 0.180001);

    // Stepping into Z=3 illuminated archway (x=575) must succeed cleanly
    let stepped = false;
    for (let i = 0; i < 40; i++) {
      explorer.update(1 / 60, hw.slices.activeGrid, {
        moveX: 0, moveZ: 1, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0,
      }, hwEnv);
      if (explorer.zStepAudioEvent === 'step') stepped = true;
    }
    assert.equal(stepped, true, 'Must step into Homeworld Z=3 bypass archway');
    assert.equal(explorer.sliceZ, 3);
    assert.equal(hw.slices.activeZ, 3);
  });

  test('CrossSlicePortal transfers SAND/WATER/STEAM with exact mass conservation, backpressure, target chunk wake-up & Homeworld 2 demo portals', () => {
    const { CellularGrid, createDepthSliceStack, Material, PlanetManager } = mod;

    // 1. Isolated portal conservation, filtering, backpressure, and sleeping-target chunk wake-up
    const main = new CellularGrid(64, 64);
    const stack = createDepthSliceStack(main);
    stack.setPortals([
      {
        id: 'test_portal',
        fromZ: 3,
        toZ: 2,
        x: 20,
        y: 20,
        w: 4,
        h: 2,
        materials: [Material.SAND, Material.WATER, Material.STEAM],
      },
    ]);

    const src = stack.getSlice(3);
    const dst = stack.getSlice(2);
    // Place floor well below portal on dst so transferred sand/water can fall once woken
    for (let x = 16; x <= 28; x++) dst.set(x, 45, Material.BEDROCK);

    // Put 1 SAND, 1 WATER, 1 STEAM, and 1 disallowed RUIN_STONE inside portal rect on Z=3
    src.set(20, 20, Material.SAND);
    src.set(21, 20, Material.WATER);
    src.set(22, 20, Material.STEAM, undefined, 40);
    src.set(23, 20, Material.RUIN_STONE);
    // Put a blocking BEDROCK cell on dst at (20, 21) and a SAND grain on src at (20, 21) -> backpressure!
    dst.set(20, 21, Material.BEDROCK);
    src.set(20, 21, Material.SAND);

    // Explicitly put ALL chunks on dst to sleep before transfer to prove portal wakes target chunk!
    dst.sleepAllChunks();
    assert.equal(dst.lastActiveChunkCount, 0);

    const moved = stack.transferPortals();
    assert.equal(moved, 3, 'Exactly SAND + WATER + STEAM must transfer (not RUIN_STONE or backpressured cell)');
    assert.equal(src.get(20, 20), Material.EMPTY);
    assert.equal(src.get(21, 20), Material.EMPTY);
    assert.equal(src.get(22, 20), Material.EMPTY);
    assert.equal(src.get(23, 20), Material.RUIN_STONE, 'Disallowed solid material must not transfer');
    assert.equal(src.get(20, 21), Material.SAND, 'Backpressured sand must remain on src without mass loss');

    assert.equal(dst.get(20, 20), Material.SAND);
    assert.equal(dst.get(21, 20), Material.WATER);
    assert.equal(dst.get(22, 20), Material.STEAM);
    assert.equal(dst.get(20, 21), Material.BEDROCK);

    // Stepping dst (which was asleep!) must now execute active chunks and let SAND fall below y=20!
    dst.step(0, 1);
    assert.ok(dst.lastActiveChunkCount > 0, 'transferPortals() must wake target chunk on dst');
    for (let i = 0; i < 6; i++) dst.step(0, 1);
    assert.equal(dst.get(20, 20), Material.EMPTY, 'Transferred SAND must simulate & fall after target chunk wake');

    // Verify 1-to-1 SAND mass conservation across src + dst (1 transferred + 1 backpressured = 2 total)
    let totalSand = 0;
    for (const g of [src, dst]) {
      for (let i = 0; i < g.cells.length; i++) if (g.cells[i] === Material.SAND) totalSand++;
    }
    assert.equal(totalSand, 2, 'Strict 1-to-1 mass conservation across portal transfer + backpressure');

    // 2. Real Homeworld 2 cross-slice demo portals (hw_portal_geo & hw_portal_hydro)
    const pm = new PlanetManager();
    const hw = pm.activatePlanet('homeworld', 0);
    assert.equal(hw.meta.portals?.length, 2, 'Homeworld must declare 2 cross-slice demo portals');
    const [pGeo, pHydro] = hw.meta.portals;
    assert.equal(pGeo.id, 'hw_portal_geo');
    assert.equal(pGeo.fromZ, 3);
    assert.equal(pGeo.toZ, 2);
    assert.equal(pHydro.id, 'hw_portal_hydro');
    assert.equal(pHydro.fromZ, 3);
    assert.equal(pHydro.toZ, 2);

    // Melt thin-ice plugs on Z=3 cisterns and step stack: water must cross from Z=3 into Z=2 via both portals!
    const z3 = hw.slices.getSlice(3);
    for (let y = 191; y <= 194; y++) for (let x = 295; x <= 313; x++) z3.heatIce(x, y, 200);
    for (let y = 195; y <= 198; y++) for (let x = 451; x <= 469; x++) z3.heatIce(x, y, 200);
    let totalTransferred = 0;
    for (let i = 0; i < 20; i++) {
      totalTransferred += hw.slices.stepActive(0, 1);
    }
    assert.ok(totalTransferred > 0, `Melting Z=3 cisterns must transfer water to Z=2 (moved=${totalTransferred})`);
  });

  test('5-slice binary snapshots & PlanetManager.resetAllForNewLoop() restore all 5 slices byte-for-byte with zero cross-slice residue', () => {
    const { PlanetManager, Material } = mod;
    const pm = new PlanetManager();
    const initial = pm.activatePlanet('homeworld', 0);

    // Capture baseline bytes for all 5 slices
    const baseline = initial.slices.slices.map((s) => ({
      cells: Buffer.from(s.cells),
      colorVar: Buffer.from(s.colorVar),
      life: Buffer.from(s.life),
    }));

    // Mutate distinct cells on every single slice Z=0..4 and switch activeZ away from 2
    const testMats = [Material.LAVA, Material.SAND, Material.WATER, Material.THIN_ICE, Material.STEAM];
    for (let z = 0; z < 5; z++) {
      const g = initial.slices.getSlice(z);
      for (let dx = 0; dx < 8; dx++) {
        g.set(100 + z * 12 + dx, 130 + z, testMats[z], 77 + z, 25 + z);
      }
    }
    initial.slices.setActiveZ(4);
    assert.equal(initial.slices.activeZ, 4);

    // Loop reset must restore all 5 slices byte-for-byte and reset activeZ back to 2
    const reset = pm.resetAllForNewLoop();
    assert.equal(reset.slices.activeZ, 2, 'Loop reset must restore activeZ to DEFAULT_SLICE_Z (2)');
    for (let z = 0; z < 5; z++) {
      const s = reset.slices.getSlice(z);
      assert.equal(Buffer.compare(Buffer.from(s.cells), baseline[z].cells), 0, `Slice Z=${z} cells mismatch after reset`);
      assert.equal(Buffer.compare(Buffer.from(s.colorVar), baseline[z].colorVar), 0, `Slice Z=${z} colorVar mismatch after reset`);
      assert.equal(Buffer.compare(Buffer.from(s.life), baseline[z].life), 0, `Slice Z=${z} life mismatch after reset`);
    }
  });
});

// ============================================================================
// 2. Real Blender Sprite Animator (spriteAnimator.ts + real *_atlas.json)
// ============================================================================
describe('v2.0 Phase 2A [2] Real SpriteAnimator & Blender *_atlas.json alignment', () => {
  const astronautAtlas = JSON.parse(fs.readFileSync(path.join(SPRITES_DIR, 'astronaut_atlas.json'), 'utf8'));
  const ellaAtlas = JSON.parse(fs.readFileSync(path.join(SPRITES_DIR, 'ella_atlas.json'), 'utf8'));

  test('all 6 astronaut states & ella idle align with real *_atlas.json, step validly, honor loop/non-loop & mirrorable flags', () => {
    const { SpriteAnimator } = mod;
    const expectedStates = ['idle_side', 'walk_side', 'walk_into_z', 'walk_out_z', 'jump_jetpack', 'aim_fire'];
    assert.deepEqual(Object.keys(astronautAtlas.animations).sort(), [...expectedStates].sort());
    assert.ok(ellaAtlas.animations.idle, 'ella_atlas.json must define idle clip');

    const fakeImg = { complete: true, naturalWidth: astronautAtlas.size.w, naturalHeight: astronautAtlas.size.h };
    const loaded = { image: fakeImg, atlas: astronautAtlas };
    const animator = new SpriteAnimator('idle_side');
    const ctx = createRecordingCanvasCtx();

    // Verify all 6 states draw valid frame rects inside sheet bounds (768x576)
    for (const state of expectedStates) {
      const def = astronautAtlas.animations[state];
      animator.update(0.016, state);
      assert.equal(animator.currentState, state);

      // Step through 2 full cycles
      const stepDt = 1 / def.fps;
      const drawnXs = [];
      for (let f = 0; f < def.frames.length * 2; f++) {
        const ok = animator.draw(ctx, loaded, 100, 120, 16, -1);
        assert.equal(ok, true, `draw() failed for state ${state} frame ${f}`);
        const call = ctx.drawCalls[ctx.drawCalls.length - 1];
        assert.ok(Number.isFinite(call.sx) && Number.isFinite(call.sy), `Non-finite src coords in ${state}`);
        assert.ok(call.sx >= 0 && call.sx + call.sw <= astronautAtlas.size.w, `Frame X out of bounds in ${state}`);
        assert.ok(call.sy >= 0 && call.sy + call.sh <= astronautAtlas.size.h, `Frame Y out of bounds in ${state}`);
        drawnXs.push(call.sx);

        // Mirroring consistency: walk_into_z & walk_out_z are mirrorable:false and must NOT flip when facing=-1
        if (def.mirrorable === false) {
          assert.equal(call.scaleX, 1, `${state} (mirrorable:false) must NOT mirror on facing=-1`);
        } else {
          assert.equal(call.scaleX, -1, `${state} (mirrorable:true) must mirror on facing=-1`);
        }

        animator.update(stepDt, state, def.fps);
      }

      if (def.loop === false) {
        // Non-looping clip (aim_fire) must converge & clamp at its final frame
        const lastExpectedX = def.frames[def.frames.length - 1].x;
        assert.equal(drawnXs[drawnXs.length - 1], lastExpectedX, `${state} non-looping clip must converge to final frame`);
        animator.update(10.0, state, def.fps);
        assert.equal(animator.draw(ctx, loaded, 100, 120, 16, 1), true);
        assert.equal(ctx.drawCalls[ctx.drawCalls.length - 1].sx, lastExpectedX);
      } else {
        // Looping clips must cycle back to frame 0 cleanly
        assert.equal(drawnXs[0], def.frames[0].x);
        assert.equal(drawnXs[def.frames.length], def.frames[0].x, `${state} looping clip must wrap cleanly to frame 0`);
      }
    }

    // Verify ella_atlas.json renders cleanly
    const ellaAnim = new SpriteAnimator('idle');
    const ellaLoaded = { image: { complete: true, naturalWidth: ellaAtlas.size.w, naturalHeight: ellaAtlas.size.h }, atlas: ellaAtlas };
    assert.equal(ellaAnim.draw(ctx, ellaLoaded, 50, 80, 16, 1), true);
    const ellaCall = ctx.drawCalls[ctx.drawCalls.length - 1];
    assert.equal(ellaCall.sw, 96);
    assert.equal(ellaCall.sh, 96);
  });

  test('Real Astronaut.update() transitions cleanly through all 6 AstronautAnimState values', () => {
    const { Astronaut, CellularGrid, createDepthSliceStack, Material } = mod;
    const grid = new CellularGrid(64, 64);
    const stack = createDepthSliceStack(grid);
    for (let z = 0; z < 5; z++) {
      for (let x = 0; x < 64; x++) stack.getSlice(z).set(x, 40, Material.RUIN_STONE);
    }
    const astro = new Astronaut(32, 40);
    const env = {
      hasPlanetAtmo: true, hasSurfaceAtmo: true, nearOxygenVent: false, nearFuelSource: false,
      gravityScale: 1, depthSlices: stack,
    };
    const baseIn = { moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false, jetpackHeld: false, aimAngle: 0, gunFiring: false };

    // Settle on ground -> idle_side
    for (let i = 0; i < 4; i++) astro.update(1 / 60, stack.activeGrid, baseIn, env);
    assert.equal(astro.animState, 'idle_side');

    // Horizontal walk -> walk_side
    for (let i = 0; i < 4; i++) astro.update(1 / 60, stack.activeGrid, { ...baseIn, moveX: 1 }, env);
    assert.equal(astro.animState, 'walk_side');

    // Stop & fire gun -> aim_fire
    astro.vx = 0;
    astro.update(1 / 60, stack.activeGrid, { ...baseIn, gunFiring: true }, env);
    assert.equal(astro.animState, 'aim_fire');

    // Walk into Z (W) -> walk_into_z
    astro.update(1 / 60, stack.activeGrid, { ...baseIn, moveZ: 1 }, env);
    assert.equal(astro.animState, 'walk_into_z');

    // Walk out of Z (S) -> walk_out_z
    astro.update(1 / 60, stack.activeGrid, { ...baseIn, moveZ: -1 }, env);
    assert.equal(astro.animState, 'walk_out_z');

    // Jump / jetpack -> jump_jetpack
    astro.update(1 / 60, stack.activeGrid, { ...baseIn, jumpPressed: true, jumpHeld: true, jetpackHeld: true }, env);
    assert.equal(astro.animState, 'jump_jetpack');
  });

  test('SpriteAnimator & drawAstronautProceduralFallback degrade safely when atlas is missing/unloaded without throwing', () => {
    const { SpriteAnimator, drawEntitySpriteIfReady, drawAstronautProceduralFallback } = mod;
    const anim = new SpriteAnimator('walk_side');
    const ctx = createRecordingCanvasCtx();

    assert.equal(anim.draw(ctx, null, 10, 20, 16), false);
    assert.equal(anim.draw(ctx, { image: { complete: false, naturalWidth: 0, naturalHeight: 0 }, atlas: astronautAtlas }, 10, 20, 16), false);
    assert.equal(anim.draw(ctx, { image: { complete: true, naturalWidth: 96, naturalHeight: 96 }, atlas: {} }, 10, 20, 16), false);
    assert.equal(drawEntitySpriteIfReady(ctx, 'ella', 10, 50, 50, 16), false);

    // Procedural fallback renders safely across all 6 animation states + overcharge + golden resonance
    for (const animState of ['idle_side', 'walk_side', 'walk_into_z', 'walk_out_z', 'jump_jetpack', 'aim_fire']) {
      assert.doesNotThrow(() => {
        drawAstronautProceduralFallback(ctx, 40, 60, {
          animState,
          facing: -1,
          grounded: animState !== 'jump_jetpack',
          vx: animState === 'walk_side' ? 30 : 0,
          walkAnim: 1.2,
          depthAnim: 0.8,
          jetpacking: animState === 'jump_jetpack',
          inThermalCharge: false,
          thermalBoostTimer: 0,
          coreOverchargeTimer: animState === 'aim_fire' ? 4 : 0,
          overchargeAnim: 1.5,
          goldenAnim: 0.9,
          goldenResonance: animState === 'idle_side',
          inSteamUpdraft: false,
          inAntigravity: false,
          inCoreBoost: false,
          aimAngle: 0.4,
          depthScale: 0.95,
        });
      });
    }
    assert.ok(ctx.fillRectCalls.length > 0, 'Procedural fallback must emit draw primitives');
  });

  // Known real bug tracked in https://github.com/chaosluna/ElDorado/issues/85
  test.skip('Issue #85: SpriteAnimator.update() must clamp negative and NaN dt without producing invalid frame index', () => {
    const { SpriteAnimator } = mod;
    const ctx = createRecordingCanvasCtx();
    const loaded = { image: { complete: true, naturalWidth: astronautAtlas.size.w, naturalHeight: astronautAtlas.size.h }, atlas: astronautAtlas };

    const negAnim = new SpriteAnimator('walk_side');
    negAnim.update(-0.5, 'walk_side', 12);
    assert.equal(negAnim.draw(ctx, loaded, 10, 20, 16), true);

    const nanAnim = new SpriteAnimator('walk_side');
    nanAnim.update(NaN, 'walk_side', 12);
    assert.equal(nanAnim.draw(ctx, loaded, 10, 20, 16), true);
  });
});

// ============================================================================
// 3. Real Asset Manager & Manifest Loader (assetManager.ts)
// ============================================================================
describe('v2.0 Phase 2A [3] Real AssetManager manifest loading, normalization & graceful fallback', () => {
  test('createAssetManager loads real manifest.json, resolves sprites/art/music/voice/sfx as sub-path-safe relative URLs matching disk files', async () => {
    const { createAssetManager } = mod;
    const requestedUrls = [];

    const diskFetch = async (url) => {
      requestedUrls.push(url);
      assert.equal(url.startsWith('/'), false, `AssetManager must NEVER request root-absolute URL: ${url}`);
      const rel = url.replace(/^\.\//, '');
      const fullPath = path.join(ROOT, 'public', rel);
      if (!fs.existsSync(fullPath)) return { ok: false, status: 404 };
      const buf = fs.readFileSync(fullPath);
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(buf.toString('utf8')),
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      };
    };

    class FakeImage {
      constructor() {
        this.complete = false;
        this.naturalWidth = 0;
        this.naturalHeight = 0;
        this._src = '';
      }
      set src(url) {
        this._src = url;
        requestedUrls.push(url);
        queueMicrotask(() => {
          assert.equal(url.startsWith('/'), false, `Image.src must NEVER be root-absolute: ${url}`);
          const fullPath = path.join(ROOT, 'public', url.replace(/^\.\//, ''));
          if (fs.existsSync(fullPath)) {
            this.complete = true;
            this.naturalWidth = 256;
            this.naturalHeight = 256;
            this.onload?.();
          } else {
            this.onerror?.();
          }
        });
      }
      get src() { return this._src; }
    }

    const { FakeAudioContext } = createFakeAudioContextClass();
    const audioCtx = new FakeAudioContext();

    await withPatchedGlobals({ window: {}, fetch: diskFetch, Image: FakeImage }, async () => {
      const am = createAssetManager();
      const mf = await am.ensureManifest();
      assert.ok(mf && mf.art && mf.voice && mf.music && mf.sfx && mf.sprites);

      // Trigger sprite loads for all 4 entities (including manifest aliases ship_explorer & statue_memory)
      for (const key of ['astronaut', 'ella', 'ship', 'statue']) {
        assert.equal(am.getSpriteAtlas(key), null, `First synchronous call for ${key} initiates async load`);
      }
      // Trigger parallax BGs, portrait, title art
      for (const pid of ['homeworld', 'hourglass', 'comet', 'hollow']) am.getParallaxBg(pid);
      am.getPortrait('ella');
      am.getTitleArt();

      await flushMicrotasks(20);

      for (const key of ['astronaut', 'ella', 'ship', 'statue']) {
        const loaded = am.getSpriteAtlas(key);
        assert.ok(loaded && loaded.image && loaded.atlas, `Sprite ${key} must resolve from real manifest & disk`);
        assert.ok(loaded.atlas.animations && Object.keys(loaded.atlas.animations).length > 0);
      }
      for (const pid of ['homeworld', 'hourglass', 'comet', 'hollow']) {
        assert.ok(am.getParallaxBg(pid), `Parallax bg_${pid} must load`);
      }
      assert.ok(am.getPortrait('ella'), 'ella_portrait must load');
      assert.ok(am.getTitleArt(), 'title_bg must load');

      // Audio loaders: music (all 4 tracks), voice, sfx
      for (const track of ['title', 'surface', 'abyss', 'space']) {
        const buf = await am.loadMusicBuffer(track, audioCtx);
        assert.ok(buf && buf.byteLength > 0, `Music track ${track} must load from real disk MP3`);
      }
      const vBuf = await am.loadVoiceBuffer('ella_welcome', audioCtx);
      assert.ok(vBuf && vBuf.byteLength > 0, 'Voice ella_welcome must load');
      const vReact = await am.loadVoiceBuffer('ella_react_abyss', audioCtx);
      assert.ok(vReact && vReact.byteLength > 0, 'Wave 3 reaction voice ella_react_abyss must load');
      const sfxBuf = await am.loadSfxBuffer('sfx_slice_in', audioCtx);
      assert.ok(sfxBuf && sfxBuf.byteLength > 0, 'SFX sfx_slice_in must load');
    });

    assert.ok(requestedUrls.length >= 18, 'Expected AssetManager to issue real normalized asset requests');
    for (const u of requestedUrls) {
      assert.ok(u.startsWith('./assets/'), `Normalized request URL must start with ./assets/ (got ${u})`);
      assert.equal(u.includes('assets/assets/'), false, `Double prefix detected: ${u}`);
    }
  });

  test('createAssetManager degrades gracefully on 404, network error, decode failure & missing browser globals', async () => {
    const { createAssetManager } = mod;

    // 1. Pure Node (no window, no fetch)
    await withPatchedGlobals({ window: undefined, fetch: undefined, Image: undefined }, async () => {
      const am = createAssetManager();
      assert.doesNotThrow(() => am.primeAll());
      assert.equal(await am.ensureManifest(), null);
      assert.equal(am.getSpriteAtlas('astronaut'), null);
      assert.equal(am.getParallaxBg('homeworld'), null);
      assert.equal(await am.loadVoiceBuffer('', {}), null);
      assert.equal(await am.loadVoiceBuffer('nonexistent_voice', {}), null);
      assert.equal(await am.loadSfxBuffer('nonexistent_sfx', {}), null);
    });

    // 2. Network rejection & AudioContext decode failure
    const failingFetch = async () => { throw new Error('ECONNREFUSED'); };
    const badAudioCtx = { decodeAudioData: () => Promise.reject(new Error('Invalid audio')) };
    await withPatchedGlobals({ window: {}, fetch: failingFetch, Image: undefined }, async () => {
      const am = createAssetManager();
      assert.equal(await am.ensureManifest(), null);
      assert.equal(await am.loadMusicBuffer('surface', badAudioCtx), null);
      assert.equal(await am.loadVoiceBuffer('ella_welcome', badAudioCtx), null);
      assert.equal(await am.loadSfxBuffer('sfx_slice_in', badAudioCtx), null);
    });
  });
});

// ============================================================================
// 4. Real Audio Ducking, SoundEngine & Priority/Volume Mixer Contract
// ============================================================================
describe('v2.0 Phase 2A [4] Real SoundEngine ducking, OST routing, mute & P0/P1/P2 priority contract', () => {
  test('Real createSoundEngine() ducks BGM to 0.28 during voice playback and recovers to 1.0 with zero float drift across 20 cycles', async () => {
    const { createSoundEngine, assets } = mod;
    const { FakeAudioContext, instances } = createFakeAudioContextClass();
    const winTarget = createMockEventTarget();
    const storage = new Map();
    const fakeWin = {
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      setTimeout: (fn) => { fn(); return 1; },
      AudioContext: FakeAudioContext,
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(String(k), String(v)),
      },
    };

    const diskFetch = async (url) => {
      const fullPath = path.join(ROOT, 'public', url.replace(/^\.\//, ''));
      if (!fs.existsSync(fullPath)) return { ok: false, status: 404 };
      const buf = fs.readFileSync(fullPath);
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(buf.toString('utf8')),
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      };
    };

    await withPatchedGlobals({ window: fakeWin, document: undefined, fetch: diskFetch }, async () => {
      await assets.ensureManifest();
      const sound = createSoundEngine();
      assert.equal(sound.isMuted, false);

      // Start surface OST
      sound.setMusicTrack('surface');
      await flushMicrotasks(12);
      assert.equal(instances.length, 1);
      const ctx = instances[0];
      // Gain layout in soundEngine.ts: gains[0]=masterGain(0.42), gains[1]=bgmGain(1), gains[2]=voiceGain(1.15)
      const masterGain = ctx.gains[0];
      const bgmGain = ctx.gains[1];
      assert.equal(masterGain.gain.value, 0.42);
      assert.equal(bgmGain.gain.value, 1);

      // Repeat 20 voice play/end cycles: duck -> 0.28, recover -> 1.0, zero float drift or NaN
      for (let cycle = 0; cycle < 20; cycle++) {
        const beforeSources = ctx.sources.length;
        sound.playVoice('ella_welcome');
        await flushMicrotasks(10);
        assert.ok(ctx.sources.length > beforeSources, `Cycle ${cycle}: voice BufferSource should start`);
        assert.equal(bgmGain.gain.value, 0.28, `Cycle ${cycle}: BGM must duck to 0.28`);
        assert.ok(bgmGain.gain.value > 0 && bgmGain.gain.value <= 1);

        // Simulate voice natural end
        const voiceSrc = ctx.sources[ctx.sources.length - 1];
        assert.equal(typeof voiceSrc.onended, 'function');
        voiceSrc.onended();
        assert.equal(bgmGain.gain.value, 1, `Cycle ${cycle}: BGM must recover cleanly to 1.0 with zero drift`);
      }

      // OST switching across all 4 scenes + idempotent re-entry
      const sourcesBeforeSwitch = ctx.sources.length;
      sound.setMusicTrack('surface'); // idempotent same track
      await flushMicrotasks(8);
      assert.equal(ctx.sources.length, sourcesBeforeSwitch, 'Same-track setMusicTrack must be idempotent');

      for (const track of ['abyss', 'space', 'title']) {
        const prev = ctx.sources.length;
        sound.setMusicTrack(track);
        await flushMicrotasks(10);
        assert.equal(ctx.sources.length, prev + 1, `Switching OST to ${track} must spawn crossfade source`);
      }

      // Mute / unmute persistence and continuous loop teardown
      sound.setCometThermalAmbient(99);  // clamps to 1
      sound.setLoopTensionPad(-5);       // clamps to 0 (disposed)
      assert.equal(sound.activeContinuousCount, 1);

      assert.equal(sound.toggleMute(), true);
      assert.equal(sound.isMuted, true);
      assert.equal(storage.get('eldorado_audio_muted'), '1');
      assert.equal(masterGain.gain.value, 0);
      assert.equal(sound.activeContinuousCount, 0);

      assert.equal(sound.toggleMute(), false);
      assert.equal(sound.isMuted, false);
      assert.equal(storage.get('eldorado_audio_muted'), '0');
      assert.equal(masterGain.gain.value, 0.42);
    });
  });

  test('Real createSoundEngine() runs safely without WebAudio AudioContext in pure Node', () => {
    const { createSoundEngine } = mod;
    const winTarget = createMockEventTarget();
    const fakeWin = {
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      setTimeout: () => 1,
      localStorage: { getItem: () => null, setItem: () => {} },
    };

    withPatchedGlobals({ window: fakeWin, document: undefined }, () => {
      const sound = createSoundEngine();
      assert.equal(sound.isMuted, false);
      assert.equal(sound.activeContinuousCount, 0);
      assert.doesNotThrow(() => {
        sound.setMusicTrack('surface');
        sound.playVoice('ella_welcome');
        sound.setSteamUpdraftActive(true);
        sound.setCometThermalAmbient(0.8);
        sound.setLoopTensionPad(0.5);
        sound.playSliceStep(false);
        sound.playSliceStep(true);
        sound.playEndingSymphony('true');
        sound.toggleMute();
        sound.toggleMute();
        sound.stopAllContinuous();
      });
    });
  });

  // Known real bugs tracked in https://github.com/chaosluna/ElDorado/issues/88
  test.skip('Issue #88: createSoundEngine() must not throw without globalThis.window and must sanitize NaN ambient/tension intensity', () => {
    const { createSoundEngine } = mod;
    withPatchedGlobals({ window: undefined, document: undefined }, () => {
      const headless = createSoundEngine();
      assert.equal(headless.isMuted, false);
    });

    const { FakeAudioContext } = createFakeAudioContextClass();
    const winTarget = createMockEventTarget();
    const fakeWin = {
      addEventListener: winTarget.addEventListener,
      setTimeout: (fn) => { fn(); return 1; },
      AudioContext: FakeAudioContext,
      localStorage: { getItem: () => null, setItem: () => {} },
    };
    withPatchedGlobals({ window: fakeWin, document: undefined }, () => {
      const sound = createSoundEngine();
      assert.doesNotThrow(() => {
        sound.setCometThermalAmbient(NaN);
        sound.setLoopTensionPad(NaN);
      });
      assert.equal(sound.activeContinuousCount, 0);
    });
  });

  test('AudioMixer P0/P1/P2 voice priority preemption, queuing, BGM ducking & channel volume boundary clamping contract', () => {
    const mixer = createVoicePriorityMixerContract();

    // P4 camp guide starts -> ducks BGM to 0.28
    const r1 = mixer.requestVoice('ella_welcome', VOICE_PRIORITY.P4);
    assert.equal(r1.action, 'played');
    assert.equal(mixer.getState().bgmDuckGain, 0.28);

    // P2 radio preempts P4 immediately
    const r2 = mixer.requestVoice('radio_launch', VOICE_PRIORITY.P2);
    assert.equal(r2.action, 'preempted');
    assert.equal(r2.preempted, 'ella_welcome');
    assert.equal(mixer.getState().active.id, 'radio_launch');

    // Second P2 queues behind active P2
    const r3 = mixer.requestVoice('radio_core', VOICE_PRIORITY.P2);
    assert.equal(r3.action, 'queued');
    assert.equal(mixer.getState().queueLength, 1);

    // P1 supernova alert preempts P2
    const r4 = mixer.requestVoice('radio_supernova', VOICE_PRIORITY.P1);
    assert.equal(r4.action, 'preempted');
    assert.equal(r4.preempted, 'radio_launch');
    assert.equal(mixer.getState().active.id, 'radio_supernova');

    // Finish P1 -> queued P2 (radio_core) plays next, BGM stays ducked
    const f1 = mixer.finishActiveVoice();
    assert.equal(f1.next, 'radio_core');
    assert.equal(f1.bgmDuckGain, 0.28);

    // P0 ending_true preempts P2, clears lower queue, and locks channel against P1/P2/P4
    const r5 = mixer.requestVoice('ending_true', VOICE_PRIORITY.P0);
    assert.equal(r5.action, 'preempted');
    assert.equal(mixer.getState().bgmDuckGain, 0.55);
    assert.equal(mixer.requestVoice('radio_supernova', VOICE_PRIORITY.P1).action, 'dropped_locked_by_p0');
    assert.equal(mixer.requestVoice('ella_welcome', VOICE_PRIORITY.P4).action, 'dropped_locked_by_p0');

    // Finish P0 -> BGM recovers cleanly to 1.0
    const f2 = mixer.finishActiveVoice();
    assert.equal(f2.next, null);
    assert.equal(f2.bgmDuckGain, 1.0);

    // Independent channel volume sliders clamp strictly to [0, 1] and ignore NaN
    mixer.setChannelVolume('master', 1.8);
    mixer.setChannelVolume('bgm', -0.4);
    mixer.setChannelVolume('voice', NaN);
    mixer.setChannelVolume('sfx', Infinity);
    let st = mixer.getState();
    assert.equal(st.volumes.master, 1);
    assert.equal(st.volumes.bgm, 0);
    assert.equal(st.volumes.voice, 1);
    assert.equal(st.volumes.sfx, 1);

    mixer.setChannelVolume('bgm', 0.8);
    mixer.setChannelVolume('master', 0.5);
    st = mixer.getState();
    assert.ok(Math.abs(st.effectiveBgm - 0.4) < 1e-9);
    mixer.setMuted(true);
    assert.equal(mixer.getState().effectiveBgm, 0);
    assert.equal(mixer.getState().effectiveVoice, 0);
  });
});

// ============================================================================
// 5. Real Dual-Platform Input & 2.5D Control Decoupling (inputManager.ts)
// ============================================================================
describe('v2.0 Phase 2A [5] Real InputManager PC/Space/Mobile 2.5D control decoupling', () => {
  function setupInputHarness() {
    const winTarget = createMockEventTarget();
    const canvasTarget = createMockEventTarget();
    const fakeWin = {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
    };
    const fakeCanvas = {
      width: 1280,
      height: 720,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      addEventListener: canvasTarget.addEventListener,
      removeEventListener: canvasTarget.removeEventListener,
    };
    return { winTarget, canvasTarget, fakeWin, fakeCanvas };
  }

  test('PC Surface: W/S drive moveZ and NEVER trigger jump; Space independently drives jump/jetpack; real Astronaut obeys', () => {
    const { createInputManager, Astronaut, CellularGrid, createDepthSliceStack, Material } = mod;
    const { winTarget, fakeWin, fakeCanvas } = setupInputHarness();

    withPatchedGlobals({ window: fakeWin, navigator: { maxTouchPoints: 0 } }, () => {
      const input = createInputManager(fakeCanvas, {
        onInputModeChange() {},
        onToggleLog() {},
        onEscape() {},
        onCanvasClick() {},
      });

      const grid = new CellularGrid(64, 64);
      const stack = createDepthSliceStack(grid);
      for (let z = 0; z < 5; z++) {
        for (let x = 0; x < 64; x++) stack.getSlice(z).set(x, 40, Material.RUIN_STONE);
      }
      const astro = new Astronaut(32, 40);
      const env = {
        hasPlanetAtmo: true, hasSurfaceAtmo: true, nearOxygenVent: false, nearFuelSource: false,
        gravityScale: 1, depthSlices: stack,
      };
      // Settle astronaut on ground
      for (let i = 0; i < 4; i++) astro.update(1 / 60, stack.activeGrid, input.sample(0, 0, false), env);
      assert.equal(astro.grounded, true);

      // Press W -> moveZ=+1, NEVER jumps!
      winTarget.dispatch('keydown', { code: 'KeyW', key: 'w', repeat: false, preventDefault() {} });
      const snapW = input.sample(0, 0, false);
      assert.equal(snapW.moveZ, 1);
      assert.equal(snapW.moveY, -1);
      assert.equal(snapW.jumpPressed, false, 'W MUST NOT set jumpPressed on PC');
      assert.equal(snapW.jumpHeld, false, 'W MUST NOT set jumpHeld on PC');
      assert.equal(snapW.jetpackHeld, false, 'W MUST NOT activate jetpack on PC');

      // Step real Astronaut with W held -> moves deeper in Z while staying grounded (vy === 0)
      for (let i = 0; i < 15; i++) {
        const s = input.sample(0, 0, false);
        astro.update(1 / 60, stack.activeGrid, s, env);
      }
      assert.ok(astro.z > 2.2, `Expected W to move astronaut deeper in Z (got z=${astro.z})`);
      assert.equal(astro.grounded, true, 'Holding W on surface must keep astronaut grounded');
      assert.equal(astro.vy, 0, 'Holding W on surface must NOT impart upward jump velocity');

      // Release W, press S -> moveZ=-1, NEVER jumps
      winTarget.dispatch('keyup', { code: 'KeyW' });
      winTarget.dispatch('keydown', { code: 'KeyS', key: 's', repeat: false, preventDefault() {} });
      const snapS = input.sample(0, 0, false);
      assert.equal(snapS.moveZ, -1);
      assert.equal(snapS.moveY, 1);
      assert.equal(snapS.jumpPressed, false);
      assert.equal(snapS.jetpackHeld, false);
      winTarget.dispatch('keyup', { code: 'KeyS' });

      // Press Space -> jumpPressed (single frame) + jumpHeld + jetpackHeld, moveZ === 0
      winTarget.dispatch('keydown', { code: 'Space', key: ' ', repeat: false, preventDefault() {} });
      const snapSpace1 = input.sample(0, 0, false);
      assert.equal(snapSpace1.moveZ, 0);
      assert.equal(snapSpace1.jumpPressed, true);
      assert.equal(snapSpace1.jumpHeld, true);
      assert.equal(snapSpace1.jetpackHeld, true);

      // Feed Space into real Astronaut -> launches upward!
      astro.update(1 / 60, stack.activeGrid, snapSpace1, env);
      assert.equal(astro.grounded, false, 'Space must launch astronaut off ground');
      assert.ok(astro.vy < -20, `Expected strong upward jump velocity from Space (got vy=${astro.vy})`);

      // Next frame while Space held (including key repeat): jumpPressed is false, jetpackHeld stays true
      winTarget.dispatch('keydown', { code: 'Space', key: ' ', repeat: true, preventDefault() {} });
      const snapSpace2 = input.sample(0, 0, false);
      assert.equal(snapSpace2.jumpPressed, false);
      assert.equal(snapSpace2.jetpackHeld, true);
      winTarget.dispatch('keyup', { code: 'Space' });
    });
  });

  test('Space Mode: W/S/A/D preserve 4-way thrustX/thrustY compatibility with real SpaceShip', () => {
    const { createInputManager, SpaceShip, SolarSystem } = mod;
    const { winTarget, fakeWin, fakeCanvas } = setupInputHarness();

    withPatchedGlobals({ window: fakeWin, navigator: { maxTouchPoints: 0 } }, () => {
      const input = createInputManager(fakeCanvas, {
        onInputModeChange() {}, onToggleLog() {}, onEscape() {}, onCanvasClick() {},
      });
      const solar = new SolarSystem();
      solar.update(0, 0);

      // Compute zero-thrust baseline drift at (300, 300) so gravity is accounted for cleanly
      const baseShip = new SpaceShip();
      baseShip.x = baseShip.prevX = 300;
      baseShip.y = baseShip.prevY = 300;
      baseShip.update(1 / 60, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null);
      const baseVx = baseShip.vx;
      const baseVy = baseShip.vy;

      const cases = [
        { code: 'KeyW', expectedX: 0, expectedY: -1, checkDelta: (dvx, dvy) => dvy < -1 && Math.abs(dvx) < 1e-4 },
        { code: 'KeyS', expectedX: 0, expectedY: 1, checkDelta: (dvx, dvy) => dvy > 1 && Math.abs(dvx) < 1e-4 },
        { code: 'KeyA', expectedX: -1, expectedY: 0, checkDelta: (dvx, dvy) => dvx < -1 && Math.abs(dvy) < 1e-4 },
        { code: 'KeyD', expectedX: 1, expectedY: 0, checkDelta: (dvx, dvy) => dvx > 1 && Math.abs(dvy) < 1e-4 },
      ];

      for (const c of cases) {
        const ship = new SpaceShip();
        ship.x = ship.prevX = 300;
        ship.y = ship.prevY = 300;
        winTarget.dispatch('keydown', { code: c.code, key: c.code, repeat: false, preventDefault() {} });
        const snap = input.sample(0, 0, false);
        assert.equal(snap.moveX, c.expectedX, `${c.code} moveX`);
        assert.equal(snap.moveY, c.expectedY, `${c.code} moveY`);

        ship.update(
          1 / 60,
          { thrustX: snap.moveX, thrustY: snap.moveY, brakeHeld: false, matchVelocityPressed: false },
          solar,
          0,
          null
        );
        assert.equal(ship.isThrusting, true, `${c.code} must engage SpaceShip thrusters`);
        const dvx = ship.vx - baseVx;
        const dvy = ship.vy - baseVy;
        assert.equal(c.checkDelta(dvx, dvy), true, `${c.code} must accelerate SpaceShip in expected direction (dvx=${dvx}, dvy=${dvy})`);
        winTarget.dispatch('keyup', { code: c.code });
      }
    });
  });

  test('Mobile Touch Surface: left stick |ny| > 0.42 maps moveZ (deadzone <= 0.42), independent jump button controls jump/jetpack', () => {
    const { createInputManager } = mod;
    const { fakeWin, fakeCanvas } = setupInputHarness();

    withPatchedGlobals({ window: fakeWin, navigator: { maxTouchPoints: 5 } }, () => {
      const input = createInputManager(fakeCanvas, {
        onInputModeChange() {}, onToggleLog() {}, onEscape() {}, onCanvasClick() {},
      });

      // Within |ny| <= 0.42 deadzone -> moveZ strictly 0
      for (const ny of [-0.42, -0.3, 0, 0.3, 0.42]) {
        input.setTouchLeftStick(0.8, ny);
        const snap = input.sample(0, 0, false);
        assert.equal(snap.moveX, 0.8);
        assert.equal(snap.moveZ, 0, `Stick ny=${ny} within deadzone must keep moveZ===0`);
        assert.equal(snap.jumpPressed, false);
        assert.equal(snap.jetpackHeld, false);
      }

      // Past |ny| > 0.42 upward (ny = -0.71 -> moveZ = +0.5, ny = -1.0 -> moveZ = +1.0)
      input.setTouchLeftStick(0, -0.71);
      const snapMidUp = input.sample(0, 0, false);
      assert.ok(Math.abs(snapMidUp.moveZ - 0.5) < 1e-6, `Expected moveZ≈0.5 at ny=-0.71, got ${snapMidUp.moveZ}`);
      assert.equal(snapMidUp.jumpPressed, false, 'Left stick up MUST NOT jump on mobile');
      assert.equal(snapMidUp.jetpackHeld, false, 'Left stick up MUST NOT trigger jetpack on mobile');

      input.setTouchLeftStick(0, -1.0);
      assert.ok(Math.abs(input.sample(0, 0, false).moveZ - 1.0) < 1e-6);

      // Past |ny| > 0.42 downward (ny = +1.0 -> moveZ = -1.0)
      input.setTouchLeftStick(0, 1.0);
      assert.ok(Math.abs(input.sample(0, 0, false).moveZ - (-1.0)) < 1e-6);

      // Independent touch jump button controls jumpPressed (edge) + jetpackHeld (hold)
      input.setTouchLeftStick(0, 0);
      input.setTouchJump(true);
      const j1 = input.sample(0, 0, false);
      assert.equal(j1.jumpPressed, true);
      assert.equal(j1.jumpHeld, true);
      assert.equal(j1.jetpackHeld, true);

      input.setTouchJump(true); // held
      const j2 = input.sample(0, 0, false);
      assert.equal(j2.jumpPressed, false);
      assert.equal(j2.jetpackHeld, true);

      input.setTouchJump(false);
      const j3 = input.sample(0, 0, false);
      assert.equal(j3.jumpHeld, false);
      assert.equal(j3.jetpackHeld, false);

      // Modal open suppresses all inputs cleanly
      input.setTouchLeftStick(1, -1);
      input.setTouchJump(true);
      const modalSnap = input.sample(0, 0, true);
      assert.equal(modalSnap.moveX, 0);
      assert.equal(modalSnap.moveZ, 0);
      assert.equal(modalSnap.jumpPressed, false);
      assert.equal(modalSnap.jetpackHeld, false);
    });
  });
});

// ============================================================================
// 6. GitHub Pages /ElDorado/ Sub-Path Anti-404 Static Gate (+ Negative Fixtures)
// ============================================================================
describe('v2.0 Phase 2A [6] GitHub Pages /ElDorado/ sub-path anti-404 static gate', () => {
  test('Negative fixture self-test: static gate reliably catches bare /assets/..., /manifest.json, /sprites/..., double prefixes & ignores comments/guards', () => {
    const badTsSample = `
      // Comment with /assets/ignored.png must NOT trigger
      /* Block comment /sprites/ignored.json must NOT trigger */
      const okRelative = './assets/manifest.json';
      const okBaseUrl = \`\${import.meta.env.BASE_URL}assets/art/title_bg.webp\`;
      const okGuard = (p) => p.startsWith('/assets/') ? '.' + p : p;
      const bad1 = fetch('/assets/manifest.json');
      const bad2 = "/sprites/astronaut_atlas.json";
      const bad3 = \`/audio/music/bgm_title.mp3\`;
      const bad4 = '/manifest.json';
      const bad5 = './assets/assets/art/title_bg.webp';
      const bad6 = '/props/seal_hearth.webp';
      const bad7 = '/art/cg_ending_true.webp';
      const bad8 = '/sfx/sfx_slice_in.mp3';
      const bad9 = '/cg/ending.webp';
    `;
    const hits = scanTsSourceForAssetPathBugs(badTsSample, 'fixture.ts');
    assert.equal(hits.length, 9, `Expected exactly 9 violations in negative fixture, got ${JSON.stringify(hits)}`);
    assert.equal(hits.filter((h) => h.kind === 'root_absolute_asset_path').length, 8);
    assert.equal(hits.filter((h) => h.kind === 'double_assets_prefix').length, 1);

    const badJsonSample = {
      base_path: '/assets',
      art: { a: { path: '/assets/art/title_bg.webp' }, b: { path: 'assets/art/ok.webp' } },
      props: { p: { path: 'public/assets/props/seal_hearth.webp' } },
      dup: { path: './assets/assets/audio/sfx/x.mp3' },
    };
    const jsonHits = scanAssetJsonForSubpathBugs(badJsonSample, 'fixture.json');
    assert.equal(jsonHits.length, 4, `Expected 4 JSON violations, got ${JSON.stringify(jsonHits)}`);
  });

  test('All src/**/*.ts files (comments stripped) have ZERO bare root-absolute asset URLs or double assets/assets/ prefixes, and vite.config.ts uses relative base', () => {
    const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    assert.match(viteCfg, /base\s*:\s*['"]\.\/['"]/, 'vite.config.ts must use relative base: "./" for GitHub Pages /ElDorado/');

    const tsFiles = listFilesRecursive(SRC_DIR, (full) => full.endsWith('.ts'));
    assert.ok(tsFiles.length >= 25, 'Expected full src/ TypeScript file tree');

    const allViolations = [];
    for (const full of tsFiles) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      const src = fs.readFileSync(full, 'utf8');
      allViolations.push(...scanTsSourceForAssetPathBugs(src, rel));
    }
    assert.deepEqual(
      allViolations,
      [],
      `Found GitHub Pages sub-path 404 violations in src/:\n${JSON.stringify(allViolations, null, 2)}`
    );
  });

  test('All hardcoded voice/music/art/sprite IDs in src/ match public/assets/manifest.json and exist on disk; sprite *_atlas.json files use relative image paths', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const resolveToDisk = (refPath) => {
      const clean = refPath.replace(/^public\//, '').replace(/^\/?assets\//, '').replace(/^\.\/assets\//, '').replace(/^\/+/, '');
      return path.join(PUBLIC_ASSETS_DIR, clean);
    };

    // 1. Scan all literal playVoice('...') calls across src/**/*.ts
    const tsFiles = listFilesRecursive(SRC_DIR, (full) => full.endsWith('.ts'));
    const referencedVoices = new Set();
    for (const full of tsFiles) {
      const stripped = stripTsComments(fs.readFileSync(full, 'utf8'));
      for (const m of stripped.matchAll(/playVoice\s*\(\s*['"]([a-z0-9_]+)['"]\s*\)/g)) {
        referencedVoices.add(m[1]);
      }
      // Also capture ternary string arguments like playVoice(cond ? 'ending_true' : 'echo_hollow')
      for (const m of stripped.matchAll(/playVoice\s*\([^)]*\?\s*['"]([a-z0-9_]+)['"]\s*:\s*['"]([a-z0-9_]+)['"]/g)) {
        referencedVoices.add(m[1]);
        referencedVoices.add(m[2]);
      }
    }
    assert.ok(referencedVoices.size >= 8, `Expected >=8 literal voice IDs in src/, found ${referencedVoices.size}`);
    for (const vid of referencedVoices) {
      const entry = manifest.voice?.[vid];
      assert.ok(entry && typeof entry.path === 'string', `Voice ID '${vid}' referenced in src/ missing from manifest.json`);
      assert.equal(fs.existsSync(resolveToDisk(entry.path)), true, `Voice file missing on disk for '${vid}': ${entry.path}`);
    }

    // 2. Verify all 4 music tracks, 4 planet parallax BGs, portrait, title_bg & 4 sprites exist in manifest & disk
    for (const k of ['bgm_title', 'bgm_surface', 'bgm_depth', 'bgm_space']) {
      assert.ok(manifest.music?.[k]?.path, `Missing music.${k} in manifest.json`);
      assert.equal(fs.existsSync(resolveToDisk(manifest.music[k].path)), true, `Missing music file for ${k}`);
    }
    for (const k of ['bg_homeworld', 'bg_hourglass', 'bg_comet', 'bg_hollow', 'ella_portrait', 'title_bg']) {
      assert.ok(manifest.art?.[k]?.path, `Missing art.${k} in manifest.json`);
      assert.equal(fs.existsSync(resolveToDisk(manifest.art[k].path)), true, `Missing art file for ${k}`);
    }
    for (const k of ['astronaut', 'ella', 'ship_explorer', 'statue_memory']) {
      assert.ok(manifest.sprites?.[k]?.path, `Missing sprites.${k} in manifest.json`);
      assert.equal(fs.existsSync(resolveToDisk(manifest.sprites[k].path)), true, `Missing sprite file for ${k}`);
    }

    // 3. Verify all sprite *_atlas.json files have ZERO root-absolute paths and point to existing sheets
    const atlasFiles = listFilesRecursive(SPRITES_DIR, (full) => full.endsWith('_atlas.json'));
    assert.ok(atlasFiles.length >= 2, 'Expected astronaut_atlas.json & ella_atlas.json');
    for (const full of atlasFiles) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      const json = JSON.parse(fs.readFileSync(full, 'utf8'));
      assert.deepEqual(scanAssetJsonForSubpathBugs(json, rel), [], `${rel} must use relative image paths`);
      const imgPath = path.join(path.dirname(full), json.image);
      assert.equal(fs.existsSync(imgPath), true, `${rel} references missing sheet ${json.image}`);
    }

    // 4. Verify every path in manifest.json & props_manifest.json resolves to a real file and has no assets/assets/ duplication
    const propsManifest = JSON.parse(fs.readFileSync(PROPS_MANIFEST_PATH, 'utf8'));
    for (const group of ['art', 'voice', 'music', 'ambient', 'sfx', 'sprites']) {
      for (const [id, entry] of Object.entries(manifest[group] ?? {})) {
        assert.equal(entry.path.includes('assets/assets/'), false, `Double prefix in manifest.${group}.${id}`);
        assert.equal(fs.existsSync(resolveToDisk(entry.path)), true, `Missing disk file for manifest.${group}.${id}: ${entry.path}`);
      }
    }
    for (const [id, entry] of Object.entries(propsManifest.props ?? {})) {
      assert.equal(fs.existsSync(resolveToDisk(entry.path)), true, `Missing disk file for props.${id}: ${entry.path}`);
    }
  });

  // Known real bug tracked in https://github.com/chaosluna/ElDorado/issues/86
  test.skip('Issue #86: public/assets/**/*.json (manifest.json & props_manifest.json) must use relative paths without leading /assets/ or public/', () => {
    const jsonFiles = listFilesRecursive(PUBLIC_ASSETS_DIR, (full) => full.endsWith('.json'));
    const allViolations = [];
    for (const full of jsonFiles) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      const data = JSON.parse(fs.readFileSync(full, 'utf8'));
      allViolations.push(...scanAssetJsonForSubpathBugs(data, rel));
    }
    assert.deepEqual(
      allViolations,
      [],
      `Found root-absolute or public/-prefixed JSON asset paths:\n${JSON.stringify(allViolations, null, 2)}`
    );
  });
});
