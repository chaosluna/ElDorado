import { GunMode } from '../core/types';
import { CellularGrid } from '../planet/cellularGrid';
import { isAncientProtected, isMeltable, isSolidForActor, isThickIce, isVacuumable, Material } from '../planet/materials';

interface FlyingGrain { kind: 'vacuum' | 'spray'; x: number; y: number; vx: number; vy: number; colorVar: number; life: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; color: string }

export interface GunFrameEvents { feedback: string | null; vacuumed: number; sprayed: number; meltedIce: number }
export interface AimProbeHit { wx: number; wy: number; material: Material; hit: boolean }

const canDeposit = (m: Material) => m === Material.EMPTY || m === Material.WATER || m === Material.STEAM || m === Material.FIRE;

function displaceWaterUp(grid: CellularGrid, sx: number, sy: number): void {
  for (let dy = 1; dy <= 18; dy++) {
    const ty = sy - dy;
    if (ty < 1) break;
    for (let sp = 0; sp <= 3; sp++) {
      for (const dx of sp === 0 ? [0] : [-sp, sp]) {
        const tx = grid.wrapX(sx + dx), m = grid.get(tx, ty);
        if (m === Material.EMPTY || m === Material.STEAM || m === Material.FIRE) { grid.set(tx, ty, Material.WATER); return; }
      }
    }
  }
}

function depositNear(gun: SamplingGun, grid: CellularGrid, cx: number, cy: number, colorVar: number): void {
  for (let r = 0; r <= 3; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const ty = cy + dy;
      if (ty < 0 || ty >= grid.height - 1) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (r > 0 && Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const tx = grid.wrapX(cx + dx), prev = grid.get(tx, ty);
        if (canDeposit(prev)) {
          grid.set(tx, ty, Material.SAND, colorVar);
          if (prev === Material.WATER) displaceWaterUp(grid, tx, ty);
          return;
        }
      }
    }
  }
  gun.sandStored = Math.min(gun.maxSand, gun.sandStored + 1);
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

  public get currentBeamEndX(): number { return this.beamEndX; }
  public get currentBeamEndY(): number { return this.beamEndY; }
  public get isBeamHittingAncient(): boolean { return this.beamHitAncient; }
  public get effectiveRange(): number { return this.resonantNozzle ? SamplingGun.UPGRADED_MAX_RANGE : SamplingGun.MAX_RANGE; }

  public setResonantNozzle(enabled: boolean): void {
    this.resonantNozzle = enabled;
    this.maxSand = enabled ? SamplingGun.UPGRADED_MAX_SAND : SamplingGun.BASE_MAX_SAND;
    if (this.sandStored > this.maxSand) this.sandStored = this.maxSand;
  }

  public reset(): void {
    this.sandStored = 60; this.grains = []; this.flyingVacuumCount = 0; this.sparks = [];
    this.sprayAccum = 0; this.isFiring = false; this.beamHitAncient = false;
    this.fullWarnCooldown = this.thickIceWarnCooldown = this.microSteamCooldown = 0;
  }

  public clearAirborneOnPlanetSwap(): void {
    for (const g of this.grains) {
      this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
      if (g.kind === 'vacuum') this.flyingVacuumCount = Math.max(0, this.flyingVacuumCount - 1);
    }
    this.grains = []; this.flyingVacuumCount = 0; this.sparks = [];
  }

  public update(dt: number, grid: CellularGrid, originX: number, originY: number, aimAngle: number, firing: boolean, mode: GunMode, gravityScale = 1): GunFrameEvents {
    this.isFiring = firing; this.activeFireMode = mode; this.beamHitAncient = false;
    if (this.fullWarnCooldown > 0) this.fullWarnCooldown -= dt;
    if (this.thickIceWarnCooldown > 0) this.thickIceWarnCooldown -= dt;
    if (this.microSteamCooldown > 0) this.microSteamCooldown -= dt;

    const events: GunFrameEvents = { feedback: null, vacuumed: 0, sprayed: 0, meltedIce: 0 };
    const dirX = Math.cos(aimAngle), dirY = Math.sin(aimAngle);
    const nozzleX = grid.wrapX(originX + dirX * 6), nozzleY = originY + dirY * 6;
    const maxRange = this.effectiveRange;
    this.beamEndX = grid.wrapX(nozzleX + dirX * maxRange);
    this.beamEndY = nozzleY + dirY * maxRange;

    if (firing) {
      if (mode === 'vacuum') {
        let pulled = 0;
        const maxPull = this.resonantNozzle ? 16 : 10;
        for (let dist = 2; dist <= maxRange + 6; dist += 1.5) {
          const bx = originX + dirX * dist, by = originY + dirY * dist;
          const r = Math.min(5, Math.floor(2 + dist * 0.08));
          let blocked = false;
          for (let oy = -r; oy <= r; oy++) {
            for (let ox = -r; ox <= r; ox++) {
              if (ox * ox + oy * oy > r * r + 1) continue;
              const cx = grid.wrapX(Math.floor(bx) + ox), cy = Math.floor(by) + oy;
              if (cy < 0 || cy >= grid.height) continue;
              const mat = grid.get(cx, cy);
              if (mat === Material.EMPTY) continue;
              if (isVacuumable(mat)) {
                if (this.sandStored + this.flyingVacuumCount < this.maxSand) {
                  if (pulled < maxPull) {
                    const cv = grid.colorVar[grid.index(cx, cy)];
                    grid.set(cx, cy, Material.EMPTY);
                    this.grains.push({ kind: 'vacuum', x: cx, y: cy, vx: 0, vy: 0, colorVar: cv, life: 0.45 });
                    this.flyingVacuumCount++; pulled++; events.vacuumed++;
                  }
                } else if (this.fullWarnCooldown <= 0) {
                  this.fullWarnCooldown = 3.5;
                  events.feedback = '采样仓已满！请切换 [喷射]（右键或 Q 键）将沙子喷到空处';
                }
              } else if (isMeltable(mat)) {
                const melted = grid.heatIce(cx, cy, this.resonantNozzle ? 28 : 14);
                if (melted) events.meltedIce++;
                if (melted || Math.random() < 0.08) this.sparks.push({ x: cx, y: cy, vx: (Math.random() - 0.5) * 28, vy: -16 - Math.random() * 20, life: 0.25, color: melted ? '#9efaff' : '#e6ffff' });
              } else if (mat === Material.WATER && this.microSteamCooldown <= 0 && cy > 1 && grid.get(cx, cy - 1) === Material.EMPTY && Math.random() < 0.22) {
                this.microSteamCooldown = 0.42;
                grid.set(cx, cy - 1, Material.STEAM, undefined, 26 + ((Math.random() * 10) | 0));
                this.sparks.push({ x: cx, y: cy - 1, vx: (Math.random() - 0.5) * 14, vy: -14 - Math.random() * 10, life: 0.22, color: '#c4f8ff' });
              } else if (ox === 0 && oy === 0 && (isThickIce(mat) || isSolidForActor(mat))) {
                blocked = true; this.beamEndX = cx; this.beamEndY = cy;
                const thick = isThickIce(mat), anc = !thick && (isAncientProtected(mat) || mat === Material.CRUMBLING_STONE);
                if (anc) this.beamHitAncient = true;
                if ((thick && Math.random() < 0.45) || (anc && Math.random() < 0.35)) {
                  this.sparks.push({ x: cx - dirX * 1.5, y: cy - dirY * 1.5, vx: -dirX * 26 + (Math.random() - 0.5) * 32, vy: -dirY * 26 - Math.random() * 22, life: thick ? 0.22 : 0.2, color: thick ? '#7cc8ff' : mat === Material.CRUMBLING_STONE ? '#a86cff' : '#ffd573' });
                }
                if (thick && this.thickIceWarnCooldown <= 0) {
                  this.thickIceWarnCooldown = 4.5;
                  events.feedback = '万年玄冰过厚，采样枪无法融化 — 需借助恒星近星点辐射';
                }
              }
            }
          }
          if (blocked) break;
        }
      } else {
        let spawnDist = 6;
        for (let d = 2; d <= 6; d++) {
          if (isSolidForActor(grid.get(Math.floor(originX + dirX * d), Math.floor(originY + dirY * d)))) { spawnDist = Math.max(1, d - 1); break; }
        }
        const sx = grid.wrapX(originX + dirX * spawnDist), sy = originY + dirY * spawnDist;
        this.sprayAccum += dt * (this.resonantNozzle ? 172.5 : 115);
        const cnt = Math.min(this.resonantNozzle ? 6 : 4, Math.floor(this.sprayAccum));
        this.sprayAccum -= cnt;
        for (let i = 0; i < cnt && this.sandStored > 0; i++) {
          this.sandStored--; events.sprayed++;
          const a = Math.atan2(dirY, dirX) + (Math.random() - 0.5) * 0.24, sp = 112 + Math.random() * 40;
          this.grains.push({ kind: 'spray', x: grid.wrapX(sx + Math.cos(a) * 1.5), y: sy + Math.sin(a) * 1.5, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, colorVar: (Math.random() * 255) | 0, life: 1.6 });
        }
        for (let dist = 2; dist <= Math.min(34, maxRange + 6); dist += 1.5) {
          const cx = grid.wrapX(Math.floor(originX + dirX * dist)), cy = Math.floor(originY + dirY * dist), mat = grid.get(cx, cy);
          if (isMeltable(mat)) { if (grid.heatIce(cx, cy, this.resonantNozzle ? 16 : 8)) events.meltedIce++; }
          else if (isSolidForActor(mat)) { this.beamEndX = cx; this.beamEndY = cy; break; }
        }
      }
    }

    for (let i = this.grains.length - 1; i >= 0; i--) {
      const g = this.grains[i];
      g.life -= dt;
      if (g.kind === 'vacuum') {
        const dx = grid.shortestDeltaX(g.x, nozzleX), dy = nozzleY - g.y, d = Math.hypot(dx, dy);
        if (d < 4 || g.life <= 0) {
          this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
          this.flyingVacuumCount = Math.max(0, this.flyingVacuumCount - 1);
          this.grains.splice(i, 1); continue;
        }
        const spd = this.resonantNozzle ? 210 : 155;
        g.x = grid.wrapX(g.x + (dx / d) * spd * dt); g.y += (dy / d) * spd * dt;
      } else {
        g.vy += 175 * gravityScale * dt;
        const tdx = g.vx * dt, tdy = g.vy * dt, steps = Math.max(1, Math.ceil(Math.max(Math.abs(tdx), Math.abs(tdy))));
        let curX = g.x, curY = g.y, dep = false, oob = false;
        for (let s = 0; s < steps; s++) {
          const nx = grid.wrapX(curX + tdx / steps), ny = curY + tdy / steps, iy = Math.floor(ny);
          if (iy < 0 || iy >= grid.height - 1) { oob = true; break; }
          if (isSolidForActor(grid.get(Math.floor(nx), iy))) { depositNear(this, grid, Math.floor(curX), Math.floor(curY), g.colorVar); dep = true; break; }
          curX = nx; curY = ny;
        }
        if (dep) { this.grains.splice(i, 1); continue; }
        if (oob || g.life <= 0) {
          const fy = Math.floor(curY);
          if (fy >= 0 && fy < grid.height - 1) depositNear(this, grid, Math.floor(curX), fy, g.colorVar);
          else this.sandStored = Math.min(this.maxSand, this.sandStored + 1);
          this.grains.splice(i, 1); continue;
        }
        g.x = curX; g.y = curY;
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x = grid.wrapX(s.x + s.vx * dt); s.y += s.vy * dt; s.vy += 60 * gravityScale * dt; s.life -= dt;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }
    return events;
  }

  public probeAimRay(grid: CellularGrid, originX: number, originY: number, aimAngle: number, maxRange = this.effectiveRange): AimProbeHit {
    const dirX = Math.cos(aimAngle), dirY = Math.sin(aimAngle), total = maxRange + 6;
    for (let d = 2; d <= total; d++) {
      const wx = grid.wrapX(originX + dirX * d), wy = originY + dirY * d, iy = Math.floor(wy);
      if (iy < 0 || iy >= grid.height) break;
      const mat = grid.get(Math.floor(wx), iy);
      if (mat !== Material.EMPTY && mat !== Material.STEAM && mat !== Material.FIRE) return { wx, wy, material: mat, hit: true };
    }
    return { wx: grid.wrapX(originX + dirX * total), wy: Math.max(0, Math.min(grid.height - 1, originY + dirY * total)), material: Material.EMPTY, hit: false };
  }

  public render(ctx: CanvasRenderingContext2D, w2s: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean }, originX: number, originY: number, aimAngle: number): void {
    const st = w2s(originX + Math.cos(aimAngle) * 3, originY + Math.sin(aimAngle) * 3), en = w2s(this.beamEndX, this.beamEndY);
    if (this.isFiring && st.visible) {
      const vac = this.activeFireMode === 'vacuum';
      ctx.save();
      ctx.strokeStyle = vac
        ? this.beamHitAncient ? 'rgba(255,214,110,.55)' : this.resonantNozzle ? 'rgba(130,252,255,.68)' : 'rgba(94,236,245,.5)'
        : this.resonantNozzle ? 'rgba(255,214,118,.6)' : 'rgba(248,196,98,.45)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(st.sx, st.sy); ctx.lineTo(en.sx, en.sy); ctx.stroke();
      ctx.fillStyle = vac ? 'rgba(110,248,255,.28)' : 'rgba(255,206,108,.25)';
      ctx.beginPath(); ctx.arc(en.sx, en.sy, vac ? 4 : 3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    for (const g of this.grains) { const sp = w2s(g.x, g.y); if (sp.visible) { ctx.fillStyle = g.kind === 'vacuum' ? '#ffe08a' : '#e6b85c'; ctx.fillRect(sp.sx, sp.sy, 1, 1); } }
    for (const s of this.sparks) { const sp = w2s(s.x, s.y); if (sp.visible) { ctx.fillStyle = s.color; ctx.fillRect(sp.sx, sp.sy, 1, 1); } }
  }
}
