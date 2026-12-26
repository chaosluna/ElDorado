import {
  LoopPhase,
  UPGRADE_BIT_NOZZLE,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { ScoutBeaconState } from '../entities/scoutBeacon';
import { CellularGrid } from './cellularGrid';
import { Material, packABGR } from './materials';
import { getSensorKind } from './mechanisms';
import { PlanetDefinition, PlanetId, PlanetInstanceMeta } from './planetTypes';

export interface SkyAtmosphereState {
  skyTopR: number; skyTopG: number; skyTopB: number;
  skyBotR: number; skyBotG: number; skyBotB: number;
  starVisibility: number; ambientDarkness: number; caveMaxDarkness: number;
  ambientShadowR: number; ambientShadowG: number; ambientShadowB: number;
  caveShadowR: number; caveShadowG: number; caveShadowB: number;
}

export interface DynamicLightContext {
  loopPhase: LoopPhase; loopElapsed: number; loopProgress: number; ambientHeat: number;
  shipUnlocked: boolean; statueLinked: boolean; memoryPulse: number; relicMask: number; upgradeMask: number;
  astroX: number; astroY: number; astroFacing: number; astroJetpacking: boolean;
  astroCoreOvercharge: boolean; astroOverchargeTimer: number; astroGoldenResonance: boolean;
  beaconActive: boolean; beaconOnPlanet: boolean; beaconX: number; beaconY: number; beaconState: ScoutBeaconState;
}

type LightTint = 'none' | 'warm' | 'lava' | 'cyan' | 'white' | 'gold' | 'violet' | 'red';
interface LightEntry { sx: number; sy: number; r: number; cut: number; tint: LightTint; tA: number; tS: number; clip: boolean }
type AtmoKey = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

const BLUR_PAD = 4, CAVE_DEPTH = 24, INV_CAVE = 1 / CAVE_DEPTH, MAX_LIGHTS = 180, LAVA_CELL = 16;
export const BEACON_STRONG_LIGHT_RADIUS = 70;
const BEACON_R2 = BEACON_STRONG_LIGHT_RADIUS * BEACON_STRONG_LIGHT_RADIUS;
const BEACON_RAYS = 64, RAY_STEP = 2, WALL_PEN = 2.5;

const OPAQUE = new Uint8Array(24), B_OPAQUE = new Uint8Array(24);
for (const m of [
  Material.BEDROCK, Material.RUIN_STONE, Material.SOIL, Material.WOOD, Material.SAND,
  Material.THIN_ICE, Material.GRASS, Material.BASALT, Material.ANCIENT_GATE, Material.THICK_ICE, Material.CRUMBLING_STONE,
]) OPAQUE[m] = B_OPAQUE[m] = 1;
B_OPAQUE[Material.LAVA] = 1;

const HW_KEYS: readonly AtmoKey[] = [
  [0, 34, 88, 164, 112, 174, 226, 0.05, 0, 10, 16, 32],
  [44, 38, 84, 154, 128, 168, 210, 0.1, 0.05, 14, 16, 30],
  [68, 46, 34, 76, 214, 112, 58, 0.42, 0.28, 26, 14, 24],
  [94, 8, 14, 34, 24, 38, 68, 0.9, 0.56, 7, 12, 28],
  [168, 6, 11, 28, 18, 30, 58, 0.98, 0.6, 6, 10, 26],
  [192, 48, 16, 30, 146, 46, 34, 0.65, 0.48, 30, 10, 16],
  [210, 78, 18, 22, 192, 54, 28, 0.42, 0.42, 36, 10, 12],
];
const HG_KEYS: readonly AtmoKey[] = [
  [0, 82, 58, 38, 218, 168, 92, 0.07, 0.02, 22, 16, 14],
  [54, 94, 62, 34, 228, 170, 84, 0.1, 0.05, 24, 16, 14],
  [74, 38, 30, 62, 178, 90, 50, 0.48, 0.32, 24, 16, 26],
  [98, 7, 16, 38, 22, 46, 86, 0.96, 0.58, 6, 16, 36],
  [172, 6, 14, 34, 20, 42, 80, 0.98, 0.58, 6, 15, 34],
  [194, 50, 18, 26, 148, 50, 32, 0.62, 0.48, 30, 12, 14],
  [210, 74, 18, 22, 184, 56, 30, 0.44, 0.42, 36, 12, 14],
];
const HW_PRELUDE: AtmoKey = [0, 38, 94, 170, 120, 182, 232, 0.05, 0, 10, 16, 32];
const CM_COLD: AtmoKey = [0, 5, 10, 26, 15, 34, 64, 0.98, 0.58, 5, 12, 28];
const CM_HOT: AtmoKey = [1, 76, 118, 168, 240, 208, 144, 0.1, 0.02, 16, 22, 34];
const CM_RED: AtmoKey = [1, 68, 18, 26, 174, 50, 34, 0.48, 0.46, 34, 10, 16];

const ss01 = (x: number) => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function setAtmo(o: SkyAtmosphereState, a: AtmoKey): void {
  o.skyTopR = a[1]; o.skyTopG = a[2]; o.skyTopB = a[3];
  o.skyBotR = a[4]; o.skyBotG = a[5]; o.skyBotB = a[6];
  o.starVisibility = a[7]; o.ambientDarkness = a[8];
  o.ambientShadowR = a[9]; o.ambientShadowG = a[10]; o.ambientShadowB = a[11];
}
function blendAtmo(o: SkyAtmosphereState, b: AtmoKey, s: number): void {
  o.skyTopR = lerp(o.skyTopR, b[1], s); o.skyTopG = lerp(o.skyTopG, b[2], s); o.skyTopB = lerp(o.skyTopB, b[3], s);
  o.skyBotR = lerp(o.skyBotR, b[4], s); o.skyBotG = lerp(o.skyBotG, b[5], s); o.skyBotB = lerp(o.skyBotB, b[6], s);
  o.starVisibility = lerp(o.starVisibility, b[7], s); o.ambientDarkness = lerp(o.ambientDarkness, b[8], s);
  o.ambientShadowR = lerp(o.ambientShadowR, b[9], s); o.ambientShadowG = lerp(o.ambientShadowG, b[10], s); o.ambientShadowB = lerp(o.ambientShadowB, b[11], s);
}

function sampleKeys(o: SkyAtmosphereState, keys: readonly AtmoKey[], t: number): void {
  const last = keys.length - 1;
  if (t <= keys[0][0]) { setAtmo(o, keys[0]); return; }
  if (t >= keys[last][0]) { setAtmo(o, keys[last]); return; }
  for (let i = 0; i < last; i++) {
    if (t <= keys[i + 1][0]) {
      setAtmo(o, keys[i]);
      blendAtmo(o, keys[i + 1], ss01((t - keys[i][0]) / Math.max(0.001, keys[i + 1][0] - keys[i][0])));
      return;
    }
  }
}

export function createDefaultAtmosphere(): SkyAtmosphereState {
  return { skyTopR: 34, skyTopG: 88, skyTopB: 164, skyBotR: 112, skyBotG: 174, skyBotB: 226, starVisibility: 0.05, ambientDarkness: 0, caveMaxDarkness: 0.92, ambientShadowR: 10, ambientShadowG: 16, ambientShadowB: 32, caveShadowR: 5, caveShadowG: 8, caveShadowB: 18 };
}

export function computePlanetAtmosphere(o: SkyAtmosphereState, pid: PlanetId, phase: LoopPhase, elapsed: number, _prog: number, heat: number): SkyAtmosphereState {
  if (pid === 'homeworld') {
    o.caveMaxDarkness = 0.92; o.caveShadowR = 5; o.caveShadowG = 8; o.caveShadowB = 18;
    if (phase === 'PRELUDE') setAtmo(o, HW_PRELUDE); else sampleKeys(o, HW_KEYS, elapsed);
    return o;
  }
  if (pid === 'hourglass') {
    o.caveMaxDarkness = 0.93; o.caveShadowR = 11; o.caveShadowG = 9; o.caveShadowB = 14;
    sampleKeys(o, HG_KEYS, phase === 'PRELUDE' ? 0 : elapsed);
    return o;
  }
  if (pid === 'hollow') {
    o.caveMaxDarkness = 0.94; o.caveShadowR = 7; o.caveShadowG = 4; o.caveShadowB = 16;
    const r = phase === 'ACTIVE' && elapsed > 174 ? ss01((elapsed - 174) / 36) : 0;
    const td = phase === 'ACTIVE' && elapsed >= 105 ? 0.25 : 0;
    o.skyTopR = lerp(8, 54, r); o.skyTopG = lerp(5, 14, r); o.skyTopB = lerp(22, 34, r);
    o.skyBotR = lerp(30 + td * 28, 146, r); o.skyBotG = lerp(16, 36, r); o.skyBotB = lerp(52 + td * 18, 44, r);
    o.starVisibility = lerp(0.92, 0.52, r); o.ambientDarkness = lerp(0.32, 0.44, r);
    o.ambientShadowR = lerp(12, 32, r); o.ambientShadowG = lerp(7, 10, r); o.ambientShadowB = lerp(24, 22, r);
    return o;
  }
  o.caveMaxDarkness = 0.93; o.caveShadowR = 4; o.caveShadowG = 8; o.caveShadowB = 18;
  const h = Math.max(0, Math.min(1, heat));
  const sol = h < 0.65 ? ss01((h - 0.22) / 0.43) * 0.48 : 0.48 + ss01((h - 0.65) / 0.28) * 0.52;
  setAtmo(o, CM_COLD); blendAtmo(o, CM_HOT, sol);
  if (phase === 'ACTIVE' && elapsed > 178) blendAtmo(o, CM_RED, ss01((elapsed - 178) / 32));
  return o;
}

function mkRadial(sz: number, stops: readonly (readonly [number, string])[]): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = sz;
  const g = c.getContext('2d');
  if (g) {
    const h = sz * 0.5, gr = g.createRadialGradient(h, h, 0, h, h, h);
    for (const [p, col] of stops) gr.addColorStop(p, col);
    g.fillStyle = gr; g.fillRect(0, 0, sz, sz);
  }
  return c;
}
const mkGlow = (r: number, g: number, b: number) =>
  mkRadial(64, [[0, `rgba(${r},${g},${b},.88)`], [0.35, `rgba(${r},${g},${b},.42)`], [0.7, `rgba(${r},${g},${b},.12)`], [1, `rgba(${r},${g},${b},0)`]]);

const FREQ_LT: Record<string, readonly [LightTint, number, number, number, number]> = {
  homeworld_freq: ['warm', 32, 0.88, 0.26, 0.85], hg_freq_stele: ['gold', 34, 0.9, 0.26, 0.85],
  comet_freq_stele: ['cyan', 34, 0.9, 0.26, 0.85], hollow_freq_stele: ['violet', 34, 0.9, 0.28, 0.86],
};
const UP_LT: Record<string, readonly [number, LightTint]> = {
  upgrade_thruster_booster: [UPGRADE_BIT_THRUSTER, 'warm'], upgrade_thermal_coil: [UPGRADE_BIT_THERMAL, 'gold'], upgrade_resonant_nozzle: [UPGRADE_BIT_NOZZLE, 'cyan'],
};
const CORE_LT: Record<string, LightTint> = { hw_core_stele: 'warm', hg_core_stele: 'gold', comet_core_stele: 'cyan', hollow_core_stele: 'violet' };
const MINI_LT: Record<string, LightTint> = {
  hw_sunwell_stele: 'gold', hw_deep_stele: 'gold', hw_derrick_stele: 'gold', hg_deep_stele: 'gold', hg_twin_stele: 'gold',
  comet_deep_stele: 'cyan', comet_canal_stele: 'cyan', comet_starchart_stele: 'cyan',
  hollow_deep_stele: 'violet', hollow_launcher_stele: 'violet', hollow_station_stele: 'violet', hollow_station_archive: 'violet',
};

function colSkyFloor(grid: CellularGrid, wx: number): number {
  const w = grid.width, h = grid.height, c = grid.cells;
  for (let y = 0; y < h; y++) if (OPAQUE[c[y * w + wx]] && (y + 1 >= h || OPAQUE[c[(y + 1) * w + wx]])) return y;
  return h;
}

function hasLOS(grid: CellularGrid, x0: number, y0: number, x1: number, y1: number): boolean {
  const w = grid.width, h = grid.height, c = grid.cells;
  const ix0 = grid.wrapX(Math.round(x0)), iy0 = Math.max(0, Math.min(h - 1, Math.round(y0)));
  const dxT = Math.round(grid.shortestDeltaX(x0, x1)), dyT = Math.max(0, Math.min(h - 1, Math.round(y1))) - iy0;
  const adx = Math.abs(dxT), ady = Math.abs(dyT), tot = adx > ady ? adx : ady;
  if (tot <= 2) return true;
  const sx = dxT >= 0 ? 1 : -1, sy = dyT >= 0 ? 1 : -1;
  let x = ix0, y = iy0, err = adx - ady;
  for (let step = 1; step <= tot; step++) {
    const e2 = err << 1;
    if (e2 > -ady) { err -= ady; x += sx; if (x < 0) x += w; else if (x >= w) x -= w; }
    if (e2 < adx) { err += adx; y += sy; }
    if (step > 1 && step < tot - 1 && y >= 0 && y < h && B_OPAQUE[c[y * w + x]]) return false;
  }
  return true;
}

export function createPlanetLightingSystem(initW: number, initH: number, initGW = 720) {
  let offW = initW, offH = initH;
  const atmosphere = createDefaultAtmosphere();

  const canvas = document.createElement('canvas'); canvas.width = offW; canvas.height = offH;
  const lctx = canvas.getContext('2d')!;
  let imgData = lctx.createImageData(offW, offH), buf32 = new Uint32Array(imgData.data.buffer);

  const cap = Math.max(720, initGW);
  let skyFloorY = new Int16Array(cap), skyStamp = new Int32Array(cap), skyFrameId = 0, skyGrid: CellularGrid | null = null;
  let colFloor = new Int16Array(offW + BLUR_PAD * 2), occRaw = new Float32Array(offW + BLUR_PAD * 2), occTmp = new Float32Array(offW + BLUR_PAD * 2);

  let sbActive = false, sbX = 0, sbY = 0, bVisValid = false, lightCount = 0, fCamX = 0, fCamY = 0;
  let fGrid!: CellularGrid;

  const cutout = mkRadial(128, [[0, '#fff'], [0.24, 'rgba(255,255,255,.96)'], [0.5, 'rgba(255,255,255,.72)'], [0.75, 'rgba(255,255,255,.3)'], [0.9, 'rgba(255,255,255,.08)'], [1, 'rgba(255,255,255,0)']]);
  const glows: Record<Exclude<LightTint, 'none'>, HTMLCanvasElement> = {
    warm: mkGlow(255, 178, 76), lava: mkGlow(255, 96, 36), cyan: mkGlow(96, 240, 255), white: mkGlow(236, 248, 255),
    gold: mkGlow(255, 222, 118), violet: mkGlow(182, 132, 255), red: mkGlow(255, 84, 68),
  };

  const rayCos = new Float32Array(BEACON_RAYS), raySin = new Float32Array(BEACON_RAYS);
  const polyX = new Float32Array(BEACON_RAYS), polyY = new Float32Array(BEACON_RAYS);
  for (let i = 0; i < BEACON_RAYS; i++) { const a = (i * Math.PI * 2) / BEACON_RAYS; rayCos[i] = Math.cos(a); raySin[i] = Math.sin(a); }

  const lights: LightEntry[] = Array.from({ length: MAX_LIGHTS }, () => ({ sx: 0, sy: 0, r: 0, cut: 0, tint: 'none', tA: 0, tS: 1, clip: false }));

  function resize(w: number, h: number): void {
    if (w === offW && h === offH) return;
    offW = canvas.width = w; offH = canvas.height = h;
    imgData = lctx.createImageData(w, h); buf32 = new Uint32Array(imgData.data.buffer);
    const sp = w + BLUR_PAD * 2;
    colFloor = new Int16Array(sp); occRaw = new Float32Array(sp); occTmp = new Float32Array(sp);
  }

  function getSkyFloor(grid: CellularGrid, ix: number): number {
    if (skyGrid === grid && ix >= 0 && ix < skyStamp.length && skyStamp[ix] === skyFrameId) return skyFloorY[ix];
    const fy = colSkyFloor(grid, ix);
    if (skyGrid === grid && ix >= 0 && ix < skyStamp.length) { skyFloorY[ix] = fy; skyStamp[ix] = skyFrameId; }
    return fy;
  }

  function isStrongLit(grid: CellularGrid, wx: number, wy: number): boolean {
    if (sbActive) {
      const dx = grid.shortestDeltaX(sbX, wx), dy = wy - sbY;
      if (dx * dx + dy * dy <= BEACON_R2 && hasLOS(grid, sbX, sbY, wx, wy)) return true;
    }
    return atmosphere.ambientDarkness <= 0.26 && wy <= getSkyFloor(grid, grid.wrapX(Math.round(wx))) + 4;
  }

  function computeBeaconVis(grid: CellularGrid, camX: number, camY: number, wx: number, wy: number, maxR: number): boolean {
    const sx = offW * 0.5 + grid.shortestDeltaX(camX + offW * 0.5, wx), sy = wy - camY;
    if (sx + maxR < 0 || sx - maxR > offW || sy + maxR < 0 || sy - maxR > offH) return false;
    const w = grid.width, h = grid.height, c = grid.cells, maxD = maxR + 2;
    for (let i = 0; i < BEACON_RAYS; i++) {
      const cs = rayCos[i], sn = raySin[i];
      let hit = maxD;
      for (let d = RAY_STEP; d <= maxD; d += RAY_STEP) {
        const iy = Math.floor(wy + sn * d);
        if (iy < 0) continue;
        if (iy >= h) { hit = d; break; }
        let ix = Math.floor(wx + cs * d) % w; if (ix < 0) ix += w;
        if (B_OPAQUE[c[iy * w + ix]]) {
          const pd = d - 1, piy = Math.floor(wy + sn * pd);
          let prevHit = piy >= h;
          if (!prevHit && piy >= 0) { let pix = Math.floor(wx + cs * pd) % w; if (pix < 0) pix += w; prevHit = B_OPAQUE[c[piy * w + pix]] !== 0; }
          hit = Math.min(maxD, (prevHit ? pd : d) + WALL_PEN);
          break;
        }
      }
      polyX[i] = sx + cs * hit; polyY[i] = sy + sn * hit;
    }
    return true;
  }

  function push(wx: number, wy: number, r: number, cut: number, tint: LightTint, tA: number, tS = 0.85, always = false, clip = false): void {
    if (lightCount >= MAX_LIGHTS) return;
    const sx = offW * 0.5 + fGrid.shortestDeltaX(fCamX + offW * 0.5, wx), sy = wy - fCamY;
    if (sx + r < 0 || sx - r > offW || sy + r < 0 || sy - r > offH) return;
    let fa = tA;
    if (tint !== 'none' && tA > 0) {
      const ci = Math.max(0, Math.min(offW + BLUR_PAD * 2 - 1, Math.round(sx) + BLUR_PAD));
      const depth = wy - (colFloor[ci] + 2);
      const cave = depth <= 0 ? 0 : depth >= CAVE_DEPTH ? 1 : depth * INV_CAVE;
      const ld = atmosphere.ambientDarkness + (atmosphere.caveMaxDarkness - atmosphere.ambientDarkness) * cave;
      fa = tA * (always ? 0.35 + 0.65 * ld : 0.14 + 0.86 * ld);
    }
    const sl = lights[lightCount++];
    sl.sx = sx; sl.sy = sy; sl.r = r; sl.cut = cut; sl.tint = tint; sl.tA = fa; sl.tS = tS; sl.clip = clip;
  }

  function syncClip(ctx: CanvasRenderingContext2D, clipped: boolean, need: boolean, op: GlobalCompositeOperation, ox: number, oy: number, sc: number, fx: number, fy: number): boolean {
    if (need && !clipped) {
      ctx.save(); ctx.beginPath();
      for (let k = 0; k < BEACON_RAYS; k++) { const px = ox + (polyX[k] - fx) * sc, py = oy + (polyY[k] - fy) * sc; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath(); ctx.clip(); return true;
    }
    if (!need && clipped) { ctx.restore(); ctx.globalCompositeOperation = op; ctx.imageSmoothingEnabled = true; return false; }
    return clipped;
  }

  function prepareFrame(grid: CellularGrid, meta: PlanetInstanceMeta, def: PlanetDefinition, camX: number, camY: number, tick: number, dyn: DynamicLightContext): void {
    const w = grid.width, h = grid.height, span = offW + BLUR_PAD * 2;
    if (skyFloorY.length < w) { skyFloorY = new Int16Array(w); skyStamp = new Int32Array(w); }
    sbActive = dyn.beaconActive && dyn.beaconOnPlanet && dyn.beaconState !== 'buried';
    sbX = dyn.beaconX; sbY = dyn.beaconY;

    skyFrameId++; skyGrid = grid;
    for (let i = 0; i < span; i++) {
      let wx = (camX + i - BLUR_PAD) % w; if (wx < 0) wx += w;
      const fy = colSkyFloor(grid, wx);
      skyFloorY[wx] = fy; skyStamp[wx] = skyFrameId; colFloor[i] = fy;
    }

    const a = atmosphere, ambD = a.ambientDarkness, cMax = a.caveMaxDarkness;
    const msY = def.mantleStartY, hasDeep = msY !== undefined && h > msY + 32, cz = meta.coreTransitZone;

    for (let sy = 0; sy < offH; sy++) {
      const wy = camY + sy, rowOff = sy * offW;
      if (wy < 0) { buf32.fill(packABGR(a.ambientShadowR | 0, a.ambientShadowG | 0, a.ambientShadowB | 0, Math.round(ambD * 0.16 * 255)), rowOff, rowOff + offW); continue; }
      if (wy >= h) { buf32.fill(packABGR(a.caveShadowR | 0, a.caveShadowG | 0, a.caveShadowB | 0, Math.round((cz ? 0.48 : hasDeep ? 0.95 : cMax) * 255)), rowOff, rowOff + offW); continue; }
      let rMax = cMax;
      if (hasDeep && wy >= msY!) rMax += (0.95 - cMax) * (wy >= msY! + 24 ? 1 : (wy - msY!) / 24);
      if (cz && wy >= cz.bandTopY) rMax += (0.48 - rMax) * ss01((wy - cz.bandTopY) / Math.max(1, cz.triggerY - cz.bandTopY));
      for (let i = 0; i < span; i++) { const d = wy - (colFloor[i] + 2); occRaw[i] = d <= 0 ? 0 : d >= CAVE_DEPTH ? 1 : ss01(d * INV_CAVE); }
      for (let i = 2; i < span - 2; i++) occTmp[i] = (occRaw[i - 2] + occRaw[i - 1] + occRaw[i] + occRaw[i + 1] + occRaw[i + 2]) * 0.2;
      for (let sx = 0; sx < offW; sx++) {
        const idx = sx + BLUR_PAD, cave = (occTmp[idx - 2] + occTmp[idx - 1] + occTmp[idx] + occTmp[idx + 1] + occTmp[idx + 2]) * 0.2;
        let amb = ambD;
        if (amb > 0.002) { const ab = colFloor[idx] - wy; if (ab > 26) amb *= 1 - (ab >= 58 ? 1 : (ab - 26) * 0.03125) * 0.84; }
        const af = amb + (rMax - amb) * cave, ab = af <= 0.002 ? 0 : af >= 0.996 ? 255 : (af * 255) | 0;
        buf32[rowOff + sx] = ab ? packABGR((a.ambientShadowR + (a.caveShadowR - a.ambientShadowR) * cave) | 0, (a.ambientShadowG + (a.caveShadowG - a.ambientShadowG) * cave) | 0, (a.ambientShadowB + (a.caveShadowB - a.ambientShadowB) * cave) | 0, ab) : 0;
      }
    }

    lctx.globalCompositeOperation = 'source-over'; lctx.globalAlpha = 1; lctx.putImageData(imgData, 0, 0);
    lightCount = 0; bVisValid = false; fGrid = grid; fCamX = camX; fCamY = camY;

    // Scene point lights
    const ax = dyn.astroX + dyn.astroFacing * 1.2, ay = dyn.astroY - 8;
    if (dyn.astroCoreOvercharge) {
      const rem = dyn.astroOverchargeTimer;
      const [br, fl] = rem > 0 && rem <= 5 ? [22 + (rem / 5) * 8, Math.sin(tick * 0.9) * 3.5] : rem > 5 && rem <= 15 ? [30 + ((rem - 5) / 10) * 6, Math.sin(tick * 0.45) * 2.2] : [36, Math.sin(tick * 0.22) * 1.8];
      push(ax, ay, br + fl, 0.95, 'violet', 0.24, 0.92, true);
      push(ax, ay, br * 0.53 + fl * 0.4, 0.88, 'gold', 0.18, 0.78, true);
    } else if (dyn.astroGoldenResonance) push(ax, ay, 18, 0.72, 'gold', 0.14, 0.76);
    else push(ax, ay, 15, 0.68, 'white', 0.1, 0.68);

    if (dyn.astroJetpacking) push(dyn.astroX - dyn.astroFacing * 3.5, dyn.astroY - 2, 18 + Math.sin(tick * 0.55) * 1.8, 0.58, 'warm', 0.2, 0.8, true);
    if (dyn.beaconActive && dyn.beaconOnPlanet) {
      if (dyn.beaconState === 'buried') { if ((tick & 24) < 12) push(dyn.beaconX, dyn.beaconY, 10, 0.3, 'red', 0.24, 0.85, true); }
      else {
        const br = (0.5 + 0.5 * Math.sin(tick * 0.07)) * 2.5, bR = BEACON_STRONG_LIGHT_RADIUS + br;
        bVisValid = computeBeaconVis(grid, camX, camY, dyn.beaconX, dyn.beaconY, bR);
        push(dyn.beaconX, dyn.beaconY, bR, 1, 'cyan', 0.22, 0.9, true, bVisValid);
        push(dyn.beaconX, dyn.beaconY, 36 + br * 0.4, 1, 'white', 0.18, 0.78, true, bVisValid);
        push(dyn.beaconX, dyn.beaconY, 18, 0.9, 'warm', 0.1, 0.72, true, bVisValid);
      }
    }
    if (meta.campfireX !== undefined && meta.campfireY !== undefined) push(meta.campfireX, meta.campfireY - 4, 62 + Math.sin(tick * 0.19) * 3 + Math.sin(tick * 0.43) * 1.8, 1, 'warm', 0.32, 0.92, true);
    const lanterns = meta.extras.lanterns as Array<{ x: number; y: number }> | undefined;
    if (lanterns) for (const l of lanterns) push(l.x + 3, l.y - 9, 36 + Math.sin(tick * 0.15 + l.x * 0.37) * 2, 0.86, 'warm', 0.22, 0.85);
    push(meta.shipX, meta.shipY - 15, 50, 0.92, 'cyan', 0.18, 0.85);
    if ((tick & 24) < 12) push(meta.shipX, meta.shipY - 34, 16, 0.5, dyn.shipUnlocked ? 'cyan' : 'red', 0.22, 0.8, true);
    for (const v of meta.oxygenVents) push(v.x, v.y - 5, 22 + Math.sin(tick * 0.09 + v.x * 0.13) * 1.2, 0.78, 'cyan', 0.18, 0.8, true);
    if (meta.thermalCrystals) for (const c of meta.thermalCrystals) if (!c.collected) push(c.x, c.y - 5, 16 + Math.sin(tick * 0.14 + c.x) * 1.2, 0.68, 'gold', 0.22, 0.84, true);

    for (const it of meta.interactables) {
      const k = it.kind;
      if (k === 'memory_statue') {
        if (dyn.relicMask & 1) continue;
        const act = dyn.statueLinked || dyn.memoryPulse > 0;
        const pb = dyn.memoryPulse > 0 ? Math.sin((1 - dyn.memoryPulse / 2.4) * Math.PI) * 32 : 0;
        push(it.x, it.y - 14, (act ? 36 : 26) + pb + Math.sin(tick * 0.1) * 2, act ? 0.96 : 0.78, act ? 'cyan' : 'violet', act ? 0.28 : 0.22, 0.88, true);
      } else if (k === 'code_terminal') push(it.x, it.y - 10, 28, 0.84, 'gold', 0.2, 0.82);
      else if (k === 'echo_core_console') push(it.x, it.y - 16, 48 + Math.sin(tick * 0.09) * 3.5, 0.96, 'gold', 0.28, 0.9, true);
      else if (k === 'relic_sand_prism' || k === 'relic_singularity_core') { const sd = k === 'relic_sand_prism'; if (!(dyn.relicMask & (sd ? 2 : 4))) push(it.x, it.y - 12, 26, 0.85, sd ? 'gold' : 'violet', 0.28, 0.85, true); }
      else if (k === 'hw_hollow_tablet' || k === 'hg_hollow_seal' || k === 'comet_hollow_archive') { if (isStrongLit(grid, it.x, it.y - 9)) push(it.x, it.y - 9, 22 + Math.sin(tick * 0.11) * 1.5, 0.72, 'violet', 0.22, 0.82, true); }
      else if (FREQ_LT[k]) { const f = FREQ_LT[k]; push(it.x, it.y - 10, f[1] + Math.sin(tick * 0.12) * 2, f[2], f[0], f[3], f[4], true); }
      else if (UP_LT[k]) { const u = UP_LT[k]; if (!(dyn.upgradeMask & u[0])) push(it.x, it.y - 12, 28 + Math.sin(tick * 0.12) * 1.8, 0.86, u[1], 0.28, 0.86, true); }
      else if (CORE_LT[k]) push(it.x, it.y - 10, 24 + Math.sin(tick * 0.1) * 1.8, 0.78, CORE_LT[k], 0.22, 0.84, true);
      else if (MINI_LT[k]) push(it.x, it.y - 9, 18 + Math.sin(tick * 0.1) * 1.5, 0.55, MINI_LT[k], 0.18, 0.8, true);
    }

    if (meta.planetId === 'homeworld') {
      const s = meta.sensors.find((x) => x.id === 'obs_sand_lamp');
      if (s && (s.active || s.ratio > 0.15)) { const pw = s.active ? 1 : s.ratio * 0.6; push(445, 98, (s.active ? 38 : 22) + Math.sin(tick * 0.12) * 2, 0.9 * pw, 'gold', 0.26 * pw, 0.9, true); }
    } else if (meta.planetId === 'comet') push(236, 82, 20, 0.65, dyn.loopElapsed >= 65 && dyn.loopElapsed <= 125 ? 'warm' : 'cyan', 0.18, 0.8);
    else if (meta.planetId === 'hourglass' && dyn.loopElapsed >= 112) push(595, 58, 24, 0.68, 'gold', 0.18, 0.82);
    else if (meta.planetId === 'hollow') {
      push(320, 230, 44 + Math.sin(tick * 0.1) * 3, 0.84, 'violet', 0.28, 0.92, true);
      push(320, 192, 34, 0.62, 'violet', 0.18, 0.85, true);
      const bsz = meta.backSingularityZone;
      if (bsz) {
        const bOpen = !bsz.requiresDoorId || meta.doors.some((d) => d.id === bsz.requiresDoorId && d.open);
        push((bsz.x0 + bsz.x1) * 0.5, bsz.y + 2, (bOpen ? 30 : 18) + Math.sin(tick * 0.13) * 2.5, bOpen ? 0.84 : 0.48, 'violet', bOpen ? 0.26 : 0.16, 0.88, true);
      }
    }

    for (const s of meta.sensors) {
      const kind = getSensorKind(s), cx = s.x + s.w * 0.5, cy = s.y + s.h * 0.5;
      if (!s.active && s.ratio <= 0.08) { if (kind === 'light') push(cx, cy, 10, 0.28, 'gold', 0.14, 0.85, true); continue; }
      const tint: LightTint = kind === 'light' ? 'gold' : kind === 'water' ? 'cyan' : kind === 'steam' ? 'white' : s.active ? 'cyan' : 'gold';
      const pw = s.active ? 1 : 0.45 + s.ratio * 0.45;
      push(cx, cy, s.active ? (kind === 'light' ? 28 : 26) : 16, (s.active ? (kind === 'light' ? 0.82 : 0.76) : 0.55) * pw, tint, (kind === 'light' ? 0.24 : 0.2) * pw, 0.84, s.active);
      push(s.gaugeX ?? s.x - 5, (s.gaugeY ?? s.y + s.h) - 8, s.active ? 15 : 10, (s.active ? 0.6 : 0.45) * pw, tint, 0.14 * pw, 0.78);
      const pts = s.conduitPoints;
      if (pts && pts.length >= 2) {
        const sc = pts.length - 1, tt = ((tick * (s.active ? 0.035 : 0.016)) % 1) * sc, si = Math.min(sc - 1, Math.floor(tt)), st = tt - si;
        const p0 = pts[si], p1 = pts[si + 1];
        push(grid.wrapX(p0.x + grid.shortestDeltaX(p0.x, p1.x) * st), p0.y + (p1.y - p0.y) * st, s.active ? 16 : 12, 0.65 * pw, tint, 0.18 * pw, 0.85);
        if (s.active) for (let pi = 1; pi < pts.length; pi++) push(pts[pi].x, pts[pi].y, 14, 0.45, tint, 0.1, 0.8);
      }
    }
    for (const d of meta.doors) {
      const cx = d.x + d.w * 0.5, cy = d.y + d.h * 0.5;
      if (d.requiresCoreOvercharge) push(cx, cy, d.open ? 18 : 22 + Math.sin(tick * 0.14) * 1.6, d.open ? 0.52 : 0.62, d.open ? 'gold' : 'violet', d.open ? 0.15 : 0.24, d.open ? 0.82 : 0.86, true);
      else if (d.open) push(cx, cy, 16, 0.46, 'cyan', 0.12, 0.8);
    }

    // Coarse 16x16 lava & fire lights
    const cells = grid.cells, hasCf = meta.campfireX !== undefined && meta.campfireY !== undefined;
    const sx0 = Math.floor((camX - LAVA_CELL) / LAVA_CELL) * LAVA_CELL, sx1 = camX + offW + LAVA_CELL;
    const sy0 = Math.max(0, Math.floor((camY - LAVA_CELL) / LAVA_CELL) * LAVA_CELL), sy1 = Math.min(h, camY + offH + LAVA_CELL);
    for (let by = sy0; by < sy1 && lightCount < MAX_LIGHTS; by += LAVA_CELL) {
      const yE = Math.min(h, by + LAVA_CELL);
      for (let bx = sx0; bx < sx1 && lightCount < MAX_LIGHTS; bx += LAVA_CELL) {
        let lv = 0, fi = 0, sDx = 0, sY = 0;
        for (let wy = by + 2; wy < yE; wy += 4) {
          const ro = wy * w;
          for (let ox = 2; ox < LAVA_CELL; ox += 4) {
            let wx = (bx + ox) % w; if (wx < 0) wx += w;
            const m = cells[ro + wx] as Material;
            if (m === Material.LAVA) { lv++; sDx += ox; sY += wy; } else if (m === Material.FIRE) { fi++; sDx += ox; sY += wy; }
          }
        }
        const tot = lv + fi; if (!tot) continue;
        const awx = grid.wrapX(bx + sDx / tot), awy = sY / tot;
        if (!lv && hasCf) { const dcx = grid.shortestDeltaX(meta.campfireX!, awx), dcy = awy - meta.campfireY!; if (dcx * dcx + dcy * dcy < 196) continue; }
        const dn = Math.min(1, tot / 8), fl = Math.sin(tick * 0.16 + grid.wrapX(bx) * 0.19 + by * 0.17) * 2.5, isL = lv > 0;
        push(awx, awy, (isL ? 28 + dn * 12 : 17 + dn * 8) + fl, isL ? 0.7 + dn * 0.24 : 0.54 + dn * 0.22, isL ? 'lava' : 'warm', isL ? 0.24 + dn * 0.14 : 0.18 + dn * 0.1, 0.92, true);
      }
    }

    if (lightCount > 0) {
      lctx.globalCompositeOperation = 'destination-out'; lctx.imageSmoothingEnabled = true;
      let clipped = false;
      for (let i = 0; i < lightCount; i++) {
        const lt = lights[i]; if (lt.cut <= 0.005 || lt.r <= 0.5) continue;
        clipped = syncClip(lctx, clipped, lt.clip && bVisValid, 'destination-out', 0, 0, 1, 0, 0);
        lctx.globalAlpha = lt.cut; lctx.drawImage(cutout, lt.sx - lt.r, lt.sy - lt.r, lt.r * 2, lt.r * 2);
      }
      if (clipped) lctx.restore();
      lctx.globalCompositeOperation = 'source-over'; lctx.globalAlpha = 1;
    }
  }

  function compositeToViewport(ctx: CanvasRenderingContext2D, ox: number, oy: number, sc: number, fx: number, fy: number): void {
    ctx.imageSmoothingEnabled = true; ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.drawImage(canvas, 0, 0, offW, offH, ox - fx * sc, oy - fy * sc, offW * sc, offH * sc);
    if (lightCount > 0) {
      ctx.globalCompositeOperation = 'lighter';
      let clipped = false;
      for (let i = 0; i < lightCount; i++) {
        const lt = lights[i]; if (lt.tint === 'none' || lt.tA <= 0.005) continue;
        clipped = syncClip(ctx, clipped, lt.clip && bVisValid, 'lighter', ox, oy, sc, fx, fy);
        const r = lt.r * lt.tS * sc, cx = ox + (lt.sx - fx) * sc, cy = oy + (lt.sy - fy) * sc;
        ctx.globalAlpha = lt.tA; ctx.drawImage(glows[lt.tint], cx - r, cy - r, r * 2, r * 2);
      }
      if (clipped) ctx.restore();
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    ctx.imageSmoothingEnabled = false;
  }

  return {
    atmosphere,
    resize,
    updateAtmosphere: (pid: PlanetId, ph: LoopPhase, el: number, pr: number, ht: number) => computePlanetAtmosphere(atmosphere, pid, ph, el, pr, ht),
    setBeaconLightState(act: boolean, onP: boolean, bx: number, by: number, st: ScoutBeaconState) { sbActive = act && onP && st !== 'buried'; sbX = bx; sbY = by; },
    isStrongLit,
    prepareFrame,
    compositeToViewport,
  };
}
export type PlanetLightingSystem = ReturnType<typeof createPlanetLightingSystem>;
