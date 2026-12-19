import { LOOP_DURATION_SECONDS, UPGRADE_BIT_THERMAL } from '../core/types';
import {
  applySurfaceZones,
  carveAntipodalRisingShaft,
  carveCoreAntechamber,
  carveCoreSealVault,
  carveGlassLavaVein,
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
  drawRelicPedestal,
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

const E = Material.EMPTY, B = Material.BEDROCK, R = Material.RUIN_STONE, O = Material.SOIL, W = Material.WOOD, S = Material.SAND, Q = Material.WATER, L = Material.LAVA, I = Material.THIN_ICE, G = Material.GLASS;

export const HOURGLASS_W = 1440;
export const HOURGLASS_H = 768;

export const HOURGLASS_THEME: PlanetRenderTheme = {
  skyTopRGB: [22, 16, 36],
  skyBotRGB: [88, 56, 38],
  skyDangerTopDeltaRGB: [64, 8, -14],
  skyDangerBotDeltaRGB: [98, 12, -22],
  caveWallRGB: [38, 28, 24],
  bedrockBackdropRGB: [28, 22, 22],
  horizonY: 94,
  starsMaxY: 90,
  starTintRGB: [25, 12, -10],
  deepStrata: {
    l3Y: 229,
    l4Y: 417,
    l5Y: 641,
    l3RGB: [24, 18, 16],
    l4RGB: [32, 20, 14],
    l4VeinRGB: [28, 17, 6],
    l5RGB: [52, 34, 16],
    coreRGB: [110, 76, 26],
  },
};

const HOURGLASS_SURFACE_ZONES: readonly SurfaceZone[] = [
  [50, 156, 12, 92],
  [160, 515, 14, 92],
  [530, 660, 14, 92],
  [880, 1115, 16, 92],
  [1185, 1260, 14, 92],
  [1364, 1412, 10, 92],
];

function computeHourglassSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 720-periodic wave keeps front hemisphere [0, 720) pixel-identical & wraps seamlessly at x = 720 and x = 1440 <-> 0
    const theta = (x / 720) * Math.PI * 2;
    const baseY = 92 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 2;
    sy[x] = Math.round(applySurfaceZones(x, baseY, HOURGLASS_SURFACE_ZONES));
  }
  return sy;
}

function createHourglassMeta(): PlanetInstanceMeta {
  const oxygenVents = [
    mkVent('vent_hg_lower', 245, 218, 24, '古代补氧晶簇 · 下殿', false),
    mkVent('vent_hg_mid', 228, 184, 24, '古代补氧晶簇 · 中殿'),
    mkVent('vent_hg_upper', 472, 126, 24, '古代补氧晶簇 · 上层回廊'),
    mkVent('vent_hg_secret', 568, 216, 22, '古代补氧晶簇 · 沙下秘室', false),
    mkVent('vent_hg_mantle', 200, 394, 24, '深地补氧晶簇 · 双楔暗窟'),
    mkVent('vent_hg_l4_abyss', 272, 580, 24, '深地补氧晶簇 · 高压晶窟'),
    mkVent('vent_hg_back_shaft', 930, 468, 24, '深地补氧晶簇 · 升井中段'),
    mkVent('vent_hg_back', 932, 92, 24, '古代补氧晶簇 · 钻探前哨'),
    mkVent('vent_hg_twins', 1100, 92, 24, '古代补氧晶簇 · 风蚀双塔'),
  ];

  const sensors = [
    mkSensor('hg_sand_scale', 250, 167, 40, 16, [S], 420, 360, '左秤压重感应皿', [[250, 174], [245, 174], [245, 128], [326, 128], [326, 125]], 244, 183, { latch: false }),
    mkSensor('hg_hydro_sensor', 514, 217, 27, 7, [Q], 80, 55, '沙下水感皿', [[541, 219], [553, 219], [553, 215]], 545, 215),
    mkSensor('hg_abyss_sand_sensor', 228, 381, 26, 13, [S], 200, 160, '双楔压重感应皿', [[254, 387], [262, 387], [262, 366], [292, 366], [292, 370]], 222, 386),
    mkSensor('hg_bridge_hydro_sensor', 1138, 158, 34, 8, [Q], 135, 95, '深谷水感皿', [[1171, 162], [1186, 162], [1186, 135], [1189, 135]], 1132, 165),
  ];

  const doors = [
    mkDoor('hg_vault_door_w', 244, 102, 4, 24, ['hg_sand_scale']),
    mkDoor('hg_vault_door_e', 325, 102, 4, 24, ['hg_sand_scale']),
    mkDoor('hg_hydro_gate', 552, 192, 4, 24, ['hg_hydro_sensor']),
    mkDoor('hg_abyss_gate', 290, 370, 4, 24, ['hg_abyss_sand_sensor']),
    mkDoor('hg_twin_bridge_gate', 1188, 136, 4, 24, ['hg_bridge_hydro_sensor']),
    mkCoreSealDoor('hg_core_seal_door', 996, 68, 4, 24),
    mkDoor('hg_cliff_gate', 1388, 68, 4, 24, [], 'AND', true),
  ];

  const interactables = [
    mkInteract('ship', 95, 92, 30, '黄金乡号飞船'),
    mkInteract('hg_obs_stele', 136, 92, 24, '沙漏星先民观测碑'),
    mkInteract('hg_guide_stele', 468, 216, 24, '导沙实验手记碑'),
    mkInteract('hg_freq_stele', 286, 126, 24, '流沙频率碑（◆-19）'),
    mkInteract('relic_sand_prism', 262, 126, 18, '时砂棱芯台座'),
    mkInteract('hg_tower_scroll', 604, 108, 24, '先民时间回溯残卷'),
    mkInteract('hg_hollow_seal', 588, 216, 24, '沙下秘室 · 碎空引力碑文'),
    mkInteract('hg_deep_stele', 214, 394, 22, '双楔暗窟 · 莱拉勘探碑'),
    mkInteract('hg_core_stele', 984, 92, 24, '钻探前哨 · 索伦钻心碑'),
    mkInteract('upgrade_thermal_coil', 1024, 92, 24, '地热快充线圈（永久强化）'),
    mkInteract('hg_twin_stele', 1080, 92, 24, '风蚀双塔 · 索伦勘测碑'),
  ];

  return {
    planetId: 'hourglass',
    width: HOURGLASS_W,
    height: HOURGLASS_H,
    spawnX: 76,
    spawnY: 92,
    shipX: 95,
    shipY: 92,
    oxygenVents,
    thermalCrystals: [
      mkThermalCrystal('hg_tc_l3_shelf', 284, 326),
      mkThermalCrystal('hg_tc_l4_gallery', 236, 518),
      mkThermalCrystal('hg_tc_back_l3', 934, 318),
    ],
    interactables,
    sensors,
    doors,
    antigravityZones: mkShaftAntigravZones(946, 25, [
      [580, 174, -310, -58],
      [420, 152, -350, -52],
      [260, 152, -390, -50],
      [88, 164, -425, -48],
    ]),
    coreTransitZone: {
      bandTopY: 641,
      triggerY: 754,
      antipodeShiftX: HOURGLASS_W * 0.5,
      glowRGB: [248, 206, 94],
    },
    extras: {
      sandfallX: 348,
      sandfallY: 92,
      lastElapsedSec: 0,
      sandSurge: false,
    },
  };
}

/**
 * Builds Hourglass Planet ("沙漏星 · 流沙神殿", 720 x 240) at t = 0s.
 * All passages strictly obey >=20px headroom, >=18px vertical shaft, and >=24px sloped shaft clearance.
 */
export function buildHourglass(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
  const br = (d: readonly number[]) => fillRects(grid, d);
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeHourglassSurfaceY(w);

  // 1. Base desert sandstone strata (SOIL + deep BEDROCK)
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) grid.set(x, y, y >= 224 ? B : O);
  }

  for (const [x0, x1] of [[0, 54], [668, 692], [736, 872], [1246, 1344], [1408, w]]) {
    for (let x = x0; x < x1; x++) {
      const sy = surfaceY[x];
      for (let dy = -3; dy < 0; dy++) grid.set(x, sy + dy, S);
    }
  }

  br([
    // 2. Landing Pad, 3. Temple Shell, 4. Lower Hall, 4.5 Sub-Temple Hydro Vault
    64, 92, 86, 6, R, 72, 91, 46, 1, W, 59, 94, 5, 4, R, 150, 94, 5, 4, R,
    198, 94, 306, 134, R, 204, 188, 292, 36, E,
    228, 218, 36, 6, R, 224, 221, 4, 3, R, 264, 221, 4, 3, R,
    430, 216, 66, 8, R, 426, 219, 4, 5, R, 422, 221, 4, 3, R, 418, 223, 4, 1, R,
    500, 160, 108, 68, R, 500, 163, 52, 53, E, 496, 192, 4, 24, E, 497, 192, 2, 24, I,
  ]);
  carveSensorBasin(grid, 514, 216, 27, 8, 4);
  br([
    552, 192, 4, 24, E, 556, 185, 49, 31, E,
    // 5. Level 2 — Mid Hall
    213, 132, 283, 52, E, 216, 184, 146, 4, R, 395, 184, 101, 4, R, 362, 184, 33, 4, E,
    247, 166, 3, 18, R, 290, 167, 4, 17, R, 242, 174, 5, 10, R, 238, 179, 4, 5, R,
  ]);
  for (let x = 292; x <= 337; x++) fr(x, Math.round(170 - ((x - 292) / 45) * 5), 1, 3, R);
  for (let row = 0; row <= 9; row++) {
    const wy = 156 + row;
    for (let wx = Math.max(338, 345 - row); wx <= Math.min(356, 345 + row + 1); wx++) grid.set(wx, wy, R);
  }

  // 6. Level 1 — Upper Hall & High East Observation Balcony
  br([
    244, 98, 85, 28, E, 240, 94, 92, 4, R, 240, 126, 92, 6, R, 244, 98, 4, 4, R, 325, 98, 4, 4, R,
    329, 98, 167, 28, E, 329, 94, 175, 4, R, 329, 126, 16, 6, R, 353, 129, 144, 3, E,
    353, 126, 53, 3, R, 406, 126, 49, 6, E, 455, 126, 45, 3, R,
    346, 86, 6, 46, E, 341, 88, 5, 6, R, 352, 88, 5, 6, R,
  ]);

  // 7. West Early Sloped Entrance Shaft
  for (let sy = 88; sy < 224; sy++) {
    const leftX = 166 + Math.floor(Math.max(0, sy - 92) * 0.24);
    for (let x = leftX; x <= leftX + 30; x++) grid.set(x, sy, E);
  }
  br([
    194, 98, 50, 28, E, 202, 126, 42, 6, R, 196, 148, 32, 36, E, 196, 192, 28, 32, E,
    169, 110, 9, 2, R, 175, 132, 9, 2, R, 180, 154, 9, 2, R, 186, 176, 9, 2, R, 191, 198, 9, 2, R,
    // 8. Reverse Funnel Tower
    552, 62, 84, 52, R, 558, 72, 72, 36, E, 576, 56, 43, 18, E, 570, 56, 6, 8, R, 619, 56, 6, 8, R,
    608, 94, 11, 3, R, 608, 78, 11, 3, R, 619, 64, 17, 3, R, 636, 78, 10, 3, R, 542, 78, 10, 3, R,
  ]);
  carveSlopedGallery(grid, 492, 562, 126, 108, 24, 5, 4);

  // 8.5 Mid-Hall East Peephole & Periscope Dark Chamber
  br([
    496, 130, 64, 33, R, 500, 133, 56, 25, E, 496, 146, 4, 7, E, 506, 158, 24, 5, G,
    528, 133, 2, 18, G, 528, 156, 2, 2, G, 530, 137, 26, 14, Q, 530, 151, 8, 5, I,
    530, 156, 8, 7, E, 538, 151, 7, 12, G, 545, 151, 11, 12, R, 468, 158, 28, 4, R, 459, 171, 8, 2, R,
  ]);

  // Giant golden sand dune burying the Reverse Funnel Tower at t = 0s
  for (let x = 532; x <= 658; x++) {
    const dist = Math.abs(x - 595) / 63;
    const peakY = Math.round(44 + dist * dist * 48);
    for (let y = peakY; y < 92; y++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }
  for (let y = 56; y < 86; y++) {
    for (let x = 576; x <= 618; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  // 9. High-Gravity 46px Wind-Eroded Cliffs & 10. Front Deep Mantle Entrance
  br([
    696, 46, 10, 52, R, 693, 44, 16, 6, R, 1386, 46, 10, 52, R, 1383, 44, 16, 6, R,
    1386, 68, 10, 24, E, 1382, 92, 18, 6, R,
    210, 218, 26, 6, E, 239, 218, 29, 8, R, 236, 221, 3, 5, R, 268, 224, 16, 2, R,
    210, 224, 26, 24, E, 236, 226, 46, 22, E, 208, 248, 47, 5, R, 253, 246, 2, 2, R, 210, 236, 6, 2, R,
  ]);
  for (let y = 224; y <= 247; y++) {
    for (let x = 210; x <= 235; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }
  for (let x = 236; x <= 252; x++) {
    for (let y = 226 + (x - 235); y <= 247; y++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  // 10.1 L3 Twin-Wedge Sandfall Maze
  br([
    255, 248, 27, 40, E, 276, 264, 6, 2, R, 255, 276, 6, 2, R,
    188, 286, 108, 114, R, 192, 288, 98, 106, E, 255, 284, 27, 8, E, 245, 286, 3, 5, E,
    192, 328, 12, 2, R, 192, 350, 12, 2, R, 192, 372, 12, 2, R, 278, 326, 12, 2, R,
  ]);
  for (let r = 0; r <= 8; r++) {
    for (let wx = Math.max(238, 244 - r); wx <= Math.min(255, 244 + r + 1); wx++) grid.set(wx, 312 + r, R);
  }
  fr(259, 323, 7, 2, R);
  for (let r = 0; r <= 8; r++) {
    for (let wx = Math.max(248, 254 - r); wx <= Math.min(267, 254 + r + 1); wx++) grid.set(wx, 342 + r, R);
  }
  for (let i = 0; i < 8; i++) fr(268 + i, 351 + i, 1, 2, R);
  br([
    225, 380, 3, 14, R, 222, 386, 3, 8, R, 219, 390, 3, 4, R,
    254, 381, 3, 13, R, 257, 387, 3, 7, R, 260, 391, 3, 3, R, 290, 370, 4, 24, E,
  ]);
  for (let x = 266; x <= 289; x++) {
    const topY = Math.max(375, 393 - Math.round(((x - 265) / 24) * 18));
    for (let y = topY; y <= 393; y++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  // 10.2 L4 Phase-Transition Gallery & 10.3 Lower O2 Sanctuary
  br([
    294, 370, 27, 98, E, 314, 408, 7, 2, R, 294, 434, 7, 2, R, 314, 456, 7, 2, R,
    212, 468, 109, 50, E, 212, 518, 109, 8, R,
  ]);
  carveGlassLavaVein(grid, 224, 462, 52, 3, 'B', 3);
  carveGlassLavaVein(grid, 216, 520, 30, 4, 'T', 2);
  br([
    285, 488, 3, 30, I, 254, 518, 27, 62, E, 254, 536, 6, 2, R, 275, 556, 6, 2, R,
    212, 548, 81, 32, E, 253, 580, 40, 6, R, 212, 580, 12, 6, R,
  ]);

  carveCoreAntechamber(grid, 224, 580, 29, 188, 208, 636, 61, 42, 658, 8, 34, true);

  // 11. Back Continent "风蚀钻探前哨"
  carveAntipodalRisingShaft(
    grid, 944, 29, 92, 768, 4, 100, 708, 6, 688, 140, 34,
    [[930, 592, 57, 36, 614], [920, 446, 67, 38, 468, 20, 4], [930, 296, 57, 38, 318], [930, 176, 57, 34, 198]],
    true, 115
  );
  br([
    944, 92, 29, 3, I, 910, 92, 34, 6, R, 906, 94, 4, 4, R, 973, 92, 92, 6, R, 973, 64, 94, 28, E,
  ]);
  carveCoreSealVault(grid, 996, 60, 53, 32, 68, 24, 1012, 25, 76, 9, 44);

  // 11.3 Puzzle #2: Wind-Eroded Twin Towers & Rift Chasm
  br([
    980, 70, 12, 2, R,
    1064, 68, 52, 24, E, 1064, 92, 52, 6, R, 1066, 52, 51, 4, R, 1068, 56, 4, 12, R, 1112, 56, 4, 12, R,
    1112, 92, 129, 80, R, 1116, 80, 70, 86, E,
    1116, 110, 10, 2, R, 1116, 132, 10, 2, R, 1116, 154, 10, 2, R,
    1144, 110, 42, 4, R, 1144, 114, 3, 26, G, 1147, 114, 37, 22, Q, 1184, 114, 2, 26, R,
    1147, 136, 14, 4, I, 1161, 136, 23, 4, G,
    1136, 162, 2, 4, R, 1172, 162, 3, 4, R, 1175, 162, 11, 4, L,
    1186, 46, 54, 114, R, 1183, 44, 58, 5, R, 1186, 136, 6, 24, E, 1192, 68, 44, 92, E, 1236, 68, 5, 24, E,
    1225, 146, 11, 2, R, 1192, 130, 11, 2, R, 1225, 116, 11, 2, R, 1192, 98, 11, 2, R, 1224, 92, 12, 2, R, 1236, 92, 10, 4, R,
  ]);

  const meta = createHourglassMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  grid.wakeAllChunks();
  for (let i = 0; i < 26; i++) grid.step(0, 1.38);

  for (let y = 54; y < 80; y++) {
    for (let x = 576; x <= 618; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
  return meta;
}

/**
 * Macroscopic Time-Slice Injection for Hourglass Planet.
 * Instantly fast-forwards sandfall accumulation & Reverse Funnel Tower drainage to match `elapsedSec` (0..180s),
 * then settles for 20 ticks so angle-of-repose slopes look 100% natural on landing!
 */
export function injectHourglassTimeSlice(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  elapsedSec: number,
  fromElapsedSec = 0
): void {
  const clampedTarget = Math.max(0, Math.min(LOOP_DURATION_SECONDS, elapsedSec));
  const clampedFrom = Math.max(0, Math.min(clampedTarget, fromElapsedSec));
  const deltaSec = clampedTarget - clampedFrom;

  if (deltaSec <= 0.1) {
    evaluateMechanisms(grid, meta.sensors, meta.doors, false);
    return;
  }

  // Helper to deposit N sand grains layer-by-layer from bottom up within a bounded region
  const depositRegionSand = (
    x0: number,
    x1: number,
    yTop: number,
    yBot: number,
    budget: number,
    peakX: number
  ): number => {
    let placed = 0;
    const width = Math.max(1, x1 - x0 + 1);
    for (let y = yBot; y >= yTop && placed < budget; y--) {
      // Narrower near the top to create a natural pyramidal sand heap before settling
      const heightRatio = (yBot - y) / Math.max(1, yBot - yTop);
      const halfSpan = Math.max(4, Math.round((width * 0.52) * (1 - heightRatio * 0.45)));
      const rx0 = Math.max(x0, peakX - halfSpan);
      const rx1 = Math.min(x1, peakX + halfSpan);
      for (let x = rx0; x <= rx1 && placed < budget; x++) {
        if (grid.get(x, y) === Material.EMPTY) {
          grid.set(x, y, Material.SAND);
          placed++;
        }
      }
    }
    return placed;
  };

  // Total macroscopic sandfall injected during [clampedFrom, clampedTarget] (~28 grains/sec)
  // Scale modestly for wide temple rooms so Early (0..55s), Mid (55..115s), Late (115..180s) hit exact milestones!
  const prevTotal = Math.floor(clampedFrom * 28);
  const nextTotal = Math.floor(clampedTarget * 28);

  // 1. Lower Hall filling (two-phase curve: stays cleanly passable throughout Early Window 0..48s,
  // then surges rapidly during 48..75s to bury lower entrance right on Mid Window 0:55 schedule!)
  const calcLowerSand = (t: number): number => {
    if (t <= 48) return Math.floor(t * 14); // <= 672 grains across 0..48s (ample >=22px headroom & <1 gun tank)
    return Math.min(2800, 672 + Math.floor((t - 48) * 78));
  };
  const lowerPrev = calcLowerSand(clampedFrom);
  const lowerNext = calcLowerSand(clampedTarget);
  const lowerDelta = Math.max(0, lowerNext - lowerPrev);
  if (lowerDelta > 0) {
    // Keep early-window sand spread gently under the central chute (y >= 196 until Mid Window)
    let rem = lowerDelta;
    const yCeiling = clampedTarget < 48 ? 200 : 189;
    rem -= depositRegionSand(274, 416, yCeiling, 223, Math.min(rem, 1900), 374);
    // Spread across lower hall west entrance once Early Window passes (> 50s)
    if (rem > 0 && clampedTarget >= 52) {
      depositRegionSand(204, 275, 194, 223, rem, 222);
    }
  }

  // 2. Mid Hall Left Sensor Dish (25% natural split — never auto-opens door without player help, max ~310 < 420!)
  const leftPrev = Math.min(310, Math.floor(prevTotal * 0.085));
  const leftNext = Math.min(310, Math.floor(nextTotal * 0.085));
  const leftDelta = Math.max(0, leftNext - leftPrev);
  if (leftDelta > 0) {
    depositRegionSand(250, 289, 169, 182, leftDelta, 274);
  }

  // 3. Mid Hall Right Wing Natural Climbable Sand Ramp (grows dramatically in Mid Window 55..115s!)
  // Forms a climbable slope peaking inside the widened opening (x=406..454) while keeping >=20px headroom under both balcony lips!
  if (clampedTarget > 40) {
    const rampPrevP = Math.max(0, Math.min(1, (clampedFrom - 40) / 55));
    const rampNextP = Math.max(0, Math.min(1, (clampedTarget - 40) / 55));
    if (rampNextP > rampPrevP) {
      const targetCrestY = Math.round(183 - rampNextP * 57); // reaches y=126..128 by t=95s (flush with y=126 balcony!)
      for (let x = 368; x <= 492; x++) {
        // Centered at x=430 inside the open shaft x=406..454; stays >=20px below balcony underside (y=128) outside opening!
        const distFromPeak = Math.abs(x - 430);
        const slopeDrop = Math.floor(distFromPeak * 0.96);
        let colTopY = Math.min(184, targetCrestY + slopeDrop);
        if (x <= 405 || x >= 455) {
          colTopY = Math.max(colTopY, 149);
        }
        for (let y = colTopY; y <= 183; y++) {
          if (grid.get(x, y) === Material.EMPTY) {
            grid.set(x, y, Material.SAND);
          }
        }
      }
    }
  }

  // 4. Reverse Funnel Tower Surface Dune Drainage (drains cleanly from t = 80s..115s, wide open in Late Window!)
  if (clampedTarget >= 80) {
    const drain = Math.max(0, Math.min(1, (clampedTarget - 80) / 35));
    const clearUntilY = Math.round(44 + drain * 50); // reaches y = 94 at drain = 1 (clears entire burying dune + tower throat!)
    for (let y = 40; y <= clearUntilY; y++) {
      for (let x = 530; x <= 660; x++) {
        if (grid.get(x, y) === Material.SAND) {
          grid.set(x, y, Material.EMPTY);
        }
      }
    }
    // Also ensure tower interior & sloped shortcut gallery stay clear of any sand that fell down the throat
    if (drain >= 0.85) {
      for (let y = 54; y <= 107; y++) {
        for (let x = 556; x <= 630; x++) {
          if (grid.get(x, y) === Material.SAND) {
            grid.set(x, y, Material.EMPTY);
          }
        }
      }
      for (let x = 490; x <= 562; x++) {
        const t = (x - 492) / 70;
        const floorY = Math.round(126 - Math.max(0, Math.min(1, t)) * 18);
        for (let y = floorY - 24; y < floorY; y++) {
          if (grid.get(x, y) === Material.SAND) {
            grid.set(x, y, Material.EMPTY);
          }
        }
      }
    }
  }

  meta.extras.lastElapsedSec = clampedTarget;

  // Silent 12-tick physical settle at 1.38G so all injected sand slopes reach natural repose angle (< 10ms on 1440x480!)
  for (let i = 0; i < 12; i++) {
    grid.step(0, 1.38);
  }

  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
}

function updateHourglassDynamic(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  animTick: number,
  loopActive: boolean,
  loopElapsed: number
): void {
  if (!loopActive) return;

  // Main Sandfall Fissure (~28 grains/sec normal; surges >=2x once sand_prism is extracted!)
  const fx = (meta.extras.sandfallX as number) ?? 348;
  const fy = (meta.extras.sandfallY as number) ?? 92;
  const surge = meta.extras.sandSurge === true;
  if (surge || (animTick & 1) === 0) {
    const jitter = ((animTick >> (surge ? 0 : 1)) % 3) - 1;
    const sx = fx + jitter;
    if (grid.get(sx, fy) === Material.EMPTY) {
      grid.set(sx, fy, Material.SAND);
    } else if (grid.get(fx, fy + 1) === Material.EMPTY) {
      grid.set(fx, fy + 1, Material.SAND);
    }
    if (surge && (animTick & 1) === 0) {
      const sx2 = fx + (jitter === 0 ? 1 : -jitter);
      if (grid.get(sx2, fy + 1) === Material.EMPTY) grid.set(sx2, fy + 1, Material.SAND);
    }
  }

  // Live Reverse Funnel Tower Dune Drainage once t >= 80s (visibly sinks the giant eastern sand dune!)
  if (loopElapsed >= 80 && (animTick & 1) === 0) {
    let drained = 0;
    for (let y = 42; y <= 94 && drained < 4; y++) {
      for (let offset = 0; offset <= 64 && drained < 4; offset++) {
        const x1 = 595 + offset;
        if (x1 <= 658 && grid.get(x1, y) === Material.SAND) {
          grid.set(x1, y, Material.EMPTY);
          drained++;
        }
        if (offset > 0 && drained < 4) {
          const x2 = 595 - offset;
          if (x2 >= 532 && grid.get(x2, y) === Material.SAND) {
            grid.set(x2, y, Material.EMPTY);
            drained++;
          }
        }
      }
    }
  }

  // L3 Twin-Wedge High-Pressure Sand Fissure (246, 290): bounded so it never floods chamber
  if (
    animTick % 3 === 0 &&
    grid.get(246, 290) === Material.EMPTY &&
    (grid.get(278, 375) === Material.EMPTY || grid.get(240, 380) === Material.EMPTY)
  ) {
    grid.set(246, 290, Material.SAND);
  }

  // L4 gallery geothermal vapor & Back Antipodal Rising Well segmented steam updrafts (x = 956..960)
  if ((animTick & 1) === 0) {
    const off = (animTick >> 1) % 5;
    const sx = 956 + off;
    const sx2 = 960 - off;
    if (grid.get(sx, 588) === Material.EMPTY) grid.set(sx, 588, Material.STEAM, undefined, 118);
    if (grid.get(sx2, 456) === Material.EMPTY) grid.set(sx2, 456, Material.STEAM, undefined, 118);
    if (grid.get(sx, 304) === Material.EMPTY) grid.set(sx, 304, Material.STEAM, undefined, 118);
    if (grid.get(sx2, 188) === Material.EMPTY) grid.set(sx2, 188, Material.STEAM, undefined, 112);
  }
  if ((animTick & 3) === 0) {
    if (grid.get(228, 514) === Material.EMPTY) {
      grid.set(228, 514, Material.STEAM, undefined, 68);
    }
    // Back Twin Towers cistern soft replenish once ice plug (1154, 138) is melted -> 0% softlock!
    if (
      grid.get(1154, 138) !== Material.THIN_ICE &&
      grid.get(1166, 120) === Material.EMPTY &&
      grid.get(1154, 154) === Material.EMPTY
    ) {
      grid.set(1166, 120, Material.WATER);
    }
  }

  meta.extras.lastElapsedSec = loopElapsed;
}

const HG_OBS_CMDS = ['#6c5a4c', -5, -15, 10, 15, '#9c8369', -4, -17, 8, 2, '#ffd87a', -2, -13, 5, 1, -1, -11, 3, 1, 0, -10, 1, 2, -1, -8, 3, 1, -2, -6, 5, 1];
const HG_WEDGE_CMDS = ['rgba(255, 224, 138, 0.72)', -4, 0, 2, 1, -6, 1, 2, 1];
const HG_DW_CMDS = ['rgba(255, 224, 138, 0.72)', -3, 0, 2, 1, -5, 1, 2, 1];
const HG_PEEP_CMDS = ['#9c8369', 0, -1, 1, 3, -1, -2, 1, 1, -1, 2, 1, 1];
const HG_RIG_CMDS = ['#5c4d44', -18, -18, 2, 18, 16, -18, 2, 18, '#8b735c', -19, -20, 38, 2, -14, -18, 2, 3, 12, -18, 2, 3];

function renderHourglassProps(
  ctx: CanvasRenderingContext2D,
  _meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  drawRectsAt(ctx, worldToScreen, 136, 92, HG_OBS_CMDS);
  drawMiniStele(ctx, worldToScreen, animTick, 468, 216, '#5c5268', null, '#7efcff');
  drawFreqStele(ctx, worldToScreen, animTick, 286, 126, 'rgba(255, 216, 108, 0.45)', 'rgba(245, 168, 60, 0)', '#68597a', '#9b87b2', '#ffe894', '#f5b454', '#7efcff', 'dia');
  drawRelicPedestal(ctx, worldToScreen, animTick, 262, 126, (state.relicMask & 2) !== 0, '#fff4b8', '#f5b454', 'rgba(255,214,102,.48)', 'rgba(245,168,60,0)');

  const scroll = worldToScreen(604, 108);
  if (scroll.visible) {
    const sx = Math.round(scroll.sx), sy = Math.round(scroll.sy);
    ctx.fillStyle = '#5a4e68'; ctx.fillRect(sx - 5, sy - 8, 10, 8);
    ctx.fillStyle = '#e8d09e'; ctx.fillRect(sx - 4, sy - 11, 8, 3);
    ctx.fillStyle = (animTick & 24) < 12 ? '#8efcff' : '#ffd87a';
    ctx.fillRect(sx - 2, sy - 10, 4, 1);
  }

  drawRectsAt(ctx, worldToScreen, 346, 158, HG_WEDGE_CMDS);

  const spire = worldToScreen(595, 60);
  if (spire.visible) {
    const bx = Math.round(spire.sx), by = Math.round(spire.sy);
    ctx.fillStyle = state.loopElapsed >= 112 ? ((animTick & 15) < 8 ? '#7efcff' : '#ffd87a') : 'rgba(245, 180, 84, 0.35)';
    ctx.fillRect(bx - 18, by - 4, 2, 2);
    ctx.fillRect(bx + 17, by - 4, 2, 2);
  }

  drawHollowStele(ctx, worldToScreen, animTick, 588, 216, state.isStrongLit(588, 207), 'rgba(180,140,255,.46)', 'rgba(130,86,210,0)', '#5c4e72', '#927fb0', '#e4ccff');
  drawRectsAt(ctx, worldToScreen, 495, 149, HG_PEEP_CMDS);

  const rig = worldToScreen(958, 92);
  if (rig.visible) {
    const rx = Math.round(rig.sx), ry = Math.round(rig.sy);
    drawRects(ctx, rx, ry, HG_RIG_CMDS);
    ctx.fillStyle = (animTick & 31) < 16 ? '#ffd87a' : '#d68f3c';
    ctx.fillRect(rx - 1, ry - 22, 2, 2);
  }

  drawCoreStele(ctx, worldToScreen, animTick, 984, 92, 'rgba(255, 214, 108, 0.4)', 'rgba(245, 168, 60, 0)', '#625470', '#9b86ad', '#fff0a6', '#f5b454', '#7efcff', 'star');
  drawMiniStele(ctx, worldToScreen, animTick, 214, 394, '#5c4e68', '#927da6', '#ffe288', '#7efcff');
  drawRectsAt(ctx, worldToScreen, 244, 314, HG_DW_CMDS);
  drawRectsAt(ctx, worldToScreen, 254, 344, HG_DW_CMDS);
  drawUpdraftRibbons(ctx, worldToScreen, animTick, 958, 420, 736, 112, 'rgba(255, 218, 120, 0.28)', 1.5);
  drawUpgradePedestal(ctx, worldToScreen, animTick, 1024, 92, (state.upgradeMask & UPGRADE_BIT_THERMAL) !== 0, 'thermal_coil');
  drawMiniStele(ctx, worldToScreen, animTick, 1080, 92, '#6c584a', '#9c826b', '#7efcff', '#ffd87a');

  const twWest = worldToScreen(1091, 52);
  if (twWest.visible) {
    const tx = Math.round(twWest.sx), ty = Math.round(twWest.sy);
    ctx.fillStyle = '#8b735c'; ctx.fillRect(tx - 1, ty - 6, 2, 6);
    ctx.fillStyle = (animTick & 31) < 16 ? '#ffd87a' : '#d68f3c'; ctx.fillRect(tx - 1, ty - 8, 2, 2);
  }
  const twEast = worldToScreen(1212, 44);
  if (twEast.visible) {
    const tx = Math.round(twEast.sx), ty = Math.round(twEast.sy);
    ctx.fillStyle = '#8b735c'; ctx.fillRect(tx - 1, ty - 7, 2, 7);
    ctx.fillStyle = (animTick & 15) < 8 ? '#7efcff' : '#ffd87a'; ctx.fillRect(tx - 1, ty - 9, 2, 2);
  }
}

export const HOURGLASS_DEF: PlanetDefinition = {
  id: 'hourglass',
  name: '沙漏星',
  shortName: '沙漏星',
  width: HOURGLASS_W,
  height: HOURGLASS_H,
  gravityScale: 1.38,
  mantleStartY: 229,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: HOURGLASS_THEME,
  build: buildHourglass,
  createMeta: createHourglassMeta,
  injectTimeSlice: injectHourglassTimeSlice,
  updateDynamic: updateHourglassDynamic,
  renderProps: renderHourglassProps,
};
