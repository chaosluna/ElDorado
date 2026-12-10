import { getMaterialColor, isSolidForActor, Material, packABGR } from './materials';

export interface StarDot {
  x: number;
  y: number;
  brightness: number;
  twinkleSpeed: number;
  phase: number;
}

export class CellularGrid {
  public readonly width: number;
  public readonly height: number;
  public readonly cells: Uint8Array;
  public readonly colorVar: Uint8Array;
  public readonly life: Uint8Array;
  private readonly stamp: Uint8Array;
  private skyRowBuf: Uint32Array | null = null;
  private simTick = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    const total = width * height;
    this.cells = new Uint8Array(total);
    this.colorVar = new Uint8Array(total);
    this.life = new Uint8Array(total);
    this.stamp = new Uint8Array(total);
  }

  public clear(): void {
    this.cells.fill(Material.EMPTY);
    this.colorVar.fill(0);
    this.life.fill(0);
    this.stamp.fill(0);
    this.simTick = 0;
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
    this.cells[idx] = mat;
    this.colorVar[idx] =
      colorV !== undefined ? colorV & 0xff : (((wx * 73 + y * 151 + this.simTick * 29) ^ (wx << 3)) & 0xff);
    this.life[idx] = lifeVal & 0xff;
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

    const next = this.life[idx] + amount;
    if (next >= 100) {
      this.cells[idx] = Material.WATER;
      this.life[idx] = 0;
      if (y > 0 && this.get(wx, y - 1) === Material.EMPTY && Math.random() < 0.35) {
        this.set(wx, y - 1, Material.STEAM, undefined, 45 + ((Math.random() * 35) | 0));
      }
      return true;
    }
    this.life[idx] = next;
    return false;
  }

  private swapIdx(a: number, b: number, curStamp: number): void {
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
  }

  public step(): void {
    this.simTick = (this.simTick + 1) & 0xffff;
    const curStamp = (this.simTick & 255) || 1;
    const w = this.width;
    const h = this.height;
    const leftToRight = (this.simTick & 1) === 0;

    // Pass 1: Bottom-to-top for gravity-driven materials (SAND, WATER, LAVA) & ice cooling
    for (let y = h - 2; y >= 0; y--) {
      const rowOffset = y * w;
      for (let i = 0; i < w; i++) {
        const x = leftToRight ? i : w - 1 - i;
        const idx = rowOffset + x;
        const mat = this.cells[idx] as Material;

        if (mat === Material.EMPTY || this.stamp[idx] === curStamp) continue;

        if (mat === Material.SAND) {
          this.updateSand(x, y, idx, curStamp);
        } else if (mat === Material.WATER) {
          this.updateWater(x, y, idx, curStamp);
        } else if (mat === Material.LAVA) {
          this.updateLava(x, y, idx, curStamp);
        } else if (mat === Material.THIN_ICE) {
          if (this.life[idx] > 0 && (this.simTick & 3) === 0) {
            this.life[idx] -= 1;
          }
        }
      }
    }

    // Pass 2: Top-to-bottom for rising gases & fire (STEAM, FIRE)
    for (let y = 1; y < h - 1; y++) {
      const rowOffset = y * w;
      for (let i = 0; i < w; i++) {
        const x = leftToRight ? w - 1 - i : i;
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

  private fastWrapX(x: number): number {
    if (x < 0) return x + this.width;
    if (x >= this.width) return x - this.width;
    return x;
  }

  private updateSand(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;
    const belowRow = (y + 1) * w;
    const belowIdx = belowRow + x;
    const below = this.cells[belowIdx] as Material;

    if (
      below === Material.EMPTY ||
      below === Material.WATER ||
      below === Material.STEAM ||
      below === Material.FIRE
    ) {
      this.swapIdx(idx, belowIdx, curStamp);
      return;
    }

    const dir = ((this.simTick + x + y) & 1) === 0 ? -1 : 1;
    const x1 = this.fastWrapX(x + dir);
    const diag1Idx = belowRow + x1;
    const d1 = this.cells[diag1Idx] as Material;
    if (d1 === Material.EMPTY || d1 === Material.WATER || d1 === Material.STEAM || d1 === Material.FIRE) {
      this.swapIdx(idx, diag1Idx, curStamp);
      return;
    }

    const x2 = this.fastWrapX(x - dir);
    const diag2Idx = belowRow + x2;
    const d2 = this.cells[diag2Idx] as Material;
    if (d2 === Material.EMPTY || d2 === Material.WATER || d2 === Material.STEAM || d2 === Material.FIRE) {
      this.swapIdx(idx, diag2Idx, curStamp);
    }
  }

  private updateWater(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;

    // React with neighboring LAVA or FIRE first
    if (this.checkWaterReactions(x, y, idx, curStamp)) return;

    const belowRow = (y + 1) * w;
    const belowIdx = belowRow + x;
    const below = this.cells[belowIdx] as Material;

    if (below === Material.EMPTY || below === Material.STEAM) {
      this.swapIdx(idx, belowIdx, curStamp);
      return;
    }

    const dir = ((this.simTick + x * 3 + y) & 1) === 0 ? -1 : 1;
    const x1 = this.fastWrapX(x + dir);
    const diag1Idx = belowRow + x1;
    const d1 = this.cells[diag1Idx] as Material;
    if (d1 === Material.EMPTY || d1 === Material.STEAM) {
      this.swapIdx(idx, diag1Idx, curStamp);
      return;
    }

    const x2 = this.fastWrapX(x - dir);
    const diag2Idx = belowRow + x2;
    const d2 = this.cells[diag2Idx] as Material;
    if (d2 === Material.EMPTY || d2 === Material.STEAM) {
      this.swapIdx(idx, diag2Idx, curStamp);
      return;
    }

    // Horizontal dispersion (up to 4 pixels for lively liquid leveling)
    const row = y * w;
    for (let step = 1; step <= 4; step++) {
      const sx = this.fastWrapX(x + dir * step);
      const sIdx = row + sx;
      const sm = this.cells[sIdx] as Material;
      if (sm === Material.EMPTY || sm === Material.STEAM) {
        this.swapIdx(idx, sIdx, curStamp);
        return;
      }
      if (sm !== Material.WATER) break;
    }

    for (let step = 1; step <= 4; step++) {
      const sx = this.fastWrapX(x - dir * step);
      const sIdx = row + sx;
      const sm = this.cells[sIdx] as Material;
      if (sm === Material.EMPTY || sm === Material.STEAM) {
        this.swapIdx(idx, sIdx, curStamp);
        return;
      }
      if (sm !== Material.WATER) break;
    }
  }

  private reactWaterWithNeighbor(nIdx: number, idx: number, x: number, curStamp: number): boolean {
    const nm = this.cells[nIdx] as Material;
    if (nm === Material.LAVA) {
      this.cells[nIdx] = Material.BASALT;
      this.life[nIdx] = 0;
      this.stamp[nIdx] = curStamp;

      this.cells[idx] = Material.STEAM;
      this.life[idx] = 65 + ((x + this.simTick) & 31);
      this.stamp[idx] = curStamp;
      return true;
    }
    if (nm === Material.FIRE) {
      this.cells[nIdx] = Material.STEAM;
      this.life[nIdx] = 40;
      this.stamp[nIdx] = curStamp;
    }
    return false;
  }

  private checkWaterReactions(x: number, y: number, idx: number, curStamp: number): boolean {
    const w = this.width;
    const row = y * w;
    if (this.reactWaterWithNeighbor(row + this.fastWrapX(x - 1), idx, x, curStamp)) return true;
    if (this.reactWaterWithNeighbor(row + this.fastWrapX(x + 1), idx, x, curStamp)) return true;
    if (this.reactWaterWithNeighbor((y + 1) * w + x, idx, x, curStamp)) return true;
    if (y > 0 && this.reactWaterWithNeighbor((y - 1) * w + x, idx, x, curStamp)) return true;
    return false;
  }

  private reactLavaWithNeighbor(nIdx: number, idx: number, curStamp: number): boolean {
    const nm = this.cells[nIdx] as Material;
    if (nm === Material.WATER) {
      this.cells[idx] = Material.BASALT;
      this.life[idx] = 0;
      this.stamp[idx] = curStamp;
      this.cells[nIdx] = Material.STEAM;
      this.life[nIdx] = 75;
      this.stamp[nIdx] = curStamp;
      return true;
    }
    if (nm === Material.THIN_ICE) {
      this.cells[nIdx] = Material.WATER;
      this.life[nIdx] = 0;
      this.stamp[nIdx] = curStamp;
    }
    return false;
  }

  private updateLava(x: number, y: number, idx: number, curStamp: number): void {
    const w = this.width;
    const row = y * w;

    // Phase transitions with adjacent WATER or THIN_ICE (unrolled, zero GC allocations)
    if (this.reactLavaWithNeighbor(row + this.fastWrapX(x - 1), idx, curStamp)) return;
    if (this.reactLavaWithNeighbor(row + this.fastWrapX(x + 1), idx, curStamp)) return;
    if (this.reactLavaWithNeighbor((y + 1) * w + x, idx, curStamp)) return;
    if (y > 0 && this.reactLavaWithNeighbor((y - 1) * w + x, idx, curStamp)) return;

    // Occasional glowing lava ember rising into open air
    if (y > 0 && ((this.simTick + x * 17 + y * 13) & 127) === 0) {
      const aboveIdx = (y - 1) * w + x;
      if (this.cells[aboveIdx] === Material.EMPTY) {
        this.cells[aboveIdx] = Material.FIRE;
        this.life[aboveIdx] = 16;
        this.stamp[aboveIdx] = curStamp;
      }
    }

    // Viscous movement: only move on half of ticks
    if (((this.simTick + x) & 1) !== 0) return;

    const belowRow = (y + 1) * w;
    const belowIdx = belowRow + x;
    if (this.cells[belowIdx] === Material.EMPTY) {
      this.swapIdx(idx, belowIdx, curStamp);
      return;
    }

    const dir = ((this.simTick + x + y) & 1) === 0 ? -1 : 1;
    const d1 = belowRow + this.fastWrapX(x + dir);
    if (this.cells[d1] === Material.EMPTY) {
      this.swapIdx(idx, d1, curStamp);
      return;
    }

    const side = y * w + this.fastWrapX(x + dir);
    if (this.cells[side] === Material.EMPTY) {
      this.swapIdx(idx, side, curStamp);
    }
  }

  private updateSteam(x: number, y: number, idx: number, curStamp: number): void {
    const life = this.life[idx];
    if (life <= 1 || y <= 1) {
      this.cells[idx] = Material.EMPTY;
      this.life[idx] = 0;
      return;
    }
    this.life[idx] = life - 1;

    const w = this.width;
    const upRow = (y - 1) * w;
    const hash = ((this.simTick * 73 ^ x * 193 ^ y * 83 ^ life * 37) >>> 0) % 3;
    const drift = hash - 1; // -1, 0, 1
    const tx = this.fastWrapX(x + drift);
    const targetIdx = upRow + tx;

    if (this.cells[targetIdx] === Material.EMPTY) {
      this.swapIdx(idx, targetIdx, curStamp);
    } else if (this.cells[upRow + x] === Material.EMPTY) {
      this.swapIdx(idx, upRow + x, curStamp);
    } else {
      const sideIdx = y * w + this.fastWrapX(x + (drift || 1));
      if (this.cells[sideIdx] === Material.EMPTY) {
        this.swapIdx(idx, sideIdx, curStamp);
      }
    }
  }

  private updateFire(x: number, y: number, idx: number, curStamp: number): void {
    const life = this.life[idx];
    if (life <= 1 || y <= 1) {
      this.cells[idx] = Material.EMPTY;
      this.life[idx] = 0;
      return;
    }
    this.life[idx] = life - 1;

    const w = this.width;
    const hash = ((this.simTick * 59 ^ x * 131 ^ y * 97 ^ life * 41) >>> 0) % 3;
    const drift = hash - 1;
    const upIdx = (y - 1) * w + this.fastWrapX(x + drift);
    if (this.cells[upIdx] === Material.EMPTY) {
      this.swapIdx(idx, upIdx, curStamp);
    }
  }

  /**
   * Direct Uint32Array pixel viewport blit with seamless horizontal wrap-around.
   */
  public renderViewport(
    buf32: Uint32Array,
    viewW: number,
    viewH: number,
    camX: number,
    camY: number,
    animTick: number,
    loopProgress: number,
    stars: StarDot[]
  ): void {
    const w = this.width;
    const h = this.height;

    // Sky shifts from deep cosmic navy -> warm amber -> crimson glow near supernova
    const danger = Math.max(0, (loopProgress - 0.65) / 0.35);
    const topR = 8 + danger * 58;
    const topG = 14 + danger * 10;
    const topB = 34 - danger * 14;

    const botR = 26 + danger * 115;
    const botG = 40 + danger * 24;
    const botB = 72 - danger * 36;

    // Precompute sky row colors into reusable buffer (zero per-frame allocation)
    if (!this.skyRowBuf || this.skyRowBuf.length !== viewH) {
      this.skyRowBuf = new Uint32Array(viewH);
    }
    const skyRow = this.skyRowBuf;
    for (let sy = 0; sy < viewH; sy++) {
      const t = sy / viewH;
      const r = (topR + (botR - topR) * t) | 0;
      const g = (topG + (botG - topG) * t) | 0;
      const b = (topB + (botB - topB) * t) | 0;
      skyRow[sy] = packABGR(r, g, b);
    }

    const baseCamX = Math.floor(camX);
    const baseCamY = Math.floor(camY);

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
        const bedrock = packABGR(26, 28, 38);
        buf32.fill(bedrock, rowOut, rowOut + viewW);
        continue;
      }

      const gridRow = wy * w;
      for (let sx = 0; sx < viewW; sx++) {
        let wx = (baseCamX + sx) % w;
        if (wx < 0) wx += w;
        const gIdx = gridRow + wx;
        const mat = this.cells[gIdx] as Material;

        if (mat === Material.EMPTY) {
          // Subtle underground cave wall backdrop below surface horizon
          if (wy > 158) {
            const depthShade = Math.min(18, (wy - 158) >> 1);
            buf32[rowOut + sx] = packABGR(
              22 - (depthShade >> 2),
              24 - (depthShade >> 2),
              36 - (depthShade >> 2)
            );
          } else {
            buf32[rowOut + sx] = skyColor;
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

    // Draw twinkling stars only on empty open sky pixels (with slow wrap parallax)
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const sx = ((Math.floor(s.x - baseCamX * 0.35) % viewW) + viewW) % viewW;
      const sy = Math.floor(s.y - baseCamY * 0.15);
      if (sy < 0 || sy >= viewH) continue;
      const wy = baseCamY + sy;
      if (wy >= 0 && wy < h) {
        let wx = (baseCamX + sx) % w;
        if (wx < 0) wx += w;
        if (this.cells[wy * w + wx] !== Material.EMPTY || wy > 156) continue;
      }
      const tw = 0.55 + 0.45 * Math.sin(animTick * s.twinkleSpeed + s.phase);
      const lum = Math.min(255, (s.brightness * tw) | 0);
      buf32[sy * viewW + sx] = packABGR(lum, lum, Math.min(255, lum + 20));
    }
  }
}
