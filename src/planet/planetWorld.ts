import {
  LoopPhase,
  UPGRADE_BIT_NOZZLE,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { ScoutBeaconState } from '../entities/scoutBeacon';
import { CellularGrid, GridStepViewport, StarDot } from './cellularGrid';
import { DynamicLightContext, PlanetLightingSystem, SkyAtmosphereState } from './lighting';
import { Material } from './materials';
import {
  applyDoorToGrid,
  drawRadialGlow,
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
    this.lighting = new PlanetLightingSystem(OFF_W, OFF_H, this.grid.width);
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

    // Landing struts
    ctx.fillStyle = '#687990';
    ctx.fillRect(sx - 12, sy - 6, 3, 6);
    ctx.fillRect(sx + 9, sy - 6, 3, 6);
    ctx.fillRect(sx - 14, sy - 1, 6, 1);
    ctx.fillRect(sx + 8, sy - 1, 6, 1);
    // Thruster bell
    ctx.fillStyle = '#3a4658';
    ctx.fillRect(sx - 5, sy - 5, 10, 4);
    // Hull timber & steel plating
    ctx.fillStyle = '#9aa8ba';
    ctx.fillRect(sx - 10, sy - 20, 20, 15);
    ctx.fillStyle = '#b46f3c';
    ctx.fillRect(sx - 9, sy - 15, 18, 6);
    // Nose cone
    ctx.fillStyle = '#ced9e8';
    ctx.fillRect(sx - 7, sy - 25, 14, 5);
    ctx.fillRect(sx - 4, sy - 29, 8, 4);
    ctx.fillRect(sx - 1, sy - 33, 2, 4);
    // Cockpit window
    ctx.fillStyle = '#244768';
    ctx.fillRect(sx - 5, sy - 22, 10, 6);
    ctx.fillStyle = '#6ef2ff';
    ctx.fillRect(sx - 4, sy - 21, 5, 3);
    // Lock/unlock status beacon on antenna
    const blink = (this.animTick & 24) < 12;
    ctx.fillStyle = shipUnlocked
      ? blink
        ? '#69f0ae'
        : '#2eb872'
      : blink
        ? '#ff5268'
        : '#992233';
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

      // Ancient stone vent base & glowing cyan crystal cluster
      ctx.fillStyle = '#475976';
      ctx.fillRect(vx - 4, vy - 3, 8, 3);
      ctx.fillStyle = '#36d6cc';
      ctx.fillRect(vx - 3, vy - 6, 2, 4);
      ctx.fillRect(vx + 1, vy - 5, 2, 3);
      ctx.fillStyle = '#9cfcff';
      ctx.fillRect(vx - 1, vy - 8, 2, 5);

      // Animated rising O2 bubbles
      for (let b = 0; b < 3; b++) {
        const phase = (this.animTick * 0.25 + b * 7 + vent.x) % 16;
        const bx = vx + Math.round(Math.sin(phase * 0.6 + b) * 2.2);
        const by = vy - 7 - Math.floor(phase);
        ctx.fillStyle = phase < 10 ? '#b4ffff' : 'rgba(130, 248, 255, 0.55)';
        ctx.fillRect(bx, by, 1, 1);
      }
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
