import { UpgradeId } from '../core/types';
import { CellularGrid } from './cellularGrid';
import { Material } from './materials';
import { GridDoor, PixelSensorRegion, SensorMediumKind, WorldToScreenFn } from './planetTypes';

export interface MechanismEvents {
  sensorProgressed: Array<{ sensor: PixelSensorRegion; ratio: number; kind: SensorMediumKind }>;
  sensorActivated: Array<{ sensor: PixelSensorRegion; kind: SensorMediumKind }>;
  doorsToggled: Array<{ door: GridDoor; open: boolean }>;
}

export function fillGridRect(
  grid: CellularGrid,
  x0: number,
  y0: number,
  w: number,
  h: number,
  mat: Material
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) grid.set(x, y, mat);
  }
}

/**
 * Zero-GC pixel-art command runner: string sets fillStyle, 4 numbers draw fillRect(x+dx, y+dy, w, h).
 */
export function drawRects(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cmds: ReadonlyArray<string | number>
): void {
  for (let i = 0; i < cmds.length; ) {
    const c = cmds[i];
    if (typeof c === 'string') {
      ctx.fillStyle = c;
      i++;
    } else {
      ctx.fillRect(x + c, y + (cmds[i + 1] as number), cmds[i + 2] as number, cmds[i + 3] as number);
      i += 4;
    }
  }
}

export function drawRectsAt(
  ctx: CanvasRenderingContext2D,
  w2s: WorldToScreenFn,
  wx: number,
  wy: number,
  cmds: ReadonlyArray<string | number>
): boolean {
  const p = w2s(wx, wy);
  if (!p.visible) return false;
  drawRects(ctx, Math.round(p.sx), Math.round(p.sy), cmds);
  return true;
}

export function lerpZone(
  x: number,
  start: number,
  end: number,
  blend: number,
  original: number,
  target: number
): number {
  let t = 1;
  if (x < start + blend) t = Math.max(0, (x - start) / blend);
  else if (x > end - blend) t = Math.max(0, (end - x) / blend);
  const s = t * t * (3 - 2 * t);
  return original * (1 - s) + target * s;
}

const HOLLOW_UNLIT_CMDS = ['#202436', -5, -15, 10, 15, '#282d42', -4, -17, 8, 2];
const HOLLOW_RIM_CMDS = [-4, -18, 8, 1, -5, -17, 1, 2, 4, -17, 1, 2, -6, -15, 1, 15, 5, -15, 1, 15];
const HOLLOW_RUNE_CMDS = [-1, -13, 3, 1, -2, -12, 1, 3, 2, -12, 1, 3, -1, -9, 3, 1, '#9cf8ff', 0, -11, 1, 1, '#70e2ff', -2, -6, 5, 1, '#c49bff', -1, -4, 3, 1];

export function drawHollowStele(
  ctx: CanvasRenderingContext2D,
  w2s: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  revealed: boolean,
  c0: string,
  c1: string,
  body: string,
  cap: string,
  hi: string
): void {
  const p = w2s(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  if (!revealed) {
    drawRects(ctx, sx, sy, HOLLOW_UNLIT_CMDS);
    return;
  }
  drawRadialGlow(ctx, sx, sy - 8, 1, 16 + Math.sin(animTick * 0.11) * 2.5, c0, c1);
  ctx.fillStyle = (animTick & 24) < 12 ? '#c49bff' : '#7ef4ff';
  drawRects(ctx, sx, sy, HOLLOW_RIM_CMDS);
  ctx.fillStyle = body;
  ctx.fillRect(sx - 5, sy - 15, 10, 15);
  ctx.fillStyle = cap;
  ctx.fillRect(sx - 4, sy - 17, 8, 2);
  ctx.fillStyle = (animTick & 15) < 8 ? hi : '#b88cff';
  drawRects(ctx, sx, sy, HOLLOW_RUNE_CMDS);
}

export function drawRadialGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r0: number,
  r1: number,
  c0: string,
  c1: string
): void {
  const g = ctx.createRadialGradient(x, y, r0, x, y, r1);
  g.addColorStop(0, c0);
  g.addColorStop(1, c1);
  ctx.fillStyle = g;
  ctx.fillRect(x - r1, y - r1, r1 * 2, r1 * 2);
}

export function drawRelicPedestal(
  ctx: CanvasRenderingContext2D,
  w2s: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  taken: boolean,
  hi: string,
  mid: string,
  glow0: string,
  glow1: string
): void {
  const p = w2s(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  ctx.fillStyle = '#48506a';
  ctx.fillRect(sx - 5, sy - 6, 10, 6);
  ctx.fillStyle = '#6c7799';
  ctx.fillRect(sx - 6, sy - 7, 12, 2);
  if (taken) return;
  const cy = sy - 13 + Math.round(Math.sin(animTick * 0.12) * 1.4);
  drawRadialGlow(ctx, sx, cy, 1, 14 + Math.sin(animTick * 0.14) * 2, glow0, glow1);
  ctx.fillStyle = mid;
  ctx.fillRect(sx - 2, cy - 2, 5, 5);
  ctx.fillStyle = (animTick & 15) < 8 ? hi : mid;
  ctx.fillRect(sx, cy - 4, 1, 9);
  ctx.fillRect(sx - 3, cy, 7, 1);
  ctx.fillStyle = '#fff';
  ctx.fillRect(sx, cy, 1, 1);
}

const UPGRADE_PALETTES: Record<UpgradeId, readonly [string, string, string, string]> = {
  thruster_booster: ['#ffe596', '#ff8c42', 'rgba(255, 160, 74, 0.36)', 'rgba(255, 120, 48, 0)'],
  thermal_coil: ['#fff3a8', '#ffad38', 'rgba(255, 198, 72, 0.36)', 'rgba(255, 148, 36, 0)'],
  resonant_nozzle: ['#d8ffff', '#4ee8ff', 'rgba(94, 240, 255, 0.36)', 'rgba(54, 196, 240, 0)'],
};

export function drawUpgradePedestal(
  ctx: CanvasRenderingContext2D,
  w2s: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  collected: boolean,
  id: UpgradeId
): void {
  const p = w2s(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  ctx.fillStyle = '#3c3456';
  ctx.fillRect(sx - 6, sy - 5, 12, 5);
  ctx.fillStyle = '#6c5a94';
  ctx.fillRect(sx - 7, sy - 6, 14, 2);
  ctx.fillStyle = collected ? '#5b5272' : '#ffd872';
  ctx.fillRect(sx - 4, sy - 4, 8, 1);
  if (collected) return;

  const [hi, mid, glow0, glow1] = UPGRADE_PALETTES[id];
  const cy = sy - 13 + Math.round(Math.sin(animTick * 0.13) * 1.4);
  drawRadialGlow(ctx, sx, cy, 1, 15 + Math.sin(animTick * 0.14) * 2, glow0, glow1);
  ctx.fillStyle = mid;
  ctx.fillRect(sx - 3, cy - 3, 7, 7);
  ctx.fillStyle = (animTick & 15) < 8 ? hi : mid;
  ctx.fillRect(sx - 1, cy - 4, 3, 9);
  ctx.fillRect(sx - 4, cy - 1, 9, 3);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(sx, cy, 1, 1);
}

const FREQ_GLYPHS: Record<'tri' | 'dia' | 'star' | 'ring', readonly number[]> = {
  tri: [0, -13, 1, 1, -1, -12, 3, 1, -2, -11, 5, 1],
  dia: [0, -15, 1, 1, -1, -14, 3, 1, -2, -13, 5, 1, -1, -12, 3, 1, 0, -11, 1, 1],
  star: [0, -16, 1, 5, -2, -14, 5, 1],
  ring: [-1, -16, 3, 1, -2, -15, 1, 3, 2, -15, 1, 3, -1, -12, 3, 1],
};

export function drawFreqStele(
  ctx: CanvasRenderingContext2D,
  w2s: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  glow0: string,
  glow1: string,
  body: string,
  cap: string,
  hi: string,
  lo: string,
  acc: string,
  glyph: 'tri' | 'dia' | 'star' | 'ring'
): void {
  const p = w2s(wx, wy);
  if (!p.visible) return;
  const fx = Math.round(p.sx);
  const fy = Math.round(p.sy);
  const isTri = glyph === 'tri';
  const h = isTri ? 16 : 17;
  drawRadialGlow(ctx, fx, fy - 9, 1, (isTri ? 16 : 18) + Math.sin(animTick * 0.12) * (isTri ? 2.5 : 3), glow0, glow1);
  ctx.fillStyle = body;
  ctx.fillRect(fx - 5, fy - h, 10, h);
  ctx.fillStyle = cap;
  ctx.fillRect(fx - 4, fy - h - 2, 8, 2);
  ctx.fillStyle = (animTick & 15) < 8 ? hi : lo;
  drawRects(ctx, fx, fy, FREQ_GLYPHS[glyph]);
  ctx.fillStyle = acc;
  const ay = glyph === 'star' || glyph === 'ring' ? -8 : -7;
  ctx.fillRect(fx - 2, fy + ay, 5, 1);
  ctx.fillRect(fx - 1, fy + ay + 2, 3, 1);
}

export function drawMiniStele(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  body: string,
  cap: string | null,
  runeA: string,
  runeB = runeA,
  glow0?: string,
  glow1?: string,
  h = 14
): void {
  const p = worldToScreen(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  if (glow0 && glow1) drawRadialGlow(ctx, sx, sy - 9, 1, 14, glow0, glow1);
  ctx.fillStyle = body;
  ctx.fillRect(sx - 4, sy - h, 8, h);
  if (cap) {
    ctx.fillStyle = cap;
    ctx.fillRect(sx - 3, sy - h - 2, 6, 2);
  }
  ctx.fillStyle = runeA === runeB || (animTick & 15) < 8 ? runeA : runeB;
  const y0 = sy - h + 3;
  ctx.fillRect(sx - 2, y0, 4, 1);
  ctx.fillRect(sx - 1, y0 + (h === 13 ? 2 : 3), 3, 1);
  ctx.fillRect(sx - 2, y0 + (h === 13 ? 4 : 6), 4, 1);
}

export function drawCoreStele(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  glow0: string,
  glow1: string,
  body: string,
  cap: string,
  runeA: string,
  runeB: string,
  accent: string,
  glyph: 'ring' | 'ringHigh' | 'star'
): void {
  const p = worldToScreen(wx, wy);
  if (!p.visible) return;
  const cx = Math.round(p.sx);
  const cy = Math.round(p.sy);
  drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(animTick * 0.1) * 2, glow0, glow1);
  ctx.fillStyle = body;
  ctx.fillRect(cx - 5, cy - 16, 10, 16);
  ctx.fillStyle = cap;
  ctx.fillRect(cx - 4, cy - 18, 8, 2);
  ctx.fillStyle = (animTick & 15) < 8 ? runeA : runeB;
  if (glyph === 'star') {
    ctx.fillRect(cx, cy - 14, 1, 5);
    ctx.fillRect(cx - 2, cy - 12, 5, 1);
    ctx.fillStyle = accent;
    ctx.fillRect(cx - 2, cy - 7, 5, 1);
    ctx.fillRect(cx - 1, cy - 5, 3, 1);
  } else {
    const dy = glyph === 'ringHigh' ? 1 : 0;
    ctx.fillRect(cx - 2, cy - 13 - dy, 5, 1);
    ctx.fillRect(cx - 2, cy - 9 - dy, 5, 1);
    ctx.fillRect(cx - 2, cy - 12 - dy, 1, 3);
    ctx.fillRect(cx + 2, cy - 12 - dy, 1, 3);
    ctx.fillStyle = accent;
    ctx.fillRect(cx, cy - 11 - dy, 1, 1);
    ctx.fillRect(cx - 2, cy - 6 - dy, 5, 1);
    ctx.fillRect(cx - 1, cy - 4 - dy, 3, 1);
  }
}

export function drawUpdraftRibbons(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  midY: number,
  yBot: number,
  yTop: number,
  color: string,
  spd = 1.45,
  step = 44,
  dx = 6,
  len = 7,
  yOff = 5
): void {
  const mid = worldToScreen(wx, midY);
  if (mid.sx < -32 || mid.sx > ctx.canvas.width + 32) return;
  const sx = Math.round(mid.sx);
  const phase = (animTick * spd) % step;
  ctx.fillStyle = color;
  for (let wy = yBot; wy >= yTop; wy -= step) {
    const p = worldToScreen(wx, wy - phase);
    if (!p.visible) continue;
    const py = Math.round(p.sy);
    ctx.fillRect(sx - dx, py, 1, len);
    ctx.fillRect(sx + dx - 1, py + yOff, 1, len);
  }
}

const GAUGE_PAL_LIGHT = ['#fff7cc', '#ffd35c', '#ffe48a', '#e6a63e', '#4a3d52'];
const GAUGE_PAL_WATER = ['#8ef2ff', '#3ac6ff', '#62dcff', '#2c9ee8', '#3b4a69'];
const GAUGE_PAL_STEAM = ['#ffffff', '#cbe4f8', '#e0f2ff', '#a4c4de', '#3b4a69'];
const GAUGE_PAL_SAND = ['#8cfcff', '#4be3e8', '#ffd86b', '#5ee6e6', '#3b4a69'];

export function getSensorKind(sensor: PixelSensorRegion): SensorMediumKind {
  if (sensor.sensorKind === 'light') return 'light';
  if (sensor.targetMaterials.includes(Material.STEAM)) return 'steam';
  if (sensor.targetMaterials.includes(Material.WATER)) return 'water';
  return 'sand';
}

const EVAL_SENSOR_MAP = new Map<string, PixelSensorRegion>();
const EVAL_EVENTS: MechanismEvents = {
  sensorProgressed: [],
  sensorActivated: [],
  doorsToggled: [],
};
// Pre-allocated flat conduit segment buffer [x0, y0, x1, y1, ...] -> zero per-frame heap allocs
const MAX_CONDUIT_SEGS = 24;
const CONDUIT_SEG_BUF = new Float32Array(MAX_CONDUIT_SEGS * 4);

/**
 * Evaluates all PixelSensorRegions (material + optical LightSensors with smooth hysteresis) and updates linked GridDoors.
 * Designed to run every 6 ticks (10Hz, dtSec = 0.1) during live play or immediately after time-slice injection.
 */
export function evaluateMechanisms(
  grid: CellularGrid,
  sensors: PixelSensorRegion[],
  doors: GridDoor[],
  emitEvents = true,
  dtSec = 0.1,
  isStrongLit?: (wx: number, wy: number) => boolean
): MechanismEvents {
  EVAL_EVENTS.sensorProgressed.length = 0;
  EVAL_EVENTS.sensorActivated.length = 0;
  EVAL_EVENTS.doorsToggled.length = 0;
  EVAL_SENSOR_MAP.clear();

  for (let si = 0; si < sensors.length; si++) {
    const s = sensors[si];
    EVAL_SENSOR_MAP.set(s.id, s);

    const prevActive = s.active;
    const kind = getSensorKind(s);

    if (kind === 'light') {
      if (s.latch && prevActive) {
        s.ratio = 1;
        s.count = s.threshold;
      } else {
        const cx = s.x + s.w * 0.5;
        const cy = s.y + s.h * 0.5;
        const lit = isStrongLit ? isStrongLit(cx, cy) : false;
        const chargeSec = Math.max(0.1, s.chargeSeconds ?? 0.5);
        const dischargeSec = Math.max(0.1, s.dischargeSeconds ?? 0.7);
        const nextRatio = lit
          ? Math.min(1, s.ratio + dtSec / chargeSec)
          : Math.max(0, s.ratio - dtSec / dischargeSec);
        s.ratio = nextRatio;
        s.count = Math.round(nextRatio * s.threshold);
        if (!prevActive && s.count >= s.threshold) {
          s.active = true;
        } else if (prevActive && !s.latch && s.count < s.releaseThreshold) {
          s.active = false;
        }
      }
    } else {
      // Count matching material pixels inside sensor rectangle
      let count = 0;
      const x0 = s.x;
      const y0 = Math.max(0, s.y);
      const y1 = Math.min(grid.height, s.y + s.h);
      const targets = s.targetMaterials;
      const tLen = targets.length;

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x0 + s.w; x++) {
          const m = grid.get(x, y);
          if (tLen === 1) {
            if (m === targets[0]) count++;
          } else {
            for (let ti = 0; ti < tLen; ti++) {
              if (m === targets[ti]) {
                count++;
                break;
              }
            }
          }
        }
      }

      s.count = count;
      const holdMax = s.holdSeconds ?? 0;

      if (s.latch && prevActive) {
        s.ratio = 1;
        s.holdTimer = 0;
      } else {
        const rawRatio = Math.min(1, count / Math.max(1, s.threshold));
        if (!prevActive && count >= s.threshold) {
          s.active = true;
          s.holdTimer = holdMax;
        } else if (prevActive && !s.latch) {
          if (count >= s.releaseThreshold) {
            s.holdTimer = holdMax;
          } else if ((s.holdTimer ?? 0) > 0) {
            s.holdTimer = Math.max(0, (s.holdTimer ?? 0) - dtSec);
            if (s.holdTimer <= 0) {
              s.active = false;
            }
          } else {
            s.active = false;
          }
        }
        if (s.active && holdMax > 0 && (s.holdTimer ?? 0) > 0 && count < s.threshold) {
          s.ratio = Math.max(rawRatio, Math.min(1, (s.holdTimer ?? 0) / holdMax));
        } else {
          s.ratio = s.active ? Math.max(rawRatio, 1) : rawRatio;
        }
      }
    }

    const bucket = Math.floor(s.ratio * 5);
    if (emitEvents) {
      if (bucket > s.lastStepBucket && bucket < 5) {
        EVAL_EVENTS.sensorProgressed.push({ sensor: s, ratio: s.ratio, kind });
      }
      if (!prevActive && s.active) {
        EVAL_EVENTS.sensorActivated.push({ sensor: s, kind });
      }
    }
    s.lastStepBucket = bucket;
  }

  for (let di = 0; di < doors.length; di++) {
    const door = doors[di];
    if (door.manualOnly || door.requiresCoreOvercharge) continue;

    let shouldOpen = Boolean(door.initialOpen);
    const ids = door.sensorIds;
    if (ids.length > 0) {
      if (door.logic === 'AND') {
        shouldOpen = true;
        for (let k = 0; k < ids.length; k++) {
          if (EVAL_SENSOR_MAP.get(ids[k])?.active !== true) {
            shouldOpen = false;
            break;
          }
        }
      } else {
        shouldOpen = false;
        for (let k = 0; k < ids.length; k++) {
          if (EVAL_SENSOR_MAP.get(ids[k])?.active === true) {
            shouldOpen = true;
            break;
          }
        }
      }
    }

    if (shouldOpen !== door.open) {
      door.open = shouldOpen;
      applyDoorToGrid(grid, door);
      if (emitEvents) {
        EVAL_EVENTS.doorsToggled.push({ door, open: shouldOpen });
      }
    }
  }

  return EVAL_EVENTS;
}

/**
 * Writes ANCIENT_GATE pixels when a GridDoor is closed, or clears them to EMPTY when open.
 * Always wakes affected chunks so backed-up sand/water flows naturally upon opening.
 */
export function applyDoorToGrid(grid: CellularGrid, door: GridDoor): void {
  for (let y = door.y; y < door.y + door.h; y++) {
    for (let x = door.x; x < door.x + door.w; x++) {
      if (door.open) {
        if (grid.get(x, y) === Material.ANCIENT_GATE) {
          grid.set(x, y, Material.EMPTY);
        }
      } else {
        grid.set(x, y, Material.ANCIENT_GATE);
      }
    }
  }
  grid.wakeRect(door.x, door.y, door.w, door.h);
}

/**
 * Synchronizes every GridDoor's current open/closed state onto the grid (e.g. after build or reset).
 */
export function syncAllDoorsToGrid(grid: CellularGrid, doors: GridDoor[]): void {
  for (const door of doors) {
    applyDoorToGrid(grid, door);
  }
}

function shortestWrapDeltaX(fromX: number, toX: number, worldWidth?: number): number {
  const raw = toX - fromX;
  if (!worldWidth || worldWidth <= 0) return raw;
  let dx = ((raw % worldWidth) + worldWidth) % worldWidth;
  if (dx > worldWidth * 0.5) dx -= worldWidth;
  return dx;
}

/**
 * Renders PixelSensorRegion basin trims, 5-bar energy gauges, conduit traces, and GridDoor lintel runes.
 */
export function renderMechanisms(
  ctx: CanvasRenderingContext2D,
  sensors: PixelSensorRegion[],
  doors: GridDoor[],
  worldToScreen: WorldToScreenFn,
  animTick: number,
  worldWidth?: number
): void {
  const canvasW = ctx.canvas.width;
  const canvasH = ctx.canvas.height;

  // 1. Conduit traces & 5-bar energy meters for each PixelSensorRegion
  for (let si = 0; si < sensors.length; si++) {
    const s = sensors[si];
    const kind = getSensorKind(s);
    const isWater = kind === 'water';
    const isSteam = kind === 'steam';
    const isLight = kind === 'light';

    // Draw ancient energy conduit polyline from sensor to target door/lamp
    if (s.conduitPoints && s.conduitPoints.length >= 2) {
      // Project each segment around its circular midpoint so segments straddling the
      // planet's antipode never wrap backwards across the entire viewport.
      let visSegCount = 0;
      const maxDirectSpan = worldWidth && worldWidth > 0 ? worldWidth * 0.5 : Infinity;

      for (let i = 0; i < s.conduitPoints.length - 1 && visSegCount < MAX_CONDUIT_SEGS; i++) {
        const p0 = s.conduitPoints[i];
        const p1 = s.conduitPoints[i + 1];
        const dx = shortestWrapDeltaX(p0.x, p1.x, worldWidth);
        const dy = p1.y - p0.y;
        const mid = worldToScreen(p0.x + dx * 0.5, p0.y + dy * 0.5);
        const x0 = mid.sx - dx * 0.5;
        const y0 = mid.sy - dy * 0.5;
        const x1 = mid.sx + dx * 0.5;
        const y1 = mid.sy + dy * 0.5;

        if (Math.abs(x1 - x0) > maxDirectSpan) continue;
        if (
          Math.max(x0, x1) < -2 ||
          Math.min(x0, x1) > canvasW + 2 ||
          Math.max(y0, y1) < -2 ||
          Math.min(y0, y1) > canvasH + 2
        ) {
          continue;
        }
        const base = visSegCount * 4;
        CONDUIT_SEG_BUF[base] = x0;
        CONDUIT_SEG_BUF[base + 1] = y0;
        CONDUIT_SEG_BUF[base + 2] = x1;
        CONDUIT_SEG_BUF[base + 3] = y1;
        visSegCount++;
      }

      if (visSegCount > 0) {
        ctx.save();
        const pulse = 0.5 + 0.5 * Math.sin(animTick * 0.14);
        const baseColor = isLight
          ? s.active
            ? `rgba(255, 240, 170, ${(0.84 + pulse * 0.16).toFixed(2)})`
            : s.ratio > 0.05
              ? `rgba(255, 204, 96, ${(0.5 + s.ratio * 0.44).toFixed(2)})`
              : `rgba(196, 146, 68, ${(0.38 + pulse * 0.18).toFixed(2)})`
          : isWater
            ? s.active
              ? `rgba(74, 214, 255, ${(0.8 + pulse * 0.2).toFixed(2)})`
              : s.ratio > 0.05
                ? `rgba(56, 178, 245, ${(0.48 + s.ratio * 0.44).toFixed(2)})`
                : `rgba(58, 126, 186, ${(0.34 + pulse * 0.2).toFixed(2)})`
            : isSteam
              ? s.active
                ? `rgba(232, 246, 255, ${(0.82 + pulse * 0.18).toFixed(2)})`
                : s.ratio > 0.05
                  ? `rgba(196, 224, 246, ${(0.48 + s.ratio * 0.44).toFixed(2)})`
                  : `rgba(146, 170, 198, ${(0.34 + pulse * 0.2).toFixed(2)})`
              : s.active
                ? `rgba(110, 248, 255, ${(0.78 + pulse * 0.22).toFixed(2)})`
                : s.ratio > 0.05
                  ? `rgba(245, 200, 96, ${(0.45 + s.ratio * 0.45).toFixed(2)})`
                  : `rgba(128, 96, 184, ${(0.32 + pulse * 0.2).toFixed(2)})`;

        ctx.strokeStyle = baseColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        let prevX = NaN;
        let prevY = NaN;
        for (let k = 0; k < visSegCount; k++) {
          const base = k * 4;
          const sx0 = Math.round(CONDUIT_SEG_BUF[base]) + 0.5;
          const sy0 = Math.round(CONDUIT_SEG_BUF[base + 1]) + 0.5;
          const sx1 = Math.round(CONDUIT_SEG_BUF[base + 2]) + 0.5;
          const sy1 = Math.round(CONDUIT_SEG_BUF[base + 3]) + 0.5;
          if (sx0 !== prevX || sy0 !== prevY) {
            ctx.moveTo(sx0, sy0);
          }
          ctx.lineTo(sx1, sy1);
          prevX = sx1;
          prevY = sy1;
        }
        ctx.stroke();

        // Animated energy pulse bead traveling along conduit when charging or active
        if (s.active || s.ratio > 0.1) {
          const segCount = s.conduitPoints.length - 1;
          const speed = s.active ? 0.035 : 0.016;
          const tTotal = ((animTick * speed) % 1) * segCount;
          const segIdx = Math.min(segCount - 1, Math.floor(tTotal));
          const segT = tTotal - segIdx;
          const p0 = s.conduitPoints[segIdx];
          const p1 = s.conduitPoints[segIdx + 1];
          const dx = shortestWrapDeltaX(p0.x, p1.x, worldWidth);
          const bx = p0.x + dx * segT;
          const by = p0.y + (p1.y - p0.y) * segT;
          const bp = worldToScreen(bx, by);
          if (bp.visible) {
            ctx.fillStyle = isLight
              ? s.active
                ? '#fffbe2'
                : '#ffd66e'
              : isWater
                ? s.active
                  ? '#9cf0ff'
                  : '#4ec6ff'
                : isSteam
                  ? s.active
                    ? '#ffffff'
                    : '#d8ecff'
                  : s.active
                    ? '#c8ffff'
                    : '#ffe394';
            ctx.fillRect(Math.round(bp.sx) - 1, Math.round(bp.sy) - 1, 2, 2);
          }
        }
        ctx.restore();
      }
    }

    // Draw sensor basin corner rune markers (or starlight-gold diamond optical prism eye for light sensors)
    const basinMid = worldToScreen(s.x + s.w * 0.5, s.y + s.h * 0.5);
    if (basinMid.visible) {
      const rx = Math.round(basinMid.sx - s.w * 0.5);
      const ry = Math.round(basinMid.sy - s.h * 0.5);
      const rw = s.w;
      const rh = s.h;
      if (isLight) {
        const cx = Math.round(basinMid.sx);
        const cy = Math.round(basinMid.sy);
        const blink = (animTick & 15) < 8;
        // Starlight-amber corner brackets
        ctx.fillStyle = s.active
          ? '#fff3bd'
          : s.ratio > 0.08
            ? '#ffd366'
            : 'rgba(226, 174, 82, 0.72)';
        ctx.fillRect(rx - 1, ry - 1, 2, 1);
        ctx.fillRect(rx - 1, ry - 1, 1, 2);
        ctx.fillRect(rx + rw - 1, ry - 1, 2, 1);
        ctx.fillRect(rx + rw, ry - 1, 1, 2);
        ctx.fillRect(rx - 1, ry + rh, 2, 1);
        ctx.fillRect(rx - 1, ry + rh - 1, 1, 2);
        ctx.fillRect(rx + rw - 1, ry + rh, 2, 1);
        ctx.fillRect(rx + rw, ry + rh - 1, 1, 2);

        // Dark ancient bronze diamond bezel
        ctx.fillStyle = '#2d2438';
        ctx.fillRect(cx - 1, cy - 4, 3, 9);
        ctx.fillRect(cx - 3, cy - 2, 7, 5);
        ctx.fillRect(cx - 4, cy - 1, 9, 3);

        // Starlight-gold outer prism rim
        ctx.fillStyle = s.active
          ? blink
            ? '#fff7cc'
            : '#ffd45e'
          : s.ratio > 0.08
            ? '#ffc954'
            : '#b88842';
        ctx.fillRect(cx, cy - 4, 1, 1);
        ctx.fillRect(cx - 1, cy - 3, 3, 1);
        ctx.fillRect(cx - 2, cy - 2, 5, 1);
        ctx.fillRect(cx - 3, cy - 1, 7, 3);
        ctx.fillRect(cx - 2, cy + 2, 5, 1);
        ctx.fillRect(cx - 1, cy + 3, 3, 1);
        ctx.fillRect(cx, cy + 4, 1, 1);

        // Inner photosensitive diamond core
        ctx.fillStyle = s.active
          ? '#ffffff'
          : s.ratio > 0.08
            ? '#ffea9c'
            : '#5c462e';
        ctx.fillRect(cx, cy - 2, 1, 5);
        ctx.fillRect(cx - 1, cy - 1, 3, 3);
        ctx.fillRect(cx - 2, cy, 5, 1);

        // Warm-white starlight iris glint (always readable even in dim caves)
        ctx.fillStyle = s.active ? '#fffde6' : s.ratio > 0.08 ? '#ffffff' : '#f5d280';
        ctx.fillRect(cx, cy, 1, 1);

        // Active 4-point starlight flare tips
        if (s.active) {
          ctx.fillStyle = blink ? '#fffbe0' : '#ffdb78';
          ctx.fillRect(cx, cy - 6, 1, 2);
          ctx.fillRect(cx, cy + 5, 1, 2);
          ctx.fillRect(cx - 6, cy, 2, 1);
          ctx.fillRect(cx + 5, cy, 2, 1);
        }
      } else {
        const trimColor = isWater
          ? s.active
            ? '#6ee8ff'
            : s.ratio > 0.08
              ? '#3cb8ff'
              : 'rgba(66, 174, 236, 0.72)'
          : isSteam
            ? s.active
              ? '#f0faff'
              : s.ratio > 0.08
                ? '#cfe6fa'
                : 'rgba(196, 222, 242, 0.65)'
            : s.active
              ? '#7efcff'
              : s.ratio > 0.08
                ? '#ffd86b'
                : 'rgba(130, 178, 226, 0.55)';
        ctx.fillStyle = trimColor;
        // Basin top rim corners
        ctx.fillRect(rx - 1, ry - 1, 3, 1);
        ctx.fillRect(rx + rw - 2, ry - 1, 3, 1);
        // Basin bottom corners
        ctx.fillRect(rx - 1, ry + rh, 3, 1);
        ctx.fillRect(rx + rw - 2, ry + rh, 3, 1);

        if (isWater) {
          // Dedicated cyan-blue hydro energy groove along basin bottom rim
          ctx.fillStyle = s.active ? 'rgba(92, 232, 255, 0.85)' : 'rgba(54, 172, 240, 0.5)';
          ctx.fillRect(rx + 2, ry + rh, Math.max(2, rw - 4), 1);
        } else if (isSteam) {
          // Dedicated mist-white dashed vapor intake frame for overhead steam pressure chambers
          ctx.strokeStyle = s.active ? 'rgba(235, 248, 255, 0.78)' : 'rgba(186, 214, 236, 0.44)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.max(2, rh - 1));
          ctx.setLineDash([]);
        }
      }
    }

    // Draw crisp 5-segment energy gauge beside sensor
    const gxWorld = s.gaugeX ?? s.x - 5;
    const gyWorld = s.gaugeY ?? s.y + s.h;
    const gp = worldToScreen(gxWorld, gyWorld);
    if (gp.visible) {
      const gx = Math.round(gp.sx);
      const gy = Math.round(gp.sy);
      // Stone housing
      ctx.fillStyle = isLight ? '#2e2436' : isWater ? '#183048' : isSteam ? '#2c384a' : '#24304a';
      ctx.fillRect(gx - 1, gy - 16, 4, 16);

      const litBars = s.active ? 5 : Math.min(4, Math.floor(s.ratio * 5));
      const pal = isLight ? GAUGE_PAL_LIGHT : isWater ? GAUGE_PAL_WATER : isSteam ? GAUGE_PAL_STEAM : GAUGE_PAL_SAND;
      const blink = (animTick & 15) < 8;
      for (let b = 0; b < 5; b++) {
        ctx.fillStyle = b < litBars ? (s.active ? (blink ? pal[0] : pal[1]) : b >= 3 ? pal[2] : pal[3]) : pal[4];
        ctx.fillRect(gx, gy - 3 - b * 3, 2, 2);
      }
    }
  }

  // 2. Door frame runes & open-door subtle portal shimmer
  for (let di = 0; di < doors.length; di++) {
    const d = doors[di];
    const topPos = worldToScreen(d.x + d.w * 0.5, d.y);
    const botPos = worldToScreen(d.x + d.w * 0.5, d.y + d.h);
    if (!topPos.visible && !botPos.visible) continue;

    let isLightDoor = false;
    for (let k = 0; k < d.sensorIds.length; k++) {
      const sid = d.sensorIds[k];
      for (let si = 0; si < sensors.length; si++) {
        if (sensors[si].id === sid && sensors[si].sensorKind === 'light') {
          isLightDoor = true;
          break;
        }
      }
      if (isLightDoor) break;
    }

    const tx = Math.round(topPos.sx);
    const ty = Math.round(topPos.sy);
    const by = Math.round(botPos.sy);

    if (d.requiresCoreOvercharge) {
      const dx0 = Math.round(topPos.sx - d.w * 0.5);
      const dw = d.w;
      const dh = Math.max(2, by - ty);
      const blink = (animTick & 15) < 8;
      if (d.open) {
        // Unsealed Core Seal Door lintel & threshold violet-gold shimmer
        ctx.fillStyle = 'rgba(214, 154, 255, 0.85)';
        ctx.fillRect(dx0 - 1, ty - 1, dw + 2, 1);
        ctx.fillRect(dx0 - 1, by, dw + 2, 1);
        ctx.fillStyle = '#ffe588';
        ctx.fillRect(tx, ty - 2, 1, 2);
      } else {
        // Distinct violet-gold electric seal lattice completely overriding cyan ANCIENT_GATE visuals
        ctx.fillStyle = '#3a1863';
        ctx.fillRect(dx0, ty, dw, dh);
        ctx.fillStyle = '#7e3ed4';
        ctx.fillRect(dx0, ty, 1, dh);
        if (dw > 1) ctx.fillRect(dx0 + dw - 1, ty, 1, dh);

        // Animated crackling violet-gold energy ribs (zero GC)
        const waveOff = (animTick >> 2) & 3;
        for (let ry = 0; ry < dh; ry++) {
          const band = (ry + waveOff) & 3;
          if (band === 0) {
            ctx.fillStyle = blink ? '#d69eff' : '#b26eff';
            ctx.fillRect(dx0, ty + ry, dw, 1);
          } else if (band === 2 && ((ry + (animTick >> 3)) & 7) === 0) {
            ctx.fillStyle = '#ffe27a';
            ctx.fillRect(dx0, ty + ry, dw, 1);
          }
        }

        // Lintel & central Core Resonance diamond keystone
        const midY = Math.round((ty + by) * 0.5);
        ctx.fillStyle = blink ? '#ffe88c' : '#d69eff';
        ctx.fillRect(tx - 2, ty - 2, 5, 2);
        ctx.fillStyle = '#2d124d';
        ctx.fillRect(tx - 2, midY - 3, 5, 6);
        ctx.fillStyle = blink ? '#ffe88c' : '#f2c14e';
        ctx.fillRect(tx - 1, midY - 2, 3, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(tx, midY - 1, 1, 2);
      }
      continue;
    }

    if (d.open) {
      // Subtle lintel & threshold glow indicating an open ancient gate
      ctx.fillStyle = isLightDoor ? 'rgba(255, 224, 128, 0.8)' : 'rgba(104, 244, 255, 0.72)';
      ctx.fillRect(tx - 2, ty - 1, 5, 1);
      ctx.fillRect(tx - 2, by, 5, 1);
    } else {
      // Sealed door keystone emblem
      const pulse = isLightDoor
        ? (animTick & 24) < 12
          ? '#ffe89c'
          : '#d99e42'
        : (animTick & 24) < 12
          ? '#9cfcff'
          : '#4ecbd9';
      ctx.fillStyle = pulse;
      ctx.fillRect(tx - 2, ty - 2, 5, 2);
      ctx.fillRect(tx - 1, Math.round((ty + by) * 0.5) - 2, 3, 4);
    }
  }
}
