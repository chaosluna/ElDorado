import type { SkyAtmosphereState } from './lighting';
import { getMaterialColor, isSolidForActor, Material, packABGR } from './materials';

export const CHUNK_SIZE = 32;

export interface StarDot {
  x: number;
  y: number;
  brightness: number;
  twinkleSpeed: number;
  phase: number;
}

export interface GridSnapshot {
  width: number;
  height: number;
  cells: Uint8Array;
  colorVar: Uint8Array;
  life: Uint8Array;
}

export interface GridStepViewport {
  camX: number;
  camY: number;
  viewW: number;
  viewH: number;
}

export interface PlanetDepthStrata {
  l3Y: number;
  l4Y: number;
  l5Y: number;
  l3RGB: readonly [number, number, number];
  l4RGB: readonly [number, number, number];
  l4VeinRGB: readonly [number, number, number];
  l5RGB: readonly [number, number, number];
  coreRGB: readonly [number, number, number];
}

export interface PlanetRenderTheme {
  skyTopRGB: [number, number, number];
  skyBotRGB: [number, number, number];
  skyDangerTopDeltaRGB: [number, number, number];
  skyDangerBotDeltaRGB: [number, number, number];
  caveWallRGB: [number, number, number];
  bedrockBackdropRGB: [number, number, number];
  horizonY: number;
  starsMaxY: number;
  starTintRGB: [number, number, number];
  deepStrata?: PlanetDepthStrata;
}

export const DEFAULT_PLANET_THEME: PlanetRenderTheme = {
  skyTopRGB: [8, 14, 34],
  skyBotRGB: [26, 40, 72],
  skyDangerTopDeltaRGB: [58, 10, -14],
  skyDangerBotDeltaRGB: [115, 24, -36],
  caveWallRGB: [22, 24, 36],
  bedrockBackdropRGB: [26, 28, 38],
  horizonY: 158,
  starsMaxY: 156,
  starTintRGB: [0, 0, 20],
};

export class CellularGrid {
  public readonly width: number;
  public readonly height: number;
  public readonly cells: Uint8Array;
  public readonly colorVar: Uint8Array;
  public readonly life: Uint8Array;
  public readonly chunksX: number;
  public readonly chunksY: number;
  public lastActiveChunkCount = 0;
  public waterLavaReactionsThisStep = 0;

  private readonly stamp: Uint8Array;
  private readonly thickIceInChunk: Uint16Array;
  private readonly nearChunkX: Uint8Array;
  private activeChunks: Uint8Array;
  private nextActiveChunks: Uint8Array;
  private skyRowBuf: Uint32Array | null = null;
  private simTick = 0;
  private stampSeq = 0;
  private gravityStepAccum = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    const total = width * height;
    this.cells = new Uint8Array(total);
    this.colorVar = new Uint8Array(total);
    this.life = new Uint8Array(total);
    this.stamp = new Uint8Array(total);

    this.chunksX = Math.ceil(width / CHUNK_SIZE);
    this.chunksY = Math.ceil(height / CHUNK_SIZE);
    const totalChunks = this.chunksX * this.chunksY;
    this.thickIceInChunk = new Uint16Array(totalChunks);
    this.nearChunkX = new Uint8Array(this.chunksX);
    this.activeChunks = new Uint8Array(totalChunks);
    this.nextActiveChunks = new Uint8Array(totalChunks);
  }

  public get totalChunkCount(): number {
    return this.chunksX * this.chunksY;
  }

  public clear(): void {
    this.cells.fill(Material.EMPTY);
    this.colorVar.fill(0);
    this.life.fill(0);
    this.stamp.fill(0);
    this.thickIceInChunk.fill(0);
    this.activeChunks.fill(0);
    this.nextActiveChunks.fill(0);
    this.simTick = 0;
    this.stampSeq = 0;
    this.gravityStepAccum = 0;
    this.lastActiveChunkCount = 0;
    this.waterLavaReactionsThisStep = 0;
  }

  /**
   * Captures a fast binary snapshot of all cellular buffers (Uint8Array.slice).
   */
  public createSnapshot(): GridSnapshot {
    return {
      width: this.width,
      height: this.height,
      cells: this.cells.slice(),
      colorVar: this.colorVar.slice(),
      life: this.life.slice(),
    };
  }

  /**
   * Restores grid buffers from a binary snapshot in sub-millisecond time.
   */
  public restoreSnapshot(snap: GridSnapshot): void {
    if (snap.width !== this.width || snap.height !== this.height) {
      throw new Error(
        `Snapshot dimension mismatch: expected ${this.width}x${this.height}, got ${snap.width}x${snap.height}`
      );
    }
    this.cells.set(snap.cells);
    this.colorVar.set(snap.colorVar);
    this.life.set(snap.life);
    this.stamp.fill(0);
    this.simTick = 0;
    this.stampSeq = 0;
    this.gravityStepAccum = 0;
    this.waterLavaReactionsThisStep = 0;
    this.rebuildThickIceChunkCounts();
    this.wakeAllChunks();
  }

  private rebuildThickIceChunkCounts(): void {
    this.thickIceInChunk.fill(0);
    const w = this.width;
    const h = this.height;
    const cxs = this.chunksX;
    for (let y = 0; y < h; y++) {
      const cy = (y / CHUNK_SIZE) | 0;
      const chunkRowOff = cy * cxs;
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        if (this.cells[rowOff + x] === Material.THICK_ICE) {
          this.thickIceInChunk[chunkRowOff + ((x / CHUNK_SIZE) | 0)]++;
        }
      }
    }
  }

  public wakeAllChunks(): void {
    this.activeChunks.fill(1);
    this.nextActiveChunks.fill(1);
  }

  /**
   * Wakes the chunk containing (wx, wy) and its 8 neighbors (respecting horizontal wrapX).
   */
  public wakeCell(x: number, y: number): void {
    if (y < 0 || y >= this.height) return;
    const wx = this.wrapX(x);
    const cx = (wx / CHUNK_SIZE) | 0;
    const cy = (y / CHUNK_SIZE) | 0;
    const cxs = this.chunksX;
    const cys = this.chunksY;
    const next = this.nextActiveChunks;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= cys) continue;
      const rowOff = ny * cxs;
      for (let dx = -1; dx <= 1; dx++) {
        let nx = cx + dx;
        if (nx < 0) nx += cxs;
        else if (nx >= cxs) nx -= cxs;
        next[rowOff + nx] = 1;
      }
    }
  }

  /**
   * Wakes all chunks overlapping the rectangle [x, x+w) x [y, y+h) plus 1-chunk margin.
   */
  public wakeRect(x: number, y: number, w: number, h: number): void {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(this.height - 1, y + h);
    for (let py = y0; py <= y1; py += CHUNK_SIZE) {
      for (let px = x - 1; px <= x + w; px += CHUNK_SIZE) {
        this.wakeCell(px, py);
      }
      this.wakeCell(x + w, py);
    }
    for (let px = x - 1; px <= x + w; px += CHUNK_SIZE) {
      this.wakeCell(px, y1);
    }
    this.wakeCell(x + w, y1);
  }

  public wrapX(x: number): number {
    const m = x % this.width;
    return m < 0 ? m + this.width : m;
  }

  /**
   * Shortest signed horizontal delta from `fromX` to `toX` on the circular planet.
   */
  public shortestDeltaX(fromX: number, toX: number): number {
    let dx = this.wrapX(toX) - this.wrapX(fromX);
    const half = this.width * 0.5;
    if (dx > half) dx -= this.width;
    if (dx < -half) dx += this.width;
    return dx;
  }

  public index(x: number, y: number): number {
    return y * this.width + this.wrapX(x);
  }

  public get(x: number, y: number): Material {
    if (y < 0) return Material.EMPTY;
    if (y >= this.height) return Material.BEDROCK;
    return this.cells[y * this.width + this.wrapX(x)] as Material;
  }

  public set(x: number, y: number, mat: Material, colorV?: number, lifeVal = 0): void {
    if (y < 0 || y >= this.height) return;
    const wx = this.wrapX(x);
    const idx = y * this.width + wx;
    const prev = this.cells[idx] as Material;
    if (prev !== mat) {
      const chunkIdx = ((y / CHUNK_SIZE) | 0) * this.chunksX + ((wx / CHUNK_SIZE) | 0);
      if (prev === Material.THICK_ICE && this.thickIceInChunk[chunkIdx] > 0) {
        this.thickIceInChunk[chunkIdx]--;
      } else if (mat === Material.THICK_ICE) {
        this.thickIceInChunk[chunkIdx]++;
      }
    }
    this.cells[idx] = mat;
    this.colorVar[idx] =
      colorV !== undefined
        ? colorV & 0xff
        : ((wx * 73 + y * 151 + this.simTick * 29) ^ (wx << 3)) & 0xff;
    this.life[idx] = lifeVal & 0xff;
    this.wakeCell(wx, y);
  }

  public isSolid(x: number, y: number): boolean {
    return isSolidForActor(this.get(Math.floor(x), Math.floor(y)));
  }

  /**
   * Heats a THIN_ICE cell. Returns true if the cell melted into WATER on this call.
   */
  public heatIce(x: number, y: number, amount: number): boolean {
    if (y < 0 || y >= this.height) return false;
    const wx = this.wrapX(x);
    const idx = y * this.width + wx;
    if (this.cells[idx] !== Material.THIN_ICE) return false;

    this.wakeCell(wx, y);
    const next = this.life[idx] + amount;
    if (next >= 100) {
      this.cells[idx] = Material.WATER;
      this.life[idx] = 0;
      if (y > 0 && this.get(wx, y - 1) === Material.EMPTY && Math.random() < 0.35) {
        this.set(wx, y - 1, Material.STEAM, undefined, 55 + ((Math.random() * 35) | 0));
      }
      // Conduct melt warmth to 4-adjacent THIN_ICE cells so stray 1-2px slivers melt cleanly without snagging
      const adj: Array<[number, number]> = [
        [wx, y - 1],
        [wx, y + 1],
        [this.wrapX(wx - 1), y],
        [this.wrapX(wx + 1), y],
      ];
      for (const [nx, ny] of adj) {
        if (ny < 0 || ny >= this.height) continue;
        const nIdx = ny * this.width + nx;
        if (this.cells[nIdx] === Material.THIN_ICE) {
          this.life[nIdx] = Math.min(99, this.life[nIdx] + 24);
          this.wakeCell(nx, ny);
        }
      }
      return true;
    }
    this.life[idx] = next;
    return false;
  }

  private swapIdx(
    a: number,
    ax: number,
    ay: number,
    b: number,
    bx: number,
    by: number,
    curStamp: number
  ): void {
    const tmpM = this.cells[a];
    this.cells[a] = this.cells[b];
    this.cells[b] = tmpM;

    const tmpC = this.colorVar[a];
    this.colorVar[a] = this.colorVar[b];
    this.colorVar[b] = tmpC;

    const tmpL = this.life[a];
    this.life[a] = this.life[b];
    this.life[b] = tmpL;

    this.stamp[a] = curStamp;
    this.stamp[b] = curStamp;

    this.wakeCell(ax, ay);
    this.wakeCell(bx, by);
  }

  private nextStamp(): number {
    this.stampSeq = (this.stampSeq + 1) & 255;
    if (this.stampSeq === 0) this.stampSeq = 1;
    return this.stampSeq;
  }

  /**
   * Maps planet surface gravity scale to pixel-gravity step rate:
   * 0.35G (Comet) -> ~65%, 0.62G (Hollow) -> ~80%, 1.00G (Homeworld) -> 100%, 1.38G (Hourglass) -> ~133% (4/3).
   */
  private static getGravityStepRate(gravityScale: number): number {
    if (Math.abs(gravityScale - 1) < 0.01) return 1;
    if (gravityScale < 1) {
      return Math.max(0.5, Math.min(1, 0.455 + 0.555 * gravityScale));
    }
    return Math.min(1.5, 1 + (gravityScale - 1) * (1 / 1.14));
  }

  public step(ambientHeat = 0, gravityScale = 1, viewport?: GridStepViewport): void {
    this.simTick = (this.simTick + 1) & 0xffff;
    const curStamp = this.nextStamp();
    const w = this.width;
    const h = this.height;
    const cxs = this.chunksX;
    const cys = this.chunksY;
    const leftToRight = (this.simTick & 1) === 0;
    this.waterLavaReactionsThisStep = 0;

    // Fractional gravity stepping (zero extra memory / GC):
    // 0 = skip SAND/WATER gravity this tick (preserve active chunks), 1 = standard, 2 = +1 gravity sub-step
    let gravSteps = 1;
    if (Math.abs(gravityScale - 1) >= 0.01) {
      this.gravityStepAccum += CellularGrid.getGravityStepRate(gravityScale);
      gravSteps = Math.floor(this.gravityStepAccum + 1e-6);
      this.gravityStepAccum -= gravSteps;
    } else {
      this.gravityStepAccum = 0;
    }

    // Swap chunk active buffers: iterate chunks woken before this step, collect newly woken chunks for next step
    const curActive = this.nextActiveChunks;
    this.nextActiveChunks = this.activeChunks;
    this.activeChunks = curActive;
    const nextActive = this.nextActiveChunks;
    nextActive.fill(0);

    // Count active chunks for telemetry/profiling
    let activeCount = 0;
    for (let i = 0; i < curActive.length; i++) {
      if (curActive[i]) activeCount++;
    }

    // If ambientHeat >= 0.65 (e.g. Ice Comet perihelion), wake ONLY chunks containing THICK_ICE
    // so the rest of the planet preserves high Active Chunk dormancy!
    if (ambientHeat >= 0.65) {
      for (let i = 0; i < curActive.length; i++) {
        if (this.thickIceInChunk[i] > 0 && !curActive[i]) {
          curActive[i] = 1;
          activeCount++;
        }
      }
    }

    this.lastActiveChunkCount = activeCount;
    if (activeCount === 0) {
      return;
    }

    // Remote Active Chunk 30Hz throttling when live viewport is supplied (injectTimeSlice / settle calls pass no viewport -> 60Hz full-map)
    const skipRemote = viewport !== undefined && (this.simTick & 1) === 1;
    const nearX = this.nearChunkX;
    let cyMin = 0;
    let cyMax = cys - 1;
    let runCount = activeCount;
    if (skipRemote && viewport) {
      const viewCenterX = this.wrapX(viewport.camX + viewport.viewW * 0.5);
      const halfSpanX = viewport.viewW * 0.5 + CHUNK_SIZE * 2.5;
      for (let cx = 0; cx < cxs; cx++) {
        const x0 = cx * CHUNK_SIZE;
        const x1 = x0 + CHUNK_SIZE < w ? x0 + CHUNK_SIZE : w;
        const chunkCenterX = (x0 + x1) * 0.5;
        nearX[cx] = Math.abs(this.shortestDeltaX(viewCenterX, chunkCenterX)) <= halfSpanX ? 1 : 0;
      }
      cyMin = Math.max(0, Math.floor(viewport.camY / CHUNK_SIZE) - 2);
      cyMax = Math.min(cys - 1, Math.floor((viewport.camY + viewport.viewH) / CHUNK_SIZE) + 2);

      for (let cy = 0; cy < cys; cy++) {
        const rowOff = cy * cxs;
        const yNear = cy >= cyMin && cy <= cyMax;
        for (let cx = 0; cx < cxs; cx++) {
          const idx = rowOff + cx;
          if (!curActive[idx]) continue;
          if (!yNear || !nearX[cx]) {
            // Preserve remote active chunk in nextActiveChunks so distant sandfalls/waterfalls never sleep prematurely!
            nextActive[idx] = 1;
            curActive[idx] = 0;
            runCount--;
          }
        }
      }
      if (runCount <= 0) {
        return;
      }
    }

    // Pass 1: Bottom-to-top for gravity-driven materials (SAND, WATER, LAVA) & ice phase logic
    for (let cy = cys - 1; cy >= 0; cy--) {
      const chunkRowOff = cy * cxs;
      const yMin = cy * CHUNK_SIZE;
      const yMax = Math.min(h - 2, yMin + CHUNK_SIZE - 1);

      // Quick row-level skip if no chunk in this horizontal band is active
      let bandActive = false;
      for (let cx = 0; cx < cxs; cx++) {
        if (curActive[chunkRowOff + cx]) {
          bandActive = true;
          // On skipped gravity frames (gravSteps === 0), carry active chunks to next tick so falling sand/water stays awake
          if (gravSteps === 0) {
            nextActive[chunkRowOff + cx] = 1;
          }
        }
      }
      if (!bandActive) continue;

      for (let y = yMax; y >= yMin; y--) {
        const rowOffset = y * w;
        for (let ci = 0; ci < cxs; ci++) {
          const cx = leftToRight ? ci : cxs - 1 - ci;
          if (!curActive[chunkRowOff + cx]) continue;

          const xStart = cx * CHUNK_SIZE;
          const xEnd = Math.min(w - 1, xStart + CHUNK_SIZE - 1);
          const span = xEnd - xStart + 1;

          for (let i = 0; i < span; i++) {
            const x = leftToRight ? xStart + i : xEnd - i;
            const idx = rowOffset + x;
            const mat = this.cells[idx] as Material;

            if (mat === Material.EMPTY || this.stamp[idx] === curStamp) continue;

            if (mat === Material.SAND) {
              if (gravSteps > 0) this.updateSand(x, y, idx, curStamp);
            } else if (mat === Material.WATER) {
              if (gravSteps > 0) this.updateWater(x, y, idx, curStamp);
            } else if (mat === Material.LAVA) {
              this.updateLava(x, y, idx, curStamp);
            } else if (mat === Material.CRUMBLING_STONE) {
              this.updateCrumblingStone(x, y, idx, curStamp);
            } else if (mat === Material.THIN_ICE) {
              if (this.life[idx] > 0) {
                if ((this.simTick & 3) === 0) {
                  this.life[idx] -= 1;
                }
                if (this.life[idx] > 0) {
                  this.wakeCell(x, y);
                }
              }
            } else if (mat === Material.THICK_ICE) {
              if (ambientHeat >= 0.65) {
                this.updateThickIce(x, y, idx, curStamp, ambientHeat);
              } else if (this.life[idx] > 0) {
                if ((this.simTick & 3) === 0) {
                  this.life[idx] -= 1;
                }
                if (this.life[idx] > 0) {
                  this.wakeCell(x, y);
                }
              }
            }
          }
        }
      }
    }

    // Extra gravity sub-step for high-gravity worlds (e.g. 1.38G Hourglass: +1 sub-step every 3 frames -> ~1.33x)
    if (gravSteps > 1) {
      const subStamp = this.nextStamp();
      const subLtr = !leftToRight;
      for (let cy = cys - 1; cy >= 0; cy--) {
        const chunkRowOff = cy * cxs;
        const yNear = !skipRemote || (cy >= cyMin && cy <= cyMax);
        if (!yNear) continue;
        const yMin = cy * CHUNK_SIZE;
        const yMax = Math.min(h - 2, yMin + CHUNK_SIZE - 1);

        let bandActive = false;
        for (let cx = 0; cx < cxs; cx++) {
          if ((!skipRemote || nearX[cx]) && (curActive[chunkRowOff + cx] || nextActive[chunkRowOff + cx])) {
            bandActive = true;
            break;
          }
        }
        if (!bandActive) continue;

        for (let y = yMax; y >= yMin; y--) {
          const rowOffset = y * w;
          for (let ci = 0; ci < cxs; ci++) {
            const cx = subLtr ? ci : cxs - 1 - ci;
            if (skipRemote && !nearX[cx]) continue;
            if (!curActive[chunkRowOff + cx] && !nextActive[chunkRowOff + cx]) continue;

            const xStart = cx * CHUNK_SIZE;
            const xEnd = Math.min(w - 1, xStart + CHUNK_SIZE - 1);
            const span = xEnd - xStart + 1;

            for (let i = 0; i < span; i++) {
              const x = subLtr ? xStart + i : xEnd - i;
              const idx = rowOffset + x;
              const mat = this.cells[idx] as Material;
              if (this.stamp[idx] === subStamp) continue;
              if (mat === Material.SAND) {
                this.updateSand(x, y, idx, subStamp);
              } else if (mat === Material.WATER) {
                this.updateWater(x, y, idx, subStamp);
              }
            }
          }
        }
      }
    }

    // Pass 2: Top-to-bottom for rising gases & fire (STEAM, FIRE)
    // Check both curActive and nextActiveChunks so STEAM newly created in Pass 1 rises immediately!
    for (let cy = 0; cy < cys; cy++) {
      const chunkRowOff = cy * cxs;
      if (skipRemote && (cy < cyMin || cy > cyMax)) continue;
      const yMin = Math.max(1, cy * CHUNK_SIZE);
      const yMax = Math.min(h - 2, cy * CHUNK_SIZE + CHUNK_SIZE - 1);

      let bandActive = false;
      for (let cx = 0; cx < cxs; cx++) {
        if (skipRemote && !nearX[cx]) continue;
        if (curActive[chunkRowOff + cx] || nextActive[chunkRowOff + cx]) {
          bandActive = true;
          break;
        }
      }
      if (!bandActive) continue;

      for (let y = yMin; y <= yMax; y++) {
        const rowOffset = y * w;
        for (let ci = 0; ci < cxs; ci++) {
          const cx = leftToRight ? cxs - 1 - ci : ci;
          if (skipRemote && !nearX[cx]) continue;
          if (!curActive[chunkRowOff + cx] && !nextActive[chunkRowOff + cx]) continue;

          const xStart = cx * CHUNK_SIZE;
          const xEnd = Math.min(w - 1, xStart + CHUNK_SIZE - 1);
          const span = xEnd - xStart + 1;

          for (let i = 0; i < span; i++) {
            const x = leftToRight ? xEnd - i : xStart + i;
            const idx = rowOffset + x;
            const mat = this.cells[idx] as Material;
            if (this.stamp[idx] === curStamp) continue;

            if (mat === Material.STEAM) {
              this.updateSteam(x, y, idx, curStamp);
            } else if (mat === Material.FIRE) {
              this.updateFire(x, y, idx, curStamp);
            }
          }
        }
      }
    }
  }

  private fastWrapX(x: number): number {
    if (x < 0) return x + this.width;
    if (x >= this.width) return x - this.width;
    return x;
  }

  private updateSand(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;
    const by = y + 1;
    const belowRow = by * w;
    const belowIdx = belowRow + x;
    const below = this.cells[belowIdx] as Material;

    if (
      below === Material.EMPTY ||
      below === Material.WATER ||
      below === Material.STEAM ||
      below === Material.FIRE
    ) {
      this.swapIdx(idx, x, y, belowIdx, x, by, curStamp);
      return;
    }

    const dir = ((this.simTick + x + y) & 1) === 0 ? -1 : 1;
    const x1 = this.fastWrapX(x + dir);
    const diag1Idx = belowRow + x1;
    const d1 = this.cells[diag1Idx] as Material;
    if (
      d1 === Material.EMPTY ||
      d1 === Material.WATER ||
      d1 === Material.STEAM ||
      d1 === Material.FIRE
    ) {
      this.swapIdx(idx, x, y, diag1Idx, x1, by, curStamp);
      return;
    }

    const x2 = this.fastWrapX(x - dir);
    const diag2Idx = belowRow + x2;
    const d2 = this.cells[diag2Idx] as Material;
    if (
      d2 === Material.EMPTY ||
      d2 === Material.WATER ||
      d2 === Material.STEAM ||
      d2 === Material.FIRE
    ) {
      this.swapIdx(idx, x, y, diag2Idx, x2, by, curStamp);
    }
  }

  private updateWater(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;

    // React with neighboring LAVA or FIRE first
    if (this.checkWaterReactions(x, y, idx, curStamp)) return;

    const by = y + 1;
    const belowRow = by * w;
    const belowIdx = belowRow + x;
    const below = this.cells[belowIdx] as Material;

    // Geothermal boiling: water pooling on fresh BASALT directly above LAVA sustains a dense rising STEAM column!
    if (below === Material.BASALT && y > 2) {
      let hasLavaBelow = false;
      const maxCheckY = Math.min(this.height - 1, y + 7);
      for (let ly = y + 2; ly <= maxCheckY; ly++) {
        if (this.cells[ly * w + x] === Material.LAVA) {
          hasLavaBelow = true;
          break;
        }
      }
      if (hasLavaBelow) {
        this.wakeCell(x, y);
        if (((this.simTick * 37 + x * 19 + y * 13) & 3) === 0) {
          // Scan upward through the boiling water pool (up to 24px deep) to vent STEAM at the open surface
          for (let sy = y - 1; sy >= Math.max(1, y - 24); sy--) {
            const sIdx = sy * w + x;
            const sm = this.cells[sIdx] as Material;
            if (sm === Material.WATER) continue;
            if (sm === Material.EMPTY) {
              this.cells[sIdx] = Material.STEAM;
              this.life[sIdx] = 130 + ((x * 5 + this.simTick) & 15); // 130..145 frames
              this.stamp[sIdx] = curStamp;
              this.wakeCell(x, sy);
              this.waterLavaReactionsThisStep += 1;
            }
            break;
          }
        }
      }
    }

    if (below === Material.EMPTY || below === Material.STEAM) {
      this.swapIdx(idx, x, y, belowIdx, x, by, curStamp);
      return;
    }

    const dir = ((this.simTick + x * 3 + y) & 1) === 0 ? -1 : 1;
    const x1 = this.fastWrapX(x + dir);
    const diag1Idx = belowRow + x1;
    const d1 = this.cells[diag1Idx] as Material;
    if (d1 === Material.EMPTY || d1 === Material.STEAM) {
      this.swapIdx(idx, x, y, diag1Idx, x1, by, curStamp);
      return;
    }

    const x2 = this.fastWrapX(x - dir);
    const diag2Idx = belowRow + x2;
    const d2 = this.cells[diag2Idx] as Material;
    if (d2 === Material.EMPTY || d2 === Material.STEAM) {
      this.swapIdx(idx, x, y, diag2Idx, x2, by, curStamp);
      return;
    }

    // Horizontal dispersion (up to 4 pixels for lively liquid leveling)
    const row = y * w;
    for (let step = 1; step <= 4; step++) {
      const sx = this.fastWrapX(x + dir * step);
      const sIdx = row + sx;
      const sm = this.cells[sIdx] as Material;
      if (sm === Material.EMPTY || sm === Material.STEAM) {
        this.swapIdx(idx, x, y, sIdx, sx, y, curStamp);
        return;
      }
      if (sm !== Material.WATER) break;
    }

    for (let step = 1; step <= 4; step++) {
      const sx = this.fastWrapX(x - dir * step);
      const sIdx = row + sx;
      const sm = this.cells[sIdx] as Material;
      if (sm === Material.EMPTY || sm === Material.STEAM) {
        this.swapIdx(idx, x, y, sIdx, sx, y, curStamp);
        return;
      }
      if (sm !== Material.WATER) break;
    }
  }

  private reactWaterWithNeighbor(
    nIdx: number,
    nx: number,
    ny: number,
    idx: number,
    x: number,
    y: number,
    curStamp: number
  ): boolean {
    const nm = this.cells[nIdx] as Material;
    if (nm === Material.LAVA) {
      this.cells[nIdx] = Material.BASALT;
      this.life[nIdx] = 0;
      this.stamp[nIdx] = curStamp;

      this.cells[idx] = Material.STEAM;
      // Extended STEAM lifespan (112..143 frames) to span ~72px steam shafts cleanly
      this.life[idx] = 112 + ((x * 7 + this.simTick) & 31);
      this.stamp[idx] = curStamp;
      this.wakeCell(x, y);
      this.wakeCell(nx, ny);
      this.waterLavaReactionsThisStep += 1;
      return true;
    }
    if (nm === Material.FIRE) {
      this.cells[nIdx] = Material.STEAM;
      this.life[nIdx] = 55;
      this.stamp[nIdx] = curStamp;
      this.wakeCell(nx, ny);
    }
    return false;
  }

  private checkWaterReactions(x: number, y: number, idx: number, curStamp: number): boolean {
    const w = this.width;
    const row = y * w;
    const xl = this.fastWrapX(x - 1);
    const xr = this.fastWrapX(x + 1);
    if (this.reactWaterWithNeighbor(row + xl, xl, y, idx, x, y, curStamp)) return true;
    if (this.reactWaterWithNeighbor(row + xr, xr, y, idx, x, y, curStamp)) return true;
    if (this.reactWaterWithNeighbor((y + 1) * w + x, x, y + 1, idx, x, y, curStamp)) return true;
    if (y > 0 && this.reactWaterWithNeighbor((y - 1) * w + x, x, y - 1, idx, x, y, curStamp)) {
      return true;
    }
    return false;
  }

  private reactLavaWithNeighbor(
    nIdx: number,
    nx: number,
    ny: number,
    idx: number,
    x: number,
    y: number,
    curStamp: number
  ): boolean {
    const nm = this.cells[nIdx] as Material;
    if (nm === Material.WATER) {
      this.cells[idx] = Material.BASALT;
      this.life[idx] = 0;
      this.stamp[idx] = curStamp;
      this.cells[nIdx] = Material.STEAM;
      this.life[nIdx] = 115 + ((nx * 5 + this.simTick) & 27); // 115..142 frames
      this.stamp[nIdx] = curStamp;
      this.wakeCell(x, y);
      this.wakeCell(nx, ny);
      this.waterLavaReactionsThisStep += 1;
      return true;
    }
    if (nm === Material.THIN_ICE) {
      this.cells[nIdx] = Material.WATER;
      this.life[nIdx] = 0;
      this.stamp[nIdx] = curStamp;
      this.wakeCell(nx, ny);
    }
    return false;
  }

  private updateLava(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;
    const row = y * w;
    const xl = this.fastWrapX(x - 1);
    const xr = this.fastWrapX(x + 1);

    if (this.reactLavaWithNeighbor(row + xl, xl, y, idx, x, y, curStamp)) return;
    if (this.reactLavaWithNeighbor(row + xr, xr, y, idx, x, y, curStamp)) return;
    if (this.reactLavaWithNeighbor((y + 1) * w + x, x, y + 1, idx, x, y, curStamp)) return;
    if (y > 0 && this.reactLavaWithNeighbor((y - 1) * w + x, x, y - 1, idx, x, y, curStamp)) {
      return;
    }

    const belowRow = (y + 1) * w;
    const belowIdx = belowRow + x;
    const belowMat = this.cells[belowIdx] as Material;

    // Sand heat-insulation shield: LAVA cannot penetrate SAND; sand slowly chars (~6-8s continuous heat per grain)
    if (belowMat === Material.SAND) {
      let shieldsBridge = this.life[idx] > 0;
      if (!shieldsBridge) {
        const maxY = Math.min(this.height - 1, y + 12);
        for (let sy = y + 2; sy <= maxY; sy++) {
          const sm = this.cells[sy * w + x] as Material;
          if (sm === Material.CRUMBLING_STONE) {
            shieldsBridge = true;
            break;
          }
          if (sm !== Material.SAND) break;
        }
      }
      if (shieldsBridge) {
        this.wakeCell(x, y + 1);
        if ((this.simTick & 3) === 0) {
          const nextSandLife = this.life[belowIdx] + 1;
          if (nextSandLife >= 100) {
            this.cells[belowIdx] = Material.EMPTY;
            this.life[belowIdx] = 0;
            this.stamp[belowIdx] = curStamp;
            this.wakeCell(x, y + 1);
          } else {
            this.life[belowIdx] = nextSandLife;
          }
        }
      }
    }

    // Transient dripping lava droplets (life > 0) cool & dissipate after resting on solid/insulated surfaces
    const dripLife = this.life[idx];
    if (dripLife > 0 && belowMat !== Material.EMPTY) {
      if (dripLife <= 1) {
        this.cells[idx] = ((this.simTick + x * 7) & 7) === 0 ? Material.FIRE : Material.EMPTY;
        this.life[idx] = this.cells[idx] === Material.FIRE ? 10 : 0;
        this.stamp[idx] = curStamp;
        this.wakeCell(x, y);
        return;
      }
      this.life[idx] = dripLife - 1;
      this.wakeCell(x, y);
    }

    // Occasional glowing lava ember rising into open air
    if (y > 0) {
      const aboveIdx = (y - 1) * w + x;
      if (this.cells[aboveIdx] === Material.EMPTY) {
        if (((this.simTick + x * 17 + y * 13) & 127) === 0) {
          this.cells[aboveIdx] = Material.FIRE;
          this.life[aboveIdx] = 16;
          this.stamp[aboveIdx] = curStamp;
          this.wakeCell(x, y - 1);
        }
      }
    }

    // Viscous movement: only move on half of ticks
    if (((this.simTick + x) & 1) !== 0) {
      // Keep awake if lava still has empty space below/side to flow into next tick
      if (
        belowMat === Material.EMPTY ||
        this.cells[row + xl] === Material.EMPTY ||
        this.cells[row + xr] === Material.EMPTY
      ) {
        this.wakeCell(x, y);
      }
      return;
    }

    if (belowMat === Material.EMPTY) {
      this.swapIdx(idx, x, y, belowIdx, x, y + 1, curStamp);
      return;
    }

    const dir = ((this.simTick + x + y) & 1) === 0 ? -1 : 1;
    const dx1 = this.fastWrapX(x + dir);
    const d1 = belowRow + dx1;
    if (this.cells[d1] === Material.EMPTY) {
      this.swapIdx(idx, x, y, d1, dx1, y + 1, curStamp);
      return;
    }

    const sideIdx = row + dx1;
    if (this.cells[sideIdx] === Material.EMPTY) {
      this.swapIdx(idx, x, y, sideIdx, dx1, y, curStamp);
    }
  }

  private updateCrumblingStone(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;
    const row = y * w;
    const xl = this.fastWrapX(x - 1);
    const xr = this.fastWrapX(x + 1);
    const hasLava =
      (y > 0 && this.cells[(y - 1) * w + x] === Material.LAVA) ||
      this.cells[(y + 1) * w + x] === Material.LAVA ||
      this.cells[row + xl] === Material.LAVA ||
      this.cells[row + xr] === Material.LAVA;

    if (!hasLava) return;

    const next = this.life[idx] + 2;
    if (next >= 100) {
      const spark = ((this.simTick + x * 11 + y * 7) & 7) === 0;
      this.cells[idx] = spark ? Material.FIRE : Material.EMPTY;
      this.life[idx] = spark ? 12 : 0;
      this.stamp[idx] = curStamp;
      this.wakeCell(x, y);
      return;
    }
    this.life[idx] = next;
    this.wakeCell(x, y);
  }

  private updateThickIce(
    x: number,
    y: number,
    idx: number,
    curStamp: number,
    ambientHeat: number
  ): void {
    const w = this.width;
    const upM = y > 0 ? (this.cells[(y - 1) * w + x] as Material) : Material.EMPTY;
    const dnM = this.cells[(y + 1) * w + x] as Material;
    const ltM = this.cells[y * w + this.fastWrapX(x - 1)] as Material;
    const rtM = this.cells[y * w + this.fastWrapX(x + 1)] as Material;

    const exposed =
      upM === Material.EMPTY ||
      upM === Material.WATER ||
      dnM === Material.EMPTY ||
      dnM === Material.WATER ||
      ltM === Material.EMPTY ||
      ltM === Material.WATER ||
      rtM === Material.EMPTY ||
      rtM === Material.WATER;
    if (!exposed) return;

    // Calibrated so a ~22px thick THICK_ICE plug melts cleanly in ~10–15s upon entering perihelion (ambientHeat >= 0.65)
    const rate = Math.min(8, Math.max(2, Math.round(2 + (ambientHeat - 0.65) * 14)));
    if (((this.simTick * 31 + x * 17 + y * 11) & 7) < rate) {
      const next = this.life[idx] + 5;
      if (next >= 100) {
        this.cells[idx] = Material.WATER;
        this.life[idx] = 0;
        this.stamp[idx] = curStamp;
        const chunkIdx = ((y / CHUNK_SIZE) | 0) * this.chunksX + ((x / CHUNK_SIZE) | 0);
        if (this.thickIceInChunk[chunkIdx] > 0) {
          this.thickIceInChunk[chunkIdx]--;
        }
      } else {
        this.life[idx] = next;
      }
      this.wakeCell(x, y);
    }
  }

  private updateSteam(x: number, y: number, idx: number, curStamp: number): void {
    const life = this.life[idx];
    if (life <= 1 || y <= 1) {
      this.cells[idx] = Material.EMPTY;
      this.life[idx] = 0;
      this.wakeCell(x, y);
      return;
    }
    this.life[idx] = life - 1;
    this.wakeCell(x, y);

    const w = this.width;
    const upY = y - 1;
    const upRow = upY * w;
    const hash = ((this.simTick * 73) ^ (x * 193) ^ (y * 83) ^ (life * 37)) >>> 0;
    const drift = (hash % 3) - 1; // -1, 0, 1
    const tx = this.fastWrapX(x + drift);
    const targetIdx = upRow + tx;

    if (this.cells[targetIdx] === Material.EMPTY) {
      this.swapIdx(idx, x, y, targetIdx, tx, upY, curStamp);
    } else if (this.cells[upRow + x] === Material.EMPTY) {
      this.swapIdx(idx, x, y, upRow + x, x, upY, curStamp);
    } else {
      const sx = this.fastWrapX(x + (drift || 1));
      const sideIdx = y * w + sx;
      if (this.cells[sideIdx] === Material.EMPTY) {
        this.swapIdx(idx, x, y, sideIdx, sx, y, curStamp);
      }
    }
  }

  private updateFire(x: number, y: number, idx: number, curStamp: number): void {
    const life = this.life[idx];
    if (life <= 1 || y <= 1) {
      this.cells[idx] = Material.EMPTY;
      this.life[idx] = 0;
      this.wakeCell(x, y);
      return;
    }
    this.life[idx] = life - 1;
    this.wakeCell(x, y);

    const w = this.width;
    const hash = ((this.simTick * 59) ^ (x * 131) ^ (y * 97) ^ (life * 41)) >>> 0;
    const drift = (hash % 3) - 1;
    const tx = this.fastWrapX(x + drift);
    const upY = y - 1;
    const upIdx = upY * w + tx;
    if (this.cells[upIdx] === Material.EMPTY) {
      this.swapIdx(idx, x, y, upIdx, tx, upY, curStamp);
    }
  }

  /**
   * Direct Uint32Array pixel viewport blit with seamless horizontal wrap-around and per-planet theme.
   */
  public renderViewport(
    buf32: Uint32Array,
    viewW: number,
    viewH: number,
    camX: number,
    camY: number,
    animTick: number,
    loopProgress: number,
    stars: StarDot[],
    theme: PlanetRenderTheme = DEFAULT_PLANET_THEME,
    atmosphere?: SkyAtmosphereState
  ): void {
    const w = this.width;
    const h = this.height;

    // Sky shifts smoothly across day/dusk/night/perihelion/red-giant when atmosphere is provided
    let topR: number;
    let topG: number;
    let topB: number;
    let botR: number;
    let botG: number;
    let botB: number;
    let starVis: number;
    if (atmosphere) {
      topR = atmosphere.skyTopR;
      topG = atmosphere.skyTopG;
      topB = atmosphere.skyTopB;
      botR = atmosphere.skyBotR;
      botG = atmosphere.skyBotG;
      botB = atmosphere.skyBotB;
      starVis = atmosphere.starVisibility;
    } else {
      const danger = Math.max(0, (loopProgress - 0.8) / 0.2);
      topR = theme.skyTopRGB[0] + danger * theme.skyDangerTopDeltaRGB[0];
      topG = theme.skyTopRGB[1] + danger * theme.skyDangerTopDeltaRGB[1];
      topB = theme.skyTopRGB[2] + danger * theme.skyDangerTopDeltaRGB[2];
      botR = theme.skyBotRGB[0] + danger * theme.skyDangerBotDeltaRGB[0];
      botG = theme.skyBotRGB[1] + danger * theme.skyDangerBotDeltaRGB[1];
      botB = theme.skyBotRGB[2] + danger * theme.skyDangerBotDeltaRGB[2];
      starVis = 1;
    }

    if (!this.skyRowBuf || this.skyRowBuf.length < viewH) {
      this.skyRowBuf = new Uint32Array(viewH);
    }
    const skyRow = this.skyRowBuf;
    for (let sy = 0; sy < viewH; sy++) {
      const t = sy / viewH;
      const r = Math.max(0, Math.min(255, (topR + (botR - topR) * t) | 0));
      const g = Math.max(0, Math.min(255, (topG + (botG - topG) * t) | 0));
      const b = Math.max(0, Math.min(255, (topB + (botB - topB) * t) | 0));
      skyRow[sy] = packABGR(r, g, b);
    }

    const baseCamX = Math.floor(camX);
    const baseCamY = Math.floor(camY);
    const horizonY = theme.horizonY;
    const caveR = theme.caveWallRGB[0];
    const caveG = theme.caveWallRGB[1];
    const caveB = theme.caveWallRGB[2];
    const strata = theme.deepStrata;
    const bedColor = packABGR(
      theme.bedrockBackdropRGB[0],
      theme.bedrockBackdropRGB[1],
      theme.bedrockBackdropRGB[2]
    );

    // Fill sky + cellular pixels
    for (let sy = 0; sy < viewH; sy++) {
      const wy = baseCamY + sy;
      const rowOut = sy * viewW;
      const skyColor = skyRow[sy];

      if (wy < 0) {
        buf32.fill(skyColor, rowOut, rowOut + viewW);
        continue;
      }

      if (wy >= h) {
        buf32.fill(bedColor, rowOut, rowOut + viewW);
        continue;
      }

      // Precompute row cave-wall backdrop & deep-mantle vein color (zero per-frame allocs)
      let rowCaveColor = skyColor;
      let rowVeinColor = 0;
      if (wy > horizonY) {
        if (!strata) {
          const depthShade = Math.min(20, (wy - horizonY) >> 2);
          rowCaveColor = packABGR(
            Math.max(8, caveR - (depthShade >> 1)),
            Math.max(8, caveG - (depthShade >> 1)),
            Math.max(12, caveB - (depthShade >> 1))
          );
        } else if (wy < strata.l3Y) {
          const t = (wy - horizonY) / Math.max(1, strata.l3Y - horizonY);
          rowCaveColor = packABGR(
            (caveR + (strata.l3RGB[0] - caveR) * t) | 0,
            (caveG + (strata.l3RGB[1] - caveG) * t) | 0,
            (caveB + (strata.l3RGB[2] - caveB) * t) | 0
          );
        } else if (wy < strata.l4Y) {
          const t = (wy - strata.l3Y) / Math.max(1, strata.l4Y - strata.l3Y);
          rowCaveColor = packABGR(
            (strata.l3RGB[0] + (strata.l4RGB[0] - strata.l3RGB[0]) * t * 0.45) | 0,
            (strata.l3RGB[1] + (strata.l4RGB[1] - strata.l3RGB[1]) * t * 0.45) | 0,
            (strata.l3RGB[2] + (strata.l4RGB[2] - strata.l3RGB[2]) * t * 0.45) | 0
          );
        } else if (wy < strata.l5Y) {
          const t = (wy - strata.l4Y) / Math.max(1, strata.l5Y - strata.l4Y);
          const rr = (strata.l4RGB[0] + (strata.l5RGB[0] - strata.l4RGB[0]) * t * 0.55) | 0;
          const rg = (strata.l4RGB[1] + (strata.l5RGB[1] - strata.l4RGB[1]) * t * 0.55) | 0;
          const rb = (strata.l4RGB[2] + (strata.l5RGB[2] - strata.l4RGB[2]) * t * 0.55) | 0;
          rowCaveColor = packABGR(rr, rg, rb);
          rowVeinColor = packABGR(
            Math.min(255, rr + strata.l4VeinRGB[0]),
            Math.min(255, rg + strata.l4VeinRGB[1]),
            Math.min(255, rb + strata.l4VeinRGB[2])
          );
        } else {
          const t = Math.min(1, (wy - strata.l5Y) / Math.max(1, h - 14 - strata.l5Y));
          const rr = (strata.l5RGB[0] + (strata.coreRGB[0] - strata.l5RGB[0]) * t) | 0;
          const rg = (strata.l5RGB[1] + (strata.coreRGB[1] - strata.l5RGB[1]) * t) | 0;
          const rb = (strata.l5RGB[2] + (strata.coreRGB[2] - strata.l5RGB[2]) * t) | 0;
          rowCaveColor = packABGR(rr, rg, rb);
          rowVeinColor = packABGR(
            Math.min(255, rr + 24),
            Math.min(255, rg + 14),
            Math.min(255, rb + 6)
          );
        }
      }

      const gridRow = wy * w;
      for (let sx = 0; sx < viewW; sx++) {
        let wx = (baseCamX + sx) % w;
        if (wx < 0) wx += w;
        const gIdx = gridRow + wx;
        const mat = this.cells[gIdx] as Material;

        if (mat === Material.EMPTY) {
          if (rowVeinColor !== 0 && ((((wx >> 1) + wy) ^ (wy >> 2)) & 15) === 0 && ((wx + (wy >> 1)) & 3) === 0) {
            buf32[rowOut + sx] = rowVeinColor;
          } else {
            buf32[rowOut + sx] = rowCaveColor;
          }
        } else {
          buf32[rowOut + sx] = getMaterialColor(
            mat,
            this.colorVar[gIdx],
            this.life[gIdx],
            animTick,
            wx,
            wy
          );
        }
      }
    }

    // Draw twinkling stars only on empty open sky pixels (fades seamlessly with day/night sky brightness)
    if (starVis > 0.02 && stars.length > 0) {
      const stR = theme.starTintRGB[0];
      const stG = theme.starTintRGB[1];
      const stB = theme.starTintRGB[2];
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const sx = (((Math.floor(s.x - baseCamX * 0.35) % viewW) + viewW) % viewW);
        const sy = Math.floor(s.y - baseCamY * 0.15);
        if (sy < 0 || sy >= viewH) continue;
        const wy = baseCamY + sy;
        if (wy >= 0 && wy < h) {
          let wx = (baseCamX + sx) % w;
          if (wx < 0) wx += w;
          if (this.cells[wy * w + wx] !== Material.EMPTY || wy > theme.starsMaxY) continue;
        }
        const tw = 0.55 + 0.45 * Math.sin(animTick * s.twinkleSpeed + s.phase);
        const lum = s.brightness * tw * starVis;
        const skyPx = skyRow[sy];
        const baseR = skyPx & 0xff;
        const baseG = (skyPx >> 8) & 0xff;
        const baseB = (skyPx >> 16) & 0xff;
        const outR = Math.min(255, Math.max(0, (baseR + lum + stR * starVis) | 0));
        const outG = Math.min(255, Math.max(0, (baseG + lum + stG * starVis) | 0));
        const outB = Math.min(255, Math.max(0, (baseB + lum + stB * starVis) | 0));
        buf32[sy * viewW + sx] = packABGR(outR, outG, outB);
      }
    }

    // Deterministic L4-L5 deep-strata parallax dust motes (reuses stars[0..27], zero per-frame allocations)
    if (strata && stars.length > 0 && baseCamY + viewH > strata.l4Y && h > strata.l4Y) {
      const l4Y = strata.l4Y;
      const spanY = h - l4Y;
      const vRGB = strata.l4VeinRGB;
      const cRGB = strata.coreRGB;
      const drift = vRGB[2] > vRGB[0] ? 0.22 : 0.12;
      for (let i = 0, n = Math.min(28, stars.length); i < n; i++) {
        const s = stars[i];
        const sx = ((Math.floor(s.x - baseCamX * 0.65) % viewW) + viewW) % viewW;
        const wy = l4Y + (((Math.floor(s.y * 3 - animTick * drift) % spanY) + spanY) % spanY);
        const sy = wy - baseCamY;
        if (sy < 0 || sy >= viewH) continue;
        const wx = (((baseCamX + sx) % w) + w) % w;
        if (this.cells[wy * w + wx] !== Material.EMPTY) continue;
        const inL5 = wy >= strata.l5Y;
        const p = (0.55 + 0.45 * Math.sin(animTick * s.twinkleSpeed * 0.8 + s.phase)) * (inL5 ? 1.35 : 1);
        const rgb = inL5 ? cRGB : vRGB;
        const k = (inL5 ? 0.65 : 2.1) * p;
        const add = (inL5 ? 18 : 14) * p;
        const px = buf32[sy * viewW + sx];
        buf32[sy * viewW + sx] = packABGR(
          Math.min(255, ((px & 255) + rgb[0] * k + add) | 0),
          Math.min(255, (((px >> 8) & 255) + rgb[1] * k + add) | 0),
          Math.min(255, (((px >> 16) & 255) + rgb[2] * k + add) | 0)
        );
      }
    }
  }
}
