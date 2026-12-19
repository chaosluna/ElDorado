import {
  LoopPhase,
  UPGRADE_BIT_NOZZLE,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { ScoutBeaconState } from '../entities/scoutBeacon';
import { CellularGrid, GridStepViewport, StarDot } from './cellularGrid';
import { createPlanetLightingSystem, DynamicLightContext, PlanetLightingSystem, SkyAtmosphereState } from './lighting';
import { Material } from './materials';
import {
  applyDoorToGrid,
  drawRadialGlow,
  drawRects,
  evaluateMechanisms,
  getSensorKind,
  MechanismEvents,
  renderMechanisms,
} from './mechanisms';
import { PlanetManager } from './planetManager';
import {
  AntigravityZone,
  CoreTransitZone,
  GridDoor,
  isHiddenHollowInteractable,
  OxygenVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetId,
  PlanetInstanceMeta,
  PlanetInteractable,
  PlanetRenderState,
  ThermalCrystal,
} from './planetTypes';

export const VIEW_W = 320;
export const VIEW_H = 180;
const OVERSCAN = 2;
const OFF_W = VIEW_W + OVERSCAN;
const OFF_H = VIEW_H + OVERSCAN;

export interface PlanetOffscreenFrame {
  canvas: HTMLCanvasElement;
  offW: number;
  offH: number;
  fracX: number;
  fracY: number;
}

export type TelemetryTone =
  | 'sensor'
  | 'sensor-water'
  | 'sensor-steam'
  | 'sensor-light'
  | 'sand'
  | 'water'
  | 'steam'
  | 'ice'
  | 'thick-ice'
  | 'basalt'
  | 'lava'
  | 'gate'
  | 'core-seal';

export interface MicroTelemetrySample {
  text: string;
  tone: TelemetryTone;
}

export interface OverchargeGuideTarget {
  active: boolean;
  x: number;
  y: number;
  kind: 0 | 1 | 2;
}

export interface OverchargePulseResult {
  meltedIce: number;
  movedSand: number;
  steamSpawned: number;
}

export function isInsideSensorZone(
  grid: CellularGrid,
  px: number,
  py: number,
  sensors?: readonly PixelSensorRegion[]
): boolean {
  if (!sensors) return false;
  for (let i = 0; i < sensors.length; i++) {
    const s = sensors[i];
    if (
      py >= s.y - 4 &&
      py < s.y + s.h + 4 &&
      Math.abs(grid.shortestDeltaX(px, s.x + s.w * 0.5)) <= s.w * 0.5 + 4
    ) {
      return true;
    }
  }
  return false;
}

export function tryLiftSand(
  grid: CellularGrid,
  px: number,
  py: number,
  tx: number,
  ty: number,
  sensors?: readonly PixelSensorRegion[]
): boolean {
  if (ty < 1 || grid.get(tx, ty) !== Material.EMPTY || isInsideSensorZone(grid, tx, ty, sensors)) {
    return false;
  }
  const cv = grid.colorVar[grid.index(px, py)];
  grid.set(px, py, Material.EMPTY);
  grid.set(tx, ty, Material.SAND, cv);
  return true;
}

/**
 * Deterministic transient thermal-kinetic pulse on Core Transit landing and CoreSealDoor unseal.
 * Whitelist-only (THIN_ICE / surface WATER / non-sensor surface SAND), zero water loss, strict sand conservation.
 */
export function applyOverchargeThermalPulse(
  grid: CellularGrid,
  cx: number,
  cy: number,
  sensors?: readonly PixelSensorRegion[]
): OverchargePulseResult {
  const ox = Math.floor(cx);
  const oy = Math.floor(cy - 7);
  const h = grid.height;
  let meltedIce = 0;
  let movedSand = 0;
  let steamSpawned = 0;

  for (let dy = -12; dy <= 12; dy++) {
    const py = oy + dy;
    if (py < 1 || py >= h - 1) continue;
    for (let dx = -12; dx <= 12; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > 144) continue;
      const px = grid.wrapX(ox + dx);
      const m = grid.get(px, py);
      if (m === Material.THIN_ICE) {
        if (grid.heatIce(px, py, 100)) meltedIce++;
      } else if (m === Material.WATER && d2 <= 100 && steamSpawned < 6 && grid.get(px, py - 1) === Material.EMPTY) {
        grid.set(px, py - 1, Material.STEAM, undefined, 36);
        steamSpawned++;
      } else if (
        m === Material.SAND &&
        d2 <= 121 &&
        movedSand < 8 &&
        py > 1 &&
        grid.get(px, py - 1) === Material.EMPTY &&
        !isInsideSensorZone(grid, px, py, sensors)
      ) {
        const outX = dx < 0 ? -1 : dx > 0 ? 1 : (px & 1) ? -1 : 1;
        for (let s = 0; s < 4; s++) {
          const tx = grid.wrapX(px + (s === 0 ? outX * 2 : s < 3 ? outX : 0));
          if (tryLiftSand(grid, px, py, tx, py - (s < 2 ? 2 : 1), sensors)) {
            movedSand++;
            break;
          }
        }
      }
    }
  }
  return { meltedIce, movedSand, steamSpawned };
}

const KEY_MATERIAL_TELEMETRY: Partial<Record<Material, MicroTelemetrySample>> = {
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

const PARKED_SHIP_CMDS = [
  '#687990', -12, -6, 3, 6, 9, -6, 3, 6, -14, -1, 6, 1, 8, -1, 6, 1,
  '#3a4658', -5, -5, 10, 4,
  '#9aa8ba', -10, -20, 20, 15,
  '#b46f3c', -9, -15, 18, 6,
  '#ced9e8', -7, -25, 14, 5, -4, -29, 8, 4, -1, -33, 2, 4,
  '#244768', -5, -22, 10, 6,
  '#6ef2ff', -4, -21, 5, 3,
];
const OXYGEN_VENT_CMDS = ['#475976', -4, -3, 8, 3, '#36d6cc', -3, -6, 2, 4, 1, -5, 2, 3, '#9cfcff', -1, -8, 2, 5];
const THERMAL_BASE_CMDS = ['#3d2e33', -3, -2, 6, 2, '#5c4549', -2, -2, 4, 1];
const THERMAL_OUTER_RECTS = [-3, -5, 7, 3, -2, -7, 5, 5, -1, -9, 3, 2];
const THERMAL_INNER_RECTS = [-1, -8, 3, 5, -2, -6, 5, 2, '#fff6cc', 0, -7, 1, 3, -1, -6, 3, 1];

export class PlanetWorld {
  public readonly manager: PlanetManager;
  public viewW = VIEW_W;
  public viewH = VIEW_H;
  public camX = 0;
  public camY = 16;
  public prevCamX = 0;
  public prevCamY = 16;
  public renderCamX = 0;
  public renderCamY = 16;
  public animTick = 0;

  private readonly stars: StarDot[];
  private readonly offCanvas: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly lighting: PlanetLightingSystem;
  private readonly renderState: PlanetRenderState;
  private readonly stepViewport: GridStepViewport = { camX: 0, camY: 0, viewW: VIEW_W, viewH: VIEW_H };
  private readonly guideTargetOut: OverchargeGuideTarget = { active: false, x: 0, y: 0, kind: 0 };
  private offW = OFF_W;
  private offH = OFF_H;
  private imageData: ImageData;
  private buf32: Uint32Array;

  constructor(manager?: PlanetManager) {
    this.manager = manager ?? new PlanetManager();

    this.offCanvas = document.createElement('canvas');
    this.offCanvas.width = OFF_W;
    this.offCanvas.height = OFF_H;
    const ctx = this.offCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to create offscreen 2D context');
    ctx.imageSmoothingEnabled = false;
    this.offCtx = ctx;
    this.imageData = ctx.createImageData(OFF_W, OFF_H);
    this.buf32 = new Uint32Array(this.imageData.data.buffer);
    this.lighting = createPlanetLightingSystem(OFF_W, OFF_H, this.grid.width);
    this.renderState = {
      loopProgress: 0,
      loopElapsed: 0,
      shipUnlocked: false,
      statueLinked: false,
      memoryPulse: 0,
      relicMask: 0,
      upgradeMask: 0,
      animTick: 0,
      isStrongLit: (wx: number, wy: number) => this.isStrongLit(wx, wy),
    };

    this.stars = this.createStars(95);
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }

  public get atmosphere(): SkyAtmosphereState {
    return this.lighting.atmosphere;
  }

  public get planetId(): PlanetId {
    return this.manager.currentPlanetId;
  }

  public get def(): PlanetDefinition {
    return this.manager.getActive().def;
  }

  public get grid(): CellularGrid {
    return this.manager.getActive().grid;
  }

  public get meta(): PlanetInstanceMeta {
    return this.manager.getActive().meta;
  }

  public resetForNewLoop(): void {
    this.manager.resetAllForNewLoop();
    this.animTick = 0;
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }

  public switchToPlanet(id: PlanetId, elapsedSec: number): void {
    this.manager.activatePlanet(id, elapsedSec);
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }

  public fastForwardCurrentPlanet(newElapsedSec: number, ambientHeat = 0): void {
    this.manager.fastForwardActivePlanet(newElapsedSec, ambientHeat);
  }

  public openDoorById(doorId: string): boolean {
    const door = this.meta.doors.find((d) => d.id === doorId);
    if (!door || door.open) return false;
    door.open = true;
    applyDoorToGrid(this.grid, door);
    return true;
  }

  public openObservatoryEastGate(): boolean {
    return this.openDoorById('obs_east_gate');
  }

  public findActiveOxygenVent(px: number, py: number): OxygenVent | null {
    const grid = this.grid;
    for (const vent of this.meta.oxygenVents) {
      const dx = grid.shortestDeltaX(px, vent.x);
      const dy = py - vent.y;
      if (dx * dx + dy * dy <= vent.radius * vent.radius) {
        return vent;
      }
    }
    return null;
  }

  /**
   * Zero-GC pickup check for uncollected ThermalCrystals (astronaut torso (astroX, astroY - 7) within radius <= 14px).
   */
  public collectThermalCrystal(astroX: number, astroY: number, radius = 14): ThermalCrystal | null {
    const crystals = this.meta.thermalCrystals;
    if (!crystals || crystals.length === 0) return null;
    const grid = this.grid;
    const r2 = radius * radius;
    const torsoY = astroY - 7;
    for (let i = 0; i < crystals.length; i++) {
      const c = crystals[i];
      if (c.collected) continue;
      const dx = grid.shortestDeltaX(astroX, c.x);
      const dy = torsoY - (c.y - 4);
      if (dx * dx + dy * dy <= r2) {
        c.collected = true;
        return c;
      }
    }
    return null;
  }

  public findAntigravityZone(px: number, py: number): AntigravityZone | null {
    const zones = this.meta.antigravityZones;
    if (!zones || zones.length === 0) return null;
    const wx = this.grid.wrapX(px);
    const ty = py - 6;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (wx >= z.x && wx <= z.x + z.w && ty >= z.y && ty <= z.y + z.h) {
        return z;
      }
    }
    return null;
  }

  /**
   * Normalized deep-mantle depth ratio [0, 1] for shell-theorem gravity attenuation.
   * Safely clamps to 0 when the planet has not yet been expanded below L2 (Phase 6A grids).
   */
  public getDepthRatio(y: number): number {
    const def = this.def;
    const coreCenterY = this.meta.coreTransitZone
      ? this.meta.coreTransitZone.triggerY
      : def.height - 14;
    const mantleStartY = def.mantleStartY ?? Math.round(def.height * 0.55);
    const span = coreCenterY - mantleStartY;
    if (span <= 16) return 0;
    const rawT = (y - mantleStartY) / span;
    return rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
  }

  /**
   * Shell-theorem effective gravity at world depth `y` (zero allocation):
   * `effG = g0 * (1 - 0.82 * depthT)`, smoothly dropping to ~0.18 * g0 at the L4 core band.
   */
  public getEffectiveGravity(y: number): number {
    const g0 = this.def.gravityScale;
    const depthT = this.getDepthRatio(y);
    return depthT <= 0 ? g0 : g0 * (1 - 0.82 * depthT);
  }

  /**
   * Zero-allocation L1-L5 strata depth layer derived directly from PlanetRenderTheme.deepStrata.
   */
  public getDepthLayer(y: number): 1 | 2 | 3 | 4 | 5 {
    const def = this.def;
    const strata = def.theme.deepStrata;
    if (strata) {
      if (y >= strata.l5Y) return 5;
      if (y >= strata.l4Y) return 4;
      if (y >= strata.l3Y) return 3;
    }
    const l2Y = def.id === 'homeworld' ? 163 : def.theme.horizonY + 3;
    return y >= l2Y ? 2 : 1;
  }

  /**
   * Zero-allocation target resolver for Core Overcharge micro-guidance:
   * Priority 1: unsealed CoreSealDoor on current planet (hidden <= 26px).
   * Priority 2: top exit of backside antipodal rising shaft (hidden <= 28px or once back near surface).
   */
  public resolveOverchargeGuideTarget(astroX: number, astroY: number): OverchargeGuideTarget {
    const out = this.guideTargetOut;
    out.active = false;
    out.kind = 0;

    const meta = this.meta;
    const grid = this.grid;
    const doors = meta.doors;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      if (d.requiresCoreOvercharge && !d.open) {
        const tx = d.x + d.w * 0.5;
        const ty = d.y + d.h * 0.5;
        const dx = grid.shortestDeltaX(astroX, tx);
        const dy = ty - (astroY - 8);
        if (dx * dx + dy * dy > 26 * 26) {
          out.active = true;
          out.x = tx;
          out.y = ty;
          out.kind = 1;
        }
        return out;
      }
    }

    const zones = meta.antigravityZones;
    if (!zones || zones.length === 0) return out;
    const halfW = grid.width * 0.5;
    let topZone: AntigravityZone | null = null;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (z.x >= halfW && (!topZone || z.y < topZone.y)) {
        topZone = z;
      }
    }
    if (!topZone) return out;
    const tx = topZone.x + topZone.w * 0.5;
    const ty = topZone.y;
    if (astroY <= ty + 14) return out;
    const dx = grid.shortestDeltaX(astroX, tx);
    const dy = ty - (astroY - 8);
    if (dx * dx + dy * dy > 28 * 28) {
      out.active = true;
      out.x = tx;
      out.y = ty;
      out.kind = 2;
    }
    return out;
  }

  /**
   * Verifies an oxygen crystal is both flagged safe for portable dozing AND not buried by solid terrain.
   */
  public isVentDozeSafe(vent: OxygenVent | null): boolean {
    if (!vent || vent.canDoze === false) return false;
    const grid = this.grid;
    for (let dy = -12; dy <= -2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (grid.isSolid(vent.x + dx, vent.y + dy)) {
          return false;
        }
      }
    }
    return true;
  }

  public setViewportSize(vw: number, vh: number): void {
    const grid = this.grid;
    const clampedW = Math.max(120, Math.min(360, vw));
    const clampedH = Math.max(120, Math.min(grid.height, vh));
    if (Math.abs(clampedW - this.viewW) < 0.01 && Math.abs(clampedH - this.viewH) < 0.01) {
      return;
    }

    const oldCenterX = grid.wrapX(this.camX + this.viewW * 0.5);
    const oldCenterY = this.camY + this.viewH * 0.58;

    this.viewW = clampedW;
    this.viewH = clampedH;

    const nextOffW = Math.ceil(clampedW) + OVERSCAN;
    const nextOffH = Math.ceil(clampedH) + OVERSCAN;
    if (nextOffW !== this.offW || nextOffH !== this.offH) {
      this.offW = nextOffW;
      this.offH = nextOffH;
      this.offCanvas.width = nextOffW;
      this.offCanvas.height = nextOffH;
      this.offCtx.imageSmoothingEnabled = false;
      this.imageData = this.offCtx.createImageData(nextOffW, nextOffH);
      this.buf32 = new Uint32Array(this.imageData.data.buffer);
      this.lighting.resize(nextOffW, nextOffH);
    }

    const maxCamY = Math.max(0, grid.height - this.viewH);
    const nextCamX = grid.wrapX(oldCenterX - this.viewW * 0.5);
    const nextCamY = Math.max(0, Math.min(maxCamY, oldCenterY - this.viewH * 0.58));
    this.camX = this.prevCamX = this.renderCamX = nextCamX;
    this.camY = this.prevCamY = this.renderCamY = nextCamY;
  }

  public snapCameraTo(targetX: number, targetY: number): void {
    const grid = this.grid;
    const cx = grid.wrapX(targetX - this.viewW * 0.5);
    const maxCamY = Math.max(0, grid.height - this.viewH);
    const cy = Math.max(0, Math.min(maxCamY, targetY - this.viewH * 0.62));
    this.camX = this.prevCamX = this.renderCamX = cx;
    this.camY = this.prevCamY = this.renderCamY = cy;
  }

  public capturePrevCamera(): void {
    this.prevCamX = this.camX;
    this.prevCamY = this.camY;
  }

  public syncRenderCameraToCurrent(): void {
    this.renderCamX = this.camX;
    this.renderCamY = this.camY;
  }

  public updateRenderCamera(alpha: number): void {
    const t = Math.max(0, Math.min(1, alpha));
    const dx = this.grid.shortestDeltaX(this.prevCamX, this.camX);
    this.renderCamX = this.grid.wrapX(this.prevCamX + dx * t);
    this.renderCamY = this.prevCamY + (this.camY - this.prevCamY) * t;
  }

  public followCamera(targetX: number, targetY: number, dt: number, grounded = false): void {
    const grid = this.grid;
    const desiredX = grid.wrapX(targetX - this.viewW * 0.5);
    const dx = grid.shortestDeltaX(this.camX, desiredX);
    const lerpX = 1 - Math.exp(-8.5 * dt);
    this.camX = grid.wrapX(this.camX + dx * lerpX);

    const maxCamY = Math.max(0, grid.height - this.viewH);
    const desiredY = Math.max(0, Math.min(maxCamY, targetY - this.viewH * 0.58));
    const lerpY = 1 - Math.exp(-(grounded ? 6.5 : 8.5) * dt);
    this.camY = Math.max(0, Math.min(maxCamY, this.camY + (desiredY - this.camY) * lerpY));
  }

  private project(wx: number, wy: number, cx: number, cy: number, vw: number, vh: number) {
    const sx = vw * 0.5 + this.grid.shortestDeltaX(cx + vw * 0.5, wx);
    const sy = wy - cy;
    return { sx, sy, visible: sx >= -40 && sx <= vw + 40 && sy >= -48 && sy <= vh + 48 };
  }

  public worldToScreen(wx: number, wy: number): { sx: number; sy: number; visible: boolean } {
    return this.project(wx, wy, this.renderCamX, this.renderCamY, this.viewW, this.viewH);
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    return {
      wx: this.grid.wrapX(this.renderCamX + sx),
      wy: this.renderCamY + sy,
    };
  }

  public syncStrongLightState(
    loopPhase: LoopPhase,
    loopElapsed: number,
    loopProgress: number,
    ambientHeat: number,
    beaconActive: boolean,
    beaconOnPlanet: boolean,
    beaconX: number,
    beaconY: number,
    beaconState: ScoutBeaconState
  ): void {
    this.lighting.updateAtmosphere(
      this.def.id,
      loopPhase,
      loopElapsed,
      loopProgress,
      ambientHeat
    );
    this.lighting.setBeaconLightState(
      beaconActive,
      beaconOnPlanet,
      beaconX,
      beaconY,
      beaconState
    );
  }

  public isStrongLit(wx: number, wy: number): boolean {
    return this.lighting.isStrongLit(this.grid, wx, wy);
  }

  public findNearestInteractable(
    px: number,
    py: number,
    relicMask = 0,
    upgradeMask = 0
  ): PlanetInteractable | null {
    let best: PlanetInteractable | null = null;
    let bestDist2 = Infinity;
    const grid = this.grid;

    for (const item of this.meta.interactables) {
      if (isHiddenHollowInteractable(item.kind) && !this.isStrongLit(item.x, item.y - 9)) {
        continue;
      }
      if (item.kind === 'relic_sand_prism' && (relicMask & 2) !== 0) continue;
      if (item.kind === 'relic_singularity_core' && (relicMask & 4) !== 0) continue;
      if (item.kind === 'upgrade_thruster_booster' && (upgradeMask & UPGRADE_BIT_THRUSTER) !== 0) continue;
      if (item.kind === 'upgrade_thermal_coil' && (upgradeMask & UPGRADE_BIT_THERMAL) !== 0) continue;
      if (item.kind === 'upgrade_resonant_nozzle' && (upgradeMask & UPGRADE_BIT_NOZZLE) !== 0) continue;
      const dx = grid.shortestDeltaX(px, item.x);
      const dy = py - item.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= item.radius * item.radius && d2 < bestDist2) {
        bestDist2 = d2;
        best = item;
      }
    }
    return best;
  }

  /**
   * Zero-GC proximity check for closed Core Seal Doors (星核共鸣锁, dist <= maxDist from astronaut torso to door box).
   */
  public findNearestClosedCoreSealDoor(px: number, py: number, maxDist = 28): GridDoor | null {
    const doors = this.meta.doors;
    const grid = this.grid;
    const maxD2 = maxDist * maxDist;
    let best: GridDoor | null = null;
    let bestD2 = maxD2;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      if (!d.requiresCoreOvercharge || d.open) continue;
      const dx = Math.max(0, Math.abs(grid.shortestDeltaX(d.x + d.w * 0.5, px)) - d.w * 0.5);
      const dy = Math.max(0, Math.abs(py - (d.y + d.h * 0.5)) - d.h * 0.5);
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = d;
      }
    }
    return best;
  }

  public findNearestSensor(wx: number, wy: number, maxDist = 16): PixelSensorRegion | null {
    return PlanetWorld.findNearestBox(this.grid, this.meta.sensors, wx, wy, maxDist);
  }

  public static findNearestBox<T extends { x: number; y: number; w: number; h: number }>(
    grid: CellularGrid,
    items: T[],
    wx: number,
    wy: number,
    maxDist: number
  ): T | null {
    let best: T | null = null;
    let bestD2 = maxDist * maxDist;
    for (const s of items) {
      const dx = Math.max(0, Math.abs(grid.shortestDeltaX(s.x + s.w * 0.5, wx)) - s.w * 0.5);
      const dy = Math.max(0, Math.abs(wy - (s.y + s.h * 0.5)) - s.h * 0.5);
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    return best;
  }

  public sampleMicroTelemetry(wx: number, wy: number, isCoreOvercharged = false): MicroTelemetrySample | null {
    const sealDoor = this.findNearestClosedCoreSealDoor(wx, wy, 6);
    if (sealDoor) {
      return {
        text: isCoreOvercharged
          ? '⚡ 星核共鸣锁 · 靠近即可注入过载电荷破封'
          : '⚡ 星核共鸣锁 · 需穿过星核携带过载电荷破封',
        tone: 'core-seal',
      };
    }
    const crystals = this.meta.thermalCrystals;
    if (crystals) {
      for (let i = 0; i < crystals.length; i++) {
        const c = crystals[i];
        if (c.collected) continue;
        const dx = this.grid.shortestDeltaX(wx, c.x);
        const dy = wy - (c.y - 4);
        if (dx * dx + dy * dy <= 100) {
          return { text: '🔥 地热增压晶簇 · 触碰瞬满燃料 + 15s 增压', tone: 'sensor-light' };
        }
      }
    }
    const sensor = this.findNearestSensor(wx, wy, 16);
    if (sensor) {
      const displayCount = Math.min(sensor.count, sensor.threshold);
      const kind = getSensorKind(sensor);
      if (kind === 'light') {
        const pct = Math.round(sensor.ratio * 100);
        return {
          text: `${sensor.label ?? '光敏晶皿'} · ${pct}%${sensor.active ? ' ✓ 已激活' : ' · 需信标强光/直射日光'}`,
          tone: 'sensor-light',
        };
      }
      if (kind === 'water') {
        return {
          text: `${sensor.label ?? '水感皿'} · ${displayCount} / ${sensor.threshold}${sensor.active ? ' ✓ 蓄水达标' : ''}`,
          tone: 'sensor-water',
        };
      }
      if (kind === 'steam') {
        const holdNote =
          sensor.active && (sensor.holdTimer ?? 0) > 0 && sensor.count < sensor.releaseThreshold
            ? ` ✓ 稳压 ${sensor.holdTimer!.toFixed(1)}s`
            : sensor.active
              ? ' ✓ 汽压达标'
              : '';
        return {
          text: `${sensor.label ?? '汽压皿'} · ${displayCount} / ${sensor.threshold}${holdNote}`,
          tone: 'sensor-steam',
        };
      }
      return {
        text: `${sensor.label ?? '感应皿'} · ${displayCount} / ${sensor.threshold}${sensor.active ? ' ✓ 已激活' : ''}`,
        tone: 'sensor',
      };
    }
    const iy = Math.floor(wy);
    if (iy < 0 || iy >= this.grid.height) return null;
    return KEY_MATERIAL_TELEMETRY[this.grid.get(Math.floor(wx), iy)] ?? null;
  }

  public update(loopActive: boolean, loopElapsed: number, ambientHeat = 0): MechanismEvents | null {
    this.animTick += 1;
    const active = this.manager.getActive();
    const { def, grid, meta } = active;

    if (def.updateDynamic) {
      def.updateDynamic(grid, meta, this.animTick, loopActive, loopElapsed);
    }

    const vp = this.stepViewport;
    vp.camX = this.camX;
    vp.camY = this.camY;
    vp.viewW = this.viewW;
    vp.viewH = this.viewH;
    grid.step(ambientHeat, def.gravityScale, vp);
    if (loopActive) {
      this.manager.syncActiveElapsed(loopElapsed);
    }

    // Evaluate PixelSensorRegions (material + optical LightSensors) & GridDoors at 10Hz (every 6 ticks)
    if (meta.sensors.length > 0 && this.animTick % 6 === 0) {
      return evaluateMechanisms(
        grid,
        meta.sensors,
        meta.doors,
        true,
        0.1,
        this.renderState.isStrongLit
      );
    }
    return null;
  }

  public renderToOffscreen(
    loopProgress: number,
    loopElapsed: number,
    shipUnlocked: boolean,
    statueLinked: boolean,
    memoryPulse: number,
    loopPhase: LoopPhase = 'ACTIVE',
    ambientHeat = 0,
    relicMask = 0,
    upgradeMask = 0
  ): PlanetOffscreenFrame {
    const active = this.manager.getActive();
    const { def, grid, meta } = active;

    const baseCamX = Math.floor(this.renderCamX);
    const baseCamY = Math.floor(this.renderCamY);
    const fracX = this.renderCamX - baseCamX;
    const fracY = this.renderCamY - baseCamY;

    const atmosphere = this.lighting.updateAtmosphere(
      def.id,
      loopPhase,
      loopElapsed,
      loopProgress,
      ambientHeat
    );

    // 1. Direct Uint32Array overscanned pixel terrain + day/night sky + stars (locked to baseCamX/baseCamY)
    grid.renderViewport(
      this.buf32,
      this.offW,
      this.offH,
      baseCamX,
      baseCamY,
      this.animTick,
      loopProgress,
      this.stars,
      def.theme,
      atmosphere
    );
    this.offCtx.putImageData(this.imageData, 0, 0);

    // World-locked static props & mechanisms share the exact same integer baseCam grid as terrain (zero terrain-prop desync)
    const w2off = (wx: number, wy: number) =>
      this.project(wx, wy, baseCamX, baseCamY, this.offW, this.offH);

    // 2. Shared planet props: Parked Spaceship + Oxygen Crystals + Sensors/Doors/Conduits + L4 Core Band
    if (meta.coreTransitZone) {
      this.drawCoreTransitBand(this.offCtx, meta.coreTransitZone, baseCamY);
    }
    this.drawParkedShip(this.offCtx, meta.shipX, meta.shipY, shipUnlocked, w2off);
    this.drawOxygenVents(this.offCtx, meta.oxygenVents, w2off);
    if (meta.thermalCrystals) {
      this.drawThermalCrystals(this.offCtx, meta.thermalCrystals, w2off);
    }
    renderMechanisms(this.offCtx, meta.sensors, meta.doors, w2off, this.animTick, grid.width);

    // 3. Planet-specific props (trees, steles, statues, lamps, temple glyphs)
    if (def.renderProps) {
      const rs = this.renderState;
      rs.loopProgress = loopProgress;
      rs.loopElapsed = loopElapsed;
      rs.shipUnlocked = shipUnlocked;
      rs.statueLinked = statueLinked;
      rs.memoryPulse = memoryPulse;
      rs.relicMask = relicMask;
      rs.upgradeMask = upgradeMask;
      rs.animTick = this.animTick;
      def.renderProps(this.offCtx, meta, w2off, rs);
    }

    return {
      canvas: this.offCanvas,
      offW: this.offW,
      offH: this.offH,
      fracX,
      fracY,
    };
  }

  public renderLightingToViewport(
    ctx: CanvasRenderingContext2D,
    offsetX: number,
    offsetY: number,
    scale: number,
    fracX: number,
    fracY: number,
    dyn: DynamicLightContext
  ): void {
    const active = this.manager.getActive();
    const baseCamX = Math.floor(this.renderCamX);
    const baseCamY = Math.floor(this.renderCamY);
    this.lighting.prepareFrame(
      active.grid,
      active.meta,
      active.def,
      baseCamX,
      baseCamY,
      this.animTick,
      dyn
    );
    this.lighting.compositeToViewport(ctx, offsetX, offsetY, scale, fracX, fracY);
  }

  /**
   * Renders Core Overcharge viewport edge cues (15..5s / 5..0s) and toroidal direction micro-guidance
   * strictly above the lighting layer with zero per-frame heap allocations.
   */
  public renderOverchargeOverlay(
    ctx: CanvasRenderingContext2D,
    offsetX: number,
    offsetY: number,
    scale: number,
    astroX: number,
    astroY: number,
    remSec: number
  ): void {
    if (remSec <= 0) return;

    const vw = this.viewW;
    const vh = this.viewH;
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    if (remSec <= 5) {
      ctx.fillStyle = (((remSec * 14) | 0) & 1) === 0 ? 'rgba(255, 118, 86, 0.82)' : 'rgba(255, 224, 118, 0.68)';
      for (let i = 0; i < 4; i++) {
        const rx = i & 1 ? vw - 12 : 2;
        const ry = i & 2 ? vh - 4 : 2;
        ctx.fillRect(rx, ry, 10, 2);
        ctx.fillRect(i & 1 ? vw - 4 : 2, i & 2 ? vh - 12 : 4, 2, 8);
      }
    } else if (remSec <= 15) {
      const pulse = 0.5 + 0.5 * Math.sin(this.animTick * 0.24);
      const barW = Math.round(vw * (0.28 + pulse * 0.16));
      const bx = Math.round((vw - barW) * 0.5);
      ctx.fillStyle = pulse > 0.5 ? 'rgba(255, 214, 102, 0.56)' : 'rgba(164, 244, 255, 0.44)';
      ctx.fillRect(bx, 1, barW, 2);
      ctx.fillRect(bx, vh - 3, barW, 2);
    }

    const target = this.resolveOverchargeGuideTarget(astroX, astroY);
    if (target.active) {
      const grid = this.grid;
      const dx = grid.shortestDeltaX(astroX, target.x);
      const dy = target.y - (astroY - 8);
      const dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        const ux = dx / dist;
        const uy = dy / dist;
        const px = -uy;
        const py = ux;
        const sx = vw * 0.5 + grid.shortestDeltaX(this.renderCamX + vw * 0.5, astroX);
        const sy = astroY - this.renderCamY;
        const ax = sx + ux * 16;
        const ay = sy - 8 + uy * 16;
        const isSeal = target.kind === 1;
        const critBlink = isSeal && remSec <= 5 && (((remSec * 14) | 0) & 1) === 1;

        ctx.fillStyle = isSeal
          ? critBlink
            ? '#ff9874'
            : '#ffe480'
          : '#9cfcff';
        ctx.beginPath();
        ctx.moveTo(ax + ux * 3, ay + uy * 3);
        ctx.lineTo(ax - ux * 2 + px * 2, ay - uy * 2 + py * 2);
        ctx.lineTo(ax - ux * 2 - px * 2, ay - uy * 2 - py * 2);
        ctx.closePath();
        ctx.fill();

        // Crisp 1px wing accent dots
        ctx.fillStyle = isSeal ? '#d69eff' : '#ffd87a';
        ctx.fillRect(ax - ux * 2 + px * 2 - 0.5, ay - uy * 2 + py * 2 - 0.5, 1, 1);
        ctx.fillRect(ax - ux * 2 - px * 2 - 0.5, ay - uy * 2 - py * 2 - 0.5, 1, 1);

        // 1px tail dot when distant (> 160px)
        if (dist > 160) {
          ctx.fillStyle = isSeal ? 'rgba(214, 158, 255, 0.85)' : 'rgba(156, 252, 255, 0.82)';
          ctx.fillRect(ax - ux * 4.5 - 0.5, ay - uy * 4.5 - 0.5, 1, 1);
        }
      }
    }

    ctx.restore();
  }

  private drawCoreTransitBand(
    ctx: CanvasRenderingContext2D,
    zone: CoreTransitZone,
    baseCamY: number
  ): void {
    const topSY = Math.round(zone.bandTopY - baseCamY);
    if (topSY >= this.offH) return;
    const trigSY = Math.round(zone.triggerY - baseCamY);
    const startY = Math.max(0, topSY);
    const bandH = this.offH - startY;
    if (bandH <= 0) return;

    const r = zone.glowRGB[0];
    const g = zone.glowRGB[1];
    const b = zone.glowRGB[2];
    const pulse = 0.78 + 0.22 * Math.sin(this.animTick * 0.08);
    ctx.fillStyle = `rgba(${r},${g},${b},${(0.11 * pulse).toFixed(3)})`;
    ctx.fillRect(0, startY, this.offW, bandH);

    if (trigSY >= -8 && trigSY < this.offH + 8) {
      const coreTop = Math.max(0, trigSY - 6);
      const coreH = Math.min(this.offH - coreTop, 14);
      if (coreH > 0) {
        ctx.fillStyle = `rgba(${r},${g},${b},${(0.24 * pulse).toFixed(3)})`;
        ctx.fillRect(0, coreTop, this.offW, coreH);
      }
      if (trigSY >= 0 && trigSY < this.offH) {
        ctx.fillStyle = `rgba(${Math.min(255, r + 50)},${Math.min(255, g + 50)},${Math.min(255, b + 50)},${(0.45 * pulse).toFixed(3)})`;
        ctx.fillRect(0, trigSY, this.offW, 2);
      }
    }
  }

  private drawParkedShip(
    ctx: CanvasRenderingContext2D,
    shipX: number,
    shipY: number,
    shipUnlocked: boolean,
    w2s: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean }
  ): void {
    const ship = w2s(shipX, shipY);
    if (!ship.visible) return;
    const sx = Math.round(ship.sx);
    const sy = Math.round(ship.sy);

    if (!this.def.hasAtmosphere) {
      drawRadialGlow(ctx, sx, sy - 10, 4, 28, 'rgba(94, 240, 245, 0.22)', 'rgba(94, 240, 245, 0)');
    }

    drawRects(ctx, sx, sy, PARKED_SHIP_CMDS);
    const blink = (this.animTick & 24) < 12;
    ctx.fillStyle = shipUnlocked
      ? (blink ? '#69f0ae' : '#2eb872')
      : (blink ? '#ff5268' : '#992233');
    ctx.fillRect(sx - 1, sy - 35, 3, 2);
  }

  private drawOxygenVents(
    ctx: CanvasRenderingContext2D,
    vents: OxygenVent[],
    w2s: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean }
  ): void {
    for (const vent of vents) {
      const vp = w2s(vent.x, vent.y);
      if (!vp.visible) continue;
      const vx = Math.round(vp.sx);
      const vy = Math.round(vp.sy);

      const pulseR = 10 + Math.sin(this.animTick * 0.1 + vent.x) * 1.5;
      drawRadialGlow(ctx, vx, vy - 4, 1, pulseR, 'rgba(94, 246, 240, 0.26)', 'rgba(54, 210, 220, 0)');
      drawRects(ctx, vx, vy, OXYGEN_VENT_CMDS);

      for (let b = 0; b < 3; b++) {
        const phase = (this.animTick * 0.25 + b * 7 + vent.x) % 16;
        const bx = vx + Math.round(Math.sin(phase * 0.6 + b) * 2.2);
        const by = vy - 7 - Math.floor(phase);
        ctx.fillStyle = phase < 10 ? '#b4ffff' : 'rgba(130, 248, 255, 0.55)';
        ctx.fillRect(bx, by, 1, 1);
      }
    }
  }

  private drawThermalCrystals(
    ctx: CanvasRenderingContext2D,
    crystals: ThermalCrystal[],
    w2s: (wx: number, wy: number) => { sx: number; sy: number; visible: boolean }
  ): void {
    for (let i = 0; i < crystals.length; i++) {
      const c = crystals[i];
      const p = w2s(c.x, c.y);
      if (!p.visible) continue;
      const cx = Math.round(p.sx);
      const cy = Math.round(p.sy);
      if (c.collected) {
        drawRects(ctx, cx, cy, THERMAL_BASE_CMDS);
        continue;
      }
      const blink = ((this.animTick + c.x) & 15) < 8;
      ctx.fillStyle = '#5c3024';
      ctx.fillRect(cx - 3, cy - 2, 6, 2);
      ctx.fillStyle = blink ? '#ff7a38' : '#f26528';
      drawRects(ctx, cx, cy, THERMAL_OUTER_RECTS);
      ctx.fillStyle = blink ? '#ffd266' : '#ffaa44';
      drawRects(ctx, cx, cy, THERMAL_INNER_RECTS);
      const phase = (this.animTick * 0.26 + c.x * 0.37) % 11;
      const ex = cx + Math.round(Math.sin(phase * 0.7 + c.x) * 1.8);
      const ey = cy - 9 - (phase | 0);
      ctx.fillStyle = phase < 6 ? '#ffe58c' : '#ff8c3a';
      ctx.fillRect(ex, ey, 1, 1);
    }
  }

  private createStars(count: number): StarDot[] {
    const out: StarDot[] = [];
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      out.push({
        x: rand() * VIEW_W * 2,
        y: rand() * 140,
        brightness: 110 + rand() * 145,
        twinkleSpeed: 0.03 + rand() * 0.07,
        phase: rand() * Math.PI * 2,
      });
    }
    return out;
  }
}
