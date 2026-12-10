import { CellularGrid, StarDot } from './cellularGrid';
import {
  buildHomeworld,
  HOMEWORLD_H,
  HOMEWORLD_W,
  HomeworldMeta,
  OxygenVent,
  PlanetInteractable,
} from './homeworldBuilder';
import { Material } from './materials';

export const VIEW_W = 320;
export const VIEW_H = 180;

export class PlanetWorld {
  public readonly grid: CellularGrid;
  public meta: HomeworldMeta;
  public camX = 0;
  public camY = 16;
  public animTick = 0;
  public eastGateOpen = false;

  private readonly stars: StarDot[];
  private readonly offCanvas: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;
  private readonly buf32: Uint32Array;

  constructor() {
    this.grid = new CellularGrid(HOMEWORLD_W, HOMEWORLD_H);
    this.meta = buildHomeworld(this.grid);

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

  public reset(): void {
    this.meta = buildHomeworld(this.grid);
    this.animTick = 0;
    this.eastGateOpen = false;
    this.snapCameraTo(this.meta.spawnX, this.meta.spawnY);
  }

  public openObservatoryEastGate(): boolean {
    if (this.eastGateOpen) return false;
    this.eastGateOpen = true;
    const gate = this.meta.eastGateRect;
    for (let y = gate.y; y < gate.y + gate.h; y++) {
      for (let x = gate.x; x < gate.x + gate.w; x++) {
        this.grid.set(x, y, Material.EMPTY);
      }
    }
    return true;
  }

  public findActiveOxygenVent(px: number, py: number): OxygenVent | null {
    for (const vent of this.meta.oxygenVents) {
      const dx = this.grid.shortestDeltaX(px, vent.x);
      const dy = py - vent.y;
      if (dx * dx + dy * dy <= vent.radius * vent.radius) {
        return vent;
      }
    }
    return null;
  }

  public snapCameraTo(targetX: number, targetY: number): void {
    this.camX = this.grid.wrapX(targetX - VIEW_W * 0.5);
    this.camY = Math.max(0, Math.min(HOMEWORLD_H - VIEW_H, targetY - VIEW_H * 0.62));
  }

  public followCamera(targetX: number, targetY: number, dt: number): void {
    const desiredX = this.grid.wrapX(targetX - VIEW_W * 0.5);
    const dx = this.grid.shortestDeltaX(this.camX, desiredX);
    const lerp = Math.min(1, dt * 7.5);
    this.camX = this.grid.wrapX(this.camX + dx * lerp);

    const desiredY = Math.max(0, Math.min(HOMEWORLD_H - VIEW_H, targetY - VIEW_H * 0.58));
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

    for (const item of this.meta.interactables) {
      const dx = this.grid.shortestDeltaX(px, item.x);
      const dy = py - item.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= item.radius * item.radius && d2 < bestDist2) {
        bestDist2 = d2;
        best = item;
      }
    }
    return best;
  }

  public update(loopActive: boolean): void {
    this.animTick += 1;

    // Cozy campfire flames rising continuously
    const cfX = this.meta.campfireX;
    const cfY = this.meta.campfireY;
    for (let dx = -3; dx <= 3; dx++) {
      if (Math.random() < 0.42) {
        this.grid.set(cfX + dx, cfY, Material.FIRE, undefined, 16 + ((Math.random() * 16) | 0));
      }
    }

    // Gentle mountain spring keeping the crystal brook replenished
    if ((this.animTick & 7) === 0) {
      if (this.grid.get(this.meta.springX, this.meta.springY + 3) === Material.EMPTY) {
        this.grid.set(this.meta.springX, this.meta.springY, Material.WATER);
      }
    }

    // Subtle time-linked hourglass trickle near observatory during active loop
    if (loopActive && this.animTick % 26 === 0) {
      const fx = this.meta.sandFissureX + ((this.animTick % 3) - 1);
      if (this.grid.get(fx, this.meta.sandFissureY) === Material.EMPTY) {
        this.grid.set(fx, this.meta.sandFissureY, Material.SAND);
      }
    }

    this.grid.step();
  }

  public renderToOffscreen(
    loopProgress: number,
    shipUnlocked: boolean,
    statueLinked: boolean,
    memoryPulse: number,
    drawEntities: (ctx: CanvasRenderingContext2D) => void
  ): HTMLCanvasElement {
    // 1. Direct Uint32Array pixel terrain + sky + stars
    this.grid.renderViewport(
      this.buf32,
      VIEW_W,
      VIEW_H,
      this.camX,
      this.camY,
      this.animTick,
      loopProgress,
      this.stars
    );
    this.offCtx.putImageData(this.imageData, 0, 0);

    // 2. Crisp pixel-art props & landmarks drawn on the same 320x180 pixel grid
    this.drawBackgroundProps(this.offCtx, shipUnlocked, statueLinked, memoryPulse);

    // 3. Astronaut, sampling gun, particles
    drawEntities(this.offCtx);

    // 4. Memory statue resonance ripple overlay
    if (memoryPulse > 0) {
      const statuePos = this.worldToScreen(513, 134);
      const t = 1 - memoryPulse / 2.4;
      const r = t * 240;
      this.offCtx.save();
      this.offCtx.strokeStyle = `rgba(110, 244, 255, ${(1 - t) * 0.85})`;
      this.offCtx.lineWidth = 3;
      this.offCtx.beginPath();
      this.offCtx.arc(statuePos.sx, statuePos.sy, r, 0, Math.PI * 2);
      this.offCtx.stroke();

      this.offCtx.strokeStyle = `rgba(175, 130, 255, ${(1 - t) * 0.65})`;
      this.offCtx.lineWidth = 2;
      this.offCtx.beginPath();
      this.offCtx.arc(statuePos.sx, statuePos.sy, Math.max(0, r - 18), 0, Math.PI * 2);
      this.offCtx.stroke();
      this.offCtx.restore();
    }

    return this.offCanvas;
  }

  private drawBackgroundProps(
    ctx: CanvasRenderingContext2D,
    shipUnlocked: boolean,
    statueLinked: boolean,
    memoryPulse: number
  ): void {
    // Cozy pixel pine trees
    for (const tree of this.meta.trees) {
      const p = this.worldToScreen(tree.x, tree.y);
      if (!p.visible) continue;
      const bx = Math.round(p.sx);
      const by = Math.round(p.sy);
      ctx.fillStyle = '#5a3a26';
      ctx.fillRect(bx - 1, by - 5, 3, 5);
      ctx.fillStyle = '#25553b';
      for (let tier = 0; tier < 3; tier++) {
        const tw = 9 - tier * 2;
        const ty = by - 8 - tier * 5;
        ctx.fillRect(bx - (tw >> 1), ty, tw, 4);
      }
      ctx.fillStyle = '#387b53';
      ctx.fillRect(bx - 1, by - tree.height + 2, 3, 3);
    }

    // Trail lantern posts (emphasizing seamless planet loop!)
    for (const lamp of this.meta.lanterns) {
      const p = this.worldToScreen(lamp.x, lamp.y);
      if (!p.visible) continue;
      const lx = Math.round(p.sx);
      const ly = Math.round(p.sy);
      ctx.fillStyle = '#6c4b34';
      ctx.fillRect(lx, ly - 10, 2, 10);
      ctx.fillRect(lx, ly - 10, 4, 1);
      const flick = ((this.animTick + lamp.x) & 15) > 2;
      ctx.fillStyle = flick ? '#ffd978' : '#e0a246';
      ctx.fillRect(lx + 3, ly - 9, 2, 2);
    }

    // Soft warm campfire glow halo
    const cf = this.worldToScreen(this.meta.campfireX, this.meta.campfireY - 3);
    if (cf.visible) {
      const pulse = 24 + Math.sin(this.animTick * 0.16) * 3;
      const grad = ctx.createRadialGradient(cf.sx, cf.sy, 2, cf.sx, cf.sy, pulse);
      grad.addColorStop(0, 'rgba(255, 190, 86, 0.34)');
      grad.addColorStop(1, 'rgba(255, 120, 30, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cf.sx - pulse, cf.sy - pulse, pulse * 2, pulse * 2);
    }

    // NPC: Navigator Ela
    const npc = this.worldToScreen(126, 156);
    if (npc.visible) {
      const nx = Math.round(npc.sx);
      const ny = Math.round(npc.sy);
      // Boots & legs
      ctx.fillStyle = '#37485c';
      ctx.fillRect(nx - 3, ny - 4, 2, 4);
      ctx.fillRect(nx + 1, ny - 4, 2, 4);
      // Cloak/suit
      ctx.fillStyle = '#c26b3a';
      ctx.fillRect(nx - 4, ny - 10, 8, 6);
      ctx.fillStyle = '#e8c48d';
      ctx.fillRect(nx - 2, ny - 9, 4, 3);
      // Helmet & visor
      ctx.fillStyle = '#d6e3f0';
      ctx.fillRect(nx - 3, ny - 15, 6, 5);
      ctx.fillStyle = '#4ad7e8';
      ctx.fillRect(nx - 3, ny - 14, 3, 2);
      // Subtle floating exclamation dot if bobbing
      const bob = Math.round(Math.sin(this.animTick * 0.08));
      ctx.fillStyle = '#ffe082';
      ctx.fillRect(nx, ny - 20 + bob, 1, 3);
      ctx.fillRect(nx, ny - 16 + bob, 1, 1);
    }

    // Parked Spaceship on Launch Pad
    const ship = this.worldToScreen(this.meta.shipX, this.meta.shipY);
    if (ship.visible) {
      const sx = Math.round(ship.sx);
      const sy = Math.round(ship.sy);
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

    // Geothermal Stele inside underground cavern
    const steleItem = this.meta.interactables.find((i) => i.kind === 'geothermal_stele');
    const stele = this.worldToScreen(steleItem ? steleItem.x : 334, steleItem ? steleItem.y : 194);
    if (stele.visible) {
      const tx = Math.round(stele.sx);
      const ty = Math.round(stele.sy);
      ctx.fillStyle = '#4e5b7d';
      ctx.fillRect(tx - 4, ty - 13, 8, 13);
      ctx.fillStyle = '#7bf0ff';
      ctx.fillRect(tx - 2, ty - 10, 4, 1);
      ctx.fillRect(tx - 1, ty - 8, 3, 1);
      ctx.fillRect(tx - 2, ty - 6, 4, 1);
    }

    // Underground Oxygen Vents (glowing ancient crystal vents with rising O2 motes)
    for (const vent of this.meta.oxygenVents) {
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

    // Sealed East Observatory Gate Rune (visual indicator that it unlocks from inside)
    if (!this.eastGateOpen) {
      const gate = this.meta.eastGateRect;
      const gp = this.worldToScreen(gate.x + 2, gate.y + 12);
      if (gp.visible) {
        const gx = Math.round(gp.sx);
        const gy = Math.round(gp.sy);
        const pulse = (this.animTick & 31) < 16 ? '#9e7bff' : '#5e4699';
        ctx.fillStyle = pulse;
        ctx.fillRect(gx - 1, gy - 4, 3, 2);
        ctx.fillRect(gx, gy - 1, 1, 5);
      }
    }

    // Launch Code Terminal inside Observatory
    const term = this.worldToScreen(446, 152);
    if (term.visible) {
      const tx = Math.round(term.sx);
      const ty = Math.round(term.sy);
      ctx.fillStyle = '#566482';
      ctx.fillRect(tx - 5, ty - 14, 10, 14);
      ctx.fillStyle = '#14263d';
      ctx.fillRect(tx - 4, ty - 12, 8, 6);
      const glow = (this.animTick & 16) < 10 ? '#ffd86b' : '#5ee6e6';
      ctx.fillStyle = glow;
      ctx.fillRect(tx - 3, ty - 11, 6, 1);
      ctx.fillRect(tx - 3, ty - 9, 4, 1);
      ctx.fillStyle = '#a0b2cc';
      ctx.fillRect(tx - 3, ty - 4, 6, 2);
    }

    // Ancient Memory Statue inside Inner Sanctum
    const statue = this.worldToScreen(513, 148);
    if (statue.visible) {
      const sx = Math.round(statue.sx);
      const sy = Math.round(statue.sy);
      // Monolith body
      ctx.fillStyle = '#5d6b8e';
      ctx.fillRect(sx - 6, sy - 20, 12, 20);
      ctx.fillStyle = '#7c8cb2';
      ctx.fillRect(sx - 5, sy - 22, 10, 3);
      // Horned / spiral Nomai crown
      ctx.fillStyle = '#9aaad0';
      ctx.fillRect(sx - 8, sy - 24, 3, 5);
      ctx.fillRect(sx + 5, sy - 24, 3, 5);
      // Glowing eyes (bright cyan-violet when linked, pulsing amber invite before linked)
      const activeGlow = statueLinked || memoryPulse > 0;
      const eyeColor = activeGlow
        ? '#6cf7ff'
        : (this.animTick & 31) < 16
          ? '#a97fff'
          : '#59428a';
      ctx.fillStyle = eyeColor;
      ctx.fillRect(sx - 4, sy - 16, 2, 2);
      ctx.fillRect(sx + 2, sy - 16, 2, 2);
      ctx.fillRect(sx - 1, sy - 13, 2, 2);

      if (activeGlow) {
        const aura = ctx.createRadialGradient(sx, sy - 14, 2, sx, sy - 14, 20);
        aura.addColorStop(0, 'rgba(108, 247, 255, 0.34)');
        aura.addColorStop(1, 'rgba(108, 247, 255, 0)');
        ctx.fillStyle = aura;
        ctx.fillRect(sx - 20, sy - 34, 40, 40);
      }
    }

    // Star-Chart Chronicle Monolith & decorative background colonnade at Ruin Overlook
    const mono = this.worldToScreen(624, 148);
    if (mono.visible) {
      const mx = Math.round(mono.sx);
      const my = Math.round(mono.sy);
      // Background twin temple columns (purely visual so player walks right through!)
      ctx.fillStyle = 'rgba(72, 84, 114, 0.78)';
      ctx.fillRect(mx - 23, my - 25, 4, 24);
      ctx.fillRect(mx + 19, my - 25, 4, 24);
      ctx.fillStyle = 'rgba(116, 130, 166, 0.65)';
      ctx.fillRect(mx - 22, my - 24, 1, 22);
      ctx.fillRect(mx + 20, my - 24, 1, 22);

      ctx.fillStyle = '#566280';
      ctx.fillRect(mx - 5, my - 17, 10, 17);
      ctx.fillStyle = '#f5c26b';
      ctx.fillRect(mx - 1, my - 13, 2, 2); // Sun glyph
      ctx.fillStyle = '#6de8f5';
      ctx.fillRect(mx - 3, my - 10, 1, 1);
      ctx.fillRect(mx + 2, my - 11, 1, 1);
      ctx.fillRect(mx + 1, my - 7, 1, 1);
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
