import { assets } from '../assets/assetManager';
import { drawEntitySpriteIfReady } from '../assets/spriteAnimator';
import { LoopPhase, QualityTier, UPGRADE_BIT_NOZZLE, UPGRADE_BIT_THERMAL, UPGRADE_BIT_THRUSTER } from '../core/types';
import { ScoutBeaconState } from '../entities/scoutBeacon';
import { CellularGrid, GridStepViewport, StarDot } from './cellularGrid';
import { CrossSlicePortal, DEFAULT_SLICE_Z, DEPTH_SLICE_COUNT, DepthSliceStack } from './depthSlices';
import { createPlanetLightingSystem, DynamicLightContext, PlanetLightingSystem, SkyAtmosphereState } from './lighting';
import { Material } from './materials';
import { applyDoorToGrid, drawRadialGlow, drawRects, evaluateMechanisms, getSensorKind, MechanismEvents, renderMechanisms } from './mechanisms';
import { PlanetManager } from './planetManager';
import {
  AntigravityZone, CoreTransitZone, GridDoor, isHiddenHollowInteractable, OxygenVent,
  PixelSensorRegion, PlanetDefinition, PlanetId, PlanetInstanceMeta, PlanetInteractable, PlanetRenderState, ThermalCrystal,
} from './planetTypes';

export const VIEW_W = 320, VIEW_H = 180;
const OVERSCAN = 2, OFF_W = VIEW_W + OVERSCAN, OFF_H = VIEW_H + OVERSCAN;

export interface PlanetOffscreenFrame { canvas: HTMLCanvasElement; offW: number; offH: number; fracX: number; fracY: number }
export type TelemetryTone = 'sensor' | 'sensor-water' | 'sensor-steam' | 'sensor-light' | 'sand' | 'water' | 'steam' | 'ice' | 'thick-ice' | 'basalt' | 'lava' | 'gate' | 'core-seal';
export interface MicroTelemetrySample { text: string; tone: TelemetryTone }
export interface OverchargeGuideTarget { active: boolean; x: number; y: number; kind: 0 | 1 | 2 }
export interface OverchargePulseResult { meltedIce: number; movedSand: number; steamSpawned: number }

export function isInsideSensorZone(grid: CellularGrid, px: number, py: number, sensors?: readonly PixelSensorRegion[]): boolean {
  if (!sensors) return false;
  for (let i = 0; i < sensors.length; i++) {
    const s = sensors[i];
    if (py >= s.y - 4 && py < s.y + s.h + 4 && Math.abs(grid.shortestDeltaX(px, s.x + s.w * 0.5)) <= s.w * 0.5 + 4) return true;
  }
  return false;
}

export function tryLiftSand(grid: CellularGrid, px: number, py: number, tx: number, ty: number, sensors?: readonly PixelSensorRegion[]): boolean {
  if (ty < 1 || grid.get(tx, ty) !== Material.EMPTY || isInsideSensorZone(grid, tx, ty, sensors)) return false;
  const cv = grid.colorVar[grid.index(px, py)];
  grid.set(px, py, Material.EMPTY);
  grid.set(tx, ty, Material.SAND, cv);
  return true;
}

export function applyOverchargeThermalPulse(grid: CellularGrid, cx: number, cy: number, sensors?: readonly PixelSensorRegion[]): OverchargePulseResult {
  const ox = Math.floor(cx), oy = Math.floor(cy - 7), h = grid.height;
  let meltedIce = 0, movedSand = 0, steamSpawned = 0;
  for (let dy = -12; dy <= 12; dy++) {
    const py = oy + dy;
    if (py < 1 || py >= h - 1) continue;
    for (let dx = -12; dx <= 12; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > 144) continue;
      const px = grid.wrapX(ox + dx), m = grid.get(px, py);
      if (m === Material.THIN_ICE) { if (grid.heatIce(px, py, 100)) meltedIce++; }
      else if (m === Material.WATER && d2 <= 100 && steamSpawned < 6 && grid.get(px, py - 1) === Material.EMPTY) { grid.set(px, py - 1, Material.STEAM, undefined, 36); steamSpawned++; }
      else if (m === Material.SAND && d2 <= 121 && movedSand < 8 && py > 1 && grid.get(px, py - 1) === Material.EMPTY && !isInsideSensorZone(grid, px, py, sensors)) {
        const outX = dx < 0 ? -1 : dx > 0 ? 1 : (px & 1) ? -1 : 1;
        for (let s = 0; s < 4; s++) {
          if (tryLiftSand(grid, px, py, grid.wrapX(px + (s === 0 ? outX * 2 : s < 3 ? outX : 0)), py - (s < 2 ? 2 : 1), sensors)) { movedSand++; break; }
        }
      }
    }
  }
  return { meltedIce, movedSand, steamSpawned };
}

const KEY_MAT_TEL: Partial<Record<Material, MicroTelemetrySample>> = {
  [Material.SAND]: { text: '金沙 · 可吸取 / 喷射筑堤', tone: 'sand' },
  [Material.WATER]: { text: '液态水 · 遇熔岩凝桥生蒸汽 / 蓄水触发水感皿', tone: 'water' },
  [Material.STEAM]: { text: '蒸汽 · 上升浮力 / 驱动汽压皿', tone: 'steam' },
  [Material.THIN_ICE]: { text: '薄冰 · 采样枪可融化', tone: 'ice' },
  [Material.THICK_ICE]: { text: '万年玄冰 · 需近星点恒星辐射', tone: 'thick-ice' },
  [Material.BASALT]: { text: '玄武岩 · 水岩凝固桥体', tone: 'basalt' },
  [Material.LAVA]: { text: '熔岩 · 遇水凝固生蒸汽', tone: 'lava' },
  [Material.ANCIENT_GATE]: { text: '古代光门 · 需机关或雕像解封', tone: 'gate' },
  [Material.CRUMBLING_STONE]: { text: '脆蚀古岩 · 熔岩滴蚀崩碎，喷沙或凝玄武岩可护桥', tone: 'lava' },
};

const PARKED_SHIP_CMDS = ['#687990', -12, -6, 3, 6, 9, -6, 3, 6, -14, -1, 6, 1, 8, -1, 6, 1, '#3a4658', -5, -5, 10, 4, '#9aa8ba', -10, -20, 20, 15, '#b46f3c', -9, -15, 18, 6, '#ced9e8', -7, -25, 14, 5, -4, -29, 8, 4, -1, -33, 2, 4, '#244768', -5, -22, 10, 6, '#6ef2ff', -4, -21, 5, 3];
const OXYGEN_VENT_CMDS = ['#475976', -4, -3, 8, 3, '#36d6cc', -3, -6, 2, 4, 1, -5, 2, 3, '#9cfcff', -1, -8, 2, 5];
const THERMAL_BASE_CMDS = ['#3d2e33', -3, -2, 6, 2, '#5c4549', -2, -2, 4, 1];
const THERMAL_OUTER = [-3, -5, 7, 3, -2, -7, 5, 5, -1, -9, 3, 2];
const THERMAL_INNER = [-1, -8, 3, 5, -2, -6, 5, 2, '#fff6cc', 0, -7, 1, 3, -1, -6, 3, 1];

interface SliceSurface { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; img: ImageData; buf: Uint32Array }

function mkSurface(w: number, h: number, alpha: boolean): SliceSurface {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', alpha ? undefined : { alpha: false })!;
  ctx.imageSmoothingEnabled = false;
  const img = ctx.createImageData(w, h);
  return { canvas, ctx, img, buf: new Uint32Array(img.data.buffer) };
}
function resizeSurface(s: SliceSurface, w: number, h: number): void {
  s.canvas.width = w; s.canvas.height = h; s.ctx.imageSmoothingEnabled = false;
  s.img = s.ctx.createImageData(w, h); s.buf = new Uint32Array(s.img.data.buffer);
}
function mkFgFade(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d');
  if (g) {
    const gr = g.createRadialGradient(48, 48, 7.68, 48, 48, 48);
    gr.addColorStop(0, 'rgba(255,255,255,.96)'); gr.addColorStop(0.55, 'rgba(255,255,255,.72)');
    gr.addColorStop(0.82, 'rgba(255,255,255,.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
  }
  return c;
}

export class PlanetWorld {
  public readonly manager: PlanetManager;
  public viewW = VIEW_W; public viewH = VIEW_H;
  public camX = 0; public camY = 16; public prevCamX = 0; public prevCamY = 16; public renderCamX = 0; public renderCamY = 16;
  public cameraZ: number = DEFAULT_SLICE_Z; public prevCameraZ: number = DEFAULT_SLICE_Z; public renderCamZ: number = DEFAULT_SLICE_Z;
  public animTick = 0;
  public qualityTier: QualityTier = 'high';

  private readonly stars: StarDot[];
  private readonly mainSurf: SliceSurface;
  private readonly auxSurf: SliceSurface;
  private readonly fgSurf: SliceSurface;
  private readonly fgFadeSprite: HTMLCanvasElement;
  private readonly lighting: PlanetLightingSystem;
  private readonly renderState: PlanetRenderState;
  private readonly stepViewport: GridStepViewport = { camX: 0, camY: 0, viewW: VIEW_W, viewH: VIEW_H };
  private readonly guideTargetOut: OverchargeGuideTarget = { active: false, x: 0, y: 0, kind: 0 };
  private offW = OFF_W; private offH = OFF_H;

  constructor(manager?: PlanetManager) {
    this.manager = manager ?? new PlanetManager();
    this.mainSurf = mkSurface(OFF_W, OFF_H, false);
    this.auxSurf = mkSurface(OFF_W, OFF_H, true);
    this.fgSurf = mkSurface(OFF_W, OFF_H, true);
    this.fgFadeSprite = mkFgFade();
    this.lighting = createPlanetLightingSystem(OFF_W, OFF_H, this.grid.width);
    this.renderState = { loopProgress: 0, loopElapsed: 0, shipUnlocked: false, statueLinked: false, memoryPulse: 0, relicMask: 0, upgradeMask: 0, animTick: 0, isStrongLit: (wx, wy) => this.isStrongLit(wx, wy) };
    this.stars = createStars(95);
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }

  public get atmosphere(): SkyAtmosphereState { return this.lighting.atmosphere; }
  public get planetId(): PlanetId { return this.manager.currentPlanetId; }
  public get def(): PlanetDefinition { return this.manager.getActive().def; }
  public get grid(): CellularGrid { return this.manager.getActive().grid; }
  public get slices(): DepthSliceStack { return this.manager.getActive().slices; }
  public get activeSliceZ(): number { return this.manager.getActive().slices.activeZ; }
  public get meta(): PlanetInstanceMeta { return this.manager.getActive().meta; }

  public resetForNewLoop(): void {
    this.manager.resetAllForNewLoop(); this.animTick = 0;
    this.cameraZ = this.prevCameraZ = this.renderCamZ = DEFAULT_SLICE_Z;
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }
  public switchToPlanet(id: PlanetId, elapsedSec: number): void {
    this.manager.activatePlanet(id, elapsedSec);
    this.cameraZ = this.prevCameraZ = this.renderCamZ = DEFAULT_SLICE_Z;
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }
  public fastForwardCurrentPlanet(newElapsedSec: number, ambientHeat = 0): void { this.manager.fastForwardActivePlanet(newElapsedSec, ambientHeat); }
  public openDoorById(doorId: string): boolean {
    const d = this.meta.doors.find((x) => x.id === doorId);
    if (!d || d.open) return false;
    d.open = true; applyDoorToGrid(this.slices.mainGrid, d); return true;
  }
  public openObservatoryEastGate(): boolean { return this.openDoorById('obs_east_gate'); }

  public findActiveOxygenVent(px: number, py: number): OxygenVent | null {
    const g = this.grid;
    for (const v of this.meta.oxygenVents) {
      const dx = g.shortestDeltaX(px, v.x), dy = py - v.y;
      if (dx * dx + dy * dy <= v.radius * v.radius) return v;
    }
    return null;
  }

  public collectThermalCrystal(astroX: number, astroY: number, radius = 14): ThermalCrystal | null {
    const cs = this.meta.thermalCrystals;
    if (!cs?.length) return null;
    const g = this.grid, r2 = radius * radius, ty = astroY - 7;
    for (const c of cs) {
      if (c.collected) continue;
      const dx = g.shortestDeltaX(astroX, c.x), dy = ty - (c.y - 4);
      if (dx * dx + dy * dy <= r2) { c.collected = true; return c; }
    }
    return null;
  }

  public findAntigravityZone(px: number, py: number): AntigravityZone | null {
    const zs = this.meta.antigravityZones;
    if (!zs?.length) return null;
    const wx = this.grid.wrapX(px), ty = py - 6;
    for (const z of zs) if (wx >= z.x && wx <= z.x + z.w && ty >= z.y && ty <= z.y + z.h) return z;
    return null;
  }

  public getDepthRatio(y: number): number {
    const def = this.def, coreY = this.meta.coreTransitZone ? this.meta.coreTransitZone.triggerY : def.height - 14;
    const mY = def.mantleStartY ?? Math.round(def.height * 0.55), span = coreY - mY;
    if (span <= 16) return 0;
    const t = (y - mY) / span;
    return t <= 0 ? 0 : t >= 1 ? 1 : t;
  }
  public getEffectiveGravity(y: number): number { const g0 = this.def.gravityScale, t = this.getDepthRatio(y); return t <= 0 ? g0 : g0 * (1 - 0.82 * t); }
  public getDepthLayer(y: number): 1 | 2 | 3 | 4 | 5 {
    const d = this.def, st = d.theme.deepStrata;
    if (st) { if (y >= st.l5Y) return 5; if (y >= st.l4Y) return 4; if (y >= st.l3Y) return 3; }
    return y >= (d.id === 'homeworld' ? 163 : d.theme.horizonY + 3) ? 2 : 1;
  }

  public resolveOverchargeGuideTarget(astroX: number, astroY: number): OverchargeGuideTarget {
    const out = this.guideTargetOut ?? { active: false, x: 0, y: 0, kind: 0 }; out.active = false; out.kind = 0;
    const g = this.grid;
    for (const d of this.meta.doors) {
      if (d.requiresCoreOvercharge && !d.open) {
        const tx = d.x + d.w * 0.5, ty = d.y + d.h * 0.5, dx = g.shortestDeltaX(astroX, tx), dy = ty - (astroY - 8);
        if (dx * dx + dy * dy > 676) { out.active = true; out.x = tx; out.y = ty; out.kind = 1; }
        return out;
      }
    }
    const zs = this.meta.antigravityZones;
    if (!zs?.length) return out;
    let top: AntigravityZone | null = null;
    for (const z of zs) if (z.x >= g.width * 0.5 && (!top || z.y < top.y)) top = z;
    if (!top || astroY <= top.y + 14) return out;
    const tx = top.x + top.w * 0.5, dy = top.y - (astroY - 8), dx = g.shortestDeltaX(astroX, tx);
    if (dx * dx + dy * dy > 784) { out.active = true; out.x = tx; out.y = top.y; out.kind = 2; }
    return out;
  }

  public isVentDozeSafe(vent: OxygenVent | null): boolean {
    if (!vent || vent.canDoze === false) return false;
    for (let dy = -12; dy <= -2; dy++) for (let dx = -2; dx <= 2; dx++) if (this.grid.isSolid(vent.x + dx, vent.y + dy)) return false;
    return true;
  }

  public setViewportSize(vw: number, vh: number): void {
    const g = this.grid, cw = Math.max(120, Math.min(360, vw)), ch = Math.max(120, Math.min(g.height, vh));
    if (Math.abs(cw - this.viewW) < 0.01 && Math.abs(ch - this.viewH) < 0.01) return;
    const ox = g.wrapX(this.camX + this.viewW * 0.5), oy = this.camY + this.viewH * 0.58;
    this.viewW = cw; this.viewH = ch;
    const nw = Math.ceil(cw) + OVERSCAN, nh = Math.ceil(ch) + OVERSCAN;
    if (nw !== this.offW || nh !== this.offH) {
      this.offW = nw; this.offH = nh;
      resizeSurface(this.mainSurf, nw, nh); resizeSurface(this.auxSurf, nw, nh); resizeSurface(this.fgSurf, nw, nh);
      this.lighting.resize(nw, nh);
    }
    this.camX = this.prevCamX = this.renderCamX = g.wrapX(ox - cw * 0.5);
    this.camY = this.prevCamY = this.renderCamY = Math.max(0, Math.min(Math.max(0, g.height - ch), oy - ch * 0.58));
  }

  public snapCameraTo(tx: number, ty: number): void {
    const g = this.grid;
    this.camX = this.prevCamX = this.renderCamX = g.wrapX(tx - this.viewW * 0.5);
    this.camY = this.prevCamY = this.renderCamY = Math.max(0, Math.min(Math.max(0, g.height - this.viewH), ty - this.viewH * 0.62));
  }
  public capturePrevCamera(): void { this.prevCamX = this.camX; this.prevCamY = this.camY; this.prevCameraZ = this.cameraZ; }
  public syncRenderCameraToCurrent(): void { this.renderCamX = this.camX; this.renderCamY = this.camY; this.renderCamZ = this.cameraZ; }
  public updateRenderCamera(alpha: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    this.renderCamX = this.grid.wrapX(this.prevCamX + this.grid.shortestDeltaX(this.prevCamX, this.camX) * t);
    this.renderCamY = this.prevCamY + (this.camY - this.prevCamY) * t;
    this.renderCamZ = this.prevCameraZ + (this.cameraZ - this.prevCameraZ) * t;
  }
  public followCamera(tx: number, ty: number, dt: number, grounded = false, targetZ?: number): void {
    const g = this.grid, dx = g.shortestDeltaX(this.camX, g.wrapX(tx - this.viewW * 0.5));
    this.camX = g.wrapX(this.camX + dx * (1 - Math.exp(-8.5 * dt)));
    const maxY = Math.max(0, g.height - this.viewH), dy = Math.max(0, Math.min(maxY, ty - this.viewH * 0.58));
    this.camY = Math.max(0, Math.min(maxY, this.camY + (dy - this.camY) * (1 - Math.exp(-(grounded ? 6.5 : 8.5) * dt))));
    if (targetZ !== undefined) this.cameraZ += (targetZ - this.cameraZ) * (1 - Math.exp(-9 * dt));
  }

  private project(wx: number, wy: number, cx: number, cy: number, vw: number, vh: number) {
    const sx = vw * 0.5 + this.grid.shortestDeltaX(cx + vw * 0.5, wx), sy = wy - cy;
    return { sx, sy, visible: sx >= -40 && sx <= vw + 40 && sy >= -48 && sy <= vh + 48 };
  }
  public worldToScreen(wx: number, wy: number) { return this.project(wx, wy, this.renderCamX, this.renderCamY, this.viewW, this.viewH); }
  public screenToWorld(sx: number, sy: number) { return { wx: this.grid.wrapX(this.renderCamX + sx), wy: this.renderCamY + sy }; }

  public syncStrongLightState(ph: LoopPhase, el: number, pr: number, ht: number, bAct: boolean, bOn: boolean, bx: number, by: number, bSt: ScoutBeaconState): void {
    this.lighting.updateAtmosphere(this.def.id, ph, el, pr, ht);
    this.lighting.setBeaconLightState(bAct, bOn, bx, by, bSt);
  }
  public isStrongLit(wx: number, wy: number): boolean { return this.lighting.isStrongLit(this.grid, wx, wy); }

  public findNearestInteractable(px: number, py: number, relicMask = 0, upgradeMask = 0): PlanetInteractable | null {
    if (this.activeSliceZ !== DEFAULT_SLICE_Z) return null;
    let best: PlanetInteractable | null = null, bestD2 = Infinity;
    const g = this.grid;
    for (const it of this.meta.interactables) {
      const k = it.kind;
      if ((isHiddenHollowInteractable(k) && !this.isStrongLit(it.x, it.y - 9)) ||
        (k === 'relic_sand_prism' && (relicMask & 2)) || (k === 'relic_singularity_core' && (relicMask & 4)) ||
        (k === 'upgrade_thruster_booster' && (upgradeMask & UPGRADE_BIT_THRUSTER)) ||
        (k === 'upgrade_thermal_coil' && (upgradeMask & UPGRADE_BIT_THERMAL)) ||
        (k === 'upgrade_resonant_nozzle' && (upgradeMask & UPGRADE_BIT_NOZZLE))) continue;
      const dx = g.shortestDeltaX(px, it.x), dy = py - it.y, d2 = dx * dx + dy * dy;
      if (d2 <= it.radius * it.radius && d2 < bestD2) { bestD2 = d2; best = it; }
    }
    return best;
  }

  public findNearestClosedCoreSealDoor(px: number, py: number, maxDist = 28): GridDoor | null {
    let best: GridDoor | null = null, bestD2 = maxDist * maxDist;
    const g = this.grid;
    for (const d of this.meta.doors) {
      if (!d.requiresCoreOvercharge || d.open) continue;
      const dx = Math.max(0, Math.abs(g.shortestDeltaX(d.x + d.w * 0.5, px)) - d.w * 0.5);
      const dy = Math.max(0, Math.abs(py - (d.y + d.h * 0.5)) - d.h * 0.5);
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) { bestD2 = d2; best = d; }
    }
    return best;
  }

  public findNearestSensor(wx: number, wy: number, maxDist = 16): PixelSensorRegion | null { return PlanetWorld.findNearestBox(this.grid, this.meta.sensors, wx, wy, maxDist); }
  public static findNearestBox<T extends { x: number; y: number; w: number; h: number }>(grid: CellularGrid, items: T[], wx: number, wy: number, maxDist: number): T | null {
    let best: T | null = null, bestD2 = maxDist * maxDist;
    for (const s of items) {
      const dx = Math.max(0, Math.abs(grid.shortestDeltaX(s.x + s.w * 0.5, wx)) - s.w * 0.5);
      const dy = Math.max(0, Math.abs(wy - (s.y + s.h * 0.5)) - s.h * 0.5);
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) { bestD2 = d2; best = s; }
    }
    return best;
  }

  public sampleMicroTelemetry(wx: number, wy: number, overcharged = false): MicroTelemetrySample | null {
    if (this.findNearestClosedCoreSealDoor(wx, wy, 6)) {
      return { text: overcharged ? '⚡ 星核共鸣锁 · 靠近即可注入过载电荷破封' : '⚡ 星核共鸣锁 · 需穿过星核携带过载电荷破封', tone: 'core-seal' };
    }
    if (this.meta.thermalCrystals) {
      for (const c of this.meta.thermalCrystals) {
        if (c.collected) continue;
        const dx = this.grid.shortestDeltaX(wx, c.x), dy = wy - (c.y - 4);
        if (dx * dx + dy * dy <= 100) return { text: '🔥 地热增压晶簇 · 触碰瞬满燃料 + 15s 增压', tone: 'sensor-light' };
      }
    }
    const s = this.findNearestSensor(wx, wy, 16);
    if (s) {
      const cnt = Math.min(s.count, s.threshold), kind = getSensorKind(s);
      if (kind === 'light') return { text: `${s.label ?? '光敏晶皿'} · ${Math.round(s.ratio * 100)}%${s.active ? ' ✓ 已激活' : ' · 需信标强光/直射日光'}`, tone: 'sensor-light' };
      if (kind === 'water') return { text: `${s.label ?? '水感皿'} · ${cnt} / ${s.threshold}${s.active ? ' ✓ 蓄水达标' : ''}`, tone: 'sensor-water' };
      if (kind === 'steam') {
        const h = s.active && (s.holdTimer ?? 0) > 0 && s.count < s.releaseThreshold ? ` ✓ 稳压 ${s.holdTimer!.toFixed(1)}s` : s.active ? ' ✓ 汽压达标' : '';
        return { text: `${s.label ?? '汽压皿'} · ${cnt} / ${s.threshold}${h}`, tone: 'sensor-steam' };
      }
      return { text: `${s.label ?? '感应皿'} · ${cnt} / ${s.threshold}${s.active ? ' ✓ 已激活' : ''}`, tone: 'sensor' };
    }
    const iy = Math.floor(wy);
    return iy < 0 || iy >= this.grid.height ? null : (KEY_MAT_TEL[this.grid.get(Math.floor(wx), iy)] ?? null);
  }

  public update(loopActive: boolean, loopElapsed: number, ambientHeat = 0): MechanismEvents | null {
    this.animTick++;
    const { def, slices, meta } = this.manager.getActive();
    if (def.updateDynamic) def.updateDynamic(slices.mainGrid, meta, this.animTick, loopActive, loopElapsed);
    this.stepViewport.camX = this.camX; this.stepViewport.camY = this.camY; this.stepViewport.viewW = this.viewW; this.stepViewport.viewH = this.viewH;
    slices.stepActive(ambientHeat, def.gravityScale, this.stepViewport);
    if (loopActive) this.manager.syncActiveElapsed(loopElapsed);
    return meta.sensors.length > 0 && this.animTick % 6 === 0
      ? evaluateMechanisms(slices.mainGrid, meta.sensors, meta.doors, true, 0.1, this.renderState.isStrongLit)
      : null;
  }

  public renderToOffscreen(loopProgress: number, loopElapsed: number, shipUnlocked: boolean, statueLinked: boolean, memoryPulse: number, loopPhase: LoopPhase = 'ACTIVE', ambientHeat = 0, relicMask = 0, upgradeMask = 0): PlanetOffscreenFrame {
    const { def, grid, slices, meta } = this.manager.getActive();
    const bx = Math.floor(this.renderCamX), by = Math.floor(this.renderCamY), fx = this.renderCamX - bx, fy = this.renderCamY - by;
    const atmo = this.lighting.updateAtmosphere(def.id, loopPhase, loopElapsed, loopProgress, ambientHeat);
    const offCtx = this.mainSurf.ctx;

    grid.renderViewport(this.mainSurf.buf, this.offW, this.offH, bx, by, this.animTick, loopProgress, this.stars, def.theme, atmo);
    offCtx.putImageData(this.mainSurf.img, 0, 0);

    let drewBg = false;
    const pImg = assets.getParallaxBg(def.id);
    if (pImg && pImg.complete && pImg.naturalWidth > 0) {
      const skyBot = def.theme.horizonY - by + 16;
      if (skyBot > 0) {
        const clipH = Math.min(this.offH, skyBot);
        const th = Math.max(108, def.theme.horizonY + 24), tw = Math.max(180, Math.round(th * (pImg.naturalWidth / Math.max(1, pImg.naturalHeight))));
        const sx0 = -(((this.renderCamX * 0.22) % tw) + tw) % tw, sy0 = -Math.max(0, by * 0.1);
        offCtx.save(); offCtx.beginPath(); offCtx.rect(0, 0, this.offW, clipH); offCtx.clip();
        offCtx.globalAlpha = Math.max(0.28, 0.64 - atmo.ambientDarkness * 0.36); offCtx.imageSmoothingEnabled = true;
        for (let tx = sx0; tx < this.offW; tx += tw) offCtx.drawImage(pImg, tx, sy0, tw, th);
        // Blend parallax horizon seamlessly with perihelion heat, day/night & red-giant temperature
        if (def.id === 'comet' && ambientHeat > 0.3) {
          offCtx.fillStyle = `rgba(255,158,72,${Math.min(0.32, (ambientHeat - 0.3) * 0.42).toFixed(3)})`;
          offCtx.fillRect(0, 0, this.offW, clipH);
        }
        const rgStart = 180 / 210;
        if (loopPhase === 'ACTIVE' && loopProgress > rgStart) {
          const rg = Math.min(1, (loopProgress - rgStart) / (1 - rgStart));
          offCtx.fillStyle = `rgba(218,62,48,${(rg * 0.28).toFixed(3)})`;
          offCtx.fillRect(0, 0, this.offW, clipH);
        }
        offCtx.restore(); offCtx.imageSmoothingEnabled = false; drewBg = true;
      }
    }

    const activeZ = slices.activeZ, rCamZ = this.renderCamZ;
    const farStep = this.qualityTier === 'eco' ? 1 : 2;
    for (let step = farStep; step >= 1; step--) {
      const bz = activeZ + step; if (bz >= DEPTH_SLICE_COUNT) continue;
      const dz = Math.max(0.2, bz - rCamZ), sc = 1 / (1 + dz * 0.085);
      slices.getSlice(bz).renderSliceOverlay(
        this.auxSurf.buf, this.offW, this.offH, bx, by, this.animTick,
        Math.round(atmo.skyTopR * 0.45 + 14), Math.round(atmo.skyTopG * 0.45 + 22), Math.round(atmo.skyTopB * 0.55 + 42),
        Math.min(0.68, 0.28 + dz * 0.16), Math.max(0.36, 0.68 - dz * 0.13), step === 2 ? 175 : 215
      );
      this.auxSurf.ctx.putImageData(this.auxSurf.img, 0, 0);
      const sw = this.offW * sc, sh = this.offH * sc;
      offCtx.drawImage(this.auxSurf.canvas, 0, 0, this.offW, this.offH, (this.offW - sw) * 0.5, (this.offH - sh) * 0.5, sw, sh);
      drewBg = true;
    }
    if (drewBg) {
      grid.renderSliceOverlay(this.auxSurf.buf, this.offW, this.offH, bx, by, this.animTick, 0, 0, 0, 0, 1, 255);
      this.auxSurf.ctx.putImageData(this.auxSurf.img, 0, 0);
      offCtx.drawImage(this.auxSurf.canvas, 0, 0);
    }

    const w2off = (wx: number, wy: number) => this.project(wx, wy, bx, by, this.offW, this.offH);
    if (meta.coreTransitZone) drawCoreTransitBand(offCtx, meta.coreTransitZone, by, this.offW, this.offH, this.animTick);
    if (meta.portals?.length) drawCrossSlicePortals(offCtx, meta.portals, activeZ, this.animTick, w2off);
    if (activeZ === DEFAULT_SLICE_Z) {
      drawParkedShip(offCtx, meta.shipX, meta.shipY, shipUnlocked, def.hasAtmosphere, this.animTick, w2off);
      drawOxygenVents(offCtx, meta.oxygenVents, this.animTick, w2off);
      if (meta.thermalCrystals) drawThermalCrystals(offCtx, meta.thermalCrystals, this.animTick, w2off);
      renderMechanisms(offCtx, meta.sensors, meta.doors, w2off, this.animTick, grid.width);
      if (def.renderProps) {
        const rs = this.renderState;
        rs.loopProgress = loopProgress; rs.loopElapsed = loopElapsed; rs.shipUnlocked = shipUnlocked; rs.statueLinked = statueLinked;
        rs.memoryPulse = memoryPulse; rs.relicMask = relicMask; rs.upgradeMask = upgradeMask; rs.animTick = this.animTick;
        def.renderProps(offCtx, meta, w2off, rs);
      }
    }
    return { canvas: this.mainSurf.canvas, offW: this.offW, offH: this.offH, fracX: fx, fracY: fy };
  }

  public renderForegroundSliceToViewport(ctx: CanvasRenderingContext2D, ox: number, oy: number, sc: number, fx: number, fy: number, ax: number, ay: number): void {
    const fgZ = this.slices.activeZ - 1;
    if (fgZ < 0) return;
    const bx = Math.floor(this.renderCamX), by = Math.floor(this.renderCamY);
    this.slices.getSlice(fgZ).renderSliceOverlay(this.fgSurf.buf, this.offW, this.offH, bx, by, this.animTick, 10, 14, 26, 0.55, 0.34, 188);
    const fc = this.fgSurf.ctx; fc.putImageData(this.fgSurf.img, 0, 0);
    const ap = this.project(ax, ay - 7, bx, by, this.offW, this.offH);
    fc.save(); fc.globalCompositeOperation = 'destination-out'; fc.imageSmoothingEnabled = true;
    fc.drawImage(this.fgFadeSprite, ap.sx - 46, ap.sy - 46, 92, 92); fc.restore();
    const zoom = 1 + Math.min(0.08, Math.max(0.3, this.renderCamZ - fgZ) * 0.06), dw = this.offW * sc * zoom, dh = this.offH * sc * zoom;
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.fgSurf.canvas, 0, 0, this.offW, this.offH, ox - fx * sc - (dw - this.offW * sc) * 0.5, oy - fy * sc - (dh - this.offH * sc) * 0.5, dw, dh);
    ctx.restore();
  }

  public renderLightingToViewport(ctx: CanvasRenderingContext2D, ox: number, oy: number, sc: number, fx: number, fy: number, dyn: DynamicLightContext): void {
    const { grid, meta, def } = this.manager.getActive();
    this.lighting.prepareFrame(grid, meta, def, Math.floor(this.renderCamX), Math.floor(this.renderCamY), this.animTick, dyn);
    this.lighting.compositeToViewport(ctx, ox, oy, sc, fx, fy);
  }

  public renderOverchargeOverlay(ctx: CanvasRenderingContext2D, ox: number, oy: number, sc: number, ax: number, ay: number, rem: number): void {
    if (rem <= 0) return;
    const vw = this.viewW, vh = this.viewH;
    ctx.save(); ctx.translate(ox, oy); ctx.scale(sc, sc);
    if (rem <= 5) {
      ctx.fillStyle = (((rem * 14) | 0) & 1) === 0 ? 'rgba(255,118,86,.82)' : 'rgba(255,224,118,.68)';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(i & 1 ? vw - 12 : 2, i & 2 ? vh - 4 : 2, 10, 2);
        ctx.fillRect(i & 1 ? vw - 4 : 2, i & 2 ? vh - 12 : 4, 2, 8);
      }
    } else if (rem <= 15) {
      const p = 0.5 + 0.5 * Math.sin(this.animTick * 0.24), bw = Math.round(vw * (0.28 + p * 0.16)), bx = Math.round((vw - bw) * 0.5);
      ctx.fillStyle = p > 0.5 ? 'rgba(255,214,102,.56)' : 'rgba(164,244,255,.44)';
      ctx.fillRect(bx, 1, bw, 2); ctx.fillRect(bx, vh - 3, bw, 2);
    }
    const t = this.resolveOverchargeGuideTarget(ax, ay);
    if (t.active) {
      const g = this.grid, dx = g.shortestDeltaX(ax, t.x), dy = t.y - (ay - 8), d = Math.hypot(dx, dy);
      if (d > 0.5) {
        const ux = dx / d, uy = dy / d, px = -uy, py = ux;
        const sx = vw * 0.5 + g.shortestDeltaX(this.renderCamX + vw * 0.5, ax), sy = ay - this.renderCamY;
        const hx = sx + ux * 16, hy = sy - 8 + uy * 16, seal = t.kind === 1;
        ctx.fillStyle = seal ? (rem <= 5 && (((rem * 14) | 0) & 1) ? '#ff9874' : '#ffe480') : '#9cfcff';
        ctx.beginPath(); ctx.moveTo(hx + ux * 3, hy + uy * 3);
        ctx.lineTo(hx - ux * 2 + px * 2, hy - uy * 2 + py * 2);
        ctx.lineTo(hx - ux * 2 - px * 2, hy - uy * 2 - py * 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = seal ? '#d69eff' : '#ffd87a';
        ctx.fillRect(hx - ux * 2 + px * 2 - 0.5, hy - uy * 2 + py * 2 - 0.5, 1, 1);
        ctx.fillRect(hx - ux * 2 - px * 2 - 0.5, hy - uy * 2 - py * 2 - 0.5, 1, 1);
        if (d > 160) { ctx.fillStyle = seal ? 'rgba(214,158,255,.85)' : 'rgba(156,252,255,.82)'; ctx.fillRect(hx - ux * 4.5 - 0.5, hy - uy * 4.5 - 0.5, 1, 1); }
      }
    }
    ctx.restore();
  }
}

type W2S = (wx: number, wy: number) => { sx: number; sy: number; visible: boolean };

function drawCrossSlicePortals(ctx: CanvasRenderingContext2D, portals: readonly CrossSlicePortal[], activeZ: number, tick: number, w2s: W2S): void {
  const pulse = (0.62 + (0.55 + 0.45 * Math.sin(tick * 0.14)) * 0.34).toFixed(2);
  for (const p of portals) {
    if (activeZ !== p.fromZ && activeZ !== p.toZ) continue;
    const pos = w2s(p.x, p.y); if (!pos.visible) continue;
    const sx = Math.round(pos.sx), sy = Math.round(pos.sy), src = activeZ === p.fromZ;
    ctx.fillStyle = src ? 'rgba(42,168,214,.22)' : 'rgba(245,180,72,.2)'; ctx.fillRect(sx, sy, p.w, p.h);
    ctx.fillStyle = src ? `rgba(110,242,255,${pulse})` : `rgba(255,214,108,${pulse})`;
    drawRects(ctx, sx, sy, [-1, -1, p.w + 2, 1, -1, p.h, p.w + 2, 1, -1, 0, 1, p.h, p.w, 0, 1, p.h]);
    ctx.fillStyle = src ? '#b8ffff' : '#fff0b0';
    drawRects(ctx, sx + (p.w >> 1), sy + (p.h >> 1) + (((tick >> 3) & 1) * (src ? 1 : -1)), [-1, 0, 2, 1, -2, -1, 1, 1, 1, -1, 1, 1]);
  }
}

function drawCoreTransitBand(ctx: CanvasRenderingContext2D, z: CoreTransitZone, by: number, ow: number, oh: number, tick: number): void {
  const tSY = Math.round(z.bandTopY - by); if (tSY >= oh) return;
  const trSY = Math.round(z.triggerY - by), stY = Math.max(0, tSY), bh = oh - stY; if (bh <= 0) return;
  const [r, g, b] = z.glowRGB, p = 0.78 + 0.22 * Math.sin(tick * 0.08);
  ctx.fillStyle = `rgba(${r},${g},${b},${(0.11 * p).toFixed(3)})`; ctx.fillRect(0, stY, ow, bh);
  if (trSY >= -8 && trSY < oh + 8) {
    const ct = Math.max(0, trSY - 6), ch = Math.min(oh - ct, 14);
    if (ch > 0) { ctx.fillStyle = `rgba(${r},${g},${b},${(0.24 * p).toFixed(3)})`; ctx.fillRect(0, ct, ow, ch); }
    if (trSY >= 0 && trSY < oh) { ctx.fillStyle = `rgba(${Math.min(255, r + 50)},${Math.min(255, g + 50)},${Math.min(255, b + 50)},${(0.45 * p).toFixed(3)})`; ctx.fillRect(0, trSY, ow, 2); }
  }
}

function drawParkedShip(ctx: CanvasRenderingContext2D, sx0: number, sy0: number, unlocked: boolean, hasAtmo: boolean, tick: number, w2s: W2S): void {
  const p = w2s(sx0, sy0); if (!p.visible) return;
  const sx = Math.round(p.sx), sy = Math.round(p.sy);
  if (!hasAtmo) drawRadialGlow(ctx, sx, sy - 10, 4, 28, 'rgba(94,240,245,.22)', 'rgba(94,240,245,0)');
  if (!drawEntitySpriteIfReady(ctx, 'ship', tick, sx, sy, 35, 1)) drawRects(ctx, sx, sy, PARKED_SHIP_CMDS);
  const bl = (tick & 24) < 12;
  ctx.fillStyle = unlocked ? (bl ? '#69f0ae' : '#2eb872') : (bl ? '#ff5268' : '#992233');
  ctx.fillRect(sx - 1, sy - 35, 3, 2);
}

function drawOxygenVents(ctx: CanvasRenderingContext2D, vents: OxygenVent[], tick: number, w2s: W2S): void {
  for (const v of vents) {
    const p = w2s(v.x, v.y); if (!p.visible) continue;
    const vx = Math.round(p.sx), vy = Math.round(p.sy);
    drawRadialGlow(ctx, vx, vy - 4, 1, 10 + Math.sin(tick * 0.1 + v.x) * 1.5, 'rgba(94,246,240,.26)', 'rgba(54,210,220,0)');
    drawRects(ctx, vx, vy, OXYGEN_VENT_CMDS);
    for (let b = 0; b < 3; b++) {
      const ph = (tick * 0.25 + b * 7 + v.x) % 16;
      ctx.fillStyle = ph < 10 ? '#b4ffff' : 'rgba(130,248,255,.55)';
      ctx.fillRect(vx + Math.round(Math.sin(ph * 0.6 + b) * 2.2), vy - 7 - Math.floor(ph), 1, 1);
    }
  }
}

function drawThermalCrystals(ctx: CanvasRenderingContext2D, cs: ThermalCrystal[], tick: number, w2s: W2S): void {
  for (const c of cs) {
    const p = w2s(c.x, c.y); if (!p.visible) continue;
    const cx = Math.round(p.sx), cy = Math.round(p.sy);
    if (c.collected) { drawRects(ctx, cx, cy, THERMAL_BASE_CMDS); continue; }
    const bl = ((tick + c.x) & 15) < 8;
    ctx.fillStyle = '#5c3024'; ctx.fillRect(cx - 3, cy - 2, 6, 2);
    ctx.fillStyle = bl ? '#ff7a38' : '#f26528'; drawRects(ctx, cx, cy, THERMAL_OUTER);
    ctx.fillStyle = bl ? '#ffd266' : '#ffaa44'; drawRects(ctx, cx, cy, THERMAL_INNER);
    const ph = (tick * 0.26 + c.x * 0.37) % 11;
    ctx.fillStyle = ph < 6 ? '#ffe58c' : '#ff8c3a';
    ctx.fillRect(cx + Math.round(Math.sin(ph * 0.7 + c.x) * 1.8), cy - 9 - (ph | 0), 1, 1);
  }
}

function createStars(count: number): StarDot[] {
  const out: StarDot[] = []; let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < count; i++) out.push({ x: rnd() * VIEW_W * 2, y: rand140(rnd), brightness: 110 + rnd() * 145, twinkleSpeed: 0.03 + rnd() * 0.07, phase: rnd() * Math.PI * 2 });
  return out;
}
const rand140 = (r: () => number) => r() * 140;
