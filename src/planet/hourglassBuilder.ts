import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawHollowStele, drawRadialGlow, evaluateMechanisms, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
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

export const HOURGLASS_W = 720;
export const HOURGLASS_H = 240;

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
};

function computeHourglassSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const theta = (x / w) * Math.PI * 2;
    let y = 92 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 2;
    if (x >= 50 && x <= 156) {
      y = lerpZone(x, 50, 156, 12, y, 92); // Landing pad plateau
    } else if (x >= 160 && x <= 515) {
      y = lerpZone(x, 160, 515, 14, y, 92); // Temple roof desert plateau
    } else if (x >= 530 && x <= 660) {
      y = lerpZone(x, 530, 660, 14, y, 92); // Reverse funnel tower basin
    }
    sy[x] = Math.round(y);
  }
  return sy;
}

function createHourglassMeta(): PlanetInstanceMeta {
  const oxygenVents: OxygenVent[] = [
    {
      id: 'vent_hg_lower',
      x: 245,
      y: 218,
      radius: 24,
      label: '古代补氧晶簇 · 下殿',
      canDoze: false, // Deep lower hall gets buried by falling sand after 0:55
    },
    {
      id: 'vent_hg_mid',
      x: 228,
      y: 184,
      radius: 24,
      label: '古代补氧晶簇 · 中殿',
      canDoze: true,
    },
    {
      id: 'vent_hg_upper',
      x: 472,
      y: 126,
      radius: 24,
      label: '古代补氧晶簇 · 上层回廊',
      canDoze: true,
    },
    {
      id: 'vent_hg_secret',
      x: 568,
      y: 216,
      radius: 22,
      label: '古代补氧晶簇 · 沙下秘室',
      canDoze: false,
    },
  ];

  const sensors: PixelSensorRegion[] = [
    {
      id: 'hg_sand_scale',
      x: 250,
      y: 167,
      w: 40,
      h: 16,
      targetMaterials: [Material.SAND],
      threshold: 420,
      releaseThreshold: 360,
      latch: false,
      label: '左秤压重感应皿',
      conduitPoints: [
        { x: 250, y: 174 },
        { x: 245, y: 174 },
        { x: 245, y: 128 },
        { x: 326, y: 128 },
        { x: 326, y: 125 },
      ],
      gaugeX: 244,
      gaugeY: 183,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hg_hydro_sensor',
      x: 514,
      y: 217,
      w: 27,
      h: 7,
      targetMaterials: [Material.WATER],
      threshold: 80,
      releaseThreshold: 55,
      latch: true,
      label: '沙下水感皿',
      conduitPoints: [
        { x: 541, y: 219 },
        { x: 553, y: 219 },
        { x: 553, y: 215 },
      ],
      gaugeX: 545,
      gaugeY: 215,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hg_light_sensor',
      x: 485,
      y: 132,
      w: 9,
      h: 9,
      targetMaterials: [],
      sensorKind: 'light',
      threshold: 100,
      releaseThreshold: 35,
      chargeSeconds: 0.5,
      dischargeSeconds: 0.7,
      latch: false,
      label: '避沙光敏晶皿',
      conduitPoints: [
        { x: 494, y: 136 },
        { x: 498, y: 136 },
        { x: 498, y: 138 },
      ],
      gaugeX: 481,
      gaugeY: 147,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
  ];

  const doors: GridDoor[] = [
    {
      id: 'hg_vault_door_w',
      x: 244,
      y: 102,
      w: 4,
      h: 24,
      sensorIds: ['hg_sand_scale'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
    {
      id: 'hg_vault_door_e',
      x: 325,
      y: 102,
      w: 4,
      h: 24,
      sensorIds: ['hg_sand_scale'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
    {
      id: 'hg_hydro_gate',
      x: 552,
      y: 192,
      w: 4,
      h: 24,
      sensorIds: ['hg_hydro_sensor'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
    {
      id: 'hg_light_gate',
      x: 496,
      y: 138,
      w: 4,
      h: 20,
      sensorIds: ['hg_light_sensor'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
  ];

  const interactables: PlanetInteractable[] = [
    {
      id: 'ship',
      kind: 'ship',
      x: 95,
      y: 92,
      radius: 30,
      title: '黄金乡号飞船',
    },
    {
      id: 'hg_obs_stele',
      kind: 'hg_obs_stele',
      x: 136,
      y: 92,
      radius: 24,
      title: '沙漏星先民观测碑',
    },
    {
      id: 'hg_guide_stele',
      kind: 'hg_guide_stele',
      x: 468,
      y: 216,
      radius: 24,
      title: '导沙实验手记碑',
    },
    {
      id: 'hg_freq_stele',
      kind: 'hg_freq_stele',
      x: 286,
      y: 126,
      radius: 24,
      title: '流沙频率碑（◆-19）',
    },
    {
      id: 'hg_tower_scroll',
      kind: 'hg_tower_scroll',
      x: 604,
      y: 108,
      radius: 24,
      title: '先民时间回溯残卷',
    },
    {
      id: 'hg_hollow_seal',
      kind: 'hg_hollow_seal',
      x: 588,
      y: 216,
      radius: 24,
      title: '沙下秘室 · 碎空引力碑文',
    },
    {
      id: 'hg_light_stele',
      kind: 'hg_light_stele',
      x: 538,
      y: 158,
      radius: 22,
      title: '流沙光鉴密室 · 先民光棱刻铭',
    },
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
    interactables,
    sensors,
    doors,
    extras: {
      sandfallX: 348,
      sandfallY: 92,
      lastElapsedSec: 0,
    },
  };
}

/**
 * Builds Hourglass Planet ("沙漏星 · 流沙神殿", 720 x 240) at t = 0s.
 * All passages strictly obey >=20px headroom, >=18px vertical shaft, and >=24px sloped shaft clearance.
 */
export function buildHourglass(grid: CellularGrid): PlanetInstanceMeta {
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeHourglassSurfaceY(w);

  // 1. Base desert sandstone strata (SOIL + deep BEDROCK)
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) {
      if (y >= 224) {
        grid.set(x, y, Material.BEDROCK);
      } else {
        grid.set(x, y, Material.SOIL);
      }
    }
  }

  // Decorative loose golden surface sand patches (outside key doors)
  for (let x = 0; x < 54; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }
  for (let x = 668; x < w; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }

  // 2. Landing Pad & Observation Stele Terrace (x = 64..150, y = 92)
  fillRect(grid, 64, 92, 86, 6, Material.RUIN_STONE);
  fillRect(grid, 72, 91, 46, 1, Material.WOOD);
  fillRect(grid, 59, 94, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 150, 94, 5, 4, Material.RUIN_STONE);

  // 3. Protective Temple Outer Skeleton (indestructible RUIN_STONE shell)
  fillRect(grid, 198, 94, 306, 134, Material.RUIN_STONE);

  // 4. Level 3 — Lower Hall / 下殿 (x = 204..496, y = 188..223, headroom 36px)
  fillRect(grid, 204, 188, 292, 36, Material.EMPTY);
  // Lower Hall West Oxygen Crystal Platform (y = 218, stepped smoothly)
  fillRect(grid, 228, 218, 36, 6, Material.RUIN_STONE);
  fillRect(grid, 224, 221, 4, 3, Material.RUIN_STONE);
  fillRect(grid, 264, 221, 4, 3, Material.RUIN_STONE);
  // Lower Hall East Guide Stele Platform (y = 216, smooth <=3px terraced steps so vacuuming east never snags!)
  fillRect(grid, 430, 216, 66, 8, Material.RUIN_STONE);
  fillRect(grid, 426, 219, 4, 5, Material.RUIN_STONE);
  fillRect(grid, 422, 221, 4, 3, Material.RUIN_STONE);
  fillRect(grid, 418, 223, 4, 1, Material.RUIN_STONE);

  // 4.5 v0.35 Optional Secondary Chamber — Early-Window Sub-Temple Hydro Vault (x = 496..608, y = 160..227)
  // Situated completely east of Lower Hall & well below Reverse Funnel Tower shortcut gallery (y=108..130)
  fillRect(grid, 500, 160, 108, 68, Material.RUIN_STONE);
  fillRect(grid, 500, 185, 52, 31, Material.EMPTY); // Main gallery (31px headroom >= 20px!)
  // Meltable THIN_ICE entrance curtain in Lower Hall east wall (x = 497..498, y = 192..215 -> 24px tall >= 20px!)
  fillRect(grid, 496, 192, 4, 24, Material.EMPTY);
  fillRect(grid, 497, 192, 2, 24, Material.THIN_ICE);
  // Sealed overhead glacial pocket (x = 514..540, y = 164..179) over THIN_ICE plug (y = 180..184)
  fillRect(grid, 514, 164, 27, 16, Material.EMPTY);
  fillRect(grid, 514, 168, 27, 12, Material.WATER); // ~324 water pixels
  fillRect(grid, 521, 180, 13, 5, Material.THIN_ICE);
  // Recessed Water Sensor Basin (`hg_hydro_sensor`: x = 514..540, y = 217..223) with smooth 3px walk ledges
  fillRect(grid, 514, 216, 27, 8, Material.EMPTY);
  fillRect(grid, 514, 220, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 538, 220, 3, 4, Material.RUIN_STONE);
  // Ancient Gate doorway (`hg_hydro_gate`: x = 552..555, y = 192..215 -> 24px headroom!)
  fillRect(grid, 552, 192, 4, 24, Material.EMPTY);
  // Inner Alcove (x = 556..604, y = 185..215 -> 49px wide x 31px tall, floor y = 216)
  fillRect(grid, 556, 185, 49, 31, Material.EMPTY);

  // 5. Level 2 — Mid Hall / 中殿 · 分流大厅 (x = 213..496, y = 132..183, headroom 52px!)
  fillRect(grid, 213, 132, 283, 52, Material.EMPTY);
  // Mid Hall floor (y = 184..187; starts at x=216 so west shaft drops cleanly past x=215 into Lower Hall!)
  fillRect(grid, 216, 184, 146, 4, Material.RUIN_STONE);
  fillRect(grid, 395, 184, 101, 4, Material.RUIN_STONE);
  fillRect(grid, 362, 184, 33, 4, Material.EMPTY);

  // Left Wing Sunken Sensor Dish ("左秤压重感应皿": interior x = 250..289, y = 167..182)
  // Build stone walls around dish (x = 247..249 left wall, x = 290..293 right lip, floor y = 183..187)
  fillRect(grid, 247, 166, 3, 18, Material.RUIN_STONE);
  fillRect(grid, 290, 167, 4, 17, Material.RUIN_STONE);
  // Smooth exterior steps so player can easily walk over or hop past the dish
  fillRect(grid, 242, 174, 5, 10, Material.RUIN_STONE);
  fillRect(grid, 238, 179, 4, 5, Material.RUIN_STONE);

  // Sloped deflector trough guiding left-split sand straight into the sensor dish (from x=336 -> x=292)
  // Kept low (y=165..170) so headroom below ceiling (y=131) stays >= 34px!
  for (let x = 292; x <= 337; x++) {
    const t = (x - 292) / 45;
    const ty = Math.round(170 - t * 5); // y = 170 at dish lip, y = 165 below wedge
    fillRect(grid, x, ty, 1, 3, Material.RUIN_STONE);
  }

  // Indestructible "Ancient Splitter Wedge" (古代分流楔石: x = 338..356, y = 156..165)
  // Peak slightly left-of-center at x = 345 so sand falling at x = 348 splits ~25% left / ~75% right!
  // Leaves 24px headroom (y = 132..155) above the wedge so crossing Mid Hall is effortless!
  for (let row = 0; row <= 9; row++) {
    const wy = 156 + row;
    const leftEdge = Math.max(338, 345 - row);
    const rightEdge = Math.min(356, 345 + row + 1);
    for (let wx = leftEdge; wx <= rightEdge; wx++) {
      grid.set(wx, wy, Material.RUIN_STONE);
    }
  }

  // 6. Level 1 — Upper Hall / 上殿 · 流沙密室 (x = 244..328, y = 98..125, headroom 28px!)
  fillRect(grid, 244, 98, 85, 28, Material.EMPTY);
  // Upper Hall roof & floor
  fillRect(grid, 240, 94, 92, 4, Material.RUIN_STONE);
  fillRect(grid, 240, 126, 92, 6, Material.RUIN_STONE);
  // Door jamb lintels above West (244..247) and East (325..328) Light Gates
  fillRect(grid, 244, 98, 4, 4, Material.RUIN_STONE);
  fillRect(grid, 325, 98, 4, 4, Material.RUIN_STONE);

  // High East Observation Balcony (x = 329..496, y = 98..125)
  fillRect(grid, 329, 98, 167, 28, Material.EMPTY);
  fillRect(grid, 329, 94, 175, 4, Material.RUIN_STONE);
  // Balcony floor sections (y = 126..128):
  // - West of sandfall: x = 329..344
  // - Sandfall skylight slit: x = 345..352 (8px slit, sand falls straight from y=90 -> Mid Hall wedge!)
  // - Central balcony: x = 353..405 (3px deck -> extra Mid Hall headroom!)
  // - Sand-ramp ascent opening: x = 406..454 (49px wide, 58px above Mid Hall floor y=184!)
  // - Far-east tower landing: x = 455..499 (holds O2 crystal #3)
  fillRect(grid, 329, 126, 16, 6, Material.RUIN_STONE);
  fillRect(grid, 353, 129, 144, 3, Material.EMPTY); // Trim underside y=129..131 for generous Mid Hall headroom
  fillRect(grid, 353, 126, 53, 3, Material.RUIN_STONE);
  fillRect(grid, 406, 126, 49, 6, Material.EMPTY); // Open 49px ascent shaft for Mid Window sand ramp!
  fillRect(grid, 455, 126, 45, 3, Material.RUIN_STONE);

  // Carve Main Sandfall Skylight from desert surface straight through balcony slit (x = 346..351, y = 86..132)
  fillRect(grid, 346, 86, 6, 46, Material.EMPTY);
  // Stone funnel collar on surface around the sandfall skylight
  fillRect(grid, 341, 88, 5, 6, Material.RUIN_STONE);
  fillRect(grid, 352, 88, 5, 6, Material.RUIN_STONE);

  // 7. West Early Sloped Entrance Shaft (x = 166..243, y = 88..224)
  // Horizontal cut width >= 30px on every row (>= 24px sloped redline!)
  for (let sy = 88; sy < 224; sy++) {
    const dy = Math.max(0, sy - 92);
    const leftX = 166 + Math.floor(dy * 0.24);
    const rightX = leftX + 30;
    for (let x = leftX; x <= rightX; x++) {
      grid.set(x, sy, Material.EMPTY);
    }
  }
  // Open entry throats from West Shaft into Upper West Landing, Mid Hall, and Lower Hall
  // Upper West Landing (x = 194..243 open air, landing floor x = 202..243 at y = 126 -> connects directly to West Shaft & West Light Gate!)
  fillRect(grid, 194, 98, 50, 28, Material.EMPTY);
  fillRect(grid, 202, 126, 42, 6, Material.RUIN_STONE);
  // Mid Hall West Entry (y = 148..183 -> 36px headroom!)
  fillRect(grid, 196, 148, 32, 36, Material.EMPTY);
  // Lower Hall West Entry (y = 192..223 -> 32px headroom; stops at x=223 to preserve vent_hg_lower west step x=224..227!)
  fillRect(grid, 196, 192, 28, 32, Material.EMPTY);

  // Climbable stone terrace steps along the west wall of the shaft (9px wide x 2px thick -> >=20px headroom & >=22px clear shaft!)
  fillRect(grid, 169, 110, 9, 2, Material.RUIN_STONE); // 18px below surface rim (open sky above!)
  fillRect(grid, 175, 132, 9, 2, Material.RUIN_STONE); // 20px headroom below step 1; 19px jump across to Upper West Landing (x=202, y=126)
  fillRect(grid, 180, 154, 9, 2, Material.RUIN_STONE); // 20px headroom below step 2
  fillRect(grid, 186, 176, 9, 2, Material.RUIN_STONE); // 20px headroom below step 3 (8px above Mid Hall floor y=184)
  fillRect(grid, 191, 198, 9, 2, Material.RUIN_STONE); // 20px headroom below step 4 (20px above Lower Hall vent platform y=218)

  // 8. Surface East — Reverse Funnel Tower ("逆向漏斗塔", x = 545..645, y = 62..116)
  // Indestructible ancient spire shell
  fillRect(grid, 552, 62, 84, 52, Material.RUIN_STONE);
  // Spire interior chamber (x = 558..630, y = 72..107, floor y = 108, headroom 36px!)
  fillRect(grid, 558, 72, 72, 36, Material.EMPTY);
  // Wide top entrance doorway (x = 576..618, width 43px -> full sky headroom above interior climb-out stairs!)
  fillRect(grid, 576, 56, 43, 18, Material.EMPTY);
  // Decorative tapered spire horns framing the top entrance
  fillRect(grid, 570, 56, 6, 8, Material.RUIN_STONE);
  fillRect(grid, 619, 56, 6, 8, Material.RUIN_STONE);
  // Interior climb-out steps directly under the wide top doorway (infinite headroom!)
  fillRect(grid, 608, 94, 11, 3, Material.RUIN_STONE); // 14px above tower floor (108)
  fillRect(grid, 608, 78, 11, 3, Material.RUIN_STONE); // 16px above step 1
  fillRect(grid, 619, 64, 17, 3, Material.RUIN_STONE); // Spire east rim landing
  // Exterior terraced steps on both sides of the spire so entering/exiting to desert floor (y=92) is effortless
  fillRect(grid, 636, 78, 10, 3, Material.RUIN_STONE);
  fillRect(grid, 542, 78, 10, 3, Material.RUIN_STONE);

  // Sloped ancient shortcut gallery from Tower Chamber (x=558, y=108) -> High East Balcony (x=494, y=126)
  // Headroom 24px everywhere along the slope!
  for (let x = 492; x <= 562; x++) {
    const t = (x - 492) / 70; // 0 at balcony (y=126), 1 at tower (y=108)
    const floorY = Math.round(126 - t * 18);
    fillRect(grid, x, floorY - 24, 1, 24, Material.EMPTY);
    fillRect(grid, x, floorY, 1, 5, Material.RUIN_STONE);
    fillRect(grid, x, floorY - 28, 1, 4, Material.RUIN_STONE);
  }

  // 8.5 Mid-Hall East Sand-Curtain Light-Sensor Chamber (x = 459..559, y = 130..163)
  // Fits strictly between shortcut gallery underside (y<=129) and Sub-Temple Hydro Vault roof (y>=160).
  // Secondary sand drip at x=477 buries low-placed beacons; stick beacon high on ceiling/wall or build a sand berm!
  fillRect(grid, 496, 130, 64, 34, Material.RUIN_STONE); // Protective indestructible shell
  fillRect(grid, 500, 133, 55, 25, Material.EMPTY); // Inner Light Chamber (25px headroom >= 20px, floor y=158)
  fillRect(grid, 496, 138, 4, 20, Material.EMPTY); // hg_light_gate doorway (20px tall >= 20px)
  fillRect(grid, 496, 133, 4, 5, Material.GLASS); // Anti-softlock crystal transom (beacon inside shines through!)
  fillRect(grid, 523, 158, 8, 6, Material.GLASS); // Floor viewport peering into hidden Hydro Vault water pocket below!
  // Mid Hall East approach shelf (y=158..161: 29px headroom above, 22px headroom below!) & stepping stone
  fillRect(grid, 468, 158, 28, 4, Material.RUIN_STONE);
  fillRect(grid, 459, 171, 8, 2, Material.RUIN_STONE);

  // Giant golden sand dune burying the Reverse Funnel Tower at t = 0s (drains open in Late Window!)
  for (let x = 532; x <= 658; x++) {
    const dist = Math.abs(x - 595) / 63;
    const peakY = Math.round(44 + dist * dist * 48);
    for (let y = peakY; y < 92; y++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }
  // Fill upper throat of tower top doorway with sand so it is firmly sealed during Early/Mid Window
  for (let y = 56; y < 86; y++) {
    for (let x = 576; x <= 618; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  // Create metadata & write closed GridDoors (hg_vault_door_w & hg_vault_door_e)
  const meta = createHourglassMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Initial settle (35 frames) so the burying sand dune and loose dunes settle cleanly before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 35; i++) {
    grid.step();
  }

  // Re-ensure tower throat is sealed at t=0
  for (let y = 54; y < 80; y++) {
    for (let x = 576; x <= 618; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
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
  const clampedTarget = Math.max(0, Math.min(180, elapsedSec));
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

  // 3.5 Secondary sand-drip cone on Mid Hall East light-sensor approach tray (x=469..485, y=150..157)
  if (clampedTarget > 4) {
    const dripBudget = Math.min(72, Math.floor(deltaSec * 6));
    if (dripBudget > 0) {
      depositRegionSand(469, 485, 150, 157, dripBudget, 477);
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

  // Silent 20-tick physical settle so all injected sand slopes reach natural repose angle
  for (let i = 0; i < 20; i++) {
    grid.step();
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

  // Main Sandfall Fissure (~28 grains/sec at 60Hz -> ~1 grain every 2 ticks)
  const fx = (meta.extras.sandfallX as number) ?? 348;
  const fy = (meta.extras.sandfallY as number) ?? 92;
  if ((animTick & 1) === 0) {
    const jitter = ((animTick >> 1) % 3) - 1; // -1, 0, 1
    const sx = fx + jitter;
    if (grid.get(sx, fy) === Material.EMPTY) {
      grid.set(sx, fy, Material.SAND);
    } else if (grid.get(fx, fy + 1) === Material.EMPTY) {
      grid.set(fx, fy + 1, Material.SAND);
    }
  }

  // Secondary sand-drip over Mid Hall East light-sensor approach shelf (buries careless low-placed beacons!)
  if (animTick % 7 === 0) {
    const dx = ((animTick >> 3) % 3) - 1;
    if (grid.get(477 + dx, 129) === Material.EMPTY) {
      grid.set(477 + dx, 129, Material.SAND);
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

  meta.extras.lastElapsedSec = loopElapsed;
}

function renderHourglassProps(
  ctx: CanvasRenderingContext2D,
  _meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  // 1. Surface Observation Stele (136, 92)
  const obs = worldToScreen(136, 92);
  if (obs.visible) {
    const ox = Math.round(obs.sx);
    const oy = Math.round(obs.sy);
    ctx.fillStyle = '#6c5a4c';
    ctx.fillRect(ox - 5, oy - 15, 10, 15);
    ctx.fillStyle = '#9c8369';
    ctx.fillRect(ox - 4, oy - 17, 8, 2);
    // Hourglass rune glyph
    ctx.fillStyle = '#ffd87a';
    ctx.fillRect(ox - 2, oy - 13, 5, 1);
    ctx.fillRect(ox - 1, oy - 11, 3, 1);
    ctx.fillRect(ox, oy - 10, 1, 2);
    ctx.fillRect(ox - 1, oy - 8, 3, 1);
    ctx.fillRect(ox - 2, oy - 6, 5, 1);
  }

  // 2. Lower Hall Sand-Diversion Guide Stele (468, 216)
  const guide = worldToScreen(468, 216);
  if (guide.visible) {
    const gx = Math.round(guide.sx);
    const gy = Math.round(guide.sy);
    ctx.fillStyle = '#5c5268';
    ctx.fillRect(gx - 4, gy - 14, 8, 14);
    ctx.fillStyle = '#7efcff';
    ctx.fillRect(gx - 2, gy - 11, 4, 1);
    ctx.fillRect(gx - 2, gy - 9, 3, 1);
    ctx.fillRect(gx - 1, gy - 7, 3, 1);
  }

  // 3. Upper Hall Resonance Frequency Stele II — ◆-19 (286, 126)
  const freq = worldToScreen(286, 126);
  if (freq.visible) {
    const fx = Math.round(freq.sx);
    const fy = Math.round(freq.sy);
    drawRadialGlow(ctx, fx, fy - 9, 1, 18 + Math.sin(animTick * 0.12) * 3, 'rgba(255, 216, 108, 0.45)', 'rgba(245, 168, 60, 0)');

    ctx.fillStyle = '#68597a';
    ctx.fillRect(fx - 5, fy - 17, 10, 17);
    ctx.fillStyle = '#9b87b2';
    ctx.fillRect(fx - 4, fy - 19, 8, 2);
    // Glowing ◆ diamond sand-frequency glyph
    const glow = (animTick & 15) < 8 ? '#ffe894' : '#f5b454';
    ctx.fillStyle = glow;
    ctx.fillRect(fx, fy - 15, 1, 1);
    ctx.fillRect(fx - 1, fy - 14, 3, 1);
    ctx.fillRect(fx - 2, fy - 13, 5, 1);
    ctx.fillRect(fx - 1, fy - 12, 3, 1);
    ctx.fillRect(fx, fy - 11, 1, 1);
    ctx.fillStyle = '#7efcff';
    ctx.fillRect(fx - 2, fy - 7, 5, 1);
    ctx.fillRect(fx - 1, fy - 5, 3, 1);
  }

  // 4. Reverse Funnel Tower Scroll Pedestal (604, 108)
  const scroll = worldToScreen(604, 108);
  if (scroll.visible) {
    const sx = Math.round(scroll.sx);
    const sy = Math.round(scroll.sy);
    ctx.fillStyle = '#5a4e68';
    ctx.fillRect(sx - 5, sy - 8, 10, 8);
    ctx.fillStyle = '#e8d09e';
    ctx.fillRect(sx - 4, sy - 11, 8, 3);
    ctx.fillStyle = (animTick & 24) < 12 ? '#8efcff' : '#ffd87a';
    ctx.fillRect(sx - 2, sy - 10, 4, 1);
  }

  // 5. Ancient Splitter Wedge directional chevron accent (subtle non-verbal hint!)
  const wedge = worldToScreen(346, 158);
  if (wedge.visible) {
    const wx = Math.round(wedge.sx);
    const wy = Math.round(wedge.sy);
    ctx.fillStyle = 'rgba(255, 224, 138, 0.72)';
    ctx.fillRect(wx - 4, wy, 2, 1);
    ctx.fillRect(wx - 6, wy + 1, 2, 1);
  }

  // 6. Reverse Funnel Tower beacon spire glow (visible once Late Window exposes spire!)
  const spire = worldToScreen(595, 60);
  if (spire.visible) {
    const bx = Math.round(spire.sx);
    const by = Math.round(spire.sy);
    const isExposed = state.loopElapsed >= 112;
    ctx.fillStyle = isExposed
      ? (animTick & 15) < 8
        ? '#7efcff'
        : '#ffd87a'
      : 'rgba(245, 180, 84, 0.35)';
    ctx.fillRect(bx - 18, by - 4, 2, 2);
    ctx.fillRect(bx + 17, by - 4, 2, 2);
  }

  // 7. v0.35 Sub-Temple Hydro Vault Hollow Gravity Seal Stele (588, 216)
  const hSeal = worldToScreen(588, 216);
  if (hSeal.visible) {
    const revealed = state.isStrongLit(588, 207);
    drawHollowStele(ctx, Math.round(hSeal.sx), Math.round(hSeal.sy), animTick, revealed, 'rgba(180,140,255,.46)', 'rgba(130,86,210,0)', '#5c4e72', '#927fb0', '#e4ccff');
  }

  // 8. Mid Hall East Sand-Curtain Light Chamber Ancient Prism Stele (538, 158)
  const lStele = worldToScreen(538, 158);
  if (lStele.visible) {
    const lx = Math.round(lStele.sx);
    const ly = Math.round(lStele.sy);
    drawRadialGlow(ctx, lx, ly - 9, 1, 14 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 216, 112, 0.34)', 'rgba(245, 168, 60, 0)');
    ctx.fillStyle = '#5c4e68';
    ctx.fillRect(lx - 5, ly - 15, 10, 15);
    ctx.fillStyle = '#927ea6';
    ctx.fillRect(lx - 4, ly - 17, 8, 2);
    const glint = (animTick & 15) < 8 ? '#fff6c8' : '#ffd25c';
    ctx.fillStyle = glint;
    ctx.fillRect(lx, ly - 13, 1, 5);
    ctx.fillRect(lx - 2, ly - 11, 5, 1);
    ctx.fillStyle = '#7efcff';
    ctx.fillRect(lx - 2, ly - 6, 5, 1);
    ctx.fillRect(lx - 1, ly - 4, 3, 1);
  }
}

export const HOURGLASS_DEF: PlanetDefinition = {
  id: 'hourglass',
  name: '沙漏星',
  shortName: '沙漏星',
  width: HOURGLASS_W,
  height: HOURGLASS_H,
  gravityScale: 0.95,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: HOURGLASS_THEME,
  build: buildHourglass,
  createMeta: createHourglassMeta,
  injectTimeSlice: injectHourglassTimeSlice,
  updateDynamic: updateHourglassDynamic,
  renderProps: renderHourglassProps,
};
