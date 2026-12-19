import { LOOP_DURATION_SECONDS, UPGRADE_BIT_NOZZLE } from '../core/types';
import {
  applySurfaceZones,
  carveAntipodalRisingShaft,
  carveCoreAntechamber,
  carveCoreSealVault,
  carveGratedLavaPit,
  carveSensorBasin,
  carveSlopedGallery,
  fillRects,
  mkShaftAntigravZones,
  SurfaceZone,
} from './builderHelpers';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import {
  drawCoreStele,
  drawFreqStele,
  drawHollowStele,
  drawMiniStele,
  drawRects,
  drawRectsAt,
  drawUpdraftRibbons,
  drawUpgradePedestal,
  evaluateMechanisms,
  fillGridRect as fillRect,
  syncAllDoorsToGrid,
} from './mechanisms';
import {
  mkCoreSealDoor,
  mkDoor,
  mkInteract,
  mkSensor,
  mkThermalCrystal,
  mkVent,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

const E = Material.EMPTY, B = Material.BEDROCK, R = Material.RUIN_STONE, W = Material.WOOD, S = Material.SAND, Q = Material.WATER, L = Material.LAVA, I = Material.THIN_ICE, G = Material.GLASS, K = Material.THICK_ICE;

export const COMET_W = 1280;
export const COMET_H = 704;

export const COMET_THEME: PlanetRenderTheme = {
  skyTopRGB: [6, 12, 28],
  skyBotRGB: [18, 42, 74],
  skyDangerTopDeltaRGB: [62, 12, -10],
  skyDangerBotDeltaRGB: [108, 22, -24],
  caveWallRGB: [16, 28, 46],
  bedrockBackdropRGB: [14, 22, 38],
  horizonY: 98,
  starsMaxY: 94,
  starTintRGB: [-10, 15, 32],
  deepStrata: {
    l3Y: 233,
    l4Y: 385,
    l5Y: 589,
    l3RGB: [12, 22, 38],
    l4RGB: [10, 28, 48],
    l4VeinRGB: [8, 34, 46],
    l5RGB: [16, 48, 76],
    coreRGB: [52, 148, 198],
  },
};

const COMET_SURFACE_ZONES: readonly SurfaceZone[] = [
  [46, 296, 14, 96],
  [488, 540, 10, 96],
  [816, 1228, 16, 96],
];

function computeCometSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // Front [0, 560) keeps exact v0.5 wave (0px displacement); back [560, 1280) spans 720px with matched value & slope at 560 and 1280 <-> 0
    const theta = x < 560 ? (x / 560) * Math.PI * 2 : ((x - 560) / (w - 560)) * Math.PI * 2;
    const baseY = 96 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 1.5;
    sy[x] = Math.round(applySurfaceZones(x, baseY, COMET_SURFACE_ZONES));
  }
  return sy;
}

function createCometMeta(): PlanetInstanceMeta {
  const oxygenVents = [
    mkVent('vent_comet_surface', 184, 96, 24, '古代补氧晶簇 · 冰原裂隙口'),
    mkVent('vent_comet_mid', 230, 166, 26, '古代补氧晶簇 · 中层冰道'),
    mkVent('vent_comet_sanctuary', 394, 104, 26, '古代补氧晶簇 · 寒核圣殿'),
    mkVent('vent_comet_secret', 90, 204, 24, '古代补氧晶簇 · 水汽密室'),
    mkVent('vent_comet_mantle', 188, 304, 24, '深地补氧晶簇 · 寒渊三岔口'),
    mkVent('vent_comet_l4_abyss', 258, 582, 24, '深地补氧晶簇 · 极寒晶窟'),
    mkVent('vent_comet_back_shaft', 840, 420, 24, '深地补氧晶簇 · 冰升井中段'),
    mkVent('vent_comet_back', 896, 96, 24, '古代补氧晶簇 · 暗面星象台'),
    mkVent('vent_comet_canal', 1180, 140, 24, '古代补氧晶簇 · 冰渠秘室'),
  ];

  const sensors = [
    mkSensor('comet_hydro_sensor', 144, 205, 27, 7, [Q], 85, 60, '寒核水感皿', [[144, 206], [102, 206], [102, 204]], 174, 204),
    mkSensor('comet_steam_sensor', 116, 177, 29, 18, [Material.STEAM], 18, 10, '寒核汽压皿', [[116, 186], [102, 186], [102, 176]], 110, 198, { holdSeconds: 4.5, latch: false, holdTimer: 0 }),
    mkSensor('comet_abyss_hydro_sensor', 210, 434, 39, 8, [Q], 140, 95, '寒渊水感皿', [[249, 436], [268, 436], [268, 426]], 254, 436),
    mkSensor('comet_canal_light_sensor', 1116, 114, 23, 13, [], 100, 60, '星图磷光晶皿', [[1139, 120], [1152, 120], [1194, 120], [1194, 116]], 1142, 126, { sensorKind: 'light', chargeSeconds: 0.45, dischargeSeconds: 0.7 }),
  ];

  const doors = [
    mkDoor('comet_sanctuary_exit', 482, 80, 4, 24, [], 'AND', true),
    mkDoor('comet_hydro_steam_gate', 100, 176, 4, 28, ['comet_hydro_sensor', 'comet_steam_sensor']),
    mkDoor('comet_abyss_gate', 266, 414, 4, 24, ['comet_abyss_hydro_sensor']),
    mkCoreSealDoor('comet_core_seal_door', 948, 72, 4, 24),
    mkDoor('comet_canal_gate', 1192, 116, 4, 24, ['comet_canal_light_sensor']),
  ];

  const interactables = [
    mkInteract('ship', 82, 96, 30, '黄金乡号飞船'),
    mkInteract('comet_obs_stele', 144, 96, 24, '冰壳观测台终端'),
    mkInteract('comet_freq_stele', 418, 104, 24, '霜轨频率碑（✦-82）'),
    mkInteract('echo_core_console', 452, 104, 26, '恒星回响调谐核心'),
    mkInteract('comet_hollow_archive', 72, 204, 24, '寒核密室 · 碎空潮汐档案碑'),
    mkInteract('comet_deep_stele', 206, 304, 22, '寒渊三岔 · 莱拉勘探碑'),
    mkInteract('comet_core_stele', 936, 96, 24, '永夜暗面星象台 · 索伦暗面碑'),
    mkInteract('upgrade_resonant_nozzle', 976, 96, 24, '高频采样核心（永久强化）'),
    mkInteract('comet_canal_stele', 1026, 96, 22, '暗面星渠 · 索伦勘测碑'),
    mkInteract('comet_starchart_stele', 1166, 140, 22, '冰渠秘室 · 磷光星图碑'),
  ];

  return {
    planetId: 'comet',
    width: COMET_W,
    height: COMET_H,
    spawnX: 64,
    spawnY: 96,
    shipX: 82,
    shipY: 96,
    oxygenVents,
    thermalCrystals: [
      mkThermalCrystal('cm_tc_l3_shaft', 282, 438),
      mkThermalCrystal('cm_tc_l4_gallery', 236, 518),
      mkThermalCrystal('cm_tc_back_l3', 844, 250),
    ],
    interactables,
    sensors,
    doors,
    antigravityZones: mkShaftAntigravZones(856, 27, [
      [540, 150, -220, -62],
      [390, 142, -235, -58],
      [240, 142, -245, -56],
      [92, 140, -255, -54],
    ]),
    coreTransitZone: {
      bandTopY: 589,
      triggerY: 690,
      antipodeShiftX: COMET_W * 0.5,
      glowRGB: [110, 224, 255],
    },
    extras: {
      lastElapsedSec: 0,
      fissureMelted: false,
      sanctuaryUnlocked: false,
    },
  };
}

/**
 * Builds Ice Comet ("冰彗星 · 寒核裂隙", 1280 x 704, 0.35G) at t = 0s (aphelion, frozen sealed).
 * Front hemisphere [0, 560) x [0, 232] is 100% zero-displacement; five-layer abyss (L3 233..384, L4 385..588, L5 589..704)
 * connects through the 3-branch dark ice conduit puzzle and L5 ice-blue core to back continent "永夜暗面星象台",
 * resonant_nozzle Core Seal Vault, and drifting-beacon meltwater canal.
 */
export function buildComet(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
  const br = (d: readonly number[]) => fillRects(grid, d);
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeCometSurfaceY(w);

  // 1. Base icy-slate comet body
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) grid.set(x, y, B);
  }
  for (const [x0, x1] of [[4, 42], [516, 556], [660, 790], [1242, 1274]]) {
    for (let x = x0; x < x1; x++) if ((x & 3) !== 0) grid.set(x, surfaceY[x] - 1, I);
  }

  // 2. Landing Pad, 3. Core Skeleton, 4. Mid-Level Ice Channel & Floodgates, 5. North Fissure
  br([
    54, 96, 140, 6, R, 62, 95, 44, 1, W, 130, 72, 28, 3, R, 130, 75, 3, 21, R, 155, 75, 3, 21, R, 133, 75, 22, 21, E,
    192, 96, 200, 130, R, 198, 136, 148, 36, E, 198, 166, 46, 12, R, 244, 160, 5, 18, R, 240, 163, 4, 3, R,
    249, 172, 97, 6, R, 290, 157, 18, 4, R, 249, 163, 4, 3, R, 253, 167, 4, 5, R, 341, 163, 5, 3, R,
    264, 172, 5, 6, I, 271, 172, 5, 6, I, 278, 172, 5, 6, I,
    313, 172, 5, 6, I, 320, 172, 5, 6, I, 327, 172, 5, 6, I, 334, 172, 5, 6, I,
    244, 90, 28, 47, E, 232, 92, 12, 6, R, 272, 92, 12, 6, R, 244, 122, 6, 3, R, 244, 138, 6, 3, R, 244, 96, 28, 22, K,
  ]);
  for (let y = 88; y <= 95; y++) {
    const pad = Math.floor((95 - y) * 1.4);
    for (let x = 236 + pad; x <= 279 - pad; x++) if (grid.get(x, y) === E) grid.set(x, y, K);
  }

  // 6-11. West Stairway, Core Lava Sea, Steam Chimney, Sanctuary, Exit & Dark Cistern
  br([
    198, 166, 28, 38, E, 198, 180, 9, 3, R, 212, 192, 10, 3, R,
    198, 178, 184, 27, E, 198, 204, 61, 22, R, 259, 205, 123, 17, L, 192, 222, 196, 18, B,
    346, 104, 8, 74, R, 380, 104, 6, 118, R, 354, 104, 26, 101, E,
    330, 62, 156, 48, R, 336, 68, 146, 36, E, 354, 104, 26, 6, E, 316, 86, 14, 10, R, 322, 74, 8, 12, R,
    482, 80, 4, 24, E, 486, 72, 32, 32, E, 486, 104, 8, 8, R, 494, 101, 8, 10, R, 502, 98, 8, 12, R, 510, 96, 12, 12, R,
    52, 144, 146, 86, R, 104, 176, 90, 28, E, 174, 148, 20, 28, E, 194, 180, 4, 24, E, 195, 180, 2, 24, I,
    93, 148, 24, 23, E, 93, 157, 24, 14, S, 117, 148, 2, 23, G, 119, 148, 23, 23, E, 119, 157, 23, 14, Q,
  ]);
  for (let r = 0; r < 5; r++) {
    fr(119, 166 + r, 2 + r, 1, R);
    fr(140 - r, 166 + r, 2 + r, 1, R);
  }
  br([
    142, 148, 2, 23, G, 144, 148, 22, 23, E, 144, 159, 22, 12, Q, 166, 151, 8, 8, E,
    105, 171, 10, 5, I, 126, 171, 10, 5, I, 147, 171, 10, 5, I,
  ]);
  carveSensorBasin(grid, 144, 204, 27, 8, 4);
  carveGratedLavaPit(grid, 118, 204, 25, 3, 216, 10, 122, 134, false, 19);

  // 12. Front Deep Ice Abyss & 3-Branch Dark Ice Conduit Puzzle
  br([
    100, 176, 4, 28, E, 56, 176, 44, 28, E,
    216, 204, 25, 5, I, 212, 209, 4, 28, R, 241, 209, 4, 28, R,
    216, 209, 25, 63, E, 216, 236, 5, 2, R, 236, 256, 5, 2, R,
    164, 268, 138, 178, R, 216, 264, 25, 10, E, 170, 272, 129, 32, E, 170, 304, 10, 3, E,
    270, 304, 29, 134, E, 293, 332, 6, 2, R, 293, 364, 6, 2, R, 293, 396, 6, 2, R, 293, 422, 6, 2, R,
    208, 310, 62, 26, E, 170, 312, 35, 24, S, 205, 312, 3, 12, G, 205, 324, 3, 12, I,
    208, 342, 62, 26, E, 208, 342, 3, 26, I, 200, 342, 8, 26, E, 170, 342, 30, 12, E, 170, 354, 28, 14, L, 198, 354, 2, 14, R,
    208, 374, 62, 28, E, 170, 376, 35, 26, Q, 205, 376, 3, 14, G, 205, 390, 3, 12, I,
  ]);
  for (let gx = 213; gx <= 237; gx += 6) fr(gx, 402, 3, 8, E);
  br([180, 410, 119, 28, E, 266, 410, 4, 4, R]);
  carveSensorBasin(grid, 210, 434, 39, 8, 3);
  br([
    180, 438, 27, 102, E, 180, 460, 5, 2, R, 202, 482, 5, 2, R,
    180, 486, 89, 32, E, 222, 486, 3, 32, I, 252, 492, 12, 22, L, 250, 490, 2, 26, G,
    180, 540, 95, 42, E, 180, 582, 36, 6, R, 243, 582, 32, 6, R,
  ]);

  carveCoreAntechamber(grid, 216, 582, 27, 122, 198, 622, 63, 38, 642, 12, 30);

  // 13. Back Continent "永夜暗面星象台"
  carveAntipodalRisingShaft(
    grid, 856, 27, 94, 704, 6, 96, 621, 5, 608, 124, 34,
    [[840, 540, 59, 36, 562], [830, 398, 69, 36, 420, 20, 4], [840, 228, 59, 36, 250]]
  );
  br([832, 96, 24, 6, R, 828, 98, 4, 4, R, 883, 96, 130, 6, R, 883, 64, 140, 32, E]);
  carveCoreSealVault(grid, 948, 64, 53, 32, 72, 24, 964, 24, 80, 8);

  // 13.3 Drift Canal & Secret Star-Chart Vault
  br([
    1010, 96, 224, 6, R, 1036, 96, 168, 56, R, 1054, 96, 6, 10, E,
    1044, 106, 62, 16, E, 1044, 117, 25, 5, R, 1069, 119, 19, 3, R, 1088, 121, 18, 1, R,
    1044, 111, 25, 6, Q, 1069, 113, 19, 6, Q, 1088, 115, 18, 6, Q,
    1106, 108, 43, 33, E, 1106, 128, 43, 13, Q, 1149, 108, 2, 33, G,
    1151, 112, 41, 28, E, 1192, 116, 4, 24, E,
  ]);
  carveSlopedGallery(grid, 1196, 1234, 140, 96, 26, 5);
  fr(1192, 112, 4, 4, R);
  for (const [fx, fy, fw] of [[1044, 72, 24], [1096, 66, 28], [1150, 68, 28], [1204, 73, 24]]) {
    fr(fx, fy, fw, 3, R);
    fr(fx + 2, fy - 1, fw - 4, 1, I);
  }

  const meta = createCometMeta();
  syncAllDoorsToGrid(grid, meta.doors);
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) grid.step(0, 0.35);
  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
  return meta;
}

/**
 * Macroscopic Time-Slice Injection for Ice Comet.
 * - t < 65s: aphelion frozen state (THICK_ICE plug intact, reservoir dry).
 * - 65s <= t <= 125s: melts North Fissure THICK_ICE progressively by `p = clamp((t - 65) / 22, 0, 1)`
 *   and fills Mid-Level Meltwater Reservoir with corresponding WATER (keeping THIN_ICE plugs intact!).
 * - t > 125s: preserves melted breach & reservoir water so player is never soft-locked in late loop.
 */
export function injectCometTimeSlice(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  elapsedSec: number,
  fromElapsedSec = 0
): void {
  const clampedTarget = Math.max(0, Math.min(LOOP_DURATION_SECONDS, elapsedSec));
  const clampedFrom = Math.max(0, Math.min(clampedTarget, fromElapsedSec));

  if (clampedTarget < 65) {
    meta.extras.lastElapsedSec = clampedTarget;
    return;
  }

  // Melt progress from t=65s..87s (22s full melt window; stays 1.0 after t=87s including t>125s!)
  const prevP = Math.max(0, Math.min(1, (clampedFrom - 65) / 22));
  const nextP = Math.max(0, Math.min(1, (clampedTarget - 65) / 22));

  if (nextP > prevP + 0.001) {
    // 1. Strip exposed layers of THICK_ICE from Glacier Cap (y=88..95) & North Fissure Plug (y=96..117)
    // Melt inward from both top (y=88) and bottom (y=117) so by nextP >= 0.65 the entire shaft is wide open!
    const topStripY = Math.round(88 + nextP * 24);
    const botStripY = Math.round(118 - nextP * 14);
    let meltedCount = 0;

    for (let y = 88; y <= 117; y++) {
      const stripRow = nextP >= 0.65 || y <= topStripY || y >= botStripY;
      if (!stripRow) continue;
      for (let x = 236; x <= 279; x++) {
        if (grid.get(x, y) === Material.THICK_ICE) {
          grid.set(x, y, Material.EMPTY);
          meltedCount++;
        }
      }
    }

    // 2. Deposit corresponding meltwater cleanly into the Mid-Level Meltwater Reservoir (x = 249..345, y = 162..171)
    // Target ~860 water pixels at full melt (enough to forge full 123px basalt bridge + shallow boiling steam pool)
    const targetWater = Math.round(860 * nextP);
    const prevWater = Math.round(860 * prevP);
    const waterToAdd = Math.max(meltedCount > 0 ? Math.min(meltedCount, 860) : 0, targetWater - prevWater);

    let added = 0;
    for (let y = 171; y >= 161 && added < waterToAdd; y--) {
      for (let x = 249; x <= 345 && added < waterToAdd; x++) {
        if (grid.get(x, y) === Material.EMPTY) {
          grid.set(x, y, Material.WATER);
          added++;
        }
      }
    }

    if (nextP >= 0.65) {
      meta.extras.fissureMelted = true;
    }

    // Silent 14-tick settle at 0.35G so injected meltwater levels naturally inside the reservoir (< 8ms on 1280x704)
    grid.wakeRect(230, 84, 125, 100);
    for (let i = 0; i < 14; i++) {
      grid.step(0, 0.35);
    }
  }

  meta.extras.lastElapsedSec = clampedTarget;
}

function updateCometDynamic(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  animTick: number,
  _loopActive: boolean,
  loopElapsed: number
): void {
  meta.extras.lastElapsedSec = loopElapsed;

  // Track whether North Fissure THICK_ICE plug has melted open (sample center column)
  if ((animTick & 15) === 0 && !meta.extras.fissureMelted) {
    let thickLeft = 0;
    for (let y = 96; y <= 117; y++) {
      if (grid.get(258, y) === Material.THICK_ICE) thickLeft++;
    }
    if (thickLeft === 0) {
      meta.extras.fissureMelted = true;
    }
  }

  // Gentle west-to-east meltwater trickle in Back Continent Drift Canal (carries floating beacon smoothly to star-chart sump)
  if (animTick % 12 === 0) {
    if (grid.get(1046, 111) === Material.EMPTY && grid.get(1046, 108) === Material.EMPTY) {
      grid.set(1046, 108, Material.WATER);
    }
    if (grid.get(1144, 128) === Material.WATER && grid.get(1144, 139) === Material.WATER) {
      grid.set(1144, 139, Material.EMPTY);
    }
  }
}

const CM_OBS_CMDS = ['#3b4e6e', -5, -14, 10, 14, '#607ca6', -4, -16, 8, 2, '#0d2238', -3, -12, 6, 5];
const CM_ALTAR_CMDS = ['#475778', -12, -4, 24, 4, '#5e7399', -8, -13, 16, 9, '#8aa4cc', -9, -15, 18, 2, '#69e29c', -5, -10, 2, 2, '#f5b454', -1, -10, 2, 2, '#6ef2ff', 3, -10, 2, 2];
const CM_SLIT_CMDS = ['#7c96bd', 0, -1, 1, 3, 1, -2, 1, 1, 1, 2, 1, 1];
const CM_ASTRO_CMDS = ['#384c6e', -14, -26, 3, 26, 11, -26, 3, 26, '#5c7aa8', -15, -28, 30, 2, -13, -26, 1, 24, 12, -26, 1, 24];
const CM_STARMAP_DOTS = [-8, -3, 2, 2, 0, -5, 2, 2, 7, -2, 2, 2, -4, 2, 2, 2, 4, 3, 2, 2, 'rgba(126, 252, 255, 0.45)', -6, -3, 6, 1, 2, -4, 5, 1, -2, 2, 6, 1];

function renderCometProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  const obs = worldToScreen(144, 96);
  if (obs.visible) {
    const ox = Math.round(obs.sx), oy = Math.round(obs.sy);
    drawRects(ctx, ox, oy, CM_OBS_CMDS);
    ctx.fillStyle = (animTick & 20) < 12 ? '#7efcff' : '#42c4e8';
    ctx.fillRect(ox - 2, oy - 11, 4, 1);
    ctx.fillRect(ox - 1, oy - 9, 3, 1);
  }

  const beaconL = worldToScreen(236, 92);
  if (beaconL.visible) {
    const bx = Math.round(beaconL.sx), by = Math.round(beaconL.sy);
    const isHot = state.loopElapsed >= 65 && state.loopElapsed <= 125;
    ctx.fillStyle = '#485e82'; ctx.fillRect(bx - 2, by - 9, 4, 9);
    ctx.fillStyle = isHot ? ((animTick & 15) < 8 ? '#ffd86b' : '#ff9642') : '#66c8ff';
    ctx.fillRect(bx - 1, by - 11, 2, 2);
  }

  drawFreqStele(ctx, worldToScreen, animTick, 418, 104, 'rgba(110, 242, 255, 0.45)', 'rgba(70, 180, 255, 0)', '#4f6287', '#7e9ac7', '#d8ffff', '#6ef2ff', '#ffd87a', 'star');

  // Stellar Echo Resonance Core Console (452, 104)
  const core = worldToScreen(452, 104);
  if (core.visible) {
    const cx = Math.round(core.sx), cy = Math.round(core.sy);
    const haloR = 26 + Math.sin(animTick * 0.09) * 4;
    const halo = ctx.createRadialGradient(cx, cy - 14, 2, cx, cy - 14, haloR);
    halo.addColorStop(0, 'rgba(255, 224, 128, 0.48)');
    halo.addColorStop(0.5, 'rgba(110, 242, 255, 0.22)');
    halo.addColorStop(1, 'rgba(110, 242, 255, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(cx - haloR, cy - 14 - haloR, haloR * 2, haloR * 2);
    drawRects(ctx, cx, cy, CM_ALTAR_CMDS);
    const oy = cy - 22 + Math.round(Math.sin(animTick * 0.1) * 1.6);
    ctx.strokeStyle = 'rgba(110, 242, 255, 0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, oy, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffe58c'; ctx.fillRect(cx - 2, oy - 2, 4, 4);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(cx - 1, oy - 1, 2, 2);
  }

  const chimneyMark = worldToScreen(350, 152);
  if (chimneyMark.visible) {
    const mx = Math.round(chimneyMark.sx), my = Math.round(chimneyMark.sy);
    ctx.fillStyle = (animTick & 31) < 16 ? 'rgba(140, 245, 255, 0.72)' : 'rgba(110, 210, 240, 0.35)';
    for (let k = 0; k < 3; k++) {
      const yy = my - k * 12;
      ctx.fillRect(mx, yy, 1, 1);
      ctx.fillRect(mx - 1, yy + 1, 1, 1);
      ctx.fillRect(mx + 1, yy + 1, 1, 1);
    }
  }

  const exitDoor = meta.doors.find((d) => d.id === 'comet_sanctuary_exit');
  const gateP = worldToScreen(484, 78);
  if (exitDoor && gateP.visible) {
    ctx.fillStyle = exitDoor.open ? '#69e29c' : '#6ef2ff';
    ctx.fillRect(Math.round(gateP.sx) - 2, Math.round(gateP.sy) - 2, 4, 2);
  }

  drawHollowStele(ctx, worldToScreen, animTick, 72, 204, state.isStrongLit(72, 195), 'rgba(180,140,255,.48)', 'rgba(90,140,240,0)', '#4c527a', '#858ac2', '#e2caff');
  drawRectsAt(ctx, worldToScreen, 175, 155, CM_SLIT_CMDS);

  const astro = worldToScreen(916, 96);
  if (astro.visible) {
    const ax = Math.round(astro.sx), ay = Math.round(astro.sy);
    drawRects(ctx, ax, ay, CM_ASTRO_CMDS);
    const ry = ay - 35 + Math.round(Math.sin(animTick * 0.08) * 1.2);
    ctx.strokeStyle = 'rgba(126, 242, 255, 0.72)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(ax, ry, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = (animTick & 24) < 12 ? '#e4ffff' : '#74e8ff';
    ctx.fillRect(ax - 1, ry - 1, 2, 2);
  }

  drawCoreStele(ctx, worldToScreen, animTick, 936, 96, 'rgba(110, 236, 255, 0.44)', 'rgba(64, 168, 255, 0)', '#485c80', '#7ea0cf', '#e2ffff', '#6ef2ff', '#ffd87a', 'star');
  drawMiniStele(ctx, worldToScreen, animTick, 206, 304, '#3f5478', '#7395c7', '#a8f6ff', '#ffd87a');
  drawMiniStele(ctx, worldToScreen, animTick, 1026, 96, '#3f5478', '#7395c7', '#a8f6ff', '#ffd87a');
  drawMiniStele(ctx, worldToScreen, animTick, 1166, 140, '#3f5478', '#7395c7', '#a8f6ff', '#ffd87a', 'rgba(110, 242, 255, 0.38)', 'rgba(60, 160, 240, 0)');
  drawUpdraftRibbons(ctx, worldToScreen, animTick, 869, 390, 674, 112, 'rgba(110, 232, 255, 0.28)', 1.45);
  drawUpgradePedestal(ctx, worldToScreen, animTick, 976, 96, (state.upgradeMask & UPGRADE_BIT_NOZZLE) !== 0, 'resonant_nozzle');

  const intakeTrim = worldToScreen(1057, 96);
  if (intakeTrim.visible) {
    const ix = Math.round(intakeTrim.sx), iy = Math.round(intakeTrim.sy);
    ctx.fillStyle = '#7ea4d4'; ctx.fillRect(ix - 5, iy - 2, 2, 2); ctx.fillRect(ix + 4, iy - 2, 2, 2);
    ctx.fillStyle = (animTick & 31) < 16 ? '#7efcff' : '#4fa8d6'; ctx.fillRect(ix - 5, iy - 3, 2, 1); ctx.fillRect(ix + 4, iy - 3, 2, 1);
  }
  const starMap = worldToScreen(1127, 120);
  if (starMap.visible && state.isStrongLit(1127, 120)) {
    ctx.fillStyle = (animTick & 15) < 8 ? '#c4ffff' : '#6ef2ff';
    drawRects(ctx, Math.round(starMap.sx), Math.round(starMap.sy), CM_STARMAP_DOTS);
  }
}

export const COMET_DEF: PlanetDefinition = {
  id: 'comet',
  name: '冰彗星',
  shortName: '冰彗星',
  width: COMET_W,
  height: COMET_H,
  gravityScale: 0.35,
  mantleStartY: 233,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: COMET_THEME,
  build: buildComet,
  createMeta: createCometMeta,
  injectTimeSlice: injectCometTimeSlice,
  updateDynamic: updateCometDynamic,
  renderProps: renderCometProps,
};
