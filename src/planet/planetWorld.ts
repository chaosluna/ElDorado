import { CellularGrid, StarDot } from './cellularGrid';
import { Material } from './materials';
import {
  applyDoorToGrid,
  evaluateMechanisms,
  getSensorKind,
  MechanismEvents,
  renderMechanisms,
} from './mechanisms';
import { PlanetManager } from './planetManager';
import {
  OxygenVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetId,
  PlanetInstanceMeta,
  PlanetInteractable,
} from './planetTypes';

export const VIEW_W = 320;
export const VIEW_H = 180;

export type TelemetryTone =
  | 'sensor'
  | 'sensor-water'
  | 'sensor-steam'
  | 'sand'
  | 'water'
  | 'steam'
  | 'ice'
  | 'thick-ice'
  | 'basalt'
  | 'lava'
  | 'gate';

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
};

export class PlanetWorld {
  public readonly manager: PlanetManager;
  public camX = 0;
  public camY = 16;
  public animTick = 0;

  private readonly stars: StarDot[];
  private readonly offCanvas: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;
  private readonly buf32: Uint32Array;

  constructor(manager?: PlanetManager) {
    this.manager = manager ?? new PlanetManager();

    this.offCanvas = document.createElement('canvas');
    this.offCanvas.width = VIEW_W;
    this.offCanvas.height = VIEW_H;
    const ctx = this.offCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to create offscreen 2D context');
    ctx.imageSmoothingEnabled = false;
    this.offCtx = ctx;
    this.imageData = ctx.createImageData(VIEW_W, VIEW_H);
    this.buf32 = new Uint32Array(this.imageData.data.buffer);

    this.stars = this.createStars(95);
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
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

  public snapCameraTo(targetX: number, targetY: number): void {
    const grid = this.grid;
    this.camX = grid.wrapX(targetX - VIEW_W * 0.5);
    this.camY = Math.max(0, Math.min(grid.height - VIEW_H, targetY - VIEW_H * 0.62));
  }

  public followCamera(targetX: number, targetY: number, dt: number): void {
    const grid = this.grid;
    const desiredX = grid.wrapX(targetX - VIEW_W * 0.5);
    const dx = grid.shortestDeltaX(this.camX, desiredX);
    const lerp = Math.min(1, dt * 7.5);
    this.camX = grid.wrapX(this.camX + dx * lerp);

    const desiredY = Math.max(0, Math.min(grid.height - VIEW_H, targetY - VIEW_H * 0.58));
    this.camY += (desiredY - this.camY) * lerp;
  }

  public worldToScreen(wx: number, wy: number): { sx: number; sy: number; visible: boolean } {
    const dx = this.grid.shortestDeltaX(this.camX + VIEW_W * 0.5, wx);
    const sx = VIEW_W * 0.5 + dx;
    const sy = wy - this.camY;
    const visible = sx >= -40 && sx <= VIEW_W + 40 && sy >= -48 && sy <= VIEW_H + 48;
    return { sx, sy, visible };
  }

  public screenToWorld(sx: number, sy: number): { wx: number; wy: number } {
    return {
      wx: this.grid.wrapX(this.camX + sx),
      wy: this.camY + sy,
    };
  }

  public findNearestInteractable(px: number, py: number): PlanetInteractable | null {
    let best: PlanetInteractable | null = null;
    let bestDist2 = Infinity;
    const grid = this.grid;

    for (const item of this.meta.interactables) {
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

  public sampleMicroTelemetry(wx: number, wy: number): MicroTelemetrySample | null {
    const sensor = this.findNearestSensor(wx, wy, 16);
    if (sensor) {
      const kind = getSensorKind(sensor);
      if (kind === 'water') {
        return {
          text: `${sensor.label ?? '水感皿'} · ${sensor.count} / ${sensor.threshold}${sensor.active ? ' ✓ 蓄水达标' : ''}`,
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
          text: `${sensor.label ?? '汽压皿'} · ${sensor.count} / ${sensor.threshold}${holdNote}`,
          tone: 'sensor-steam',
        };
      }
      return {
        text: `${sensor.label ?? '感应皿'} · ${sensor.count} / ${sensor.threshold}${sensor.active ? ' ✓ 已激活' : ''}`,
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

    grid.step(ambientHeat);
    if (loopActive) {
      this.manager.syncActiveElapsed(loopElapsed);
    }

    // Evaluate PixelSensorRegions & GridDoors at 10Hz (every 6 ticks)
    if (meta.sensors.length > 0 && this.animTick % 6 === 0) {
      return evaluateMechanisms(grid, meta.sensors, meta.doors, true);
    }
    return null;
  }

  public renderToOffscreen(
    loopProgress: number,
    loopElapsed: number,
    shipUnlocked: boolean,
    statueLinked: boolean,
    memoryPulse: number,
    drawEntities: (ctx: CanvasRenderingContext2D) => void
  ): HTMLCanvasElement {
    const active = this.manager.getActive();
    const { def, grid, meta } = active;

    // 1. Direct Uint32Array pixel terrain + sky + stars
    grid.renderViewport(
      this.buf32,
      VIEW_W,
      VIEW_H,
      this.camX,
      this.camY,
      this.animTick,
      loopProgress,
      this.stars,
      def.theme
    );
    this.offCtx.putImageData(this.imageData, 0, 0);

    const w2s = (wx: number, wy: number) => this.worldToScreen(wx, wy);

    // 2. Shared planet props: Parked Spaceship + Oxygen Crystals + Sensors/Doors/Conduits
    this.drawParkedShip(this.offCtx, meta.shipX, meta.shipY, shipUnlocked);
    this.drawOxygenVents(this.offCtx, meta.oxygenVents);
    renderMechanisms(this.offCtx, meta.sensors, meta.doors, w2s, this.animTick);

    // 3. Planet-specific props (trees, steles, statues, lamps, temple glyphs)
    if (def.renderProps) {
      def.renderProps(this.offCtx, meta, w2s, {
        loopProgress,
        loopElapsed,
        shipUnlocked,
        statueLinked,
        memoryPulse,
        animTick: this.animTick,
      });
    }

    // 4. Astronaut, sampling gun, particles
    drawEntities(this.offCtx);

    return this.offCanvas;
  }

  private drawParkedShip(
    ctx: CanvasRenderingContext2D,
    shipX: number,
    shipY: number,
    shipUnlocked: boolean
  ): void {
    const ship = this.worldToScreen(shipX, shipY);
    if (!ship.visible) return;
    const sx = Math.round(ship.sx);
    const sy = Math.round(ship.sy);

    // Soft oxygen-supply aura on airless planets so player sees the ship refills O2
    if (!this.def.hasAtmosphere) {
      const aura = ctx.createRadialGradient(sx, sy - 10, 4, sx, sy - 10, 28);
      aura.addColorStop(0, 'rgba(94, 240, 245, 0.22)');
      aura.addColorStop(1, 'rgba(94, 240, 245, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(sx - 28, sy - 38, 56, 56);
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

  private drawOxygenVents(ctx: CanvasRenderingContext2D, vents: OxygenVent[]): void {
    for (const vent of vents) {
      const vp = this.worldToScreen(vent.x, vent.y);
      if (!vp.visible) continue;
      const vx = Math.round(vp.sx);
      const vy = Math.round(vp.sy);

      const pulseR = 14 + Math.sin(this.animTick * 0.1 + vent.x) * 2.5;
      const aura = ctx.createRadialGradient(vx, vy - 4, 1, vx, vy - 4, pulseR);
      aura.addColorStop(0, 'rgba(94, 246, 240, 0.36)');
      aura.addColorStop(1, 'rgba(54, 210, 220, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(vx - pulseR, vy - 4 - pulseR, pulseR * 2, pulseR * 2);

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
