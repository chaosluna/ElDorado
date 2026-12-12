import { CellularGrid, DEFAULT_PLANET_THEME } from './cellularGrid';
import { Material } from './materials';
import { drawHollowStele, drawRadialGlow, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
import {
  GridDoor,
  OxygenVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetInteractable,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

export const HOMEWORLD_W = 720;
export const HOMEWORLD_H = 256;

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
    const theta = (x / w) * Math.PI * 2;
    let y = 155 + Math.sin(theta) * 5 + Math.cos(theta * 2) * 3.5 + Math.sin(theta * 3) * 1.5;

    if (x >= 56 && x <= 144) {
      y = lerpZone(x, 56, 144, 14, y, 156); // Campfire meadow
    } else if (x >= 166 && x <= 246) {
      y = lerpZone(x, 166, 246, 12, y, 154); // Launch pad
    } else if (x >= 382 && x <= 558) {
      y = lerpZone(x, 382, 558, 14, y, 152); // Observatory plateau
    } else if (x >= 594 && x <= 656) {
      y = lerpZone(x, 594, 656, 12, y, 148); // Ruin overlook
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

  const oxygenVents: OxygenVent[] = [
    {
      id: 'vent_shaft',
      x: 368,
      y: 172,
      radius: 24,
      label: '古代通风口 · 斜井阶台',
      canDoze: true,
    },
    {
      id: 'vent_cavern',
      x: 346,
      y: 217,
      radius: 24,
      label: '古代补氧晶簇 · 地热腔',
      canDoze: true,
    },
    {
      id: 'vent_hydro_vault',
      x: 382,
      y: 217,
      radius: 22,
      label: '古代补氧晶簇 · 沉沙密室',
      canDoze: true,
    },
    {
      id: 'vent_hw_sunwell',
      x: 610,
      y: 209,
      radius: 22,
      label: '古代补氧晶簇 · 日晷密室',
      canDoze: true,
    },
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

  const doors: GridDoor[] = [
    {
      id: 'obs_east_gate',
      x: 538,
      y: 128,
      w: 5,
      h: 24,
      sensorIds: [],
      logic: 'AND',
      initialOpen: false,
      manualOnly: true,
      open: false,
    },
    {
      id: 'hw_hydro_gate',
      x: 480,
      y: 193,
      w: 4,
      h: 24,
      sensorIds: ['hw_hydro_sensor'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
    {
      id: 'hw_light_gate',
      x: 642,
      y: 184,
      w: 4,
      h: 25,
      sensorIds: ['hw_sunwell_light'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
  ];

  const interactables: PlanetInteractable[] = [
    {
      id: 'campfire',
      kind: 'campfire',
      x: 104,
      y: 154,
      radius: 24,
      title: '营地篝火',
    },
    {
      id: 'npc_ela',
      kind: 'npc_ela',
      x: 126,
      y: 156,
      radius: 24,
      title: '领航员 艾拉',
    },
    {
      id: 'ship',
      kind: 'ship',
      x: 205,
      y: 148,
      radius: 30,
      title: '黄金乡号飞船',
    },
    {
      id: 'homeworld_freq',
      kind: 'homeworld_freq',
      x: 266,
      y: 190,
      radius: 24,
      title: '焰脉频率碑',
    },
    {
      id: 'geothermal_stele',
      kind: 'geothermal_stele',
      x: 334,
      y: 217,
      radius: 24,
      title: '古代相变石碑',
    },
    {
      id: 'obs_sensor_stele',
      kind: 'obs_sensor_stele',
      x: 424,
      y: 152,
      radius: 17,
      title: '试验感应皿短碑',
    },
    {
      id: 'code_terminal',
      kind: 'code_terminal',
      x: 452,
      y: 152,
      radius: 22,
      title: '发射密码终端',
    },
    {
      id: 'memory_statue',
      kind: 'memory_statue',
      x: 513,
      y: 148,
      radius: 26,
      title: '古代记忆雕像',
    },
    {
      id: 'ruin_chronicle',
      kind: 'ruin_chronicle',
      x: 624,
      y: 148,
      radius: 24,
      title: '太阳系星图残碑',
    },
    {
      id: 'hw_hollow_tablet',
      kind: 'hw_hollow_tablet',
      x: 504,
      y: 217,
      radius: 24,
      title: '沉沙密室 · 碎空奇点残碑',
    },
    {
      id: 'hw_sunwell_stele',
      kind: 'hw_sunwell_stele',
      x: 626,
      y: 209,
      radius: 22,
      title: '日晷密室 · 星光刻铭碑',
    },
  ];

  const lanterns = [
    { x: 64, y: surfaceY[64] },
    { x: 156, y: surfaceY[156] },
    { x: 262, y: surfaceY[262] },
    { x: 378, y: surfaceY[378] },
    { x: 564, y: surfaceY[564] },
    { x: 705, y: surfaceY[705] },
    { x: 18, y: surfaceY[18] },
  ];

  const trees = [
    { x: 40, y: surfaceY[40], height: 22 },
    { x: 52, y: surfaceY[52], height: 17 },
    { x: 146, y: surfaceY[146], height: 20 },
    { x: 254, y: surfaceY[254], height: 18 },
    { x: 576, y: surfaceY[576], height: 21 },
    { x: 713, y: surfaceY[713], height: 19 },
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
    extras: extras as unknown as Record<string, unknown>,
  };
}

/**
 * Builds the seamless horizontally wrapping Homeworld ("壁炉星") pixel map (720 x 256).
 * Preserves all Sprint 1 fixes while deepening the Geothermal Cavern & adding the Flame Vein Alcove (▲-04).
 */
export function buildHomeworld(grid: CellularGrid): PlanetInstanceMeta {
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeSurfaceY(w);

  // 1. Fill planetary strata: Grass -> Soil -> Bedrock core
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) {
      if (y >= h - 18 + ((Math.sin((x / w) * Math.PI * 10) * 2) | 0)) {
        grid.set(x, y, Material.BEDROCK);
      } else if (y === sy || y === sy + 1) {
        grid.set(x, y, Material.GRASS);
      } else {
        grid.set(x, y, Material.SOIL);
      }
    }
  }

  // 2. Campfire Meadow details (x = 104, y = 156)
  fillRect(grid, 96, 155, 17, 3, Material.RUIN_STONE);
  fillRect(grid, 99, 154, 11, 2, Material.WOOD);
  fillRect(grid, 72, 154, 10, 2, Material.WOOD);

  // 3. Launch Pad & Steps (x = 176..234, deck y = 149)
  fillRect(grid, 176, 149, 58, 6, Material.RUIN_STONE);
  fillRect(grid, 182, 148, 46, 1, Material.WOOD);
  fillRect(grid, 171, 151, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 167, 153, 4, 3, Material.RUIN_STONE);
  fillRect(grid, 234, 151, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 239, 153, 4, 3, Material.RUIN_STONE);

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
  fillRect(grid, 265, 157, 4, 4, Material.RUIN_STONE);
  fillRect(grid, 269, 154, 5, 6, Material.RUIN_STONE);
  fillRect(grid, 272, 151, 62, 2, Material.WOOD);
  fillRect(grid, 274, 153, 4, 4, Material.RUIN_STONE);
  fillRect(grid, 332, 153, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 332, 152, 6, 1, Material.WOOD);

  // Deepened Geothermal Cavern main hall (x = 282..372, y = 168..231)
  fillRect(grid, 282, 168, 91, 64, Material.EMPTY);
  // Protective indestructible shell around cavern
  fillRect(grid, 279, 190, 3, 45, Material.RUIN_STONE); // Lower west wall beneath Flame Vein Alcove
  fillRect(grid, 373, 168, 3, 67, Material.RUIN_STONE); // East cavern wall
  fillRect(grid, 279, 232, 97, 8, Material.BEDROCK); // Deep bedrock cavern floor

  // Hidden West-Upper "Flame Vein Alcove" (焰脉密龛: x = 244..281, y = 168..189, headroom 22px >= 20px!)
  fillRect(grid, 241, 164, 41, 4, Material.RUIN_STONE); // Ceiling (stays below surface y ~ 155, flush with brook underside!)
  fillRect(grid, 241, 164, 3, 31, Material.RUIN_STONE); // West back wall
  fillRect(grid, 241, 190, 41, 5, Material.RUIN_STONE); // Solid floor at y = 190
  fillRect(grid, 244, 168, 38, 22, Material.EMPTY); // Open interior facing steam column with zero lip snag!

  // Hanging ancient stone arch/baffle between east platform & steam chamber (x = 318..322, y = 168..195)
  // Leaves 21px headroom (y = 196..216) for walking onto basalt bridge while preventing diagonal jetpack cheese into alcove!
  fillRect(grid, 318, 168, 5, 28, Material.RUIN_STONE);

  // Thin ice window in the ceiling separating brook water above from lava pool below!
  for (let x = 297; x <= 313; x++) {
    for (let y = 163; y <= 168; y++) {
      grid.set(x, y, Material.THIN_ICE);
    }
  }

  // Glowing Lava Pool inside west cavern basin (x = 282..322, y = 223..231)
  fillRect(grid, 282, 223, 41, 9, Material.LAVA);

  // Raised ancient stone platform on east side of cavern for Geothermal Stele & Cavern Oxygen Crystal (y = 217)
  fillRect(grid, 323, 217, 50, 15, Material.RUIN_STONE);
  // Smooth 3px step down toward basalt bridge surface (y = 223 -> 220 -> 217)
  fillRect(grid, 321, 220, 2, 12, Material.RUIN_STONE);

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
  fillRect(grid, 332, 192, 41, 25, Material.EMPTY);

  // Two well-spaced climbable ancient stone terrace steps on east wall of shaft (>=20px clear headroom everywhere!)
  // Each leaves >= 26px open shaft to the left, effortlessly climbable to the surface without head-bonking!
  fillRect(grid, 364, 194, 9, 2, Material.RUIN_STONE); // 21px clear headroom above cavern floor (y=196..216)
  fillRect(grid, 364, 172, 9, 2, Material.RUIN_STONE); // 20px clear headroom above step 1 (y=174..193); 20px below surface rim y=152 (shaft O2 vent sits here)

  // 4.5 v0.35 Optional Secondary Chamber — Subterranean Sand-Displacement Hydro Vault (x = 373..524, y = 180..235)
  // Completely below Observatory floor (y=152..163) with zero interference on prelude/mainline!
  fillRect(grid, 376, 180, 148, 56, Material.RUIN_STONE); // Protective indestructible shell
  fillRect(grid, 376, 185, 144, 32, Material.EMPTY); // Main hall & inner vault (32px headroom >= 20px!)
  // Meltable THIN_ICE entrance curtain in Geothermal Cavern east wall (x = 373..374, y = 194..216 -> 23px tall >= 20px!)
  fillRect(grid, 373, 194, 2, 23, Material.THIN_ICE);
  fillRect(grid, 375, 194, 1, 23, Material.EMPTY);
  // High-efficiency Sand-Displacement Pool (x = 418..441 -> 24px wide, water filled flush to weir crest y=218!)
  // Contained at t=0 (0 pre-spill), then every sprayed sand grain immediately displaces water EAST over y=217 weir!
  fillRect(grid, 418, 217, 24, 13, Material.EMPTY);
  fillRect(grid, 418, 221, 3, 9, Material.RUIN_STONE); // Smooth 4px west swim-out step
  fillRect(grid, 439, 221, 3, 9, Material.RUIN_STONE); // Smooth 3px east swim-out step
  for (let y = 218; y <= 229; y++) {
    for (let x = 418; x <= 441; x++) {
      if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.WATER);
    }
  }
  // Weir divider stone (x = 442..444, top y=218 flush with pool water -> open channel y=217 spills cleanly east!)
  fillRect(grid, 442, 217, 3, 1, Material.EMPTY);
  fillRect(grid, 442, 218, 3, 14, Material.RUIN_STONE);
  // Water Sensor Basin (`hw_hydro_sensor`: x = 445..474, y = 218..224 -> 30x7 recessed dish with smooth 3px walk ledges)
  fillRect(grid, 445, 217, 30, 8, Material.EMPTY);
  fillRect(grid, 445, 221, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 472, 221, 3, 4, Material.RUIN_STONE);
  // Gate lintel above `hw_hydro_gate` (x = 480..483, y = 185..192; doorway y = 193..216 -> 24px headroom!)
  fillRect(grid, 480, 185, 4, 8, Material.RUIN_STONE);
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
  fillRect(grid, 398, 152, 148, 12, Material.RUIN_STONE);
  fillRect(grid, 405, 111, 134, 41, Material.EMPTY);

  // Sprint 2 tutorial sand sensor dish recessed in Observatory Main Hall west floor (x = 414..435, y = 152..157)
  fillRect(grid, 414, 152, 22, 6, Material.EMPTY);
  // Smooth 3px walk-in/walk-out step ledges on both sides (auto step-up <= 4px works without jumping!)
  fillRect(grid, 414, 155, 3, 3, Material.RUIN_STONE);
  fillRect(grid, 433, 155, 3, 3, Material.RUIN_STONE);

  // West wall with tall entrance doorway (y = 124..151 open -> 28px headroom)
  fillRect(grid, 401, 110, 5, 13, Material.RUIN_STONE);
  fillRect(grid, 398, 121, 11, 3, Material.WOOD);

  // East wall upper lintel (doorway x=538..542, y=128..151 is managed by GridDoor `obs_east_gate`!)
  fillRect(grid, 538, 110, 5, 18, Material.RUIN_STONE);
  fillRect(grid, 535, 126, 11, 3, Material.WOOD);

  // Completely sealed indestructible RUIN_STONE roof (prevents any roof bypass / cheese)
  fillRect(grid, 398, 107, 148, 4, Material.RUIN_STONE);
  // Decorative arched glass dome mounted above the sealed roof
  for (let dx = -24; dx <= 24; dx++) {
    const archH = Math.round(Math.sqrt(Math.max(0, 24 * 24 - dx * dx)) * 0.65);
    const cx = 445 + dx;
    const cy = 107 - archH;
    for (let y = cy; y <= Math.min(106, cy + 2); y++) {
      grid.set(cx, y, Material.GLASS);
    }
  }
  fillRect(grid, 420, 104, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 468, 104, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 468, 97, 3, 10, Material.RUIN_STONE);
  fillRect(grid, 470, 96, 9, 2, Material.WOOD);

  // Exterior stone terrace steps on east wall (16px+ clear walk-through headroom above rising east grass)
  fillRect(grid, 546, 132, 6, 2, Material.RUIN_STONE);
  fillRect(grid, 546, 119, 6, 2, Material.RUIN_STONE);

  // Interior partition wall separating Main Hall from Memory Statue Sanctum (2px THIN_ICE matches all other curtains -> clean melt, no puddle trap!)
  fillRect(grid, 480, 111, 5, 14, Material.RUIN_STONE);
  fillRect(grid, 481, 125, 2, 27, Material.THIN_ICE);

  // Elevated wooden observation shelf inside main hall (30px headroom above floor -> >=20px even atop sensor-dish sand!)
  fillRect(grid, 409, 120, 14, 2, Material.WOOD);
  // Pedestal for Memory Statue in Inner Sanctum with smooth 2px side steps
  fillRect(grid, 504, 148, 18, 4, Material.RUIN_STONE);
  fillRect(grid, 501, 150, 3, 2, Material.RUIN_STONE);
  fillRect(grid, 522, 150, 3, 2, Material.RUIN_STONE);

  // 6. Sand Pile blocking the Observatory West Entrance (~480-520 grains, clears in one pass with 800-cap gun!)
  fillRect(grid, 384, 102, 15, 4, Material.RUIN_STONE);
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
  fillRect(grid, 594, 148, 60, 6, Material.RUIN_STONE);
  fillRect(grid, 598, 146, 6, 2, Material.RUIN_STONE);
  fillRect(grid, 644, 146, 6, 2, Material.RUIN_STONE);
  fillRect(grid, 600, 122, 5, 5, Material.RUIN_STONE);
  fillRect(grid, 643, 122, 5, 5, Material.RUIN_STONE);
  fillRect(grid, 598, 119, 52, 4, Material.RUIN_STONE);

  // 7.5 Subterranean Sunwell Light-Sensor Chamber (x = 596..703, y = 148..219)
  // Day: vacuum surface sand plug off the GLASS skylight to let direct skylight open hw_light_gate.
  // Night: skylight dims -> deploy Scout Beacon inside or atop the skylight to substitute for sunlight!
  fillRect(grid, 596, 174, 108, 46, Material.RUIN_STONE); // Protective indestructible shell
  fillRect(grid, 600, 178, 42, 31, Material.EMPTY); // Inner Sunwell Sanctum (31px headroom >= 20px, floor y=209)
  fillRect(grid, 642, 184, 4, 25, Material.EMPTY); // hw_light_gate doorway (25px tall >= 20px)
  fillRect(grid, 642, 178, 4, 6, Material.GLASS); // Anti-softlock crystal transom (beacon inside re-opens gate!)
  fillRect(grid, 646, 178, 55, 31, Material.EMPTY); // Outer Sunwell Hall (31px headroom >= 20px)
  // Sunwell skylight chimney strictly east of Ruin Overlook (x = 656..669, open sky above!)
  fillRect(grid, 654, 150, 2, 28, Material.RUIN_STONE);
  fillRect(grid, 670, 150, 2, 28, Material.RUIN_STONE);
  fillRect(grid, 656, 146, 14, 32, Material.EMPTY);
  fillRect(grid, 656, 162, 14, 2, Material.GLASS); // Transparent skylight lens holding the vacuumable sand plug
  fillRect(grid, 656, 150, 14, 12, Material.SAND); // Sand plug blocking skylight until vacuumed
  fillRect(grid, 658, 148, 10, 2, Material.SAND); // Eye-catching golden dome cap on surface
  // East entrance descent shaft (x = 674..700 -> 27px wide; steps 7px -> 20px clear shaft >= 18px!)
  fillRect(grid, 672, 150, 2, 28, Material.RUIN_STONE);
  fillRect(grid, 701, 152, 3, 68, Material.RUIN_STONE);
  fillRect(grid, 674, 148, 27, 61, Material.EMPTY);
  fillRect(grid, 694, 168, 7, 2, Material.RUIN_STONE);
  fillRect(grid, 694, 188, 7, 2, Material.RUIN_STONE);

  // Create metadata and sync closed GridDoor (obs_east_gate) before settling
  const meta = createHomeworldMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Settle initial falling sand/water cleanly (45 frames) before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 45; i++) {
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
    const activeGlow = state.statueLinked || state.memoryPulse > 0;
    const eyeColor = activeGlow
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
}

export const HOMEWORLD_DEF: PlanetDefinition = {
  id: 'homeworld',
  name: '壁炉星',
  shortName: '壁炉星',
  width: HOMEWORLD_W,
  height: HOMEWORLD_H,
  gravityScale: 1.0,
  hasAtmosphere: true,
  surfaceAtmoMaxY: 164,
  theme: DEFAULT_PLANET_THEME,
  build: buildHomeworld,
  createMeta: createHomeworldMeta,
  updateDynamic: updateHomeworldDynamic,
  renderProps: renderHomeworldProps,
};
