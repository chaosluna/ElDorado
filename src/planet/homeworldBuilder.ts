import { CellularGrid, DEFAULT_PLANET_THEME } from './cellularGrid';
import { Material } from './materials';
import { drawHollowStele, drawRadialGlow, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
import {
  mkDoor,
  mkInteract,
  mkVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

export const HOMEWORLD_W = 1440;
export const HOMEWORLD_H = 480;

interface HomeworldExtras {
  sandFissureX: number;
  sandFissureY: number;
  springX: number;
  springY: number;
  lanterns: Array<{ x: number; y: number }>;
  trees: Array<{ x: number; y: number; height: number }>;
}

function computeSurfaceY(w: number): Int16Array {
  const surfaceY = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 720-periodic base wave guarantees 0px shift on front [0, 720) & seamless wrap at x = 720 and x = 1440 <-> 0
    const theta = (x / 720) * Math.PI * 2;
    let y = 155 + Math.sin(theta) * 5 + Math.cos(theta * 2) * 3.5 + Math.sin(theta * 3) * 1.5;

    if (x >= 56 && x <= 144) {
      y = lerpZone(x, 56, 144, 14, y, 156); // Campfire meadow
    } else if (x >= 166 && x <= 246) {
      y = lerpZone(x, 166, 246, 12, y, 154); // Launch pad
    } else if (x >= 382 && x <= 558) {
      y = lerpZone(x, 382, 558, 14, y, 152); // Observatory plateau
    } else if (x >= 594 && x <= 656) {
      y = lerpZone(x, 594, 656, 12, y, 148); // Ruin overlook
    } else if (x >= 836 && x <= 924) {
      y = lerpZone(x, 836, 924, 14, y, 152); // Back continent: Ancient Borehole Derrick
    } else if (x >= 990 && x <= 1156) {
      y = lerpZone(x, 990, 1156, 16, y, 152); // Back continent: Sunken Star Basin sealed ruin
    } else if (x >= 1240 && x <= 1330) {
      y = lerpZone(x, 1240, 1330, 14, y, 150); // Back continent: Eastern meadow overlook
    }

    surfaceY[x] = Math.round(y);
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
        if (!onlyEmpty || grid.get(x, y) === Material.EMPTY) {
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
    mkVent('vent_hw_mantle', 360, 320, 24, '古代补氧晶簇 · 深地幔暗窟'),
    mkVent('vent_hw_back', 1052, 206, 24, '古代补氧晶簇 · 沉星遗迹'),
  ];

  const sensors: PixelSensorRegion[] = [
    {
      id: 'obs_sand_lamp',
      x: 414,
      y: 152,
      w: 22,
      h: 6,
      targetMaterials: [Material.SAND],
      threshold: 105,
      releaseThreshold: 88,
      latch: true,
      label: '观测站试验感应皿',
      conduitPoints: [
        { x: 425, y: 152 },
        { x: 425, y: 112 },
        { x: 445, y: 100 },
      ],
      gaugeX: 410,
      gaugeY: 152,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hw_hydro_sensor',
      x: 445,
      y: 218,
      w: 30,
      h: 7,
      targetMaterials: [Material.WATER],
      threshold: 42,
      releaseThreshold: 30,
      latch: true,
      label: '沉沙水感皿',
      conduitPoints: [
        { x: 475, y: 220 },
        { x: 481, y: 220 },
        { x: 481, y: 216 },
      ],
      gaugeX: 476,
      gaugeY: 216,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hw_sunwell_light',
      x: 658,
      y: 180,
      w: 10,
      h: 10,
      targetMaterials: [],
      sensorKind: 'light',
      threshold: 100,
      releaseThreshold: 35,
      chargeSeconds: 0.5,
      dischargeSeconds: 0.7,
      latch: false,
      label: '日晷光敏晶皿',
      conduitPoints: [
        { x: 658, y: 185 },
        { x: 644, y: 185 },
      ],
      gaugeX: 671,
      gaugeY: 196,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
  ];

  const doors = [
    mkDoor('obs_east_gate', 538, 128, 5, 24, [], 'AND', true),
    mkDoor('hw_hydro_gate', 480, 193, 4, 24, ['hw_hydro_sensor']),
    mkDoor('hw_light_gate', 642, 184, 4, 25, ['hw_sunwell_light']),
    mkDoor('hw_antipode_gate', 1030, 128, 4, 24, [], 'AND', true),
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
    mkInteract('ruin_chronicle', 624, 148, 24, '太阳系星图残碑'),
    mkInteract('hw_hollow_tablet', 504, 217, 24, '沉沙密室 · 碎空奇点残碑'),
    mkInteract('hw_sunwell_stele', 626, 209, 22, '日晷密室 · 星光刻铭碑'),
    mkInteract('hw_core_stele', 1092, 206, 24, '沉星遗迹 · 莱拉钻心碑'),
  ];

  const lanterns = [
    { x: 64, y: surfaceY[64] },
    { x: 156, y: surfaceY[156] },
    { x: 262, y: surfaceY[262] },
    { x: 378, y: surfaceY[378] },
    { x: 564, y: surfaceY[564] },
    { x: 705, y: surfaceY[705] },
    { x: 18, y: surfaceY[18] },
    { x: 854, y: surfaceY[854] },
    { x: 1018, y: surfaceY[1018] },
    { x: 1138, y: surfaceY[1138] },
    { x: 1294, y: surfaceY[1294] },
  ];

  const trees = [
    { x: 40, y: surfaceY[40], height: 22 },
    { x: 52, y: surfaceY[52], height: 17 },
    { x: 146, y: surfaceY[146], height: 20 },
    { x: 254, y: surfaceY[254], height: 18 },
    { x: 576, y: surfaceY[576], height: 21 },
    { x: 713, y: surfaceY[713], height: 19 },
    { x: 768, y: surfaceY[768], height: 21 },
    { x: 816, y: surfaceY[816], height: 18 },
    { x: 948, y: surfaceY[948], height: 22 },
    { x: 1188, y: surfaceY[1188], height: 20 },
    { x: 1264, y: surfaceY[1264], height: 23 },
    { x: 1368, y: surfaceY[1368], height: 19 },
  ];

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
    interactables,
    sensors,
    doors,
    coreTransitZone: {
      bandTopY: 403,
      triggerY: 466,
      antipodeShiftX: HOMEWORLD_W * 0.5,
      glowRGB: [255, 184, 88],
    },
    extras: extras as unknown as Record<string, unknown>,
  };
}

/**
 * Builds the seamless horizontally wrapping Homeworld ("壁炉星") pixel map (720 x 256).
 * Preserves all Sprint 1 fixes while deepening the Geothermal Cavern & adding the Flame Vein Alcove (▲-04).
 */
export function buildHomeworld(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeSurfaceY(w);

  // 1. Fill planetary strata: Grass -> Soil -> Deep Bedrock Mantle (front y < 240 pixel-identical to v0.5!)
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    const bedStart = 238 + ((Math.sin((x / 720) * Math.PI * 10) * 2) | 0);
    for (let y = sy; y < h; y++) {
      if (y >= bedStart) {
        grid.set(x, y, Material.BEDROCK);
      } else if (y === sy || y === sy + 1) {
        grid.set(x, y, Material.GRASS);
      } else {
        grid.set(x, y, Material.SOIL);
      }
    }
  }

  // 2. Campfire Meadow details (x = 104, y = 156)
  fr(96, 155, 17, 3, Material.RUIN_STONE);
  fr(99, 154, 11, 2, Material.WOOD);
  fr(72, 154, 10, 2, Material.WOOD);

  // 3. Launch Pad & Steps (x = 176..234, deck y = 149)
  fr(176, 149, 58, 6, Material.RUIN_STONE);
  fr(182, 148, 46, 1, Material.WOOD);
  fr(171, 151, 5, 4, Material.RUIN_STONE);
  fr(167, 153, 4, 3, Material.RUIN_STONE);
  fr(234, 151, 5, 4, Material.RUIN_STONE);
  fr(239, 153, 4, 3, Material.RUIN_STONE);

  // 4. Crystal Brook & Deepened Geothermal Cavern + Hidden Flame Vein Alcove (x = 241..376)
  for (let x = 278; x <= 332; x++) {
    const distFromCenter = Math.abs(x - 305) / 27;
    const basinDepth = Math.round((1 - distFromCenter * distFromCenter) * 11);
    const floorY = 154 + basinDepth;
    for (let y = 148; y < floorY; y++) {
      grid.set(x, y, y >= 156 ? Material.WATER : Material.EMPTY);
    }
    grid.set(x, floorY, Material.RUIN_STONE);
    grid.set(x, floorY + 1, Material.RUIN_STONE);
  }

  // Footbridge arching over the brook (with smooth west approach steps from y=160 -> 157 -> 154 -> 151)
  fr(265, 157, 4, 4, Material.RUIN_STONE);
  fr(269, 154, 5, 6, Material.RUIN_STONE);
  fr(272, 151, 62, 2, Material.WOOD);
  fr(274, 153, 4, 4, Material.RUIN_STONE);
  fr(332, 153, 5, 4, Material.RUIN_STONE);
  fr(332, 152, 6, 1, Material.WOOD);

  // Deepened Geothermal Cavern main hall (x = 282..372, y = 168..231)
  fr(282, 168, 91, 64, Material.EMPTY);
  // Protective indestructible shell around cavern
  fr(279, 190, 3, 45, Material.RUIN_STONE); // Lower west wall beneath Flame Vein Alcove
  fr(373, 168, 3, 67, Material.RUIN_STONE); // East cavern wall
  fr(279, 232, 97, 8, Material.BEDROCK); // Deep bedrock cavern floor

  // Hidden West-Upper "Flame Vein Alcove" (焰脉密龛: x = 244..281, y = 168..189, headroom 22px >= 20px!)
  fr(241, 164, 41, 4, Material.RUIN_STONE); // Ceiling (stays below surface y ~ 155, flush with brook underside!)
  fr(241, 164, 3, 31, Material.RUIN_STONE); // West back wall
  fr(241, 190, 41, 5, Material.RUIN_STONE); // Solid floor at y = 190
  fr(244, 168, 38, 22, Material.EMPTY); // Open interior facing steam column with zero lip snag!

  // Hanging ancient stone arch/baffle between east platform & steam chamber (x = 318..322, y = 168..195)
  // Leaves 21px headroom (y = 196..216) for walking onto basalt bridge while preventing diagonal jetpack cheese into alcove!
  fr(318, 168, 5, 28, Material.RUIN_STONE);

  // Thin ice window in the ceiling separating brook water above from lava pool below!
  for (let x = 297; x <= 313; x++) {
    for (let y = 163; y <= 168; y++) {
      grid.set(x, y, Material.THIN_ICE);
    }
  }

  // Glowing Lava Pool inside west cavern basin (x = 282..322, y = 223..231)
  fr(282, 223, 41, 9, Material.LAVA);

  // Raised ancient stone platform on east side of cavern for Geothermal Stele & Cavern Oxygen Crystal (y = 217)
  fr(323, 217, 50, 15, Material.RUIN_STONE);
  // Smooth 3px step down toward basalt bridge surface (y = 223 -> 220 -> 217)
  fr(321, 220, 2, 12, Material.RUIN_STONE);

  // Wide gently sloped cavern access shaft (y = 148..217, horizontal width >= 28px per row!)
  for (let sy = 148; sy < 217; sy++) {
    const dy = Math.max(0, sy - 150);
    const leftX = 340 - Math.floor(dy * 0.12);
    const rightX = 372;
    for (let x = leftX; x <= rightX; x++) {
      grid.set(x, sy, Material.EMPTY);
    }
  }
  // Wide open throat into the stele chamber (y = 192..216 -> 25px headroom)
  fr(332, 192, 41, 25, Material.EMPTY);

  // Two well-spaced climbable ancient stone terrace steps on east wall of shaft (>=20px clear headroom everywhere!)
  // Each leaves >= 26px open shaft to the left, effortlessly climbable to the surface without head-bonking!
  fr(364, 194, 9, 2, Material.RUIN_STONE); // 21px clear headroom above cavern floor (y=196..216)
  fr(364, 172, 9, 2, Material.RUIN_STONE); // 20px clear headroom above step 1 (y=174..193); 20px below surface rim y=152 (shaft O2 vent sits here)

  // 4.5 v0.35 Optional Secondary Chamber — Subterranean Sand-Displacement Hydro Vault (x = 373..524, y = 180..235)
  // Completely below Observatory floor (y=152..163) with zero interference on prelude/mainline!
  fr(376, 180, 148, 56, Material.RUIN_STONE); // Protective indestructible shell
  fr(376, 185, 144, 32, Material.EMPTY); // Main hall & inner vault (32px headroom >= 20px!)
  // Meltable THIN_ICE entrance curtain in Geothermal Cavern east wall (x = 373..374, y = 194..216 -> 23px tall >= 20px!)
  fr(373, 194, 2, 23, Material.THIN_ICE);
  fr(375, 194, 1, 23, Material.EMPTY);
  // High-efficiency Sand-Displacement Pool (x = 418..441 -> 24px wide, water filled flush to weir crest y=218!)
  // Contained at t=0 (0 pre-spill), then every sprayed sand grain immediately displaces water EAST over y=217 weir!
  fr(418, 217, 24, 13, Material.EMPTY);
  fr(418, 221, 3, 9, Material.RUIN_STONE); // Smooth 4px west swim-out step
  fr(439, 221, 3, 9, Material.RUIN_STONE); // Smooth 3px east swim-out step
  for (let y = 218; y <= 229; y++) {
    for (let x = 418; x <= 441; x++) {
      if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.WATER);
    }
  }
  // Weir divider stone (x = 442..444, top y=218 flush with pool water -> open channel y=217 spills cleanly east!)
  fr(442, 217, 3, 1, Material.EMPTY);
  fr(442, 218, 3, 14, Material.RUIN_STONE);
  // Water Sensor Basin (`hw_hydro_sensor`: x = 445..474, y = 218..224 -> 30x7 recessed dish with smooth 3px walk ledges)
  fr(445, 217, 30, 8, Material.EMPTY);
  fr(445, 221, 3, 4, Material.RUIN_STONE);
  fr(472, 221, 3, 4, Material.RUIN_STONE);
  // Gate lintel above `hw_hydro_gate` (x = 480..483, y = 185..192; doorway y = 193..216 -> 24px headroom!)
  fr(480, 185, 4, 8, Material.RUIN_STONE);
  // Local golden sand mound (~200 grains at x=390..407, leaving clear firing deck x=408..417 right beside pool!)
  for (let y = 200; y < 217; y++) {
    const p = (y - 200) / 17;
    const hw = Math.round(3 + p * 6);
    for (let x = 398 - hw; x <= 398 + hw; x++) {
      if (x >= 390 && x <= 407 && grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  // Diggable golden sand drift in the lower cave east of the oxygen crystal (~130 grains, keeps crystal landing pad clear!)
  for (let y = 206; y < 217; y++) {
    const progress = (y - 206) / 11;
    const halfW = Math.round(3 + progress * 4);
    const cx = 356;
    for (let x = cx - halfW; x <= cx + halfW; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }
  fillCircle(grid, 378, 151, 4, Material.SAND, true);

  // 5. Village Observatory (x = 398..545, floor y = 152)
  fr(398, 152, 148, 12, Material.RUIN_STONE);
  fr(405, 111, 134, 41, Material.EMPTY);

  // Sprint 2 tutorial sand sensor dish recessed in Observatory Main Hall west floor (x = 414..435, y = 152..157)
  fr(414, 152, 22, 6, Material.EMPTY);
  // Smooth 3px walk-in/walk-out step ledges on both sides (auto step-up <= 4px works without jumping!)
  fr(414, 155, 3, 3, Material.RUIN_STONE);
  fr(433, 155, 3, 3, Material.RUIN_STONE);

  // West wall with tall entrance doorway (y = 124..151 open -> 28px headroom)
  fr(401, 110, 5, 13, Material.RUIN_STONE);
  fr(398, 121, 11, 3, Material.WOOD);

  // East wall upper lintel (doorway x=538..542, y=128..151 is managed by GridDoor `obs_east_gate`!)
  fr(538, 110, 5, 18, Material.RUIN_STONE);
  fr(535, 126, 11, 3, Material.WOOD);

  // Completely sealed indestructible RUIN_STONE roof (prevents any roof bypass / cheese)
  fr(398, 107, 148, 4, Material.RUIN_STONE);
  // Decorative arched glass dome mounted above the sealed roof
  for (let dx = -24; dx <= 24; dx++) {
    const archH = Math.round(Math.sqrt(Math.max(0, 24 * 24 - dx * dx)) * 0.65);
    const cx = 445 + dx;
    const cy = 107 - archH;
    for (let y = cy; y <= Math.min(106, cy + 2); y++) {
      grid.set(cx, y, Material.GLASS);
    }
  }
  fr(420, 104, 3, 4, Material.RUIN_STONE);
  fr(468, 104, 3, 4, Material.RUIN_STONE);
  fr(468, 97, 3, 10, Material.RUIN_STONE);
  fr(470, 96, 9, 2, Material.WOOD);

  // Exterior stone terrace steps on east wall (16px+ clear walk-through headroom above rising east grass)
  fr(546, 132, 6, 2, Material.RUIN_STONE);
  fr(546, 119, 6, 2, Material.RUIN_STONE);

  // Interior partition wall separating Main Hall from Memory Statue Sanctum (2px THIN_ICE matches all other curtains -> clean melt, no puddle trap!)
  fr(480, 111, 5, 14, Material.RUIN_STONE);
  fr(481, 125, 2, 27, Material.THIN_ICE);

  // Elevated wooden observation shelf inside main hall (30px headroom above floor -> >=20px even atop sensor-dish sand!)
  fr(409, 120, 14, 2, Material.WOOD);
  // Pedestal for Memory Statue in Inner Sanctum with smooth 2px side steps
  fr(504, 148, 18, 4, Material.RUIN_STONE);
  fr(501, 150, 3, 2, Material.RUIN_STONE);
  fr(522, 150, 3, 2, Material.RUIN_STONE);

  // 6. Sand Pile blocking the Observatory West Entrance (~480-520 grains, clears in one pass with 800-cap gun!)
  fr(384, 102, 15, 4, Material.RUIN_STONE);
  for (let y = 123; y < 152; y++) {
    const progress = (y - 123) / 29;
    const halfWidth = Math.round(4 + progress * 11);
    const cx = 402;
    for (let x = cx - halfWidth; x <= cx + halfWidth; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  // 7. Ancient Ruin Overlook & Wrap-Around Trail (x = 594..700 -> wraps seamlessly to 0..55)
  fr(594, 148, 60, 6, Material.RUIN_STONE);
  fr(598, 146, 6, 2, Material.RUIN_STONE);
  fr(644, 146, 6, 2, Material.RUIN_STONE);
  fr(600, 122, 5, 5, Material.RUIN_STONE);
  fr(643, 122, 5, 5, Material.RUIN_STONE);
  fr(598, 119, 52, 4, Material.RUIN_STONE);

  // 7.5 Subterranean Sunwell Light-Sensor Chamber (x = 596..703, y = 148..219)
  // Day: vacuum surface sand plug off the GLASS skylight to let direct skylight open hw_light_gate.
  // Night: skylight dims -> deploy Scout Beacon inside or atop the skylight to substitute for sunlight!
  fr(596, 174, 108, 46, Material.RUIN_STONE); // Protective indestructible shell
  fr(600, 178, 42, 31, Material.EMPTY); // Inner Sunwell Sanctum (31px headroom >= 20px, floor y=209)
  fr(642, 184, 4, 25, Material.EMPTY); // hw_light_gate doorway (25px tall >= 20px)
  fr(642, 178, 4, 6, Material.GLASS); // Anti-softlock crystal transom (beacon inside re-opens gate!)
  fr(646, 178, 55, 31, Material.EMPTY); // Outer Sunwell Hall (31px headroom >= 20px)
  // Sunwell skylight chimney strictly east of Ruin Overlook (x = 656..669, open sky above!)
  fr(654, 150, 2, 28, Material.RUIN_STONE);
  fr(670, 150, 2, 28, Material.RUIN_STONE);
  fr(656, 146, 14, 32, Material.EMPTY);
  fr(656, 162, 14, 2, Material.GLASS); // Transparent skylight lens holding the vacuumable sand plug
  fr(656, 150, 14, 12, Material.SAND); // Sand plug blocking skylight until vacuumed
  fr(658, 148, 10, 2, Material.SAND); // Eye-catching golden dome cap on surface
  // East entrance descent shaft (x = 674..700 -> 27px wide; steps 7px -> 20px clear shaft >= 18px!)
  fr(672, 150, 2, 28, Material.RUIN_STONE);
  fr(701, 152, 3, 68, Material.RUIN_STONE);
  fr(674, 148, 27, 61, Material.EMPTY);
  fr(694, 168, 7, 2, Material.RUIN_STONE);
  fr(694, 188, 7, 2, Material.RUIN_STONE);

  // 8. v0.6 Front Deep Mantle L3 (95% dark, y = 241..402) & L4 Warm Amber Core Band (y = 403..479)
  // Meltable THIN_ICE well hatch on Geothermal Cavern east floor (x = 351..371, y = 217..221 -> 21px >= 18px).
  // Preserves solid RUIN_STONE under geothermal_stele (334, 217), vent_cavern (346, 217), and Hydro Vault lip (372..375)!
  fr(351, 217, 21, 5, Material.THIN_ICE);
  // Open upper mantle descent throat below hatch (x = 342..371, y = 222..293 -> 30px wide)
  fr(342, 222, 30, 72, Material.EMPTY);
  fr(339, 232, 3, 12, Material.RUIN_STONE);
  fr(372, 232, 3, 12, Material.RUIN_STONE);
  fr(342, 250, 6, 2, Material.RUIN_STONE); // Climb ledge 1 (24px clear shaft)
  fr(366, 272, 6, 2, Material.RUIN_STONE); // Climb ledge 2 (24px clear shaft)

  // Mid L3 Deep Geothermal Dark Cavern (x = 320..390, y = 294..345)
  fr(320, 294, 71, 52, Material.EMPTY);
  // Platform holding deep-mantle oxygen crystal `vent_hw_mantle` (360, 320)
  fr(346, 320, 28, 5, Material.RUIN_STONE);
  fr(320, 310, 8, 2, Material.RUIN_STONE);
  fr(320, 330, 8, 2, Material.RUIN_STONE);
  // Natural deep-mantle lava pocket (safely curbed west of main drop)
  fr(322, 341, 15, 5, Material.LAVA);
  fr(337, 338, 3, 8, Material.RUIN_STONE);
  // Loose-sand side passage east of platform (x = 374..406, y = 298..345)
  fr(374, 320, 17, 5, Material.RUIN_STONE);
  fr(391, 298, 16, 48, Material.EMPTY);
  fr(376, 300, 13, 20, Material.SAND);

  // Lower L3 descent shaft + L4 Warm Amber Core Cavity (x = 338..364, y = 346..479 -> 27px wide >= 24px!)
  // Maps cleanly via +720 antipode shift into back rising well x = 1058..1084 (zero solid-rock overlap!)
  fr(338, 346, 27, 134, Material.EMPTY);
  fr(338, 366, 4, 2, Material.RUIN_STONE);
  fr(361, 386, 4, 2, Material.RUIN_STONE);

  // 9. v0.6 Back Continent "沉星盆地" (x = 720..1439) — Ancient Borehole Derrick & Sealed Antipode Ruin
  // Ancient Borehole Derrick stone pad (x = 880, y = 152)
  fr(868, 152, 25, 5, Material.RUIN_STONE);
  fr(877, 152, 7, 3, Material.WOOD);

  // Back Antipodal Rising Shaft (x = 1058..1084, y = 206..479 -> 27px wide >= 24px; exact antipode of 338..364!)
  fr(1058, 206, 27, 274, Material.EMPTY);
  // Slightly widened climb pockets in L3 section (y = 218..391) with alternating 5px ledges -> 25px clear center!
  fr(1054, 218, 35, 174, Material.EMPTY);
  for (let ly = 384, side = 0; ly >= 220; ly -= 24, side ^= 1) {
    fr(side === 0 ? 1054 : 1084, ly, 5, 2, Material.RUIN_STONE);
  }

  // Sealed Deep-Well Ruin ("沉星盆地封门遗迹", x = 1028..1120, y = 124..214)
  // Surface is completely sealed by indestructible RUIN_STONE + transparent GLASS floor window (x = 1054..1090, y = 152..155)
  // and outer-locked one-way gate `hw_antipode_gate` (x = 1030..1033, y = 128..151).
  fr(1028, 152, 92, 62, Material.RUIN_STONE);
  fr(1058, 206, 27, 12, Material.EMPTY); // Keep antipodal shaft throat open into ruin floor
  // Lower sealed ruin hall (x = 1034..1116, y = 176..205, floor y = 206 holds vent_hw_back & hw_core_stele)
  fr(1034, 176, 83, 30, Material.EMPTY);
  // Crystal skylight atrium beneath surface GLASS floor window (x = 1054..1090, y = 156..175)
  fr(1054, 156, 37, 20, Material.EMPTY);
  fr(1054, 152, 37, 4, Material.GLASS);
  // West surface gatehouse covering exit stairwell (x = 1028..1055, y = 124..155)
  fr(1028, 124, 28, 4, Material.RUIN_STONE); // Sealed indestructible roof
  fr(1030, 128, 4, 24, Material.EMPTY); // Doorway for `hw_antipode_gate` (24px tall)
  fr(1034, 128, 20, 48, Material.EMPTY); // Vertical stairwell (x = 1036..1053 -> 18px clear width >= 18px)
  fr(1054, 128, 2, 24, Material.GLASS); // Transparent east bulkhead letting surface walkers peer in
  fr(1026, 152, 10, 2, Material.RUIN_STONE); // Gate sill + 2px inner lip
  // Interior ascent steps under atrium (y = 190 & y = 176 -> 20px headroom below GLASS y = 156!)
  fr(1054, 190, 7, 2, Material.RUIN_STONE);
  fr(1054, 176, 7, 2, Material.RUIN_STONE);

  // Create metadata and sync closed GridDoors (obs_east_gate, hw_antipode_gate) before settling
  const meta = createHomeworldMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Settle initial falling sand/water cleanly (32 frames) before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 32; i++) {
    grid.step();
  }

  // Re-ensure west entrance is firmly sealed by sand after settling
  for (let y = 124; y < 152; y++) {
    for (let x = 399; x <= 407; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  return meta;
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
        grid.set(
          meta.campfireX + dx,
          meta.campfireY,
          Material.FIRE,
          undefined,
          16 + ((Math.random() * 16) | 0)
        );
      }
    }
  }

  // Mountain spring keeping the crystal brook & geothermal steam reaction continuously replenished
  if ((animTick & 3) === 0) {
    if (grid.get(extras.springX, extras.springY + 2) === Material.EMPTY) {
      grid.set(extras.springX, extras.springY, Material.WATER);
    }
  }

  // Subtle time-linked trickle near observatory during active loop
  if (loopActive && animTick % 26 === 0) {
    const fx = extras.sandFissureX + ((animTick % 3) - 1);
    if (grid.get(fx, extras.sandFissureY) === Material.EMPTY) {
      grid.set(fx, extras.sandFissureY, Material.SAND);
    }
  }

  // Gentle geothermal steam updraft in back antipodal rising shaft (x = 1069..1073)
  // Smoothly carries players from core-transit boost ceiling (~y=350) straight up into Sunken Star Basin ruin (y=206)
  if ((animTick & 1) === 0) {
    const sx = 1069 + ((animTick >> 1) % 5);
    if (grid.get(sx, 376) === Material.EMPTY) {
      grid.set(sx, 376, Material.STEAM, undefined, 118);
    }
    const sx2 = 1073 - ((animTick >> 1) % 5);
    if (grid.get(sx2, 298) === Material.EMPTY) {
      grid.set(sx2, 298, Material.STEAM, undefined, 112);
    }
  }
}

function renderHomeworldProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const extras = meta.extras as unknown as HomeworldExtras;
  const animTick = state.animTick;

  // Cozy pixel pine trees
  for (const tree of extras.trees) {
    const p = worldToScreen(tree.x, tree.y);
    if (!p.visible) continue;
    const bx = Math.round(p.sx);
    const by = Math.round(p.sy);
    ctx.fillStyle = '#5a3a26';
    ctx.fillRect(bx - 1, by - 5, 3, 5);
    ctx.fillStyle = '#25553b';
    for (let tier = 0; tier < 3; tier++) {
      const tw = 9 - tier * 2;
      const ty = by - 8 - tier * 5;
      ctx.fillRect(bx - (tw >> 1), ty, tw, 4);
    }
    ctx.fillStyle = '#387b53';
    ctx.fillRect(bx - 1, by - tree.height + 2, 3, 3);
  }

  // Trail lantern posts
  for (const lamp of extras.lanterns) {
    const p = worldToScreen(lamp.x, lamp.y);
    if (!p.visible) continue;
    const lx = Math.round(p.sx);
    const ly = Math.round(p.sy);
    ctx.fillStyle = '#6c4b34';
    ctx.fillRect(lx, ly - 10, 2, 10);
    ctx.fillRect(lx, ly - 10, 4, 1);
    const flick = ((animTick + lamp.x) & 15) > 2;
    ctx.fillStyle = flick ? '#ffd978' : '#e0a246';
    ctx.fillRect(lx + 3, ly - 9, 2, 2);
  }

  if (meta.campfireX !== undefined && meta.campfireY !== undefined) {
    const cf = worldToScreen(meta.campfireX, meta.campfireY - 3);
    if (cf.visible) {
      drawRadialGlow(ctx, cf.sx, cf.sy, 2, 24 + Math.sin(animTick * 0.16) * 3, 'rgba(255, 190, 86, 0.34)', 'rgba(255, 120, 30, 0)');
    }
  }

  // NPC: Navigator Ela
  const npc = worldToScreen(126, 156);
  if (npc.visible) {
    const nx = Math.round(npc.sx);
    const ny = Math.round(npc.sy);
    ctx.fillStyle = '#37485c';
    ctx.fillRect(nx - 3, ny - 4, 2, 4);
    ctx.fillRect(nx + 1, ny - 4, 2, 4);
    ctx.fillStyle = '#c26b3a';
    ctx.fillRect(nx - 4, ny - 10, 8, 6);
    ctx.fillStyle = '#e8c48d';
    ctx.fillRect(nx - 2, ny - 9, 4, 3);
    ctx.fillStyle = '#d6e3f0';
    ctx.fillRect(nx - 3, ny - 15, 6, 5);
    ctx.fillStyle = '#4ad7e8';
    ctx.fillRect(nx - 3, ny - 14, 3, 2);
    const bob = Math.round(Math.sin(animTick * 0.08));
    ctx.fillStyle = '#ffe082';
    ctx.fillRect(nx, ny - 20 + bob, 1, 3);
    ctx.fillRect(nx, ny - 16 + bob, 1, 1);
  }

  // Geothermal Stele inside deepened cavern (334, 217)
  const stele = worldToScreen(334, 217);
  if (stele.visible) {
    const tx = Math.round(stele.sx);
    const ty = Math.round(stele.sy);
    ctx.fillStyle = '#4e5b7d';
    ctx.fillRect(tx - 4, ty - 13, 8, 13);
    ctx.fillStyle = '#7bf0ff';
    ctx.fillRect(tx - 2, ty - 10, 4, 1);
    ctx.fillRect(tx - 1, ty - 8, 3, 1);
    ctx.fillRect(tx - 2, ty - 6, 4, 1);
  }

  // Flame Vein Frequency Stele inside hidden Flame Vein Alcove (266, 190) — ▲-04!
  const freq = worldToScreen(266, 190);
  if (freq.visible) {
    const fx = Math.round(freq.sx);
    const fy = Math.round(freq.sy);
    drawRadialGlow(ctx, fx, fy - 9, 1, 16 + Math.sin(animTick * 0.12) * 2.5, 'rgba(255, 164, 72, 0.42)', 'rgba(255, 110, 40, 0)');

    ctx.fillStyle = '#5c4b6e';
    ctx.fillRect(fx - 5, fy - 16, 10, 16);
    ctx.fillStyle = '#8b729c';
    ctx.fillRect(fx - 4, fy - 18, 8, 2);
    // Glowing ▲ flame-vein frequency glyph
    const glow = (animTick & 15) < 8 ? '#ffd87a' : '#ff8c42';
    ctx.fillStyle = glow;
    ctx.fillRect(fx, fy - 13, 1, 1);
    ctx.fillRect(fx - 1, fy - 12, 3, 1);
    ctx.fillRect(fx - 2, fy - 11, 5, 1);
    ctx.fillStyle = '#7efcff';
    ctx.fillRect(fx - 2, fy - 7, 5, 1);
    ctx.fillRect(fx - 1, fy - 5, 3, 1);
  }

  // Observatory Dome Star-Chart Lamp (lights up brightly when tutorial sand sensor dish is filled!)
  const lampSensor = meta.sensors.find((s) => s.id === 'obs_sand_lamp');
  const dome = worldToScreen(445, 98);
  if (dome.visible && lampSensor && (lampSensor.active || lampSensor.ratio > 0.15)) {
    const dx = Math.round(dome.sx);
    const dy = Math.round(dome.sy);
    const intensity = lampSensor.active ? 1 : lampSensor.ratio * 0.55;
    const rad = lampSensor.active ? 22 + Math.sin(animTick * 0.12) * 3 : 12;
    const grad = ctx.createRadialGradient(dx, dy, 1, dx, dy, rad);
    grad.addColorStop(0, `rgba(128, 248, 255, ${(0.55 * intensity).toFixed(2)})`);
    grad.addColorStop(0.5, `rgba(255, 214, 110, ${(0.28 * intensity).toFixed(2)})`);
    grad.addColorStop(1, 'rgba(94, 230, 230, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(dx - rad, dy - rad, rad * 2, rad * 2);

    if (lampSensor.active) {
      // Twinkling hologram stars inside observatory glass dome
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
    const tx = Math.round(term.sx);
    const ty = Math.round(term.sy);
    ctx.fillStyle = '#566482';
    ctx.fillRect(tx - 5, ty - 14, 10, 14);
    ctx.fillStyle = '#14263d';
    ctx.fillRect(tx - 4, ty - 12, 8, 6);
    const glow = (animTick & 16) < 10 ? '#ffd86b' : '#5ee6e6';
    ctx.fillStyle = glow;
    ctx.fillRect(tx - 3, ty - 11, 6, 1);
    ctx.fillRect(tx - 3, ty - 9, 4, 1);
    ctx.fillStyle = '#a0b2cc';
    ctx.fillRect(tx - 3, ty - 4, 6, 2);
  }

  // Ancient Memory Statue inside Inner Sanctum (513, 148)
  const statue = worldToScreen(513, 148);
  if (statue.visible) {
    const sx = Math.round(statue.sx);
    const sy = Math.round(statue.sy);
    ctx.fillStyle = '#5d6b8e';
    ctx.fillRect(sx - 6, sy - 20, 12, 20);
    ctx.fillStyle = '#7c8cb2';
    ctx.fillRect(sx - 5, sy - 22, 10, 3);
    ctx.fillStyle = '#9aaad0';
    ctx.fillRect(sx - 8, sy - 24, 3, 5);
    ctx.fillRect(sx + 5, sy - 24, 3, 5);
    const coreTaken = (state.relicMask & 1) !== 0;
    const activeGlow = !coreTaken && (state.statueLinked || state.memoryPulse > 0);
    const eyeColor = coreTaken
      ? '#1d2438'
      : activeGlow
        ? '#6cf7ff'
        : (animTick & 31) < 16
          ? '#a97fff'
          : '#59428a';
    ctx.fillStyle = eyeColor;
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

  // Memory statue resonance ripple overlay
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

  // Star-Chart Chronicle Monolith & decorative background colonnade at Ruin Overlook (624, 148)
  const mono = worldToScreen(624, 148);
  if (mono.visible) {
    const mx = Math.round(mono.sx);
    const my = Math.round(mono.sy);
    ctx.fillStyle = 'rgba(72, 84, 114, 0.78)';
    ctx.fillRect(mx - 23, my - 25, 4, 24);
    ctx.fillRect(mx + 19, my - 25, 4, 24);
    ctx.fillStyle = 'rgba(116, 130, 166, 0.65)';
    ctx.fillRect(mx - 22, my - 24, 1, 22);
    ctx.fillRect(mx + 20, my - 24, 1, 22);

    ctx.fillStyle = '#566280';
    ctx.fillRect(mx - 5, my - 17, 10, 17);
    ctx.fillStyle = '#f5c26b';
    ctx.fillRect(mx - 1, my - 13, 2, 2);
    ctx.fillStyle = '#6de8f5';
    ctx.fillRect(mx - 3, my - 10, 1, 1);
    ctx.fillRect(mx + 2, my - 11, 1, 1);
    ctx.fillRect(mx + 1, my - 7, 1, 1);
  }

  // v0.35 Subterranean Hollow Singularity Tablet inside Hydro Vault (504, 217)
  const hTab = worldToScreen(504, 217);
  if (hTab.visible) {
    const revealed = state.isStrongLit(504, 208);
    drawHollowStele(ctx, Math.round(hTab.sx), Math.round(hTab.sy), animTick, revealed, 'rgba(180,140,255,.46)', 'rgba(110,80,210,0)', '#4f466e', '#8b74b8', '#dfc4ff');
  }

  // Sunwell Light Sanctum Phosphorescent Ancient Stele (626, 209)
  const sunStele = worldToScreen(626, 209);
  if (sunStele.visible) {
    const sx = Math.round(sunStele.sx);
    const sy = Math.round(sunStele.sy);
    drawRadialGlow(ctx, sx, sy - 9, 1, 14 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 224, 126, 0.34)', 'rgba(255, 190, 80, 0)');
    ctx.fillStyle = '#4c4666';
    ctx.fillRect(sx - 5, sy - 15, 10, 15);
    ctx.fillStyle = '#7e769c';
    ctx.fillRect(sx - 4, sy - 17, 8, 2);
    // Starlight sun-prism rune
    const glint = (animTick & 15) < 8 ? '#fff6c8' : '#ffd25c';
    ctx.fillStyle = glint;
    ctx.fillRect(sx, sy - 13, 1, 5);
    ctx.fillRect(sx - 2, sy - 11, 5, 1);
    ctx.fillStyle = '#8efcff';
    ctx.fillRect(sx - 2, sy - 6, 5, 1);
    ctx.fillRect(sx - 1, sy - 4, 3, 1);
  }

  // v0.6 Back Continent Landmark: Ancient Borehole Derrick at Sunken Star Basin west ridge (880, 152)
  const derrick = worldToScreen(880, 152);
  if (derrick.visible) {
    const dx = Math.round(derrick.sx);
    const dy = Math.round(derrick.sy);
    // Timber A-frame derrick tower & cross-braces
    ctx.fillStyle = '#6c4932';
    ctx.fillRect(dx - 8, dy - 10, 2, 10);
    ctx.fillRect(dx + 6, dy - 10, 2, 10);
    ctx.fillRect(dx - 6, dy - 20, 2, 11);
    ctx.fillRect(dx + 4, dy - 20, 2, 11);
    ctx.fillRect(dx - 4, dy - 28, 2, 9);
    ctx.fillRect(dx + 2, dy - 28, 2, 9);
    ctx.fillStyle = '#8b6142';
    ctx.fillRect(dx - 6, dy - 12, 12, 2);
    ctx.fillRect(dx - 4, dy - 21, 8, 2);
    ctx.fillRect(dx - 5, dy - 29, 10, 2);
    // Pulley wheel & plumb cable descending into sealed test bore
    ctx.fillStyle = '#9aa8ba';
    ctx.fillRect(dx - 1, dy - 27, 2, 2);
    ctx.fillStyle = '#cfd9e8';
    ctx.fillRect(dx, dy - 25, 1, 23);
    // Warm amber survey beacon atop derrick
    ctx.fillStyle = (animTick & 31) < 16 ? '#ffd87a' : '#d68f3c';
    ctx.fillRect(dx - 1, dy - 31, 2, 2);
  }

  // v0.6 Sunken Star Basin Core-Drilling Stele inside sealed ruin (1092, 206)
  const coreStele = worldToScreen(1092, 206);
  if (coreStele.visible) {
    const cx = Math.round(coreStele.sx);
    const cy = Math.round(coreStele.sy);
    drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 196, 98, 0.38)', 'rgba(255, 140, 52, 0)');
    ctx.fillStyle = '#534a6b';
    ctx.fillRect(cx - 5, cy - 16, 10, 16);
    ctx.fillStyle = '#8c7ca6';
    ctx.fillRect(cx - 4, cy - 18, 8, 2);
    // Concentric planetary core-transit rune
    const pulse = (animTick & 15) < 8 ? '#ffe598' : '#ffad54';
    ctx.fillStyle = pulse;
    ctx.fillRect(cx - 2, cy - 13, 5, 1);
    ctx.fillRect(cx - 2, cy - 9, 5, 1);
    ctx.fillRect(cx - 2, cy - 12, 1, 3);
    ctx.fillRect(cx + 2, cy - 12, 1, 3);
    ctx.fillStyle = '#8efcff';
    ctx.fillRect(cx, cy - 11, 1, 1);
    ctx.fillRect(cx - 2, cy - 6, 5, 1);
    ctx.fillRect(cx - 1, cy - 4, 3, 1);
  }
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
  theme: DEFAULT_PLANET_THEME,
  build: buildHomeworld,
  createMeta: createHomeworldMeta,
  updateDynamic: updateHomeworldDynamic,
  renderProps: renderHomeworldProps,
};
