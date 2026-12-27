import { CellularGrid, GridSnapshot, GridStepViewport } from './cellularGrid';
import { isSolidForActor, Material } from './materials';
import type { PlanetId } from './planetTypes';

export const DEPTH_SLICE_COUNT = 5;
export const DEFAULT_SLICE_Z = 2;

export interface CrossSlicePortal {
  id: string;
  fromZ: number;
  toZ: number;
  x: number;
  y: number;
  w: number;
  h: number;
  materials: readonly Material[];
  label?: string;
}

export const clampSliceZ = (z: number) =>
  !Number.isFinite(z) ? DEFAULT_SLICE_Z : Math.max(0, Math.min(DEPTH_SLICE_COUNT - 1, Math.round(z)));

export function createDepthSliceStack(mainGrid: CellularGrid) {
  const slices = Array.from({ length: DEPTH_SLICE_COUNT }, (_, z) =>
    z === DEFAULT_SLICE_Z ? mainGrid : new CellularGrid(mainGrid.width, mainGrid.height)
  );
  let portals: CrossSlicePortal[] = [];
  let activeZ = DEFAULT_SLICE_Z;
  const stepMask = new Uint8Array(DEPTH_SLICE_COUNT);

  function transferPortals(): number {
    let moved = 0;
    for (let i = 0; i < portals.length; i++) {
      const p = portals[i], src = slices[p.fromZ], dst = slices[p.toZ];
      if (!src || !dst || src === dst) continue;
      const yEnd = Math.min(src.height - 1, p.y + p.h);
      for (let py = Math.max(0, p.y); py < yEnd; py++) {
        for (let dx = 0; dx < p.w; dx++) {
          const px = src.wrapX(p.x + dx), idx = py * src.width + px, m = src.cells[idx] as Material;
          if (m === Material.EMPTY || p.materials.indexOf(m) < 0) continue;
          const dm = dst.cells[idx] as Material;
          if (dm === Material.EMPTY || (dm === Material.STEAM && m !== Material.STEAM)) {
            const cv = src.colorVar[idx], lf = src.life[idx];
            src.set(px, py, Material.EMPTY);
            dst.set(px, py, m, cv, lf);
            moved++;
          }
        }
      }
    }
    return moved;
  }

  return {
    slices,
    get portals() { return portals; },
    get activeZ() { return activeZ; },
    get mainGrid() { return slices[DEFAULT_SLICE_Z]; },
    get activeGrid() { return slices[activeZ]; },
    getSlice: (z: number) => slices[clampSliceZ(z)],
    setActiveZ: (z: number) => (activeZ = clampSliceZ(z)),
    setPortals: (p?: CrossSlicePortal[]) => { portals = p ?? []; },
    createSnapshots: (): GridSnapshot[] => slices.map((s) => s.createSnapshot()),
    restoreSnapshots(snaps: readonly GridSnapshot[]): void {
      for (let z = 0; z < DEPTH_SLICE_COUNT; z++) if (snaps[z]) slices[z].restoreSnapshot(snaps[z]);
      activeZ = DEFAULT_SLICE_Z;
    },
    stepActive(ambientHeat = 0, gravityScale = 1, viewport?: GridStepViewport): number {
      stepMask.fill(0);
      stepMask[activeZ] = 1;
      for (let i = 0; i < portals.length; i++) {
        const p = portals[i];
        if (p.fromZ >= 0 && p.fromZ < DEPTH_SLICE_COUNT) stepMask[p.fromZ] = 1;
        if (p.toZ >= 0 && p.toZ < DEPTH_SLICE_COUNT) stepMask[p.toZ] = 1;
      }
      for (let z = 0; z < DEPTH_SLICE_COUNT; z++) {
        if (stepMask[z]) slices[z].step(ambientHeat, gravityScale, z === activeZ ? viewport : undefined);
      }
      return transferPortals();
    },
    transferPortals,
  };
}
export type DepthSliceStack = ReturnType<typeof createDepthSliceStack>;

export function derivePlanetDepthSlices(
  slices: CellularGrid[],
  mainGrid: CellularGrid,
  planetId: PlanetId,
  horizonY: number,
  spawnX: number,
  shipX: number
): void {
  const w = mainGrid.width, h = mainGrid.height;
  const surfaceY = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    let sy = Math.min(h - 2, horizonY);
    for (let y = 0; y < h; y++) {
      if (isSolidForActor(mainGrid.cells[y * w + x] as Material)) { sy = y; break; }
    }
    surfaceY[x] = sy;
  }

  const topMat = planetId === 'homeworld' ? Material.GRASS : planetId === 'hourglass' ? Material.SAND : planetId === 'comet' ? Material.THICK_ICE : Material.RUIN_STONE;
  const subMat = planetId === 'homeworld' ? Material.SOIL : planetId === 'hourglass' ? Material.RUIN_STONE : Material.BEDROCK;
  const pOff = planetId === 'homeworld' ? 0 : planetId === 'hourglass' ? 2.1 : planetId === 'comet' ? 4.2 : 5.7;

  for (let z = 0; z < DEPTH_SLICE_COUNT; z++) {
    if (z === DEFAULT_SLICE_Z) continue;
    const g = slices[z];
    g.clear();
    g.cells.set(mainGrid.cells);
    g.colorVar.set(mainGrid.colorVar);
    g.life.set(mainGrid.life);

    for (let i = 0; i < g.cells.length; i++) {
      const m = g.cells[i] as Material;
      if (m === Material.FIRE || m === Material.STEAM) g.cells[i] = Material.EMPTY;
      else if (m === Material.ANCIENT_GATE) g.cells[i] = Material.RUIN_STONE;
    }

    const isFar = z === 0 || z === 4;
    const phase = z * 1.37 + pOff;
    const bias = z === 4 ? -3 : z === 3 ? -1 : z === 1 ? 1 : 2;
    for (let x = 0; x < w; x++) {
      const keepFlat = Math.abs(mainGrid.shortestDeltaX(x, spawnX)) < 38 || Math.abs(mainGrid.shortestDeltaX(x, shipX)) < 34;
      const baseSy = surfaceY[x];
      const wave = keepFlat
        ? 0
        : Math.round(Math.sin((x / 96) * 6.283 + phase) * (isFar ? 3.2 : 1.8) + Math.cos((x / 40) * 6.283 + phase * 1.6) * (isFar ? 1.8 : 1));
      const tSy = Math.max(20, Math.min(h - 24, baseSy + (keepFlat ? 0 : wave + bias)));

      if (tSy < baseSy) {
        for (let y = tSy; y < baseSy; y++) g.set(x, y, y === tSy ? topMat : subMat);
      } else if (tSy > baseSy) {
        for (let y = baseSy; y < tSy; y++) {
          const c = g.get(x, y);
          if (c === Material.GRASS || c === Material.SOIL || c === Material.SAND) g.set(x, y, Material.EMPTY);
        }
        if (!isSolidForActor(g.get(x, tSy))) g.set(x, tSy, topMat);
      }

      if (!keepFlat && isFar && baseSy < horizonY + 18) {
        const mod = x % 72;
        if (z === 4 && mod >= 12 && mod <= 20) {
          const ph = 14 + ((x * 7) % 10);
          for (let py = Math.max(8, tSy - ph); py < tSy; py++) {
            if (mod === 12 || mod === 20 || py < tSy - ph + 3) g.set(x, py, Material.RUIN_STONE);
          }
        } else if (z === 0 && mod >= 44 && mod <= 52) {
          const rh = 6 + ((x * 5) % 6);
          for (let py = Math.max(8, tSy - rh); py < tSy; py++) {
            if (py >= tSy - rh + Math.abs(mod - 48)) g.set(x, py, subMat);
          }
        }
      }
    }

    for (const cx of [spawnX, shipX]) {
      const sy = surfaceY[mainGrid.wrapX(Math.round(cx))];
      for (let dx = -16; dx <= 16; dx++) {
        const wx = mainGrid.wrapX(Math.round(cx + dx));
        for (let y = Math.max(2, sy - 20); y < sy; y++) {
          if (g.get(wx, y) !== Material.EMPTY && g.get(wx, y) !== Material.WATER) g.set(wx, y, Material.EMPTY);
        }
        if (!isSolidForActor(g.get(wx, sy))) g.set(wx, sy, topMat);
      }
    }
    g.sleepAllChunks();
  }
}
