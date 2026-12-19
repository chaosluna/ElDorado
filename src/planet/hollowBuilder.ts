import { LOOP_DURATION_SECONDS, TIMELINE_WINDOWS } from '../core/types';
import {
  applySurfaceZones,
  carveAntipodalRisingShaft,
  carveCoreAntechamber,
  carveCoreSealVault,
  carveGlassLavaVein,
  carveGratedLavaPit,
  carveParabolicSandMound,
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
  drawMiniStele,
  drawRadialGlow,
  drawRects,
  drawRectsAt,
  drawRelicPedestal,
  drawUpdraftRibbons,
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

const E = Material.EMPTY, B = Material.BEDROCK, R = Material.RUIN_STONE, W = Material.WOOD, S = Material.SAND, Q = Material.WATER, L = Material.LAVA, I = Material.THIN_ICE, G = Material.GLASS, D = Material.BASALT, C = Material.CRUMBLING_STONE;

export const HOLLOW_W = 1280;
export const HOLLOW_H = 704;

export const HOLLOW_THEME: PlanetRenderTheme = {
  skyTopRGB: [8, 5, 22],
  skyBotRGB: [30, 16, 52],
  skyDangerTopDeltaRGB: [48, 8, 12],
  skyDangerBotDeltaRGB: [110, 18, -6],
  caveWallRGB: [22, 14, 34],
  bedrockBackdropRGB: [16, 10, 26],
  horizonY: 98,
  starsMaxY: 96,
  starTintRGB: [18, -6, 36],
  deepStrata: {
    l3Y: 239,
    l4Y: 385,
    l5Y: 589,
    l3RGB: [18, 12, 28],
    l4RGB: [24, 12, 36],
    l4VeinRGB: [36, 16, 48],
    l5RGB: [44, 22, 68],
    coreRGB: [132, 82, 206],
  },
};

const HOLLOW_SURFACE_ZONES: readonly SurfaceZone[] = [
  [20, 192, 12, 96],
  [448, 596, 12, 96],
  [796, 1224, 16, 96],
];

function computeHollowSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 640-periodic base wave guarantees 0px shift on front [0, 640) & seamless wrap at x = 640 and x = 1280 <-> 0
    const theta = (x / 640) * Math.PI * 2;
    const baseY = 96 + Math.sin(theta * 3) * 2.5 + Math.cos(theta * 2) * 1.5;
    sy[x] = Math.round(applySurfaceZones(x, baseY, HOLLOW_SURFACE_ZONES));
  }
  return sy;
}

function createHollowMeta(): PlanetInstanceMeta {
  const oxygenVents = [
    mkVent('vent_hollow_pier', 275, 96, 24, '古代补氧晶簇 · 西中桥墩'),
    mkVent('vent_hollow_obs', 478, 96, 24, '古代补氧晶簇 · 熔核天文台'),
    mkVent('vent_hollow_sanctum', 256, 178, 24, '古代补氧晶簇 · 奇点圣殿西台', false),
    mkVent('vent_hollow_mantle', 208, 308, 24, '深地补氧晶簇 · 环奇点深环'),
    mkVent('vent_hollow_l4_abyss', 248, 584, 24, '深地补氧晶簇 · 暗紫深窟'),
    mkVent('vent_hollow_back_shaft', 822, 420, 24, '深地补氧晶簇 · 残桥升井中段'),
    mkVent('vent_hollow_back', 884, 96, 24, '古代补氧晶簇 · 外环残桥废墟'),
    mkVent('vent_hollow_station', 1028, 146, 24, '古代补氧晶簇 · 蓄能站秘室'),
  ];

  const sensors = [
    mkSensor('hollow_steam_sensor', 518, 122, 28, 13, [Material.STEAM], 16, 8, '暗腔汽压皿', [[518, 128], [462, 128], [462, 118]], 515, 135),
    mkSensor('hollow_back_steam_a', 1084, 123, 20, 19, [Material.STEAM], 14, 8, '双联汽压皿 · 甲', [[1084, 132], [1042, 132], [1042, 122]], 1080, 141),
    mkSensor('hollow_back_steam_b', 1108, 123, 27, 19, [Material.STEAM], 14, 8, '双联汽压皿 · 乙', [[1121, 141], [1121, 148], [1042, 148], [1042, 145]], 1136, 141),
  ];

  const doors = [
    mkDoor('hollow_shortcut_gate', 460, 106, 4, 24, ['hollow_steam_sensor'], 'OR'),
    mkCoreSealDoor('hollow_core_seal_door', 934, 72, 4, 24),
    mkDoor('hollow_back_shortcut_gate', 1040, 122, 4, 24, ['hollow_back_steam_a', 'hollow_back_steam_b'], 'AND'),
  ];

  const interactables = [
    mkInteract('ship', 76, 96, 30, '黄金乡号飞船'),
    mkInteract('hollow_surface_stele', 126, 96, 24, '熔核悬桥观测碑'),
    mkInteract('hollow_obs_stele', 526, 96, 24, '熔核天文台档案碑'),
    mkInteract('hollow_freq_stele', 268, 178, 24, '碎空频率碑（●-61）'),
    mkInteract('relic_singularity_core', 246, 178, 18, '奇点星核台座'),
    mkInteract('hollow_deep_stele', 192, 308, 22, '环奇点深环 · 莱拉勘探碑'),
    mkInteract('hollow_core_stele', 920, 96, 24, '外环残桥废墟 · 莱拉残壁碑'),
    mkInteract('hollow_launcher_stele', 948, 96, 22, '奇点弹射井 · 莱拉终极铭文'),
    mkInteract('hollow_station_stele', 1026, 96, 22, '残桥蓄能站 · 索伦勘测碑'),
    mkInteract('hollow_station_archive', 1014, 146, 22, '蓄能站秘室 · 莱拉双联汽室录'),
  ];

  return {
    planetId: 'hollow',
    width: HOLLOW_W,
    height: HOLLOW_H,
    spawnX: 56,
    spawnY: 96,
    shipX: 76,
    shipY: 96,
    oxygenVents,
    thermalCrystals: [
      mkThermalCrystal('hl_tc_l3_tier1', 161, 354),
      mkThermalCrystal('hl_tc_l4_dry', 212, 506),
      mkThermalCrystal('hl_tc_back_l3', 826, 250),
    ],
    interactables,
    sensors,
    doors,
    antigravityZones: [
      { x: 284, y: 164, w: 72, h: 56, accelY: -310, maxUpVy: -68 }, // Central Singularity Sanctum updraft (0px shift!)
      { x: 244, y: 318, w: 24, h: 186, accelY: -205, maxUpVy: -44 }, // L3/L4 Vertical Crumbling-Bridge ring draft
      ...mkShaftAntigravZones(838, 27, [
        [540, 150, -275, -62],
        [390, 142, -295, -58],
        [240, 142, -315, -54],
        [92, 140, -330, -52],
      ]),
    ],
    singularityZone: { x0: 288, x1: 352, y: 228, maxY: 244 },
    backSingularityZone: {
      x0: 962,
      x1: 990,
      y: 102,
      maxY: 114,
      spaceOverclockSec: 20,
      requiresDoorId: 'hollow_core_seal_door',
    },
    coreTransitZone: {
      bandTopY: 589,
      triggerY: 690,
      antipodeShiftX: HOLLOW_W * 0.5,
      glowRGB: [186, 128, 255],
    },
    extras: {
      lastElapsedSec: 0,
      bridgeCollapsed: false,
      collapseAnnounced: false,
      singularitySurge: false,
    },
  };
}

/**
 * Collapses all three CRUMBLING_STONE bridge spans and breaches the Sanctum roof plug (x = 304..336) at t = 105s (1:45).
 */
export function collapseHollowBridge(grid: CellularGrid, meta: PlanetInstanceMeta, withSparks: boolean): void {
  if (meta.extras.bridgeCollapsed) return;
  meta.extras.bridgeCollapsed = true;

  for (let y = 96; y <= 101; y++) {
    for (let x = 192; x <= 448; x++) {
      if (grid.get(x, y) === Material.CRUMBLING_STONE) {
        const spark = withSparks && ((x * 7 + y * 13) & 15) === 0;
        grid.set(x, y, spark ? Material.FIRE : Material.EMPTY, undefined, spark ? 16 : 0);
      }
    }
  }

  for (let y = 144; y <= 149; y++) {
    for (let x = 304; x <= 336; x++) {
      if (grid.get(x, y) === Material.CRUMBLING_STONE) {
        const spark = withSparks && ((x * 5 + y * 11) & 7) === 0;
        grid.set(x, y, spark ? Material.FIRE : Material.EMPTY, undefined, spark ? 18 : 0);
      }
    }
  }

  grid.wakeRect(190, 90, 260, 66);
}

/**
 * Builds The Hollow ("碎空星 · 熔核悬桥 / 奇点圣殿", 1280 x 704, 0.62G) at t = 0s.
 * Front hemisphere [0, 640) x [0, 238] & central white-hole singularityZone (288..352, y=228..244) are 100% preserved
 * and strictly isolated from the west-ring deep mantle (x <= 268, y >= 248) -> L5 CoreTransitZone (triggerY=690)
 * -> back "外环残桥废墟", permanent Backside Singularity Launcher (+20s space overclock), and 6px-slit twin steam station.
 */
export function buildHollow(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
  const br = (d: readonly number[]) => fillRects(grid, d);
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeHollowSurfaceY(w);

  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) grid.set(x, y, B);
  }

  br([24, 96, 168, 8, R, 58, 95, 36, 1, W]);
  carveParabolicSandMound(grid, 148, 178, 96, 13);

  for (let y = 96; y <= 143; y++) {
    const t = (y - 96) / 47;
    const x0 = Math.round(192 + t * 44);
    const x1 = Math.round(448 - t * 30);
    for (let x = x0; x <= x1; x++) grid.set(x, y, E);
  }

  // 4. Three-Span Crumbling Bridge & 5. Overhang Roof
  br([
    192, 96, 77, 6, C, 269, 96, 13, 12, R, 282, 96, 77, 6, C, 359, 96, 13, 12, R, 372, 96, 77, 6, C,
    244, 122, 14, 2, R, 382, 122, 14, 2, R, 196, 48, 248, 15, R,
  ]);
  for (const dx of [232, 316, 400]) {
    fr(dx - 4, 52, 9, 7, L);
    fr(dx - 1, 61, 3, 2, E);
  }
  // West bridgehead water pocket & 6. East Molten Observatory + Dark Chamber
  br([
    200, 65, 22, 9, R, 202, 66, 18, 6, Q, 206, 72, 10, 2, I,
    449, 96, 142, 8, R, 456, 63, 134, 5, R, 456, 68, 134, 28, E, 456, 104, 128, 49, R,
    486, 96, 24, 34, E, 504, 112, 6, 3, R, 498, 126, 12, 4, R, 464, 106, 22, 24, E, 460, 106, 4, 24, E,
    514, 104, 65, 44, E, 551, 96, 6, 8, E, 550, 136, 29, 12, R, 548, 134, 2, 14, R,
    514, 104, 4, 17, R, 518, 106, 30, 12, Q, 518, 118, 20, 3, R, 548, 104, 2, 10, G, 538, 118, 10, 3, I, 548, 114, 2, 7, I,
  ]);
  carveGratedLavaPit(grid, 518, 138, 30, 2, 142, 6, 521, 545);

  // 7. Singularity Sanctum & 8. Shortcut Staircase
  br([
    230, 144, 204, 96, R, 236, 150, 193, 74, E, 304, 144, 33, 6, C,
    236, 178, 48, 46, R, 357, 178, 72, 46, R, 288, 224, 65, 15, E,
  ]);
  carveSlopedGallery(grid, 416, 459, 178, 130, 26, 5, 4);
  br([
    449, 96, 15, 8, R, 460, 104, 4, 2, R, 460, 106, 4, 24, E, 460, 130, 4, 4, R,
    // 9. West-Ring Deep Mantle U-trap bore mouth
    160, 96, 27, 30, E, 138, 104, 22, 22, E, 138, 126, 51, 5, R, 138, 124, 2, 2, R, 181, 112, 6, 2, R,
  ]);
  for (let y = 96; y <= 125; y++) {
    for (let x = 160; x <= 186; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }
  for (let x = 140; x <= 159; x++) {
    for (let y = 105 + (160 - x); y <= 125; y++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  fr(112, 104, 26, 152, E);
  for (let ly = 128, side = 0; ly <= 212; ly += 28, side ^= 1) fr(side === 0 ? 112 : 133, ly, 5, 2, R);
  fr(112, 238, 5, 2, R);
  carveSlopedGallery(grid, 120, 188, 256, 306, 32);

  br([180, 274, 89, 42, E, 180, 308, 63, 8, R]);
  carveParabolicSandMound(grid, 224, 242, 308, 9);

  // 9.1 Puzzle #1: Vertical Crumbling-Bridge Chain (3 staggered tiers)
  br([154, 316, 115, 198, E, 154, 320, 26, 13, R, 156, 322, 22, 8, Q, 168, 330, 10, 3, I]);
  for (const [bx, by, nx, ny, lw, rw] of [
    [154, 354, 192, 316, 15, 14],
    [182, 402, 218, 364, 14, 17],
    [154, 452, 190, 412, 15, 14],
  ]) {
    br([
      nx, ny, 13, 10, R, nx + 2, ny + 2, 9, 6, L, nx + 5, ny + 8, 3, 2, E,
      bx, by, lw, 5, R, bx + lw, by, 56, 5, C, bx + lw + 56, by, rw, 5, R,
    ]);
  }
  br([
    154, 508, 34, 6, L, 188, 504, 3, 10, R, 191, 506, 42, 8, R,
    233, 506, 36, 78, E, 176, 540, 93, 44, E, 176, 584, 22, 6, R, 225, 584, 44, 6, R,
  ]);
  carveGlassLavaVein(grid, 170, 544, 4, 34, 'R', 2);

  carveCoreAntechamber(grid, 198, 584, 27, 120, 180, 622, 63, 38, 642, 12, 30);

  // 10. Back Continent "外环残桥废墟"
  carveAntipodalRisingShaft(
    grid, 838, 27, 94, 704, 6, 96, 621, 5, 608, 120, 32,
    [[822, 540, 59, 36, 562], [812, 398, 69, 36, 420, 20, 4], [822, 228, 59, 36, 250]]
  );
  br([810, 96, 28, 6, R, 806, 98, 4, 4, R, 865, 96, 70, 6, R, 865, 60, 145, 36, E]);
  carveCoreSealVault(grid, 934, 60, 63, 56, 72, 24, 950, 34, 80, 9, undefined, 32);

  // 10.3 Twin Pitch-Dark Steam Chambers
  br([
    962, 96, 29, 16, E,
    1004, 96, 164, 6, R, 1012, 66, 148, 4, R, 1012, 70, 148, 26, E, 1000, 102, 144, 54, R,
    1046, 96, 24, 50, E, 1064, 114, 6, 2, R, 1046, 130, 6, 2, R,
    1044, 110, 32, 36, E, 1062, 126, 14, 3, R, 1076, 114, 6, 8, E,
    1082, 106, 55, 46, E, 1082, 122, 6, 2, G,
    1084, 107, 2, 9, G, 1086, 107, 18, 9, Q, 1086, 116, 18, 3, I,
  ]);
  carveGratedLavaPit(grid, 1084, 144, 20, 2, 147, 5, 1087, 1099);
  br([
    1104, 106, 2, 10, G, 1104, 121, 2, 31, G,
    1106, 107, 2, 9, G, 1108, 107, 26, 9, Q, 1134, 106, 3, 13, R, 1108, 116, 14, 3, I, 1122, 116, 12, 3, R,
  ]);
  carveGratedLavaPit(grid, 1108, 144, 26, 2, 147, 5, 1111, 1129);
  br([1040, 122, 4, 24, E, 1004, 120, 36, 26, E, 1170, 72, 26, 3, R, 1218, 68, 28, 3, R]);

  const meta = createHollowMeta();
  syncAllDoorsToGrid(grid, meta.doors);
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) grid.step(0, 0.62);
  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
  return meta;
}

function isColumnShielded(grid: CellularGrid, x: number): boolean {
  let sandCount = 0;
  for (let y = 86; y <= 95; y++) {
    const m = grid.get(x, y);
    if (m === D) return true;
    if (m === S) sandCount++;
  }
  return sandCount >= 4;
}

/**
 * Macroscopic Time-Slice Injection for The Hollow (landing & +30s doze sync, zero GC).
 */
export function injectHollowTimeSlice(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  elapsedSec: number,
  _fromElapsedSec = 0
): void {
  const t = Math.max(0, Math.min(LOOP_DURATION_SECONDS, elapsedSec));
  meta.extras.lastElapsedSec = t;

  if (t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec) {
    collapseHollowBridge(grid, meta, false);
    meta.extras.collapseAnnounced = true;
    for (let i = 0; i < 12; i++) {
      grid.step(0, 0.62);
    }
    evaluateMechanisms(grid, meta.sensors, meta.doors, false);
    return;
  }

  // Subtle thermal fracture preview around the 3 drip zones
  const heatBase = Math.min(82, Math.floor((t / 70) * 58));
  for (const cx of [232, 316, 400]) {
    for (let x = cx - 5; x <= cx + 5; x++) {
      if (isColumnShielded(grid, x)) continue;
      for (let y = 96; y <= 98; y++) {
        const idx = grid.index(x, y);
        if (grid.cells[idx] === Material.CRUMBLING_STONE) {
          const h = Math.max(0, heatBase - Math.abs(x - cx) * 6 - (y - 96) * 10);
          if (h > grid.life[idx]) grid.life[idx] = h;
        }
      }
    }
  }

  // 70s <= t < 105s: progressively erode West span (>= 78s) and Mid span (>= 95s) unless player shielded them
  if (t >= 70) {
    const erodeSpan = (cx: number, openAtSec: number) => {
      if (t < openAtSec) return;
      const halfW = Math.min(11, 5 + Math.floor((t - openAtSec) * 0.45));
      for (let x = cx - halfW; x <= cx + halfW; x++) {
        if (isColumnShielded(grid, x)) continue;
        for (let y = 96; y <= 101; y++) {
          if (grid.get(x, y) === Material.CRUMBLING_STONE) {
            grid.set(x, y, Material.EMPTY);
          }
        }
      }
      grid.wakeRect(cx - halfW - 4, 92, halfW * 2 + 8, 16);
    };
    erodeSpan(232, 78);
    erodeSpan(316, 95);
    for (let i = 0; i < 8; i++) {
      grid.step(0, 0.62);
    }
  }

  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
}

function updateHollowDynamic(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  animTick: number,
  loopActive: boolean,
  loopElapsed: number
): void {
  meta.extras.lastElapsedSec = loopElapsed;
  if (!loopActive) return;

  // Live 1:45 (t = 105s) tidal collapse pulse
  if (loopElapsed >= TIMELINE_WINDOWS.hollowBridgeCollapseSec && !meta.extras.bridgeCollapsed) {
    collapseHollowBridge(grid, meta, true);
    return;
  }

  // Controlled molten lava droplets from the 3 surface overhang nozzles & 3 L3/L4 vertical-bridge nozzles (zero-GC)
  const spawnDrip = (cx: number, sy: number, period: number, phase: number, life = 20) => {
    if ((animTick + phase) % period !== 0) return;
    const h = ((animTick * 17 + cx * 31) >>> 0) % 9;
    const jitter = (h < 2 ? -3 : h < 4 ? -1 : h < 6 ? 1 : h < 8 ? 3 : 0);
    const sx = cx + jitter;
    if (grid.get(sx, sy) === Material.EMPTY) {
      grid.set(sx, sy, Material.LAVA, undefined, life);
    }
  };
  spawnDrip(232, 62, 24, 0, 20);
  spawnDrip(316, 62, 30, 11, 20);
  spawnDrip(400, 62, 38, 23, 20);
  // L3/L4 Vertical Crumbling-Bridge nozzles (slower rhythm; intact on arrival until stepped)
  spawnDrip(198, 325, 48, 5, 18);
  spawnDrip(224, 373, 54, 19, 18);
  spawnDrip(196, 421, 60, 31, 18);
}

const HL_CASKET_CMDS = ['#3a2c4f', -8, -14, 16, 14, '#655086', -7, -13, 14, 12, '#d49a4a', -8, -10, 16, 2, -8, -4, 16, 2];
const HL_CASKET_RING = [-1, -9, 3, 1, -2, -8, 1, 3, 2, -8, 1, 3, -1, -5, 3, 1];
const HL_OBS_CMDS = ['#473c63', -5, -15, 10, 15, '#7b68a6', -4, -17, 8, 2, '#9cf8ff', -2, -12, 5, 1, '#d29cff', -2, -9, 4, 1, -1, -6, 3, 1];
const HL_SLIT_CMDS = ['#9b86c4', -4, -1, 2, 1, 4, -1, 2, 1];
const HL_BORE_CMDS = ['#8b73b5', -15, -3, 2, 3, 14, -3, 2, 3, '#d49a4a', -15, -4, 2, 1, 14, -4, 2, 1];
const HL_ARCH_CMDS = ['rgba(66, 50, 94, 0.85)', -16, -26, 4, 26, 12, -20, 4, 20, -16, -28, 18, 3, 'rgba(126, 98, 168, 0.72)', -15, -25, 1, 24, 13, -19, 1, 18, '#d49a4a', -15, -28, 10, 1];
const HL_SLIT_TRIM = ['#a48bd1', 0, -5, 1, 2, 0, 4, 1, 2];

function renderHollowProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  const surf = worldToScreen(126, 96);
  if (surf.visible) {
    const sx = Math.round(surf.sx), sy = Math.round(surf.sy);
    ctx.fillStyle = '#4e3f66'; ctx.fillRect(sx - 5, sy - 15, 10, 15);
    ctx.fillStyle = '#7e68a3'; ctx.fillRect(sx - 4, sy - 17, 8, 2);
    ctx.fillStyle = (animTick & 24) < 12 ? '#ffb86c' : '#d29cff';
    ctx.fillRect(sx - 2, sy - 12, 5, 1); ctx.fillRect(sx - 1, sy - 9, 3, 1); ctx.fillRect(sx - 2, sy - 6, 5, 1);
  }

  if (!meta.extras.bridgeCollapsed) {
    const csk = worldToScreen(320, 96);
    if (csk.visible) {
      const cx = Math.round(csk.sx), cy = Math.round(csk.sy);
      drawRects(ctx, cx, cy, HL_CASKET_CMDS);
      ctx.fillStyle = (animTick & 20) < 10 ? '#f0d8ff' : '#b88cff';
      drawRects(ctx, cx, cy, HL_CASKET_RING);
    }
  }

  drawRectsAt(ctx, worldToScreen, 526, 96, HL_OBS_CMDS);
  drawRectsAt(ctx, worldToScreen, 553, 96, HL_SLIT_CMDS);
  drawFreqStele(ctx, worldToScreen, animTick, 268, 178, 'rgba(196, 146, 255, 0.48)', 'rgba(120, 72, 220, 0)', '#534172', '#8b72b5', '#f4e4ff', '#c496ff', '#ffd87a', 'ring');
  drawRelicPedestal(ctx, worldToScreen, animTick, 246, 178, (state.relicMask & 4) !== 0, '#f6e4ff', '#b87cff', 'rgba(202,148,255,.5)', 'rgba(120,66,220,0)');

  const surge = meta.extras.singularitySurge === true;
  const agCenter = worldToScreen(320, 194);
  if (agCenter.visible) {
    const cx = Math.round(agCenter.sx), cy = Math.round(agCenter.sy);
    const count = surge ? 22 : 14;
    const speed = surge ? 1.15 : 0.42;
    for (let i = 0; i < count; i++) {
      const lane = ((i * 19 + 7) % 64) - 32;
      const phase = (animTick * speed + i * 9) % 54;
      ctx.fillStyle = surge && (i & 1) === 0 ? 'rgba(255, 224, 138, 0.9)' : i % 3 === 0 ? 'rgba(255, 218, 128, 0.72)' : 'rgba(192, 142, 255, 0.72)';
      ctx.fillRect(cx + lane + Math.round(Math.sin(phase * 0.14 + i) * 1.6), cy + 26 - Math.floor(phase), 1, surge ? 4 : phase > 42 ? 2 : 3);
    }
  }

  const vortex = worldToScreen(320, 232);
  if (vortex.visible) {
    const vx = Math.round(vortex.sx), vy = Math.round(vortex.sy);
    drawRadialGlow(ctx, vx, vy, 2, (surge ? 34 : 28) + Math.sin(animTick * (surge ? 0.28 : 0.1)) * (surge ? 5 : 3), surge ? 'rgba(224, 168, 255, 0.68)' : 'rgba(176, 114, 255, 0.52)', 'rgba(48, 18, 92, 0)');
    ctx.fillStyle = '#090412'; ctx.fillRect(vx - 20, vy - 3, 40, 6);
    ctx.fillStyle = (animTick & (surge ? 7 : 15)) < (surge ? 4 : 8) ? '#e6c8ff' : '#ffd87a';
    ctx.fillRect(vx - 14, vy - 4, 28, 1); ctx.fillRect(vx - 10, vy + 3, 20, 1);
  }

  drawRectsAt(ctx, worldToScreen, 173, 96, HL_BORE_CMDS);
  drawRectsAt(ctx, worldToScreen, 902, 96, HL_ARCH_CMDS);
  drawCoreStele(ctx, worldToScreen, animTick, 920, 96, 'rgba(196, 146, 255, 0.44)', 'rgba(120, 72, 220, 0)', '#534172', '#8b72b5', '#f4e4ff', '#c496ff', '#ffd87a', 'ringHigh');
  drawMiniStele(ctx, worldToScreen, animTick, 192, 308, '#4f3d6e', '#876eb0', '#e6c8ff', '#ffd87a');
  drawMiniStele(ctx, worldToScreen, animTick, 948, 96, '#4f3d6e', '#876eb0', '#e6c8ff', '#ffd87a');
  drawMiniStele(ctx, worldToScreen, animTick, 1026, 96, '#4f3d6e', '#876eb0', '#e6c8ff', '#ffd87a');
  drawMiniStele(ctx, worldToScreen, animTick, 1014, 146, '#4f3d6e', '#876eb0', '#e6c8ff', '#ffd87a', 'rgba(196, 146, 255, 0.38)', 'rgba(110, 62, 210, 0)');
  drawUpdraftRibbons(ctx, worldToScreen, animTick, 256, 410, 496, 330, 'rgba(198, 142, 255, 0.3)', 1.15, 42, 4, 6, 4);
  drawUpdraftRibbons(ctx, worldToScreen, animTick, 851, 390, 674, 112, 'rgba(198, 142, 255, 0.3)', 1.45, 44, 6, 6, 4);

  let launcherOpen = false;
  for (let i = 0; i < meta.doors.length; i++) {
    if (meta.doors[i].id === 'hollow_core_seal_door') { launcherOpen = meta.doors[i].open; break; }
  }
  const backVortex = worldToScreen(976, 105);
  if (backVortex.visible) {
    const vx = Math.round(backVortex.sx), vy = Math.round(backVortex.sy);
    drawRadialGlow(ctx, vx, vy, 2, (launcherOpen ? 24 : 14) + Math.sin(animTick * 0.14) * 3, launcherOpen ? 'rgba(220, 168, 255, 0.65)' : 'rgba(154, 112, 224, 0.34)', 'rgba(60, 22, 110, 0)');
    ctx.fillStyle = '#0a0416'; ctx.fillRect(vx - 11, vy - 2, 22, 5);
    ctx.fillStyle = launcherOpen ? ((animTick & 11) < 6 ? '#ffe58c' : '#e2b8ff') : '#8768b8';
    ctx.fillRect(vx - 8, vy - 3, 16, 1); ctx.fillRect(vx - 6, vy + 3, 12, 1);
    if (launcherOpen) {
      const p1 = (animTick * 0.9) % 16;
      ctx.fillStyle = 'rgba(255, 228, 138, 0.8)';
      ctx.fillRect(vx - 4, Math.round(vy - 4 - p1), 1, 3);
      ctx.fillRect(vx + 3, Math.round(vy - 2 - ((p1 + 8) % 16)), 1, 3);
    }
  }
  drawRectsAt(ctx, worldToScreen, 1075, 118, HL_SLIT_TRIM);
}

export const HOLLOW_DEF: PlanetDefinition = {
  id: 'hollow',
  name: '碎空星',
  shortName: '碎空星',
  width: HOLLOW_W,
  height: HOLLOW_H,
  gravityScale: 0.62,
  mantleStartY: 239,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: HOLLOW_THEME,
  build: buildHollow,
  createMeta: createHollowMeta,
  injectTimeSlice: injectHollowTimeSlice,
  updateDynamic: updateHollowDynamic,
  renderProps: renderHollowProps,
};
