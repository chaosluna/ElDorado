import { drawEntitySpriteIfReady } from '../assets/spriteAnimator';
import { UPGRADE_BIT_THRUSTER } from '../core/types';
import {
  applySurfaceZones,
  carveAntipodalRisingShaft,
  carveCoreAntechamber,
  carveGlassLavaVein,
  carveSandMound,
  carveSensorBasin,
  fillRects,
  mkShaftAntigravZones,
  SurfaceZone,
} from './builderHelpers';
import { CellularGrid, DEFAULT_PLANET_THEME, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import {
  drawCoreStele,
  drawFreqStele,
  drawHollowStele,
  drawMiniStele,
  drawRadialGlow,
  drawRects,
  drawRectsAt,
  drawUpdraftRibbons,
  drawUpgradePedestal,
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

const E = Material.EMPTY, B = Material.BEDROCK, R = Material.RUIN_STONE, O = Material.SOIL, W = Material.WOOD, S = Material.SAND, Q = Material.WATER, L = Material.LAVA, I = Material.THIN_ICE, T = Material.STEAM, F = Material.FIRE, A = Material.GRASS, G = Material.GLASS;

export const HOMEWORLD_W = 1440;
export const HOMEWORLD_H = 768;

const HOMEWORLD_THEME: PlanetRenderTheme = {
  ...DEFAULT_PLANET_THEME,
  deepStrata: {
    l3Y: 241,
    l4Y: 417,
    l5Y: 641,
    l3RGB: [15, 16, 23],
    l4RGB: [26, 14, 18],
    l4VeinRGB: [24, 9, 4],
    l5RGB: [46, 24, 14],
    coreRGB: [96, 54, 22],
  },
};

interface HomeworldExtras {
  sandFissureX: number;
  sandFissureY: number;
  springX: number;
  springY: number;
  lanterns: Array<{ x: number; y: number }>;
  trees: Array<{ x: number; y: number; height: number }>;
}

const HOMEWORLD_SURFACE_ZONES: readonly SurfaceZone[] = [
  [56, 144, 14, 156],
  [166, 246, 12, 154],
  [382, 558, 14, 152],
  [594, 656, 12, 148],
  [824, 948, 14, 152],
  [990, 1190, 16, 152],
  [1240, 1330, 14, 150],
];

function computeSurfaceY(w: number): Int16Array {
  const surfaceY = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 720-periodic base wave guarantees 0px shift on front [0, 720) & seamless wrap at x = 720 and x = 1440 <-> 0
    const theta = (x / 720) * Math.PI * 2;
    const baseY = 155 + Math.sin(theta) * 5 + Math.cos(theta * 2) * 3.5 + Math.sin(theta * 3) * 1.5;
    surfaceY[x] = Math.round(applySurfaceZones(x, baseY, HOMEWORLD_SURFACE_ZONES));
  }
  return surfaceY;
}

function fillCircle(
  grid: CellularGrid,
  cx: number,
  cy: number,
  r: number,
  mat: Material,
  onlyEmpty = false
): void {
  const r2 = r * r;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r2) {
        const x = cx + dx;
        const y = cy + dy;
        if (!onlyEmpty || grid.get(x, y) === E) {
          grid.set(x, y, mat);
        }
      }
    }
  }
}

function createHomeworldMeta(): PlanetInstanceMeta {
  const surfaceY = computeSurfaceY(HOMEWORLD_W);

  const oxygenVents = [
    mkVent('vent_shaft', 368, 172, 24, '古代通风口 · 斜井阶台'),
    mkVent('vent_cavern', 346, 217, 24, '古代补氧晶簇 · 地热腔'),
    mkVent('vent_hydro_vault', 382, 217, 22, '古代补氧晶簇 · 沉沙密室'),
    mkVent('vent_hw_sunwell', 610, 209, 22, '古代补氧晶簇 · 日晷密室'),
    mkVent('vent_hw_l3_fault', 306, 392, 24, '深地补氧晶簇 · 双溪暗窟'),
    mkVent('vent_hw_l4_abyss', 392, 578, 24, '深地补氧晶簇 · 熔脉深窟'),
    mkVent('vent_hw_back_shaft', 1048, 468, 24, '深地补氧晶簇 · 升井中段'),
    mkVent('vent_hw_derrick', 894, 210, 24, '古代补氧晶簇 · 旧钻井补给腔'),
    mkVent('vent_hw_back', 1052, 206, 24, '古代补氧晶簇 · 沉星遗迹'),
  ];

  const sensors = [
    mkSensor('obs_sand_lamp', 414, 152, 22, 6, [S], 105, 88, '观测站试验感应皿', [[425, 152], [425, 112], [445, 100]], 410, 152),
    mkSensor('hw_hydro_sensor', 445, 218, 30, 7, [Q], 42, 30, '沉沙水感皿', [[475, 220], [481, 220], [481, 216]], 476, 216),
    mkSensor('hw_sunwell_light', 658, 180, 10, 10, [], 100, 35, '日晷光敏晶皿', [[658, 185], [644, 185]], 671, 196, { sensorKind: 'light', chargeSeconds: 0.5, dischargeSeconds: 0.7, latch: false }),
    mkSensor('hw_derrick_sand_sensor', 860, 152, 22, 6, [S], 95, 80, '钻井架沙秤感应皿', [[871, 157], [871, 168], [912, 168], [912, 184]], 855, 152),
  ];

  const doors = [
    mkDoor('obs_east_gate', 538, 128, 5, 24, [], 'AND', true),
    mkDoor('hw_hydro_gate', 480, 193, 4, 24, ['hw_hydro_sensor']),
    mkDoor('hw_light_gate', 642, 184, 4, 25, ['hw_sunwell_light']),
    mkDoor('hw_derrick_gate', 910, 184, 4, 26, ['hw_derrick_sand_sensor']),
    mkDoor('hw_antipode_gate', 1030, 128, 4, 24, [], 'AND', true),
    mkCoreSealDoor('hw_core_seal_door', 1126, 180, 4, 26),
  ];

  const interactables = [
    mkInteract('campfire', 104, 154, 24, '营地篝火'),
    mkInteract('npc_ela', 126, 156, 24, '领航员 艾拉'),
    mkInteract('ship', 205, 148, 30, '黄金乡号飞船'),
    mkInteract('homeworld_freq', 266, 190, 24, '焰脉频率碑'),
    mkInteract('geothermal_stele', 334, 217, 24, '古代相变石碑'),
    mkInteract('obs_sensor_stele', 424, 152, 17, '试验感应皿短碑'),
    mkInteract('code_terminal', 452, 152, 22, '发射密码终端'),
    mkInteract('memory_statue', 513, 148, 26, '古代记忆雕像'),
    mkInteract('hw_slice_corridor_stele', 575, 152, 22, '先民切面秘廊碑'),
    mkInteract('ruin_chronicle', 624, 148, 24, '太阳系星图残碑'),
    mkInteract('hw_hollow_tablet', 504, 217, 24, '沉沙密室 · 碎空奇点残碑'),
    mkInteract('hw_sunwell_stele', 626, 209, 22, '日晷密室 · 星光刻铭碑'),
    mkInteract('hw_deep_stele', 292, 392, 22, '双溪暗窟 · 莱拉勘探碑'),
    mkInteract('hw_derrick_stele', 868, 210, 24, '旧钻井腔 · 索伦地质图碑'),
    mkInteract('hw_core_stele', 1092, 206, 24, '沉星遗迹 · 莱拉钻心碑'),
    mkInteract('upgrade_thruster_booster', 1154, 206, 24, '推力增压喷口（永久强化）'),
  ];

  const lanterns = [64, 156, 262, 378, 556, 705, 18, 828, 1018, 1176, 1294].map((x) => ({ x, y: surfaceY[x] }));
  const trees = [
    [40, 22], [52, 17], [146, 20], [254, 18], [591, 21], [713, 19],
    [768, 21], [816, 18], [948, 22], [1188, 20], [1264, 23], [1368, 19],
  ].map(([x, height]) => ({ x, y: surfaceY[x], height }));

  const extras: HomeworldExtras = {
    sandFissureX: 392,
    sandFissureY: 107,
    springX: 294,
    springY: 154,
    lanterns,
    trees,
  };

  return {
    planetId: 'homeworld',
    width: HOMEWORLD_W,
    height: HOMEWORLD_H,
    spawnX: 84,
    spawnY: 155,
    campfireX: 104,
    campfireY: 153,
    shipX: 205,
    shipY: 148,
    oxygenVents,
    thermalCrystals: [
      mkThermalCrystal('hw_tc_l3_balcony', 360, 336),
      mkThermalCrystal('hw_tc_l4_west', 312, 486),
      mkThermalCrystal('hw_tc_back_l3', 1050, 336),
    ],
    interactables,
    sensors,
    doors,
    antigravityZones: mkShaftAntigravZones(1058, 27, [
      [604, 146, -260, -54],
      [472, 122, -245, -46],
      [340, 122, -245, -44],
      [208, 122, -245, -42],
    ]),
    coreTransitZone: {
      bandTopY: 641,
      triggerY: 754,
      antipodeShiftX: HOMEWORLD_W * 0.5,
      glowRGB: [255, 184, 88],
    },
    portals: [
      {
        id: 'hw_portal_geo',
        fromZ: 3,
        toZ: 2,
        x: 298,
        y: 195,
        w: 12,
        h: 4,
        materials: [Q, S, T],
        label: '地热跨切面导流槽',
      },
      {
        id: 'hw_portal_hydro',
        fromZ: 3,
        toZ: 2,
        x: 454,
        y: 199,
        w: 12,
        h: 4,
        materials: [Q, S, T],
        label: '沉沙水感皿跨切面导流槽',
      },
    ],
    extras: extras as unknown as Record<string, unknown>,
  };
}

/**
 * Builds the seamless horizontally wrapping Homeworld ("壁炉星") pixel map (720 x 256).
 * Preserves all Sprint 1 fixes while deepening the Geothermal Cavern & adding the Flame Vein Alcove (▲-04).
 */
export function buildHomeworld(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
  const br = (d: readonly number[]) => fillRects(grid, d);
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeSurfaceY(w);

  // 1. Fill planetary strata: Grass -> Soil -> Deep Bedrock Mantle (front y < 240 pixel-identical to v0.5!)
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    const bedStart = 238 + ((Math.sin((x / 720) * Math.PI * 10) * 2) | 0);
    for (let y = sy; y < h; y++) {
      grid.set(x, y, y >= bedStart ? B : y === sy || y === sy + 1 ? A : O);
    }
  }

  // 2. Campfire Meadow & 3. Launch Pad & Steps
  br([
    96, 155, 17, 3, R, 99, 154, 11, 2, W, 72, 154, 10, 2, W,
    176, 149, 58, 6, R, 182, 148, 46, 1, W, 171, 151, 5, 4, R, 167, 153, 4, 3, R, 234, 151, 5, 4, R, 239, 153, 4, 3, R,
  ]);

  // 4. Crystal Brook & Deepened Geothermal Cavern + Hidden Flame Vein Alcove (x = 241..376)
  for (let x = 278; x <= 332; x++) {
    const distFromCenter = Math.abs(x - 305) / 27;
    const basinDepth = Math.round((1 - distFromCenter * distFromCenter) * 11);
    const floorY = 154 + basinDepth;
    for (let y = 148; y < floorY; y++) {
      grid.set(x, y, y >= 156 ? Q : E);
    }
    grid.set(x, floorY, R);
    grid.set(x, floorY + 1, R);
  }

  br([
    265, 157, 4, 4, R, 269, 154, 5, 6, R, 272, 151, 62, 2, W, 274, 153, 4, 4, R, 332, 153, 5, 4, R, 332, 152, 6, 1, W,
    282, 168, 91, 64, E, 279, 190, 3, 45, R, 373, 168, 3, 67, R, 279, 232, 97, 8, B,
    241, 164, 41, 4, R, 241, 164, 3, 31, R, 241, 190, 41, 5, R, 244, 168, 38, 22, E, 318, 168, 5, 28, R,
    297, 163, 17, 6, I, 282, 223, 41, 9, L, 323, 217, 50, 15, R, 321, 220, 2, 12, R,
  ]);

  // Wide gently sloped cavern access shaft (y = 148..217, horizontal width >= 28px per row!)
  for (let sy = 148; sy < 217; sy++) {
    const dy = Math.max(0, sy - 150);
    const leftX = 340 - Math.floor(dy * 0.12);
    for (let x = leftX; x <= 372; x++) grid.set(x, sy, E);
  }

  br([
    332, 192, 41, 25, E, 364, 194, 9, 2, R, 364, 172, 9, 2, R,
    // 4.5 Subterranean Sand-Displacement Hydro Vault
    376, 180, 148, 56, R, 376, 185, 144, 32, E, 373, 194, 2, 23, I, 375, 194, 1, 23, E,
    418, 217, 24, 13, E, 418, 221, 3, 9, R, 439, 221, 3, 9, R,
  ]);
  for (let y = 218; y <= 229; y++) {
    for (let x = 418; x <= 441; x++) {
      if (grid.get(x, y) === E) grid.set(x, y, Q);
    }
  }
  br([442, 217, 3, 1, E, 442, 218, 3, 14, R]);
  carveSensorBasin(grid, 445, 217, 30, 8, 4);
  fr(480, 185, 4, 8, R);
  carveSandMound(grid, 398, 200, 217, 3, 6, 390, 407);
  carveSandMound(grid, 356, 206, 217, 3, 4);
  fillCircle(grid, 378, 151, 4, S, true);

  // 5. Village Observatory (x = 398..545, floor y = 152)
  br([398, 152, 148, 12, R, 405, 111, 134, 41, E]);
  carveSensorBasin(grid, 414, 152, 22, 6, 3);
  br([
    401, 110, 5, 13, R, 398, 121, 11, 3, W,
    538, 110, 5, 18, R, 535, 126, 11, 3, W,
    398, 107, 148, 4, R,
  ]);
  for (let dx = -24; dx <= 24; dx++) {
    const archH = Math.round(Math.sqrt(Math.max(0, 24 * 24 - dx * dx)) * 0.65);
    const cx = 445 + dx;
    const cy = 107 - archH;
    for (let y = cy; y <= Math.min(106, cy + 2); y++) grid.set(cx, y, G);
  }
  br([
    420, 104, 3, 4, R, 468, 104, 3, 4, R, 468, 97, 3, 10, R, 470, 96, 9, 2, W,
    546, 132, 6, 2, R, 546, 119, 6, 2, R,
    480, 111, 5, 14, R, 481, 125, 2, 27, I,
    409, 120, 14, 2, W, 504, 148, 18, 4, R, 501, 150, 3, 2, R, 522, 150, 3, 2, R,
    384, 102, 15, 4, R,
  ]);
  carveSandMound(grid, 402, 123, 152, 4, 11);

  // 5.5 2.5D Demo 1 (Z=2): Observatory East Sealed Ruin Vault (x=562..587, bypassed via Z=3 illuminated archway!)
  br([
    556, 152, 36, 6, R,
    562, 128, 4, 24, R,
    584, 128, 4, 24, R,
    562, 125, 26, 3, R,
    570, 125, 10, 3, G,
    566, 128, 18, 24, E,
    558, 139, 4, 2, R,
    588, 139, 4, 2, R,
  ]);

  // 7. Ancient Ruin Overlook, 7.5 Sunwell Chamber & 8. Front Deep Abyss (L3-L4)
  br([
    594, 148, 60, 6, R, 598, 146, 6, 2, R, 644, 146, 6, 2, R, 600, 122, 5, 5, R, 643, 122, 5, 5, R, 598, 119, 52, 4, R,
    596, 174, 108, 46, R, 600, 178, 42, 31, E, 642, 184, 4, 25, E, 642, 178, 4, 6, G, 646, 178, 55, 31, E,
    654, 150, 2, 28, R, 670, 150, 2, 28, R, 656, 146, 14, 32, E, 656, 162, 14, 2, G, 656, 150, 14, 12, S, 658, 148, 10, 2, S,
    672, 150, 2, 28, R, 701, 152, 3, 68, R, 674, 148, 27, 61, E, 694, 168, 7, 2, R, 694, 188, 7, 2, R,
    351, 217, 21, 5, I, 342, 222, 30, 72, E, 339, 232, 3, 12, R, 372, 232, 3, 12, R, 342, 250, 6, 2, R, 366, 272, 6, 2, R,
    282, 294, 156, 126, E, 348, 336, 24, 4, R,
    277, 298, 36, 28, R, 281, 302, 30, 20, Q, 311, 304, 2, 10, G, 311, 316, 2, 6, E, 311, 322, 15, 4, R,
  ]);
  for (let dy = 0; dy < 6; dy++) fr(311, 316 + dy, 9 + dy, 1, S);
  for (let dy = 0; dy < 3; dy++) fr(313, 313 + dy, 4 + dy, 1, S);
  br([407, 298, 36, 28, R, 409, 302, 30, 20, Q, 407, 304, 2, 10, G, 407, 316, 2, 6, E, 394, 322, 15, 4, R]);
  for (let dy = 0; dy < 6; dy++) fr(400 - dy, 316 + dy, 9 + dy, 1, S);
  for (let dy = 0; dy < 3; dy++) fr(403 - dy, 313 + dy, 4 + dy, 1, S);

  br([
    290, 358, 24, 3, R, 404, 358, 24, 3, R, 282, 392, 38, 5, R, 400, 392, 38, 5, R,
    282, 420, 118, 86, E, 284, 438, 20, 3, R, 284, 464, 16, 2, R, 282, 486, 44, 19, R, 324, 500, 72, 6, R, 326, 488, 68, 12, L,
    400, 420, 38, 12, E, 400, 432, 38, 4, R, 406, 432, 22, 4, G, 394, 464, 8, 42, R, 394, 436, 35, 28, E,
    402, 464, 27, 114, E, 422, 492, 7, 2, R, 402, 520, 7, 2, R, 422, 548, 7, 2, R,
    338, 552, 91, 26, E, 365, 578, 64, 16, R,
  ]);
  carveGlassLavaVein(grid, 374, 582, 40, 8, 'T', 4);

  carveCoreAntechamber(grid, 338, 578, 27, 190, 324, 632, 55, 42, 656, 8, 32, true, 370);

  // 9. Back Continent "沉星盆地"
  br([854, 152, 60, 8, R, 939, 152, 4, 8, R, 846, 160, 97, 57, R]);
  carveSensorBasin(grid, 860, 152, 22, 6, 3);
  carveSandMound(grid, 842, 138, 152, 2, 7, 833, 851);
  br([
    852, 176, 58, 34, E, 884, 156, 25, 20, E, 884, 152, 25, 4, G,
    910, 184, 4, 26, E, 910, 176, 4, 8, G, 914, 150, 25, 60, E, 933, 172, 6, 2, R, 933, 192, 6, 2, R,
  ]);

  carveAntipodalRisingShaft(
    grid, 1058, 27, 206, 768, 4, 218, 706, 5, 696, 224, 36,
    [[1046, 590, 51, 36, 612], [1040, 446, 59, 38, 468, 16, 4], [1046, 314, 51, 38, 336]],
    true
  );

  br([
    1028, 152, 156, 62, R, 1058, 206, 27, 12, E, 1034, 176, 83, 30, E,
    1054, 156, 37, 20, E, 1054, 152, 37, 4, G,
    1028, 124, 28, 4, R, 1030, 128, 4, 24, E, 1034, 128, 20, 48, E, 1054, 128, 2, 24, G, 1026, 152, 10, 2, R,
    1054, 190, 7, 2, R, 1054, 176, 7, 2, R,
    1117, 180, 13, 26, E, 1130, 176, 49, 30, E, 1140, 156, 29, 20, E, 1140, 152, 29, 4, G,
  ]);

  const meta = createHomeworldMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  grid.wakeAllChunks();
  for (let i = 0; i < 32; i++) grid.step();

  for (let y = 124; y < 152; y++) {
    for (let x = 399; x <= 407; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }
  for (let y = 316; y <= 321; y++) {
    for (let x = 311; x <= 320; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
    for (let x = 399; x <= 408; x++) if (grid.get(x, y) === E) grid.set(x, y, S);
  }

  return meta;
}

/**
 * Bespoke 2.5D depth-slice sculpting for Homeworld (Z = 0, 1, 3, 4):
 * - Camp meadow & Observatory front/back clear walkways so pressing W/S immediately shows depth layering.
 * - Demo 1 (x=550..598, Z=3): Illuminated stone bypass corridor passing directly behind the Z=2 sealed vault.
 * - Demo 2 (x=294..314 & x=448..472, Z=3): Two thin-ice water cisterns connected via CrossSlicePortals to Z=2
 *   Geothermal lava reaction zone & Hydro Vault water sensor (`hw_hydro_sensor`).
 */
function buildHomeworldDepthSlices(slices: CellularGrid[]): void {
  const z0 = slices[0];
  const z1 = slices[1];
  const z3 = slices[3];
  const z4 = slices[4];

  // Clear welcoming front/back camp terraces (x=58..164) with stone lanterns & arch framing on Z=4
  for (const g of [z0, z1, z3, z4]) {
    fillRect(g, 60, 134, 96, 21, E);
    fillRect(g, 60, 155, 96, 4, g === z0 || g === z4 ? R : A);
  }
  // Background stone ruins on Z=4 framing camp and observatory skyline
  fillRects(z4, [
    92, 122, 4, 33, R, 134, 122, 4, 33, R, 92, 118, 46, 4, R,
    96, 122, 38, 33, E,
    560, 116, 4, 36, R, 588, 116, 4, 36, R, 558, 113, 36, 3, R,
  ]);

  // Demo 1 (Z=3): Illuminated Bypass Archway directly behind Z=2 sealed vault (x=550..598, floor y=152)
  fillRects(z3, [
    550, 152, 48, 6, R,
    550, 128, 48, 24, E,
    552, 124, 44, 4, R,
    562, 124, 8, 4, G,
    580, 124, 8, 4, G,
  ]);
  // Ensure Z=1 outside the sealed vault stays blocked across the wall so players specifically use the Z=3 rear archway
  fillRects(z1, [562, 128, 26, 24, R]);

  // Demo 2A (Z=3): Geothermal Cross-Slice Thin-Ice Cistern (x=292..316, y=172..203) -> CrossSlicePortal to Z=2 lava zone
  fillRects(z3, [
    318, 192, 54, 25, E,
    318, 217, 54, 6, R,
    317, 202, 12, 2, R,
    292, 172, 25, 32, R,
    295, 175, 19, 26, E,
    295, 178, 19, 13, Q,
    295, 191, 19, 4, I,
    295, 195, 19, 6, E,
    314, 191, 3, 10, E,
  ]);

  // Demo 2B (Z=3): Hydro-Vault Cross-Slice Thin-Ice Cistern (x=448..472, y=182..206) -> CrossSlicePortal to Z=2 hw_hydro_sensor
  fillRects(z3, [
    378, 185, 70, 32, E,
    378, 217, 70, 6, R,
    448, 182, 25, 26, R,
    451, 185, 19, 19, E,
    451, 185, 19, 10, Q,
    451, 195, 19, 4, I,
    451, 199, 19, 5, E,
    448, 195, 3, 9, E,
  ]);

  z0.sleepAllChunks();
  z1.sleepAllChunks();
  z3.sleepAllChunks();
  z4.sleepAllChunks();
}

function updateHomeworldDynamic(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  animTick: number,
  loopActive: boolean
): void {
  const extras = meta.extras as unknown as HomeworldExtras;

  // Cozy campfire flames rising continuously
  if (meta.campfireX !== undefined && meta.campfireY !== undefined) {
    for (let dx = -3; dx <= 3; dx++) {
      if (Math.random() < 0.42) {
        grid.set(meta.campfireX + dx, meta.campfireY, F, undefined, 16 + ((Math.random() * 16) | 0));
      }
    }
  }

  // Mountain spring keeping the crystal brook & geothermal steam reaction continuously replenished
  if ((animTick & 3) === 0) {
    if (grid.get(extras.springX, extras.springY + 2) === E) grid.set(extras.springX, extras.springY, Q);
    if (grid.get(290, 308) === E && grid.get(290, 311) === E) grid.set(290, 308, Q);
    if (grid.get(430, 308) === E && grid.get(430, 311) === E) grid.set(430, 308, Q);
  }

  // Subtle time-linked trickle near observatory during active loop
  if (loopActive && animTick % 26 === 0) {
    const fx = extras.sandFissureX + ((animTick % 3) - 1);
    if (grid.get(fx, extras.sandFissureY) === E) grid.set(fx, extras.sandFissureY, S);
  }

  // Segmented geothermal steam updrafts in 768px back antipodal rising shaft (x = 1069..1073)
  if ((animTick & 1) === 0) {
    const off = (animTick >> 1) % 5;
    const sx = 1069 + off;
    const sx2 = 1073 - off;
    if (grid.get(sx, 586) === E) grid.set(sx, 586, T, undefined, 118);
    if (grid.get(sx2, 454) === E) grid.set(sx2, 454, T, undefined, 118);
    if (grid.get(sx, 322) === E) grid.set(sx, 322, T, undefined, 114);
  }
}

const HW_ELA_CMDS = ['#37485c', -3, -4, 2, 4, 1, -4, 2, 4, '#c26b3a', -4, -10, 8, 6, '#e8c48d', -2, -9, 4, 3, '#d6e3f0', -3, -15, 6, 5, '#4ad7e8', -3, -14, 3, 2];
const HW_TERM_CMDS = ['#566482', -5, -14, 10, 14, '#14263d', -4, -12, 8, 6, '#a0b2cc', -3, -4, 6, 2];
const HW_STATUE_CMDS = ['#5d6b8e', -6, -20, 12, 20, '#7c8cb2', -5, -22, 10, 3, '#9aaad0', -8, -24, 3, 5, 5, -24, 3, 5];
const HW_MONO_CMDS = ['rgba(72, 84, 114, 0.78)', -23, -25, 4, 24, 19, -25, 4, 24, 'rgba(116, 130, 166, 0.65)', -22, -24, 1, 22, 20, -24, 1, 22, '#566280', -5, -17, 10, 17, '#f5c26b', -1, -13, 2, 2, '#6de8f5', -3, -10, 1, 1, 2, -11, 1, 1, 1, -7, 1, 1];
const HW_SUN_CMDS = ['#4c4666', -5, -15, 10, 15, '#7e769c', -4, -17, 8, 2];
const HW_DERRICK_CMDS = ['#6c4932', -8, -10, 2, 10, 6, -10, 2, 10, -6, -20, 2, 11, 4, -20, 2, 11, -4, -28, 2, 9, 2, -28, 2, 9, '#8b6142', -6, -12, 12, 2, -4, -21, 8, 2, -5, -29, 10, 2, 3, -26, 36, 2, '#9aa8ba', -1, -27, 2, 2, 37, -26, 2, 2, '#cfd9e8', 0, -25, 1, 23];
const HW_DERRICK_STELE_CMDS = ['#4b4466', -5, -15, 10, 15, '#7e70a3', -4, -17, 8, 2, '#ff9854', -3, -12, 2, 2, '#ffd86b', 1, -12, 2, 2, '#6ef2ff', -3, -8, 2, 2, '#c898ff', 1, -8, 2, 2, '#ffe598', -2, -4, 5, 1];

function renderHomeworldProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const extras = meta.extras as unknown as HomeworldExtras;
  const animTick = state.animTick;

  for (const tree of extras.trees) {
    const p = worldToScreen(tree.x, tree.y);
    if (!p.visible) continue;
    const bx = Math.round(p.sx), by = Math.round(p.sy);
    ctx.fillStyle = '#5a3a26';
    ctx.fillRect(bx - 1, by - 5, 3, 5);
    ctx.fillStyle = '#25553b';
    for (let tier = 0; tier < 3; tier++) {
      const tw = 9 - tier * 2;
      ctx.fillRect(bx - (tw >> 1), by - 8 - tier * 5, tw, 4);
    }
    ctx.fillStyle = '#387b53';
    ctx.fillRect(bx - 1, by - tree.height + 2, 3, 3);
  }

  for (const lamp of extras.lanterns) {
    const p = worldToScreen(lamp.x, lamp.y);
    if (!p.visible) continue;
    const lx = Math.round(p.sx), ly = Math.round(p.sy);
    ctx.fillStyle = '#6c4b34';
    ctx.fillRect(lx, ly - 10, 2, 10);
    ctx.fillRect(lx, ly - 10, 4, 1);
    ctx.fillStyle = ((animTick + lamp.x) & 15) > 2 ? '#ffd978' : '#e0a246';
    ctx.fillRect(lx + 3, ly - 9, 2, 2);
  }

  if (meta.campfireX !== undefined && meta.campfireY !== undefined) {
    const cf = worldToScreen(meta.campfireX, meta.campfireY - 3);
    if (cf.visible) {
      drawRadialGlow(ctx, cf.sx, cf.sy, 2, 24 + Math.sin(animTick * 0.16) * 3, 'rgba(255, 190, 86, 0.34)', 'rgba(255, 120, 30, 0)');
    }
  }

  // NPC: Navigator Ela (uses Blender sprite atlas if ready, else procedural pixel art)
  const npc = worldToScreen(126, 156);
  if (npc.visible) {
    const nx = Math.round(npc.sx), ny = Math.round(npc.sy);
    if (!drawEntitySpriteIfReady(ctx, 'ella', animTick, nx, ny, 16, 1)) {
      drawRects(ctx, nx, ny, HW_ELA_CMDS);
    }
    const bob = Math.round(Math.sin(animTick * 0.08));
    ctx.fillStyle = '#ffe082';
    ctx.fillRect(nx, ny - 20 + bob, 1, 3);
    ctx.fillRect(nx, ny - 16 + bob, 1, 1);
  }

  drawMiniStele(ctx, worldToScreen, animTick, 334, 217, '#4e5b7d', null, '#7bf0ff', '#7bf0ff', undefined, undefined, 13);
  drawFreqStele(ctx, worldToScreen, animTick, 266, 190, 'rgba(255, 164, 72, 0.42)', 'rgba(255, 110, 40, 0)', '#5c4b6e', '#8b729c', '#ffd87a', '#ff8c42', '#7efcff', 'tri');

  // Observatory Dome Star-Chart Lamp
  const lampSensor = meta.sensors.find((s) => s.id === 'obs_sand_lamp');
  const dome = worldToScreen(445, 98);
  if (dome.visible && lampSensor && (lampSensor.active || lampSensor.ratio > 0.15)) {
    const dx = Math.round(dome.sx), dy = Math.round(dome.sy);
    const intensity = lampSensor.active ? 1 : lampSensor.ratio * 0.55;
    const rad = lampSensor.active ? 22 + Math.sin(animTick * 0.12) * 3 : 12;
    const grad = ctx.createRadialGradient(dx, dy, 1, dx, dy, rad);
    grad.addColorStop(0, `rgba(128, 248, 255, ${(0.55 * intensity).toFixed(2)})`);
    grad.addColorStop(0.5, `rgba(255, 214, 110, ${(0.28 * intensity).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(94, 230, 230, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(dx - rad, dy - rad, rad * 2, rad * 2);
    if (lampSensor.active) {
      ctx.fillStyle = '#fff3b8';
      ctx.fillRect(dx - 1, dy - 1, 2, 2);
      ctx.fillStyle = '#8efcff';
      ctx.fillRect(dx - 8, dy + 1, 1, 1);
      ctx.fillRect(dx + 7, dy - 2, 1, 1);
      ctx.fillRect(dx + 4, dy + 3, 1, 1);
      ctx.fillRect(dx - 5, dy - 4, 1, 1);
    }
  }

  // Launch Code Terminal inside Observatory (452, 152)
  const term = worldToScreen(452, 152);
  if (term.visible) {
    const tx = Math.round(term.sx), ty = Math.round(term.sy);
    drawRects(ctx, tx, ty, HW_TERM_CMDS);
    ctx.fillStyle = (animTick & 16) < 10 ? '#ffd86b' : '#5ee6e6';
    ctx.fillRect(tx - 3, ty - 11, 6, 1);
    ctx.fillRect(tx - 3, ty - 9, 4, 1);
  }

  // Ancient Memory Statue inside Inner Sanctum (513, 148)
  const statue = worldToScreen(513, 148);
  if (statue.visible) {
    const sx = Math.round(statue.sx), sy = Math.round(statue.sy);
    if (!drawEntitySpriteIfReady(ctx, 'statue', animTick, sx, sy, 24, 1)) {
      drawRects(ctx, sx, sy, HW_STATUE_CMDS);
    }
    const coreTaken = (state.relicMask & 1) !== 0;
    const activeGlow = !coreTaken && (state.statueLinked || state.memoryPulse > 0);
    ctx.fillStyle = coreTaken ? '#1d2438' : activeGlow ? '#6cf7ff' : (animTick & 31) < 16 ? '#a97fff' : '#59428a';
    ctx.fillRect(sx - 4, sy - 16, 2, 2);
    ctx.fillRect(sx + 2, sy - 16, 2, 2);
    ctx.fillRect(sx - 1, sy - 13, 2, 2);
    if (activeGlow) {
      drawRadialGlow(ctx, sx, sy - 14, 2, 20, 'rgba(108, 247, 255, 0.34)', 'rgba(108, 247, 255, 0)');
      ctx.fillStyle = (animTick & 15) < 8 ? '#d6ffff' : '#5ee6e6';
      ctx.fillRect(sx, sy - 8, 1, 3);
      ctx.fillRect(sx - 1, sy - 7, 3, 1);
    }
  }

  if (state.memoryPulse > 0) {
    const statuePos = worldToScreen(513, 134);
    const t = 1 - state.memoryPulse / 2.4;
    const r = t * 240;
    ctx.save();
    ctx.strokeStyle = `rgba(110, 244, 255, ${(1 - t) * 0.85})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(statuePos.sx, statuePos.sy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(175, 130, 255, ${(1 - t) * 0.65})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(statuePos.sx, statuePos.sy, Math.max(0, r - 18), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawMiniStele(ctx, worldToScreen, animTick, 575, 152, '#4d5d80', '#8fa8d4', '#7efcff', '#ffd878');
  drawRectsAt(ctx, worldToScreen, 624, 148, HW_MONO_CMDS);
  drawHollowStele(ctx, worldToScreen, animTick, 504, 217, state.isStrongLit(504, 208), 'rgba(180,140,255,.46)', 'rgba(110,80,210,0)', '#4f466e', '#8b74b8', '#dfc4ff');

  // Sunwell Light Sanctum Phosphorescent Ancient Stele (626, 209)
  const sunStele = worldToScreen(626, 209);
  if (sunStele.visible) {
    const sx = Math.round(sunStele.sx), sy = Math.round(sunStele.sy);
    drawRadialGlow(ctx, sx, sy - 9, 1, 14 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 224, 126, 0.34)', 'rgba(255, 190, 80, 0)');
    drawRects(ctx, sx, sy, HW_SUN_CMDS);
    ctx.fillStyle = (animTick & 15) < 8 ? '#fff6c8' : '#ffd25c';
    ctx.fillRect(sx, sy - 13, 1, 5);
    ctx.fillRect(sx - 2, sy - 11, 5, 1);
    ctx.fillStyle = '#8efcff';
    ctx.fillRect(sx - 2, sy - 6, 5, 1);
    ctx.fillRect(sx - 1, sy - 4, 3, 1);
  }

  // Ancient Borehole Derrick & Sand-Scale Counterweight Hoist (880, 152)
  const derrick = worldToScreen(880, 152);
  if (derrick.visible) {
    const dx = Math.round(derrick.sx), dy = Math.round(derrick.sy);
    let hoistActive = false;
    for (let i = 0; i < meta.sensors.length; i++) {
      if (meta.sensors[i].id === 'hw_derrick_sand_sensor') { hoistActive = meta.sensors[i].active; break; }
    }
    drawRects(ctx, dx, dy, HW_DERRICK_CMDS);
    const counterDrop = hoistActive ? 16 : 6;
    ctx.fillStyle = '#cfd9e8';
    ctx.fillRect(dx - 9, dy - 26, 1, counterDrop);
    ctx.fillStyle = hoistActive ? '#7efcff' : '#c9934c';
    ctx.fillRect(dx - 11, dy - 26 + counterDrop, 5, 4);
    ctx.fillStyle = hoistActive
      ? ((animTick & 15) < 8 ? '#9cfcff' : '#50d8e8')
      : ((animTick & 31) < 16 ? '#ffd87a' : '#d68f3c');
    ctx.fillRect(dx - 1, dy - 31, 2, 2);
  }

  drawMiniStele(ctx, worldToScreen, animTick, 292, 392, '#4c526e', '#7b82a3', '#8efcff', '#ffd878');

  const derrickStele = worldToScreen(868, 210);
  if (derrickStele.visible) {
    const sx = Math.round(derrickStele.sx), sy = Math.round(derrickStele.sy);
    drawRadialGlow(ctx, sx, sy - 9, 1, 14 + Math.sin(animTick * 0.1) * 2, 'rgba(210, 152, 255, 0.3)', 'rgba(130, 88, 220, 0)');
    drawRects(ctx, sx, sy, HW_DERRICK_STELE_CMDS);
  }

  drawUpdraftRibbons(ctx, worldToScreen, animTick, 1071, 480, 736, 224, 'rgba(255, 214, 128, 0.28)', 1.4);
  drawCoreStele(ctx, worldToScreen, animTick, 1092, 206, 'rgba(255, 196, 98, 0.38)', 'rgba(255, 140, 52, 0)', '#534a6b', '#8c7ca6', '#ffe598', '#ffad54', '#8efcff', 'ring');
  drawUpgradePedestal(ctx, worldToScreen, animTick, 1154, 206, (state.upgradeMask & UPGRADE_BIT_THRUSTER) !== 0, 'thruster_booster');
}

export const HOMEWORLD_DEF: PlanetDefinition = {
  id: 'homeworld',
  name: '壁炉星',
  shortName: '壁炉星',
  width: HOMEWORLD_W,
  height: HOMEWORLD_H,
  gravityScale: 1.0,
  mantleStartY: 241,
  hasAtmosphere: true,
  surfaceAtmoMaxY: 164,
  theme: HOMEWORLD_THEME,
  build: buildHomeworld,
  buildDepthSlices: buildHomeworldDepthSlices,
  createMeta: createHomeworldMeta,
  updateDynamic: updateHomeworldDynamic,
  renderProps: renderHomeworldProps,
};
