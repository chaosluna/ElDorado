import {
  CORE_OVERCHARGE_SECONDS,
  OxygenStatus,
  THERMAL_BOOST_SECONDS,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import { Material } from '../planet/materials';
import { AntigravityZone, PixelSensorRegion } from '../planet/planetTypes';
import { isInsideSensorZone, tryLiftSand } from '../planet/planetWorld';

const MAX_ASTRO_PARTICLES = 48;
const ASTRO_PARTICLE_COLORS = [
  '#fff3a8', // 0: jet bright
  '#ff8c3a', // 1: jet orange
  '#e2a8ff', // 2: overcharge violet
  '#ffe680', // 3: overcharge gold
  '#ffe7a3', // 4: core boost gold
  '#9cf8ff', // 5: core boost cyan
  '#e8ffff', // 6: steam bright
  '#a8eeff', // 7: steam cyan
  '#ffd98a', // 8: antigrav gold
  '#c898ff', // 9: antigrav violet
  '#ff9d3b', // 10: thermal boost amber
  '#ffe898', // 11: golden resonance dust
] as const;

const ASTRO_HALF_W = 3;
const ASTRO_HEIGHT = 13;
const JUMP_BUFFER_SEC = 0.1;

/**
 * Zero-GC jet exhaust thermal/kinetic interaction for Core Overcharge and Golden Core Resonance.
 * Whitelist-only: heats THIN_ICE below (+28/+14), puffs capped short STEAM over surface WATER (0 water loss, <5 ambient),
 * kicks 1 non-sensor surface SAND grain (mass-conserving), and melts overhead 3px THIN_ICE caps while rising overcharged.
 */
export function applyJetExhaustPhysics(
  grid: CellularGrid,
  packX: number,
  feetY: number,
  vy: number,
  overcharged: boolean,
  golden: boolean,
  tick: number,
  sensors?: readonly PixelSensorRegion[]
): number {
  if (!overcharged && !golden) return 0;
  let hits = 0;
  const bx = Math.floor(packX);
  const by = Math.floor(feetY);
  const h = grid.height;
  let didSteam = false;
  let didSand = false;

  for (let dy = 1; dy <= 8; dy++) {
    const py = by + dy;
    if (py < 1 || py >= h - 1) continue;
    for (let dx = -2; dx <= 2; dx++) {
      const px = grid.wrapX(bx + dx);
      const m = grid.get(px, py);
      if (m === Material.THIN_ICE) {
        grid.heatIce(px, py, overcharged ? 28 : 14);
        hits++;
      } else if (
        m === Material.WATER &&
        !didSteam &&
        tick % 6 === 0 &&
        py > 1 &&
        grid.get(px, py - 1) === Material.EMPTY &&
        sampleSteamAt(grid, bx, py) < 4
      ) {
        grid.set(px, py - 1, Material.STEAM, undefined, 28);
        didSteam = true;
        hits++;
      } else if (
        m === Material.SAND &&
        !didSand &&
        py > 1 &&
        grid.get(px, py - 1) === Material.EMPTY &&
        !isInsideSensorZone(grid, px, py, sensors)
      ) {
        const tx = grid.wrapX(px + (dx < 0 ? -1 : dx > 0 ? 1 : (tick + px) & 1 ? -1 : 1));
        if (tryLiftSand(grid, px, py, tx, py - 1, sensors)) {
          didSand = true;
          hits++;
        }
      }
    }
  }

  if (overcharged && vy < -10) {
    const headY = Math.floor(feetY - 14);
    for (let oy = 0; oy < 3; oy++) {
      const hy = headY - oy;
      if (hy < 1 || hy >= h - 1) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const px = grid.wrapX(bx + dx);
        if (grid.get(px, hy) === Material.THIN_ICE) {
          grid.heatIce(px, hy, 34);
          hits++;
        }
      }
    }
  }
  return hits;
}

function overlapsSolidAt(grid: CellularGrid, cx: number, bottomY: number): boolean {
  const left = Math.floor(cx - ASTRO_HALF_W);
  const right = Math.floor(cx + ASTRO_HALF_W - 0.01);
  const top = Math.floor(bottomY - ASTRO_HEIGHT);
  const bottom = Math.floor(bottomY - 0.001);
  for (let py = top; py <= bottom; py++) {
    for (let px = left; px <= right; px++) {
      if (grid.isSolid(px, py)) return true;
    }
  }
  return false;
}

function countSolidOverlapsAt(grid: CellularGrid, cx: number, bottomY: number): number {
  const left = Math.floor(cx - ASTRO_HALF_W);
  const right = Math.floor(cx + ASTRO_HALF_W - 0.01);
  const top = Math.floor(bottomY - ASTRO_HEIGHT);
  const bottom = Math.floor(bottomY - 0.001);
  let count = 0;
  for (let py = top; py <= bottom; py++) {
    for (let px = left; px <= right; px++) {
      if (grid.isSolid(px, py)) count++;
    }
  }
  return count;
}

function sampleSteamAt(grid: CellularGrid, ax: number, ay: number): number {
  const cx = Math.floor(ax);
  const py = Math.floor(ay);
  let count = 0;
  const yTop = Math.max(0, py - 16);
  const yBot = Math.min(grid.height - 1, py + 2);
  for (let y = yTop; y <= yBot; y++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (grid.get(cx + dx, y) === Material.STEAM) count++;
    }
  }
  return count;
}

function isNearThermalAt(grid: CellularGrid, ax: number, ay: number): boolean {
  const cx = Math.floor(ax);
  const py = Math.floor(ay - 6);
  const yTop = Math.max(0, py - 18);
  const yBot = Math.min(grid.height - 1, py + 22);
  for (let y = yTop; y <= yBot; y += 3) {
    for (let dx = -24; dx <= 24; dx += 3) {
      const m = grid.get(cx + dx, y);
      if (m === Material.LAVA || m === Material.FIRE || m === Material.STEAM) return true;
    }
  }
  return false;
}

function relocateSandGrainAt(
  grid: CellularGrid,
  sx: number,
  sy: number,
  left: number,
  right: number,
  top: number,
  bottom: number,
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
      if (cx >= left && cx <= right && cy >= top && cy <= bottom) continue;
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
  goldenResonance?: boolean;
  sensors?: readonly PixelSensorRegion[];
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
  public thermalBoostTimer = 0;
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
  private jumpBufferTimer = 0;
  private physTick = 0;
  private walkAnim = 0;
  private overchargeAnim = 0;
  private goldenAnim = 0;
  // Pre-allocated 48-slot fixed particle pool (zero per-frame heap allocations)
  private readonly pX = new Float32Array(MAX_ASTRO_PARTICLES);
  private readonly pY = new Float32Array(MAX_ASTRO_PARTICLES);
  private readonly pVx = new Float32Array(MAX_ASTRO_PARTICLES);
  private readonly pVy = new Float32Array(MAX_ASTRO_PARTICLES);
  private readonly pLife = new Float32Array(MAX_ASTRO_PARTICLES);
  private readonly pColor = new Uint8Array(MAX_ASTRO_PARTICLES);
  private pCount = 0;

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
    this.thermalBoostTimer = 0;
    this.inThermalCharge = false;
    this.steamDensity = 0;
    this.jetpacking = false;
    this.oxygen = 100;
    this.oxygenStatus = 'surface';
    this.fuel = 100;
    this.lavaExposure = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.physTick = 0;
    this.overchargeAnim = 0;
    this.goldenAnim = 0;
    this.pCount = 0;
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    colorIdx: number
  ): void {
    const idx = this.pCount < MAX_ASTRO_PARTICLES ? this.pCount++ : 0;
    this.pX[idx] = x;
    this.pY[idx] = y;
    this.pVx[idx] = vx;
    this.pVy[idx] = vy;
    this.pLife[idx] = life;
    this.pColor[idx] = colorIdx;
  }

  public get isCoreOvercharged(): boolean {
    return this.coreOverchargeTimer > 0;
  }

  public triggerCoreOvercharge(duration = CORE_OVERCHARGE_SECONDS): void {
    this.coreOverchargeTimer = Math.max(this.coreOverchargeTimer, Math.max(0, duration));
    // Burst 8 violet-gold electric arc sparks into fixed pool on activation
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 22 + Math.random() * 24;
      this.spawnParticle(
        this.x + Math.cos(a) * 3,
        this.y - 8 + Math.sin(a) * 4,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        0.24 + Math.random() * 0.14,
        (i & 1) === 0 ? 3 : 2
      );
    }
  }

  public clearCoreOvercharge(): void {
    this.coreOverchargeTimer = 0;
    this.overchargeAnim = 0;
  }

  public get isThermalBoosted(): boolean {
    return this.thermalBoostTimer > 0;
  }

  public triggerThermalBoost(duration = THERMAL_BOOST_SECONDS): void {
    this.fuel = 100;
    this.thermalBoostTimer = Math.max(this.thermalBoostTimer, Math.max(0, duration));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 18 + Math.random() * 20;
      this.spawnParticle(
        this.x + Math.cos(a) * 3,
        this.y - 7 + Math.sin(a) * 3,
        Math.cos(a) * spd,
        Math.sin(a) * spd - 8,
        0.22 + Math.random() * 0.14,
        (i & 1) === 0 ? 10 : 11
      );
    }
  }

  public clearThermalBoost(): void {
    this.thermalBoostTimer = 0;
  }

  public startCoreTransitBoost(duration = 1.4, launchVy = -78): void {
    this.vy = launchVy;
    this.vx *= 0.35;
    this.grounded = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.coreBoostTimer = Math.max(0, duration);
    this.inCoreBoost = this.coreBoostTimer > 0;
  }

  public getShoulderPos(): { x: number; y: number } {
    return {
      x: this.x + this.facing * 2,
      y: this.y - 8,
    };
  }

  private performJump(gScale: number, deepWater: boolean, shallowWater: boolean): void {
    const airJumpMag =
      gScale >= 1
        ? 78 + Math.min(4, (gScale - 1) * 5.5)
        : 46 + 32 * Math.pow(Math.max(0.1, gScale), 0.75);
    this.vy = deepWater ? -68 : shallowWater ? -(airJumpMag - 2) : -airJumpMag;
    this.grounded = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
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
      const rem = this.coreOverchargeTimer;
      this.overchargeAnim += dt * (rem <= 5 ? 2.2 : rem <= 15 ? 1.55 : 1);
    }
    if (this.thermalBoostTimer > 0) {
      this.thermalBoostTimer = Math.max(0, this.thermalBoostTimer - dt);
    }
    const overcharged = this.coreOverchargeTimer > 0;
    const hasThermalBoost = this.thermalBoostTimer > 0;
    const hasGolden = Boolean(env.goldenResonance);
    if (hasGolden) {
      this.goldenAnim += dt;
    }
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

    // Horizontal acceleration & crisp control (strictly clamped <= 1.30x anti-clip speed redline)
    const speedMult = Math.min(
      1.3,
      (hasThruster ? 1.18 : 1) * (hasThermalBoost ? 1.08 : 1) * (hasGolden ? 1.05 : 1)
    );
    const accelMult = (hasThruster ? 1.35 : 1) * (hasThermalBoost ? 1.15 : 1);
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

    // Coyote time & 0.10s jump input buffer for crisp cave landings
    if (this.grounded) {
      this.coyoteTimer = 0.1;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    if (input.jumpPressed) {
      this.jumpBufferTimer = JUMP_BUFFER_SEC;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    // Effective gravity scaled by planet surface g0 and shell-theorem depth attenuation
    const gScale = Math.max(0.06, env.gravityScale || 1);
    const gravity = (deepWater ? 115 : 235) * gScale;

    // Jump impulse calibrated across 0.35G..1.38G (1.00G = -78 exact; 0.35G stays safely under 100px steam chimney)
    if (this.jumpBufferTimer > 0 && (this.coyoteTimer > 0 || deepWater)) {
      this.performJump(gScale, deepWater, shallowWater);
    }

    // Steam Updraft detection (zero fuel cost!)
    this.steamDensity = sampleSteamAt(grid, this.x, this.y);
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
      const liftMult = Math.min(
        1.85,
        (hasThruster ? 1.28 : 1) *
          (overcharged ? 1.25 : 1) *
          (hasThermalBoost ? 1.25 : 1) *
          (hasGolden ? 1.06 : 1)
      );
      const drainMult = overcharged ? 0.65 : 1;
      const baseMaxUpVy =
        gScale >= 1
          ? Math.max(38, 49 - (gScale - 1) * 24)
          : 49 + Math.min(6, (1 - gScale) * 9.2);
      const jetMaxUpVy = Math.min(96, baseMaxUpVy * liftMult);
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

      // Spawn jetpack flame particles into fixed pool
      const packX = grid.wrapX(this.x - this.facing * 4);
      if (Math.random() < 0.85) {
        this.spawnParticle(
          packX + (Math.random() - 0.5) * 2,
          this.y - 5,
          this.vx * 0.25 + (Math.random() - 0.5) * 18,
          38 + Math.random() * 28,
          0.22 + Math.random() * 0.14,
          overcharged
            ? Math.random() < 0.5 ? 2 : 3
            : hasThermalBoost
              ? Math.random() < 0.5 ? 10 : 11
              : Math.random() < 0.45 ? 0 : 1
        );
      }

      // Throttled zero-GC exhaust thermal/kinetic interaction (overcharged / golden)
      if ((overcharged || hasGolden) && this.physTick % 3 === 0) {
        if (
          applyJetExhaustPhysics(
            grid,
            this.x,
            this.y,
            this.vy,
            overcharged,
            hasGolden,
            this.physTick,
            env.sensors
          ) > 0
        ) {
          this.spawnParticle(
            packX,
            this.y - 1,
            (Math.random() - 0.5) * 24,
            -12 - Math.random() * 14,
            0.22 + Math.random() * 0.12,
            overcharged ? 3 : 11
          );
        }
      }
    }
    this.physTick = (this.physTick + 1) | 0;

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
        this.spawnParticle(
          grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          this.y - 2 - Math.random() * 7,
          (Math.random() - 0.5) * 10,
          -44 - Math.random() * 32,
          0.22 + Math.random() * 0.16,
          Math.random() < 0.5 ? 4 : 5
        );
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
        this.spawnParticle(
          grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          this.y - 2 - Math.random() * 6,
          (Math.random() - 0.5) * 10,
          -48 - Math.random() * 34,
          0.22 + Math.random() * 0.16,
          Math.random() < 0.5 ? 6 : 7
        );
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
        this.spawnParticle(
          grid.wrapX(this.x + (Math.random() - 0.5) * 8),
          this.y - 2 - Math.random() * 8,
          (Math.random() - 0.5) * 8,
          -40 - Math.random() * 28,
          0.24 + Math.random() * 0.16,
          Math.random() < 0.45 ? 8 : 9
        );
      }
    }

    // Move horizontally with pixel micro-stepping and auto step-up over 1..4px bumps
    this.moveHorizontal(this.vx * dt, grid);

    // Move vertically with pixel micro-stepping (and subtle ceiling-lip corner slide)
    this.moveVertical(this.vy * dt, grid, input.moveX);

    // Zero-delay fuel recharge starting on the exact touchdown frame (+ Thermal Coil instant kick & airborne heat harvest)
    const landedNow = !wasGrounded && this.grounded;
    if (hasThermal && landedNow && !this.jetpacking) {
      this.fuel = Math.min(100, this.fuel + 18);
    }
    if (landedNow && this.jumpBufferTimer > 0) {
      this.performJump(gScale, deepWater, shallowWater);
    }
    const nearThermal =
      hasThermal &&
      (env.nearFuelSource ||
        env.nearOxygenVent ||
        this.inSteamUpdraft ||
        (!this.grounded && this.fuel < 100 && isNearThermalAt(grid, this.x, this.y)));
    this.inThermalCharge = nearThermal && !this.grounded && this.fuel < 100;

    const rechargeMult = Math.min(3.2, (hasThermal ? 1.85 : 1) * (hasThermalBoost ? 2.0 : 1));
    if (!this.jetpacking && (this.grounded || env.nearFuelSource || env.nearOxygenVent)) {
      const baseRecharge = env.nearFuelSource ? 96 : env.nearOxygenVent ? 78 : 56;
      this.fuel = Math.min(100, this.fuel + baseRecharge * rechargeMult * dt);
    } else if (!this.jetpacking && (nearThermal || hasThermalBoost)) {
      const airRecharge = Math.min(
        140,
        (nearThermal ? 76 * rechargeMult : 0) + (hasThermalBoost ? 28 : 0)
      );
      this.fuel = Math.min(100, this.fuel + airRecharge * dt);
    } else if (this.jetpacking && nearThermal) {
      // Gentle airborne thermal recovery near lava/steam/campfire/vents while thrusting
      this.fuel = Math.min(100, this.fuel + 36 * dt);
    }

    if (hasThermalBoost && !overcharged && Math.random() < 0.24) {
      this.spawnParticle(
        grid.wrapX(this.x + (Math.random() - 0.5) * 6),
        this.y - 2 - Math.random() * 6,
        (Math.random() - 0.5) * 8,
        -18 - Math.random() * 14,
        0.2 + Math.random() * 0.12,
        10
      );
    }
    if (hasGolden && (this.jetpacking || (this.grounded && Math.abs(this.vx) > 20)) && Math.random() < 0.22) {
      this.spawnParticle(
        grid.wrapX(this.x + (Math.random() - 0.5) * 6),
        this.y - 4 - Math.random() * 6,
        -this.vx * 0.12 + (Math.random() - 0.5) * 8,
        -6 - Math.random() * 10,
        0.24 + Math.random() * 0.14,
        11
      );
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

    // Update fixed-pool exhaust & updraft particles (O(1) swap-remove, zero GC)
    for (let i = this.pCount - 1; i >= 0; i--) {
      const nextLife = this.pLife[i] - dt;
      if (nextLife <= 0) {
        const last = --this.pCount;
        if (i !== last) {
          this.pX[i] = this.pX[last];
          this.pY[i] = this.pY[last];
          this.pVx[i] = this.pVx[last];
          this.pVy[i] = this.pVy[last];
          this.pLife[i] = this.pLife[last];
          this.pColor[i] = this.pColor[last];
        }
        continue;
      }
      this.pLife[i] = nextLife;
      this.pX[i] = grid.wrapX(this.pX[i] + this.pVx[i] * dt);
      this.pY[i] += this.pVy[i] * dt;
    }

    return null;
  }

  public isOverlappingSolid(grid: CellularGrid): boolean {
    return overlapsSolidAt(grid, this.x, this.y);
  }

  /**
   * Ensures the astronaut is not embedded in solid pixels or lava after a time-slice fast-forward.
   */
  public ensureSafePosition(grid: CellularGrid, fallbackX: number, fallbackY: number): boolean {
    const blocked = (cx: number, by: number): boolean =>
      overlapsSolidAt(grid, cx, by) ||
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
    return !overlapsSolidAt(grid, this.x, this.y);
  }

  private resolveEmbeddedOverlap(grid: CellularGrid, moveX: number): void {
    if (!overlapsSolidAt(grid, this.x, this.y)) return;

    const left = Math.floor(this.x - ASTRO_HALF_W);
    const right = Math.floor(this.x + ASTRO_HALF_W - 0.01);
    const top = Math.floor(this.y - ASTRO_HEIGHT);
    const bottom = Math.floor(this.y - 0.001);
    const sandCells: Array<[number, number]> = [];
    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        if (grid.get(px, py) === Material.SAND) sandCells.push([px, py]);
      }
    }

    if (sandCells.length > 0) {
      for (let up = 1; up <= 6; up++) {
        const ny = this.y - up;
        if (ny >= this.height + 2 && !overlapsSolidAt(grid, this.x, ny)) {
          this.y = ny;
          return;
        }
      }

      const preferDir = moveX !== 0 ? -Math.sign(moveX) : -this.facing;
      for (const [px, py] of sandCells) {
        if (grid.get(px, py) === Material.SAND) relocateSandGrainAt(grid, px, py, left, right, top, bottom, preferDir);
      }
      if (!overlapsSolidAt(grid, this.x, this.y)) return;
    }

    const dir = moveX !== 0 ? Math.sign(moveX) : this.facing;
    for (let r = 1; r <= 6; r++) {
      const offsets: Array<[number, number]> = [
        [0, -r], [dir * r, -r], [-dir * r, -r], [dir * r, 0], [-dir * r, 0], [0, r], [dir * r, r], [-dir * r, r],
      ];
      for (const [ox, oy] of offsets) {
        const nx = grid.wrapX(this.x + ox);
        const ny = this.y + oy;
        if (ny < this.height + 2 || ny >= grid.height - 1) continue;
        if (overlapsSolidAt(grid, nx, ny)) continue;
        const feetM = grid.get(Math.floor(nx), Math.floor(ny - 2));
        const torsoM = grid.get(Math.floor(nx), Math.floor(ny - 7));
        if (feetM === Material.LAVA || torsoM === Material.LAVA) continue;
        this.x = nx;
        this.y = ny;
        return;
      }
    }
  }

  private tryDisplaceAnkleSand(grid: CellularGrid, nextX: number, bottomY: number, moveDir: number): boolean {
    const left = Math.floor(nextX - ASTRO_HALF_W);
    const right = Math.floor(nextX + ASTRO_HALF_W - 0.01);
    const top = Math.floor(bottomY - ASTRO_HEIGHT);
    const bottom = Math.floor(bottomY - 0.001);
    const ankleTop = Math.floor(bottomY - 4);
    const sandCells: Array<[number, number]> = [];
    for (let py = top; py <= bottom; py++) {
      for (let px = left; px <= right; px++) {
        if (!grid.isSolid(px, py)) continue;
        if (grid.get(px, py) !== Material.SAND || py < ankleTop) return false;
        sandCells.push([px, py]);
      }
    }
    if (sandCells.length === 0) return false;
    for (const [px, py] of sandCells) {
      if (grid.get(px, py) === Material.SAND) relocateSandGrainAt(grid, px, py, left, right, top, bottom, -moveDir);
    }
    return !overlapsSolidAt(grid, nextX, bottomY);
  }

  private moveHorizontal(dx: number, grid: CellularGrid): void {
    const steps = Math.ceil(Math.abs(dx));
    if (steps === 0) return;
    const stepSize = dx / steps;
    const moveDir = Math.sign(dx);

    for (let i = 0; i < steps; i++) {
      const nextX = grid.wrapX(this.x + stepSize);
      if (!overlapsSolidAt(grid, nextX, this.y)) {
        this.x = nextX;
      } else {
        let stepped = false;
        for (let up = 1; up <= 4; up++) {
          if (!overlapsSolidAt(grid, nextX, this.y - up)) {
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
        if (!stepped && !this.grounded) {
          for (let dn = 1; dn <= 2; dn++) {
            const ny = this.y + dn;
            if (
              ny < grid.height - 1 &&
              !overlapsSolidAt(grid, nextX, ny) &&
              grid.get(Math.floor(nextX), Math.floor(ny - 2)) !== Material.LAVA &&
              grid.get(Math.floor(nextX), Math.floor(ny - 1)) !== Material.LAVA
            ) {
              this.x = nextX;
              this.y = ny;
              stepped = true;
              break;
            }
          }
        }
        if (!stepped) {
          const curOverlap = countSolidOverlapsAt(grid, this.x, this.y);
          if (curOverlap > 0 && countSolidOverlapsAt(grid, nextX, this.y) < curOverlap) {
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
      this.grounded = overlapsSolidAt(grid, this.x, this.y + 0.05);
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
      if (!overlapsSolidAt(grid, this.x, nextY)) {
        this.y = nextY;
      } else {
        if (stepSize < 0) {
          let nudged = false;
          const pref = moveX !== 0 ? Math.sign(moveX) : this.facing;
          const maxD = Math.abs(this.vy) > 12 ? 3 : 2;
          for (let d = 1; d <= maxD && !nudged; d++) {
            for (let s = 1; s >= -1; s -= 2) {
              const cx = grid.wrapX(this.x + pref * d * s);
              if (!overlapsSolidAt(grid, cx, nextY)) {
                this.x = cx;
                this.y = nextY;
                nudged = true;
                break;
              }
            }
          }
          if (nudged) continue;
        }

        const curOverlap = countSolidOverlapsAt(grid, this.x, this.y);
        if (curOverlap > 0 && countSolidOverlapsAt(grid, this.x, nextY) < curOverlap) {
          this.y = nextY;
          continue;
        }

        if (stepSize > 0) {
          const snappedY = Math.floor(nextY);
          if (snappedY >= this.y && !overlapsSolidAt(grid, this.x, snappedY)) {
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
    renderY = this.y,
    goldenResonance = false
  ): void {
    // Draw fixed-pool jetpack, overcharge & updraft particles (zero GC)
    for (let i = 0; i < this.pCount; i++) {
      const sp = worldToScreen(this.pX[i], this.pY[i]);
      if (!sp.visible) continue;
      ctx.fillStyle = ASTRO_PARTICLE_COLORS[this.pColor[i]];
      if (this.pVy[i] < -28) {
        ctx.fillRect(sp.sx, sp.sy, 1, 3);
      } else {
        const sz = this.pLife[i] > 0.14 ? 2 : 1;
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
        : this.thermalBoostTimer > 0
          ? '#ff9d3b'
          : '#ffd05c'
      : this.inThermalCharge || this.thermalBoostTimer > 0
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
    if (goldenResonance && this.coreOverchargeTimer <= 0) {
      ctx.fillStyle = '#ffd86b';
      ctx.fillRect(px - 3, py - 10, 6, 1);
    }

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

    // Core Overcharge 3-stage procedural arc silhouette & orbiting sparks (zero GC)
    if (this.coreOverchargeTimer > 0) {
      const t = this.overchargeAnim;
      const rem = this.coreOverchargeTimer;
      const crit = rem <= 5;
      const warn = !crit && rem <= 15;
      const critFlip = (((rem * 14) | 0) & 1) === 0;
      const phase = (t * 9) | 0;
      ctx.fillStyle = crit
        ? critFlip
          ? 'rgba(255, 224, 118, 0.92)'
          : 'rgba(255, 118, 86, 0.9)'
        : warn
          ? (phase & 1) === 0
            ? 'rgba(255, 224, 118, 0.88)'
            : 'rgba(164, 248, 255, 0.85)'
          : (phase & 1) === 0
            ? 'rgba(218, 152, 255, 0.82)'
            : 'rgba(255, 224, 118, 0.84)';
      // Crisp 1px crackling shoulder/helmet rim highlights
      ctx.fillRect(px - 4, py - 14 + (phase & 1), 1, 3);
      ctx.fillRect(px + 3, py - 13 - (phase & 1), 1, 3);
      ctx.fillRect(px - 2, py - 16, 4, 1);

      // 4 orbiting electric arc sparks around torso center (py - 8)
      const cy = py - 8;
      const baseRad = crit ? 5.0 : 6.2;
      const radAmp = crit ? 0.9 : 1.6;
      for (let k = 0; k < 4; k++) {
        const ang = t * (3.6 + k * 0.45) + k * 1.5708;
        const rad = baseRad + Math.sin(t * 7.5 + k * 2.1) * radAmp;
        const ax = px + Math.cos(ang) * rad;
        const ay = cy + Math.sin(ang) * (rad + (crit ? 0.8 : 1.5));
        ctx.fillStyle = crit
          ? (((k & 1) === 0) !== critFlip ? '#ffe480' : '#ff8a64')
          : warn
            ? (((k & 1) === 0) !== ((phase & 1) === 0) ? '#ffe480' : '#a4f8ff')
            : (k & 1) === 0
              ? '#ffe480'
              : '#d89eff';
        ctx.fillRect(ax - 0.5, ay - 0.5, 1.5, 1.5);
        if (((phase + k) & 3) === 0) {
          ctx.fillStyle = crit ? '#fff2b0' : '#a4f8ff';
          ctx.fillRect(ax + (k < 2 ? 1 : -1.5), ay - 1, 1, 1);
        }
      }
    } else if (goldenResonance) {
      // Golden Core Resonance: 2 slow warm-gold orbiting pixel motes (1.8 rad/s, zero GC)
      const cy = py - 8;
      for (let k = 0; k < 2; k++) {
        const ang = this.goldenAnim * 1.8 + k * Math.PI;
        const ax = px + Math.cos(ang) * 5.6;
        const ay = cy + Math.sin(ang) * 6.8;
        ctx.fillStyle = k === 0 ? '#ffe898' : '#f5c252';
        ctx.fillRect(ax - 0.5, ay - 0.5, 1, 1);
      }
    }
  }
}
