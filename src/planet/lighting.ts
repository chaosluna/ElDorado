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
  skyTopR: number;
  skyTopG: number;
  skyTopB: number;
  skyBotR: number;
  skyBotG: number;
  skyBotB: number;
  starVisibility: number;
  ambientDarkness: number;
  caveMaxDarkness: number;
  ambientShadowR: number;
  ambientShadowG: number;
  ambientShadowB: number;
  caveShadowR: number;
  caveShadowG: number;
  caveShadowB: number;
}

export interface DynamicLightContext {
  loopPhase: LoopPhase;
  loopElapsed: number;
  loopProgress: number;
  ambientHeat: number;
  shipUnlocked: boolean;
  statueLinked: boolean;
  memoryPulse: number;
  relicMask: number;
  upgradeMask: number;
  astroX: number;
  astroY: number;
  astroFacing: number;
  astroJetpacking: boolean;
  astroCoreOvercharge: boolean;
  astroOverchargeTimer: number;
  astroGoldenResonance: boolean;
  beaconActive: boolean;
  beaconOnPlanet: boolean;
  beaconX: number;
  beaconY: number;
  beaconState: ScoutBeaconState;
}

type LightTintKind = 'none' | 'warm' | 'lava' | 'cyan' | 'white' | 'gold' | 'violet' | 'red';

interface LightEntry {
  sx: number;
  sy: number;
  radius: number;
  cutoutAlpha: number;
  tint: LightTintKind;
  tintAlpha: number;
  tintScale: number;
  clipBeaconVis: boolean;
}

// Tuple: [t, topR, topG, topB, botR, botG, botB, starVis, ambDark, shR, shG, shB]
type AtmoKey = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

const BLUR_PAD = 4; // 2-pass radius-2 box blur -> smooth 9px tent kernel
const CAVE_FADE_DEPTH = 24;
const INV_CAVE_FADE_DEPTH = 1 / CAVE_FADE_DEPTH;
const MAX_LIGHTS = 180;
const LAVA_CELL_SIZE = 16; // Divides 720, 560, 256, and 240 evenly -> seamless world-locked wrapX cells!
export const BEACON_STRONG_LIGHT_RADIUS = 70;
const BEACON_STRONG_LIGHT_RADIUS_SQ = BEACON_STRONG_LIGHT_RADIUS * BEACON_STRONG_LIGHT_RADIUS;
const STRONG_SKYLIGHT_MAX_DARKNESS = 0.26;
const BEACON_VIS_RAYS = 64;
const BEACON_RAY_STEP = 2;
const BEACON_WALL_PENETRATION = 2.5;

const OPAQUE_TABLE = new Uint8Array(24);
const BEACON_OPAQUE_TABLE = new Uint8Array(24);
for (const m of [
  Material.BEDROCK, Material.RUIN_STONE, Material.SOIL, Material.WOOD, Material.SAND,
  Material.THIN_ICE, Material.GRASS, Material.BASALT, Material.ANCIENT_GATE, Material.THICK_ICE,
  Material.CRUMBLING_STONE,
]) {
  OPAQUE_TABLE[m] = 1;
  BEACON_OPAQUE_TABLE[m] = 1;
}
BEACON_OPAQUE_TABLE[Material.LAVA] = 1;

// Homeworld (壁炉星) 210s loop: Clear Day -> Golden-Orange Dusk -> Deep Starry Night -> Red-Giant Crimson
const HOMEWORLD_KEYS: readonly AtmoKey[] = [
  [0, 34, 88, 164, 112, 174, 226, 0.05, 0.0, 10, 16, 32],
  [44, 38, 84, 154, 128, 168, 210, 0.1, 0.05, 14, 16, 30],
  [68, 46, 34, 76, 214, 112, 58, 0.42, 0.28, 26, 14, 24],
  [94, 8, 14, 34, 24, 38, 68, 0.9, 0.56, 7, 12, 28],
  [168, 6, 11, 28, 18, 30, 58, 0.98, 0.6, 6, 10, 26],
  [192, 48, 16, 30, 146, 46, 34, 0.65, 0.48, 30, 10, 16],
  [210, 78, 18, 22, 192, 54, 28, 0.42, 0.42, 36, 10, 12],
];

// Hourglass (沙漏星) 210s loop: Scorching Golden Day -> Copper Sunset -> Cool Blue Sand-Sea Night -> Crimson Afterglow
const HOURGLASS_KEYS: readonly AtmoKey[] = [
  [0, 82, 58, 38, 218, 168, 92, 0.07, 0.02, 22, 16, 14],
  [54, 94, 62, 34, 228, 170, 84, 0.1, 0.05, 24, 16, 14],
  [74, 38, 30, 62, 178, 90, 50, 0.48, 0.32, 24, 16, 26],
  [98, 7, 16, 38, 22, 46, 86, 0.96, 0.58, 6, 16, 36],
  [172, 6, 14, 34, 20, 42, 80, 0.98, 0.58, 6, 15, 34],
  [194, 50, 18, 26, 148, 50, 32, 0.62, 0.48, 30, 12, 14],
  [210, 74, 18, 22, 184, 56, 30, 0.44, 0.42, 36, 12, 14],
];

function smoothstep01(x: number): number {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sampleKeyframes(out: SkyAtmosphereState, keys: readonly AtmoKey[], elapsed: number): void {
  const last = keys.length - 1;
  let a = keys[0];
  let b = a;
  let s = 0;
  if (elapsed >= keys[last][0]) {
    a = b = keys[last];
  } else if (elapsed > a[0]) {
    for (let i = 0; i < last; i++) {
      if (elapsed <= keys[i + 1][0]) {
        a = keys[i];
        b = keys[i + 1];
        s = smoothstep01((elapsed - a[0]) / Math.max(0.001, b[0] - a[0]));
        break;
      }
    }
  }
  out.skyTopR = lerp(a[1], b[1], s);
  out.skyTopG = lerp(a[2], b[2], s);
  out.skyTopB = lerp(a[3], b[3], s);
  out.skyBotR = lerp(a[4], b[4], s);
  out.skyBotG = lerp(a[5], b[5], s);
  out.skyBotB = lerp(a[6], b[6], s);
  out.starVisibility = lerp(a[7], b[7], s);
  out.ambientDarkness = lerp(a[8], b[8], s);
  out.ambientShadowR = lerp(a[9], b[9], s);
  out.ambientShadowG = lerp(a[10], b[10], s);
  out.ambientShadowB = lerp(a[11], b[11], s);
}

const HOMEWORLD_PRELUDE_KEYS: readonly AtmoKey[] = [[0, 38, 94, 170, 120, 182, 232, 0.05, 0.0, 10, 16, 32]];
const COMET_SOLAR_KEYS: readonly AtmoKey[] = [
  [0, 5, 10, 26, 15, 34, 64, 0.98, 0.58, 5, 12, 28],
  [1, 76, 118, 168, 240, 208, 144, 0.1, 0.02, 16, 22, 34],
];
const COMET_RED_TARGET: AtmoKey = [1, 68, 18, 26, 174, 50, 34, 0.48, 0.46, 34, 10, 16];

function blendAtmoTo(out: SkyAtmosphereState, b: AtmoKey, s: number): void {
  out.skyTopR = lerp(out.skyTopR, b[1], s);
  out.skyTopG = lerp(out.skyTopG, b[2], s);
  out.skyTopB = lerp(out.skyTopB, b[3], s);
  out.skyBotR = lerp(out.skyBotR, b[4], s);
  out.skyBotG = lerp(out.skyBotG, b[5], s);
  out.skyBotB = lerp(out.skyBotB, b[6], s);
  out.starVisibility = lerp(out.starVisibility, b[7], s);
  out.ambientDarkness = lerp(out.ambientDarkness, b[8], s);
  out.ambientShadowR = lerp(out.ambientShadowR, b[9], s);
  out.ambientShadowG = lerp(out.ambientShadowG, b[10], s);
  out.ambientShadowB = lerp(out.ambientShadowB, b[11], s);
}

export function createDefaultAtmosphere(): SkyAtmosphereState {
  return {
    skyTopR: 34, skyTopG: 88, skyTopB: 164, skyBotR: 112, skyBotG: 174, skyBotB: 226,
    starVisibility: 0.05, ambientDarkness: 0, caveMaxDarkness: 0.92,
    ambientShadowR: 10, ambientShadowG: 16, ambientShadowB: 32,
    caveShadowR: 5, caveShadowG: 8, caveShadowB: 18,
  };
}

export function computePlanetAtmosphere(
  out: SkyAtmosphereState,
  planetId: PlanetId,
  loopPhase: LoopPhase,
  loopElapsed: number,
  _loopProgress: number,
  ambientHeat: number
): SkyAtmosphereState {
  if (planetId === 'homeworld') {
    out.caveMaxDarkness = 0.92; out.caveShadowR = 5; out.caveShadowG = 8; out.caveShadowB = 18;
    sampleKeyframes(out, loopPhase === 'PRELUDE' ? HOMEWORLD_PRELUDE_KEYS : HOMEWORLD_KEYS, loopPhase === 'PRELUDE' ? 0 : loopElapsed);
    return out;
  }
  if (planetId === 'hourglass') {
    out.caveMaxDarkness = 0.93; out.caveShadowR = 11; out.caveShadowG = 9; out.caveShadowB = 14;
    sampleKeyframes(out, HOURGLASS_KEYS, loopPhase === 'PRELUDE' ? 0 : loopElapsed);
    return out;
  }
  if (planetId === 'hollow') {
    out.caveMaxDarkness = 0.94; out.caveShadowR = 7; out.caveShadowG = 4; out.caveShadowB = 16;
    const redT = loopPhase === 'ACTIVE' && loopElapsed > 174 ? smoothstep01((loopElapsed - 174) / 36) : 0;
    const tidal = loopPhase === 'ACTIVE' && loopElapsed >= 105 ? 0.25 : 0;
    out.skyTopR = lerp(8, 54, redT); out.skyTopG = lerp(5, 14, redT); out.skyTopB = lerp(22, 34, redT);
    out.skyBotR = lerp(30 + tidal * 28, 146, redT); out.skyBotG = lerp(16, 36, redT); out.skyBotB = lerp(52 + tidal * 18, 44, redT);
    out.starVisibility = lerp(0.92, 0.52, redT); out.ambientDarkness = lerp(0.32, 0.44, redT);
    out.ambientShadowR = lerp(12, 32, redT); out.ambientShadowG = lerp(7, 10, redT); out.ambientShadowB = lerp(24, 22, redT);
    return out;
  }

  out.caveMaxDarkness = 0.93; out.caveShadowR = 4; out.caveShadowG = 8; out.caveShadowB = 18;
  const h = Math.max(0, Math.min(1, ambientHeat));
  const solar = h < 0.65 ? smoothstep01((h - 0.22) / 0.43) * 0.48 : 0.48 + smoothstep01((h - 0.65) / 0.28) * 0.52;
  const a = COMET_SOLAR_KEYS[0];
  out.skyTopR = a[1]; out.skyTopG = a[2]; out.skyTopB = a[3];
  out.skyBotR = a[4]; out.skyBotG = a[5]; out.skyBotB = a[6];
  out.starVisibility = a[7]; out.ambientDarkness = a[8];
  out.ambientShadowR = a[9]; out.ambientShadowG = a[10]; out.ambientShadowB = a[11];
  blendAtmoTo(out, COMET_SOLAR_KEYS[1], solar);
  if (loopPhase === 'ACTIVE' && loopElapsed > 178) {
    blendAtmoTo(out, COMET_RED_TARGET, smoothstep01((loopElapsed - 178) / 32));
  }
  return out;
}

function createCutoutSprite(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.24, 'rgba(255, 255, 255, 0.96)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.3)');
  grad.addColorStop(0.9, 'rgba(255, 255, 255, 0.08)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function createGlowSprite(size: number, r: number, g: number, b: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.88)`);
  grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.42)`);
  grad.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, 0.12)`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return c;
}

const FREQ_LIGHT_MAP: Record<string, readonly [LightTintKind, number, number, number, number]> = {
  homeworld_freq: ['warm', 32, 0.88, 0.26, 0.85],
  hg_freq_stele: ['gold', 34, 0.9, 0.26, 0.85],
  comet_freq_stele: ['cyan', 34, 0.9, 0.26, 0.85],
  hollow_freq_stele: ['violet', 34, 0.9, 0.28, 0.86],
};
const UPGRADE_LIGHT_MAP: Record<string, readonly [number, LightTintKind]> = {
  upgrade_thruster_booster: [UPGRADE_BIT_THRUSTER, 'warm'],
  upgrade_thermal_coil: [UPGRADE_BIT_THERMAL, 'gold'],
  upgrade_resonant_nozzle: [UPGRADE_BIT_NOZZLE, 'cyan'],
};
const CORE_STELE_TINT: Record<string, LightTintKind> = {
  hw_core_stele: 'warm', hg_core_stele: 'gold', comet_core_stele: 'cyan', hollow_core_stele: 'violet',
};
const MINI_STELE_TINT: Record<string, LightTintKind> = {
  hw_sunwell_stele: 'gold', hw_deep_stele: 'gold', hw_derrick_stele: 'gold', hg_deep_stele: 'gold', hg_twin_stele: 'gold',
  comet_deep_stele: 'cyan', comet_canal_stele: 'cyan', comet_starchart_stele: 'cyan',
  hollow_deep_stele: 'violet', hollow_launcher_stele: 'violet', hollow_station_stele: 'violet', hollow_station_archive: 'violet',
};

/**
 * Lightweight zero-GC 2D dynamic lighting engine for planetary surface exploration:
 * - Day/night & perihelion atmospheric shading
 * - Real-time per-column skylight occlusion (`skyFloorY`) with smooth horizontal penumbra
 * - Pre-rendered radial light sprite cutouts (`destination-out`) + subtle color-temp halos (`lighter`)
 * - Full circular `wrapX` seam continuity and sub-pixel viewport alignment (desktop & portrait mobile)
 */
export function createPlanetLightingSystem(initOffW: number, initOffH: number, initialGridWidth = 720) {
  let offW = initOffW;
  let offH = initOffH;
  const atmosphere = createDefaultAtmosphere();

  const lightCanvas = document.createElement('canvas');
  lightCanvas.width = offW;
  lightCanvas.height = offH;
  const lightCtx = lightCanvas.getContext('2d')!;
  if (!lightCtx) throw new Error('Unable to create offscreen lighting 2D context');
  let lightImageData = lightCtx.createImageData(offW, offH);
  let lightBuf32 = new Uint32Array(lightImageData.data.buffer);

  const skyCap = Math.max(720, initialGridWidth);
  let skyFloorY = new Int16Array(skyCap);
  let skyFloorStamp = new Int32Array(skyCap);
  let skyFloorFrameId = 0;
  let skyFloorGrid: CellularGrid | null = null;
  const initSpan = offW + BLUR_PAD * 2;
  let colFloor = new Int16Array(initSpan);
  let occRaw = new Float32Array(initSpan);
  let occTmp = new Float32Array(initSpan);

  let strongBeaconActive = false;
  let strongBeaconX = 0;
  let strongBeaconY = 0;

  const cutoutSprite = createCutoutSprite(128);
  const glowSprites: Record<Exclude<LightTintKind, 'none'>, HTMLCanvasElement> = {
    warm: createGlowSprite(64, 255, 178, 76),
    lava: createGlowSprite(64, 255, 96, 36),
    cyan: createGlowSprite(64, 96, 240, 255),
    white: createGlowSprite(64, 236, 248, 255),
    gold: createGlowSprite(64, 255, 222, 118),
    violet: createGlowSprite(64, 182, 132, 255),
    red: createGlowSprite(64, 255, 84, 68),
  };

  const beaconRayCos = new Float32Array(BEACON_VIS_RAYS);
  const beaconRaySin = new Float32Array(BEACON_VIS_RAYS);
  const beaconPolySx = new Float32Array(BEACON_VIS_RAYS);
  const beaconPolySy = new Float32Array(BEACON_VIS_RAYS);
  let beaconVisValid = false;
  const angleStep = (Math.PI * 2) / BEACON_VIS_RAYS;
  for (let i = 0; i < BEACON_VIS_RAYS; i++) {
    const a = i * angleStep;
    beaconRayCos[i] = Math.cos(a);
    beaconRaySin[i] = Math.sin(a);
  }

  const lights = new Array<LightEntry>(MAX_LIGHTS);
  for (let i = 0; i < MAX_LIGHTS; i++) {
    lights[i] = {
      sx: 0,
      sy: 0,
      radius: 0,
      cutoutAlpha: 0,
      tint: 'none',
      tintAlpha: 0,
      tintScale: 1,
      clipBeaconVis: false,
    };
  }
  let lightCount = 0;
  let frameGrid!: CellularGrid;
  let frameCamX = 0;
  let frameCamY = 0;

  function resize(newW: number, newH: number): void {
    if (newW === offW && newH === offH) return;
    offW = newW;
    offH = newH;
    lightCanvas.width = offW;
    lightCanvas.height = offH;
    lightImageData = lightCtx.createImageData(offW, offH);
    lightBuf32 = new Uint32Array(lightImageData.data.buffer);

    const span = offW + BLUR_PAD * 2;
    colFloor = new Int16Array(span);
    occRaw = new Float32Array(span);
    occTmp = new Float32Array(span);
  }

  function updateAtmosphere(
    planetId: PlanetId,
    loopPhase: LoopPhase,
    loopElapsed: number,
    loopProgress: number,
    ambientHeat: number
  ): SkyAtmosphereState {
    return computePlanetAtmosphere(
      atmosphere,
      planetId,
      loopPhase,
      loopElapsed,
      loopProgress,
      ambientHeat
    );
  }

  function setBeaconLightState(
    beaconActive: boolean,
    beaconOnPlanet: boolean,
    beaconX: number,
    beaconY: number,
    beaconState: ScoutBeaconState
  ): void {
    strongBeaconActive = beaconActive && beaconOnPlanet && beaconState !== 'buried';
    strongBeaconX = beaconX;
    strongBeaconY = beaconY;
  }

  /**
   * Zero-GC check whether world point (wx, wy) receives strong illumination:
   * - Inside active, unburied/unmelted Scout Beacon radius (<= 70px, including flying flare) with clear line-of-sight, OR
   * - Under direct daytime / perihelion skylight (wy <= skyFloorY[x] + 4 and strong ambient daylight).
   * The astronaut's tight r=15 anti-softlock glow never satisfies strong illumination.
   */
  function isStrongLit(grid: CellularGrid, wx: number, wy: number): boolean {
    if (strongBeaconActive) {
      const dx = grid.shortestDeltaX(strongBeaconX, wx);
      const dy = wy - strongBeaconY;
      if (
        dx * dx + dy * dy <= BEACON_STRONG_LIGHT_RADIUS_SQ &&
        hasLineOfSight(grid, strongBeaconX, strongBeaconY, wx, wy)
      ) {
        return true;
      }
    }

    if (atmosphere.ambientDarkness <= STRONG_SKYLIGHT_MAX_DARKNESS) {
      const ix = grid.wrapX(Math.round(wx));
      const floorY = getSkyFloorY(grid, ix);
      if (wy <= floorY + 4) {
        return true;
      }
    }

    return false;
  }

  function computeColumnSkyFloorY(grid: CellularGrid, wx: number): number {
    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;
    for (let y = 0; y < h; y++) {
      if (OPAQUE_TABLE[cells[y * w + wx]]) {
        if (y + 1 >= h || OPAQUE_TABLE[cells[(y + 1) * w + wx]]) {
          return y;
        }
      }
    }
    return h;
  }

  function getSkyFloorY(grid: CellularGrid, ix: number): number {
    if (
      skyFloorGrid === grid &&
      ix >= 0 &&
      ix < skyFloorStamp.length &&
      skyFloorStamp[ix] === skyFloorFrameId
    ) {
      return skyFloorY[ix];
    }
    const floorY = computeColumnSkyFloorY(grid, ix);
    if (skyFloorGrid === grid && ix >= 0 && ix < skyFloorStamp.length) {
      skyFloorY[ix] = floorY;
      skyFloorStamp[ix] = skyFloorFrameId;
    }
    return floorY;
  }

  function hasLineOfSight(grid: CellularGrid, x0: number, y0: number, x1: number, y1: number): boolean {
    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;

    const ix0 = grid.wrapX(Math.round(x0));
    const iy0 = Math.max(0, Math.min(h - 1, Math.round(y0)));
    const dxTotal = Math.round(grid.shortestDeltaX(x0, x1));
    const iy1 = Math.max(0, Math.min(h - 1, Math.round(y1)));
    const dyTotal = iy1 - iy0;

    const adx = Math.abs(dxTotal);
    const ady = Math.abs(dyTotal);
    const totalSteps = adx > ady ? adx : ady;
    if (totalSteps <= 2) return true;

    const sx = dxTotal >= 0 ? 1 : -1;
    const sy = dyTotal >= 0 ? 1 : -1;
    let x = ix0;
    let y = iy0;
    let err = adx - ady;
    let step = 0;

    // Check interior cells (skip 1px at each endpoint so wall-attached beacons don't self-occlude;
    // all solid cavern walls and ancient gates are >= 4px thick and always block the ray).
    while (step < totalSteps) {
      const e2 = err << 1;
      if (e2 > -ady) {
        err -= ady;
        x += sx;
        if (x < 0) x += w;
        else if (x >= w) x -= w;
      }
      if (e2 < adx) {
        err += adx;
        y += sy;
      }
      step++;
      if (step > 1 && step < totalSteps - 1) {
        if (y >= 0 && y < h && BEACON_OPAQUE_TABLE[cells[y * w + x]]) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Zero-GC 64-ray 2D visibility polygon around the active Scout Beacon (2px step with 1px hit refinement).
   * Rays pass cleanly through EMPTY, GLASS, WATER, STEAM, and FIRE, stop at opaque solids (+2.5px wall edge),
   * and wrap seamlessly across circular planet world boundaries.
   */
  function computeBeaconVisibility(
    grid: CellularGrid,
    baseCamX: number,
    baseCamY: number,
    wx: number,
    wy: number,
    maxRadius: number
  ): boolean {
    const sx = offW * 0.5 + grid.shortestDeltaX(baseCamX + offW * 0.5, wx);
    const sy = wy - baseCamY;
    if (sx + maxRadius < 0 || sx - maxRadius > offW || sy + maxRadius < 0 || sy - maxRadius > offH) {
      return false;
    }

    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;
    const maxDist = maxRadius + 2;

    for (let i = 0; i < BEACON_VIS_RAYS; i++) {
      const cos = beaconRayCos[i];
      const sin = beaconRaySin[i];
      let hitDist = maxDist;

      for (let d = BEACON_RAY_STEP; d <= maxDist; d += BEACON_RAY_STEP) {
        const iy = Math.floor(wy + sin * d);
        if (iy < 0) continue;
        if (iy >= h) {
          hitDist = d;
          break;
        }
        let ix = Math.floor(wx + cos * d) % w;
        if (ix < 0) ix += w;
        if (BEACON_OPAQUE_TABLE[cells[iy * w + ix]]) {
          // 1px refinement back-check keeps edge crisp and guarantees zero bleed through 4px walls
          const prevD = d - 1;
          const piy = Math.floor(wy + sin * prevD);
          let hitAtPrev = false;
          if (piy >= h) {
            hitAtPrev = true;
          } else if (piy >= 0) {
            let pix = Math.floor(wx + cos * prevD) % w;
            if (pix < 0) pix += w;
            hitAtPrev = BEACON_OPAQUE_TABLE[cells[piy * w + pix]] !== 0;
          }
          const exactHit = hitAtPrev ? prevD : d;
          hitDist = exactHit + BEACON_WALL_PENETRATION;
          if (hitDist > maxDist) hitDist = maxDist;
          break;
        }
      }

      beaconPolySx[i] = sx + cos * hitDist;
      beaconPolySy[i] = sy + sin * hitDist;
    }
    return true;
  }

  /**
   * Computes skylight floor table, cave shadow field, and punches out all dynamic & scene point lights.
   */
  function prepareFrame(
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    def: PlanetDefinition,
    baseCamX: number,
    baseCamY: number,
    animTick: number,
    dyn: DynamicLightContext
  ): void {
    const w = grid.width;
    const h = grid.height;
    const span = offW + BLUR_PAD * 2;

    if (skyFloorY.length < w) {
      skyFloorY = new Int16Array(w);
      skyFloorStamp = new Int32Array(w);
    }

    setBeaconLightState(
      dyn.beaconActive,
      dyn.beaconOnPlanet,
      dyn.beaconX,
      dyn.beaconY,
      dyn.beaconState
    );

    // 1. Scan visible columns (+ blur margin) from y=0 to first 2-cell opaque solid (prevents 1px falling sand flicker)
    skyFloorFrameId++;
    skyFloorGrid = grid;
    const frameId = skyFloorFrameId;
    for (let i = 0; i < span; i++) {
      let wx = (baseCamX + i - BLUR_PAD) % w;
      if (wx < 0) wx += w;
      const floorY = computeColumnSkyFloorY(grid, wx);
      skyFloorY[wx] = floorY;
      skyFloorStamp[wx] = frameId;
      colFloor[i] = floorY;
    }

    // 2. Build darkness + smooth horizontal cave-shadow field in lightBuf32
    const atmo = atmosphere;
    const ambDark = atmo.ambientDarkness;
    const caveMax = atmo.caveMaxDarkness;
    const ambR = atmo.ambientShadowR;
    const ambG = atmo.ambientShadowG;
    const ambB = atmo.ambientShadowB;
    const cavR = atmo.caveShadowR;
    const cavG = atmo.caveShadowG;
    const cavB = atmo.caveShadowB;

    const buf32 = lightBuf32;
    const mantleStartY = def.mantleStartY;
    const hasDeepMantle = mantleStartY !== undefined && h > mantleStartY + 32;
    const coreZone = meta.coreTransitZone;

    for (let sy = 0; sy < offH; sy++) {
      const wy = baseCamY + sy;
      const rowOff = sy * offW;

      if (wy < 0) {
        // High open sky above world top: preserve crisp stars
        const a = Math.round(ambDark * 0.16 * 255);
        buf32.fill(packABGR(ambR | 0, ambG | 0, ambB | 0, a), rowOff, rowOff + offW);
        continue;
      }

      if (wy >= h) {
        const a = Math.round((coreZone ? 0.48 : hasDeepMantle ? 0.95 : caveMax) * 255);
        buf32.fill(packABGR(cavR | 0, cavG | 0, cavB | 0, a), rowOff, rowOff + offW);
        continue;
      }

      // L3 deep mantle ramps smoothly to 95% pitch-dark; L4 glowing core band softens ambient shadow
      let rowCaveMax = caveMax;
      if (hasDeepMantle && wy >= mantleStartY!) {
        const mT = wy >= mantleStartY! + 24 ? 1 : (wy - mantleStartY!) / 24;
        rowCaveMax = caveMax + (0.95 - caveMax) * mT;
      }
      if (coreZone && wy >= coreZone.bandTopY) {
        const span = Math.max(1, coreZone.triggerY - coreZone.bandTopY);
        const rawC = wy >= coreZone.triggerY ? 1 : (wy - coreZone.bandTopY) / span;
        const smoothC = rawC * rawC * (3 - 2 * rawC);
        rowCaveMax = rowCaveMax + (0.48 - rowCaveMax) * smoothC;
      }

      // Raw vertical skylight depth occlusion for each column in span
      for (let i = 0; i < span; i++) {
        const depth = wy - (colFloor[i] + 2);
        if (depth <= 0) {
          occRaw[i] = 0;
        } else if (depth >= CAVE_FADE_DEPTH) {
          occRaw[i] = 1;
        } else {
          const t = depth * INV_CAVE_FADE_DEPTH;
          occRaw[i] = t * t * (3 - 2 * t);
        }
      }

      // Horizontal 2-pass radius-2 box blur -> C1-smooth 9px tent kernel (eliminates harsh vertical stripes)
      const pass1End = span - 2;
      for (let i = 2; i < pass1End; i++) {
        occTmp[i] = (occRaw[i - 2] + occRaw[i - 1] + occRaw[i] + occRaw[i + 1] + occRaw[i + 2]) * 0.2;
      }

      for (let sx = 0; sx < offW; sx++) {
        const idx = sx + BLUR_PAD;
        const cave =
          (occTmp[idx - 2] + occTmp[idx - 1] + occTmp[idx] + occTmp[idx + 1] + occTmp[idx + 2]) * 0.2;

        let amb = ambDark;
        if (amb > 0.002) {
          const aboveSurface = colFloor[idx] - wy;
          if (aboveSurface > 26) {
            const skyFade = aboveSurface >= 58 ? 1 : (aboveSurface - 26) * 0.03125;
            amb = ambDark * (1 - skyFade * 0.84);
          }
        }

        const alphaF = amb + (rowCaveMax - amb) * cave;
        const aByte = alphaF <= 0.002 ? 0 : alphaF >= 0.996 ? 255 : (alphaF * 255) | 0;
        if (aByte === 0) {
          buf32[rowOff + sx] = 0;
        } else {
          const r = (ambR + (cavR - ambR) * cave) | 0;
          const g = (ambG + (cavG - ambG) * cave) | 0;
          const b = (ambB + (cavB - ambB) * cave) | 0;
          buf32[rowOff + sx] = packABGR(r, g, b, aByte);
        }
      }
    }

    const lctx = lightCtx;
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1;
    lctx.putImageData(lightImageData, 0, 0);

    // 3. Collect all point lights into fixed pool (zero allocations)
    lightCount = 0;
    beaconVisValid = false;
    frameGrid = grid;
    frameCamX = baseCamX;
    frameCamY = baseCamY;
    collectSceneLights(grid, meta, baseCamX, baseCamY, animTick, dyn);
    collectLavaAndFireLights(grid, meta, baseCamX, baseCamY, animTick);

    // 4. Punch out darkness mask with pre-rendered radial light sprite (`destination-out`)
    // Active Scout Beacon lights are clipped to the 2D visibility polygon so walls strictly block light!
    if (lightCount > 0) {
      lctx.globalCompositeOperation = 'destination-out';
      lctx.imageSmoothingEnabled = true;
      const sprite = cutoutSprite;
      let clipped = false;
      for (let i = 0; i < lightCount; i++) {
        const lt = lights[i];
        if (lt.cutoutAlpha <= 0.005 || lt.radius <= 0.5) continue;
        clipped = syncBeaconClip(lctx, clipped, lt.clipBeaconVis && beaconVisValid, 'destination-out', 0, 0, 1, 0, 0);
        lctx.globalAlpha = lt.cutoutAlpha;
        const r = lt.radius;
        lctx.drawImage(sprite, lt.sx - r, lt.sy - r, r * 2, r * 2);
      }
      if (clipped) lctx.restore();
      lctx.globalCompositeOperation = 'source-over';
      lctx.globalAlpha = 1;
    }
  }

  function syncBeaconClip(
    ctx: CanvasRenderingContext2D,
    clipped: boolean,
    needClip: boolean,
    op: GlobalCompositeOperation,
    ox: number,
    oy: number,
    scale: number,
    fx: number,
    fy: number
  ): boolean {
    if (needClip && !clipped) {
      ctx.save();
      ctx.beginPath();
      for (let k = 0; k < BEACON_VIS_RAYS; k++) {
        const px = ox + (beaconPolySx[k] - fx) * scale;
        const py = oy + (beaconPolySy[k] - fy) * scale;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.clip();
      return true;
    }
    if (!needClip && clipped) {
      ctx.restore();
      ctx.globalCompositeOperation = op;
      ctx.imageSmoothingEnabled = true;
      return false;
    }
    return clipped;
  }

  /**
   * Composites the darkness mask and subtle color-temperature halos into the clipped planet viewport
   * with exact sub-pixel alignment matching the terrain offscreen canvas.
   */
  function compositeToViewport(
    ctx: CanvasRenderingContext2D,
    offsetX: number,
    offsetY: number,
    scale: number,
    fracX: number,
    fracY: number
  ): void {
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(
      lightCanvas,
      0,
      0,
      offW,
      offH,
      offsetX - fracX * scale,
      offsetY - fracY * scale,
      offW * scale,
      offH * scale
    );

    // 2. Subtle additive color-temperature halos (`lighter`) using pre-rendered sprites
    if (lightCount > 0) {
      ctx.globalCompositeOperation = 'lighter';
      const sprites = glowSprites;
      let clipped = false;
      for (let i = 0; i < lightCount; i++) {
        const lt = lights[i];
        if (lt.tint === 'none' || lt.tintAlpha <= 0.005) continue;
        clipped = syncBeaconClip(ctx, clipped, lt.clipBeaconVis && beaconVisValid, 'lighter', offsetX, offsetY, scale, fracX, fracY);
        const r = lt.radius * lt.tintScale * scale;
        const cx = offsetX + (lt.sx - fracX) * scale;
        const cy = offsetY + (lt.sy - fracY) * scale;
        ctx.globalAlpha = lt.tintAlpha;
        ctx.drawImage(sprites[lt.tint], cx - r, cy - r, r * 2, r * 2);
      }
      if (clipped) ctx.restore();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    ctx.imageSmoothingEnabled = false;
  }

  function estimateLocalDarkness(sx: number, wy: number): number {
    const span = offW + BLUR_PAD * 2;
    let colIdx = Math.round(sx) + BLUR_PAD;
    if (colIdx < 0) colIdx = 0;
    else if (colIdx >= span) colIdx = span - 1;
    const floorY = colFloor[colIdx];
    const depth = wy - (floorY + 2);
    const cave = depth <= 0 ? 0 : depth >= CAVE_FADE_DEPTH ? 1 : depth * INV_CAVE_FADE_DEPTH;
    const amb = atmosphere.ambientDarkness;
    return amb + (atmosphere.caveMaxDarkness - amb) * cave;
  }

  function pushWorldLight(
    wx: number,
    wy: number,
    radius: number,
    cutoutAlpha: number,
    tint: LightTintKind,
    tintAlpha: number,
    tintScale = 0.85,
    alwaysVisibleTint = false,
    clipBeaconVis = false
  ): void {
    if (lightCount >= MAX_LIGHTS) return;
    const sx = offW * 0.5 + frameGrid.shortestDeltaX(frameCamX + offW * 0.5, wx);
    const sy = wy - frameCamY;
    if (sx + radius < 0 || sx - radius > offW || sy + radius < 0 || sy - radius > offH) {
      return;
    }

    let finalTintAlpha = tintAlpha;
    if (tint !== 'none' && tintAlpha > 0) {
      const localDark = estimateLocalDarkness(sx, wy);
      const scaleFactor = alwaysVisibleTint ? 0.35 + 0.65 * localDark : 0.14 + 0.86 * localDark;
      finalTintAlpha = tintAlpha * scaleFactor;
    }

    const slot = lights[lightCount++];
    slot.sx = sx;
    slot.sy = sy;
    slot.radius = radius;
    slot.cutoutAlpha = cutoutAlpha;
    slot.tint = tint;
    slot.tintAlpha = finalTintAlpha;
    slot.tintScale = tintScale;
    slot.clipBeaconVis = clipBeaconVis;
  }

  function collectSceneLights(
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    baseCamX: number,
    baseCamY: number,
    animTick: number,
    dyn: DynamicLightContext
  ): void {
    // 1. Astronaut close-range micro-glow (r=15 normal; 3-stage Core Overcharge radius curve: 36 -> 30 -> 22)
    if (dyn.astroCoreOvercharge) {
      const rem = dyn.astroOverchargeTimer;
      let baseR = 36;
      let flicker: number;
      if (rem > 0 && rem <= 5) {
        baseR = 22 + (rem / 5) * 8;
        flicker = Math.sin(animTick * 0.9) * 3.5;
      } else if (rem > 5 && rem <= 15) {
        baseR = 30 + ((rem - 5) / 10) * 6;
        flicker = Math.sin(animTick * 0.45) * 2.2;
      } else {
        flicker = Math.sin(animTick * 0.22) * 1.8;
      }
      const ax = dyn.astroX + dyn.astroFacing * 1.2;
      const ay = dyn.astroY - 8;
      pushWorldLight(ax, ay, baseR + flicker, 0.95, 'violet', 0.24, 0.92, true);
      pushWorldLight(ax, ay, baseR * 0.53 + flicker * 0.4, 0.88, 'gold', 0.18, 0.78, true);
    } else if (dyn.astroGoldenResonance) {
      pushWorldLight(dyn.astroX + dyn.astroFacing * 1.2, dyn.astroY - 8, 18, 0.72, 'gold', 0.14, 0.76);
    } else {
      pushWorldLight(dyn.astroX + dyn.astroFacing * 1.2, dyn.astroY - 8, 15, 0.68, 'white', 0.1, 0.68);
    }

    // 2. Jetpack thrust warm exhaust glow (short local glow)
    if (dyn.astroJetpacking) {
      const jetFlicker = Math.sin(animTick * 0.55) * 1.8;
      pushWorldLight(dyn.astroX - dyn.astroFacing * 3.5, dyn.astroY - 2, 18 + jetFlicker, 0.58, 'warm', 0.2, 0.8, true);
    }

    // 3. Scout Beacon primary portable floodlight (full power r=70 even while flying as an abyss flare!)
    if (dyn.beaconActive && dyn.beaconOnPlanet) {
      if (dyn.beaconState === 'buried') {
        if ((animTick & 24) < 12) {
          pushWorldLight(dyn.beaconX, dyn.beaconY, 10, 0.3, 'red', 0.24, 0.85, true);
        }
      } else {
        const breath = (0.5 + 0.5 * Math.sin(animTick * 0.07)) * 2.5;
        const beaconR = BEACON_STRONG_LIGHT_RADIUS + breath;
        beaconVisValid = computeBeaconVisibility(grid, baseCamX, baseCamY, dyn.beaconX, dyn.beaconY, beaconR);
        const clip = beaconVisValid;
        pushWorldLight(dyn.beaconX, dyn.beaconY, beaconR, 1.0, 'cyan', 0.22, 0.9, true, clip);
        pushWorldLight(dyn.beaconX, dyn.beaconY, 36 + breath * 0.4, 1.0, 'white', 0.18, 0.78, true, clip);
        pushWorldLight(dyn.beaconX, dyn.beaconY, 18, 0.9, 'warm', 0.1, 0.72, true, clip);
      }
    }

    // 5. Campfire (warm flickering orange hearth)
    if (meta.campfireX !== undefined && meta.campfireY !== undefined) {
      const cfFlick = Math.sin(animTick * 0.19) * 3 + Math.sin(animTick * 0.43) * 1.8;
      pushWorldLight(meta.campfireX, meta.campfireY - 4, 62 + cfFlick, 1.0, 'warm', 0.32, 0.92, true);
    }

    // 6. Trail Lanterns (Homeworld extras.lanterns)
    const lanterns = meta.extras.lanterns as Array<{ x: number; y: number }> | undefined;
    if (lanterns && lanterns.length > 0) {
      for (let i = 0; i < lanterns.length; i++) {
        const lamp = lanterns[i];
        pushWorldLight(lamp.x + 3, lamp.y - 9, 36 + Math.sin(animTick * 0.15 + lamp.x * 0.37) * 2, 0.86, 'warm', 0.22, 0.85);
      }
    }

    // 7. Parked Spaceship cabin & landing deck glow
    pushWorldLight(meta.shipX, meta.shipY - 15, 50, 0.92, 'cyan', 0.18, 0.85);
    if ((animTick & 24) < 12) {
      pushWorldLight(meta.shipX, meta.shipY - 34, 16, 0.5, dyn.shipUnlocked ? 'cyan' : 'red', 0.22, 0.8, true);
    }

    // 8. Underground Ancient Oxygen Crystals / Vents (softly narrowed r=22 beacon)
    const vents = meta.oxygenVents;
    for (let i = 0; i < vents.length; i++) {
      const vent = vents[i];
      pushWorldLight(vent.x, vent.y - 5, 22 + Math.sin(animTick * 0.09 + vent.x * 0.13) * 1.2, 0.78, 'cyan', 0.18, 0.8, true);
    }

    // 8.5 Uncollected Thermal Boost Crystals (r=16 warm-gold glow, zero GC)
    const crystals = meta.thermalCrystals;
    if (crystals) {
      for (let i = 0; i < crystals.length; i++) {
        const c = crystals[i];
        if (!c.collected) {
          pushWorldLight(c.x, c.y - 5, 16 + Math.sin(animTick * 0.14 + c.x) * 1.2, 0.68, 'gold', 0.22, 0.84, true);
        }
      }
    }

    // 9. Key Ancient Interactables
    const interactables = meta.interactables;
    for (let i = 0; i < interactables.length; i++) {
      const item = interactables[i];
      const k = item.kind;
      if (k === 'memory_statue') {
        if ((dyn.relicMask & 1) !== 0) continue;
        const active = dyn.statueLinked || dyn.memoryPulse > 0;
        const pulseBoost = dyn.memoryPulse > 0 ? Math.sin((1 - dyn.memoryPulse / 2.4) * Math.PI) * 32 : 0;
        pushWorldLight(item.x, item.y - 14, (active ? 36 : 26) + pulseBoost + Math.sin(animTick * 0.1) * 2, active ? 0.96 : 0.78, active ? 'cyan' : 'violet', active ? 0.28 : 0.22, 0.88, true);
      } else if (k === 'code_terminal') {
        pushWorldLight(item.x, item.y - 10, 28, 0.84, 'gold', 0.2, 0.82);
      } else if (k === 'echo_core_console') {
        pushWorldLight(item.x, item.y - 16, 48 + Math.sin(animTick * 0.09) * 3.5, 0.96, 'gold', 0.28, 0.9, true);
      } else if (k === 'relic_sand_prism' || k === 'relic_singularity_core') {
        const isSand = k === 'relic_sand_prism';
        if ((dyn.relicMask & (isSand ? 2 : 4)) === 0) {
          pushWorldLight(item.x, item.y - 12, 26, 0.85, isSand ? 'gold' : 'violet', 0.28, 0.85, true);
        }
      } else if (k === 'hw_hollow_tablet' || k === 'hg_hollow_seal' || k === 'comet_hollow_archive') {
        if (isStrongLit(grid, item.x, item.y - 9)) {
          pushWorldLight(item.x, item.y - 9, 22 + Math.sin(animTick * 0.11) * 1.5, 0.72, 'violet', 0.22, 0.82, true);
        }
      } else {
        const f = FREQ_LIGHT_MAP[k];
        const u = UPGRADE_LIGHT_MAP[k];
        const c = CORE_STELE_TINT[k];
        const m = MINI_STELE_TINT[k];
        if (f) pushWorldLight(item.x, item.y - 10, f[1] + Math.sin(animTick * 0.12) * 2, f[2], f[0], f[3], f[4], true);
        else if (u && (dyn.upgradeMask & u[0]) === 0) pushWorldLight(item.x, item.y - 12, 28 + Math.sin(animTick * 0.12) * 1.8, 0.86, u[1], 0.28, 0.86, true);
        else if (c) pushWorldLight(item.x, item.y - 10, 24 + Math.sin(animTick * 0.1) * 1.8, 0.78, c, 0.22, 0.84, true);
        else if (m) pushWorldLight(item.x, item.y - 9, 18 + Math.sin(animTick * 0.1) * 1.5, 0.55, m, 0.18, 0.8, true);
      }
    }

    // 10. Planet-specific secondary landmarks (Observatory Dome Lamp, Comet Fissure Beacon, Hourglass Spire)
    if (meta.planetId === 'homeworld') {
      for (let i = 0; i < meta.sensors.length; i++) {
        const s = meta.sensors[i];
        if (s.id === 'obs_sand_lamp' && (s.active || s.ratio > 0.15)) {
          const power = s.active ? 1 : s.ratio * 0.6;
          pushWorldLight(445, 98, (s.active ? 38 : 22) + Math.sin(animTick * 0.12) * 2, 0.9 * power, 'gold', 0.26 * power, 0.9, true);
          break;
        }
      }
    } else if (meta.planetId === 'comet') {
      const isHot = dyn.loopElapsed >= 65 && dyn.loopElapsed <= 125;
      pushWorldLight(236, 82, 20, 0.65, isHot ? 'warm' : 'cyan', 0.18, 0.8);
    } else if (meta.planetId === 'hourglass' && dyn.loopElapsed >= 112) {
      pushWorldLight(595, 58, 24, 0.68, 'gold', 0.18, 0.82);
    } else if (meta.planetId === 'hollow') {
      pushWorldLight(320, 230, 44 + Math.sin(animTick * 0.1) * 3, 0.84, 'violet', 0.28, 0.92, true);
      pushWorldLight(320, 192, 34, 0.62, 'violet', 0.18, 0.85, true);
      const bsz = meta.backSingularityZone;
      if (bsz) {
        let bOpen = !bsz.requiresDoorId;
        if (!bOpen) {
          const doors = meta.doors;
          for (let i = 0; i < doors.length; i++) {
            if (doors[i].id === bsz.requiresDoorId && doors[i].open) {
              bOpen = true;
              break;
            }
          }
        }
        pushWorldLight(
          (bsz.x0 + bsz.x1) * 0.5,
          bsz.y + 2,
          (bOpen ? 30 : 18) + Math.sin(animTick * 0.13) * 2.5,
          bOpen ? 0.84 : 0.48,
          'violet',
          bOpen ? 0.26 : 0.16,
          0.88,
          true
        );
      }
    }

    // 11. Activated / charging Ancient Sensors, Energy Conduits & Light Gates
    const sensors = meta.sensors;
    for (let i = 0; i < sensors.length; i++) {
      const s = sensors[i];
      const kind = getSensorKind(s);
      const cx = s.x + s.w * 0.5;
      const cy = s.y + s.h * 0.5;

      if (!s.active && s.ratio <= 0.08) {
        if (kind === 'light') {
          pushWorldLight(cx, cy, 10, 0.28, 'gold', 0.14, 0.85, true);
        }
        continue;
      }

      const tint: LightTintKind =
        kind === 'light'
          ? 'gold'
          : kind === 'water'
            ? 'cyan'
            : kind === 'steam'
              ? 'white'
              : s.active
                ? 'cyan'
                : 'gold';
      const power = s.active ? 1 : 0.45 + s.ratio * 0.45;

      pushWorldLight(
        cx,
        cy,
        s.active ? (kind === 'light' ? 28 : 26) : 16,
        (s.active ? (kind === 'light' ? 0.82 : 0.76) : 0.55) * power,
        tint,
        (kind === 'light' ? 0.24 : 0.2) * power,
        0.84,
        s.active
      );

      pushWorldLight(
        s.gaugeX ?? s.x - 5,
        (s.gaugeY ?? s.y + s.h) - 8,
        s.active ? 15 : 10,
        (s.active ? 0.6 : 0.45) * power,
        tint,
        0.14 * power,
        0.78
      );

      const pts = s.conduitPoints;
      if (pts && pts.length >= 2) {
        const segCount = pts.length - 1;
        const tTotal = ((animTick * (s.active ? 0.035 : 0.016)) % 1) * segCount;
        const segIdx = Math.min(segCount - 1, Math.floor(tTotal));
        const segT = tTotal - segIdx;
        const p0 = pts[segIdx];
        const p1 = pts[segIdx + 1];
        const bx = grid.wrapX(p0.x + grid.shortestDeltaX(p0.x, p1.x) * segT);
        const by = p0.y + (p1.y - p0.y) * segT;
        pushWorldLight(bx, by, s.active ? 16 : 12, 0.65 * power, tint, 0.18 * power, 0.85);

        if (s.active) {
          for (let pi = 1; pi < pts.length; pi++) {
            pushWorldLight(pts[pi].x, pts[pi].y, 14, 0.45, tint, 0.1, 0.8);
          }
        }
      }
    }

    const doors = meta.doors;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      const cx = d.x + d.w * 0.5;
      const cy = d.y + d.h * 0.5;
      if (d.requiresCoreOvercharge) {
        if (d.open) {
          pushWorldLight(cx, cy, 18, 0.52, 'gold', 0.15, 0.82, true);
        } else {
          pushWorldLight(cx, cy, 22 + Math.sin(animTick * 0.14) * 1.6, 0.62, 'violet', 0.24, 0.86, true);
        }
        continue;
      }
      if (!d.open) continue;
      pushWorldLight(cx, cy, 16, 0.46, 'cyan', 0.12, 0.8);
    }
  }

  /**
   * World-locked sparse coarse-grid aggregation for LAVA and FIRE cells (16x16 blocks, never per-pixel!).
   * Includes a 1-block offscreen border margin so lava light scrolls smoothly across edges & wrapX seams.
   */
  function collectLavaAndFireLights(
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    baseCamX: number,
    baseCamY: number,
    animTick: number
  ): void {
    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;
    const hasCampfire = meta.campfireX !== undefined && meta.campfireY !== undefined;
    const cfX = meta.campfireX ?? 0;
    const cfY = meta.campfireY ?? 0;

    const startWorldX = Math.floor((baseCamX - LAVA_CELL_SIZE) / LAVA_CELL_SIZE) * LAVA_CELL_SIZE;
    const endWorldX = baseCamX + offW + LAVA_CELL_SIZE;
    const startWorldY = Math.max(0, Math.floor((baseCamY - LAVA_CELL_SIZE) / LAVA_CELL_SIZE) * LAVA_CELL_SIZE);
    const endWorldY = Math.min(h, baseCamY + offH + LAVA_CELL_SIZE);

    for (let blockY = startWorldY; blockY < endWorldY; blockY += LAVA_CELL_SIZE) {
      const yEnd = Math.min(h, blockY + LAVA_CELL_SIZE);
      for (let blockX = startWorldX; blockX < endWorldX; blockX += LAVA_CELL_SIZE) {
        if (lightCount >= MAX_LIGHTS) return;

        let lavaCount = 0;
        let fireCount = 0;
        let sumDx = 0;
        let sumY = 0;

        // Sample on a 4px stride inside each world-locked 16x16 block (4x4 = 16 taps max)
        for (let wy = blockY + 2; wy < yEnd; wy += 4) {
          const rowOff = wy * w;
          for (let ox = 2; ox < LAVA_CELL_SIZE; ox += 4) {
            let wx = (blockX + ox) % w;
            if (wx < 0) wx += w;
            const mat = cells[rowOff + wx] as Material;
            if (mat === Material.LAVA) {
              lavaCount++;
              sumDx += ox;
              sumY += wy;
            } else if (mat === Material.FIRE) {
              fireCount++;
              sumDx += ox;
              sumY += wy;
            }
          }
        }

        const total = lavaCount + fireCount;
        if (total === 0) continue;

        const avgWx = grid.wrapX(blockX + sumDx / total);
        const avgWy = sumY / total;

        // Avoid double-brightening the dedicated campfire light with its own fire sparks
        if (lavaCount === 0 && hasCampfire) {
          const dcx = grid.shortestDeltaX(cfX, avgWx);
          const dcy = avgWy - cfY;
          if (dcx * dcx + dcy * dcy < 196) continue;
        }

        const density = Math.min(1, total / 8);
        const wrappedBlockX = grid.wrapX(blockX);
        const flicker = Math.sin(animTick * 0.16 + wrappedBlockX * 0.19 + blockY * 0.17) * 2.5;
        const isLava = lavaCount > 0;
        const radius = (isLava ? 28 + density * 12 : 17 + density * 8) + flicker;
        const cutout = isLava ? 0.7 + density * 0.24 : 0.54 + density * 0.22;
        const tintAlpha = isLava ? 0.24 + density * 0.14 : 0.18 + density * 0.1;

        pushWorldLight(
          avgWx,
          avgWy,
          radius,
          cutout,
          isLava ? 'lava' : 'warm',
          tintAlpha,
          0.92,
          true
        );
      }
    }
  }

  return {
    atmosphere,
    resize,
    updateAtmosphere,
    setBeaconLightState,
    isStrongLit,
    prepareFrame,
    compositeToViewport,
  };
}
export type PlanetLightingSystem = ReturnType<typeof createPlanetLightingSystem>;
