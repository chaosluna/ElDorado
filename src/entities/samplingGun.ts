import { GunMode } from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import {
  isAncientProtected,
  isMeltable,
  isSolidForActor,
  isThickIce,
  isVacuumable,
  Material,
} from '../planet/materials';

interface FlyingGrain {
  kind: 'vacuum' | 'spray';
  x: number;
  y: number;
  vx: number;
  vy: number;
  colorVar: number;
  life: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export interface GunFrameEvents {
  feedback: string | null;
  vacuumed: number;
  sprayed: number;
  meltedIce: number;
}

export interface AimProbeHit {
  wx: number;
  wy: number;
  material: Material;
  hit: boolean;
}

export class SamplingGun {
  public static readonly MAX_RANGE = 48;
  public static readonly UPGRADED_MAX_RANGE = 60;
  public static readonly BASE_MAX_SAND = 800;
  public static readonly UPGRADED_MAX_SAND = 1200;
  public maxSand = SamplingGun.BASE_MAX_SAND;
  public sandStored = 60;
  public isFiring = false;
  public activeFireMode: GunMode = 'vacuum';

  private resonantNozzle = false;

  private grains: FlyingGrain[] = [];
  private flyingVacuumCount = 0;
  private sparks: Spark[] = [];
  private sprayAccum = 0;
  private beamEndX = 0;
  private beamEndY = 0;
  private beamHitAncient = false;
  private fullWarnCooldown = 0;
  private thickIceWarnCooldown = 0;
  private microSteamCooldown = 0;

  public get currentBeamEndX(): number {
    return this.beamEndX;
  }

  public get currentBeamEndY(): number {
    return this.beamEndY;
  }

  public get isBeamHittingAncient(): boolean {
    return this.beamHitAncient;
  }

  public get effectiveRange(): number {
    return this.resonantNozzle ? SamplingGun.UPGRADED_MAX_RANGE : SamplingGun.MAX_RANGE;
  }

  public setResonantNozzle(enabled: boolean): void {
    this.resonantNozzle = enabled;
    this.maxSand = enabled ? SamplingGun.UPGRADED_MAX_SAND : SamplingGun.BASE_MAX_SAND;
    if (this.sandStored > this.maxSand) {
      this.sandStored = this.maxSand;
    }
  }

  public reset(): void {
    this.sandStored = 60;
    this.grains = [];
    this.flyingVacuumCount = 0;
    this.sparks = [];
    this.sprayAccum = 0;
    this.isFiring = false;
    this.beamHitAncient = false;
    this.fullWarnCooldown = 0;
    this.thickIceWarnCooldown = 0;
    this.microSteamCooldown = 0;
  }

  public clearAirborneOnPlanetSwap(): void {
    // Return any in-flight grains cleanly to canister on planet transition so sand is conserved
    for (const g of this.grains) {
      this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
      if (g.kind === 'vacuum') {
        this.flyingVacuumCount = Math.max(0, this.flyingVacuumCount - 1);
      }
    }
    this.grains = [];
    this.flyingVacuumCount = 0;
    this.sparks = [];
  }

  /**
   * Updates sampling gun beams, vacuumed grains, sprayed grains, and thin-ice melting.
   */
  public update(
    dt: number,
    grid: CellularGrid,
    originX: number,
    originY: number,
    aimAngle: number,
    firing: boolean,
    mode: GunMode,
    gravityScale = 1
  ): GunFrameEvents {
    this.isFiring = firing;
    this.activeFireMode = mode;
    this.beamHitAncient = false;
    if (this.fullWarnCooldown > 0) this.fullWarnCooldown -= dt;
    if (this.thickIceWarnCooldown > 0) this.thickIceWarnCooldown -= dt;
    if (this.microSteamCooldown > 0) this.microSteamCooldown -= dt;

    const events: GunFrameEvents = {
      feedback: null,
      vacuumed: 0,
      sprayed: 0,
      meltedIce: 0,
    };

    const dirX = Math.cos(aimAngle);
    const dirY = Math.sin(aimAngle);
    const nozzleX = grid.wrapX(originX + dirX * 6);
    const nozzleY = originY + dirY * 6;

    const maxRange = this.effectiveRange;
    this.beamEndX = grid.wrapX(nozzleX + dirX * maxRange);
    this.beamEndY = nozzleY + dirY * maxRange;

    if (firing) {
      if (mode === 'vacuum') {
        this.performVacuumAndMelt(grid, originX, originY, dirX, dirY, maxRange + 6, events);
      } else {
        this.performSpray(dt, grid, originX, originY, dirX, dirY, maxRange + 6, events);
      }
    }

    // Update airborne grains (vacuumed grains flying into nozzle, sprayed grains arcing into terrain)
    for (let i = this.grains.length - 1; i >= 0; i--) {
      const g = this.grains[i];
      g.life -= dt;

      if (g.kind === 'vacuum') {
        const dx = grid.shortestDeltaX(g.x, nozzleX);
        const dy = nozzleY - g.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 4 || g.life <= 0) {
          this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
          this.flyingVacuumCount = Math.max(0, this.flyingVacuumCount - 1);
          this.grains.splice(i, 1);
          continue;
        }
        const speed = this.resonantNozzle ? 210 : 155;
        g.x = grid.wrapX(g.x + (dx / dist) * speed * dt);
        g.y += (dy / dist) * speed * dt;
      } else {
        // Spray grain follows parabolic arc scaled by effective gravity with sub-pixel ray stepping (prevents tunneling through thin walls)
        g.vy += 175 * gravityScale * dt;
        const totalDx = g.vx * dt;
        const totalDy = g.vy * dt;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(totalDx), Math.abs(totalDy))));
        const stepDx = totalDx / steps;
        const stepDy = totalDy / steps;

        let curX = g.x;
        let curY = g.y;
        let deposited = false;
        let outOfBounds = false;

        for (let s = 0; s < steps; s++) {
          const nextX = grid.wrapX(curX + stepDx);
          const nextY = curY + stepDy;
          const ix = Math.floor(nextX);
          const iy = Math.floor(nextY);

          if (iy < 0 || iy >= grid.height - 1) {
            outOfBounds = true;
            break;
          }

          if (isSolidForActor(grid.get(ix, iy))) {
            this.depositSandNear(grid, Math.floor(curX), Math.floor(curY), g.colorVar);
            deposited = true;
            break;
          }

          curX = nextX;
          curY = nextY;
        }

        if (deposited) {
          this.grains.splice(i, 1);
          continue;
        }

        if (outOfBounds || g.life <= 0) {
          const fx = Math.floor(curX);
          const fy = Math.floor(curY);
          if (fy >= 0 && fy < grid.height - 1) {
            this.depositSandNear(grid, fx, fy, g.colorVar);
          } else {
            this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
          }
          this.grains.splice(i, 1);
          continue;
        }

        g.x = curX;
        g.y = curY;
      }
    }

    // Update visual sparks (ice melt sparkles & ancient bedrock deflection sparks)
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x = grid.wrapX(s.x + s.vx * dt);
      s.y += s.vy * dt;
      s.vy += 60 * gravityScale * dt;
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
      }
    }

    return events;
  }

  private canDepositSand(mat: Material): boolean {
    return (
      mat === Material.EMPTY ||
      mat === Material.WATER ||
      mat === Material.STEAM ||
      mat === Material.FIRE
    );
  }

  /**
   * Deposits sprayed sand at the nearest open cell (radius 0..3) so grains are conserved and never vanish.
   * When depositing into WATER, displaces the water cell upward to the nearest open surface (Archimedes displacement!).
   */
  private depositSandNear(grid: CellularGrid, cx: number, cy: number, colorVar: number): void {
    for (let r = 0; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) {
        const ty = cy + dy;
        if (ty < 0 || ty >= grid.height - 1) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const tx = grid.wrapX(cx + dx);
          const prev = grid.get(tx, ty);
          if (this.canDepositSand(prev)) {
            grid.set(tx, ty, Material.SAND, colorVar);
            if (prev === Material.WATER) {
              this.displaceWaterUpward(grid, tx, ty);
            }
            return;
          }
        }
      }
    }
    // Fallback conservation: return grain to canister if completely embedded in solid stone
    this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
  }

  private displaceWaterUpward(grid: CellularGrid, sx: number, sy: number): void {
    for (let dy = 1; dy <= 18; dy++) {
      const ty = sy - dy;
      if (ty < 1) break;
      for (let spread = 0; spread <= 3; spread++) {
        const offsets = spread === 0 ? [0] : [-spread, spread];
        for (const dx of offsets) {
          const tx = grid.wrapX(sx + dx);
          const m = grid.get(tx, ty);
          if (m === Material.EMPTY || m === Material.STEAM || m === Material.FIRE) {
            grid.set(tx, ty, Material.WATER);
            return;
          }
        }
      }
    }
  }

  private performVacuumAndMelt(
    grid: CellularGrid,
    originX: number,
    originY: number,
    dirX: number,
    dirY: number,
    maxRange: number,
    events: GunFrameEvents
  ): void {
    let pulledCount = 0;
    const maxPullPerFrame = this.resonantNozzle ? 16 : 10;

    // Start from shoulder + 2px so point-blank thin ice walls / sand crusts are never skipped by nozzle overhang
    for (let dist = 2; dist <= maxRange; dist += 1.5) {
      const bx = originX + dirX * dist;
      const by = originY + dirY * dist;
      const coneRadius = Math.min(5, Math.floor(2 + dist * 0.08));

      let centerBlockedBySolid = false;

      for (let oy = -coneRadius; oy <= coneRadius; oy++) {
        for (let ox = -coneRadius; ox <= coneRadius; ox++) {
          if (ox * ox + oy * oy > coneRadius * coneRadius + 1) continue;
          const cx = grid.wrapX(Math.floor(bx) + ox);
          const cy = Math.floor(by) + oy;
          if (cy < 0 || cy >= grid.height) continue;

          const mat = grid.get(cx, cy);
          if (mat === Material.EMPTY) continue;

          // 1. Vacuum loose SAND only
          if (isVacuumable(mat)) {
            if (this.sandStored + this.flyingVacuumCount < this.maxSand) {
              if (pulledCount < maxPullPerFrame) {
                const idx = grid.index(cx, cy);
                const cv = grid.colorVar[idx];
                grid.set(cx, cy, Material.EMPTY);
                this.grains.push({
                  kind: 'vacuum',
                  x: cx,
                  y: cy,
                  vx: 0,
                  vy: 0,
                  colorVar: cv,
                  life: 0.45,
                });
                this.flyingVacuumCount += 1;
                pulledCount += 1;
                events.vacuumed += 1;
              }
            } else if (this.fullWarnCooldown <= 0) {
              this.fullWarnCooldown = 3.5;
              events.feedback = '采样仓已满！请切换 [喷射]（右键或 Q 键）将沙子喷到空处';
            }
            continue;
          }

          // 2. Melt THIN_ICE cleanly into WATER with sparkling thermal feedback (2x speed with Resonant Nozzle)
          if (isMeltable(mat)) {
            const melted = grid.heatIce(cx, cy, this.resonantNozzle ? 28 : 14);
            if (melted) events.meltedIce += 1;
            if (melted || Math.random() < 0.08) {
              this.sparks.push({
                x: cx,
                y: cy,
                vx: (Math.random() - 0.5) * 28,
                vy: -16 - Math.random() * 20,
                life: 0.25,
                color: melted ? '#9efaff' : '#e6ffff',
              });
            }
            continue;
          }

          // 2.5 Shallow surface WATER thermal micro-bubble / wisp feedback (strictly rate-limited: cannot cheese steam puzzles!)
          if (
            mat === Material.WATER &&
            this.microSteamCooldown <= 0 &&
            cy > 1 &&
            grid.get(cx, cy - 1) === Material.EMPTY &&
            Math.random() < 0.22
          ) {
            this.microSteamCooldown = 0.42; // max ~2.3 short-lived wisps/sec -> zero lift or steam-sensor cheese
            grid.set(cx, cy - 1, Material.STEAM, undefined, 26 + ((Math.random() * 10) | 0));
            this.sparks.push({
              x: cx,
              y: cy - 1,
              vx: (Math.random() - 0.5) * 14,
              vy: -14 - Math.random() * 10,
              life: 0.22,
              color: '#c4f8ff',
            });
            continue;
          }

          // 3. THICK_ICE resists sampling gun thermal beam — emit cold-blue sparks!
          if (ox === 0 && oy === 0 && isThickIce(mat)) {
            centerBlockedBySolid = true;
            this.beamEndX = cx;
            this.beamEndY = cy;
            if (Math.random() < 0.45) {
              this.sparks.push({
                x: cx - dirX * 1.5,
                y: cy - dirY * 1.5,
                vx: -dirX * 26 + (Math.random() - 0.5) * 32,
                vy: -dirY * 26 - Math.random() * 22,
                life: 0.22,
                color: '#7cc8ff',
              });
            }
            if (this.thickIceWarnCooldown <= 0) {
              this.thickIceWarnCooldown = 4.5;
              events.feedback = '万年玄冰过厚，采样枪无法融化 — 需借助恒星近星点辐射';
            }
            continue;
          }

          // 4. Ancient ruin / bedrock / ancient gate / terrain is NEVER damaged — emit deflection spark!
          if (ox === 0 && oy === 0 && isSolidForActor(mat)) {
            centerBlockedBySolid = true;
            this.beamEndX = cx;
            this.beamEndY = cy;
            if (isAncientProtected(mat) || mat === Material.CRUMBLING_STONE) {
              this.beamHitAncient = true;
              if (Math.random() < 0.35) {
                this.sparks.push({
                  x: cx - dirX * 1.5,
                  y: cy - dirY * 1.5,
                  vx: -dirX * 26 + (Math.random() - 0.5) * 32,
                  vy: -dirY * 26 - Math.random() * 22,
                  life: 0.2,
                  color: mat === Material.CRUMBLING_STONE ? '#a86cff' : '#ffd573',
                });
              }
            }
          }
        }
      }

      if (centerBlockedBySolid) break;
    }
  }

  private performSpray(
    dt: number,
    grid: CellularGrid,
    originX: number,
    originY: number,
    dirX: number,
    dirY: number,
    maxRange: number,
    events: GunFrameEvents
  ): void {
    // Spray stored sand grains out at ~115 grains/sec (spawn safely before any point-blank solid wall)
    let spawnDist = 6;
    for (let d = 2; d <= 6; d += 1) {
      if (isSolidForActor(grid.get(Math.floor(originX + dirX * d), Math.floor(originY + dirY * d)))) {
        spawnDist = Math.max(1, d - 1);
        break;
      }
    }
    const spawnX = grid.wrapX(originX + dirX * spawnDist);
    const spawnY = originY + dirY * spawnDist;

    this.sprayAccum += dt * (this.resonantNozzle ? 172.5 : 115);
    const count = Math.min(this.resonantNozzle ? 6 : 4, Math.floor(this.sprayAccum));
    this.sprayAccum -= count;

    for (let i = 0; i < count; i++) {
      if (this.sandStored <= 0) break;
      this.sandStored -= 1;
      events.sprayed += 1;
      const spread = (Math.random() - 0.5) * 0.24;
      const angle = Math.atan2(dirY, dirX) + spread;
      const speed = 112 + Math.random() * 40;
      this.grains.push({
        kind: 'spray',
        x: grid.wrapX(spawnX + Math.cos(angle) * 1.5),
        y: spawnY + Math.sin(angle) * 1.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        colorVar: (Math.random() * 255) | 0,
        life: 1.6,
      });
    }

    // Even when spraying / empty, gentle warm exhaust can soften close THIN_ICE (including point-blank)
    for (let dist = 2; dist <= Math.min(34, maxRange); dist += 1.5) {
      const cx = grid.wrapX(Math.floor(originX + dirX * dist));
      const cy = Math.floor(originY + dirY * dist);
      const mat = grid.get(cx, cy);
      if (isMeltable(mat)) {
        if (grid.heatIce(cx, cy, this.resonantNozzle ? 16 : 8)) events.meltedIce += 1;
      } else if (isSolidForActor(mat)) {
        this.beamEndX = cx;
        this.beamEndY = cy;
        break;
      }
    }
  }

  public probeAimRay(
    grid: CellularGrid,
    originX: number,
    originY: number,
    aimAngle: number,
    maxRange = this.effectiveRange
  ): AimProbeHit {
    const dirX = Math.cos(aimAngle);
    const dirY = Math.sin(aimAngle);
    const totalRange = maxRange + 6;

    for (let dist = 2; dist <= totalRange; dist += 1) {
      const wx = grid.wrapX(originX + dirX * dist);
      const wy = originY + dirY * dist;
      const iy = Math.floor(wy);
      if (iy < 0 || iy >= grid.height) break;
      const mat = grid.get(Math.floor(wx), iy);
      if (mat !== Material.EMPTY && mat !== Material.STEAM && mat !== Material.FIRE) {
        return { wx, wy, material: mat, hit: true };
      }
    }

    return {
      wx: grid.wrapX(originX + dirX * totalRange),
      wy: Math.max(0, Math.min(grid.height - 1, originY + dirY * totalRange)),
      material: Material.EMPTY,
      hit: false,
    };
  }

  public render(
    ctx: CanvasRenderingContext2D,
    worldToScreen: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean },
    originX: number,
    originY: number,
    aimAngle: number
  ): void {
    const start = worldToScreen(originX + Math.cos(aimAngle) * 3, originY + Math.sin(aimAngle) * 3);
    const end = worldToScreen(this.beamEndX, this.beamEndY);

    if (this.isFiring && start.visible) {
      const isVac = this.activeFireMode === 'vacuum';
      ctx.save();
      ctx.strokeStyle = isVac
        ? this.beamHitAncient
          ? 'rgba(255, 214, 110, 0.55)'
          : this.resonantNozzle
            ? 'rgba(130, 252, 255, 0.68)'
            : 'rgba(94, 236, 245, 0.5)'
        : this.resonantNozzle
          ? 'rgba(255, 214, 118, 0.6)'
          : 'rgba(248, 196, 98, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(start.sx, start.sy);
      ctx.lineTo(end.sx, end.sy);
      ctx.stroke();

      ctx.fillStyle = isVac ? 'rgba(110, 248, 255, 0.28)' : 'rgba(255, 206, 108, 0.25)';
      ctx.beginPath();
      ctx.arc(end.sx, end.sy, isVac ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const g of this.grains) {
      const sp = worldToScreen(g.x, g.y);
      if (!sp.visible) continue;
      ctx.fillStyle = g.kind === 'vacuum' ? '#ffe08a' : '#e6b85c';
      ctx.fillRect(sp.sx, sp.sy, 1, 1);
    }

    for (const s of this.sparks) {
      const sp = worldToScreen(s.x, s.y);
      if (!sp.visible) continue;
      ctx.fillStyle = s.color;
      ctx.fillRect(sp.sx, sp.sy, 1, 1);
    }
  }
}
