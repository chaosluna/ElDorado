import {
  CORE_OVERCHARGE_SECONDS,
  OxygenStatus,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import { Material } from '../planet/materials';
import { AntigravityZone } from '../planet/planetTypes';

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
  antigravityZone?: AntigravityZone | null;
  upgradeMask?: number;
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
  public inAntigravity = false;
  public inCoreBoost = false;
  public coreBoostTimer = 0;
  public coreOverchargeTimer = 0;
  public inThermalCharge = false;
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
  private overchargeAnim = 0;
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
    this.inAntigravity = false;
    this.inCoreBoost = false;
    this.coreBoostTimer = 0;
    this.coreOverchargeTimer = 0;
    this.inThermalCharge = false;
    this.steamDensity = 0;
    this.jetpacking = false;
    this.oxygen = 100;
    this.oxygenStatus = 'surface';
    this.fuel = 100;
    this.lavaExposure = 0;
    this.coyoteTimer = 0;
    this.overchargeAnim = 0;
    this.particles = [];
  }

  public get isCoreOvercharged(): boolean {
    return this.coreOverchargeTimer > 0;
  }

  public triggerCoreOvercharge(duration = CORE_OVERCHARGE_SECONDS): void {
    this.coreOverchargeTimer = Math.max(this.coreOverchargeTimer, Math.max(0, duration));
  }

  public clearCoreOvercharge(): void {
    this.coreOverchargeTimer = 0;
    this.overchargeAnim = 0;
  }

  public startCoreTransitBoost(duration = 1.4, launchVy = -78): void {
    this.vy = launchVy;
    this.vx *= 0.35;
    this.grounded = false;
    this.coyoteTimer = 0;
    this.coreBoostTimer = Math.max(0, duration);
    this.inCoreBoost = this.coreBoostTimer > 0;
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
   * Zero-GC sparse thermal probe (LAVA / FIRE / STEAM) for airborne Thermal Coil recharge.
   */
  private isNearThermalPixel(grid: CellularGrid): boolean {
    const cx = Math.floor(this.x);
    const py = Math.floor(this.y - 6);
    const yTop = Math.max(0, py - 18);
    const yBot = Math.min(grid.height - 1, py + 22);
    for (let y = yTop; y <= yBot; y += 3) {
      for (let dx = -24; dx <= 24; dx += 3) {
        const m = grid.get(cx + dx, y);
        if (m === Material.LAVA || m === Material.FIRE || m === Material.STEAM) {
          return true;
        }
      }
    }
    return false;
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
    const upMask = env.upgradeMask ?? 0;
    const hasThruster = (upMask & UPGRADE_BIT_THRUSTER) !== 0;
    const hasThermal = (upMask & UPGRADE_BIT_THERMAL) !== 0;
    if (this.coreOverchargeTimer > 0) {
      this.coreOverchargeTimer = Math.max(0, this.coreOverchargeTimer - dt);
      this.overchargeAnim += dt;
    }
    const overcharged = this.coreOverchargeTimer > 0;
    const wasGrounded = this.grounded;
    // Check medium at head, torso & feet (distinguish deep immersion from shallow puddles)
    const headMat = grid.get(Math.floor(this.x), Math.floor(this.y - 12));
    const torsoMat = grid.get(Math.floor(this.x), Math.floor(this.y - 7));
    const feetMat = grid.get(Math.floor(this.x), Math.floor(this.y - 2));
    const deepWater = headMat === Material.WATER || torsoMat === Material.WATER;
    const shallowWater = !deepWater && feetMat === Material.WATER;
    this.inWater = deepWater;
    const submerged = deepWater;

    // Lava hazard check
    if (torsoMat === Material.LAVA || feetMat === Material.LAVA) {
      this.lavaExposure += dt;
      if (this.lavaExposure > 0.45) {
        return '坠入熔岩 — 记忆紧急回溯';
      }
    } else {
      this.lavaExposure = Math.max(0, this.lavaExposure - dt * 2);
    }

    // Robust anti-burial & multi-direction de-overlap (prevents sand burial or 1px corner softlocks)
    this.resolveEmbeddedOverlap(grid, input.moveX);

    // Facing follows movement or aim
    if (Math.abs(input.moveX) > 0.15) {
      this.facing = input.moveX > 0 ? 1 : -1;
    } else if (Math.cos(input.aimAngle) !== 0) {
      this.facing = Math.cos(input.aimAngle) >= 0 ? 1 : -1;
    }

    // Horizontal acceleration & crisp control (2-3 frame ground takeoff, decisive turnaround & stop)
    const speedMult = hasThruster ? 1.18 : 1;
    const accelMult = hasThruster ? 1.35 : 1;
    const maxWalkSpeed = (deepWater ? 38 : shallowWater ? 46 : 52) * speedMult;
    const jetHorizontalBoost = !this.grounded && input.jetpackHeld && this.fuel > 0.5;
    const targetVx = input.moveX * maxWalkSpeed;

    if (Math.abs(input.moveX) > 0.08) {
      const reversing = this.vx * targetVx < -1;
      const accel =
        (this.grounded
          ? reversing
            ? 1680
            : 1180
          : jetHorizontalBoost
            ? reversing
              ? 860
              : 620
            : reversing
              ? 680
              : 460) * accelMult;
      if (this.vx < targetVx) {
        this.vx = Math.min(targetVx, this.vx + accel * dt);
      } else {
        this.vx = Math.max(targetVx, this.vx - accel * dt);
      }
      if (this.grounded) {
        this.walkAnim += dt * 11 * Math.abs(input.moveX);
      }
    } else {
      const friction = this.grounded ? 1150 : 175;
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

    // Effective gravity scaled by planet surface g0 and shell-theorem depth attenuation
    const gScale = Math.max(0.06, env.gravityScale || 1);
    const gravity = (deepWater ? 115 : 235) * gScale;

    // Jump impulse calibrated across 0.35G..1.38G (1.00G = -78 exact; 0.35G stays safely under 100px steam chimney)
    if (input.jumpPressed && (this.coyoteTimer > 0 || deepWater)) {
      const airJumpMag =
        gScale >= 1
          ? 78 + Math.min(4, (gScale - 1) * 5.5)
          : 46 + 32 * Math.pow(Math.max(0.1, gScale), 0.75);
      this.vy = deepWater ? -68 : shallowWater ? -(airJumpMag - 2) : -airJumpMag;
      this.grounded = false;
      this.coyoteTimer = 0;
    }

    // Steam Updraft detection (zero fuel cost!)
    this.steamDensity = this.sampleSteamDensity(grid);
    this.inSteamUpdraft = this.steamDensity >= 8;

    // Jetpack safety envelope across 0.35G..1.38G:
    // - Snappy fall-braking when vy > 0 (gravity + 540 + 3.5*vy) & instant upward thrust (gravity + 260)
    // - Fuel drain calibrated so full-tank climb stays strictly within v0.6 anti-cheese envelope:
    //   1.38G ~25px pure / ~33px jump+jet (>16px stairs, <46px cliff); 1.00G ~38px / ~46px (<48px niche);
    //   0.62G ~43px / ~50px; 0.35G ~52px / ~57px (<<100px steam chimney)
    const wantsJet =
      input.jetpackHeld && (!this.grounded || input.moveX === 0 || this.vy < -10 || this.fuel > 3);
    this.jetpacking = false;

    if (wantsJet && this.fuel > 0.5) {
      const liftMult = (hasThruster ? 1.28 : 1) * (overcharged ? 1.25 : 1);
      const drainMult = overcharged ? 0.65 : 1;
      const baseMaxUpVy =
        gScale >= 1
          ? Math.max(38, 49 - (gScale - 1) * 24)
          : 49 + Math.min(6, (1 - gScale) * 9.2);
      const jetMaxUpVy = Math.min(92, baseMaxUpVy * liftMult);
      const jetFuelDrain =
        (gScale >= 1
          ? 135 + (gScale - 1) * 28
          : 135 + Math.min(20, (1 - gScale) * 28)) * drainMult;

      if (this.grounded) {
        this.vy = -Math.min(44 * Math.min(1.45, liftMult), jetMaxUpVy - 3);
        this.grounded = false;
      }
      this.jetpacking = true;
      const netJetAccel =
        this.vy > 0
          ? (deepWater ? 320 : 540 + this.vy * 3.5) * liftMult
          : (deepWater ? 185 : 260) * liftMult;
      const jetAccel = gravity + netJetAccel;
      if (this.vy > -jetMaxUpVy) {
        this.vy = Math.max(-jetMaxUpVy, this.vy - jetAccel * dt);
      }
      this.fuel = Math.max(0, this.fuel - jetFuelDrain * dt);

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
          color: overcharged
            ? Math.random() < 0.5
              ? '#e2a8ff'
              : '#ffe680'
            : Math.random() < 0.45
              ? '#fff3a8'
              : '#ff8c3a',
        });
      }
    }

    // Apply gravity (terminal fall speed scales smoothly with effective gravity)
    const maxFallVy = deepWater ? 55 : Math.min(185, 110 + 45 * gScale);
    this.vy = Math.min(maxFallVy, this.vy + gravity * dt);

    // Core Transit antipodal upward escort boost (1.4s gentle upward thrust, zero fuel cost!)
    if (this.coreBoostTimer > 0) {
      this.coreBoostTimer = Math.max(0, this.coreBoostTimer - dt);
      this.inCoreBoost = this.coreBoostTimer > 0;
      const fade = this.coreBoostTimer < 0.35 ? this.coreBoostTimer / 0.35 : 1;
      const escortAccel = gravity + 145 * fade;
      const targetUpVy = -78 * (0.45 + 0.55 * fade);
      if (this.vy > targetUpVy) {
        this.vy = Math.max(targetUpVy, this.vy - escortAccel * dt);
      }
      this.grounded = false;

      if (Math.random() < 0.7) {
        this.particles.push({
          x: grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          y: this.y - 2 - Math.random() * 7,
          vx: (Math.random() - 0.5) * 10,
          vy: -44 - Math.random() * 32,
          life: 0.22 + Math.random() * 0.16,
          maxLife: 0.38,
          color: Math.random() < 0.5 ? '#ffe7a3' : '#9cf8ff',
        });
      }
    } else {
      this.inCoreBoost = false;
    }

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

    // Apply Singularity Antigravity Zone buoyancy (zero fuel cost, reuses steam updraft lift curve!)
    const ag = env.antigravityZone ?? null;
    this.inAntigravity = ag !== null;
    if (ag) {
      if (this.vy > 0) {
        this.vy *= Math.exp(-2.4 * dt);
      }
      if (this.vy > ag.maxUpVy) {
        this.vy = Math.max(ag.maxUpVy, this.vy + ag.accelY * dt);
      }
      this.grounded = false;

      if (Math.random() < 0.65) {
        this.particles.push({
          x: grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          y: this.y - 2 - Math.random() * 8,
          vx: (Math.random() - 0.5) * 8,
          vy: -40 - Math.random() * 28,
          life: 0.24 + Math.random() * 0.16,
          maxLife: 0.4,
          color: Math.random() < 0.45 ? '#ffd98a' : '#c898ff',
        });
      }
    }

    // Move horizontally with pixel micro-stepping and auto step-up over 1..4px bumps
    this.moveHorizontal(this.vx * dt, grid);

    // Move vertically with pixel micro-stepping (and subtle ceiling-lip corner slide)
    this.moveVertical(this.vy * dt, grid, input.moveX);

    // Zero-delay fuel recharge starting on the exact touchdown frame (+ Thermal Coil instant kick & airborne heat harvest)
    if (hasThermal && !wasGrounded && this.grounded && !this.jetpacking) {
      this.fuel = Math.min(100, this.fuel + 18);
    }
    const nearThermal =
      hasThermal &&
      (env.nearFuelSource ||
        env.nearOxygenVent ||
        this.inSteamUpdraft ||
        (!this.grounded && this.fuel < 100 && this.isNearThermalPixel(grid)));
    this.inThermalCharge = nearThermal && !this.grounded && this.fuel < 100;

    if (!this.jetpacking && (this.grounded || env.nearFuelSource || env.nearOxygenVent || nearThermal)) {
      const baseRecharge = env.nearFuelSource
        ? 96
        : env.nearOxygenVent
          ? 78
          : nearThermal && !this.grounded
            ? 76
            : 56;
      const recharge = hasThermal ? baseRecharge * 1.85 : baseRecharge;
      this.fuel = Math.min(100, this.fuel + recharge * dt);
    } else if (this.jetpacking && nearThermal) {
      // Gentle airborne thermal recovery near lava/steam/campfire/vents while thrusting
      this.fuel = Math.min(100, this.fuel + 36 * dt);
    }

    // Oxygen management across atmospheric & airless planets (-25% drain with Thermal Coil)
    const o2DrainMult = hasThermal ? 0.75 : 1;
    if (submerged && !env.nearOxygenVent) {
      this.oxygenStatus = 'water';
      this.oxygen = Math.max(0, this.oxygen - 3.2 * o2DrainMult * dt);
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
      this.oxygen = Math.max(0, this.oxygen - 1.1 * o2DrainMult * dt);
      if (this.oxygen <= 0) {
        return '外星无氧环境氧气耗尽 — 记忆回溯至篝火';
      }
    } else {
      this.oxygenStatus = 'underground';
      this.oxygen = Math.max(0, this.oxygen - 1.1 * o2DrainMult * dt);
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

  private getHitboxBounds(
    cx: number,
    bottomY: number
  ): { left: number; right: number; top: number; bottom: number } {
    return {
      left: Math.floor(cx - this.halfW),
      right: Math.floor(cx + this.halfW - 0.01),
      top: Math.floor(bottomY - this.height),
      bottom: Math.floor(bottomY - 0.001),
    };
  }

  private overlapsSolid(grid: CellularGrid, cx: number, bottomY: number): boolean {
    const { left, right, top, bottom } = this.getHitboxBounds(cx, bottomY);

    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        if (grid.isSolid(px, py)) {
          return true;
        }
      }
    }
    return false;
  }

  private countSolidOverlaps(grid: CellularGrid, cx: number, bottomY: number): number {
    const { left, right, top, bottom } = this.getHitboxBounds(cx, bottomY);
    let count = 0;

    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        if (grid.isSolid(px, py)) {
          count++;
        }
      }
    }
    return count;
  }

  private isInsideBounds(
    px: number,
    py: number,
    box: { left: number; right: number; top: number; bottom: number }
  ): boolean {
    return px >= box.left && px <= box.right && py >= box.top && py <= box.bottom;
  }

  /**
   * Relocates a loose SAND grain out of the astronaut's hitbox to a nearby open cell (conserving sand where possible).
   */
  private relocateSandGrain(
    grid: CellularGrid,
    sx: number,
    sy: number,
    box: { left: number; right: number; top: number; bottom: number },
    preferDir: number
  ): void {
    const idx = grid.index(sx, sy);
    const cv = grid.colorVar[idx];
    grid.set(sx, sy, Material.EMPTY);

    const dir = preferDir < 0 ? -1 : 1;
    for (let r = 1; r <= 6; r++) {
      const candidates: Array<[number, number]> = [
        [sx + dir * r, sy - 1],
        [sx + dir * r, sy],
        [sx - dir * r, sy - 1],
        [sx - dir * r, sy],
        [sx, sy - r],
        [sx + dir * r, sy - r],
        [sx - dir * r, sy - r],
      ];
      for (const [cx, cy] of candidates) {
        if (cy < 1 || cy >= grid.height - 1) continue;
        if (this.isInsideBounds(cx, cy, box)) continue;
        const m = grid.get(cx, cy);
        if (m === Material.EMPTY || m === Material.STEAM || m === Material.FIRE) {
          grid.set(cx, cy, Material.SAND, cv);
          return;
        }
        if (m === Material.WATER) {
          grid.set(cx, cy, Material.SAND, cv);
          grid.set(sx, sy, Material.WATER);
          return;
        }
      }
    }
  }

  /**
   * Resolves any pre-existing solid overlap caused by falling/settling sand or 1px geometry corners.
   * Guarantees the astronaut is never immobilized by embedded sand or single-pixel snagging.
   */
  private resolveEmbeddedOverlap(grid: CellularGrid, moveX: number): void {
    if (!this.overlapsSolid(grid, this.x, this.y)) return;

    const box = this.getHitboxBounds(this.x, this.y);
    const sandCells: Array<[number, number]> = [];
    for (let py = box.top; py <= box.bottom; py++) {
      for (let px = box.left; px <= box.right; px++) {
        if (grid.get(px, py) === Material.SAND) {
          sandCells.push([px, py]);
        }
      }
    }

    // 1. If loose sand encroached into the hitbox, first try rising cleanly onto the sand surface
    if (sandCells.length > 0) {
      for (let up = 1; up <= 6; up++) {
        const ny = this.y - up;
        if (ny >= this.height + 2 && !this.overlapsSolid(grid, this.x, ny)) {
          this.y = ny;
          return;
        }
      }

      // If rising hits a ceiling or sand buried torso/sides, gently push the embedded sand grains out of the hitbox
      const preferDir = moveX !== 0 ? -Math.sign(moveX) : -this.facing;
      for (const [px, py] of sandCells) {
        if (grid.get(px, py) === Material.SAND) {
          this.relocateSandGrain(grid, px, py, box, preferDir);
        }
      }
      if (!this.overlapsSolid(grid, this.x, this.y)) {
        return;
      }
    }

    // 2. General multi-direction micro-unstick search for non-sand solid overlaps (increasing radius 1..6)
    const dir = moveX !== 0 ? Math.sign(moveX) : this.facing;
    for (let r = 1; r <= 6; r++) {
      const offsets: Array<[number, number]> = [
        [0, -r],
        [dir * r, -r],
        [-dir * r, -r],
        [dir * r, 0],
        [-dir * r, 0],
        [0, r],
        [dir * r, r],
        [-dir * r, r],
      ];
      for (const [ox, oy] of offsets) {
        const nx = grid.wrapX(this.x + ox);
        const ny = this.y + oy;
        if (ny < this.height + 2 || ny >= grid.height - 1) continue;
        if (this.overlapsSolid(grid, nx, ny)) continue;
        const feetM = grid.get(Math.floor(nx), Math.floor(ny - 2));
        const torsoM = grid.get(Math.floor(nx), Math.floor(ny - 7));
        if (feetM === Material.LAVA || torsoM === Material.LAVA) continue;
        this.x = nx;
        this.y = ny;
        return;
      }
    }
  }

  /**
   * When auto step-up is blocked by an overhead ceiling/platform and ONLY shallow ankle-height loose SAND (<= 4px)
   * obstructs the next horizontal step, brush those loose grains aside so the astronaut can wade through cleanly.
   * Tall sand barriers (e.g. blocked doorways > 4px) remain completely solid!
   */
  private tryDisplaceAnkleSand(
    grid: CellularGrid,
    nextX: number,
    bottomY: number,
    moveDir: number
  ): boolean {
    const box = this.getHitboxBounds(nextX, bottomY);
    const ankleTop = Math.floor(bottomY - 4);
    const sandCells: Array<[number, number]> = [];

    for (let py = box.top; py <= box.bottom; py++) {
      for (let px = box.left; px <= box.right; px++) {
        if (!grid.isSolid(px, py)) continue;
        if (grid.get(px, py) !== Material.SAND || py < ankleTop) {
          return false;
        }
        sandCells.push([px, py]);
      }
    }

    if (sandCells.length === 0) return false;

    for (const [px, py] of sandCells) {
      if (grid.get(px, py) === Material.SAND) {
        this.relocateSandGrain(grid, px, py, box, -moveDir);
      }
    }
    return !this.overlapsSolid(grid, nextX, bottomY);
  }

  private moveHorizontal(dx: number, grid: CellularGrid): void {
    const steps = Math.ceil(Math.abs(dx));
    if (steps === 0) return;
    const stepSize = dx / steps;
    const moveDir = Math.sign(dx);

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
        if (!stepped && this.tryDisplaceAnkleSand(grid, nextX, this.y, moveDir)) {
          this.x = nextX;
          this.vx *= 0.86;
          stepped = true;
        }
        if (!stepped) {
          // Emergency escape: if currently still overlapping solid, allow moving in a direction that strictly reduces overlap
          const curOverlap = this.countSolidOverlaps(grid, this.x, this.y);
          if (curOverlap > 0 && this.countSolidOverlaps(grid, nextX, this.y) < curOverlap) {
            this.x = nextX;
            continue;
          }
          this.vx = 0;
          break;
        }
      }
    }
  }

  private moveVertical(dy: number, grid: CellularGrid, moveX = 0): void {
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
        // When rising (jump/jetpack), gently slide past 1..2px ceiling lip snags
        if (stepSize < 0) {
          let nudged = false;
          const pref = moveX !== 0 ? Math.sign(moveX) : this.facing;
          for (const offset of [pref, -pref, pref * 2, -pref * 2]) {
            const candidateX = grid.wrapX(this.x + offset);
            if (!this.overlapsSolid(grid, candidateX, nextY)) {
              this.x = candidateX;
              this.y = nextY;
              nudged = true;
              break;
            }
          }
          if (nudged) continue;
        }

        // Emergency escape: if currently overlapping solid, allow moving in a direction that strictly reduces overlap
        const curOverlap = this.countSolidOverlaps(grid, this.x, this.y);
        if (curOverlap > 0 && this.countSolidOverlaps(grid, this.x, nextY) < curOverlap) {
          this.y = nextY;
          continue;
        }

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

    // Subtle upward airflow chevrons around astronaut when lifted by steam, antigravity, or core transit boost
    if (this.inSteamUpdraft || this.inAntigravity || this.inCoreBoost) {
      ctx.fillStyle = this.inCoreBoost
        ? 'rgba(255, 224, 138, 0.82)'
        : this.inAntigravity
          ? 'rgba(210, 168, 255, 0.78)'
          : 'rgba(204, 250, 255, 0.72)';
      ctx.fillRect(px - 6, py - 9, 1, 4);
      ctx.fillRect(px + 6, py - 11, 1, 4);
    }

    // Backpack (opposite facing direction)
    const packOffset = this.facing > 0 ? -5 : 2;
    ctx.fillStyle = '#536882';
    ctx.fillRect(px + packOffset, py - 10, 3, 6);
    ctx.fillStyle = this.jetpacking
      ? this.coreOverchargeTimer > 0
        ? '#e4adff'
        : '#ffd05c'
      : this.inThermalCharge
        ? '#ff9d3b'
        : '#859ab5';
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

    // Core Overcharge procedural violet-gold electric arc silhouette & orbiting sparks (zero per-frame GC)
    if (this.coreOverchargeTimer > 0) {
      const t = this.overchargeAnim;
      const urgent = this.coreOverchargeTimer <= 6;
      const blinkOn = !urgent || (((t * 14) | 0) & 1) === 0;
      if (blinkOn) {
        const phase = (t * 9) | 0;
        const rimColor = (phase & 1) === 0 ? 'rgba(218, 152, 255, 0.82)' : 'rgba(255, 224, 118, 0.84)';
        ctx.fillStyle = rimColor;
        // Crisp 1px crackling shoulder/helmet rim highlights
        ctx.fillRect(px - 4, py - 14 + (phase & 1), 1, 3);
        ctx.fillRect(px + 3, py - 13 - (phase & 1), 1, 3);
        ctx.fillRect(px - 2, py - 16, 4, 1);

        // 4 orbiting violet-gold electric arc sparks around torso center (py - 8)
        const cy = py - 8;
        for (let k = 0; k < 4; k++) {
          const ang = t * (3.6 + k * 0.45) + k * 1.5708;
          const rad = 6.2 + Math.sin(t * 7.5 + k * 2.1) * 1.6;
          const ax = px + Math.cos(ang) * rad;
          const ay = cy + Math.sin(ang) * (rad + 1.5);
          ctx.fillStyle = (k & 1) === 0 ? '#ffe480' : '#d89eff';
          ctx.fillRect(ax - 0.5, ay - 0.5, 1.5, 1.5);
          // Micro arc tick
          if (((phase + k) & 3) === 0) {
            ctx.fillStyle = '#a4f8ff';
            ctx.fillRect(ax + (k < 2 ? 1 : -1.5), ay - 1, 1, 1);
          }
        }
      }
    }
  }
}
