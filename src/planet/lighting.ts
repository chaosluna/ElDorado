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

/**
 * Branchless O(1) opacity table for skylight occlusion.
 * Non-opaque: EMPTY, GLASS, STEAM, WATER, FIRE, LAVA.
 */
const OPAQUE_TABLE = new Uint8Array(24);
OPAQUE_TABLE[Material.BEDROCK] = 1;
OPAQUE_TABLE[Material.RUIN_STONE] = 1;
OPAQUE_TABLE[Material.SOIL] = 1;
OPAQUE_TABLE[Material.WOOD] = 1;
OPAQUE_TABLE[Material.SAND] = 1;
OPAQUE_TABLE[Material.THIN_ICE] = 1;
OPAQUE_TABLE[Material.GRASS] = 1;
OPAQUE_TABLE[Material.BASALT] = 1;
OPAQUE_TABLE[Material.ANCIENT_GATE] = 1;
OPAQUE_TABLE[Material.THICK_ICE] = 1;
OPAQUE_TABLE[Material.CRUMBLING_STONE] = 1;

/**
 * Branchless O(1) opacity table for Scout Beacon 2D visibility raycasting.
 * Transparent (0): EMPTY, GLASS, WATER, STEAM, FIRE.
 * Opaque (1): all solid walls, sand, ice, lava, crumbling stone, and ancient gates.
 */
const BEACON_OPAQUE_TABLE = new Uint8Array(24);
BEACON_OPAQUE_TABLE[Material.BEDROCK] = 1;
BEACON_OPAQUE_TABLE[Material.RUIN_STONE] = 1;
BEACON_OPAQUE_TABLE[Material.SOIL] = 1;
BEACON_OPAQUE_TABLE[Material.WOOD] = 1;
BEACON_OPAQUE_TABLE[Material.SAND] = 1;
BEACON_OPAQUE_TABLE[Material.LAVA] = 1;
BEACON_OPAQUE_TABLE[Material.THIN_ICE] = 1;
BEACON_OPAQUE_TABLE[Material.GRASS] = 1;
BEACON_OPAQUE_TABLE[Material.BASALT] = 1;
BEACON_OPAQUE_TABLE[Material.ANCIENT_GATE] = 1;
BEACON_OPAQUE_TABLE[Material.THICK_ICE] = 1;
BEACON_OPAQUE_TABLE[Material.CRUMBLING_STONE] = 1;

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

export function createDefaultAtmosphere(): SkyAtmosphereState {
  const out: SkyAtmosphereState = {
    skyTopR: 34, skyTopG: 88, skyTopB: 164, skyBotR: 112, skyBotG: 174, skyBotB: 226,
    starVisibility: 0.05, ambientDarkness: 0, caveMaxDarkness: 0.92,
    ambientShadowR: 10, ambientShadowG: 16, ambientShadowB: 32,
    caveShadowR: 5, caveShadowG: 8, caveShadowB: 18,
  };
  return out;
}

/**
 * Updates `out` in-place (zero allocation) with planet-specific day/night/perihelion atmosphere parameters.
 */
export function computePlanetAtmosphere(
  out: SkyAtmosphereState,
  planetId: PlanetId,
  loopPhase: LoopPhase,
  loopElapsed: number,
  _loopProgress: number,
  ambientHeat: number
): SkyAtmosphereState {
  if (planetId === 'homeworld') {
    out.caveMaxDarkness = 0.92;
    out.caveShadowR = 5;
    out.caveShadowG = 8;
    out.caveShadowB = 18;
    if (loopPhase === 'PRELUDE') {
      sampleKeyframes(out, HOMEWORLD_PRELUDE_KEYS, 0);
      return out;
    }
    sampleKeyframes(out, HOMEWORLD_KEYS, loopElapsed);
    return out;
  }

  if (planetId === 'hourglass') {
    out.caveMaxDarkness = 0.93;
    out.caveShadowR = 11;
    out.caveShadowG = 9;
    out.caveShadowB = 14;
    sampleKeyframes(out, HOURGLASS_KEYS, loopPhase === 'PRELUDE' ? 0 : loopElapsed);
    return out;
  }

  if (planetId === 'hollow') {
    out.caveMaxDarkness = 0.94;
    out.caveShadowR = 7;
    out.caveShadowG = 4;
    out.caveShadowB = 16;
    const redT = loopPhase === 'ACTIVE' && loopElapsed > 174 ? smoothstep01((loopElapsed - 174) / 36) : 0;
    const tidalT = loopPhase === 'ACTIVE' && loopElapsed >= 105 ? 0.25 : 0;
    out.skyTopR = lerp(8, 54, redT);
    out.skyTopG = lerp(5, 14, redT);
    out.skyTopB = lerp(22, 34, redT);
    out.skyBotR = lerp(30 + tidalT * 28, 146, redT);
    out.skyBotG = lerp(16, 36, redT);
    out.skyBotB = lerp(52 + tidalT * 18, 44, redT);
    out.starVisibility = lerp(0.92, 0.52, redT);
    out.ambientDarkness = lerp(0.32, 0.44, redT);
    out.ambientShadowR = lerp(12, 32, redT);
    out.ambientShadowG = lerp(7, 10, redT);
    out.ambientShadowB = lerp(24, 22, redT);
    return out;
  }

  // Ice Comet (冰彗星) and deep-space fallback:
  // Cold dark deep-space aphelion -> blazing solar thermal radiance at perihelion (ambientHeat >= 0.65) -> crimson red-giant late loop
  out.caveMaxDarkness = 0.93;
  out.caveShadowR = 4;
  out.caveShadowG = 8;
  out.caveShadowB = 18;

  const h = Math.max(0, Math.min(1, ambientHeat));
  // Smooth ramp as comet approaches sun, surging brightly when ambientHeat >= 0.65
  const solar =
    h < 0.65
      ? smoothstep01((h - 0.22) / 0.43) * 0.48
      : 0.48 + smoothstep01((h - 0.65) / 0.28) * 0.52;

  let topR = lerp(5, 76, solar);
  let topG = lerp(10, 118, solar);
  let topB = lerp(26, 168, solar);

  let botR = lerp(15, 240, solar);
  let botG = lerp(34, 208, solar);
  let botB = lerp(64, 144, solar);

  let starVis = lerp(0.98, 0.1, solar);
  let ambDark = lerp(0.58, 0.02, solar);

  let shR = lerp(5, 16, solar);
  let shG = lerp(12, 22, solar);
  let shB = lerp(28, 34, solar);

  // Red-giant crimson glow in the final 32s of the 210s loop
  if (loopPhase === 'ACTIVE' && loopElapsed > 178) {
    const redT = smoothstep01((loopElapsed - 178) / 32);
    topR = lerp(topR, 68, redT);
    topG = lerp(topG, 18, redT);
    topB = lerp(topB, 26, redT);
    botR = lerp(botR, 174, redT);
    botG = lerp(botG, 50, redT);
    botB = lerp(botB, 34, redT);
    starVis = lerp(starVis, 0.48, redT);
    ambDark = lerp(ambDark, 0.46, redT);
    shR = lerp(shR, 34, redT);
    shG = lerp(shG, 10, redT);
    shB = lerp(shB, 16, redT);
  }

  out.skyTopR = topR;
  out.skyTopG = topG;
  out.skyTopB = topB;
  out.skyBotR = botR;
  out.skyBotG = botG;
  out.skyBotB = botB;
  out.starVisibility = starVis;
  out.ambientDarkness = ambDark;
  out.ambientShadowR = shR;
  out.ambientShadowG = shG;
  out.ambientShadowB = shB;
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

function shortestWrapDeltaX(fromX: number, toX: number, worldWidth: number): number {
  let dx = ((toX - fromX) % worldWidth + worldWidth) % worldWidth;
  if (dx > worldWidth * 0.5) dx -= worldWidth;
  return dx;
}

/**
 * Lightweight zero-GC 2D dynamic lighting engine for planetary surface exploration:
 * - Day/night & perihelion atmospheric shading
 * - Real-time per-column skylight occlusion (`skyFloorY`) with smooth horizontal penumbra
 * - Pre-rendered radial light sprite cutouts (`destination-out`) + subtle color-temp halos (`lighter`)
 * - Full circular `wrapX` seam continuity and sub-pixel viewport alignment (desktop & portrait mobile)
 */
export class PlanetLightingSystem {
  public readonly atmosphere: SkyAtmosphereState;

  private offW: number;
  private offH: number;
  private readonly lightCanvas: HTMLCanvasElement;
  private readonly lightCtx: CanvasRenderingContext2D;
  private lightImageData: ImageData;
  private lightBuf32: Uint32Array;

  private skyFloorY: Int16Array;
  private skyFloorStamp: Int32Array;
  private skyFloorFrameId = 0;
  private skyFloorGrid: CellularGrid | null = null;
  private colFloor: Int16Array;
  private occRaw: Float32Array;
  private occTmp: Float32Array;

  private strongBeaconActive = false;
  private strongBeaconX = 0;
  private strongBeaconY = 0;

  private readonly beaconRayCos: Float32Array;
  private readonly beaconRaySin: Float32Array;
  private readonly beaconPolySx: Float32Array;
  private readonly beaconPolySy: Float32Array;
  private beaconVisValid = false;

  private readonly cutoutSprite: HTMLCanvasElement;
  private readonly glowSprites: Record<Exclude<LightTintKind, 'none'>, HTMLCanvasElement>;
  private readonly lights: LightEntry[];
  private lightCount = 0;
  private frameGrid!: CellularGrid;
  private frameCamX = 0;
  private frameCamY = 0;

  constructor(offW: number, offH: number, initialGridWidth = 720) {
    this.offW = offW;
    this.offH = offH;
    this.atmosphere = createDefaultAtmosphere();

    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = offW;
    this.lightCanvas.height = offH;
    const ctx = this.lightCanvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create offscreen lighting 2D context');
    this.lightCtx = ctx;
    this.lightImageData = ctx.createImageData(offW, offH);
    this.lightBuf32 = new Uint32Array(this.lightImageData.data.buffer);

    const skyCap = Math.max(720, initialGridWidth);
    this.skyFloorY = new Int16Array(skyCap);
    this.skyFloorStamp = new Int32Array(skyCap);
    const span = offW + BLUR_PAD * 2;
    this.colFloor = new Int16Array(span);
    this.occRaw = new Float32Array(span);
    this.occTmp = new Float32Array(span);

    // Pre-rendered radial sprites (created once, zero per-frame createRadialGradient / shadowBlur!)
    this.cutoutSprite = createCutoutSprite(128);
    this.glowSprites = {
      warm: createGlowSprite(64, 255, 178, 76),
      lava: createGlowSprite(64, 255, 96, 36),
      cyan: createGlowSprite(64, 96, 240, 255),
      white: createGlowSprite(64, 236, 248, 255),
      gold: createGlowSprite(64, 255, 222, 118),
      violet: createGlowSprite(64, 182, 132, 255),
      red: createGlowSprite(64, 255, 84, 68),
    };

    // Pre-computed unit directions & reusable vertex buffers for zero-GC 64-ray beacon visibility polygon
    this.beaconRayCos = new Float32Array(BEACON_VIS_RAYS);
    this.beaconRaySin = new Float32Array(BEACON_VIS_RAYS);
    this.beaconPolySx = new Float32Array(BEACON_VIS_RAYS);
    this.beaconPolySy = new Float32Array(BEACON_VIS_RAYS);
    const angleStep = (Math.PI * 2) / BEACON_VIS_RAYS;
    for (let i = 0; i < BEACON_VIS_RAYS; i++) {
      const a = i * angleStep;
      this.beaconRayCos[i] = Math.cos(a);
      this.beaconRaySin[i] = Math.sin(a);
    }

    // Fixed zero-GC point-light pool
    this.lights = new Array<LightEntry>(MAX_LIGHTS);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      this.lights[i] = {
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
  }

  public resize(offW: number, offH: number): void {
    if (offW === this.offW && offH === this.offH) return;
    this.offW = offW;
    this.offH = offH;
    this.lightCanvas.width = offW;
    this.lightCanvas.height = offH;
    this.lightImageData = this.lightCtx.createImageData(offW, offH);
    this.lightBuf32 = new Uint32Array(this.lightImageData.data.buffer);

    const span = offW + BLUR_PAD * 2;
    this.colFloor = new Int16Array(span);
    this.occRaw = new Float32Array(span);
    this.occTmp = new Float32Array(span);
  }

  public updateAtmosphere(
    planetId: PlanetId,
    loopPhase: LoopPhase,
    loopElapsed: number,
    loopProgress: number,
    ambientHeat: number
  ): SkyAtmosphereState {
    return computePlanetAtmosphere(
      this.atmosphere,
      planetId,
      loopPhase,
      loopElapsed,
      loopProgress,
      ambientHeat
    );
  }

  public setBeaconLightState(
    beaconActive: boolean,
    beaconOnPlanet: boolean,
    beaconX: number,
    beaconY: number,
    beaconState: ScoutBeaconState
  ): void {
    this.strongBeaconActive = beaconActive && beaconOnPlanet && beaconState !== 'buried';
    this.strongBeaconX = beaconX;
    this.strongBeaconY = beaconY;
  }

  /**
   * Zero-GC check whether world point (wx, wy) receives strong illumination:
   * - Inside active, unburied/unmelted Scout Beacon radius (<= 70px, including flying flare) with clear line-of-sight, OR
   * - Under direct daytime / perihelion skylight (wy <= skyFloorY[x] + 4 and strong ambient daylight).
   * The astronaut's tight r=15 anti-softlock glow never satisfies strong illumination.
   */
  public isStrongLit(grid: CellularGrid, wx: number, wy: number): boolean {
    if (this.strongBeaconActive) {
      const dx = grid.shortestDeltaX(this.strongBeaconX, wx);
      const dy = wy - this.strongBeaconY;
      if (
        dx * dx + dy * dy <= BEACON_STRONG_LIGHT_RADIUS_SQ &&
        this.hasLineOfSight(grid, this.strongBeaconX, this.strongBeaconY, wx, wy)
      ) {
        return true;
      }
    }

    if (this.atmosphere.ambientDarkness <= STRONG_SKYLIGHT_MAX_DARKNESS) {
      const ix = grid.wrapX(Math.round(wx));
      const floorY = this.getSkyFloorY(grid, ix);
      if (wy <= floorY + 4) {
        return true;
      }
    }

    return false;
  }

  private computeColumnSkyFloorY(grid: CellularGrid, wx: number): number {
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

  private getSkyFloorY(grid: CellularGrid, ix: number): number {
    if (
      this.skyFloorGrid === grid &&
      ix >= 0 &&
      ix < this.skyFloorStamp.length &&
      this.skyFloorStamp[ix] === this.skyFloorFrameId
    ) {
      return this.skyFloorY[ix];
    }
    const floorY = this.computeColumnSkyFloorY(grid, ix);
    if (this.skyFloorGrid === grid && ix >= 0 && ix < this.skyFloorStamp.length) {
      this.skyFloorY[ix] = floorY;
      this.skyFloorStamp[ix] = this.skyFloorFrameId;
    }
    return floorY;
  }

  private hasLineOfSight(grid: CellularGrid, x0: number, y0: number, x1: number, y1: number): boolean {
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
  private computeBeaconVisibility(
    grid: CellularGrid,
    baseCamX: number,
    baseCamY: number,
    wx: number,
    wy: number,
    maxRadius: number
  ): boolean {
    const offW = this.offW;
    const offH = this.offH;
    const sx = offW * 0.5 + grid.shortestDeltaX(baseCamX + offW * 0.5, wx);
    const sy = wy - baseCamY;
    if (sx + maxRadius < 0 || sx - maxRadius > offW || sy + maxRadius < 0 || sy - maxRadius > offH) {
      return false;
    }

    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;
    const rayCos = this.beaconRayCos;
    const raySin = this.beaconRaySin;
    const polySx = this.beaconPolySx;
    const polySy = this.beaconPolySy;
    const maxDist = maxRadius + 2;

    for (let i = 0; i < BEACON_VIS_RAYS; i++) {
      const cos = rayCos[i];
      const sin = raySin[i];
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

      polySx[i] = sx + cos * hitDist;
      polySy[i] = sy + sin * hitDist;
    }
    return true;
  }

  /**
   * Computes skylight floor table, cave shadow field, and punches out all dynamic & scene point lights.
   */
  public prepareFrame(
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
    const offW = this.offW;
    const offH = this.offH;
    const span = offW + BLUR_PAD * 2;

    if (this.skyFloorY.length < w) {
      this.skyFloorY = new Int16Array(w);
      this.skyFloorStamp = new Int32Array(w);
    }

    this.setBeaconLightState(
      dyn.beaconActive,
      dyn.beaconOnPlanet,
      dyn.beaconX,
      dyn.beaconY,
      dyn.beaconState
    );

    // 1. Scan visible columns (+ blur margin) from y=0 to first 2-cell opaque solid (prevents 1px falling sand flicker)
    this.skyFloorFrameId++;
    this.skyFloorGrid = grid;
    const frameId = this.skyFloorFrameId;
    const skyFloor = this.skyFloorY;
    const skyStamp = this.skyFloorStamp;
    const colFloor = this.colFloor;
    for (let i = 0; i < span; i++) {
      let wx = (baseCamX + i - BLUR_PAD) % w;
      if (wx < 0) wx += w;
      const floorY = this.computeColumnSkyFloorY(grid, wx);
      skyFloor[wx] = floorY;
      skyStamp[wx] = frameId;
      colFloor[i] = floorY;
    }

    // 2. Build darkness + smooth horizontal cave-shadow field in lightBuf32
    const atmo = this.atmosphere;
    const ambDark = atmo.ambientDarkness;
    const caveMax = atmo.caveMaxDarkness;
    const ambR = atmo.ambientShadowR;
    const ambG = atmo.ambientShadowG;
    const ambB = atmo.ambientShadowB;
    const cavR = atmo.caveShadowR;
    const cavG = atmo.caveShadowG;
    const cavB = atmo.caveShadowB;

    const occRaw = this.occRaw;
    const occTmp = this.occTmp;
    const buf32 = this.lightBuf32;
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

    const lctx = this.lightCtx;
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1;
    lctx.putImageData(this.lightImageData, 0, 0);

    // 3. Collect all point lights into fixed pool (zero allocations)
    this.lightCount = 0;
    this.beaconVisValid = false;
    this.frameGrid = grid;
    this.frameCamX = baseCamX;
    this.frameCamY = baseCamY;
    this.collectSceneLights(grid, meta, baseCamX, baseCamY, animTick, dyn);
    this.collectLavaAndFireLights(grid, meta, baseCamX, baseCamY, animTick);

    // 4. Punch out darkness mask with pre-rendered radial light sprite (`destination-out`)
    // Active Scout Beacon lights are clipped to the 2D visibility polygon so walls strictly block light!
    if (this.lightCount > 0) {
      lctx.globalCompositeOperation = 'destination-out';
      lctx.imageSmoothingEnabled = true;
      const sprite = this.cutoutSprite;
      let clipped = false;
      for (let i = 0; i < this.lightCount; i++) {
        const lt = this.lights[i];
        if (lt.cutoutAlpha <= 0.005 || lt.radius <= 0.5) continue;
        clipped = this.syncBeaconClip(lctx, clipped, lt.clipBeaconVis && this.beaconVisValid, 'destination-out', 0, 0, 1, 0, 0);
        lctx.globalAlpha = lt.cutoutAlpha;
        const r = lt.radius;
        lctx.drawImage(sprite, lt.sx - r, lt.sy - r, r * 2, r * 2);
      }
      if (clipped) lctx.restore();
      lctx.globalCompositeOperation = 'source-over';
      lctx.globalAlpha = 1;
    }
  }

  private syncBeaconClip(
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
        const px = ox + (this.beaconPolySx[k] - fx) * scale;
        const py = oy + (this.beaconPolySy[k] - fy) * scale;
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
  public compositeToViewport(
    ctx: CanvasRenderingContext2D,
    offsetX: number,
    offsetY: number,
    scale: number,
    fracX: number,
    fracY: number
  ): void {
    const offW = this.offW;
    const offH = this.offH;

    // 1. Darkness & cave occlusion layer (smoothly aligned at exact sub-pixel camera offset)
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(
      this.lightCanvas,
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
    if (this.lightCount > 0) {
      ctx.globalCompositeOperation = 'lighter';
      const sprites = this.glowSprites;
      let clipped = false;
      for (let i = 0; i < this.lightCount; i++) {
        const lt = this.lights[i];
        if (lt.tint === 'none' || lt.tintAlpha <= 0.005) continue;
        clipped = this.syncBeaconClip(ctx, clipped, lt.clipBeaconVis && this.beaconVisValid, 'lighter', offsetX, offsetY, scale, fracX, fracY);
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

  private estimateLocalDarkness(sx: number, wy: number): number {
    const span = this.offW + BLUR_PAD * 2;
    let colIdx = Math.round(sx) + BLUR_PAD;
    if (colIdx < 0) colIdx = 0;
    else if (colIdx >= span) colIdx = span - 1;
    const floorY = this.colFloor[colIdx];
    const depth = wy - (floorY + 2);
    const cave = depth <= 0 ? 0 : depth >= CAVE_FADE_DEPTH ? 1 : depth * INV_CAVE_FADE_DEPTH;
    const amb = this.atmosphere.ambientDarkness;
    return amb + (this.atmosphere.caveMaxDarkness - amb) * cave;
  }

  private pushWorldLight(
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
    if (this.lightCount >= MAX_LIGHTS) return;
    const offW = this.offW;
    const offH = this.offH;
    const sx = offW * 0.5 + this.frameGrid.shortestDeltaX(this.frameCamX + offW * 0.5, wx);
    const sy = wy - this.frameCamY;
    if (sx + radius < 0 || sx - radius > offW || sy + radius < 0 || sy - radius > offH) {
      return;
    }

    let finalTintAlpha = tintAlpha;
    if (tint !== 'none' && tintAlpha > 0) {
      const localDark = this.estimateLocalDarkness(sx, wy);
      const scaleFactor = alwaysVisibleTint ? 0.35 + 0.65 * localDark : 0.14 + 0.86 * localDark;
      finalTintAlpha = tintAlpha * scaleFactor;
    }

    const slot = this.lights[this.lightCount++];
    slot.sx = sx;
    slot.sy = sy;
    slot.radius = radius;
    slot.cutoutAlpha = cutoutAlpha;
    slot.tint = tint;
    slot.tintAlpha = finalTintAlpha;
    slot.tintScale = tintScale;
    slot.clipBeaconVis = clipBeaconVis;
  }

  private collectSceneLights(
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    baseCamX: number,
    baseCamY: number,
    animTick: number,
    dyn: DynamicLightContext
  ): void {
    // 1. Astronaut close-range micro-glow (r=15 normal; temporarily expands to r=36 violet-gold beacon during Core Overcharge!)
    if (dyn.astroCoreOvercharge) {
      const urgent = dyn.astroOverchargeTimer > 0 && dyn.astroOverchargeTimer <= 6;
      const flicker = urgent
        ? Math.sin(animTick * 0.85) * 3.2
        : Math.sin(animTick * 0.22) * 1.8;
      const ax = dyn.astroX + dyn.astroFacing * 1.2;
      const ay = dyn.astroY - 8;
      this.pushWorldLight(ax, ay, 36 + flicker, 0.95, 'violet', 0.24, 0.92, true);
      this.pushWorldLight(ax, ay, 19 + flicker * 0.4, 0.88, 'gold', 0.18, 0.78, true);
    } else {
      this.pushWorldLight(dyn.astroX + dyn.astroFacing * 1.2, dyn.astroY - 8, 15, 0.68, 'white', 0.1, 0.68);
    }

    // 2. Jetpack thrust warm exhaust glow (short local glow)
    if (dyn.astroJetpacking) {
      const jetFlicker = Math.sin(animTick * 0.55) * 1.8;
      this.pushWorldLight(dyn.astroX - dyn.astroFacing * 3.5, dyn.astroY - 2, 18 + jetFlicker, 0.58, 'warm', 0.2, 0.8, true);
    }

    // 3. Scout Beacon primary portable floodlight (full power r=70 even while flying as an abyss flare!)
    if (dyn.beaconActive && dyn.beaconOnPlanet) {
      if (dyn.beaconState === 'buried') {
        if ((animTick & 24) < 12) {
          this.pushWorldLight(dyn.beaconX, dyn.beaconY, 10, 0.3, 'red', 0.24, 0.85, true);
        }
      } else {
        const breath = (0.5 + 0.5 * Math.sin(animTick * 0.07)) * 2.5;
        const beaconR = BEACON_STRONG_LIGHT_RADIUS + breath;
        this.beaconVisValid = this.computeBeaconVisibility(grid, baseCamX, baseCamY, dyn.beaconX, dyn.beaconY, beaconR);
        const clip = this.beaconVisValid;
        this.pushWorldLight(dyn.beaconX, dyn.beaconY, beaconR, 1.0, 'cyan', 0.22, 0.9, true, clip);
        this.pushWorldLight(dyn.beaconX, dyn.beaconY, 36 + breath * 0.4, 1.0, 'white', 0.18, 0.78, true, clip);
        this.pushWorldLight(dyn.beaconX, dyn.beaconY, 18, 0.9, 'warm', 0.1, 0.72, true, clip);
      }
    }

    // 5. Campfire (warm flickering orange hearth)
    if (meta.campfireX !== undefined && meta.campfireY !== undefined) {
      const cfFlick = Math.sin(animTick * 0.19) * 3 + Math.sin(animTick * 0.43) * 1.8;
      this.pushWorldLight(meta.campfireX, meta.campfireY - 4, 62 + cfFlick, 1.0, 'warm', 0.32, 0.92, true);
    }

    // 6. Trail Lanterns (Homeworld extras.lanterns)
    const lanterns = meta.extras.lanterns as Array<{ x: number; y: number }> | undefined;
    if (lanterns && lanterns.length > 0) {
      for (let i = 0; i < lanterns.length; i++) {
        const lamp = lanterns[i];
        this.pushWorldLight(lamp.x + 3, lamp.y - 9, 36 + Math.sin(animTick * 0.15 + lamp.x * 0.37) * 2, 0.86, 'warm', 0.22, 0.85);
      }
    }

    // 7. Parked Spaceship cabin & landing deck glow
    this.pushWorldLight(meta.shipX, meta.shipY - 15, 50, 0.92, 'cyan', 0.18, 0.85);
    if ((animTick & 24) < 12) {
      this.pushWorldLight(meta.shipX, meta.shipY - 34, 16, 0.5, dyn.shipUnlocked ? 'cyan' : 'red', 0.22, 0.8, true);
    }

    // 8. Underground Ancient Oxygen Crystals / Vents (softly narrowed r=22 beacon)
    const vents = meta.oxygenVents;
    for (let i = 0; i < vents.length; i++) {
      const vent = vents[i];
      this.pushWorldLight(vent.x, vent.y - 5, 22 + Math.sin(animTick * 0.09 + vent.x * 0.13) * 1.2, 0.78, 'cyan', 0.18, 0.8, true);
    }

    // 9. Key Ancient Interactables (restrained landmarks so indoor/underground clues stay findable)
    const interactables = meta.interactables;
    for (let i = 0; i < interactables.length; i++) {
      const item = interactables[i];
      switch (item.kind) {
        case 'memory_statue': {
          if ((dyn.relicMask & 1) !== 0) break;
          const active = dyn.statueLinked || dyn.memoryPulse > 0;
          const pulseBoost = dyn.memoryPulse > 0 ? Math.sin((1 - dyn.memoryPulse / 2.4) * Math.PI) * 32 : 0;
          this.pushWorldLight(
            item.x,
            item.y - 14,
            (active ? 36 : 26) + pulseBoost + Math.sin(animTick * 0.1) * 2,
            active ? 0.96 : 0.78,
            active ? 'cyan' : 'violet',
            active ? 0.28 : 0.22,
            0.88,
            true
          );
          break;
        }
        case 'code_terminal':
          this.pushWorldLight(item.x, item.y - 10, 28, 0.84, 'gold', 0.2, 0.82);
          break;
        case 'echo_core_console':
          this.pushWorldLight(item.x, item.y - 16, 48 + Math.sin(animTick * 0.09) * 3.5, 0.96, 'gold', 0.28, 0.9, true);
          break;
        case 'homeworld_freq':
        case 'hg_freq_stele':
        case 'comet_freq_stele':
        case 'hollow_freq_stele': {
          const isHw = item.kind === 'homeworld_freq';
          const isHol = item.kind === 'hollow_freq_stele';
          const tint: LightTintKind = isHw
            ? 'warm'
            : item.kind === 'hg_freq_stele'
              ? 'gold'
              : isHol
                ? 'violet'
                : 'cyan';
          this.pushWorldLight(
            item.x,
            item.y - 10,
            (isHw ? 32 : 34) + Math.sin(animTick * 0.12) * 2,
            isHw ? 0.88 : 0.9,
            tint,
            isHol ? 0.28 : 0.26,
            isHol ? 0.86 : 0.85,
            true
          );
          break;
        }
        case 'relic_sand_prism':
          if ((dyn.relicMask & 2) === 0) {
            this.pushWorldLight(item.x, item.y - 12, 26, 0.85, 'gold', 0.28, 0.85, true);
          }
          break;
        case 'relic_singularity_core':
          if ((dyn.relicMask & 4) === 0) {
            this.pushWorldLight(item.x, item.y - 12, 26, 0.85, 'violet', 0.28, 0.85, true);
          }
          break;
        case 'upgrade_thruster_booster':
          if ((dyn.upgradeMask & UPGRADE_BIT_THRUSTER) === 0) {
            this.pushWorldLight(item.x, item.y - 12, 28 + Math.sin(animTick * 0.12) * 1.8, 0.86, 'warm', 0.28, 0.86, true);
          }
          break;
        case 'upgrade_thermal_coil':
          if ((dyn.upgradeMask & UPGRADE_BIT_THERMAL) === 0) {
            this.pushWorldLight(item.x, item.y - 12, 28 + Math.sin(animTick * 0.12) * 1.8, 0.86, 'gold', 0.28, 0.86, true);
          }
          break;
        case 'upgrade_resonant_nozzle':
          if ((dyn.upgradeMask & UPGRADE_BIT_NOZZLE) === 0) {
            this.pushWorldLight(item.x, item.y - 12, 28 + Math.sin(animTick * 0.12) * 1.8, 0.86, 'cyan', 0.28, 0.86, true);
          }
          break;
        case 'hw_hollow_tablet':
        case 'hg_hollow_seal':
        case 'comet_hollow_archive':
          if (this.isStrongLit(grid, item.x, item.y - 9)) {
            this.pushWorldLight(item.x, item.y - 9, 22 + Math.sin(animTick * 0.11) * 1.5, 0.72, 'violet', 0.22, 0.82, true);
          }
          break;
        case 'hw_sunwell_stele':
        case 'hw_deep_stele':
        case 'hw_derrick_stele':
        case 'hg_deep_stele':
        case 'hg_twin_stele':
        case 'comet_deep_stele':
        case 'comet_canal_stele':
        case 'comet_starchart_stele':
        case 'hollow_deep_stele':
        case 'hollow_launcher_stele':
        case 'hollow_station_stele':
        case 'hollow_station_archive': {
          const steleTint: LightTintKind =
            item.kind === 'comet_deep_stele' || item.kind === 'comet_canal_stele' || item.kind === 'comet_starchart_stele'
              ? 'cyan'
              : item.kind === 'hollow_deep_stele' ||
                  item.kind === 'hollow_launcher_stele' ||
                  item.kind === 'hollow_station_stele' ||
                  item.kind === 'hollow_station_archive'
                ? 'violet'
                : 'gold';
          this.pushWorldLight(item.x, item.y - 9, 18 + Math.sin(animTick * 0.1) * 1.5, 0.55, steleTint, 0.18, 0.8, true);
          break;
        }
        case 'hw_core_stele':
        case 'hg_core_stele':
        case 'comet_core_stele':
        case 'hollow_core_stele': {
          const coreTint: LightTintKind =
            item.kind === 'hw_core_stele'
              ? 'warm'
              : item.kind === 'hg_core_stele'
                ? 'gold'
                : item.kind === 'comet_core_stele'
                  ? 'cyan'
                  : 'violet';
          this.pushWorldLight(
            item.x,
            item.y - 10,
            24 + Math.sin(animTick * 0.1) * 1.8,
            0.78,
            coreTint,
            0.22,
            0.84,
            true
          );
          break;
        }
      }
    }

    // 10. Planet-specific secondary landmarks (Observatory Dome Lamp, Comet Fissure Beacon, Hourglass Spire)
    if (meta.planetId === 'homeworld') {
      for (let i = 0; i < meta.sensors.length; i++) {
        const s = meta.sensors[i];
        if (s.id === 'obs_sand_lamp' && (s.active || s.ratio > 0.15)) {
          const power = s.active ? 1 : s.ratio * 0.6;
          this.pushWorldLight(445, 98, (s.active ? 38 : 22) + Math.sin(animTick * 0.12) * 2, 0.9 * power, 'gold', 0.26 * power, 0.9, true);
          break;
        }
      }
    } else if (meta.planetId === 'comet') {
      const isHot = dyn.loopElapsed >= 65 && dyn.loopElapsed <= 125;
      this.pushWorldLight(236, 82, 20, 0.65, isHot ? 'warm' : 'cyan', 0.18, 0.8);
    } else if (meta.planetId === 'hourglass' && dyn.loopElapsed >= 112) {
      this.pushWorldLight(595, 58, 24, 0.68, 'gold', 0.18, 0.82);
    } else if (meta.planetId === 'hollow') {
      this.pushWorldLight(320, 230, 44 + Math.sin(animTick * 0.1) * 3, 0.84, 'violet', 0.28, 0.92, true);
      this.pushWorldLight(320, 192, 34, 0.62, 'violet', 0.18, 0.85, true);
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
        this.pushWorldLight(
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
          this.pushWorldLight(cx, cy, 10, 0.28, 'gold', 0.14, 0.85, true);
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

      this.pushWorldLight(
        cx,
        cy,
        s.active ? (kind === 'light' ? 28 : 26) : 16,
        (s.active ? (kind === 'light' ? 0.82 : 0.76) : 0.55) * power,
        tint,
        (kind === 'light' ? 0.24 : 0.2) * power,
        0.84,
        s.active
      );

      this.pushWorldLight(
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
        const bx = grid.wrapX(p0.x + shortestWrapDeltaX(p0.x, p1.x, grid.width) * segT);
        const by = p0.y + (p1.y - p0.y) * segT;
        this.pushWorldLight(bx, by, s.active ? 16 : 12, 0.65 * power, tint, 0.18 * power, 0.85);

        if (s.active) {
          for (let pi = 1; pi < pts.length; pi++) {
            this.pushWorldLight(pts[pi].x, pts[pi].y, 14, 0.45, tint, 0.1, 0.8);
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
          this.pushWorldLight(cx, cy, 18, 0.52, 'gold', 0.15, 0.82, true);
        } else {
          this.pushWorldLight(cx, cy, 22 + Math.sin(animTick * 0.14) * 1.6, 0.62, 'violet', 0.24, 0.86, true);
        }
        continue;
      }
      if (!d.open) continue;
      this.pushWorldLight(cx, cy, 16, 0.46, 'cyan', 0.12, 0.8);
    }
  }

  /**
   * World-locked sparse coarse-grid aggregation for LAVA and FIRE cells (16x16 blocks, never per-pixel!).
   * Includes a 1-block offscreen border margin so lava light scrolls smoothly across edges & wrapX seams.
   */
  private collectLavaAndFireLights(
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    baseCamX: number,
    baseCamY: number,
    animTick: number
  ): void {
    const w = grid.width;
    const h = grid.height;
    const cells = grid.cells;
    const offW = this.offW;
    const offH = this.offH;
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
        if (this.lightCount >= MAX_LIGHTS) return;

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

        this.pushWorldLight(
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
}
