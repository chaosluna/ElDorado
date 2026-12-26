import { LOOP_DURATION_SECONDS, TIMELINE_WINDOWS } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from '../planet/cellularGrid';
import type { SkyAtmosphereState } from '../planet/lighting';
import { isSolidForActor, Material, packABGR } from '../planet/materials';
import { getSensorKind } from '../planet/mechanisms';
import { PlanetId, PlanetInstanceMeta, WorldToScreenFn } from '../planet/planetTypes';
import { PlanetWorld } from '../planet/planetWorld';

export const BEACON_VIEW_W = 64;
export const BEACON_VIEW_H = 48;

export type ScoutBeaconState = 'flying' | 'attached' | 'floating' | 'buried';

export interface BeaconTelemetrySummary {
  localStatus: string;
  spaceTag: string;
  alert: boolean;
}

const NO_STARS: never[] = [];
type ScanOut = { solid3: boolean; support: boolean; lava: boolean; sand: number; water: number };

const mkSummary = (tag: string, local = tag, alert = false): BeaconTelemetrySummary => ({
  localStatus: local,
  spaceTag: `📡 ${tag}`,
  alert,
});

function scanArea(grid: CellularGrid, cx: number, cy: number, o: ScanOut): ScanOut {
  let solid3 = false, support = false, lava = false, sand = 0, water = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const m = grid.get(cx + dx, cy + dy);
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (m === Material.LAVA && ax + ay < 4) lava = true;
      else if (m === Material.WATER) { if (ax <= 1 && dy >= -1) water++; }
      else if (isSolidForActor(m)) {
        if (m === Material.SAND) sand++;
        support = true;
        if (ax <= 1 && ay <= 1) solid3 = true;
      }
    }
  }
  o.solid3 = solid3; o.support = support; o.lava = lava; o.sand = sand; o.water = water;
  return o;
}

function sampleWaterLevel(grid: CellularGrid, ix: number, iy: number, dir: number): number {
  let lvl = 0, open = false;
  for (let dy = 2; dy >= -2; dy--) {
    const py = iy + dy;
    let m = grid.get(ix + dir * 2, py);
    if (!isSolidForActor(m)) {
      m = grid.get(ix + dir * 3, py);
      if (!isSolidForActor(m)) m = grid.get(ix + dir * 4, py);
    }
    if (m === Material.WATER) { lvl++; open = true; }
    else if (!open && isSolidForActor(m)) lvl++;
    else open = true;
  }
  return lvl;
}

function nearMat(grid: CellularGrid, cx: number, cy: number, target: Material, r: number): boolean {
  for (let dy = -r; dy <= r; dy += 2)
    for (let dx = -r; dx <= r; dx += 2) if (grid.get(cx + dx, cy + dy) === target) return true;
  return false;
}

function findNearestLightSensor(grid: CellularGrid, meta: PlanetInstanceMeta, bx: number, by: number, maxDist: number) {
  let best = null, bestD2 = maxDist * maxDist;
  for (const s of meta.sensors) {
    if (s.sensorKind !== 'light') continue;
    const dx = grid.shortestDeltaX(s.x + s.w * 0.5, bx), dy = by - (s.y + s.h * 0.5);
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestD2) { bestD2 = d2; best = s; }
  }
  return best;
}

function evalTelemetry(
  b: ScoutBeacon,
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  heat: number,
  elapsed: number,
  remote: boolean,
  lastSyncedElapsed: number,
  scanOut: ScanOut
): BeaconTelemetrySummary {
  const ix = Math.round(b.x), iy = Math.round(b.y);
  if (!remote) {
    const e = scanArea(grid, ix, iy, scanOut);
    if (e.sand >= 5) b.state = 'buried';
    else if (e.water >= 2 && b.state !== 'flying') b.state = 'floating';
    else if (b.state === 'buried') b.state = e.support ? 'attached' : 'flying';
  }

  const s = PlanetWorld.findNearestBox(grid, meta.sensors, b.x, b.y, 28) ?? findNearestLightSensor(grid, meta, b.x, b.y, 68);
  if (s) {
    const kind = getSensorKind(s);
    if (kind === 'light') {
      if (b.state === 'buried') return mkSummary('光敏失光', '⚠ 信标已埋没 · 光敏熄灭', true);
      const pct = Math.round(s.ratio * 100), label = s.label ?? '光敏晶皿';
      return s.active ? mkSummary('光敏就绪', `✦ ${label} ${pct}% · 已激活`) : mkSummary(`光敏 ${pct}%`, `${label} ${pct}% · 需信标强光`);
    }
    let estCount = s.count, estActive = s.active;
    if (remote && meta.planetId === 'hourglass' && s.id === 'hg_sand_scale' && elapsed > lastSyncedElapsed) {
      const clamp = (v: number) => Math.max(0, Math.min(LOOP_DURATION_SECONDS, v));
      const nat = (v: number) => Math.min(310, Math.floor(Math.floor(clamp(v) * 28) * 0.085));
      estCount = Math.min(s.threshold, s.count + Math.max(0, nat(elapsed) - nat(lastSyncedElapsed)));
      if (estCount >= s.threshold) estActive = true;
    }
    const pct = remote ? Math.min(100, Math.round((estCount / Math.max(1, s.threshold)) * 100)) : Math.round(s.ratio * 100);
    const shortKind = kind === 'water' ? '水感皿' : kind === 'steam' ? '汽压皿' : '感应皿';
    const txt = `${s.label ?? shortKind} ${pct}% (${Math.min(estCount, s.threshold)}/${s.threshold})`;
    return estActive ? mkSummary(`${shortKind}就绪`, `✦ ${txt}`) : mkSummary(`${shortKind} ${pct}%`, txt);
  }

  const pid = meta.planetId;
  if (pid === 'hourglass') {
    if (b.state === 'buried') return mkSummary(ix < 700 && iy >= 184 && iy <= 228 ? '下殿已沙满' : '已埋没', '⚠ 已被流沙掩埋', true);
    if (iy >= 641) return mkSummary('地心微重带');
    if (iy >= 229) return mkSummary('深沙暗窟在线');
    if (ix >= 720) return mkSummary('风蚀前哨在线');
    if (ix >= 530 && ix <= 660 && iy <= 120) {
      if (remote && elapsed >= 108) return mkSummary('漏斗塔已显露');
      let n = 0;
      for (let y = 58; y <= 84; y += 6)
        for (let x = 584; x <= 612; x += 7) if (grid.get(x, y) === Material.SAND) n++;
      return mkSummary(n <= 1 ? '漏斗塔已显露' : '沙丘封锁中');
    }
    if (ix < 700 && iy >= (remote ? 184 : 186) && iy <= 228) {
      if (remote && ((elapsed >= 66 && iy >= 196) || (elapsed >= 58 && ix >= 274 && ix <= 416 && iy >= 200))) {
        return mkSummary('下殿已沙满', '⚠ 已被流沙掩埋', true);
      }
      return mkSummary(elapsed >= 52 ? '下殿沙升中' : '下殿畅通');
    }
  } else if (pid === 'comet') {
    if (iy >= 589) return mkSummary('地心微重带');
    if (iy >= 233) return mkSummary('深冰暗窟在线');
    if (ix >= 640) return mkSummary('暗面星象台在线');
    if (meta.extras.fissureMelted || (remote && elapsed >= 79.3)) return mkSummary('北裂隙已融通');
    if (heat >= 0.65) return mkSummary('玄冰融化中');
    if (nearMat(grid, ix, iy, Material.THICK_ICE, 14)) return mkSummary('玄冰封锁中');
  } else if (pid === 'hollow') {
    if (iy >= 589) return mkSummary('地心微重带');
    if (iy >= 239) return mkSummary('深地幔暗环在线');
    if (ix >= 640) return mkSummary('外环残桥在线');
    const onBridge = ix >= 190 && ix <= 450 && iy <= 145;
    if (onBridge && elapsed >= TIMELINE_WINDOWS.hollowDebrisOpenSec) {
      return mkSummary('封匣已抛射至外环残骸带', '✦ 封匣已抛射至外环残骸带', true);
    }
    if (meta.extras.bridgeCollapsed || (remote && elapsed >= TIMELINE_WINDOWS.hollowBridgeCollapseSec)) {
      return mkSummary('悬桥已崩 · 裂隙敞开', remote ? '✦ 1:45 悬桥已崩 · 圣殿裂隙敞开' : '✦ 悬桥已崩塌 · 圣殿裂隙敞开', true);
    }
    if (ix >= 190 && ix <= 450 && iy <= 115) return mkSummary(elapsed >= 75 ? '悬桥蚀裂中' : '悬桥尚稳');
    if (!remote) {
      if (ix >= 510 && ix <= 580 && iy >= 104 && iy <= 148) return mkSummary('暗腔已照亮', '✦ 暗腔视野已照亮');
      if (iy >= 150) return mkSummary('奇点圣殿在线');
    }
  }

  if (b.state === 'buried') return mkSummary('已埋没', '⚠ 已被流沙掩埋', true);
  if (b.state === 'floating') return mkSummary('水面漂浮');
  const d = PlanetWorld.findNearestBox(grid, meta.doors, b.x, b.y, 26);
  if (d) return mkSummary(d.open ? '光门已开启' : '光门闭合');
  if (nearMat(grid, ix, iy, Material.LAVA, 16)) return mkSummary('邻近熔岩', '⚠ 邻近熔岩', true);
  return mkSummary(b.state === 'flying' ? '定位中' : '信标在线');
}

export class ScoutBeacon {
  public active = false;
  public planetId: PlanetId | null = null;
  public x = 0;
  public y = 0;
  public prevX = 0;
  public prevY = 0;
  public vx = 0;
  public vy = 0;
  public state: ScoutBeaconState = 'flying';
  public cooldown = 0;
  private bob = 0;
  private readonly scanOut: ScanOut = { solid3: false, support: false, lava: false, sand: 0, water: 0 };

  public reset(): void { this.recall(); this.cooldown = 0; }
  public recall(): void { this.active = false; this.planetId = null; this.vx = this.vy = this.bob = 0; this.state = 'flying'; }
  public tickCooldown(dt: number): void { if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt); }

  public deploy(pid: PlanetId, ox: number, oy: number, angle: number, grid: CellularGrid): boolean {
    if (this.cooldown > 0) return false;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let sx = grid.wrapX(ox), sy = Math.max(2, Math.min(grid.height - 3, oy));
    for (let d = 1; d <= 5; d++) {
      const tx = grid.wrapX(ox + dx * d), ty = Math.max(2, Math.min(grid.height - 3, oy + dy * d));
      if (scanArea(grid, Math.round(tx), Math.round(ty), this.scanOut).solid3) break;
      sx = tx; sy = ty;
    }
    this.active = true; this.planetId = pid;
    this.x = this.prevX = sx; this.y = this.prevY = sy;
    this.vx = dx * 136; this.vy = dy * 136 - 20;
    this.state = 'flying'; this.bob = 0;
    return true;
  }

  public updateOnPlanet(dt: number, grid: CellularGrid, gravityScale: number): boolean {
    this.tickCooldown(dt);
    if (!this.active) return false;
    this.prevX = this.x; this.prevY = this.y;
    const melt = () => { this.recall(); this.cooldown = 2; return true; };

    if (this.state === 'flying') {
      this.vy = Math.min(220, this.vy + 210 * gravityScale * dt);
      const dx = this.vx * dt, dy = this.vy * dt;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
      for (let s = 0; s < steps; s++) {
        const nx = grid.wrapX(this.x + dx / steps), ny = this.y + dy / steps;
        if (ny < 2 || ny > grid.height - 3) { this.vx = this.vy = 0; this.state = 'attached'; break; }
        const e = scanArea(grid, Math.round(nx), Math.round(ny), this.scanOut);
        if (e.lava) return melt();
        if (e.solid3) { this.vx = this.vy = 0; this.state = 'attached'; break; }
        this.x = nx; this.y = ny;
        if (e.water >= 2) { this.vx = Math.max(-44, Math.min(44, this.vx * 0.42)); this.vy = 0; this.state = 'floating'; break; }
      }
      if (this.state === 'flying') return false;
    }

    const ix = Math.round(this.x), iy = Math.round(this.y);
    const e = scanArea(grid, ix, iy, this.scanOut);
    if (e.lava) return melt();
    if (e.sand >= 5) { this.state = 'buried'; this.vx = this.vy = 0; }
    else if (e.water >= 2) {
      this.state = 'floating';
      this.bob += dt * 4.5;
      const dl = sampleWaterLevel(grid, ix, iy, -1) - sampleWaterLevel(grid, ix, iy, 1);
      if (dl !== 0) this.vx += (dl > 0 ? 28 : -28) * dt;
      this.vx = Math.max(-36, Math.min(36, this.vx * Math.exp(-0.55 * dt)));
      if (Math.abs(this.vx) > 0.6) {
        const nx = grid.wrapX(this.x + this.vx * dt), nix = Math.round(nx);
        if (!scanArea(grid, nix, iy, this.scanOut).solid3) this.x = nx;
        else if (grid.get(nix, iy + 1) === Material.WATER && !scanArea(grid, nix, iy + 1, this.scanOut).solid3) {
          this.x = nx; this.y = Math.min(grid.height - 3, this.y + 1);
        } else this.vx *= -0.15;
      }
      const cix = Math.round(this.x);
      if (grid.get(cix, iy - 1) === Material.WATER && !scanArea(grid, cix, iy - 1, this.scanOut).solid3) this.y = Math.max(2, this.y - 18 * dt);
      else if (grid.get(cix, iy + 2) === Material.EMPTY) this.y = Math.min(grid.height - 3, this.y + 24 * dt);
    } else if (!e.support) { this.state = 'flying'; this.vx = 0; this.vy = 10; }
    else this.state = 'attached';
    return false;
  }

  public evaluateTelemetry(grid: CellularGrid, meta: PlanetInstanceMeta, heat: number, elapsed: number): BeaconTelemetrySummary {
    return evalTelemetry(this, grid, meta, heat, elapsed, false, elapsed, this.scanOut);
  }

  public evaluateRemoteTelemetry(grid: CellularGrid, meta: PlanetInstanceMeta, heat: number, elapsed: number, lastSyncedElapsed: number): BeaconTelemetrySummary {
    return evalTelemetry(this, grid, meta, heat, elapsed, true, lastSyncedElapsed, this.scanOut);
  }

  public renderPeriscope(buf32: Uint32Array, grid: CellularGrid, theme: PlanetRenderTheme, tick: number, progress: number, atmosphere?: SkyAtmosphereState): void {
    grid.renderViewport(buf32, BEACON_VIEW_W, BEACON_VIEW_H, Math.round(this.x) - 32, Math.round(this.y) - 24, tick, progress, NO_STARS, theme, atmosphere);
    const m = 24 * BEACON_VIEW_W + 32, b = (tick & 15) < 8;
    buf32[m] = this.state === 'buried' ? packABGR(b ? 255 : 214, b ? 190 : 120, 64) : packABGR(115, b ? 252 : 225, b ? 255 : 180);
    buf32[m - 1] = buf32[m + 1] = buf32[m - BEACON_VIEW_W] = buf32[m + BEACON_VIEW_W] = packABGR(220, 236, 252);
  }

  public render(ctx: CanvasRenderingContext2D, w2s: WorldToScreenFn, tick: number, alpha = 1, grid?: CellularGrid): void {
    if (!this.active) return;
    const rx = grid ? grid.wrapX(this.prevX + grid.shortestDeltaX(this.prevX, this.x) * alpha) : this.x;
    const sp = w2s(rx, this.prevY + (this.y - this.prevY) * alpha + (this.state === 'floating' ? Math.sin(this.bob) * 0.85 : 0));
    if (!sp.visible) return;
    const { sx, sy } = sp;
    const pt = (tick % 54) / 54;
    if (pt < 0.72) {
      ctx.strokeStyle = `rgba(${this.state === 'buried' ? '255,184,78' : '94,240,248'},${((1 - pt / 0.72) * 0.5).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(sx, sy, 2 + pt * 9, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#334663'; ctx.fillRect(sx - 1, sy - 1, 3, 3);
    ctx.fillStyle = '#d4e4f7'; ctx.fillRect(sx - 1, sy, 3, 1); ctx.fillRect(sx, sy - 1, 1, 3);
    const b = (tick & 20) < 12;
    ctx.fillStyle = this.state === 'buried' ? (b ? '#ffbe55' : '#c96f24') : b ? '#69f0ae' : '#5ee6e6';
    ctx.fillRect(sx, sy, 1, 1); ctx.fillRect(sx, sy - 2, 1, 1);
  }
}
