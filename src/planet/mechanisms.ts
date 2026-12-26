import { UpgradeId } from '../core/types';
import { CellularGrid } from './cellularGrid';
import { Material } from './materials';
import { GridDoor, PixelSensorRegion, SensorMediumKind, WorldToScreenFn } from './planetTypes';

export interface MechanismEvents {
  sensorProgressed: Array<{ sensor: PixelSensorRegion; ratio: number; kind: SensorMediumKind }>;
  sensorActivated: Array<{ sensor: PixelSensorRegion; kind: SensorMediumKind }>;
  doorsToggled: Array<{ door: GridDoor; open: boolean }>;
}

export function fillGridRect(g: CellularGrid, x0: number, y0: number, w: number, h: number, m: Material): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) g.set(x, y, m);
}

export function drawRects(ctx: CanvasRenderingContext2D, x: number, y: number, cmds: ReadonlyArray<string | number>): void {
  for (let i = 0; i < cmds.length; ) {
    const c = cmds[i];
    if (typeof c === 'string') { ctx.fillStyle = c; i++; }
    else { ctx.fillRect(x + c, y + (cmds[i + 1] as number), cmds[i + 2] as number, cmds[i + 3] as number); i += 4; }
  }
}

export function drawRectsAt(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, wx: number, wy: number, cmds: ReadonlyArray<string | number>): boolean {
  const p = w2s(wx, wy); if (!p.visible) return false;
  drawRects(ctx, Math.round(p.sx), Math.round(p.sy), cmds); return true;
}

export function lerpZone(x: number, start: number, end: number, blend: number, orig: number, target: number): number {
  const t = x < start + blend ? Math.max(0, (x - start) / blend) : x > end - blend ? Math.max(0, (end - x) / blend) : 1;
  const s = t * t * (3 - 2 * t);
  return orig * (1 - s) + target * s;
}

export function drawRadialGlow(ctx: CanvasRenderingContext2D, x: number, y: number, r0: number, r1: number, c0: string, c1: string): void {
  const g = ctx.createRadialGradient(x, y, r0, x, y, r1);
  g.addColorStop(0, c0); g.addColorStop(1, c1); ctx.fillStyle = g; ctx.fillRect(x - r1, y - r1, r1 * 2, r1 * 2);
}

const HOLLOW_UNLIT = ['#202436', -5, -15, 10, 15, '#282d42', -4, -17, 8, 2];
const HOLLOW_RIM = [-4, -18, 8, 1, -5, -17, 1, 2, 4, -17, 1, 2, -6, -15, 1, 15, 5, -15, 1, 15];
const HOLLOW_RUNE = [-1, -13, 3, 1, -2, -12, 1, 3, 2, -12, 1, 3, -1, -9, 3, 1, '#9cf8ff', 0, -11, 1, 1, '#70e2ff', -2, -6, 5, 1, '#c49bff', -1, -4, 3, 1];
const UPGRADE_PAL: Record<UpgradeId, readonly [string, string, string, string]> = {
  thruster_booster: ['#ffe596', '#ff8c42', 'rgba(255,160,74,.36)', 'rgba(255,120,48,0)'],
  thermal_coil: ['#fff3a8', '#ffad38', 'rgba(255,198,72,.36)', 'rgba(255,148,36,0)'],
  resonant_nozzle: ['#d8ffff', '#4ee8ff', 'rgba(94,240,255,.36)', 'rgba(54,196,240,0)'],
};
const FREQ_GLYPHS: Record<'tri' | 'dia' | 'star' | 'ring', readonly number[]> = {
  tri: [0, -13, 1, 1, -1, -12, 3, 1, -2, -11, 5, 1],
  dia: [0, -15, 1, 1, -1, -14, 3, 1, -2, -13, 5, 1, -1, -12, 3, 1, 0, -11, 1, 1],
  star: [0, -16, 1, 5, -2, -14, 5, 1],
  ring: [-1, -16, 3, 1, -2, -15, 1, 3, 2, -15, 1, 3, -1, -12, 3, 1],
};

export function drawHollowStele(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, rev: boolean, c0: string, c1: string, body: string, cap: string, hi: string): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const sx = Math.round(p.sx), sy = Math.round(p.sy);
  if (!rev) { drawRects(ctx, sx, sy, HOLLOW_UNLIT); return; }
  drawRadialGlow(ctx, sx, sy - 8, 1, 16 + Math.sin(tick * 0.11) * 2.5, c0, c1);
  ctx.fillStyle = (tick & 24) < 12 ? '#c49bff' : '#7ef4ff'; drawRects(ctx, sx, sy, HOLLOW_RIM);
  drawRects(ctx, sx, sy, [body, -5, -15, 10, 15, cap, -4, -17, 8, 2, (tick & 15) < 8 ? hi : '#b88cff', ...HOLLOW_RUNE]);
}

export function drawRelicPedestal(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, taken: boolean, hi: string, mid: string, g0: string, g1: string): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const sx = Math.round(p.sx), sy = Math.round(p.sy);
  drawRects(ctx, sx, sy, ['#48506a', -5, -6, 10, 6, '#6c7799', -6, -7, 12, 2]);
  if (taken) return;
  const cy = sy - 13 + Math.round(Math.sin(tick * 0.12) * 1.4);
  drawRadialGlow(ctx, sx, cy, 1, 14 + Math.sin(tick * 0.14) * 2, g0, g1);
  drawRects(ctx, sx, cy, [mid, -2, -2, 5, 5, (tick & 15) < 8 ? hi : mid, 0, -4, 1, 9, -3, 0, 7, 1, '#fff', 0, 0, 1, 1]);
}

export function drawUpgradePedestal(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, col: boolean, id: UpgradeId): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const sx = Math.round(p.sx), sy = Math.round(p.sy);
  drawRects(ctx, sx, sy, ['#3c3456', -6, -5, 12, 5, '#6c5a94', -7, -6, 14, 2, col ? '#5b5272' : '#ffd872', -4, -4, 8, 1]);
  if (col) return;
  const [hi, mid, g0, g1] = UPGRADE_PAL[id], cy = sy - 13 + Math.round(Math.sin(tick * 0.13) * 1.4);
  drawRadialGlow(ctx, sx, cy, 1, 15 + Math.sin(tick * 0.14) * 2, g0, g1);
  drawRects(ctx, sx, cy, [mid, -3, -3, 7, 7, (tick & 15) < 8 ? hi : mid, -1, -4, 3, 9, -4, -1, 9, 3, '#fff', 0, 0, 1, 1]);
}

export function drawFreqStele(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, g0: string, g1: string, body: string, cap: string, hi: string, lo: string, acc: string, glyph: 'tri' | 'dia' | 'star' | 'ring'): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const fx = Math.round(p.sx), fy = Math.round(p.sy), tri = glyph === 'tri', h = tri ? 16 : 17;
  drawRadialGlow(ctx, fx, fy - 9, 1, (tri ? 16 : 18) + Math.sin(tick * 0.12) * (tri ? 2.5 : 3), g0, g1);
  drawRects(ctx, fx, fy, [body, -5, -h, 10, h, cap, -4, -h - 2, 8, 2, (tick & 15) < 8 ? hi : lo, ...FREQ_GLYPHS[glyph], acc, -2, glyph === 'star' || glyph === 'ring' ? -8 : -7, 5, 1, -1, glyph === 'star' || glyph === 'ring' ? -6 : -5, 3, 1]);
}

export function drawMiniStele(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, body: string, cap: string | null, rA: string, rB = rA, g0?: string, g1?: string, h = 14): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const sx = Math.round(p.sx), sy = Math.round(p.sy);
  if (g0 && g1) drawRadialGlow(ctx, sx, sy - 9, 1, 14, g0, g1);
  ctx.fillStyle = body; ctx.fillRect(sx - 4, sy - h, 8, h);
  if (cap) { ctx.fillStyle = cap; ctx.fillRect(sx - 3, sy - h - 2, 6, 2); }
  ctx.fillStyle = rA === rB || (tick & 15) < 8 ? rA : rB;
  const y0 = sy - h + 3;
  drawRects(ctx, sx, y0, [-2, 0, 4, 1, -1, h === 13 ? 2 : 3, 3, 1, -2, h === 13 ? 4 : 6, 4, 1]);
}

export function drawCoreStele(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, wy: number, g0: string, g1: string, body: string, cap: string, rA: string, rB: string, acc: string, glyph: 'ring' | 'ringHigh' | 'star'): void {
  const p = w2s(wx, wy); if (!p.visible) return;
  const cx = Math.round(p.sx), cy = Math.round(p.sy);
  drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(tick * 0.1) * 2, g0, g1);
  drawRects(ctx, cx, cy, [body, -5, -16, 10, 16, cap, -4, -18, 8, 2, (tick & 15) < 8 ? rA : rB]);
  if (glyph === 'star') drawRects(ctx, cx, cy, [0, -14, 1, 5, -2, -12, 5, 1, acc, -2, -7, 5, 1, -1, -5, 3, 1]);
  else { const d = glyph === 'ringHigh' ? 1 : 0; drawRects(ctx, cx, cy - d, [-2, -13, 5, 1, -2, -9, 5, 1, -2, -12, 1, 3, 2, -12, 1, 3, acc, 0, -11, 1, 1, -2, -6, 5, 1, -1, -4, 3, 1]); }
}

export function drawUpdraftRibbons(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, wx: number, midY: number, yBot: number, yTop: number, col: string, spd = 1.45, step = 44, dx = 6, len = 7, yOff = 5): void {
  const mid = w2s(wx, midY); if (mid.sx < -32 || mid.sx > ctx.canvas.width + 32) return;
  const sx = Math.round(mid.sx), ph = (tick * spd) % step;
  ctx.fillStyle = col;
  for (let wy = yBot; wy >= yTop; wy -= step) {
    const p = w2s(wx, wy - ph); if (!p.visible) continue;
    const py = Math.round(p.sy); ctx.fillRect(sx - dx, py, 1, len); ctx.fillRect(sx + dx - 1, py + yOff, 1, len);
  }
}

const LIGHT_BEZEL = ['#2d2438', -1, -4, 3, 9, -3, -2, 7, 5, -4, -1, 9, 3];
const LIGHT_RIM = [0, -4, 1, 1, -1, -3, 3, 1, -2, -2, 5, 1, -3, -1, 7, 3, -2, 2, 5, 1, -1, 3, 3, 1, 0, 4, 1, 1];
const LIGHT_CORE = [0, -2, 1, 5, -1, -1, 3, 3, -2, 0, 5, 1];
const LIGHT_FLARE = [0, -6, 1, 2, 0, 5, 1, 2, -6, 0, 2, 1, 5, 0, 2, 1];

const SENSOR_THEME: Record<SensorMediumKind, readonly [string, string, string, string, string, string, string, string, string, readonly string[]]> = {
  light: ['255,240,170', '255,204,96', '196,146,68', '#fffbe2', '#ffd66e', '#fff3bd', '#ffd366', 'rgba(226,174,82,.72)', '#2e2436', ['#fff7cc', '#ffd35c', '#ffe48a', '#e6a63e', '#4a3d52']],
  water: ['74,214,255', '56,178,245', '58,126,186', '#9cf0ff', '#4ec6ff', '#6ee8ff', '#3cb8ff', 'rgba(66,174,236,.72)', '#183048', ['#8ef2ff', '#3ac6ff', '#62dcff', '#2c9ee8', '#3b4a69']],
  steam: ['232,246,255', '196,224,246', '146,170,198', '#fff', '#d8ecff', '#f0faff', '#cfe6fa', 'rgba(196,222,242,.65)', '#2c384a', ['#ffffff', '#cbe4f8', '#e0f2ff', '#a4c4de', '#3b4a69']],
  sand: ['110,248,255', '245,200,96', '128,96,184', '#c8ffff', '#ffe394', '#7efcff', '#ffd86b', 'rgba(130,178,226,.55)', '#24304a', ['#8cfcff', '#4be3e8', '#ffd86b', '#5ee6e6', '#3b4a69']],
};

export const getSensorKind = (s: PixelSensorRegion): SensorMediumKind =>
  s.sensorKind === 'light' ? 'light' : s.targetMaterials.includes(Material.STEAM) ? 'steam' : s.targetMaterials.includes(Material.WATER) ? 'water' : 'sand';

const S_MAP = new Map<string, PixelSensorRegion>();
const EV: MechanismEvents = { sensorProgressed: [], sensorActivated: [], doorsToggled: [] };
const SEG_BUF = new Float32Array(96);

export function evaluateMechanisms(grid: CellularGrid, sensors: PixelSensorRegion[], doors: GridDoor[], emit = true, dt = 0.1, isLit?: (wx: number, wy: number) => boolean): MechanismEvents {
  EV.sensorProgressed.length = EV.sensorActivated.length = EV.doorsToggled.length = 0;
  S_MAP.clear();
  for (const s of sensors) {
    S_MAP.set(s.id, s);
    const prev = s.active, kind = getSensorKind(s);
    if (kind === 'light') {
      if (s.latch && prev) { s.ratio = 1; s.count = s.threshold; }
      else {
        const lit = isLit ? isLit(s.x + s.w * 0.5, s.y + s.h * 0.5) : false;
        s.ratio = lit ? Math.min(1, s.ratio + dt / Math.max(0.1, s.chargeSeconds ?? 0.5)) : Math.max(0, s.ratio - dt / Math.max(0.1, s.dischargeSeconds ?? 0.7));
        s.count = Math.round(s.ratio * s.threshold);
        if (!prev && s.count >= s.threshold) s.active = true;
        else if (prev && !s.latch && s.count < s.releaseThreshold) s.active = false;
      }
    } else {
      let cnt = 0;
      const y1 = Math.min(grid.height, s.y + s.h), tg = s.targetMaterials;
      for (let y = Math.max(0, s.y); y < y1; y++)
        for (let x = s.x; x < s.x + s.w; x++) {
          const m = grid.get(x, y);
          if (tg.length === 1 ? m === tg[0] : tg.includes(m)) cnt++;
        }
      s.count = cnt;
      const hm = s.holdSeconds ?? 0;
      if (s.latch && prev) { s.ratio = 1; s.holdTimer = 0; }
      else {
        const raw = Math.min(1, cnt / Math.max(1, s.threshold));
        if (!prev && cnt >= s.threshold) { s.active = true; s.holdTimer = hm; }
        else if (prev && !s.latch) {
          if (cnt >= s.releaseThreshold) s.holdTimer = hm;
          else if ((s.holdTimer ?? 0) > 0) { s.holdTimer = Math.max(0, (s.holdTimer ?? 0) - dt); if (s.holdTimer <= 0) s.active = false; }
          else s.active = false;
        }
        s.ratio = s.active && hm > 0 && (s.holdTimer ?? 0) > 0 && cnt < s.threshold ? Math.max(raw, Math.min(1, (s.holdTimer ?? 0) / hm)) : s.active ? Math.max(raw, 1) : raw;
      }
    }
    const b = Math.floor(s.ratio * 5);
    if (emit) {
      if (b > s.lastStepBucket && b < 5) EV.sensorProgressed.push({ sensor: s, ratio: s.ratio, kind });
      if (!prev && s.active) EV.sensorActivated.push({ sensor: s, kind });
    }
    s.lastStepBucket = b;
  }

  for (const d of doors) {
    if (d.manualOnly || d.requiresCoreOvercharge) continue;
    const open = d.sensorIds.length
      ? (d.logic === 'AND' ? d.sensorIds.every((id) => S_MAP.get(id)?.active === true) : d.sensorIds.some((id) => S_MAP.get(id)?.active === true))
      : Boolean(d.initialOpen);
    if (open !== d.open) { d.open = open; applyDoorToGrid(grid, d); if (emit) EV.doorsToggled.push({ door: d, open }); }
  }
  return EV;
}

export function applyDoorToGrid(grid: CellularGrid, d: GridDoor): void {
  for (let y = d.y; y < d.y + d.h; y++)
    for (let x = d.x; x < d.x + d.w; x++) {
      if (d.open) { if (grid.get(x, y) === Material.ANCIENT_GATE) grid.set(x, y, Material.EMPTY); }
      else grid.set(x, y, Material.ANCIENT_GATE);
    }
  grid.wakeRect(d.x, d.y, d.w, d.h);
}
export function syncAllDoorsToGrid(grid: CellularGrid, doors: GridDoor[]): void { for (const d of doors) applyDoorToGrid(grid, d); }

function wrapDX(a: number, b: number, w?: number): number {
  const r = b - a; if (!w || w <= 0) return r;
  const d = ((r % w) + w) % w; return d > w * 0.5 ? d - w : d;
}

export function renderMechanisms(ctx: CanvasRenderingContext2D, sensors: PixelSensorRegion[], doors: GridDoor[], w2s: WorldToScreenFn, tick: number, wW?: number): void {
  const cw = ctx.canvas.width, ch = ctx.canvas.height, blink = (tick & 15) < 8;
  for (const s of sensors) {
    const kind = getSensorKind(s), th = SENSOR_THEME[kind];
    const pts = s.conduitPoints;
    if (pts && pts.length >= 2) {
      let vc = 0; const maxS = wW && wW > 0 ? wW * 0.5 : Infinity;
      for (let i = 0; i < pts.length - 1 && vc < 24; i++) {
        const p0 = pts[i], p1 = pts[i + 1], dx = wrapDX(p0.x, p1.x, wW), dy = p1.y - p0.y;
        const m = w2s(p0.x + dx * 0.5, p0.y + dy * 0.5);
        const x0 = m.sx - dx * 0.5, y0 = m.sy - dy * 0.5, x1 = m.sx + dx * 0.5, y1 = m.sy + dy * 0.5;
        if (Math.abs(x1 - x0) > maxS || Math.max(x0, x1) < -2 || Math.min(x0, x1) > cw + 2 || Math.max(y0, y1) < -2 || Math.min(y0, y1) > ch + 2) continue;
        const b = vc++ * 4; SEG_BUF[b] = x0; SEG_BUF[b + 1] = y0; SEG_BUF[b + 2] = x1; SEG_BUF[b + 3] = y1;
      }
      if (vc > 0) {
        ctx.save();
        const pu = 0.5 + 0.5 * Math.sin(tick * 0.14);
        ctx.strokeStyle = `rgba(${s.active ? th[0] : s.ratio > 0.05 ? th[1] : th[2]},${(s.active ? 0.8 + pu * 0.2 : s.ratio > 0.05 ? 0.48 + s.ratio * 0.44 : 0.34 + pu * 0.2).toFixed(2)})`;
        ctx.lineWidth = 1; ctx.beginPath();
        let px = NaN, py = NaN;
        for (let k = 0; k < vc; k++) {
          const b = k * 4, x0 = Math.round(SEG_BUF[b]) + 0.5, y0 = Math.round(SEG_BUF[b + 1]) + 0.5, x1 = Math.round(SEG_BUF[b + 2]) + 0.5, y1 = Math.round(SEG_BUF[b + 3]) + 0.5;
          if (x0 !== px || y0 !== py) ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); px = x1; py = y1;
        }
        ctx.stroke();
        if (s.active || s.ratio > 0.1) {
          const sc = pts.length - 1, tt = ((tick * (s.active ? 0.035 : 0.016)) % 1) * sc, si = Math.min(sc - 1, Math.floor(tt));
          const p0 = pts[si], p1 = pts[si + 1], bp = w2s(p0.x + wrapDX(p0.x, p1.x, wW) * (tt - si), p0.y + (p1.y - p0.y) * (tt - si));
          if (bp.visible) { ctx.fillStyle = s.active ? th[3] : th[4]; ctx.fillRect(Math.round(bp.sx) - 1, Math.round(bp.sy) - 1, 2, 2); }
        }
        ctx.restore();
      }
    }

    const bm = w2s(s.x + s.w * 0.5, s.y + s.h * 0.5);
    if (bm.visible) {
      const rx = Math.round(bm.sx - s.w * 0.5), ry = Math.round(bm.sy - s.h * 0.5), rw = s.w, rh = s.h;
      ctx.fillStyle = s.active ? th[5] : s.ratio > 0.08 ? th[6] : th[7];
      if (kind === 'light') {
        const cx = Math.round(bm.sx), cy = Math.round(bm.sy);
        drawRects(ctx, rx, ry, [-1, -1, 2, 1, -1, -1, 1, 2, rw - 1, -1, 2, 1, rw, -1, 1, 2, -1, rh, 2, 1, -1, rh - 1, 1, 2, rw - 1, rh, 2, 1, rw, rh - 1, 1, 2]);
        drawRects(ctx, cx, cy, LIGHT_BEZEL);
        ctx.fillStyle = s.active ? (blink ? '#fff7cc' : '#ffd45e') : s.ratio > 0.08 ? '#ffc954' : '#b88842'; drawRects(ctx, cx, cy, LIGHT_RIM);
        ctx.fillStyle = s.active ? '#fff' : s.ratio > 0.08 ? '#ffea9c' : '#5c462e'; drawRects(ctx, cx, cy, LIGHT_CORE);
        ctx.fillStyle = s.active ? '#fffde6' : s.ratio > 0.08 ? '#fff' : '#f5d280'; ctx.fillRect(cx, cy, 1, 1);
        if (s.active) { ctx.fillStyle = blink ? '#fffbe0' : '#ffdb78'; drawRects(ctx, cx, cy, LIGHT_FLARE); }
      } else {
        drawRects(ctx, rx, ry, [-1, -1, 3, 1, rw - 2, -1, 3, 1, -1, rh, 3, 1, rw - 2, rh, 3, 1]);
        if (kind === 'water') { ctx.fillStyle = s.active ? 'rgba(92,232,255,.85)' : 'rgba(54,172,240,.5)'; ctx.fillRect(rx + 2, ry + rh, Math.max(2, rw - 4), 1); }
        else if (kind === 'steam') { ctx.strokeStyle = s.active ? 'rgba(235,248,255,.78)' : 'rgba(186,214,236,.44)'; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.max(2, rh - 1)); ctx.setLineDash([]); }
      }
    }

    const gp = w2s(s.gaugeX ?? s.x - 5, s.gaugeY ?? s.y + s.h);
    if (gp.visible) {
      const gx = Math.round(gp.sx), gy = Math.round(gp.sy), lit = s.active ? 5 : Math.min(4, Math.floor(s.ratio * 5)), pal = th[9];
      ctx.fillStyle = th[8]; ctx.fillRect(gx - 1, gy - 16, 4, 16);
      for (let b = 0; b < 5; b++) { ctx.fillStyle = b < lit ? (s.active ? (blink ? pal[0] : pal[1]) : b >= 3 ? pal[2] : pal[3]) : pal[4]; ctx.fillRect(gx, gy - 3 - b * 3, 2, 2); }
    }
  }

  for (const d of doors) {
    const tp = w2s(d.x + d.w * 0.5, d.y), bp = w2s(d.x + d.w * 0.5, d.y + d.h);
    if (!tp.visible && !bp.visible) continue;
    const tx = Math.round(tp.sx), ty = Math.round(tp.sy), by = Math.round(bp.sy);
    if (d.requiresCoreOvercharge) {
      const dx0 = Math.round(tp.sx - d.w * 0.5), dw = d.w, dh = Math.max(2, by - ty);
      if (d.open) {
        ctx.fillStyle = 'rgba(214,154,255,.85)'; ctx.fillRect(dx0 - 1, ty - 1, dw + 2, 1); ctx.fillRect(dx0 - 1, by, dw + 2, 1);
        ctx.fillStyle = '#ffe588'; ctx.fillRect(tx, ty - 2, 1, 2);
      } else {
        ctx.fillStyle = '#3a1863'; ctx.fillRect(dx0, ty, dw, dh);
        ctx.fillStyle = '#7e3ed4'; ctx.fillRect(dx0, ty, 1, dh); if (dw > 1) ctx.fillRect(dx0 + dw - 1, ty, 1, dh);
        const wo = (tick >> 2) & 3;
        for (let ry = 0; ry < dh; ry++) {
          const b = (ry + wo) & 3;
          if (b === 0) { ctx.fillStyle = blink ? '#d69eff' : '#b26eff'; ctx.fillRect(dx0, ty + ry, dw, 1); }
          else if (b === 2 && ((ry + (tick >> 3)) & 7) === 0) { ctx.fillStyle = '#ffe27a'; ctx.fillRect(dx0, ty + ry, dw, 1); }
        }
        const my = Math.round((ty + by) * 0.5);
        drawRects(ctx, tx, my, [blink ? '#ffe88c' : '#d69eff', -2, ty - my - 2, 5, 2, '#2d124d', -2, -3, 5, 6, blink ? '#ffe88c' : '#f2c14e', -1, -2, 3, 4, '#fff', 0, -1, 1, 2]);
      }
      continue;
    }
    const isLight = d.sensorIds.some((id) => sensors.some((s) => s.id === id && s.sensorKind === 'light'));
    if (d.open) {
      ctx.fillStyle = isLight ? 'rgba(255,224,128,.8)' : 'rgba(104,244,255,.72)';
      ctx.fillRect(tx - 2, ty - 1, 5, 1); ctx.fillRect(tx - 2, by, 5, 1);
    } else {
      ctx.fillStyle = isLight ? ((tick & 24) < 12 ? '#ffe89c' : '#d99e42') : ((tick & 24) < 12 ? '#9cfcff' : '#4ab8d4');
      ctx.fillRect(tx - 2, ty - 2, 5, 2);
      ctx.fillRect(tx - 1, Math.round((ty + by) * 0.5) - 1, 3, 3);
    }
  }
}
