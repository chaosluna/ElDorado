import { OxygenStatus } from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import { Material } from '../planet/materials';

export interface JetpackParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface AstronautInput {
  moveX: number;
  jumpPressed: boolean;
  jumpHeld: boolean;
  jetpackHeld: boolean;
  aimAngle: number;
}

export interface AstronautEnvironment {
  hasPlanetAtmo: boolean;
  hasSurfaceAtmo: boolean;
  nearOxygenVent: boolean;
  nearFuelSource: boolean;
  gravityScale: number;
}

export class Astronaut {
  public x: number;
  public y: number; // Bottom-center feet position
  public prevX: number;
  public prevY: number;
  public vx = 0;
  public vy = 0;
  public facing = 1; // 1 right, -1 left
  public grounded = false;
  public inWater = false;
  public inSteamUpdraft = false;
  public steamDensity = 0;
  public jetpacking = false;

  public readonly halfW = 3.5;
  public readonly height = 14;

  public oxygen = 100;
  public oxygenStatus: OxygenStatus = 'surface';
  public fuel = 100;
  public lavaExposure = 0;

  private coyoteTimer = 0;
  private walkAnim = 0;
  private particles: JetpackParticle[] = [];

  constructor(spawnX: number, spawnY: number) {
    this.x = spawnX;
    this.y = spawnY;
    this.prevX = spawnX;
    this.prevY = spawnY;
  }

  public syncPrev(): void {
    this.prevX = this.x;
    this.prevY = this.y;
  }

  public getInterpolatedPos(alpha: number, grid: CellularGrid): { x: number; y: number } {
    const dx = grid.shortestDeltaX(this.prevX, this.x);
    return {
      x: grid.wrapX(this.prevX + dx * alpha),
      y: this.prevY + (this.y - this.prevY) * alpha,
    };
  }

  public reset(spawnX: number, spawnY: number): void {
    this.x = spawnX;
    this.y = spawnY;
    this.prevX = spawnX;
    this.prevY = spawnY;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.grounded = false;
    this.inWater = false;
    this.inSteamUpdraft = false;
    this.steamDensity = 0;
    this.jetpacking = false;
    this.oxygen = 100;
    this.oxygenStatus = 'surface';
    this.fuel = 100;
    this.lavaExposure = 0;
    this.coyoteTimer = 0;
    this.particles = [];
  }

  public getShoulderPos(): { x: number; y: number } {
    return {
      x: this.x + this.facing * 2,
      y: this.y - 8,
    };
  }

  /**
   * Samples STEAM pixel density in the astronaut's torso/feet updraft window.
   */
  private sampleSteamDensity(grid: CellularGrid): number {
    const cx = Math.floor(this.x);
    const py = Math.floor(this.y);
    let count = 0;
    const yTop = Math.max(0, py - 16);
    const yBot = Math.min(grid.height - 1, py + 2);
    for (let y = yTop; y <= yBot; y++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (grid.get(cx + dx, y) === Material.STEAM) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Updates physics, jetpack, steam updraft lift, oxygen, and returns death reason if fatal hazard occurs.
   */
  public update(
    dt: number,
    grid: CellularGrid,
    input: AstronautInput,
    env: AstronautEnvironment
  ): string | null {
    this.prevX = this.x;
    this.prevY = this.y;
    // Check medium at head, torso & feet
    const headMat = grid.get(Math.floor(this.x), Math.floor(this.y - 12));
    const torsoMat = grid.get(Math.floor(this.x), Math.floor(this.y - 7));
    const feetMat = grid.get(Math.floor(this.x), Math.floor(this.y - 2));
    this.inWater = torsoMat === Material.WATER || feetMat === Material.WATER;
    const submerged = headMat === Material.WATER || torsoMat === Material.WATER;

    // Lava hazard check
    if (torsoMat === Material.LAVA || feetMat === Material.LAVA) {
      this.lavaExposure += dt;
      if (this.lavaExposure > 0.45) {
        return '坠入熔岩 — 记忆紧急回溯';
      }
    } else {
      this.lavaExposure = Math.max(0, this.lavaExposure - dt * 2);
    }

    // Anti-burial nudge if falling sand accumulates on top of the astronaut
    if (grid.isSolid(this.x, this.y - 2) && !grid.isSolid(this.x, this.y - this.height - 2)) {
      this.y -= 1;
    }

    // Facing follows movement or aim
    if (Math.abs(input.moveX) > 0.15) {
      this.facing = input.moveX > 0 ? 1 : -1;
    } else if (Math.cos(input.aimAngle) !== 0) {
      this.facing = Math.cos(input.aimAngle) >= 0 ? 1 : -1;
    }

    // Horizontal acceleration & crisp control
    const maxWalkSpeed = this.inWater ? 34 : 52;
    const accel = this.grounded ? 420 : 250;
    const targetVx = input.moveX * maxWalkSpeed;

    if (Math.abs(input.moveX) > 0.08) {
      if (this.vx < targetVx) {
        this.vx = Math.min(targetVx, this.vx + accel * dt);
      } else {
        this.vx = Math.max(targetVx, this.vx - accel * dt);
      }
      if (this.grounded) {
        this.walkAnim += dt * 11 * Math.abs(input.moveX);
      }
    } else {
      const friction = this.grounded ? 460 : 95;
      if (Math.abs(this.vx) <= friction * dt) {
        this.vx = 0;
      } else {
        this.vx -= Math.sign(this.vx) * friction * dt;
      }
    }

    // Coyote time for responsive jumping
    if (this.grounded) {
      this.coyoteTimer = 0.1;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    // Jump impulse
    if (input.jumpPressed && (this.coyoteTimer > 0 || this.inWater)) {
      this.vy = this.inWater ? -62 : -78;
      this.grounded = false;
      this.coyoteTimer = 0;
    }

    // Gravity scaled by planet
    const gScale = env.gravityScale || 1;
    const gravity = (this.inWater ? 115 : 235) * gScale;

    // Steam Updraft detection (zero fuel cost!)
    this.steamDensity = this.sampleSteamDensity(grid);
    this.inSteamUpdraft = this.steamDensity >= 8;

    // Jetpack thrust (calibrated so a full 100-fuel tank climbs ~40-44px vertically on Homeworld)
    const wantsJet =
      input.jetpackHeld && (!this.grounded || input.moveX === 0 || this.vy < -10 || this.fuel > 12);
    this.jetpacking = false;

    if (wantsJet && this.fuel > 0.5) {
      if (this.grounded) {
        this.vy = -44;
        this.grounded = false;
      }
      this.jetpacking = true;
      const jetAccel = (this.inWater ? 230 : 290) * gScale;
      if (this.vy > -50) {
        this.vy = Math.max(-50, this.vy - jetAccel * dt);
      }
      this.fuel = Math.max(0, this.fuel - 122 * dt);

      // Spawn jetpack flame particles
      if (Math.random() < 0.85) {
        const packX = grid.wrapX(this.x - this.facing * 4);
        this.particles.push({
          x: packX + (Math.random() - 0.5) * 2,
          y: this.y - 5,
          vx: this.vx * 0.25 + (Math.random() - 0.5) * 18,
          vy: 38 + Math.random() * 28,
          life: 0.22 + Math.random() * 0.14,
          maxLife: 0.36,
          color: Math.random() < 0.45 ? '#fff3a8' : '#ff8c3a',
        });
      }
    } else if (this.grounded || env.nearFuelSource || env.nearOxygenVent) {
      const recharge = env.nearFuelSource ? 68 : env.nearOxygenVent ? 56 : 32;
      this.fuel = Math.min(100, this.fuel + recharge * dt);
    }

    // Apply gravity
    this.vy = Math.min(this.inWater ? 55 : 155, this.vy + gravity * dt);

    // Apply Steam Updraft lift (smooth upward acceleration up to vy = -74 px/s, zero fuel drain!)
    if (this.inSteamUpdraft) {
      const liftFactor = Math.min(1, Math.max(0.25, (this.steamDensity - 6) / 18));
      const updraftAccel = gravity + 125 * liftFactor; // reaches ~360 px/s^2 at full density
      if (this.vy > -74) {
        this.vy = Math.max(-74, this.vy - updraftAccel * dt);
      }
      this.grounded = false;

      // Rising white airflow streak particles around boots & visor
      if (Math.random() < 0.72) {
        this.particles.push({
          x: grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          y: this.y - 2 - Math.random() * 6,
          vx: (Math.random() - 0.5) * 10,
          vy: -48 - Math.random() * 34,
          life: 0.22 + Math.random() * 0.16,
          maxLife: 0.38,
          color: Math.random() < 0.5 ? '#e8ffff' : '#a8eeff',
        });
      }
    }

    // Move horizontally with pixel micro-stepping and auto step-up over 1..4px bumps
    this.moveHorizontal(this.vx * dt, grid);

    // Move vertically with pixel micro-stepping
    this.moveVertical(this.vy * dt, grid);

    // Oxygen management across atmospheric & airless planets
    if (submerged && !env.nearOxygenVent) {
      this.oxygenStatus = 'water';
      this.oxygen = Math.max(0, this.oxygen - 3.2 * dt);
      if (this.oxygen <= 0) {
        return '水下屏息氧气耗尽 — 记忆回溯至篝火';
      }
    } else if (env.nearOxygenVent) {
      this.oxygenStatus = 'vent';
      this.oxygen = Math.min(100, this.oxygen + 38 * dt);
    } else if (env.hasPlanetAtmo && env.hasSurfaceAtmo) {
      this.oxygenStatus = 'surface';
      this.oxygen = Math.min(100, this.oxygen + 36 * dt);
    } else if (!env.hasPlanetAtmo) {
      this.oxygenStatus = 'vacuum';
      this.oxygen = Math.max(0, this.oxygen - 1.1 * dt);
      if (this.oxygen <= 0) {
        return '外星无氧环境氧气耗尽 — 记忆回溯至篝火';
      }
    } else {
      this.oxygenStatus = 'underground';
      this.oxygen = Math.max(0, this.oxygen - 1.1 * dt);
      if (this.oxygen <= 0) {
        return '地下洞穴氧气耗尽 — 记忆回溯至篝火';
      }
    }

    // Update exhaust & updraft wind particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x = grid.wrapX(p.x + p.vx * dt);
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      }
    }

    return null;
  }

  public isOverlappingSolid(grid: CellularGrid): boolean {
    return this.overlapsSolid(grid, this.x, this.y);
  }

  /**
   * Ensures the astronaut is not embedded in solid pixels or lava after a time-slice fast-forward.
   */
  public ensureSafePosition(grid: CellularGrid, fallbackX: number, fallbackY: number): boolean {
    const blocked = (cx: number, by: number): boolean =>
      this.overlapsSolid(grid, cx, by) ||
      grid.get(Math.floor(cx), Math.floor(by - 2)) === Material.LAVA ||
      grid.get(Math.floor(cx), Math.floor(by - 7)) === Material.LAVA;

    if (!blocked(this.x, this.y)) return true;

    const tryRise = (cx: number, baseY: number): boolean => {
      for (let up = 0; up <= 18; up++) {
        const ny = baseY - up;
        if (ny >= this.height + 2 && !blocked(cx, ny)) {
          this.x = cx;
          this.y = ny;
          this.prevX = cx;
          this.prevY = ny;
          this.vx = 0;
          this.vy = 0;
          return true;
        }
      }
      return false;
    };

    if (tryRise(this.x, this.y)) return true;
    for (let step = 0; step <= 10; step += 2) {
      if (tryRise(grid.wrapX(fallbackX + step), fallbackY)) return true;
      if (step > 0 && tryRise(grid.wrapX(fallbackX - step), fallbackY)) return true;
    }

    // Final safety net: clear loose SAND only at safe anchor
    const sx = Math.round(grid.wrapX(fallbackX));
    const sy = Math.round(fallbackY);
    for (let py = Math.max(2, sy - this.height - 1); py < sy; py++) {
      for (let px = sx - 4; px <= sx + 4; px++) {
        if (grid.get(px, py) === Material.SAND) grid.set(px, py, Material.EMPTY);
      }
    }
    this.x = grid.wrapX(fallbackX);
    this.y = fallbackY;
    this.prevX = this.x;
    this.prevY = this.y;
    this.vx = 0;
    this.vy = 0;
    return !this.overlapsSolid(grid, this.x, this.y);
  }

  private overlapsSolid(grid: CellularGrid, cx: number, bottomY: number): boolean {
    const left = Math.floor(cx - this.halfW);
    const right = Math.floor(cx + this.halfW - 0.01);
    const top = Math.floor(bottomY - this.height);
    const bottom = Math.floor(bottomY - 0.001);

    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        if (grid.isSolid(px, py)) {
          return true;
        }
      }
    }
    return false;
  }

  private moveHorizontal(dx: number, grid: CellularGrid): void {
    const steps = Math.ceil(Math.abs(dx));
    if (steps === 0) return;
    const stepSize = dx / steps;

    for (let i = 0; i < steps; i++) {
      const nextX = grid.wrapX(this.x + stepSize);
      if (!this.overlapsSolid(grid, nextX, this.y)) {
        this.x = nextX;
      } else {
        // Attempt smooth auto step-up (1..4px) over sand dunes and stairs
        let stepped = false;
        for (let up = 1; up <= 4; up++) {
          if (!this.overlapsSolid(grid, nextX, this.y - up)) {
            this.x = nextX;
            this.y -= up;
            stepped = true;
            break;
          }
        }
        if (!stepped) {
          this.vx = 0;
          break;
        }
      }
    }
  }

  private moveVertical(dy: number, grid: CellularGrid): void {
    const steps = Math.ceil(Math.abs(dy));
    if (steps === 0) {
      this.grounded = this.overlapsSolid(grid, this.x, this.y + 0.05);
      return;
    }

    const stepSize = dy / steps;
    this.grounded = false;

    for (let i = 0; i < steps; i++) {
      const nextY = this.y + stepSize;
      if (nextY < this.height + 2) {
        this.y = this.height + 2;
        this.vy = Math.max(0, this.vy);
        break;
      }
      if (!this.overlapsSolid(grid, this.x, nextY)) {
        this.y = nextY;
      } else {
        if (stepSize > 0) {
          const snappedY = Math.floor(nextY);
          if (snappedY >= this.y && !this.overlapsSolid(grid, this.x, snappedY)) {
            this.y = snappedY;
          }
          this.grounded = true;
        }
        this.vy = 0;
        break;
      }
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    worldToScreen: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean },
    aimAngle: number,
    renderX = this.x,
    renderY = this.y
  ): void {
    // Draw jetpack & steam updraft wind particles (continuous sub-pixel space)
    for (const p of this.particles) {
      const sp = worldToScreen(p.x, p.y);
      if (!sp.visible) continue;
      ctx.fillStyle = p.color;
      const isUpdraft = p.vy < 0;
      if (isUpdraft) {
        ctx.fillRect(sp.sx, sp.sy, 1, 3);
      } else {
        const sz = p.life > 0.14 ? 2 : 1;
        ctx.fillRect(sp.sx, sp.sy, sz, sz);
      }
    }

    const pos = worldToScreen(renderX, renderY);
    if (!pos.visible) return;
    const px = pos.sx;
    const py = pos.sy;

    // Subtle upward airflow chevrons around astronaut when lifted by steam
    if (this.inSteamUpdraft) {
      ctx.fillStyle = 'rgba(204, 250, 255, 0.72)';
      ctx.fillRect(px - 6, py - 9, 1, 4);
      ctx.fillRect(px + 6, py - 11, 1, 4);
    }

    // Backpack (opposite facing direction)
    const packOffset = this.facing > 0 ? -5 : 2;
    ctx.fillStyle = '#536882';
    ctx.fillRect(px + packOffset, py - 10, 3, 6);
    ctx.fillStyle = this.jetpacking ? '#ffd05c' : '#859ab5';
    ctx.fillRect(px + packOffset + 1, py - 5, 1, 2);

    // Animated legs
    const stride = this.grounded && Math.abs(this.vx) > 4 ? Math.round(Math.sin(this.walkAnim) * 1.5) : 0;
    ctx.fillStyle = '#3c4c63';
    ctx.fillRect(px - 2 + stride, py - 4, 2, 4);
    ctx.fillRect(px + 1 - stride, py - 4, 2, 4);

    // Torso spacesuit (iconic warm orange-white Hearthian explorer suit)
    ctx.fillStyle = '#e5eef7';
    ctx.fillRect(px - 3, py - 10, 6, 6);
    ctx.fillStyle = '#d97236';
    ctx.fillRect(px - 3, py - 8, 6, 3);

    // Helmet & reflective cyan visor
    ctx.fillStyle = '#f2f7fc';
    ctx.fillRect(px - 3, py - 15, 6, 5);
    ctx.fillStyle = '#4de2f2';
    const visorX = this.facing > 0 ? px : px - 3;
    ctx.fillRect(visorX, py - 14, 3, 2);
    ctx.fillStyle = '#b9fbff';
    ctx.fillRect(visorX + (this.facing > 0 ? 1 : 0), py - 14, 1, 1);

    // Articulated Sampling Gun held at shoulder along aimAngle
    const sx = px + this.facing * 2;
    const sy = py - 8;
    const gx = sx + Math.cos(aimAngle) * 5;
    const gy = sy + Math.sin(aimAngle) * 5;

    ctx.strokeStyle = '#9db4cc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(gx, gy);
    ctx.stroke();

    // Glowing nozzle tip
    ctx.fillStyle = '#5ee6e6';
    ctx.fillRect(gx - 1, gy - 1, 2, 2);
  }
}
