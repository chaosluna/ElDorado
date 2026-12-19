import { LOOP_DURATION_SECONDS, TIMELINE_WINDOWS } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawRadialGlow, drawRelicPedestal, evaluateMechanisms, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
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

export const HOLLOW_W = 1280;
export const HOLLOW_H = 448;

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
    } else if (x >= 796 && x <= 1156) {
      y = lerpZone(x, 796, 1156, 16, y, 96); // Back continent: Outer-Ring Broken Bridge Ruins & return plateau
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
    mkVent('vent_hollow_mantle', 210, 308, 24, '古代补氧晶簇 · 环奇点深地幔'),
    mkVent('vent_hollow_back', 884, 96, 24, '古代补氧晶簇 · 外环残桥废墟'),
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
  ];

  const doors = [mkDoor('hollow_shortcut_gate', 460, 106, 4, 24, ['hollow_steam_sensor'], 'OR')];

  const interactables = [
    mkInteract('ship', 76, 96, 30, '黄金乡号飞船'),
    mkInteract('hollow_surface_stele', 126, 96, 24, '熔核悬桥观测碑'),
    mkInteract('hollow_obs_stele', 526, 96, 24, '熔核天文台档案碑'),
    mkInteract('hollow_freq_stele', 268, 178, 24, '碎空频率碑（●-61）'),
    mkInteract('relic_singularity_core', 246, 178, 18, '奇点星核台座'),
    mkInteract('hollow_core_stele', 920, 96, 24, '外环残桥废墟 · 莱拉残壁碑'),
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
    antigravityZones: [{ x: 284, y: 164, w: 72, h: 56, accelY: -310, maxUpVy: -68 }],
    singularityZone: { x0: 288, x1: 352, y: 228, maxY: 244 },
    coreTransitZone: {
      bandTopY: 373,
      triggerY: 434,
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
 * Builds The Hollow ("碎空星 · 熔核悬桥 / 奇点圣殿", 1280 x 448, 0.62G) at t = 0s.
 * Front hemisphere [0, 640) x [0, 238] & central white-hole singularityZone (288..352, y=228..244) are 100% preserved.
 * West-ring deep mantle (x=112..254, y=248..447) routes cleanly below the sanctum shell to L4 CoreTransitZone -> back "外环残桥废墟".
 * Strictly obeys geometry redlines: horizontal headroom >= 20px, vertical >= 18px, sloped/antipode >= 24px.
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

  // Mid L3 Deep-Mantle Dark Ring Cavern (x = 182..254, y = 274..336; 95% dark, strictly west of central singularityZone x=288..352!)
  fr(182, 274, 73, 63, Material.EMPTY);
  // Platform holding `vent_hollow_mantle` (210, 308) with 34px headroom above, 24px below, 31px open east drop
  fr(196, 308, 28, 4, Material.RUIN_STONE);

  // Lower L3 descent shaft + L4 Dark-Violet Core Cavity (x = 198..224, y = 336..447 -> 27px wide >= 24px!)
  // Maps cleanly via +640 antipode shift directly into back rising well x = 838..864 (zero solid-rock overlap!)
  fr(198, 336, 27, 112, Material.EMPTY);
  fr(198, 354, 4, 2, Material.RUIN_STONE);
  fr(221, 378, 4, 2, Material.RUIN_STONE);

  // 10. v0.6 Back Continent "外环残桥废墟" (x = 640..1279) & Antipodal Rising Well (x = 838..864)
  // L4 open antipodal receiver (x = 838..864, y = 360..447 -> 27px wide, 100% open air, exact antipode of 198..224!)
  fr(838, 360, 27, 88, Material.EMPTY);
  // Widened L3/L2 climbable rising well (x = 834..868, y = 96..360) with alternating 5px ledges every 24px -> 25px clear center!
  fr(834, 96, 35, 265, Material.EMPTY);
  for (let ly = 352, side = 0; ly >= 112; ly -= 24, side ^= 1) {
    fr(side === 0 ? 834 : 864, ly, 5, 2, Material.RUIN_STONE);
  }
  fr(838, 94, 27, 8, Material.EMPTY);

  // Outer-Ring Broken Bridge Ruins stone terraces flanking the rising well (y = 96)
  fr(810, 96, 28, 6, Material.RUIN_STONE); // West terrace pad
  fr(806, 98, 4, 4, Material.RUIN_STONE);
  fr(865, 96, 80, 6, Material.RUIN_STONE); // East ruin pad holding vent_hollow_back (884,96) & hollow_core_stele (920,96)
  fr(945, 98, 4, 4, Material.RUIN_STONE);

  // 0.62G wide-span broken bridge arch parkour east of stele (all >= 20px headroom above y=96 surface -> smooth parkour OR walk wrap to x=1280->0!)
  fr(958, 72, 26, 3, Material.RUIN_STONE);
  fr(1010, 67, 28, 3, Material.RUIN_STONE);
  fr(1064, 70, 28, 3, Material.RUIN_STONE);
  fr(1116, 73, 22, 3, Material.RUIN_STONE);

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

  // Controlled molten lava droplets from the 3 overhang nozzles (life = 20 transient droplets)
  const spawnDrip = (cx: number, period: number, phase: number) => {
    if ((animTick + phase) % period !== 0) return;
    const h = ((animTick * 17 + cx * 31) >>> 0) % 9;
    const jitter = (h < 2 ? -3 : h < 4 ? -1 : h < 6 ? 1 : h < 8 ? 3 : 0);
    const sx = cx + jitter;
    if (grid.get(sx, 62) === Material.EMPTY) {
      grid.set(sx, 62, Material.LAVA, undefined, 20);
    }
  };
  spawnDrip(232, 24, 0);
  spawnDrip(316, 30, 11);
  spawnDrip(400, 38, 23);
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
