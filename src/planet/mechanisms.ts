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

export function drawHollowStele(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  animTick: number,
  revealed: boolean,
  c0: string,
  c1: string,
  body: string,
  cap: string,
  hi: string
): void {
  if (!revealed) {
    // Camouflaged unlit rock slab blending into dark cavern wall (no glow, no runes)
    ctx.fillStyle = '#202436';
    ctx.fillRect(sx - 5, sy - 15, 10, 15);
    ctx.fillStyle = '#282d42';
    ctx.fillRect(sx - 4, sy - 17, 8, 2);
    return;
  }

  // Phosphorescent reveal under strong Scout Beacon or direct skylight
  drawRadialGlow(ctx, sx, sy - 8, 1, 16 + Math.sin(animTick * 0.11) * 2.5, c0, c1);
  // Crisp 1px phosphorescent purple/cyan outline framing the stele
  const rimColor = (animTick & 24) < 12 ? '#c49bff' : '#7ef4ff';
  ctx.fillStyle = rimColor;
  ctx.fillRect(sx - 4, sy - 18, 8, 1);
  ctx.fillRect(sx - 5, sy - 17, 1, 2);
  ctx.fillRect(sx + 4, sy - 17, 1, 2);
  ctx.fillRect(sx - 6, sy - 15, 1, 15);
  ctx.fillRect(sx + 5, sy - 15, 1, 15);

  ctx.fillStyle = body;
  ctx.fillRect(sx - 5, sy - 15, 10, 15);
  ctx.fillStyle = cap;
  ctx.fillRect(sx - 4, sy - 17, 8, 2);
  // Glowing ancient Hollow ring rune + cyan inner shimmer
  ctx.fillStyle = (animTick & 15) < 8 ? hi : '#b88cff';
  ctx.fillRect(sx - 1, sy - 13, 3, 1);
  ctx.fillRect(sx - 2, sy - 12, 1, 3);
  ctx.fillRect(sx + 2, sy - 12, 1, 3);
  ctx.fillRect(sx - 1, sy - 9, 3, 1);
  ctx.fillStyle = '#9cf8ff';
  ctx.fillRect(sx, sy - 11, 1, 1);
  ctx.fillStyle = '#70e2ff';
  ctx.fillRect(sx - 2, sy - 6, 5, 1);
  ctx.fillStyle = '#c49bff';
  ctx.fillRect(sx - 1, sy - 4, 3, 1);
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

export function getSensorKind(sensor: PixelSensorRegion): SensorMediumKind {
  if (sensor.targetMaterials.includes(Material.STEAM)) return 'steam';
  if (sensor.targetMaterials.includes(Material.WATER)) return 'water';
  return 'sand';
}

/**
 * Evaluates all PixelSensorRegions (including hysteresis & transient-medium hold buffers) and updates linked GridDoors.
 * Designed to run every 6 ticks (10Hz, dtSec = 0.1) during live play or immediately after time-slice injection.
 */
export function evaluateMechanisms(
  grid: CellularGrid,
  sensors: PixelSensorRegion[],
  doors: GridDoor[],
  emitEvents = true,
  dtSec = 0.1
): MechanismEvents {
  const events: MechanismEvents = {
    sensorProgressed: [],
    sensorActivated: [],
    doorsToggled: [],
  };

  const sensorById = new Map<string, PixelSensorRegion>();

  for (const s of sensors) {
    sensorById.set(s.id, s);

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
    const prevActive = s.active;
    const kind = getSensorKind(s);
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

    const bucket = Math.floor(s.ratio * 5);
    if (emitEvents) {
      if (bucket > s.lastStepBucket && bucket < 5) {
        events.sensorProgressed.push({ sensor: s, ratio: s.ratio, kind });
      }
      if (!prevActive && s.active) {
        events.sensorActivated.push({ sensor: s, kind });
      }
    }
    s.lastStepBucket = bucket;
  }

  for (const door of doors) {
    if (door.manualOnly) continue;

    let shouldOpen = Boolean(door.initialOpen);
    if (door.sensorIds.length > 0) {
      if (door.logic === 'AND') {
        shouldOpen = door.sensorIds.every((id) => sensorById.get(id)?.active === true);
      } else {
        shouldOpen = door.sensorIds.some((id) => sensorById.get(id)?.active === true);
      }
    }

    if (shouldOpen !== door.open) {
      door.open = shouldOpen;
      applyDoorToGrid(grid, door);
      if (emitEvents) {
        events.doorsToggled.push({ door, open: shouldOpen });
      }
    }
  }

  return events;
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
  for (const s of sensors) {
    const kind = getSensorKind(s);
    const isWater = kind === 'water';
    const isSteam = kind === 'steam';

    // Draw ancient energy conduit polyline from sensor to target door/lamp
    if (s.conduitPoints && s.conduitPoints.length >= 2) {
      // Project each segment around its circular midpoint so segments straddling the
      // planet's antipode never wrap backwards across the entire viewport.
      const visibleSegments: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      const maxDirectSpan = worldWidth && worldWidth > 0 ? worldWidth * 0.5 : Infinity;

      for (let i = 0; i < s.conduitPoints.length - 1; i++) {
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
        visibleSegments.push({ x0, y0, x1, y1 });
      }

      if (visibleSegments.length > 0) {
        ctx.save();
        const pulse = 0.5 + 0.5 * Math.sin(animTick * 0.14);
        const baseColor = isWater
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
        for (const seg of visibleSegments) {
          const sx0 = Math.round(seg.x0) + 0.5;
          const sy0 = Math.round(seg.y0) + 0.5;
          const sx1 = Math.round(seg.x1) + 0.5;
          const sy1 = Math.round(seg.y1) + 0.5;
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
            ctx.fillStyle = isWater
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

    // Draw sensor basin corner rune markers so players immediately recognize sand vs water vs steam dishes
    const basinMid = worldToScreen(s.x + s.w * 0.5, s.y + s.h * 0.5);
    if (basinMid.visible) {
      const rx = Math.round(basinMid.sx - s.w * 0.5);
      const ry = Math.round(basinMid.sy - s.h * 0.5);
      const rw = s.w;
      const rh = s.h;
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

    // Draw crisp 5-segment energy gauge beside sensor
    const gxWorld = s.gaugeX ?? s.x - 5;
    const gyWorld = s.gaugeY ?? s.y + s.h;
    const gp = worldToScreen(gxWorld, gyWorld);
    if (gp.visible) {
      const gx = Math.round(gp.sx);
      const gy = Math.round(gp.sy);
      // Stone housing
      ctx.fillStyle = isWater ? '#183048' : isSteam ? '#2c384a' : '#24304a';
      ctx.fillRect(gx - 1, gy - 16, 4, 16);

      const litBars = s.active ? 5 : Math.min(4, Math.floor(s.ratio * 5));
      for (let b = 0; b < 5; b++) {
        const by = gy - 3 - b * 3;
        if (b < litBars) {
          if (isWater) {
            ctx.fillStyle = s.active
              ? (animTick & 15) < 8
                ? '#8ef2ff'
                : '#3ac6ff'
              : b >= 3
                ? '#62dcff'
                : '#2c9ee8';
          } else if (isSteam) {
            ctx.fillStyle = s.active
              ? (animTick & 15) < 8
                ? '#ffffff'
                : '#cbe4f8'
              : b >= 3
                ? '#e0f2ff'
                : '#a4c4de';
          } else {
            ctx.fillStyle = s.active
              ? (animTick & 15) < 8
                ? '#8cfcff'
                : '#4be3e8'
              : b >= 3
                ? '#ffd86b'
                : '#5ee6e6';
          }
        } else {
          ctx.fillStyle = '#3b4a69';
        }
        ctx.fillRect(gx, by, 2, 2);
      }
    }
  }

  // 2. Door frame runes & open-door subtle cyan portal shimmer
  for (const d of doors) {
    const topPos = worldToScreen(d.x + d.w * 0.5, d.y);
    const botPos = worldToScreen(d.x + d.w * 0.5, d.y + d.h);
    if (!topPos.visible && !botPos.visible) continue;

    const tx = Math.round(topPos.sx);
    const ty = Math.round(topPos.sy);
    const by = Math.round(botPos.sy);

    if (d.open) {
      // Subtle cyan lintel & threshold glow indicating an open ancient gate
      ctx.fillStyle = 'rgba(104, 244, 255, 0.72)';
      ctx.fillRect(tx - 2, ty - 1, 5, 1);
      ctx.fillRect(tx - 2, by, 5, 1);
    } else {
      // Sealed door keystone emblem
      const pulse = (animTick & 24) < 12 ? '#9cfcff' : '#4ecbd9';
      ctx.fillStyle = pulse;
      ctx.fillRect(tx - 2, ty - 2, 5, 2);
      ctx.fillRect(tx - 1, Math.round((ty + by) * 0.5) - 2, 3, 4);
    }
  }
}
