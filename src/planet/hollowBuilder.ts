import { LOOP_DURATION_SECONDS, TIMELINE_WINDOWS } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawRadialGlow, drawRelicPedestal, evaluateMechanisms, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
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

function computeHollowSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // 640-periodic base wave guarantees 0px shift on front [0, 640) & seamless wrap at x = 640 and x = 1280 <-> 0
    const theta = (x / 640) * Math.PI * 2;
    let y = 96 + Math.sin(theta * 3) * 2.5 + Math.cos(theta * 2) * 1.5;
    if (x >= 20 && x <= 192) {
      y = lerpZone(x, 20, 192, 12, y, 96);
    } else if (x >= 448 && x <= 596) {
      y = lerpZone(x, 448, 596, 12, y, 96);
    } else if (x >= 796 && x <= 1224) {
      y = lerpZone(x, 796, 1224, 16, y, 96); // Back continent: Outer-Ring Ruins, Launcher Vault, Accumulator Station & return plateau
    }
    sy[x] = Math.round(y);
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

  const sensors: PixelSensorRegion[] = [
    {
      id: 'hollow_steam_sensor',
      x: 518,
      y: 122,
      w: 28,
      h: 13,
      targetMaterials: [Material.STEAM],
      threshold: 16,
      releaseThreshold: 8,
      latch: true,
      label: '暗腔汽压皿',
      conduitPoints: [
        { x: 518, y: 128 },
        { x: 462, y: 128 },
        { x: 462, y: 118 },
      ],
      gaugeX: 515,
      gaugeY: 135,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hollow_back_steam_a',
      x: 1084,
      y: 123,
      w: 20,
      h: 19,
      targetMaterials: [Material.STEAM],
      threshold: 14,
      releaseThreshold: 8,
      latch: true,
      label: '双联汽压皿 · 甲',
      conduitPoints: [
        { x: 1084, y: 132 },
        { x: 1042, y: 132 },
        { x: 1042, y: 122 },
      ],
      gaugeX: 1080,
      gaugeY: 141,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'hollow_back_steam_b',
      x: 1108,
      y: 123,
      w: 27,
      h: 19,
      targetMaterials: [Material.STEAM],
      threshold: 14,
      releaseThreshold: 8,
      latch: true,
      label: '双联汽压皿 · 乙',
      conduitPoints: [
        { x: 1121, y: 141 },
        { x: 1121, y: 148 },
        { x: 1042, y: 148 },
        { x: 1042, y: 145 },
      ],
      gaugeX: 1136,
      gaugeY: 141,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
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
    interactables,
    sensors,
    doors,
    antigravityZones: [
      { x: 284, y: 164, w: 72, h: 56, accelY: -310, maxUpVy: -68 }, // Central Singularity Sanctum updraft (0px shift!)
      { x: 244, y: 318, w: 24, h: 186, accelY: -205, maxUpVy: -44 }, // L3/L4 Vertical Crumbling-Bridge ring draft
      { x: 838, y: 540, w: 27, h: 150, accelY: -275, maxUpVy: -62 }, // Back antipodal rising well updrafts
      { x: 838, y: 390, w: 27, h: 142, accelY: -295, maxUpVy: -58 },
      { x: 838, y: 240, w: 27, h: 142, accelY: -315, maxUpVy: -54 },
      { x: 838, y: 92, w: 27, h: 140, accelY: -330, maxUpVy: -52 },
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
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeHollowSurfaceY(w);

  // 1. Base volcanic violet-slate crust
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) {
      grid.set(x, y, Material.BEDROCK);
    }
  }

  // 2. West Landing Pad & Observation Terrace (x = 24..191, y = 96)
  fr(24, 96, 168, 8, Material.RUIN_STONE);
  fr(58, 95, 36, 1, Material.WOOD);
  // Vacuumable golden sand heap (~260 grains at x = 148..178) for early-window bridge heat shielding
  for (let x = 148; x <= 178; x++) {
    const dist = Math.abs(x - 163) / 15.5;
    const peakH = Math.max(1, Math.round(13 * (1 - dist * dist)));
    for (let dy = 1; dy <= peakH; dy++) {
      grid.set(x, 96 - dy, Material.SAND);
    }
  }

  // 3. Open Chasm beneath the 3-Span Molten Bridge (x = 192..448, y = 96..143)
  for (let y = 96; y <= 143; y++) {
    const t = (y - 96) / 47;
    const x0 = Math.round(192 + t * 44);
    const x1 = Math.round(448 - t * 30);
    for (let x = x0; x <= x1; x++) {
      grid.set(x, y, Material.EMPTY);
    }
  }

  // 4. Three-Span Crumbling Bridge (x = 192..448, y = 96..101) + Two Indestructible Piers
  fr(192, 96, 77, 6, Material.CRUMBLING_STONE); // West span (192..268)
  fr(269, 96, 13, 12, Material.RUIN_STONE); // West-Mid pier (269..281)
  fr(282, 96, 77, 6, Material.CRUMBLING_STONE); // Mid span (282..358)
  fr(359, 96, 13, 12, Material.RUIN_STONE); // Mid-East pier (359..371)
  fr(372, 96, 77, 6, Material.CRUMBLING_STONE); // East span (372..448)

  // Mid-chasm thin rescue stepping piers (20px headroom above and below) so falling onto sealed roof never softlocks
  fr(244, 122, 14, 2, Material.RUIN_STONE);
  fr(382, 122, 14, 2, Material.RUIN_STONE);

  // 5. Overhead Dripping Overhang Roof (y = 48..62 -> 34px headroom >= 20px!)
  fr(196, 48, 248, 15, Material.RUIN_STONE);
  // Three sealed glowing magma reservoirs inside overhang directly above drip nozzles (x = 232, 316, 400)
  for (const dx of [232, 316, 400]) {
    fr(dx - 4, 52, 9, 7, Material.LAVA);
    fr(dx - 1, 61, 3, 2, Material.EMPTY);
  }
  // West bridgehead overhead THIN_ICE water pocket (x = 200..221, y = 65..73 -> clear of x=232 drip & 22px headroom above y=96)
  fr(200, 65, 22, 9, Material.RUIN_STONE);
  fr(202, 66, 18, 6, Material.WATER);
  fr(206, 72, 10, 2, Material.THIN_ICE);

  // 6. East Molten Observatory (x = 460..586, y = 68..96 -> 28px headroom) + 6x8px Floor Slit Dark Chamber
  fr(449, 96, 142, 8, Material.RUIN_STONE); // Observatory floor & east abutment
  fr(456, 63, 134, 5, Material.RUIN_STONE); // Observatory roof
  fr(456, 68, 134, 28, Material.EMPTY); // Open 28px-tall hall with wide west/east arches

  // Protective indestructible stone shell around maintenance vestibule & pitch-dark chamber (x = 456..584, y = 104..152)
  fr(456, 104, 128, 49, Material.RUIN_STONE);

  // Maintenance access shaft (x = 486..509, 24px wide; east wall step at y = 112 leaves 18px clear vertical shaft!)
  fr(486, 96, 24, 34, Material.EMPTY);
  fr(504, 112, 6, 3, Material.RUIN_STONE);
  fr(498, 126, 12, 4, Material.RUIN_STONE);
  // Vestibule facing hollow_shortcut_gate (x = 464..486, y = 106..129 -> 24px headroom)
  fr(464, 106, 22, 24, Material.EMPTY);
  // Shortcut gate doorway (x = 460..463, y = 106..129 -> 24px tall)
  fr(460, 106, 4, 24, Material.EMPTY);

  // Pitch-dark lower chamber (x = 514..578, y = 104..147) sealed from vestibule by 4px stone wall (x = 510..513)
  fr(514, 104, 65, 44, Material.EMPTY);
  // 6x8px floor slit (x = 551..556, y = 96..103): strictly narrower than 7px astronaut, admits 3x3px Scout Beacon & gun ray!
  fr(551, 96, 6, 8, Material.EMPTY);
  // Safe beacon landing perch beneath slit + 2px curb keeping beacon dry & away from lava grate
  fr(550, 136, 29, 12, Material.RUIN_STONE);
  fr(548, 134, 2, 14, Material.RUIN_STONE);

  // High-level sealed WATER pocket inside dark chamber (x = 518..547, y = 106..117; watertight on all 4 sides!)
  fr(514, 104, 4, 17, Material.RUIN_STONE); // Watertight west wall flush with chamber wall
  fr(518, 106, 30, 12, Material.WATER);
  fr(518, 118, 20, 3, Material.RUIN_STONE); // West bottom support
  fr(548, 104, 2, 10, Material.GLASS); // Transparent watertight east pane so 64-ray beacon light reveals water tank!
  // Slit-meltable THIN_ICE drain plug (x = 538..549, y = 114..120; ~30px straight/diagonal through 6x8px slit!)
  fr(538, 118, 10, 3, Material.THIN_ICE);
  fr(548, 114, 2, 7, Material.THIN_ICE);

  // Grated Molten Lava Reaction Pit directly beneath water spill (x = 518..547, y = 138..147)
  fr(518, 142, 30, 6, Material.LAVA);
  fr(518, 138, 30, 2, Material.RUIN_STONE);
  for (let gx = 521; gx <= 545; gx += 6) {
    fr(gx, 138, 3, 2, Material.EMPTY);
  }

  // 7. Singularity Sanctum (x = 236..428, y = 150..228)
  fr(230, 144, 204, 96, Material.RUIN_STONE);
  fr(236, 150, 193, 74, Material.EMPTY); // Main 74px-tall sanctum interior
  // Sanctum roof center plug (x = 304..336, y = 144..149 -> 33px wide CRUMBLING_STONE, smashed open at 1:45!)
  fr(304, 144, 33, 6, Material.CRUMBLING_STONE);
  // West High Plateau (x = 236..283, floor y = 178 -> 28px headroom) holding ●-61 stele & O2 crystal
  fr(236, 178, 48, 46, Material.RUIN_STONE);
  // East High Terrace (x = 357..428, floor y = 178 -> 28px headroom) connecting to shortcut/return staircase
  fr(357, 178, 72, 46, Material.RUIN_STONE);
  // Bottom Singularity Vortex Core (x = 288..352, y = 224..238 open gravity well)
  fr(288, 224, 65, 15, Material.EMPTY);

  // 8. 26px-Clearance Diagonal Shortcut & Safe Return Staircase (x = 416..459, y = 178 -> 130)
  for (let x = 416; x <= 459; x++) {
    const t = (x - 416) / 43;
    const floorY = Math.round(178 - t * 48);
    fr(x, floorY - 26, 1, 26, Material.EMPTY);
    fr(x, floorY, 1, 5, Material.RUIN_STONE);
    fr(x, floorY - 30, 1, 4, Material.RUIN_STONE);
  }
  // Re-ensure shortcut gate frame (x = 460..463, y = 106..129), lintel, and observatory west floor stay crisp
  fr(449, 96, 15, 8, Material.RUIN_STONE);
  fr(460, 104, 4, 2, Material.RUIN_STONE);
  fr(460, 106, 4, 24, Material.EMPTY);
  fr(460, 130, 4, 4, Material.RUIN_STONE);

  // 9. v0.6 West-Ring Deep Mantle Entrance & L3/L4 Core Transit (strictly isolated from central singularityZone 288..352, y=228..244!)
  // Sand-sealed U-trap bore mouth at west bridgehead outer edge (x = 160..186, y = 96..125 -> 27px wide >= 24px).
  // Natural 45-deg repose floor extends west under intact landing slab (y=96..103) so ZERO sand spills into vertical shaft at t=0!
  fr(160, 96, 27, 30, Material.EMPTY);
  fr(138, 104, 22, 22, Material.EMPTY); // 22px headroom >= 20px beneath intact landing slab y=96..103
  fr(138, 126, 51, 5, Material.RUIN_STONE); // Solid repose floor (x = 138..188)
  fr(138, 124, 2, 2, Material.RUIN_STONE); // 2px sand-retaining lip (20px headroom above lip)
  fr(181, 112, 6, 2, Material.RUIN_STONE); // Climb-out ledge inside pit (leaves 21px clear drop >= 18px)
  for (let y = 96; y <= 125; y++) {
    for (let x = 160; x <= 186; x++) {
      if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.SAND);
    }
  }
  for (let x = 140; x <= 159; x++) {
    const slopeTop = 105 + (160 - x);
    for (let y = slopeTop; y <= 125; y++) {
      if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.SAND);
    }
  }

  // West-ring vertical descent shaft (x = 112..137, y = 104..255 -> 26px wide >= 24px, safely below intact surface & hollow_surface_stele!)
  fr(112, 104, 26, 152, Material.EMPTY);
  for (let ly = 128, side = 0; ly <= 212; ly += 28, side ^= 1) {
    fr(side === 0 ? 112 : 133, ly, 5, 2, Material.RUIN_STONE); // 21px clear shaft >= 18px
  }
  fr(112, 238, 5, 2, Material.RUIN_STONE); // West-wall step clear of east sloped corridor

  // Sloped mantle ring corridor routing below Singularity Sanctum west shell (32px vertical cut -> >= 26px perpendicular clearance >= 24px redline!)
  for (let x = 120; x <= 188; x++) {
    const t = (x - 120) / 68;
    const floorY = Math.round(256 + t * 50); // 256 at west shaft -> 306 at Mid L3 cavern
    fr(x, floorY - 32, 1, 32, Material.EMPTY);
  }

  // Mid L3 Deep-Mantle Dark Ring Entry Cavern (x = 180..268, y = 274..315; strictly west of central singularityZone x=288..352!)
  fr(180, 274, 89, 42, Material.EMPTY);
  // Safe ledge holding `vent_hollow_mantle` (208, 308), `hollow_deep_stele` (192, 308) & fresh golden sand pile for bridge shielding!
  fr(180, 308, 63, 8, Material.RUIN_STONE);
  for (let x = 224; x <= 242; x++) {
    const dist = Math.abs(x - 233) / 9.5;
    const peakH = Math.max(1, Math.round(9 * (1 - dist * dist)));
    for (let dy = 1; dy <= peakH; dy++) {
      grid.set(x, 308 - dy, Material.SAND);
    }
  }

  // 9.1 v0.7 Puzzle #1: "环奇点熔蚀竖桥链" (x = 154..268, y = 316..514 — strictly isolated from central singularity x0=288!)
  // Three staggered CRUMBLING_STONE bridges under controlled ceiling magma drips + overhead THIN_ICE quench pocket
  // + east ring antigravity updraft column (x=244..268) so player can shield bridges with sand, quench into basalt, or leap cleanly!
  fr(154, 316, 115, 198, Material.EMPTY);
  // Overhead THIN_ICE meltwater pocket on upper west wall (optional basalt/steam quench play)
  fr(154, 320, 26, 13, Material.RUIN_STONE);
  fr(156, 322, 22, 8, Material.WATER);
  fr(168, 330, 10, 3, Material.THIN_ICE);

  // Tier 1 Crumbling Bridge (y = 354..358) & hooded magma drip nozzle (x = 198, y = 325)
  fr(192, 316, 13, 10, Material.RUIN_STONE);
  fr(194, 318, 9, 6, Material.LAVA);
  fr(197, 324, 3, 2, Material.EMPTY);
  fr(154, 354, 15, 5, Material.RUIN_STONE);
  fr(169, 354, 56, 5, Material.CRUMBLING_STONE);
  fr(225, 354, 14, 5, Material.RUIN_STONE);

  // Tier 2 Crumbling Bridge (y = 402..406) & hooded magma drip nozzle (x = 224, y = 373)
  fr(218, 364, 13, 10, Material.RUIN_STONE);
  fr(220, 366, 9, 6, Material.LAVA);
  fr(223, 372, 3, 2, Material.EMPTY);
  fr(182, 402, 14, 5, Material.RUIN_STONE);
  fr(196, 402, 56, 5, Material.CRUMBLING_STONE);
  fr(252, 402, 17, 5, Material.RUIN_STONE);

  // Tier 3 Crumbling Bridge (y = 452..456) & hooded magma drip nozzle (x = 196, y = 421)
  fr(190, 412, 13, 10, Material.RUIN_STONE);
  fr(192, 414, 9, 6, Material.LAVA);
  fr(195, 420, 3, 2, Material.EMPTY);
  fr(154, 452, 15, 5, Material.RUIN_STONE);
  fr(169, 452, 56, 5, Material.CRUMBLING_STONE);
  fr(225, 452, 14, 5, Material.RUIN_STONE);

  // Bottom west lava catch sump (strictly bounded by 2px curb) & dry east crossing throat
  fr(154, 508, 34, 6, Material.LAVA);
  fr(188, 504, 3, 10, Material.RUIN_STONE);
  fr(191, 506, 42, 8, Material.RUIN_STONE);

  // 9.2 L4 Descent Throat & Lower O2 Sanctuary (x = 176..268, y = 506..583; floor y = 584 holds `vent_hollow_l4_abyss` at 248, 584)
  fr(233, 506, 36, 78, Material.EMPTY); // 36px wide >= 24px
  fr(176, 540, 93, 44, Material.EMPTY);
  fr(176, 584, 22, 6, Material.RUIN_STONE);
  fr(225, 584, 44, 6, Material.RUIN_STONE);
  // Glass-sealed magma vein along L4 west wall (safe ambient glow + Thermal Coil recharge)
  fr(170, 544, 4, 34, Material.LAVA);
  fr(174, 544, 2, 34, Material.GLASS);

  // 9.3 L5 Dark-Violet Core Antechamber & Core Cavity (x = 198..224, y = 584..703 -> 27px wide >= 24px!)
  // Maps cleanly via +640 antipode shift directly into back rising well x = 838..864!
  fr(198, 584, 27, 120, Material.EMPTY);
  fr(180, 622, 63, 38, Material.EMPTY);
  fr(180, 642, 12, 2, Material.RUIN_STONE);
  fr(231, 642, 12, 2, Material.RUIN_STONE);
  fr(174, 626, 4, 30, Material.LAVA);
  fr(178, 626, 2, 30, Material.GLASS);
  fr(245, 626, 4, 30, Material.LAVA);
  fr(243, 626, 2, 30, Material.GLASS);

  // 10. v0.7 Back Continent "外环残桥废墟" (x = 640..1279) — Antipodal Rising Well, Backside Launcher Vault & 6px-Slit Twin Steam Station
  // 10.1 L5–L2 Antipodal Rising Well (x = 838..864 exact antipode of 198..224; 29px clear updraft center!)
  fr(838, 620, 27, 84, Material.EMPTY);
  fr(832, 96, 39, 525, Material.EMPTY);
  for (let ly = 608, side = 0; ly >= 120; ly -= 32, side ^= 1) {
    fr(side === 0 ? 832 : 866, ly, 5, 2, Material.RUIN_STONE);
  }
  // 3 Geological Milestone Alcoves along 600px ascent (eliminates vertical monotony + mid-shaft O2)
  fr(822, 540, 59, 36, Material.EMPTY);
  fr(822, 562, 8, 2, Material.RUIN_STONE);
  fr(873, 562, 8, 2, Material.RUIN_STONE);
  fr(812, 398, 69, 36, Material.EMPTY); // L4 Mid-Shaft O2 Chamber
  fr(812, 420, 20, 4, Material.RUIN_STONE); // Safe O2 ledge holding `vent_hollow_back_shaft` (822, 420)
  fr(822, 228, 59, 36, Material.EMPTY);
  fr(822, 250, 8, 2, Material.RUIN_STONE);
  fr(873, 250, 8, 2, Material.RUIN_STONE);
  fr(838, 94, 27, 8, Material.EMPTY);

  // Outer-Ring Broken Bridge Ruins stone terraces flanking the rising well (y = 96)
  fr(810, 96, 28, 6, Material.RUIN_STONE); // West terrace pad
  fr(806, 98, 4, 4, Material.RUIN_STONE);
  fr(865, 96, 70, 6, Material.RUIN_STONE); // East ruin pad holding vent_hollow_back (884,96) & hollow_core_stele (920,96)

  // 10.2 Back Core Seal Vault & Permanent "背面奇点弹射井" (x = 934..996, y = 60..116)
  // Unlocks permanently across loops when broken with Core Overcharge! Jumping into recessed well (962..990, y>=102)
  // triggers white-hole launch directly into outer-ring space with 20s Space Overclock (+35% thrust)!
  fr(865, 60, 145, 36, Material.EMPTY); // Clean surface approach
  fr(934, 60, 63, 56, Material.RUIN_STONE);
  fr(938, 64, 55, 32, Material.EMPTY); // Vault interior (32px headroom)
  fr(934, 72, 4, 24, Material.EMPTY); // Doorway for `hollow_core_seal_door` (24px tall)
  fr(950, 60, 34, 4, Material.GLASS); // Viewing skylight revealing shimmering violet-gold launcher well!
  fr(962, 96, 29, 16, Material.EMPTY); // Recessed Backside Singularity Launcher Well (floor y = 112)
  fr(997, 80, 9, 16, Material.RUIN_STONE); // Smooth east step-down toward Accumulator Station

  // 10.3 v0.7 Puzzle #2: "残桥蓄能站 · 6px 窄缝双联汽室" (x = 1000..1168, y = 66..156)
  // Surface Station Breezeway (x = 1012..1160, y = 70..95 -> 26px headroom, floor y = 96)
  fr(1004, 96, 164, 6, Material.RUIN_STONE);
  fr(1012, 66, 148, 4, Material.RUIN_STONE);
  fr(1012, 70, 148, 26, Material.EMPTY);
  // Subterranean Maintenance Gallery, 6x8px Wall Slit & Twin Pitch-Dark Steam Chambers
  fr(1000, 102, 144, 54, Material.RUIN_STONE);
  // Access shaft (x = 1046..1069, y = 96..145 -> 24px wide >= 18px)
  fr(1046, 96, 24, 50, Material.EMPTY);
  fr(1064, 114, 6, 2, Material.RUIN_STONE); // 18px clear shaft
  fr(1046, 130, 6, 2, Material.RUIN_STONE);
  // Operation corridor facing 6x8px slit (east) and `hollow_back_shortcut_gate` (west)
  fr(1044, 110, 32, 36, Material.EMPTY);
  fr(1062, 126, 14, 3, Material.RUIN_STONE); // Chest-height aiming shelf facing slit
  // 6x8px narrow wall slit (x = 1076..1081, y = 114..121): blocks 7x14px astronaut, admits 3x3px Scout Beacon & gun ray!
  fr(1076, 114, 6, 8, Material.EMPTY);
  // Pitch-Dark Twin Steam Chamber interior (x = 1082..1136, y = 106..151)
  fr(1082, 106, 55, 46, Material.EMPTY);
  fr(1082, 122, 6, 2, Material.GLASS); // Safe transparent beacon perch directly inside 6x8px slit
  // Chamber 1 (West): Overhead sealed WATER tank (x = 1086..1103, y = 107..115 -> 162 WATER cells) + THIN_ICE plug #1
  fr(1084, 107, 2, 9, Material.GLASS); // Watertight west window (y = 107..115; y = 116..120 stays open for gun ray!)
  fr(1086, 107, 18, 9, Material.WATER);
  fr(1086, 116, 18, 3, Material.THIN_ICE); // Plug #1 (~13..30px from slit; melting opens clear horizontal shot to Plug #2!)
  // Grated Lava Reaction Pit #1 (x = 1084..1103, y = 144..151)
  fr(1084, 147, 20, 5, Material.LAVA);
  fr(1084, 144, 20, 2, Material.RUIN_STONE);
  for (let gx = 1087; gx <= 1099; gx += 6) fr(gx, 144, 3, 2, Material.EMPTY);
  // Transparent GLASS partition (x = 1104..1105): watertight across y = 106..115, 5px ray pass-through at y = 116..120!
  fr(1104, 106, 2, 10, Material.GLASS);
  fr(1104, 121, 2, 31, Material.GLASS);
  // Chamber 2 (East): Overhead sealed WATER tank (x = 1108..1133, y = 107..115 -> 234 WATER cells) + THIN_ICE plug #2
  fr(1106, 107, 2, 9, Material.GLASS); // Watertight west window (y = 107..115)
  fr(1108, 107, 26, 9, Material.WATER);
  fr(1134, 106, 3, 13, Material.RUIN_STONE); // Watertight east bulkhead
  fr(1108, 116, 14, 3, Material.THIN_ICE); // Plug #2 (~35..46px from slit — strictly <= 46px base gun range!)
  fr(1122, 116, 12, 3, Material.RUIN_STONE);
  // Grated Lava Reaction Pit #2 (x = 1108..1133, y = 144..151)
  fr(1108, 147, 26, 5, Material.LAVA);
  fr(1108, 144, 26, 2, Material.RUIN_STONE);
  for (let gx = 1111; gx <= 1129; gx += 6) fr(gx, 144, 3, 2, Material.EMPTY);

  // AND-linked Accumulator Vault Door (`hollow_back_shortcut_gate`: x = 1040..1043, y = 122..145) & Inner Vault (1004..1039)
  fr(1040, 122, 4, 24, Material.EMPTY);
  fr(1004, 120, 36, 26, Material.EMPTY); // 26px headroom, floor y = 146 holds `hollow_station_archive` & `vent_hollow_station`

  // 0.62G broken bridge arch parkour east of Accumulator Station (>= 23px headroom above y=96 surface -> smooth wrap to x=1280->0!)
  fr(1170, 72, 26, 3, Material.RUIN_STONE);
  fr(1218, 68, 28, 3, Material.RUIN_STONE);

  const meta = createHollowMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Brief settle (16 frames at 0.62G) before binary snapshot capture
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) {
    grid.step(0, 0.62);
  }
  evaluateMechanisms(grid, meta.sensors, meta.doors, false);
  return meta;
}

function isColumnShielded(grid: CellularGrid, x: number): boolean {
  let sandCount = 0;
  for (let y = 86; y <= 95; y++) {
    const m = grid.get(x, y);
    if (m === Material.BASALT) return true;
    if (m === Material.SAND) sandCount++;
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

function drawHollowMiniStele(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  glow: boolean
): void {
  const p = worldToScreen(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  if (glow) drawRadialGlow(ctx, sx, sy - 9, 1, 14, 'rgba(196, 146, 255, 0.38)', 'rgba(110, 62, 210, 0)');
  ctx.fillStyle = '#4f3d6e';
  ctx.fillRect(sx - 4, sy - 14, 8, 14);
  ctx.fillStyle = '#876eb0';
  ctx.fillRect(sx - 3, sy - 16, 6, 2);
  ctx.fillStyle = (animTick & 15) < 8 ? '#e6c8ff' : '#ffd87a';
  ctx.fillRect(sx - 2, sy - 11, 4, 1);
  ctx.fillRect(sx - 1, sy - 8, 3, 1);
  ctx.fillRect(sx - 2, sy - 5, 4, 1);
}

function drawHollowUpdraftRibbons(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  midY: number,
  yBot: number,
  yTop: number,
  step: number,
  dx: number,
  spd: number
): void {
  const mid = worldToScreen(wx, midY);
  if (mid.sx < -32 || mid.sx > ctx.canvas.width + 32) return;
  const sx = Math.round(mid.sx);
  const phase = (animTick * spd) % step;
  ctx.fillStyle = 'rgba(198, 142, 255, 0.3)';
  for (let wy = yBot; wy >= yTop; wy -= step) {
    const p = worldToScreen(wx, wy - phase);
    if (!p.visible) continue;
    const py = Math.round(p.sy);
    ctx.fillRect(sx - dx, py, 1, 6);
    ctx.fillRect(sx + dx - 1, py + 4, 1, 6);
  }
}

function renderHollowProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  // 1. Surface Observation Stele (126, 96)
  const surf = worldToScreen(126, 96);
  if (surf.visible) {
    const sx = Math.round(surf.sx);
    const sy = Math.round(surf.sy);
    ctx.fillStyle = '#4e3f66';
    ctx.fillRect(sx - 5, sy - 15, 10, 15);
    ctx.fillStyle = '#7e68a3';
    ctx.fillRect(sx - 4, sy - 17, 8, 2);
    ctx.fillStyle = (animTick & 24) < 12 ? '#ffb86c' : '#d29cff';
    ctx.fillRect(sx - 2, sy - 12, 5, 1);
    ctx.fillRect(sx - 1, sy - 9, 3, 1);
    ctx.fillRect(sx - 2, sy - 6, 5, 1);
  }

  // 2. Welded "Singularity Casket" landmark on Mid Span (x = 312..328, y = 82..95) — vanishes on 1:45 collapse!
  if (!meta.extras.bridgeCollapsed) {
    const csk = worldToScreen(320, 96);
    if (csk.visible) {
      const cx = Math.round(csk.sx);
      const cy = Math.round(csk.sy);
      ctx.fillStyle = '#3a2c4f';
      ctx.fillRect(cx - 8, cy - 14, 16, 14);
      ctx.fillStyle = '#655086';
      ctx.fillRect(cx - 7, cy - 13, 14, 12);
      // Welded golden-bronze seal bands
      ctx.fillStyle = '#d49a4a';
      ctx.fillRect(cx - 8, cy - 10, 16, 2);
      ctx.fillRect(cx - 8, cy - 4, 16, 2);
      // Glowing ● Hollow ring emblem on sealed casket
      ctx.fillStyle = (animTick & 20) < 10 ? '#f0d8ff' : '#b88cff';
      ctx.fillRect(cx - 1, cy - 9, 3, 1);
      ctx.fillRect(cx - 2, cy - 8, 1, 3);
      ctx.fillRect(cx + 2, cy - 8, 1, 3);
      ctx.fillRect(cx - 1, cy - 5, 3, 1);
    }
  }

  // 3. East Molten Observatory Archive Stele (526, 96) & 6px Floor Slit carved trim (553, 96)
  const obs = worldToScreen(526, 96);
  if (obs.visible) {
    const ox = Math.round(obs.sx);
    const oy = Math.round(obs.sy);
    ctx.fillStyle = '#473c63';
    ctx.fillRect(ox - 5, oy - 15, 10, 15);
    ctx.fillStyle = '#7b68a6';
    ctx.fillRect(ox - 4, oy - 17, 8, 2);
    ctx.fillStyle = '#9cf8ff';
    ctx.fillRect(ox - 2, oy - 12, 5, 1);
    ctx.fillStyle = '#d29cff';
    ctx.fillRect(ox - 2, oy - 9, 4, 1);
    ctx.fillRect(ox - 1, oy - 6, 3, 1);
  }
  const slit = worldToScreen(553, 96);
  if (slit.visible) {
    const slx = Math.round(slit.sx);
    const sly = Math.round(slit.sy);
    ctx.fillStyle = '#9b86c4';
    ctx.fillRect(slx - 4, sly - 1, 2, 1);
    ctx.fillRect(slx + 4, sly - 1, 2, 1);
  }

  // 4. Fourth Frequency Stele — ●-61 (268, 178)
  const freq = worldToScreen(268, 178);
  if (freq.visible) {
    const fx = Math.round(freq.sx);
    const fy = Math.round(freq.sy);
    drawRadialGlow(
      ctx,
      fx,
      fy - 9,
      1,
      18 + Math.sin(animTick * 0.12) * 3,
      'rgba(196, 146, 255, 0.48)',
      'rgba(120, 72, 220, 0)'
    );
    ctx.fillStyle = '#534172';
    ctx.fillRect(fx - 5, fy - 17, 10, 17);
    ctx.fillStyle = '#8b72b5';
    ctx.fillRect(fx - 4, fy - 19, 8, 2);
    // Glowing ● Hollow ring glyph
    const glow = (animTick & 15) < 8 ? '#f4e4ff' : '#c496ff';
    ctx.fillStyle = glow;
    ctx.fillRect(fx - 1, fy - 16, 3, 1);
    ctx.fillRect(fx - 2, fy - 15, 1, 3);
    ctx.fillRect(fx + 2, fy - 15, 1, 3);
    ctx.fillRect(fx - 1, fy - 12, 3, 1);
    ctx.fillStyle = '#ffd87a';
    ctx.fillRect(fx - 2, fy - 8, 5, 1);
    ctx.fillRect(fx - 1, fy - 6, 3, 1);
  }

  // 4.5 Singularity Core Relic Pedestal on West High Plateau (246, 178)
  const sCore = worldToScreen(246, 178);
  if (sCore.visible) {
    drawRelicPedestal(
      ctx,
      Math.round(sCore.sx),
      Math.round(sCore.sy),
      animTick,
      (state.relicMask & 4) !== 0,
      '#f6e4ff',
      '#b87cff',
      'rgba(202,148,255,.5)',
      'rgba(120,66,220,0)'
    );
  }

  // 5. Central Singularity Antigravity Updraft (x = 284..356, y = 164..220) — surges when singularity_core is extracted!
  const surge = meta.extras.singularitySurge === true;
  const agCenter = worldToScreen(320, 194);
  if (agCenter.visible) {
    const cx = Math.round(agCenter.sx);
    const cy = Math.round(agCenter.sy);
    const count = surge ? 22 : 14;
    const speed = surge ? 1.15 : 0.42;
    for (let i = 0; i < count; i++) {
      const lane = ((i * 19 + 7) % 64) - 32;
      const phase = (animTick * speed + i * 9) % 54;
      const px = cx + lane + Math.round(Math.sin(phase * 0.14 + i) * 1.6);
      const py = cy + 26 - Math.floor(phase);
      ctx.fillStyle =
        surge && (i & 1) === 0
          ? 'rgba(255, 224, 138, 0.9)'
          : i % 3 === 0
            ? 'rgba(255, 218, 128, 0.72)'
            : 'rgba(192, 142, 255, 0.72)';
      ctx.fillRect(px, py, 1, surge ? 4 : phase > 42 ? 2 : 3);
    }
  }

  // 6. Deep Singularity Gravity Vortex Core (x = 288..352, y = 224..238)
  const vortex = worldToScreen(320, 232);
  if (vortex.visible) {
    const vx = Math.round(vortex.sx);
    const vy = Math.round(vortex.sy);
    drawRadialGlow(
      ctx,
      vx,
      vy,
      2,
      (surge ? 34 : 28) + Math.sin(animTick * (surge ? 0.28 : 0.1)) * (surge ? 5 : 3),
      surge ? 'rgba(224, 168, 255, 0.68)' : 'rgba(176, 114, 255, 0.52)',
      'rgba(48, 18, 92, 0)'
    );
    ctx.fillStyle = '#090412';
    ctx.fillRect(vx - 20, vy - 3, 40, 6);
    ctx.fillStyle = (animTick & (surge ? 7 : 15)) < (surge ? 4 : 8) ? '#e6c8ff' : '#ffd87a';
    ctx.fillRect(vx - 14, vy - 4, 28, 1);
    ctx.fillRect(vx - 10, vy + 3, 20, 1);
  }

  // 7. Subtle carved stone trim flanking the West-Ring sand-sealed deep bore (x = 160..186, y = 96)
  const boreMark = worldToScreen(173, 96);
  if (boreMark.visible) {
    const bx = Math.round(boreMark.sx);
    const by = Math.round(boreMark.sy);
    ctx.fillStyle = '#8b73b5';
    ctx.fillRect(bx - 15, by - 3, 2, 3);
    ctx.fillRect(bx + 14, by - 3, 2, 3);
    ctx.fillStyle = '#d49a4a';
    ctx.fillRect(bx - 15, by - 4, 2, 1);
    ctx.fillRect(bx + 14, by - 4, 2, 1);
  }

  // 8. v0.6 Back Continent "外环残桥废墟" — Broken Arch Silhouette (902, 96) & Layla Ruin-Wall Stele (920, 96)
  const arch = worldToScreen(902, 96);
  if (arch.visible) {
    const ax = Math.round(arch.sx);
    const ay = Math.round(arch.sy);
    // Weathered outer-ring broken bridge arch (background visual landmark, zero collision)
    ctx.fillStyle = 'rgba(66, 50, 94, 0.85)';
    ctx.fillRect(ax - 16, ay - 26, 4, 26);
    ctx.fillRect(ax + 12, ay - 20, 4, 20);
    ctx.fillRect(ax - 16, ay - 28, 18, 3);
    ctx.fillStyle = 'rgba(126, 98, 168, 0.72)';
    ctx.fillRect(ax - 15, ay - 25, 1, 24);
    ctx.fillRect(ax + 13, ay - 19, 1, 18);
    ctx.fillStyle = '#d49a4a';
    ctx.fillRect(ax - 15, ay - 28, 10, 1);
  }

  const coreStele = worldToScreen(920, 96);
  if (coreStele.visible) {
    const cx = Math.round(coreStele.sx);
    const cy = Math.round(coreStele.sy);
    drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(animTick * 0.1) * 2, 'rgba(196, 146, 255, 0.44)', 'rgba(120, 72, 220, 0)');
    ctx.fillStyle = '#534172';
    ctx.fillRect(cx - 5, cy - 16, 10, 16);
    ctx.fillStyle = '#8b72b5';
    ctx.fillRect(cx - 4, cy - 18, 8, 2);
    // Concentric violet-gold core-transit ring glyph
    const pulse = (animTick & 15) < 8 ? '#f4e4ff' : '#c496ff';
    ctx.fillStyle = pulse;
    ctx.fillRect(cx - 2, cy - 14, 5, 1);
    ctx.fillRect(cx - 2, cy - 10, 5, 1);
    ctx.fillRect(cx - 2, cy - 13, 1, 3);
    ctx.fillRect(cx + 2, cy - 13, 1, 3);
    ctx.fillStyle = '#ffd87a';
    ctx.fillRect(cx, cy - 12, 1, 1);
    ctx.fillRect(cx - 2, cy - 7, 5, 1);
    ctx.fillRect(cx - 1, cy - 5, 3, 1);
  }

  // 9. v0.7 Deep Ring, Launcher, Station & Archive Steles
  drawHollowMiniStele(ctx, worldToScreen, animTick, 192, 308, false);
  drawHollowMiniStele(ctx, worldToScreen, animTick, 948, 96, false);
  drawHollowMiniStele(ctx, worldToScreen, animTick, 1026, 96, false);
  drawHollowMiniStele(ctx, worldToScreen, animTick, 1014, 146, true);

  // 10. v0.7 Animated violet updraft ribbons (L3/L4 east ring draft x = 256 & Back Antipodal Rising Well x = 851)
  drawHollowUpdraftRibbons(ctx, worldToScreen, animTick, 256, 410, 496, 330, 42, 4, 1.15);
  drawHollowUpdraftRibbons(ctx, worldToScreen, animTick, 851, 390, 674, 112, 44, 6, 1.45);

  // 11. v0.7 Back Core Seal Vault: Backside Singularity Launcher Vortex (976, 105) & 6x8px Wall Slit Trim (1075, 118)
  let launcherOpen = false;
  for (let i = 0; i < meta.doors.length; i++) {
    if (meta.doors[i].id === 'hollow_core_seal_door') {
      launcherOpen = meta.doors[i].open;
      break;
    }
  }
  const backVortex = worldToScreen(976, 105);
  if (backVortex.visible) {
    const vx = Math.round(backVortex.sx);
    const vy = Math.round(backVortex.sy);
    drawRadialGlow(
      ctx,
      vx,
      vy,
      2,
      (launcherOpen ? 24 : 14) + Math.sin(animTick * 0.14) * 3,
      launcherOpen ? 'rgba(220, 168, 255, 0.65)' : 'rgba(154, 112, 224, 0.34)',
      'rgba(60, 22, 110, 0)'
    );
    ctx.fillStyle = '#0a0416';
    ctx.fillRect(vx - 11, vy - 2, 22, 5);
    ctx.fillStyle = launcherOpen
      ? (animTick & 11) < 6
        ? '#ffe58c'
        : '#e2b8ff'
      : '#8768b8';
    ctx.fillRect(vx - 8, vy - 3, 16, 1);
    ctx.fillRect(vx - 6, vy + 3, 12, 1);
    if (launcherOpen) {
      const p1 = (animTick * 0.9) % 16;
      ctx.fillStyle = 'rgba(255, 228, 138, 0.8)';
      ctx.fillRect(vx - 4, Math.round(vy - 4 - p1), 1, 3);
      ctx.fillRect(vx + 3, Math.round(vy - 2 - ((p1 + 8) % 16)), 1, 3);
    }
  }
  const slitTrim = worldToScreen(1075, 118);
  if (slitTrim.visible) {
    const slx = Math.round(slitTrim.sx);
    const sly = Math.round(slitTrim.sy);
    ctx.fillStyle = '#a48bd1';
    ctx.fillRect(slx, sly - 5, 1, 2);
    ctx.fillRect(slx, sly + 4, 1, 2);
  }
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
