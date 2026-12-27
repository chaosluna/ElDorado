import { assets } from '../assets/assetManager';
import { AstronautAnimState, AstronautFallbackPose, drawAstronautProceduralFallback, drawAstronautStatusOverlay, drawContactShadow, SpriteAnimator } from '../assets/spriteAnimator';
import { CORE_OVERCHARGE_SECONDS, OxygenStatus, THERMAL_BOOST_SECONDS, UPGRADE_BIT_THERMAL, UPGRADE_BIT_THRUSTER } from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import { DEFAULT_SLICE_Z, DEPTH_SLICE_COUNT, DepthSliceStack } from '../planet/depthSlices';
import { Material } from '../planet/materials';
import { AntigravityZone, PixelSensorRegion } from '../planet/planetTypes';
import { isInsideSensorZone, tryLiftSand } from '../planet/planetWorld';

const MAX_PARTICLES = 48;
const P_COLORS = ['#fff3a8', '#ff8c3a', '#e2a8ff', '#ffe680', '#ffe7a3', '#9cf8ff', '#e8ffff', '#a8eeff', '#ffd98a', '#c898ff', '#ff9d3b', '#ffe898'] as const;
const ASTRO_HALF_W = 3, ASTRO_HEIGHT = 13, Z_WALK_SPEED = 2.4, Z_STEP_TOL_Y = 3;

export function applyJetExhaustPhysics(grid: CellularGrid, packX: number, feetY: number, vy: number, overcharged: boolean, golden: boolean, tick: number, sensors?: readonly PixelSensorRegion[]): number {
  if (!overcharged && !golden) return 0;
  let hits = 0, didSteam = false, didSand = false;
  const bx = Math.floor(packX), by = Math.floor(feetY), h = grid.height;
  for (let dy = 1; dy <= 8; dy++) {
    const py = by + dy; if (py < 1 || py >= h - 1) continue;
    for (let dx = -2; dx <= 2; dx++) {
      const px = grid.wrapX(bx + dx), m = grid.get(px, py);
      if (m === Material.THIN_ICE) { grid.heatIce(px, py, overcharged ? 28 : 14); hits++; }
      else if (m === Material.WATER && !didSteam && tick % 6 === 0 && py > 1 && grid.get(px, py - 1) === Material.EMPTY && sampleSteamAt(grid, bx, py) < 4) {
        grid.set(px, py - 1, Material.STEAM, undefined, 28); didSteam = true; hits++;
      } else if (m === Material.SAND && !didSand && py > 1 && grid.get(px, py - 1) === Material.EMPTY && !isInsideSensorZone(grid, px, py, sensors)) {
        if (tryLiftSand(grid, px, py, grid.wrapX(px + (dx < 0 ? -1 : dx > 0 ? 1 : (tick + px) & 1 ? -1 : 1)), py - 1, sensors)) { didSand = true; hits++; }
      }
    }
  }
  if (overcharged && vy < -10) {
    const hy0 = Math.floor(feetY - 14);
    for (let oy = 0; oy < 3; oy++) {
      const hy = hy0 - oy; if (hy < 1 || hy >= h - 1) continue;
      for (let dx = -3; dx <= 3; dx++) { const px = grid.wrapX(bx + dx); if (grid.get(px, hy) === Material.THIN_ICE) { grid.heatIce(px, hy, 34); hits++; } }
    }
  }
  return hits;
}

function countSolidOverlapsAt(grid: CellularGrid, cx: number, bottomY: number, stopFirst = false): number {
  const l = Math.floor(cx - ASTRO_HALF_W), r = Math.floor(cx + ASTRO_HALF_W - 0.01);
  const t = Math.floor(bottomY - ASTRO_HEIGHT), b = Math.floor(bottomY - 0.001);
  let cnt = 0;
  for (let py = t; py <= b; py++) for (let px = l; px <= r; px++) if (grid.isSolid(px, py)) { if (stopFirst) return 1; cnt++; }
  return cnt;
}
const overlapsSolidAt = (grid: CellularGrid, cx: number, by: number) => countSolidOverlapsAt(grid, cx, by, true) > 0;
const isLavaAtBody = (grid: CellularGrid, cx: number, by: number) =>
  grid.get(Math.floor(cx), Math.floor(by - 2)) === Material.LAVA || grid.get(Math.floor(cx), Math.floor(by - 7)) === Material.LAVA;

function sampleSteamAt(grid: CellularGrid, ax: number, ay: number): number {
  const cx = Math.floor(ax), py = Math.floor(ay), y0 = Math.max(0, py - 16), y1 = Math.min(grid.height - 1, py + 2);
  let cnt = 0;
  for (let y = y0; y <= y1; y++) for (let dx = -4; dx <= 4; dx++) if (grid.get(cx + dx, y) === Material.STEAM) cnt++;
  return cnt;
}

function isNearThermalAt(grid: CellularGrid, ax: number, ay: number): boolean {
  const cx = Math.floor(ax), py = Math.floor(ay - 6), y0 = Math.max(0, py - 18), y1 = Math.min(grid.height - 1, py + 22);
  for (let y = y0; y <= y1; y += 3) for (let dx = -24; dx <= 24; dx += 3) {
    const m = grid.get(cx + dx, y); if (m === Material.LAVA || m === Material.FIRE || m === Material.STEAM) return true;
  }
  return false;
}

function relocateSandGrainAt(grid: CellularGrid, sx: number, sy: number, l: number, r: number, t: number, b: number, pref: number): void {
  const cv = grid.colorVar[grid.index(sx, sy)], dir = pref < 0 ? -1 : 1;
  grid.set(sx, sy, Material.EMPTY);
  for (let rad = 1; rad <= 6; rad++) {
    for (const [cx, cy] of [[sx + dir * rad, sy - 1], [sx + dir * rad, sy], [sx - dir * rad, sy - 1], [sx - dir * rad, sy], [sx, sy - rad], [sx + dir * rad, sy - rad], [sx - dir * rad, sy - rad]]) {
      if (cy < 1 || cy >= grid.height - 1 || (cx >= l && cx <= r && cy >= t && cy <= b)) continue;
      const m = grid.get(cx, cy);
      if (m === Material.EMPTY || m === Material.STEAM || m === Material.FIRE) { grid.set(cx, cy, Material.SAND, cv); return; }
      if (m === Material.WATER) { grid.set(cx, cy, Material.SAND, cv); grid.set(sx, sy, Material.WATER); return; }
    }
  }
}

function findClearSliceOffsetY(grid: CellularGrid, cx: number, cy: number, h: number): number | null {
  for (let step = 0; step <= Z_STEP_TOL_Y; step++) {
    for (let t = 0; t < (step === 0 ? 1 : 2); t++) {
      const dy = t === 0 ? -step : step, ny = cy + dy;
      if (ny >= h + 2 && ny < grid.height - 1 && !overlapsSolidAt(grid, cx, ny) && !isLavaAtBody(grid, cx, ny)) return dy;
    }
  }
  return null;
}

export interface AstronautInput { moveX: number; moveZ?: number; jumpPressed: boolean; jumpHeld: boolean; jetpackHeld: boolean; aimAngle: number; gunFiring?: boolean }
export interface AstronautEnvironment {
  hasPlanetAtmo: boolean; hasSurfaceAtmo: boolean; nearOxygenVent: boolean; nearFuelSource: boolean;
  gravityScale: number; antigravityZone?: AntigravityZone | null; upgradeMask?: number; goldenResonance?: boolean;
  sensors?: readonly PixelSensorRegion[]; depthSlices?: DepthSliceStack | null;
}

export class Astronaut {
  public x: number; public y: number; public z: number = DEFAULT_SLICE_Z;
  public prevX: number; public prevY: number; public prevZ: number = DEFAULT_SLICE_Z;
  public vx = 0; public vy = 0; public vz = 0; public facing = 1;
  public animState: AstronautAnimState = 'idle_side';
  public zBlockedTimer = 0; public zBlockedDir = 0; public zStepAudioEvent: 'in' | 'out' | 'blocked' | null = null;
  public footstepAudioEvent: 'earth' | 'crystal' | null = null; public jetpackIgniteEvent = false;
  public grounded = false; public inWater = false; public inSteamUpdraft = false; public inAntigravity = false;
  public inCoreBoost = false; public coreBoostTimer = 0; public coreOverchargeTimer = 0; public thermalBoostTimer = 0;
  public inThermalCharge = false; public steamDensity = 0; public jetpacking = false;
  public readonly halfW = 3.5; public readonly height = 14;
  public oxygen = 100; public oxygenStatus: OxygenStatus = 'surface'; public fuel = 100; public lavaExposure = 0;

  private coyoteTimer = 0; private jumpBufferTimer = 0; private physTick = 0; private stepAudioAccum = 0;
  private walkAnim = 0; private depthAnim = 0; private overchargeAnim = 0; private goldenAnim = 0; private zBlockCd = 0;
  private readonly animator = new SpriteAnimator('idle_side');
  private readonly fallbackPose: AstronautFallbackPose = {
    animState: 'idle_side', facing: 1, grounded: false, vx: 0, walkAnim: 0, depthAnim: 0, jetpacking: false,
    inThermalCharge: false, thermalBoostTimer: 0, coreOverchargeTimer: 0, overchargeAnim: 0, goldenAnim: 0,
    goldenResonance: false, inSteamUpdraft: false, inAntigravity: false, inCoreBoost: false, aimAngle: 0, depthScale: 1,
  };
  private readonly pX = new Float32Array(MAX_PARTICLES);
  private readonly pY = new Float32Array(MAX_PARTICLES);
  private readonly pVx = new Float32Array(MAX_PARTICLES);
  private readonly pVy = new Float32Array(MAX_PARTICLES);
  private readonly pLife = new Float32Array(MAX_PARTICLES);
  private readonly pColor = new Uint8Array(MAX_PARTICLES);
  private pCount = 0;

  constructor(spawnX: number, spawnY: number) { this.x = this.prevX = spawnX; this.y = this.prevY = spawnY; }
  public get sliceZ(): number {
    return !Number.isFinite(this.z) ? DEFAULT_SLICE_Z : Math.max(0, Math.min(DEPTH_SLICE_COUNT - 1, Math.round(this.z)));
  }
  public syncPrev(): void { this.prevX = this.x; this.prevY = this.y; this.prevZ = this.z; }
  public getInterpolatedPos(a: number, g: CellularGrid) {
    return { x: g.wrapX(this.prevX + g.shortestDeltaX(this.prevX, this.x) * a), y: this.prevY + (this.y - this.prevY) * a, z: this.prevZ + (this.z - this.prevZ) * a };
  }

  public reset(sx: number, sy: number): void {
    this.x = this.prevX = sx; this.y = this.prevY = sy; this.z = this.prevZ = DEFAULT_SLICE_Z;
    this.vx = this.vy = this.vz = this.zBlockedTimer = this.zBlockedDir = this.zBlockCd = this.depthAnim = 0;
    this.facing = 1; this.animState = 'idle_side'; this.zStepAudioEvent = null; this.footstepAudioEvent = null; this.jetpackIgniteEvent = false; this.stepAudioAccum = 0; this.animator.reset('idle_side');
    this.grounded = this.inWater = this.inSteamUpdraft = this.inAntigravity = this.inCoreBoost = this.inThermalCharge = this.jetpacking = false;
    this.coreBoostTimer = this.coreOverchargeTimer = this.thermalBoostTimer = this.steamDensity = this.lavaExposure = this.coyoteTimer = this.jumpBufferTimer = this.physTick = this.overchargeAnim = this.goldenAnim = this.pCount = 0;
    this.oxygen = this.fuel = 100; this.oxygenStatus = 'surface';
  }

  private spawnP(x: number, y: number, vx: number, vy: number, life: number, col: number): void {
    const i = this.pCount < MAX_PARTICLES ? this.pCount++ : 0;
    this.pX[i] = x; this.pY[i] = y; this.pVx[i] = vx; this.pVy[i] = vy; this.pLife[i] = life; this.pColor[i] = col;
  }

  public get isCoreOvercharged(): boolean { return this.coreOverchargeTimer > 0; }
  public triggerCoreOvercharge(dur = CORE_OVERCHARGE_SECONDS): void {
    this.coreOverchargeTimer = Math.max(this.coreOverchargeTimer, Math.max(0, dur));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.35, s = 22 + Math.random() * 24;
      this.spawnP(this.x + Math.cos(a) * 3, this.y - 8 + Math.sin(a) * 4, Math.cos(a) * s, Math.sin(a) * s, 0.24 + Math.random() * 0.14, (i & 1) ? 2 : 3);
    }
  }
  public clearCoreOvercharge(): void { this.coreOverchargeTimer = this.overchargeAnim = 0; }
  public get isThermalBoosted(): boolean { return this.thermalBoostTimer > 0; }
  public triggerThermalBoost(dur = THERMAL_BOOST_SECONDS): void {
    this.fuel = 100; this.thermalBoostTimer = Math.max(this.thermalBoostTimer, Math.max(0, dur));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.4, s = 18 + Math.random() * 20;
      this.spawnP(this.x + Math.cos(a) * 3, this.y - 7 + Math.sin(a) * 3, Math.cos(a) * s, Math.sin(a) * s - 8, 0.22 + Math.random() * 0.14, (i & 1) ? 11 : 10);
    }
  }
  public clearThermalBoost(): void { this.thermalBoostTimer = 0; }
  public startCoreTransitBoost(dur = 1.4, launchVy = -78): void {
    this.vy = launchVy; this.vx *= 0.35; this.grounded = false; this.coyoteTimer = this.jumpBufferTimer = 0;
    this.coreBoostTimer = Math.max(0, dur); this.inCoreBoost = this.coreBoostTimer > 0;
  }
  public getShoulderPos() { return { x: this.x + this.facing * 2, y: this.y - 8 }; }
  public isOverlappingSolid(grid: CellularGrid): boolean { return overlapsSolidAt(grid, this.x, this.y); }
  public checkAdjacentSliceClearance(slices: DepthSliceStack, out: { inClear: boolean; outClear: boolean }): void {
    const cur = this.sliceZ;
    out.inClear = cur < DEPTH_SLICE_COUNT - 1 && findClearSliceOffsetY(slices.getSlice(cur + 1), this.x, this.y, this.height) !== null;
    out.outClear = cur > 0 && findClearSliceOffsetY(slices.getSlice(cur - 1), this.x, this.y, this.height) !== null;
  }

  private performJump(gScale: number, deepWater: boolean, shallowWater: boolean): void {
    const airMag = gScale >= 1 ? 78 + Math.min(4, (gScale - 1) * 5.5) : 46 + 32 * Math.pow(Math.max(0.1, gScale), 0.75);
    this.vy = deepWater ? -68 : shallowWater ? -(airMag - 2) : -airMag;
    this.grounded = false; this.coyoteTimer = this.jumpBufferTimer = 0;
  }

  public update(dt: number, grid: CellularGrid, input: AstronautInput, env: AstronautEnvironment): string | null {
    this.syncPrev();
    this.zStepAudioEvent = null;
    this.footstepAudioEvent = null;
    this.jetpackIgniteEvent = false;
    const wasJetpacking = this.jetpacking;
    if (this.zBlockedTimer > 0) this.zBlockedTimer = Math.max(0, this.zBlockedTimer - dt);
    if (this.zBlockCd > 0) this.zBlockCd = Math.max(0, this.zBlockCd - dt);

    const rawMoveZ = input.moveZ ?? 0;
    if (env.depthSlices) grid = this.updateDepthZ(dt, rawMoveZ, env.depthSlices);

    const up = env.upgradeMask ?? 0, hasThruster = (up & UPGRADE_BIT_THRUSTER) !== 0, hasThermal = (up & UPGRADE_BIT_THERMAL) !== 0;
    if (this.coreOverchargeTimer > 0) {
      this.coreOverchargeTimer = Math.max(0, this.coreOverchargeTimer - dt);
      const r = this.coreOverchargeTimer;
      this.overchargeAnim += dt * (r <= 5 ? 2.2 : r <= 15 ? 1.55 : 1);
    }
    if (this.thermalBoostTimer > 0) this.thermalBoostTimer = Math.max(0, this.thermalBoostTimer - dt);
    const overcharged = this.coreOverchargeTimer > 0, hasTB = this.thermalBoostTimer > 0, hasGold = Boolean(env.goldenResonance);
    if (hasGold) this.goldenAnim += dt;

    const wasGrounded = this.grounded;
    const headM = grid.get(Math.floor(this.x), Math.floor(this.y - 12)), torsoM = grid.get(Math.floor(this.x), Math.floor(this.y - 7)), feetM = grid.get(Math.floor(this.x), Math.floor(this.y - 2));
    const deepW = headM === Material.WATER || torsoM === Material.WATER, shallowW = !deepW && feetM === Material.WATER;
    this.inWater = deepW;

    if (torsoM === Material.LAVA || feetM === Material.LAVA) {
      if ((this.lavaExposure += dt) > 0.45) return '坠入熔岩 — 记忆紧急回溯';
    } else this.lavaExposure = Math.max(0, this.lavaExposure - dt * 2);

    this.resolveEmbeddedOverlap(grid, input.moveX);
    if (Math.abs(input.moveX) > 0.15) this.facing = input.moveX > 0 ? 1 : -1;
    else if (Math.cos(input.aimAngle) !== 0) this.facing = Math.cos(input.aimAngle) >= 0 ? 1 : -1;

    const speedMult = Math.min(1.3, (hasThruster ? 1.18 : 1) * (hasTB ? 1.08 : 1) * (hasGold ? 1.05 : 1));
    const accelMult = (hasThruster ? 1.35 : 1) * (hasTB ? 1.15 : 1);
    const targetVx = input.moveX * (deepW ? 38 : shallowW ? 46 : 52) * speedMult;
    if (Math.abs(input.moveX) > 0.08) {
      const rev = this.vx * targetVx < -1, jb = !this.grounded && input.jetpackHeld && this.fuel > 0.5;
      const acc = (this.grounded ? (rev ? 1680 : 1180) : jb ? (rev ? 860 : 620) : (rev ? 680 : 460)) * accelMult;
      this.vx = this.vx < targetVx ? Math.min(targetVx, this.vx + acc * dt) : Math.max(targetVx, this.vx - acc * dt);
      if (this.grounded) this.walkAnim += dt * 11 * Math.abs(input.moveX);
    } else {
      const fr = this.grounded ? 1150 : 175;
      this.vx = Math.abs(this.vx) <= fr * dt ? 0 : this.vx - Math.sign(this.vx) * fr * dt;
    }

    this.coyoteTimer = this.grounded ? 0.1 : Math.max(0, this.coyoteTimer - dt);
    this.jumpBufferTimer = input.jumpPressed ? 0.1 : Math.max(0, this.jumpBufferTimer - dt);
    const gScale = Math.max(0.06, env.gravityScale || 1), gravity = (deepW ? 115 : 235) * gScale;
    if (this.jumpBufferTimer > 0 && (this.coyoteTimer > 0 || deepW)) this.performJump(gScale, deepW, shallowW);

    this.steamDensity = sampleSteamAt(grid, this.x, this.y);
    this.inSteamUpdraft = this.steamDensity >= 8;
    const wantsJet = input.jetpackHeld && (!this.grounded || input.moveX === 0 || this.vy < -10 || this.fuel > 3);
    this.jetpacking = false;

    if (wantsJet && this.fuel > 0.5) {
      const liftMult = Math.min(1.85, (hasThruster ? 1.28 : 1) * (overcharged ? 1.25 : 1) * (hasTB ? 1.25 : 1) * (hasGold ? 1.06 : 1));
      const baseMaxUp = gScale >= 1 ? Math.max(38, 49 - (gScale - 1) * 24) : 49 + Math.min(6, (1 - gScale) * 9.2);
      const jetMaxUpVy = Math.min(96, baseMaxUp * liftMult);
      const drain = (gScale >= 1 ? 135 + (gScale - 1) * 28 : 135 + Math.min(20, (1 - gScale) * 28)) * (overcharged ? 0.65 : 1);
      if (this.grounded) { this.vy = -Math.min(44 * Math.min(1.45, liftMult), jetMaxUpVy - 3); this.grounded = false; }
      this.jetpacking = true;
      const jetAcc = gravity + (this.vy > 0 ? (deepW ? 320 : 540 + this.vy * 3.5) : (deepW ? 185 : 260)) * liftMult;
      if (this.vy > -jetMaxUpVy) this.vy = Math.max(-jetMaxUpVy, this.vy - jetAcc * dt);
      this.fuel = Math.max(0, this.fuel - drain * dt);

      const px = grid.wrapX(this.x - this.facing * 4);
      if (Math.random() < 0.85) this.spawnP(px + (Math.random() - 0.5) * 2, this.y - 5, this.vx * 0.25 + (Math.random() - 0.5) * 18, 38 + Math.random() * 28, 0.22 + Math.random() * 0.14, overcharged ? (Math.random() < 0.5 ? 2 : 3) : hasTB ? (Math.random() < 0.5 ? 10 : 11) : (Math.random() < 0.45 ? 0 : 1));
      if ((overcharged || hasGold) && this.physTick % 3 === 0 && applyJetExhaustPhysics(grid, this.x, this.y, this.vy, overcharged, hasGold, this.physTick, env.sensors) > 0) {
        this.spawnP(px, this.y - 1, (Math.random() - 0.5) * 24, -12 - Math.random() * 14, 0.22 + Math.random() * 0.12, overcharged ? 3 : 11);
      }
    }
    this.physTick = (this.physTick + 1) | 0;
    this.vy = Math.min(deepW ? 55 : Math.min(185, 110 + 45 * gScale), this.vy + gravity * dt);

    if (this.coreBoostTimer > 0) {
      this.coreBoostTimer = Math.max(0, this.coreBoostTimer - dt); this.inCoreBoost = this.coreBoostTimer > 0;
      const fd = this.coreBoostTimer < 0.35 ? this.coreBoostTimer / 0.35 : 1, tv = -78 * (0.45 + 0.55 * fd);
      if (this.vy > tv) this.vy = Math.max(tv, this.vy - (gravity + 145 * fd) * dt);
      this.grounded = false;
      if (Math.random() < 0.7) this.spawnP(grid.wrapX(this.x + (Math.random() - 0.5) * 8), this.y - 2 - Math.random() * 7, (Math.random() - 0.5) * 10, -44 - Math.random() * 32, 0.22 + Math.random() * 0.16, Math.random() < 0.5 ? 4 : 5);
    } else this.inCoreBoost = false;

    if (this.inSteamUpdraft) {
      const lf = Math.min(1, Math.max(0.25, (this.steamDensity - 6) / 18));
      if (this.vy > -74) this.vy = Math.max(-74, this.vy - (gravity + 125 * lf) * dt);
      this.grounded = false;
      if (Math.random() < 0.72) this.spawnP(grid.wrapX(this.x + (Math.random() - 0.5) * 8), this.y - 2 - Math.random() * 6, (Math.random() - 0.5) * 10, -48 - Math.random() * 34, 0.22 + Math.random() * 0.16, Math.random() < 0.5 ? 6 : 7);
    }

    const ag = env.antigravityZone ?? null;
    this.inAntigravity = ag !== null;
    if (ag) {
      if (this.vy > 0) this.vy *= Math.exp(-2.4 * dt);
      if (this.vy > ag.maxUpVy) this.vy = Math.max(ag.maxUpVy, this.vy + ag.accelY * dt);
      this.grounded = false;
      if (Math.random() < 0.65) this.spawnP(grid.wrapX(this.x + (Math.random() - 0.5) * 8), this.y - 2 - Math.random() * 8, (Math.random() - 0.5) * 8, -40 - Math.random() * 28, 0.24 + Math.random() * 0.16, Math.random() < 0.45 ? 8 : 9);
    }

    this.moveHorizontal(this.vx * dt, grid);
    this.moveVertical(this.vy * dt, grid, input.moveX);

    if (!wasJetpacking && this.jetpacking) this.jetpackIgniteEvent = true;
    const landed = !wasGrounded && this.grounded;
    if (landed || (this.grounded && Math.abs(this.vx) > 12)) {
      this.stepAudioAccum += landed ? 0.3 : dt * (Math.abs(this.vx) / 48);
      if (this.stepAudioAccum >= 0.27) {
        this.stepAudioAccum = 0;
        const under = grid.get(Math.floor(this.x), Math.min(grid.height - 1, Math.floor(this.y + 1)));
        this.footstepAudioEvent =
          under === Material.THIN_ICE || under === Material.THICK_ICE || under === Material.RUIN_STONE || under === Material.BASALT || under === Material.GLASS || under === Material.BEDROCK
            ? 'crystal'
            : 'earth';
      }
    } else if (!this.grounded) {
      this.stepAudioAccum = 0.14;
    }
    if (hasThermal && landed && !this.jetpacking) this.fuel = Math.min(100, this.fuel + 18);
    if (landed && this.jumpBufferTimer > 0) this.performJump(gScale, deepW, shallowW);

    const nearTherm = hasThermal && (env.nearFuelSource || env.nearOxygenVent || this.inSteamUpdraft || (!this.grounded && this.fuel < 100 && isNearThermalAt(grid, this.x, this.y)));
    this.inThermalCharge = nearTherm && !this.grounded && this.fuel < 100;
    const rechargeMult = Math.min(3.2, (hasThermal ? 1.85 : 1) * (hasTB ? 2.0 : 1));
    if (!this.jetpacking && (this.grounded || env.nearFuelSource || env.nearOxygenVent)) {
      this.fuel = Math.min(100, this.fuel + (env.nearFuelSource ? 96 : env.nearOxygenVent ? 78 : 56) * rechargeMult * dt);
    } else if (!this.jetpacking && (nearTherm || hasTB)) {
      this.fuel = Math.min(100, this.fuel + Math.min(140, (nearTherm ? 76 * rechargeMult : 0) + (hasTB ? 28 : 0)) * dt);
    } else if (this.jetpacking && nearTherm) this.fuel = Math.min(100, this.fuel + 36 * dt);

    if (hasTB && !overcharged && Math.random() < 0.24) this.spawnP(grid.wrapX(this.x + (Math.random() - 0.5) * 6), this.y - 2 - Math.random() * 6, (Math.random() - 0.5) * 8, -18 - Math.random() * 14, 0.2 + Math.random() * 0.12, 10);
    if (hasGold && (this.jetpacking || (this.grounded && Math.abs(this.vx) > 20)) && Math.random() < 0.22) this.spawnP(grid.wrapX(this.x + (Math.random() - 0.5) * 6), this.y - 4 - Math.random() * 6, -this.vx * 0.12 + (Math.random() - 0.5) * 8, -6 - Math.random() * 10, 0.24 + Math.random() * 0.14, 11);

    const o2Mult = hasThermal ? 0.75 : 1;
    if (deepW && !env.nearOxygenVent) {
      this.oxygenStatus = 'water'; this.oxygen = Math.max(0, this.oxygen - 3.2 * o2Mult * dt);
      if (this.oxygen <= 0) return '水下屏息氧气耗尽 — 记忆回溯至篝火';
    } else if (env.nearOxygenVent) { this.oxygenStatus = 'vent'; this.oxygen = Math.min(100, this.oxygen + 38 * dt); }
    else if (env.hasPlanetAtmo && env.hasSurfaceAtmo) { this.oxygenStatus = 'surface'; this.oxygen = Math.min(100, this.oxygen + 36 * dt); }
    else {
      this.oxygenStatus = env.hasPlanetAtmo ? 'underground' : 'vacuum';
      this.oxygen = Math.max(0, this.oxygen - 1.1 * o2Mult * dt);
      if (this.oxygen <= 0) return env.hasPlanetAtmo ? '地下洞穴氧气耗尽 — 记忆回溯至篝火' : '外星无氧环境氧气耗尽 — 记忆回溯至篝火';
    }

    for (let i = this.pCount - 1; i >= 0; i--) {
      if ((this.pLife[i] -= dt) <= 0) {
        const last = --this.pCount;
        if (i !== last) { this.pX[i] = this.pX[last]; this.pY[i] = this.pY[last]; this.pVx[i] = this.pVx[last]; this.pVy[i] = this.pVy[last]; this.pLife[i] = this.pLife[last]; this.pColor[i] = this.pColor[last]; }
      } else { this.pX[i] = grid.wrapX(this.pX[i] + this.pVx[i] * dt); this.pY[i] += this.pVy[i] * dt; }
    }

    const nextAnim: AstronautAnimState = (this.jetpacking || !this.grounded) ? 'jump_jetpack' : Math.abs(rawMoveZ) > 0.12 ? (rawMoveZ > 0 ? 'walk_into_z' : 'walk_out_z') : input.gunFiring ? 'aim_fire' : Math.abs(this.vx) > 4 ? 'walk_side' : 'idle_side';
    this.animState = nextAnim;
    this.animator.update(dt, nextAnim, nextAnim === 'idle_side' ? 6 : 11);
    return null;
  }

  private updateDepthZ(dt: number, moveZ: number, slices: DepthSliceStack): CellularGrid {
    const cur = this.sliceZ;
    if (Math.abs(moveZ) > 0.12) {
      const sign = moveZ > 0 ? 1 : -1, tv = moveZ * Z_WALK_SPEED;
      this.vz = this.vz < tv ? Math.min(tv, this.vz + 18 * dt) : Math.max(tv, this.vz - 18 * dt);
      this.depthAnim += dt * 11 * Math.abs(moveZ);
      let nz = this.z + this.vz * dt;
      if (nz < 0) { nz = 0; this.vz = 0; } else if (nz > DEPTH_SLICE_COUNT - 1) { nz = DEPTH_SLICE_COUNT - 1; this.vz = 0; }
      const target = cur + sign;
      if (target >= 0 && target < DEPTH_SLICE_COUNT && (sign > 0 ? nz > cur + 0.18 : nz < cur - 0.18)) {
        const tg = slices.getSlice(target), dy = findClearSliceOffsetY(tg, this.x, this.y, this.height);
        if (dy === null) {
          this.z = cur + sign * 0.18; this.vz = 0; this.zBlockedTimer = 0.45; this.zBlockedDir = sign;
          if (this.zBlockCd <= 0) { this.zStepAudioEvent = 'blocked'; this.zBlockCd = 0.35; }
          slices.setActiveZ(cur); return slices.getSlice(cur);
        }
        this.z = nz;
        if (this.sliceZ !== cur) { this.y += dy; slices.setActiveZ(this.sliceZ); this.zStepAudioEvent = sign > 0 ? 'in' : 'out'; return tg; }
      } else this.z = nz;
    } else {
      this.vz = 0;
      const diff = cur - this.z;
      this.z = Math.abs(diff) < 0.005 ? cur : this.z + diff * (1 - Math.exp(-14 * dt));
    }
    slices.setActiveZ(this.sliceZ);
    return slices.getSlice(this.sliceZ);
  }

  public ensureSafePosition(grid: CellularGrid, fx: number, fy: number): boolean {
    const blk = (cx: number, by: number) => overlapsSolidAt(grid, cx, by) || isLavaAtBody(grid, cx, by);
    if (!blk(this.x, this.y)) return true;
    const rise = (cx: number, by: number) => {
      for (let up = 0; up <= 18; up++) {
        const ny = by - up;
        if (ny >= this.height + 2 && !blk(cx, ny)) { this.x = this.prevX = cx; this.y = this.prevY = ny; this.vx = this.vy = 0; return true; }
      }
      return false;
    };
    if (rise(this.x, this.y)) return true;
    for (let st = 0; st <= 10; st += 2) if (rise(grid.wrapX(fx + st), fy) || (st > 0 && rise(grid.wrapX(fx - st), fy))) return true;
    const sx = Math.round(grid.wrapX(fx)), sy = Math.round(fy);
    for (let py = Math.max(2, sy - this.height - 1); py < sy; py++) for (let px = sx - 4; px <= sx + 4; px++) if (grid.get(px, py) === Material.SAND) grid.set(px, py, Material.EMPTY);
    this.x = this.prevX = grid.wrapX(fx); this.y = this.prevY = fy; this.vx = this.vy = 0;
    return !overlapsSolidAt(grid, this.x, this.y);
  }

  private resolveEmbeddedOverlap(grid: CellularGrid, moveX: number): void {
    if (!overlapsSolidAt(grid, this.x, this.y)) return;
    const l = Math.floor(this.x - ASTRO_HALF_W), r = Math.floor(this.x + ASTRO_HALF_W - 0.01), t = Math.floor(this.y - ASTRO_HEIGHT), b = Math.floor(this.y - 0.001);
    const sands: Array<[number, number]> = [];
    for (let py = t; py <= b; py++) for (let px = l; px <= r; px++) if (grid.get(px, py) === Material.SAND) sands.push([px, py]);
    if (sands.length) {
      for (let up = 1; up <= 6; up++) if (this.y - up >= this.height + 2 && !overlapsSolidAt(grid, this.x, this.y - up)) { this.y -= up; return; }
      const pref = moveX !== 0 ? -Math.sign(moveX) : -this.facing;
      for (const [px, py] of sands) if (grid.get(px, py) === Material.SAND) relocateSandGrainAt(grid, px, py, l, r, t, b, pref);
      if (!overlapsSolidAt(grid, this.x, this.y)) return;
    }
    const dir = moveX !== 0 ? Math.sign(moveX) : this.facing;
    for (let rad = 1; rad <= 6; rad++) {
      for (const [ox, oy] of [[0, -rad], [dir * rad, -rad], [-dir * rad, -rad], [dir * rad, 0], [-dir * rad, 0], [0, rad], [dir * rad, rad], [-dir * rad, rad]]) {
        const nx = grid.wrapX(this.x + ox), ny = this.y + oy;
        if (ny >= this.height + 2 && ny < grid.height - 1 && !overlapsSolidAt(grid, nx, ny) && !isLavaAtBody(grid, nx, ny)) { this.x = nx; this.y = ny; return; }
      }
    }
  }

  private tryDisplaceAnkleSand(grid: CellularGrid, nx: number, by: number, dir: number): boolean {
    const l = Math.floor(nx - ASTRO_HALF_W), r = Math.floor(nx + ASTRO_HALF_W - 0.01), t = Math.floor(by - ASTRO_HEIGHT), b = Math.floor(by - 0.001), aT = Math.floor(by - 4);
    const sands: Array<[number, number]> = [];
    for (let py = t; py <= b; py++) for (let px = l; px <= r; px++) {
      if (!grid.isSolid(px, py)) continue;
      if (grid.get(px, py) !== Material.SAND || py < aT) return false;
      sands.push([px, py]);
    }
    if (!sands.length) return false;
    for (const [px, py] of sands) if (grid.get(px, py) === Material.SAND) relocateSandGrainAt(grid, px, py, l, r, t, b, -dir);
    return !overlapsSolidAt(grid, nx, by);
  }

  private moveHorizontal(dx: number, grid: CellularGrid): void {
    const steps = Math.ceil(Math.abs(dx)); if (!steps) return;
    const step = dx / steps, dir = Math.sign(dx);
    for (let i = 0; i < steps; i++) {
      const nx = grid.wrapX(this.x + step);
      if (!overlapsSolidAt(grid, nx, this.y)) { this.x = nx; continue; }
      let ok = false;
      for (let up = 1; up <= 4; up++) if (!overlapsSolidAt(grid, nx, this.y - up)) { this.x = nx; this.y -= up; ok = true; break; }
      if (!ok && this.tryDisplaceAnkleSand(grid, nx, this.y, dir)) { this.x = nx; this.vx *= 0.86; ok = true; }
      if (!ok && !this.grounded) {
        for (let dn = 1; dn <= 2; dn++) {
          const ny = this.y + dn;
          if (ny < grid.height - 1 && !overlapsSolidAt(grid, nx, ny) && grid.get(Math.floor(nx), Math.floor(ny - 2)) !== Material.LAVA && grid.get(Math.floor(nx), Math.floor(ny - 1)) !== Material.LAVA) {
            this.x = nx; this.y = ny; ok = true; break;
          }
        }
      }
      if (!ok) {
        const cur = countSolidOverlapsAt(grid, this.x, this.y);
        if (cur > 0 && countSolidOverlapsAt(grid, nx, this.y) < cur) { this.x = nx; continue; }
        this.vx = 0; break;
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

  public render(ctx: CanvasRenderingContext2D, w2s: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean }, aimAngle: number, rx = this.x, ry = this.y, golden = false, rz = this.z, camZ = this.z): void {
    for (let i = 0; i < this.pCount; i++) {
      const sp = w2s(this.pX[i], this.pY[i]); if (!sp.visible) continue;
      ctx.fillStyle = P_COLORS[this.pColor[i]];
      if (this.pVy[i] < -28) ctx.fillRect(sp.sx, sp.sy, 1, 3);
      else { const sz = this.pLife[i] > 0.14 ? 2 : 1; ctx.fillRect(sp.sx, sp.sy, sz, sz); }
    }
    const pos = w2s(rx, ry); if (!pos.visible) return;
    const dScale = Math.max(0.88, Math.min(1.12, 1 / (1 + (rz - camZ) * 0.11)));
    drawContactShadow(ctx, pos.sx, pos.sy + 0.3, (this.grounded ? 4.6 : 3.2) * dScale, (this.grounded ? 1.45 : 0.95) * dScale, this.grounded ? 0.44 : 0.2);
    const atlas = assets.getSpriteAtlas('astronaut');
    if (atlas && this.animator.draw(ctx, atlas, pos.sx, pos.sy, 18, this.facing, dScale, dScale)) {
      if (this.animState === 'aim_fire') {
        const sx = pos.sx + this.facing * 2.5 * dScale, sy = pos.sy - 8 * dScale;
        const gx = sx + Math.cos(aimAngle) * 5.2 * dScale, gy = sy + Math.sin(aimAngle) * 5.2 * dScale;
        ctx.fillStyle = '#b8ffff';
        ctx.fillRect(gx - 1, gy - 1, 2, 2);
      }
      drawAstronautStatusOverlay(ctx, pos.sx, pos.sy, this.coreOverchargeTimer, this.overchargeAnim, golden, this.goldenAnim, this.inSteamUpdraft, this.inAntigravity, this.inCoreBoost, dScale);
      return;
    }
    const fp = this.fallbackPose;
    fp.animState = this.animState; fp.facing = this.facing; fp.grounded = this.grounded; fp.vx = this.vx;
    fp.walkAnim = this.walkAnim; fp.depthAnim = this.depthAnim; fp.jetpacking = this.jetpacking;
    fp.inThermalCharge = this.inThermalCharge; fp.thermalBoostTimer = this.thermalBoostTimer;
    fp.coreOverchargeTimer = this.coreOverchargeTimer; fp.overchargeAnim = this.overchargeAnim;
    fp.goldenAnim = this.goldenAnim; fp.goldenResonance = golden; fp.inSteamUpdraft = this.inSteamUpdraft;
    fp.inAntigravity = this.inAntigravity; fp.inCoreBoost = this.inCoreBoost; fp.aimAngle = aimAngle; fp.depthScale = dScale;
    drawAstronautProceduralFallback(ctx, pos.sx, pos.sy, fp);
  }
}
