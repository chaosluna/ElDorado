import { CellularGrid } from './cellularGrid';
import { Material } from './materials';
import { fillGridRect, lerpZone } from './mechanisms';
import { AntigravityZone } from './planetTypes';

const E = Material.EMPTY, R = Material.RUIN_STONE, S = Material.SAND, L = Material.LAVA, G = Material.GLASS;

/**
 * Batch-fills rectangles encoded as flat [x, y, w, h, material, ...] quintuples in exact order.
 */
export function fillRects(grid: CellularGrid, data: readonly number[]): void {
  for (let i = 0; i < data.length; i += 5) {
    fillGridRect(grid, data[i], data[i + 1], data[i + 2], data[i + 3], data[i + 4] as Material);
  }
}

export type SurfaceZone = readonly [start: number, end: number, blend: number, targetY: number];
export type ShaftBand = readonly [y: number, h: number, accelY: number, maxUpVy: number];

/**
 * Applies mutually disjoint smooth surface flattening zones in order.
 */
export function applySurfaceZones(
  x: number,
  baseY: number,
  zones: readonly SurfaceZone[]
): number {
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (x >= z[0] && x <= z[1]) {
      return lerpZone(x, z[0], z[1], z[2], baseY, z[3]);
    }
  }
  return baseY;
}

/**
 * Creates segmented antipodal rising-shaft antigravity zones sharing the same horizontal span.
 */
export function mkShaftAntigravZones(
  x: number,
  w: number,
  bands: readonly ShaftBand[]
): AntigravityZone[] {
  return bands.map(([y, h, accelY, maxUpVy]) => ({ x, y, w, h, accelY, maxUpVy }));
}

/**
 * Carves a lava vein sealed behind an indestructible GLASS pane on the requested side.
 */
export function carveGlassLavaVein(
  grid: CellularGrid,
  x: number,
  y: number,
  w: number,
  h: number,
  side: 'L' | 'R' | 'T' | 'B',
  gw = 2
): void {
  fillGridRect(grid, x, y, w, h, L);
  if (side === 'L') fillGridRect(grid, x - gw, y, gw, h, G);
  else if (side === 'R') fillGridRect(grid, x + w, y, gw, h, G);
  else if (side === 'T') fillGridRect(grid, x, y - gw, w, gw, G);
  else fillGridRect(grid, x, y + h, w, gw, G);
}

export type ShaftChamberTuple = readonly [
  x: number,
  y: number,
  w: number,
  h: number,
  ledgeY: number,
  platW?: number,
  platH?: number,
];

/**
 * Carves a planet's front L5 Core Entry shaft, antechamber, safety ledges, and framing glass-encased lava veins.
 */
export function carveCoreAntechamber(
  grid: CellularGrid,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  cx: number,
  cy: number,
  cw: number,
  ch: number,
  ledgeY: number,
  ledgeW: number,
  veinH: number,
  throatVeins = false,
  eastLedgeX = cx + cw - ledgeW
): void {
  fillGridRect(grid, sx, sy, sw, sh, E);
  fillGridRect(grid, cx, cy, cw, ch, E);
  fillGridRect(grid, cx, ledgeY, ledgeW, 2, R);
  fillGridRect(grid, eastLedgeX, ledgeY, ledgeW, 2, R);
  carveGlassLavaVein(grid, cx - 6, cy + 4, 4, veinH, 'R', 2);
  carveGlassLavaVein(grid, cx + cw + 2, cy + 4, 4, veinH, 'L', 2);
  if (throatVeins) {
    carveGlassLavaVein(grid, sx - 10, 708, 7, 54, 'R', 3);
    carveGlassLavaVein(grid, sx + sw + 3, 708, 7, 54, 'L', 3);
  }
}

/**
 * Carves a planet's backside L5-L2 antipodal rising shaft, alternating climb ledges,
 * geological milestone chambers, and optional L5 throat magma veins.
 */
export function carveAntipodalRisingShaft(
  grid: CellularGrid,
  x: number,
  w: number,
  topY: number,
  botY: number,
  pocketPad: number,
  pocketTopY: number,
  pocketBotY: number,
  ledgeW: number,
  ledgeStartY: number,
  ledgeEndY: number,
  ledgeStep: number,
  chambers: readonly ShaftChamberTuple[],
  veins = false,
  extraTopLedgeY?: number
): void {
  const px = x - pocketPad;
  const pw = w + pocketPad * 2;
  const rightLedgeX = px + pw - ledgeW;

  fillGridRect(grid, x, topY, w, botY - topY, E);
  fillGridRect(grid, px, pocketTopY, pw, pocketBotY - pocketTopY, E);

  for (let ly = ledgeStartY, side = 0; ly >= ledgeEndY; ly -= ledgeStep, side ^= 1) {
    fillGridRect(grid, side === 0 ? px : rightLedgeX, ly, ledgeW, 2, R);
  }
  if (extraTopLedgeY !== undefined) {
    fillGridRect(grid, px, extraTopLedgeY, ledgeW, 2, R);
  }

  for (let i = 0; i < chambers.length; i++) {
    const [cx, cy, cw, ch, ledgeY, platW, platH] = chambers[i];
    fillGridRect(grid, cx, cy, cw, ch, E);
    if (platW !== undefined) {
      fillGridRect(grid, cx, ledgeY, platW, platH ?? 4, R);
    } else {
      fillGridRect(grid, cx, ledgeY, 8, 2, R);
      fillGridRect(grid, cx + cw - 8, ledgeY, 8, 2, R);
    }
  }

  if (veins) {
    carveGlassLavaVein(grid, x - 10, 708, 7, 54, 'R', 3);
    carveGlassLavaVein(grid, x + w + 3, 708, 7, 54, 'L', 3);
  }
}

/**
 * Carves a surface Core Seal Vault shell, interior chamber, CoreSealDoor doorway, viewing skylight, and east step.
 */
export function carveCoreSealVault(
  grid: CellularGrid,
  x: number,
  y: number,
  w: number,
  h: number,
  doorY: number,
  doorH: number,
  skyX: number,
  skyW: number,
  stepY?: number,
  stepW?: number,
  innerW = w - 8,
  innerH = h - 4
): void {
  fillGridRect(grid, x, y, w, h, R);
  fillGridRect(grid, x + 4, y + 4, innerW, innerH, E);
  fillGridRect(grid, x, doorY, 4, doorH, E);
  fillGridRect(grid, skyX, y, skyW, 4, G);
  if (stepW !== undefined && stepY !== undefined) {
    fillGridRect(grid, x + w, stepY, stepW, 16, R);
  }
}

/**
 * Carves a recessed sensor basin with smooth 3px auto-step walk ledges on both sides.
 */
export function carveSensorBasin(
  grid: CellularGrid,
  x: number,
  y: number,
  w: number,
  h: number,
  ledgeH: number,
  ledgeW = 3
): void {
  fillGridRect(grid, x, y, w, h, E);
  const ly = y + h - ledgeH;
  fillGridRect(grid, x, ly, ledgeW, ledgeH, R);
  fillGridRect(grid, x + w - ledgeW, ly, ledgeW, ledgeH, R);
}

/**
 * Carves a grated lava reaction pit with 3px water-drop/steam-rise slits every 6px.
 */
export function carveGratedLavaPit(
  grid: CellularGrid,
  x: number,
  grateY: number,
  w: number,
  grateH: number,
  lavaY: number,
  lavaH: number,
  slitStartX: number,
  slitEndX: number,
  fillGrate = true,
  clearBelowH = 0
): void {
  if (clearBelowH > 0) {
    fillGridRect(grid, x, grateY + grateH, w, clearBelowH, E);
  }
  fillGridRect(grid, x, lavaY, w, lavaH, L);
  if (fillGrate) {
    fillGridRect(grid, x, grateY, w, grateH, R);
  }
  for (let gx = slitStartX; gx <= slitEndX; gx += 6) {
    fillGridRect(grid, gx, grateY, 3, grateH, E);
  }
}

/**
 * Deposits a trapezoidal loose SAND mound into EMPTY cells only.
 */
export function carveSandMound(
  grid: CellularGrid,
  cx: number,
  yTop: number,
  yBot: number,
  topHW: number,
  deltaHW: number,
  minX?: number,
  maxX?: number
): void {
  const span = yBot - yTop;
  for (let y = yTop; y < yBot; y++) {
    const hw = Math.round(topHW + ((y - yTop) / span) * deltaHW);
    const x0 = minX !== undefined ? Math.max(minX, cx - hw) : cx - hw;
    const x1 = maxX !== undefined ? Math.min(maxX, cx + hw) : cx + hw;
    for (let x = x0; x <= x1; x++) {
      if (grid.get(x, y) === E) {
        grid.set(x, y, S);
      }
    }
  }
}

/**
 * Deposits a parabolic loose SAND mound resting on `floorY`.
 */
export function carveParabolicSandMound(
  grid: CellularGrid,
  x0: number,
  x1: number,
  floorY: number,
  maxH: number
): void {
  const cx = (x0 + x1) * 0.5;
  const halfSpan = (x1 - x0 + 1) * 0.5;
  for (let x = x0; x <= x1; x++) {
    const dist = Math.abs(x - cx) / halfSpan;
    const peakH = Math.max(1, Math.round(maxH * (1 - dist * dist)));
    for (let dy = 1; dy <= peakH; dy++) {
      grid.set(x, floorY - dy, S);
    }
  }
}

/**
 * Carves a sloped corridor between (x0, y0) and (x1, y1) with constant vertical headroom and optional stone floor/roof.
 */
export function carveSlopedGallery(
  grid: CellularGrid,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  headroom: number,
  floorThick = 0,
  roofThick = 0
): void {
  const span = x1 - x0;
  const dy = y1 - y0;
  for (let x = x0; x <= x1; x++) {
    const floorY = Math.round(y0 + ((x - x0) / span) * dy);
    fillGridRect(grid, x, floorY - headroom, 1, headroom, E);
    if (floorThick > 0) fillGridRect(grid, x, floorY, 1, floorThick, R);
    if (roofThick > 0) fillGridRect(grid, x, floorY - headroom - roofThick, 1, roofThick, R);
  }
}
