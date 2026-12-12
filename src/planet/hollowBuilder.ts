import { TIMELINE_WINDOWS } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawRadialGlow, evaluateMechanisms, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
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

export const HOLLOW_W = 640;
export const HOLLOW_H = 240;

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
    const theta = (x / w) * Math.PI * 2;
    let y = 96 + Math.sin(theta * 3) * 2.5 + Math.cos(theta * 2) * 1.5;
    if (x >= 20 && x <= 192) {
      y = lerpZone(x, 20, 192, 12, y, 96);
    } else if (x >= 448 && x <= 596) {
      y = lerpZone(x, 448, 596, 12, y, 96);
    }
    sy[x] = Math.round(y);
  }
  return sy;
}

function createHollowMeta(): PlanetInstanceMeta {
  const oxygenVents: OxygenVent[] = [
    {
      id: 'vent_hollow_pier',
      x: 275,
      y: 96,
      radius: 24,
      label: '古代补氧晶簇 · 西中桥墩',
      canDoze: true,
    },
    {
      id: 'vent_hollow_obs',
      x: 478,
      y: 96,
      radius: 24,
      label: '古代补氧晶簇 · 熔核天文台',
      canDoze: true,
    },
    {
      id: 'vent_hollow_sanctum',
      x: 256,
      y: 178,
      radius: 24,
      label: '古代补氧晶簇 · 奇点圣殿西台',
      canDoze: false,
    },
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

  const doors: GridDoor[] = [
    {
      id: 'hollow_shortcut_gate',
      x: 460,
      y: 106,
      w: 4,
      h: 24,
      sensorIds: ['hollow_steam_sensor'],
      logic: 'OR',
      initialOpen: false,
      open: false,
    },
  ];

  const interactables: PlanetInteractable[] = [
    { id: 'ship', kind: 'ship', x: 76, y: 96, radius: 30, title: '黄金乡号飞船' },
    {
      id: 'hollow_surface_stele',
      kind: 'hollow_surface_stele',
      x: 126,
      y: 96,
      radius: 24,
      title: '熔核悬桥观测碑',
    },
    {
      id: 'hollow_obs_stele',
      kind: 'hollow_obs_stele',
      x: 526,
      y: 96,
      radius: 24,
      title: '熔核天文台档案碑',
    },
    {
      id: 'hollow_freq_stele',
      kind: 'hollow_freq_stele',
      x: 268,
      y: 178,
      radius: 24,
      title: '碎空频率碑（●-61）',
    },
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
    singularityZone: { x0: 288, x1: 352, y: 228 },
    extras: {
      lastElapsedSec: 0,
      bridgeCollapsed: false,
      collapseAnnounced: false,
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
 * Builds The Hollow ("碎空星 · 熔核悬桥 / 奇点圣殿", 640 x 240) at t = 0s.
 * Strictly obeys geometry redlines: horizontal headroom >= 20px, vertical >= 18px, sloped >= 24px.
 */
export function buildHollow(grid: CellularGrid): PlanetInstanceMeta {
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
  fillRect(grid, 24, 96, 168, 8, Material.RUIN_STONE);
  fillRect(grid, 58, 95, 36, 1, Material.WOOD);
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
  fillRect(grid, 192, 96, 77, 6, Material.CRUMBLING_STONE); // West span (192..268)
  fillRect(grid, 269, 96, 13, 12, Material.RUIN_STONE); // West-Mid pier (269..281)
  fillRect(grid, 282, 96, 77, 6, Material.CRUMBLING_STONE); // Mid span (282..358)
  fillRect(grid, 359, 96, 13, 12, Material.RUIN_STONE); // Mid-East pier (359..371)
  fillRect(grid, 372, 96, 77, 6, Material.CRUMBLING_STONE); // East span (372..448)

  // Mid-chasm thin rescue stepping piers (20px headroom above and below) so falling onto sealed roof never softlocks
  fillRect(grid, 244, 122, 14, 2, Material.RUIN_STONE);
  fillRect(grid, 382, 122, 14, 2, Material.RUIN_STONE);

  // 5. Overhead Dripping Overhang Roof (y = 48..62 -> 34px headroom >= 20px!)
  fillRect(grid, 196, 48, 248, 15, Material.RUIN_STONE);
  // Three sealed glowing magma reservoirs inside overhang directly above drip nozzles (x = 232, 316, 400)
  for (const dx of [232, 316, 400]) {
    fillRect(grid, dx - 4, 52, 9, 7, Material.LAVA);
    fillRect(grid, dx - 1, 61, 3, 2, Material.EMPTY);
  }
  // West bridgehead overhead THIN_ICE water pocket (x = 200..221, y = 65..73 -> clear of x=232 drip & 22px headroom above y=96)
  fillRect(grid, 200, 65, 22, 9, Material.RUIN_STONE);
  fillRect(grid, 202, 66, 18, 6, Material.WATER);
  fillRect(grid, 206, 72, 10, 2, Material.THIN_ICE);

  // 6. East Molten Observatory (x = 460..586, y = 68..96 -> 28px headroom) + 6x8px Floor Slit Dark Chamber
  fillRect(grid, 449, 96, 142, 8, Material.RUIN_STONE); // Observatory floor & east abutment
  fillRect(grid, 456, 63, 134, 5, Material.RUIN_STONE); // Observatory roof
  fillRect(grid, 456, 68, 134, 28, Material.EMPTY); // Open 28px-tall hall with wide west/east arches

  // Protective indestructible stone shell around maintenance vestibule & pitch-dark chamber (x = 456..584, y = 104..152)
  fillRect(grid, 456, 104, 128, 49, Material.RUIN_STONE);

  // Maintenance access shaft (x = 486..509, 24px wide; east wall step at y = 112 leaves 18px clear vertical shaft!)
  fillRect(grid, 486, 96, 24, 34, Material.EMPTY);
  fillRect(grid, 504, 112, 6, 3, Material.RUIN_STONE);
  fillRect(grid, 498, 126, 12, 4, Material.RUIN_STONE);
  // Vestibule facing hollow_shortcut_gate (x = 464..486, y = 106..129 -> 24px headroom)
  fillRect(grid, 464, 106, 22, 24, Material.EMPTY);
  // Shortcut gate doorway (x = 460..463, y = 106..129 -> 24px tall)
  fillRect(grid, 460, 106, 4, 24, Material.EMPTY);

  // Pitch-dark lower chamber (x = 514..578, y = 104..147) sealed from vestibule by 4px stone wall (x = 510..513)
  fillRect(grid, 514, 104, 65, 44, Material.EMPTY);
  // 6x8px floor slit (x = 551..556, y = 96..103): strictly narrower than 7px astronaut, admits 3x3px Scout Beacon & gun ray!
  fillRect(grid, 551, 96, 6, 8, Material.EMPTY);
  // Safe beacon landing perch beneath slit + 2px curb keeping beacon dry & away from lava grate
  fillRect(grid, 550, 136, 29, 12, Material.RUIN_STONE);
  fillRect(grid, 548, 134, 2, 14, Material.RUIN_STONE);

  // High-level sealed WATER pocket inside dark chamber (x = 518..547, y = 106..117; watertight on all 4 sides!)
  fillRect(grid, 514, 104, 4, 17, Material.RUIN_STONE); // Watertight west wall flush with chamber wall
  fillRect(grid, 518, 106, 30, 12, Material.WATER);
  fillRect(grid, 518, 118, 20, 3, Material.RUIN_STONE); // West bottom support
  fillRect(grid, 548, 104, 2, 10, Material.GLASS); // Transparent watertight east pane so 64-ray beacon light reveals water tank!
  // Slit-meltable THIN_ICE drain plug (x = 538..549, y = 114..120; ~30px straight/diagonal through 6x8px slit!)
  fillRect(grid, 538, 118, 10, 3, Material.THIN_ICE);
  fillRect(grid, 548, 114, 2, 7, Material.THIN_ICE);

  // Grated Molten Lava Reaction Pit directly beneath water spill (x = 518..547, y = 138..147)
  fillRect(grid, 518, 142, 30, 6, Material.LAVA);
  fillRect(grid, 518, 138, 30, 2, Material.RUIN_STONE);
  for (let gx = 521; gx <= 545; gx += 6) {
    fillRect(grid, gx, 138, 3, 2, Material.EMPTY);
  }

  // 7. Singularity Sanctum (x = 236..428, y = 150..228)
  fillRect(grid, 230, 144, 204, 96, Material.RUIN_STONE);
  fillRect(grid, 236, 150, 193, 74, Material.EMPTY); // Main 74px-tall sanctum interior
  // Sanctum roof center plug (x = 304..336, y = 144..149 -> 33px wide CRUMBLING_STONE, smashed open at 1:45!)
  fillRect(grid, 304, 144, 33, 6, Material.CRUMBLING_STONE);
  // West High Plateau (x = 236..283, floor y = 178 -> 28px headroom) holding ●-61 stele & O2 crystal
  fillRect(grid, 236, 178, 48, 46, Material.RUIN_STONE);
  // East High Terrace (x = 357..428, floor y = 178 -> 28px headroom) connecting to shortcut/return staircase
  fillRect(grid, 357, 178, 72, 46, Material.RUIN_STONE);
  // Bottom Singularity Vortex Core (x = 288..352, y = 224..238 open gravity well)
  fillRect(grid, 288, 224, 65, 15, Material.EMPTY);

  // 8. 26px-Clearance Diagonal Shortcut & Safe Return Staircase (x = 416..459, y = 178 -> 130)
  for (let x = 416; x <= 459; x++) {
    const t = (x - 416) / 43;
    const floorY = Math.round(178 - t * 48);
    fillRect(grid, x, floorY - 26, 1, 26, Material.EMPTY);
    fillRect(grid, x, floorY, 1, 5, Material.RUIN_STONE);
    fillRect(grid, x, floorY - 30, 1, 4, Material.RUIN_STONE);
  }
  // Re-ensure shortcut gate frame (x = 460..463, y = 106..129), lintel, and observatory west floor stay crisp
  fillRect(grid, 449, 96, 15, 8, Material.RUIN_STONE);
  fillRect(grid, 460, 104, 4, 2, Material.RUIN_STONE);
  fillRect(grid, 460, 106, 4, 24, Material.EMPTY);
  fillRect(grid, 460, 130, 4, 4, Material.RUIN_STONE);

  const meta = createHollowMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Brief settle before binary snapshot capture
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) {
    grid.step(0);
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
  const t = Math.max(0, Math.min(180, elapsedSec));
  meta.extras.lastElapsedSec = t;

  if (t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec) {
    collapseHollowBridge(grid, meta, false);
    meta.extras.collapseAnnounced = true;
    for (let i = 0; i < 15; i++) {
      grid.step(0);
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
      grid.step(0);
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

  // 5. Central Singularity Antigravity Updraft (x = 284..356, y = 164..220) — slow upward violet-gold particles
  const agCenter = worldToScreen(320, 194);
  if (agCenter.visible) {
    const cx = Math.round(agCenter.sx);
    const cy = Math.round(agCenter.sy);
    for (let i = 0; i < 14; i++) {
      const lane = ((i * 19 + 7) % 64) - 32;
      const phase = (animTick * 0.42 + i * 9) % 54;
      const px = cx + lane + Math.round(Math.sin(phase * 0.14 + i) * 1.6);
      const py = cy + 26 - Math.floor(phase);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 218, 128, 0.72)' : 'rgba(192, 142, 255, 0.68)';
      ctx.fillRect(px, py, 1, phase > 42 ? 2 : 3);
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
      28 + Math.sin(animTick * 0.1) * 3,
      'rgba(176, 114, 255, 0.52)',
      'rgba(48, 18, 92, 0)'
    );
    ctx.fillStyle = '#090412';
    ctx.fillRect(vx - 20, vy - 3, 40, 6);
    ctx.fillStyle = (animTick & 15) < 8 ? '#e6c8ff' : '#ffd87a';
    ctx.fillRect(vx - 14, vy - 4, 28, 1);
    ctx.fillRect(vx - 10, vy + 3, 20, 1);
  }
}

export const HOLLOW_DEF: PlanetDefinition = {
  id: 'hollow',
  name: '碎空星',
  shortName: '碎空星',
  width: HOLLOW_W,
  height: HOLLOW_H,
  gravityScale: 0.72,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: HOLLOW_THEME,
  build: buildHollow,
  createMeta: createHollowMeta,
  injectTimeSlice: injectHollowTimeSlice,
  updateDynamic: updateHollowDynamic,
  renderProps: renderHollowProps,
};
