import { LOOP_DURATION_SECONDS, UPGRADE_BIT_THERMAL } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import {
  drawHollowStele,
  drawRadialGlow,
  drawRelicPedestal,
  drawUpgradePedestal,
  evaluateMechanisms,
  fillGridRect as fillRect,
  lerpZone,
  syncAllDoorsToGrid,
} from './mechanisms';
import {
  mkCoreSealDoor,
  mkDoor,
  mkInteract,
  mkVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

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

function computeHourglassSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 720-periodic wave keeps front hemisphere [0, 720) pixel-identical & wraps seamlessly at x = 720 and x = 1440 <-> 0
    const theta = (x / 720) * Math.PI * 2;
    let y = 92 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 2;
    if (x >= 50 && x <= 156) {
      y = lerpZone(x, 50, 156, 12, y, 92); // Landing pad plateau
    } else if (x >= 160 && x <= 515) {
      y = lerpZone(x, 160, 515, 14, y, 92); // Temple roof desert plateau
    } else if (x >= 530 && x <= 660) {
      y = lerpZone(x, 530, 660, 14, y, 92); // Reverse funnel tower basin
    } else if (x >= 880 && x <= 1115) {
      y = lerpZone(x, 880, 1115, 16, y, 92); // Back continent: Drilling Outpost, Core Seal Vault & West Wind Tower
    } else if (x >= 1185 && x <= 1260) {
      y = lerpZone(x, 1185, 1260, 14, y, 92); // Back continent: East Wind Tower & eastern sand-sea plateau
    } else if (x >= 1364 && x <= 1412) {
      y = lerpZone(x, 1364, 1412, 10, y, 92); // West cliff one-way return gate terrace
    }
    sy[x] = Math.round(y);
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
      id: 'hg_abyss_sand_sensor',
      x: 228,
      y: 381,
      w: 26,
      h: 13,
      targetMaterials: [Material.SAND],
      threshold: 200,
      releaseThreshold: 160,
      latch: true,
      label: '双楔压重感应皿',
      conduitPoints: [
        { x: 254, y: 387 },
        { x: 262, y: 387 },
        { x: 262, y: 366 },
        { x: 292, y: 366 },
        { x: 292, y: 370 },
      ],
      gaugeX: 222,
      gaugeY: 386,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hg_bridge_hydro_sensor',
      x: 1138,
      y: 158,
      w: 34,
      h: 8,
      targetMaterials: [Material.WATER],
      threshold: 135,
      releaseThreshold: 95,
      latch: true,
      label: '深谷水感皿',
      conduitPoints: [
        { x: 1171, y: 162 },
        { x: 1186, y: 162 },
        { x: 1186, y: 135 },
        { x: 1189, y: 135 },
      ],
      gaugeX: 1132,
      gaugeY: 165,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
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
    interactables,
    sensors,
    doors,
    antigravityZones: [
      { x: 946, y: 580, w: 25, h: 174, accelY: -310, maxUpVy: -58 },
      { x: 946, y: 420, w: 25, h: 152, accelY: -350, maxUpVy: -52 },
      { x: 946, y: 260, w: 25, h: 152, accelY: -390, maxUpVy: -50 },
      { x: 946, y: 88, w: 25, h: 164, accelY: -425, maxUpVy: -48 },
    ],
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

  // Decorative loose golden surface sand patches (outside key doors, cliffs & antipodal well)
  for (let x = 0; x < 54; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }
  for (let x = 668; x < 692; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }
  for (let x = 736; x < 872; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }
  for (let x = 1246; x < 1344; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }
  for (let x = 1408; x < w; x++) {
    const sy = surfaceY[x];
    for (let dy = -3; dy < 0; dy++) {
      grid.set(x, sy + dy, Material.SAND);
    }
  }

  // 2. Landing Pad & Observation Stele Terrace (x = 64..150, y = 92)
  fr(64, 92, 86, 6, Material.RUIN_STONE);
  fr(72, 91, 46, 1, Material.WOOD);
  fr(59, 94, 5, 4, Material.RUIN_STONE);
  fr(150, 94, 5, 4, Material.RUIN_STONE);

  // 3. Protective Temple Outer Skeleton (indestructible RUIN_STONE shell)
  fr(198, 94, 306, 134, Material.RUIN_STONE);

  // 4. Level 3 — Lower Hall / 下殿 (x = 204..496, y = 188..223, headroom 36px)
  fr(204, 188, 292, 36, Material.EMPTY);
  // Lower Hall West Oxygen Crystal Platform (y = 218, stepped smoothly)
  fr(228, 218, 36, 6, Material.RUIN_STONE);
  fr(224, 221, 4, 3, Material.RUIN_STONE);
  fr(264, 221, 4, 3, Material.RUIN_STONE);
  // Lower Hall East Guide Stele Platform (y = 216, smooth <=3px terraced steps so vacuuming east never snags!)
  fr(430, 216, 66, 8, Material.RUIN_STONE);
  fr(426, 219, 4, 5, Material.RUIN_STONE);
  fr(422, 221, 4, 3, Material.RUIN_STONE);
  fr(418, 223, 4, 1, Material.RUIN_STONE);

  // 4.5 Early-Window Sub-Temple Hydro Vault (x = 496..608, y = 160..227)
  // Situated completely east of Lower Hall & directly beneath the Mid-Hall East Periscope Dark Chamber (Section 8.5).
  // Vault ceiling opens up to y=163 right against the GLASS floor viewport so a beacon above illuminates the whole room!
  fr(500, 160, 108, 68, Material.RUIN_STONE);
  fr(500, 163, 52, 53, Material.EMPTY); // Main gallery (53px tall beneath glass viewport & drain chute!)
  // Meltable THIN_ICE entrance curtain in Lower Hall east wall (x = 497..498, y = 192..215 -> 24px tall >= 20px!)
  fr(496, 192, 4, 24, Material.EMPTY);
  fr(497, 192, 2, 24, Material.THIN_ICE);
  // Recessed Water Sensor Basin (`hg_hydro_sensor`: x = 514..540, y = 217..223) with smooth 3px walk ledges
  fr(514, 216, 27, 8, Material.EMPTY);
  fr(514, 220, 3, 4, Material.RUIN_STONE);
  fr(538, 220, 3, 4, Material.RUIN_STONE);
  // Ancient Gate doorway (`hg_hydro_gate`: x = 552..555, y = 192..215 -> 24px headroom!)
  fr(552, 192, 4, 24, Material.EMPTY);
  // Inner Alcove (x = 556..604, y = 185..215 -> 49px wide x 31px tall, floor y = 216)
  fr(556, 185, 49, 31, Material.EMPTY);

  // 5. Level 2 — Mid Hall / 中殿 · 分流大厅 (x = 213..496, y = 132..183, headroom 52px!)
  fr(213, 132, 283, 52, Material.EMPTY);
  // Mid Hall floor (y = 184..187; starts at x=216 so west shaft drops cleanly past x=215 into Lower Hall!)
  fr(216, 184, 146, 4, Material.RUIN_STONE);
  fr(395, 184, 101, 4, Material.RUIN_STONE);
  fr(362, 184, 33, 4, Material.EMPTY);

  // Left Wing Sunken Sensor Dish ("左秤压重感应皿": interior x = 250..289, y = 167..182)
  // Build stone walls around dish (x = 247..249 left wall, x = 290..293 right lip, floor y = 183..187)
  fr(247, 166, 3, 18, Material.RUIN_STONE);
  fr(290, 167, 4, 17, Material.RUIN_STONE);
  // Smooth exterior steps so player can easily walk over or hop past the dish
  fr(242, 174, 5, 10, Material.RUIN_STONE);
  fr(238, 179, 4, 5, Material.RUIN_STONE);

  // Sloped deflector trough guiding left-split sand straight into the sensor dish (from x=336 -> x=292)
  // Kept low (y=165..170) so headroom below ceiling (y=131) stays >= 34px!
  for (let x = 292; x <= 337; x++) {
    const t = (x - 292) / 45;
    const ty = Math.round(170 - t * 5); // y = 170 at dish lip, y = 165 below wedge
    fr(x, ty, 1, 3, Material.RUIN_STONE);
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
  fr(244, 98, 85, 28, Material.EMPTY);
  // Upper Hall roof & floor
  fr(240, 94, 92, 4, Material.RUIN_STONE);
  fr(240, 126, 92, 6, Material.RUIN_STONE);
  // Door jamb lintels above West (244..247) and East (325..328) Light Gates
  fr(244, 98, 4, 4, Material.RUIN_STONE);
  fr(325, 98, 4, 4, Material.RUIN_STONE);

  // High East Observation Balcony (x = 329..496, y = 98..125)
  fr(329, 98, 167, 28, Material.EMPTY);
  fr(329, 94, 175, 4, Material.RUIN_STONE);
  // Balcony floor sections (y = 126..128):
  // - West of sandfall: x = 329..344
  // - Sandfall skylight slit: x = 345..352 (8px slit, sand falls straight from y=90 -> Mid Hall wedge!)
  // - Central balcony: x = 353..405 (3px deck -> extra Mid Hall headroom!)
  // - Sand-ramp ascent opening: x = 406..454 (49px wide, 58px above Mid Hall floor y=184!)
  // - Far-east tower landing: x = 455..499 (holds O2 crystal #3)
  fr(329, 126, 16, 6, Material.RUIN_STONE);
  fr(353, 129, 144, 3, Material.EMPTY); // Trim underside y=129..131 for generous Mid Hall headroom
  fr(353, 126, 53, 3, Material.RUIN_STONE);
  fr(406, 126, 49, 6, Material.EMPTY); // Open 49px ascent shaft for Mid Window sand ramp!
  fr(455, 126, 45, 3, Material.RUIN_STONE);

  // Carve Main Sandfall Skylight from desert surface straight through balcony slit (x = 346..351, y = 86..132)
  fr(346, 86, 6, 46, Material.EMPTY);
  // Stone funnel collar on surface around the sandfall skylight
  fr(341, 88, 5, 6, Material.RUIN_STONE);
  fr(352, 88, 5, 6, Material.RUIN_STONE);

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
  fr(194, 98, 50, 28, Material.EMPTY);
  fr(202, 126, 42, 6, Material.RUIN_STONE);
  // Mid Hall West Entry (y = 148..183 -> 36px headroom!)
  fr(196, 148, 32, 36, Material.EMPTY);
  // Lower Hall West Entry (y = 192..223 -> 32px headroom; stops at x=223 to preserve vent_hg_lower west step x=224..227!)
  fr(196, 192, 28, 32, Material.EMPTY);

  // Climbable stone terrace steps along the west wall of the shaft (9px wide x 2px thick -> >=20px headroom & >=22px clear shaft!)
  fr(169, 110, 9, 2, Material.RUIN_STONE); // 18px below surface rim (open sky above!)
  fr(175, 132, 9, 2, Material.RUIN_STONE); // 20px headroom below step 1; 19px jump across to Upper West Landing (x=202, y=126)
  fr(180, 154, 9, 2, Material.RUIN_STONE); // 20px headroom below step 2
  fr(186, 176, 9, 2, Material.RUIN_STONE); // 20px headroom below step 3 (8px above Mid Hall floor y=184)
  fr(191, 198, 9, 2, Material.RUIN_STONE); // 20px headroom below step 4 (20px above Lower Hall vent platform y=218)

  // 8. Surface East — Reverse Funnel Tower ("逆向漏斗塔", x = 545..645, y = 62..116)
  // Indestructible ancient spire shell
  fr(552, 62, 84, 52, Material.RUIN_STONE);
  // Spire interior chamber (x = 558..630, y = 72..107, floor y = 108, headroom 36px!)
  fr(558, 72, 72, 36, Material.EMPTY);
  // Wide top entrance doorway (x = 576..618, width 43px -> full sky headroom above interior climb-out stairs!)
  fr(576, 56, 43, 18, Material.EMPTY);
  // Decorative tapered spire horns framing the top entrance
  fr(570, 56, 6, 8, Material.RUIN_STONE);
  fr(619, 56, 6, 8, Material.RUIN_STONE);
  // Interior climb-out steps directly under the wide top doorway (infinite headroom!)
  fr(608, 94, 11, 3, Material.RUIN_STONE); // 14px above tower floor (108)
  fr(608, 78, 11, 3, Material.RUIN_STONE); // 16px above step 1
  fr(619, 64, 17, 3, Material.RUIN_STONE); // Spire east rim landing
  // Exterior terraced steps on both sides of the spire so entering/exiting to desert floor (y=92) is effortless
  fr(636, 78, 10, 3, Material.RUIN_STONE);
  fr(542, 78, 10, 3, Material.RUIN_STONE);

  // Sloped ancient shortcut gallery from Tower Chamber (x=558, y=108) -> High East Balcony (x=494, y=126)
  // Headroom 24px everywhere along the slope!
  for (let x = 492; x <= 562; x++) {
    const t = (x - 492) / 70; // 0 at balcony (y=126), 1 at tower (y=108)
    const floorY = Math.round(126 - t * 18);
    fr(x, floorY - 24, 1, 24, Material.EMPTY);
    fr(x, floorY, 1, 5, Material.RUIN_STONE);
    fr(x, floorY - 28, 1, 4, Material.RUIN_STONE);
  }

  // 8.5 Mid-Hall East Blind-Wall Peephole & Periscope Dark Chamber (x = 459..559, y = 130..162)
  // Fits strictly between shortcut gallery underside (y<=128) and Sub-Temple Hydro Vault ceiling (y=163).
  // Solid indestructible blind wall at x=496..499 with a chest-height 7px peephole slit (y=146..152):
  // - 7x14px astronaut cannot enter; 3x3px Scout Beacon flies cleanly onto the GLASS periscope floor window;
  // - 2D beacon light shines down through GLASS to reveal the hidden Sub-Temple Hydro Vault & y=192 thin-ice entrance;
  // - Sampling gun from x~=490 reaches diagonally through the peephole (~40px) to melt the high-level THIN_ICE drain plug!
  fr(496, 130, 64, 33, Material.RUIN_STONE); // Protective indestructible shell (y=130..162)
  fr(500, 133, 56, 25, Material.EMPTY); // Pitch-dark chamber interior (x=500..555, y=133..157)
  fr(496, 146, 4, 7, Material.EMPTY); // Chest-height 7px peephole slit (y=146..152)
  // Wide GLASS periscope floor viewport directly overlooking Sub-Temple Hydro Vault, hg_hydro_sensor & y=192 entrance
  fr(506, 158, 24, 5, Material.GLASS);
  // High-level glacial cistern inside the east side of the dark chamber (x = 530..555, y = 137..150, ~364 WATER pixels)
  // Transparent GLASS west wall (x=528..529) & east floor pane (x=538..544) let beacon light reveal both water & vault!
  fr(528, 133, 2, 18, Material.GLASS); // Watertight transparent west wall (y=133..150)
  fr(528, 156, 2, 2, Material.GLASS); // 2px crystal curb keeping beacon on viewport & channeling water down chute
  fr(530, 137, 26, 14, Material.WATER); // Sealed overhead reservoir (~364 water cells >> 80 threshold)
  fr(530, 151, 8, 5, Material.THIN_ICE); // Peephole-meltable THIN_ICE plug (reachable from x~=490 at ~40px!)
  fr(530, 156, 8, 7, Material.EMPTY); // Open vertical drain chute directly into hg_hydro_sensor (x=514..540)
  fr(538, 151, 7, 12, Material.GLASS); // Transparent watertight east floor pane beneath tank
  fr(545, 151, 11, 12, Material.RUIN_STONE); // Solid east support ledge beneath tank
  // Mid Hall East approach shelf (y=158..161: 29px headroom above, 22px headroom below!) & stepping stone
  fr(468, 158, 28, 4, Material.RUIN_STONE);
  fr(459, 171, 8, 2, Material.RUIN_STONE);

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

  // 9. v0.6 High-Gravity 46px Wind-Eroded Cliffs (x = 696 & x = 1388)
  // 1.38G single-tank jetpack climbs ~26-30px -> strictly unable to scale 46px sheer stone cliffs from surface!
  fr(696, 46, 10, 52, Material.RUIN_STONE);
  fr(693, 44, 16, 6, Material.RUIN_STONE); // Wind-carved overhang cap
  fr(1386, 46, 10, 52, Material.RUIN_STONE);
  fr(1383, 44, 16, 6, Material.RUIN_STONE); // Wind-carved overhang cap
  // Anti-softlock one-way return gate through west cliff base (`hg_cliff_gate`: x = 1388..1391, y = 68..91, 24px tall)
  fr(1386, 68, 10, 24, Material.EMPTY);
  fr(1382, 92, 18, 6, Material.RUIN_STONE);

  // 10. v0.6 Front Deep Mantle Entrance & L3/L4 Core Transit (y = 224..479)
  // Sand-sealed U-trap pit flush with Lower Hall west floor (x = 210..235, y = 224..247) directly beside `vent_hg_lower` (245, 218).
  // Natural 45-deg repose floor extends to x = 254 so ZERO sand spills into the vertical shaft at t=0!
  fr(210, 218, 26, 6, Material.EMPTY);
  fr(239, 218, 29, 8, Material.RUIN_STONE);
  fr(236, 221, 3, 5, Material.RUIN_STONE);
  fr(268, 224, 16, 2, Material.RUIN_STONE); // Keeps Lower Hall floor seamless above shaft throat
  fr(210, 224, 26, 24, Material.EMPTY);
  fr(236, 226, 46, 22, Material.EMPTY); // 22px-tall horizontal tunnel beneath vent platform
  fr(208, 248, 47, 5, Material.RUIN_STONE); // Solid repose floor (x = 208..254)
  fr(253, 246, 2, 2, Material.RUIN_STONE); // 2px sand-retaining lip (20px headroom above lip)
  fr(210, 236, 6, 2, Material.RUIN_STONE); // 12px climb-out step (leaves 20px >= 18px vertical drop)
  for (let y = 224; y <= 247; y++) {
    for (let x = 210; x <= 235; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }
  for (let x = 236; x <= 252; x++) {
    const slopeTop = 226 + (x - 235);
    for (let y = slopeTop; y <= 247; y++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  // Upper L3 shaft east of repose floor (x = 255..281, y = 248..287 -> 27px wide >= 24px)
  fr(255, 248, 27, 40, Material.EMPTY);
  fr(276, 264, 6, 2, Material.RUIN_STONE);
  fr(255, 276, 6, 2, Material.RUIN_STONE);

  // 10.1 v0.7 Puzzle #1: L3 "高压双楔沙瀑迷宫" (x = 192..320, y = 288..467)
  // Two serial splitter wedges default-route falling sand straight onto closed `hg_abyss_gate` (290..293).
  // Building a sand dike on either wedge's east shoulder diverts the stream west into `hg_abyss_sand_sensor` (228..253)!
  fr(188, 286, 108, 114, Material.RUIN_STONE); // Protective chamber masonry shell
  fr(192, 288, 98, 106, Material.EMPTY); // Main Twin-Wedge Chamber (floor y = 394)
  fr(255, 284, 27, 8, Material.EMPTY); // Re-open entry throat from upper L3 shaft
  // High-pressure ceiling sand fissure nozzle at (246, 290)
  fr(245, 286, 3, 5, Material.EMPTY);
  // West climbable wall terraces (20px vertical headroom between each & above y=394 floor)
  fr(192, 328, 12, 2, Material.RUIN_STONE);
  fr(192, 350, 12, 2, Material.RUIN_STONE);
  fr(192, 372, 12, 2, Material.RUIN_STONE);
  // East approach shelf beside entry drop for rapid dike building
  fr(278, 326, 12, 2, Material.RUIN_STONE);

  // Serial Splitter Wedge #1 (peak x=244, y=312..320; sand at x=246 rolls cleanly east off x=256 onto Wedge #2)
  for (let r = 0; r <= 8; r++) {
    const wy = 312 + r;
    const x0 = Math.max(238, 244 - r);
    const x1 = Math.min(255, 244 + r + 1);
    for (let wx = x0; wx <= x1; wx++) grid.set(wx, wy, Material.RUIN_STONE);
  }
  // Offset dike-anchor stud (x=259..265, y=323): clear of default x=256 stream, catches player-sprayed sand to dam Wedge #1!
  fr(259, 323, 7, 2, Material.RUIN_STONE);

  // Serial Splitter Wedge #2 (peak x=254, y=342..350; 21px headroom below Wedge #1) + 45-deg slide chute toward gate
  for (let r = 0; r <= 8; r++) {
    const wy = 342 + r;
    const x0 = Math.max(248, 254 - r);
    const x1 = Math.min(267, 254 + r + 1);
    for (let wx = x0; wx <= x1; wx++) grid.set(wx, wy, Material.RUIN_STONE);
  }
  for (let i = 0; i < 8; i++) {
    fr(268 + i, 351 + i, 1, 2, Material.RUIN_STONE);
  }

  // West Sunken Sensor Dish (`hg_abyss_sand_sensor`: x = 228..253, y = 381..393) + smooth <=4px step shoulders
  fr(225, 380, 3, 14, Material.RUIN_STONE);
  fr(222, 386, 3, 8, Material.RUIN_STONE);
  fr(219, 390, 3, 4, Material.RUIN_STONE);
  fr(254, 381, 3, 13, Material.RUIN_STONE);
  fr(257, 387, 3, 7, Material.RUIN_STONE);
  fr(260, 391, 3, 3, Material.RUIN_STONE);

  // Abyssal Gate doorway (`hg_abyss_gate`: x = 290..293, y = 370..393 -> 24px tall) + pre-piled sand bank burying gate
  fr(290, 370, 4, 24, Material.EMPTY);
  for (let x = 266; x <= 289; x++) {
    const topY = Math.max(375, 393 - Math.round(((x - 265) / 24) * 18));
    for (let y = topY; y <= 393; y++) {
      if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.SAND);
    }
  }

  // East Abyssal Descent Shaft beyond `hg_abyss_gate` (x = 294..320, y = 370..467 -> 27px wide >= 24px)
  fr(294, 370, 27, 98, Material.EMPTY);
  fr(314, 408, 7, 2, Material.RUIN_STONE);
  fr(294, 434, 7, 2, Material.RUIN_STONE);
  fr(314, 456, 7, 2, Material.RUIN_STONE);

  // 10.2 L4 Upper High-Pressure Phase-Transition Gallery (x = 212..320, y = 468..517, floor y = 518)
  fr(212, 468, 109, 50, Material.EMPTY);
  fr(212, 518, 109, 8, Material.RUIN_STONE);
  // Glass-encased amber magma conduits (fully walled off from shafts; safe ambient light + airborne Thermal Coil recharge!)
  fr(224, 462, 52, 3, Material.LAVA);
  fr(224, 465, 52, 3, Material.GLASS);
  fr(216, 520, 30, 4, Material.LAVA);
  fr(216, 518, 30, 2, Material.GLASS);
  // Thin-ice fossil veil across east gallery throat (meltable in 0.5s on descent path)
  fr(285, 488, 3, 30, Material.THIN_ICE);

  // Serpentine L4 Descent Shaft (x = 254..280, y = 518..579 -> 27px wide >= 24px, drops onto L4 O2 Sanctuary!)
  fr(254, 518, 27, 62, Material.EMPTY);
  fr(254, 536, 6, 2, Material.RUIN_STONE);
  fr(275, 556, 6, 2, Material.RUIN_STONE);

  // 10.3 L4 Lower O2 Sanctuary (x = 212..292, y = 548..579; floor y = 580 holds `vent_hg_l4_abyss` at 272, 580)
  fr(212, 548, 81, 32, Material.EMPTY);
  fr(253, 580, 40, 6, Material.RUIN_STONE);
  fr(212, 580, 12, 6, Material.RUIN_STONE);

  // 10.4 L5 High-Pressure Core Antechamber & Glowing Core Cavity (x = 224..252, y = 580..767 -> 29px wide >= 24px!)
  // Gravity attenuates from 1.38G down to ~0.25G; maps cleanly via +720 shift to back rising well x = 944..972!
  fr(224, 580, 29, 188, Material.EMPTY);
  fr(208, 636, 61, 42, Material.EMPTY); // L5 Core Antechamber
  fr(208, 658, 8, 2, Material.RUIN_STONE);
  fr(261, 658, 8, 2, Material.RUIN_STONE);
  // Decorative glass-encased molten amber veins framing L5 Core Antechamber & Core Throat
  fr(202, 640, 4, 34, Material.LAVA);
  fr(206, 640, 2, 34, Material.GLASS);
  fr(271, 640, 4, 34, Material.LAVA);
  fr(269, 640, 2, 34, Material.GLASS);
  fr(214, 708, 7, 54, Material.LAVA);
  fr(221, 708, 3, 54, Material.GLASS);
  fr(256, 708, 7, 54, Material.LAVA);
  fr(253, 708, 3, 54, Material.GLASS);

  // 11. v0.7 Back Continent "风蚀钻探前哨" (x = 720..1385) — Antipodal Rising Well, Core Seal Vault & Twin Towers
  // 11.1 L5–L2 Antipodal Rising Well (x = 944..972 exact antipode of 224..252; 25px clear updraft center 946..970!)
  fr(944, 708, 29, 60, Material.EMPTY);
  fr(934, 708, 7, 54, Material.LAVA);
  fr(941, 708, 3, 54, Material.GLASS);
  fr(976, 708, 7, 54, Material.LAVA);
  fr(973, 708, 3, 54, Material.GLASS);
  fr(940, 100, 37, 608, Material.EMPTY);
  for (let ly = 688, side = 0; ly >= 140; ly -= 34, side ^= 1) {
    fr(side === 0 ? 940 : 971, ly, 6, 2, Material.RUIN_STONE);
  }
  fr(940, 115, 6, 2, Material.RUIN_STONE); // Top rest step beneath 3px THIN_ICE lid (20px headroom below y=95)
  // 4 Geological Milestone Chambers along 660px ascent (eliminates monotony + mid-shaft O2 checkpoint)
  fr(930, 592, 57, 36, Material.EMPTY);
  fr(930, 614, 8, 2, Material.RUIN_STONE);
  fr(979, 614, 8, 2, Material.RUIN_STONE);
  fr(920, 446, 67, 38, Material.EMPTY); // L4 Mid-Shaft O2 Chamber
  fr(920, 468, 20, 4, Material.RUIN_STONE); // Safe O2 platform outside updraft (`vent_hg_back_shaft` at 930, 468)
  fr(930, 296, 57, 38, Material.EMPTY);
  fr(930, 318, 8, 2, Material.RUIN_STONE);
  fr(979, 318, 8, 2, Material.RUIN_STONE);
  fr(930, 176, 57, 34, Material.EMPTY);
  fr(930, 198, 8, 2, Material.RUIN_STONE);
  fr(979, 198, 8, 2, Material.RUIN_STONE);
  // Top well mouth sealed by 3px meltable THIN_ICE lid (x = 944..972, y = 92..94)
  fr(944, 92, 29, 8, Material.EMPTY);
  fr(944, 92, 29, 3, Material.THIN_ICE);

  // Wind-Eroded Drilling Outpost pads flanking the well mouth (y = 92)
  fr(910, 92, 34, 6, Material.RUIN_STONE); // West pad holding `vent_hg_back` (932, 92)
  fr(906, 94, 4, 4, Material.RUIN_STONE);
  fr(973, 92, 92, 6, Material.RUIN_STONE); // East pad holding `hg_core_stele` (984, 92) & Core Seal Vault

  // 11.2 Back Core Seal Vault (x = 996..1048, y = 60..92) — unlocked ONLY with active Core Overcharge!
  fr(973, 64, 94, 28, Material.EMPTY); // Ensure clean surface approach across outpost, vault & east terrace
  fr(996, 60, 53, 32, Material.RUIN_STONE);
  fr(1000, 64, 44, 28, Material.EMPTY); // Vault interior (floor y = 92 holds `upgrade_thermal_coil` at 1024, 92)
  fr(996, 68, 4, 24, Material.EMPTY); // Doorway for `hg_core_seal_door` (24px tall)
  fr(1012, 60, 25, 4, Material.GLASS); // Surface viewing skylight teasing `thermal_coil` inside!
  // West catwalk step (20px headroom below y=72..91!) & solid east stair block so player crosses smoothly to Twin Towers
  fr(980, 70, 12, 2, Material.RUIN_STONE);
  fr(1049, 76, 9, 16, Material.RUIN_STONE);

  // 11.3 v0.7 Puzzle #2: "风蚀双塔 · 深谷水桥" (x = 1068..1240, y = 44..172)
  // West Wind Tower breezeway (x = 1068..1115, y = 52..97; open 24px passage y = 68..91)
  fr(1064, 68, 52, 24, Material.EMPTY);
  fr(1064, 92, 52, 6, Material.RUIN_STONE);
  fr(1066, 52, 51, 4, Material.RUIN_STONE);
  fr(1068, 56, 4, 12, Material.RUIN_STONE);
  fr(1112, 56, 4, 12, Material.RUIN_STONE);
  // Deep Rift Chasm (x = 1116..1185, y = 92..165 -> 70px wide x 74px deep dark chasm!)
  fr(1112, 92, 129, 80, Material.RUIN_STONE); // Indestructible chasm & East Tower foundation
  fr(1116, 80, 70, 86, Material.EMPTY); // Clear any wave soil above y=92 + chasm interior (floor y = 166)
  // West chasm climbable return steps (20px vertical headroom between each!)
  fr(1116, 110, 10, 2, Material.RUIN_STONE);
  fr(1116, 132, 10, 2, Material.RUIN_STONE);
  fr(1116, 154, 10, 2, Material.RUIN_STONE);
  // Suspended Glass-Walled Glacial Cistern beneath East Tower arch (x = 1144..1183, y = 110..139; 26px headroom below!)
  fr(1144, 110, 42, 4, Material.RUIN_STONE); // Ceiling
  fr(1144, 114, 3, 26, Material.GLASS); // Transparent watertight west window (includes bottom corner seal!)
  fr(1147, 114, 37, 22, Material.WATER); // 814 water cells (fills sensor + quenches lava trench into obsidian!)
  fr(1184, 114, 2, 26, Material.RUIN_STONE); // Solid east bulkhead cleanly separating cistern from doorway
  fr(1147, 136, 14, 4, Material.THIN_ICE); // Beacon-revealed meltable ice plug (~26-29px from chasm floor/steps)
  fr(1161, 136, 23, 4, Material.GLASS); // Transparent watertight east floor pane
  // Chasm floor water sensor basin (`hg_bridge_hydro_sensor`: x = 1138..1171, y = 158..165) & east lava trench
  fr(1136, 162, 2, 4, Material.RUIN_STONE);
  fr(1172, 162, 3, 4, Material.RUIN_STONE);
  fr(1175, 162, 11, 4, Material.LAVA); // Quenched by overflowing meltwater into walkable OBSIDIAN bridge + STEAM!

  // East Wind Tower (x = 1186..1240, y = 44..172; 48px sheer wind-cliff wall blocks 1.38G surface jumping!)
  fr(1186, 46, 54, 114, Material.RUIN_STONE);
  fr(1183, 44, 58, 5, Material.RUIN_STONE); // Overhang cap preventing surface cheese
  fr(1186, 136, 6, 24, Material.EMPTY); // Doorway for `hg_twin_bridge_gate` (1188..1191, y = 136..159, sill y = 160)
  fr(1192, 68, 44, 92, Material.EMPTY); // Interior stairwell chamber (44px wide, 22px clear center)
  fr(1236, 68, 5, 24, Material.EMPTY); // East surface exit doorway onto y = 92 eastern plateau!
  // Alternating 11px steps (<=18px climb each, >=20px headroom everywhere!)
  fr(1225, 146, 11, 2, Material.RUIN_STONE);
  fr(1192, 130, 11, 2, Material.RUIN_STONE);
  fr(1225, 116, 11, 2, Material.RUIN_STONE);
  fr(1192, 98, 11, 2, Material.RUIN_STONE);
  fr(1224, 92, 12, 2, Material.RUIN_STONE); // East interior exit landing (22px headroom over y=116 step!)
  fr(1236, 92, 10, 4, Material.RUIN_STONE); // East threshold sill onto plateau

  // Create metadata & write closed GridDoors (hg_vault_door_w, hg_vault_door_e, hg_cliff_gate)
  const meta = createHourglassMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Initial settle (26 frames at 1.38G) so the burying sand dune and loose dunes settle cleanly before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 26; i++) {
    grid.step(0, 1.38);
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

  // 3.5 Upper Hall Sand Prism Relic Pedestal (262, 126)
  const prism = worldToScreen(262, 126);
  if (prism.visible) {
    drawRelicPedestal(
      ctx,
      Math.round(prism.sx),
      Math.round(prism.sy),
      animTick,
      (state.relicMask & 2) !== 0,
      '#fff4b8',
      '#f5b454',
      'rgba(255,214,102,.48)',
      'rgba(245,168,60,0)'
    );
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

  // 8. Subtle carved stone trim beside the Mid-Hall East blind-wall 7px peephole (non-luminous affordance)
  const peepMark = worldToScreen(495, 149);
  if (peepMark.visible) {
    const px = Math.round(peepMark.sx);
    const py = Math.round(peepMark.sy);
    ctx.fillStyle = '#9c8369';
    ctx.fillRect(px, py - 1, 1, 3);
    ctx.fillRect(px - 1, py - 2, 1, 1);
    ctx.fillRect(px - 1, py + 2, 1, 1);
  }

  // 9. v0.6 Back Continent "风蚀钻探前哨" — Ancient Drilling Rig Ruins (958, 92) & Core Stele (994, 92)
  const rig = worldToScreen(958, 92);
  if (rig.visible) {
    const rx = Math.round(rig.sx);
    const ry = Math.round(rig.sy);
    // Straddling iron-stone tripod posts framing the ice-sealed antipodal well (x = 944..972)
    ctx.fillStyle = '#5c4d44';
    ctx.fillRect(rx - 18, ry - 18, 2, 18);
    ctx.fillRect(rx + 16, ry - 18, 2, 18);
    ctx.fillStyle = '#8b735c';
    ctx.fillRect(rx - 19, ry - 20, 38, 2);
    ctx.fillRect(rx - 14, ry - 18, 2, 3);
    ctx.fillRect(rx + 12, ry - 18, 2, 3);
    // Amber warning beacon on crossbar
    ctx.fillStyle = (animTick & 31) < 16 ? '#ffd87a' : '#d68f3c';
    ctx.fillRect(rx - 1, ry - 22, 2, 2);
  }

  const coreStele = worldToScreen(984, 92);
  if (coreStele.visible) {
    const cx = Math.round(coreStele.sx);
    const cy = Math.round(coreStele.sy);
    drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 214, 108, 0.4)', 'rgba(245, 168, 60, 0)');
    ctx.fillStyle = '#625470';
    ctx.fillRect(cx - 5, cy - 16, 10, 16);
    ctx.fillStyle = '#9b86ad';
    ctx.fillRect(cx - 4, cy - 18, 8, 2);
    // Core-transit diamond-circle glyph
    const glint = (animTick & 15) < 8 ? '#fff0a6' : '#f5b454';
    ctx.fillStyle = glint;
    ctx.fillRect(cx, cy - 14, 1, 5);
    ctx.fillRect(cx - 2, cy - 12, 5, 1);
    ctx.fillStyle = '#7efcff';
    ctx.fillRect(cx - 2, cy - 7, 5, 1);
    ctx.fillRect(cx - 1, cy - 5, 3, 1);
  }

  // 10. v0.7 L3 Twin-Wedge Exploration Stele (214, 394) & Wedge Directional Chevron Hints
  const deepStele = worldToScreen(214, 394);
  if (deepStele.visible) {
    const sx = Math.round(deepStele.sx);
    const sy = Math.round(deepStele.sy);
    ctx.fillStyle = '#5c4e68';
    ctx.fillRect(sx - 4, sy - 14, 8, 14);
    ctx.fillStyle = '#927da6';
    ctx.fillRect(sx - 3, sy - 16, 6, 2);
    ctx.fillStyle = (animTick & 15) < 8 ? '#ffe288' : '#7efcff';
    ctx.fillRect(sx - 2, sy - 11, 4, 1);
    ctx.fillRect(sx - 1, sy - 8, 3, 1);
    ctx.fillRect(sx - 2, sy - 5, 4, 1);
  }
  const dw1 = worldToScreen(244, 314);
  if (dw1.visible) {
    ctx.fillStyle = 'rgba(255, 224, 138, 0.72)';
    ctx.fillRect(Math.round(dw1.sx) - 3, Math.round(dw1.sy), 2, 1);
    ctx.fillRect(Math.round(dw1.sx) - 5, Math.round(dw1.sy) + 1, 2, 1);
  }
  const dw2 = worldToScreen(254, 344);
  if (dw2.visible) {
    ctx.fillStyle = 'rgba(255, 224, 138, 0.72)';
    ctx.fillRect(Math.round(dw2.sx) - 3, Math.round(dw2.sy), 2, 1);
    ctx.fillRect(Math.round(dw2.sx) - 5, Math.round(dw2.sy) + 1, 2, 1);
  }

  // 11. v0.7 Subtle animated core-resonance updraft ribbons in Back Antipodal Rising Well (x = 958)
  const shaftMid = worldToScreen(958, 420);
  if (shaftMid.sx >= -32 && shaftMid.sx <= ctx.canvas.width + 32) {
    const sx = Math.round(shaftMid.sx);
    const phase = (animTick * 1.5) % 44;
    ctx.fillStyle = 'rgba(255, 218, 120, 0.28)';
    for (let wy = 736; wy >= 112; wy -= 44) {
      const p = worldToScreen(958, wy - phase);
      if (!p.visible) continue;
      const py = Math.round(p.sy);
      ctx.fillRect(sx - 6, py, 1, 7);
      ctx.fillRect(sx + 5, py + 5, 1, 7);
    }
  }

  // 12. v0.7 Back Core Seal Vault Upgrade Pedestal: thermal_coil (1024, 92)
  const coilPed = worldToScreen(1024, 92);
  if (coilPed.visible) {
    drawUpgradePedestal(
      ctx,
      Math.round(coilPed.sx),
      Math.round(coilPed.sy),
      animTick,
      (state.upgradeMask & UPGRADE_BIT_THERMAL) !== 0,
      'thermal_coil'
    );
  }

  // 13. v0.7 Back Wind-Eroded Twin Towers Stele (1080, 92) & Tower Beacon Finials
  const twinStele = worldToScreen(1080, 92);
  if (twinStele.visible) {
    const sx = Math.round(twinStele.sx);
    const sy = Math.round(twinStele.sy);
    ctx.fillStyle = '#6c584a';
    ctx.fillRect(sx - 4, sy - 14, 8, 14);
    ctx.fillStyle = '#9c826b';
    ctx.fillRect(sx - 3, sy - 16, 6, 2);
    ctx.fillStyle = (animTick & 15) < 8 ? '#7efcff' : '#ffd87a';
    ctx.fillRect(sx - 2, sy - 11, 4, 1);
    ctx.fillRect(sx - 2, sy - 8, 4, 1);
    ctx.fillRect(sx - 1, sy - 5, 2, 1);
  }
  const twWest = worldToScreen(1091, 52);
  if (twWest.visible) {
    const tx = Math.round(twWest.sx);
    const ty = Math.round(twWest.sy);
    ctx.fillStyle = '#8b735c';
    ctx.fillRect(tx - 1, ty - 6, 2, 6);
    ctx.fillStyle = (animTick & 31) < 16 ? '#ffd87a' : '#d68f3c';
    ctx.fillRect(tx - 1, ty - 8, 2, 2);
  }
  const twEast = worldToScreen(1212, 44);
  if (twEast.visible) {
    const tx = Math.round(twEast.sx);
    const ty = Math.round(twEast.sy);
    ctx.fillStyle = '#8b735c';
    ctx.fillRect(tx - 1, ty - 7, 2, 7);
    ctx.fillStyle = (animTick & 15) < 8 ? '#7efcff' : '#ffd87a';
    ctx.fillRect(tx - 1, ty - 9, 2, 2);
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
