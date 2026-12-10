import { CellularGrid } from './cellularGrid';
import { Material } from './materials';
import { GridDoor, PixelSensorRegion, WorldToScreenFn } from './planetTypes';

export interface MechanismEvents {
  sensorProgressed: Array<{ sensor: PixelSensorRegion; ratio: number }>;
  sensorActivated: PixelSensorRegion[];
  doorsToggled: Array<{ door: GridDoor; open: boolean }>;
}

/**
 * Evaluates all PixelSensorRegions and updates linked GridDoors.
 * Designed to run every 6 ticks (10Hz) during live play or immediately after time-slice injection.
 */
export function evaluateMechanisms(
  grid: CellularGrid,
  sensors: PixelSensorRegion[],
  doors: GridDoor[],
  emitEvents = true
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

    if (s.latch && prevActive) {
      s.ratio = 1;
    } else {
      s.ratio = Math.min(1, count / Math.max(1, s.threshold));
      if (!prevActive && count >= s.threshold) {
        s.active = true;
      } else if (prevActive && !s.latch && count < s.releaseThreshold) {
        s.active = false;
      }
    }

    const bucket = Math.floor(s.ratio * 5);
    if (emitEvents) {
      if (bucket > s.lastStepBucket && bucket < 5) {
        events.sensorProgressed.push({ sensor: s, ratio: s.ratio });
      }
      if (!prevActive && s.active) {
        events.sensorActivated.push(s);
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

/**
 * Renders PixelSensorRegion basin trims, 5-bar energy gauges, conduit traces, and GridDoor lintel runes.
 */
export function renderMechanisms(
  ctx: CanvasRenderingContext2D,
  sensors: PixelSensorRegion[],
  doors: GridDoor[],
  worldToScreen: WorldToScreenFn,
  animTick: number
): void {
  // 1. Conduit traces & 5-bar energy meters for each PixelSensorRegion
  for (const s of sensors) {
    // Draw ancient energy conduit polyline from sensor to target door/lamp
    if (s.conduitPoints && s.conduitPoints.length >= 2) {
      ctx.save();
      const pulse = 0.5 + 0.5 * Math.sin(animTick * 0.14);
      const baseColor = s.active
        ? `rgba(110, 248, 255, ${(0.78 + pulse * 0.22).toFixed(2)})`
        : s.ratio > 0.05
          ? `rgba(245, 200, 96, ${(0.45 + s.ratio * 0.45).toFixed(2)})`
          : `rgba(128, 96, 184, ${(0.32 + pulse * 0.2).toFixed(2)})`;

      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      let started = false;
      for (const pt of s.conduitPoints) {
        const sp = worldToScreen(pt.x, pt.y);
        if (!started) {
          ctx.moveTo(Math.round(sp.sx) + 0.5, Math.round(sp.sy) + 0.5);
          started = true;
        } else {
          ctx.lineTo(Math.round(sp.sx) + 0.5, Math.round(sp.sy) + 0.5);
        }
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
        const bx = p0.x + (p1.x - p0.x) * segT;
        const by = p0.y + (p1.y - p0.y) * segT;
        const bp = worldToScreen(bx, by);
        if (bp.visible) {
          ctx.fillStyle = s.active ? '#c8ffff' : '#ffe394';
          ctx.fillRect(Math.round(bp.sx) - 1, Math.round(bp.sy) - 1, 2, 2);
        }
      }
      ctx.restore();
    }

    // Draw sensor basin corner rune markers so players immediately recognize interactive dishes
    const tl = worldToScreen(s.x, s.y);
    const br = worldToScreen(s.x + s.w, s.y + s.h);
    if (tl.visible || br.visible) {
      const rx = Math.round(tl.sx);
      const ry = Math.round(tl.sy);
      const rw = Math.round(br.sx - tl.sx);
      const rh = Math.round(br.sy - tl.sy);
      const trimColor = s.active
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
    }

    // Draw crisp 5-segment energy gauge beside sensor
    const gxWorld = s.gaugeX ?? s.x - 5;
    const gyWorld = s.gaugeY ?? s.y + s.h;
    const gp = worldToScreen(gxWorld, gyWorld);
    if (gp.visible) {
      const gx = Math.round(gp.sx);
      const gy = Math.round(gp.sy);
      // Stone housing
      ctx.fillStyle = '#24304a';
      ctx.fillRect(gx - 1, gy - 16, 4, 16);

      const litBars = s.active ? 5 : Math.min(4, Math.floor(s.ratio * 5));
      for (let b = 0; b < 5; b++) {
        const by = gy - 3 - b * 3;
        if (b < litBars) {
          ctx.fillStyle = s.active
            ? (animTick & 15) < 8
              ? '#8cfcff'
              : '#4be3e8'
            : b >= 3
              ? '#ffd86b'
              : '#5ee6e6';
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
