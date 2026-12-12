import { ClueId, TIMELINE_WINDOWS } from '../core/types';
import { OrreryKnowledgeState } from '../core/shipLog';

const TAU = Math.PI * 2;
const drawCircle = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: boolean) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill) ctx.fill();
  else ctx.stroke();
};

// Precomputed unit-circle dash vertices (16 crisp dashes) to avoid expensive ctx.setLineDash() per frame
const DASH_RING_SEGS = 16;
const DASH_RING_COS = new Float32Array(DASH_RING_SEGS * 2);
const DASH_RING_SIN = new Float32Array(DASH_RING_SEGS * 2);
for (let i = 0; i < DASH_RING_SEGS; i++) {
  const a0 = (i / DASH_RING_SEGS) * TAU;
  const a1 = ((i + 0.56) / DASH_RING_SEGS) * TAU;
  DASH_RING_COS[i * 2] = Math.cos(a0);
  DASH_RING_SIN[i * 2] = Math.sin(a0);
  DASH_RING_COS[i * 2 + 1] = Math.cos(a1);
  DASH_RING_SIN[i * 2 + 1] = Math.sin(a1);
}

const drawDashedRing = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) => {
  ctx.beginPath();
  for (let i = 0; i < DASH_RING_SEGS * 2; i += 2) {
    ctx.moveTo(cx + DASH_RING_COS[i] * r, cy + DASH_RING_SIN[i] * r);
    ctx.lineTo(cx + DASH_RING_COS[i + 1] * r, cy + DASH_RING_SIN[i + 1] * r);
  }
  ctx.stroke();
};

const drawDashedLine = (
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  dashLen = 4,
  gapLen = 3
) => {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist < 0.5) return;
  const inv = 1 / dist;
  const ux = dx * inv;
  const uy = dy * inv;
  const step = dashLen + gapLen;
  ctx.beginPath();
  for (let d = 0; d < dist; d += step) {
    const end = d + dashLen < dist ? d + dashLen : dist;
    ctx.moveTo(x0 + ux * d, y0 + uy * d);
    ctx.lineTo(x0 + ux * end, y0 + uy * end);
  }
  ctx.stroke();
};

const ORBIT_MAP_HALF_W = 304;
const ORBIT_MAP_HALF_H = 304;
const ORBIT_MAP_W = ORBIT_MAP_HALF_W * 2;
const ORBIT_MAP_H = ORBIT_MAP_HALF_H * 2;
const MAX_TEXT_SPRITES = 96;

interface CachedTextSprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

interface DynamicPillSlot {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  pw: number;
  ph: number;
  usedPW: number;
  usedPH: number;
  w: number;
  h: number;
  distQ: number;
  flags: number;
  qScale: number;
}

interface DynamicTelemetrySlot {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  pw: number;
  ph: number;
  usedPW: number;
  usedPH: number;
  w: number;
  h: number;
  planetId: PlanetBody['id'] | null;
  distQ: number;
  relVQ: number;
  qScale: number;
}

export const COMET_MELT_HEAT_THRESHOLD = 0.65;
export const ORBIT_LEAD_ARC_SECONDS = 10;
const HEAT_DIST_FAR = 190;
const HEAT_DIST_NEAR = 118;

export interface PlanetExploreBadge {
  hasMoreToExplore: boolean;
  completed: boolean;
}

export type PlanetExploreBadgeMap = Partial<Record<PlanetBody['id'], PlanetExploreBadge>>;

export interface PlanetBeaconBadge {
  planetId: PlanetBody['id'];
  text: string;
  alert?: boolean;
}

export interface OrreryPreviewState {
  scrubSec: number;
  knowledge: OrreryKnowledgeState;
  beaconPlanetId?: PlanetBody['id'] | null;
}

export interface MacroWindowProjection {
  label: string;
  beaconExpected: string;
  hot: boolean;
}

export interface OrbitStatePoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  angle: number;
}

export interface OrbitKinematicsOut {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
}

export interface CometThermalArc {
  startAngle: number;
  endAngle: number;
  startTimeSec: number;
  endTimeSec: number;
  points: Array<{ x: number; y: number; heat: number }>;
}

export interface PlanetBody {
  id: 'homeworld' | 'hourglass' | 'comet' | 'hollow' | 'debris';
  name: string;
  shortName: string;
  subtitle: string;
  orbitRx: number;
  orbitRy: number;
  orbitTilt: number;
  angularSpeed: number;
  initialAngle: number;
  radius: number;
  interactRadius: number;
  colorCore: string;
  colorAccent: string;
  landable: boolean;
  scanClue?: ClueId;
  // Live computed position, orbital velocity & analytical orbital acceleration
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  angle: number;
}

export interface SpaceWaypointHitbox {
  planet: PlanetBody;
  sx: number;
  sy: number;
  hitRadius: number;
}

export interface SpaceSafeInsets {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface SpaceStar {
  x: number;
  y: number;
  size: number;
  alpha: number;
}

export class SolarSystem {
  public readonly planets: PlanetBody[];
  public orbitTime = 0;
  public prevOrbitTime = 0;
  public lastClickTargets: SpaceWaypointHitbox[] = [];
  private readonly stars: SpaceStar[];
  public readonly orbits: Float32Array[] = [];
  private readonly leadX = new Float32Array(20);
  private readonly leadY = new Float32Array(20);
  private readonly clickTargetPool: SpaceWaypointHitbox[] = [];
  private readonly twCache = new Map<string, number>();
  private readonly tmp = { x: 0, y: 0 };
  private readonly tmpLive = { x: 0, y: 0 };
  private cachedCometThermalArc: CometThermalArc | null = null;
  private bgC: HTMLCanvasElement | null = null;
  private bgW = 0;
  private bgH = 0;
  private coronas: HTMLCanvasElement[] | null = null;
  private orbitMapC: HTMLCanvasElement | null = null;
  private orbitMapLockedId: PlanetBody['id'] | null | undefined = undefined;
  private orbitMapHot: boolean | null = null;
  private orbitMapDebrisOpen: boolean | null = null;
  private orbitMapScale = -1;
  private spriteScale = 0;
  private readonly pillSprites = new Map<string, CachedTextSprite>();
  private readonly labelSprites = new Map<string, CachedTextSprite>();
  private readonly offscreenPillSlots: DynamicPillSlot[] = [];
  private readonly lockedTelemetrySlot: DynamicTelemetrySlot = {
    canvas: null,
    ctx: null,
    pw: 0,
    ph: 0,
    usedPW: 0,
    usedPH: 0,
    w: 0,
    h: 0,
    planetId: null,
    distQ: -1,
    relVQ: -1,
    qScale: 0,
  };
  private measureCtx: CanvasRenderingContext2D | null = null;

  constructor() {
    this.planets = [
      {
        id: 'hourglass',
        name: '沙漏星',
        shortName: '沙漏星',
        subtitle: '流沙神殿随时间倾泻 · 可着陆',
        orbitRx: 98,
        orbitRy: 98,
        orbitTilt: 0,
        angularSpeed: 0.16,
        initialAngle: 0.7,
        radius: 10,
        interactRadius: 36,
        colorCore: '#e2b25e',
        colorAccent: '#b06d2e',
        landable: true,
        scanClue: 'hourglass_surface',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ax: 0,
        ay: 0,
        angle: 0.7,
      },
      {
        id: 'homeworld',
        name: '壁炉星（母星）',
        shortName: '壁炉星',
        subtitle: '可再入大气层着陆',
        orbitRx: 158,
        orbitRy: 158,
        orbitTilt: 0,
        angularSpeed: 0.095,
        initialAngle: -0.65,
        radius: 13,
        interactRadius: 42,
        colorCore: '#45a87a',
        colorAccent: '#3d8bc9',
        landable: true,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ax: 0,
        ay: 0,
        angle: -0.65,
      },
      {
        id: 'hollow',
        name: '碎空星',
        shortName: '碎空星',
        subtitle: '熔核悬桥与奇点圣殿 · 可着陆',
        orbitRx: 222,
        orbitRy: 222,
        orbitTilt: 0,
        angularSpeed: 0.062,
        initialAngle: 2.3,
        radius: 12,
        interactRadius: 38,
        colorCore: '#6b4d96',
        colorAccent: '#ff6f3d',
        landable: true,
        scanClue: 'orbit_hollow',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ax: 0,
        ay: 0,
        angle: 2.3,
      },
      {
        id: 'comet',
        name: '冰彗星',
        shortName: '冰彗星',
        subtitle: '椭圆轨道 · 近星点 (1:05–2:05) 融冰 · 可着陆',
        orbitRx: 255,
        orbitRy: 118,
        orbitTilt: 0.35,
        angularSpeed: 0.01223,
        initialAngle: 0.409,
        radius: 8,
        interactRadius: 34,
        colorCore: '#8eeeff',
        colorAccent: '#d9fbff',
        landable: true,
        scanClue: 'comet_surface',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ax: 0,
        ay: 0,
        angle: 0.409,
      },
      {
        id: 'debris',
        name: '白洞漂流残骸',
        shortName: '白洞残骸',
        subtitle: '1:52 封匣抛射现身 · 可对接扫描',
        orbitRx: 292,
        orbitRy: 292,
        orbitTilt: 0,
        angularSpeed: 0.062,
        initialAngle: 2.3 + Math.PI,
        radius: 9,
        interactRadius: 36,
        colorCore: '#c896ff',
        colorAccent: '#ffe29c',
        landable: false,
        scanClue: 'hollow_debris',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        ax: 0,
        ay: 0,
        angle: 2.3 + Math.PI,
      },
    ];

    this.stars = this.generateStarfield(160);
    this.cachedCometThermalArc = this.getCometThermalArc(28);
    for (let i = 0; i < 8; i++) {
      this.clickTargetPool.push({ planet: this.planets[0], sx: 0, sy: 0, hitRadius: 0 });
    }
    for (let i = 0; i < this.planets.length; i++) {
      this.offscreenPillSlots.push({
        canvas: null,
        ctx: null,
        pw: 0,
        ph: 0,
        usedPW: 0,
        usedPH: 0,
        w: 0,
        h: 0,
        distQ: -1,
        flags: -1,
        qScale: 0,
      });
    }
    this.initCaches();
    this.update(0);
    this.syncPrev();
  }

  public syncPrev(): void {
    this.prevOrbitTime = this.orbitTime;
  }

  public reset(): void {
    this.orbitTime = this.prevOrbitTime = 0;
    this.update(0);
    this.syncPrev();
  }

  private initCaches(): void {
    for (const p of this.planets) {
      const buf = new Float32Array(146);
      const ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt);
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU, ex = Math.cos(a) * p.orbitRx, ey = Math.sin(a) * p.orbitRy;
        buf[i * 2] = ex * ct - ey * st;
        buf[i * 2 + 1] = ex * st + ey * ct;
      }
      this.orbits.push(buf);
    }
    if (typeof document === 'undefined') return;
    const specs: Array<[string, string, number, string]> = [
      ['rgba(255,244,170,1)', 'rgba(255,175,58,.42)', 0.5, 'rgba(255,120,20,0)'],
      ['rgba(255,155,72,1)', 'rgba(230,60,42,.45)', 0.5, 'rgba(180,20,20,0)'],
      ['rgba(220,252,255,1)', 'rgba(110,210,255,.65)', 0.4, 'rgba(60,120,255,0)'],
    ];
    this.coronas = specs.map(([c0, c1, s1, c2]) => {
      const c = document.createElement('canvas');
      c.width = c.height = 96;
      const g = c.getContext('2d');
      if (g) {
        const rg = g.createRadialGradient(48, 48, 6, 48, 48, 48);
        rg.addColorStop(0, c0); rg.addColorStop(s1, c1); rg.addColorStop(1, c2);
        g.fillStyle = rg; g.fillRect(0, 0, 96, 96);
      }
      return c;
    });
    const w = document.createElement('canvas').getContext('2d');
    if (w) {
      this.measureCtx = w;
      const sample = this.planets.map((p) => p.name).join('') + '☀✦✓◎0123456789m';
      for (const f of ['bold 9.5px sans-serif', 'bold 8.5px monospace', 'bold 7.5px sans-serif', '8px sans-serif']) {
        w.font = f; w.fillText(sample, 0, 12);
      }
    }
  }

  private pushClickTarget(planet: PlanetBody, sx: number, sy: number, hitRadius: number): void {
    const idx = this.lastClickTargets.length;
    let slot = this.clickTargetPool[idx];
    if (!slot) {
      slot = { planet, sx, sy, hitRadius };
      this.clickTargetPool.push(slot);
    } else {
      slot.planet = planet;
      slot.sx = sx;
      slot.sy = sy;
      slot.hitRadius = hitRadius;
    }
    this.lastClickTargets.push(slot);
  }

  private quantizeSpriteScale(renderScale: number): number {
    const clamped = renderScale < 1 ? 1 : renderScale > 2.5 ? 2.5 : renderScale;
    const q = Math.round(clamped * 4) * 0.25;
    if (q !== this.spriteScale) {
      this.spriteScale = q;
      this.pillSprites.clear();
      this.labelSprites.clear();
    }
    return q;
  }

  public ensureBg(cw: number, ch: number): HTMLCanvasElement | null {
    const iw = cw | 0;
    const ih = ch | 0;
    if (typeof document === 'undefined' || iw <= 0 || ih <= 0) return null;
    if (this.bgC && this.bgW === iw && this.bgH === ih) return this.bgC;
    const c = (this.bgC ??= document.createElement('canvas'));
    c.width = this.bgW = iw;
    c.height = this.bgH = ih;
    const g = c.getContext('2d', { alpha: false });
    if (!g) return null;
    g.fillStyle = '#050814';
    g.fillRect(0, 0, iw, ih);
    const neb = g.createRadialGradient(iw * 0.5, ih * 0.5, 10, iw * 0.5, ih * 0.5, Math.max(iw, ih) * 0.65);
    neb.addColorStop(0, 'rgba(22,34,68,.45)');
    neb.addColorStop(0.55, 'rgba(10,16,36,.25)');
    neb.addColorStop(1, 'rgba(5,8,20,0)');
    g.fillStyle = neb;
    g.fillRect(0, 0, iw, ih);
    const ps = Math.max(1, Math.round(Math.min(iw, ih) / 480));
    for (let i = 32; i < this.stars.length; i++) {
      const s = this.stars[i];
      g.fillStyle = `rgba(210,228,255,${(s.alpha * 0.85).toFixed(2)})`;
      g.fillRect((s.x * iw / 1400) | 0, (s.y * ih / 900) | 0, s.size * ps, s.size * ps);
    }
    return c;
  }

  public drawBg(ctx: CanvasRenderingContext2D, cw: number, ch: number, dx = 0, dy = 0): void {
    const iw = cw | 0;
    const ih = ch | 0;
    const bg = this.ensureBg(iw, ih);
    if (bg) ctx.drawImage(bg, dx, dy);
    else { ctx.fillStyle = '#050814'; ctx.fillRect(dx, dy, iw, ih); }
  }

  public isDebrisActive(timeSec = this.orbitTime): boolean {
    return timeSec >= TIMELINE_WINDOWS.hollowDebrisOpenSec;
  }

  public prewarmSpaceCaches(
    vpW: number,
    vpH: number,
    renderScale: number,
    lockedId: PlanetBody['id'] | null
  ): void {
    this.ensureBg(vpW, vpH);
    const qScale = this.quantizeSpriteScale(renderScale);
    const isHotNow = this.getPlanetAmbientHeat('comet') >= COMET_MELT_HEAT_THRESHOLD;
    this.ensureOrbitMap(lockedId, isHotNow, this.isDebrisActive(), qScale);
  }

  private ensureOrbitMap(
    lockedId: PlanetBody['id'] | null,
    isHotNow: boolean,
    isDebrisOpen: boolean,
    qScale: number
  ): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    if (
      this.orbitMapC &&
      this.orbitMapLockedId === lockedId &&
      this.orbitMapHot === isHotNow &&
      this.orbitMapDebrisOpen === isDebrisOpen &&
      this.orbitMapScale === qScale
    ) {
      return this.orbitMapC;
    }
    this.orbitMapLockedId = lockedId;
    this.orbitMapHot = isHotNow;
    this.orbitMapDebrisOpen = isDebrisOpen;
    this.orbitMapScale = qScale;

    const c = (this.orbitMapC ??= document.createElement('canvas'));
    const pw = Math.ceil(ORBIT_MAP_W * qScale);
    const ph = Math.ceil(ORBIT_MAP_H * qScale);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw;
      c.height = ph;
    }
    const g = c.getContext('2d');
    if (!g) return null;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, pw, ph);
    g.setTransform(qScale, 0, 0, qScale, ORBIT_MAP_HALF_W * qScale, ORBIT_MAP_HALF_H * qScale);

    for (let pi = 0; pi < this.planets.length; pi++) {
      const p = this.planets[pi];
      const poly = this.orbits[pi];
      const isLocked = p.id === lockedId;
      g.strokeStyle = isLocked
        ? p.id === 'debris'
          ? 'rgba(218, 178, 255, 0.5)'
          : 'rgba(110, 245, 255, 0.42)'
        : p.id === 'homeworld'
          ? 'rgba(105, 226, 156, 0.22)'
          : p.id === 'debris'
            ? isDebrisOpen
              ? 'rgba(196, 146, 255, 0.24)'
              : 'rgba(155, 124, 210, 0.1)'
            : 'rgba(130, 175, 225, 0.16)';
      g.lineWidth = isLocked ? 1.4 : 1;
      g.beginPath();
      for (let i = 0; i < poly.length; i += 2) {
        if (i === 0) g.moveTo(poly[i], poly[i + 1]);
        else g.lineTo(poly[i], poly[i + 1]);
      }
      g.stroke();
    }

    const thermalArc = (this.cachedCometThermalArc ??= this.getCometThermalArc(28));
    if (thermalArc && thermalArc.points.length >= 2) {
      const pts = thermalArc.points;
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];

      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        if (i === 0) g.moveTo(pts[i].x, pts[i].y);
        else g.lineTo(pts[i].x, pts[i].y);
      }
      g.strokeStyle = isHotNow ? 'rgba(255, 158, 66, 0.34)' : 'rgba(255, 148, 62, 0.2)';
      g.lineWidth = isHotNow ? 6.5 : 5;
      g.lineCap = 'round';
      g.stroke();

      g.strokeStyle = '#ff983c';
      g.lineWidth = isHotNow ? 2.6 : 2;
      g.stroke();

      const q1 = pts.length >> 2;
      const q3 = pts.length - q1;
      g.beginPath();
      for (let i = q1; i < q3; i++) {
        if (i === q1) g.moveTo(pts[i].x, pts[i].y);
        else g.lineTo(pts[i].x, pts[i].y);
      }
      g.strokeStyle = '#58e4ff';
      g.lineWidth = isHotNow ? 2.4 : 1.8;
      g.stroke();

      g.fillStyle = '#ffc978';
      g.beginPath();
      g.arc(p0.x, p0.y, 2.2, 0, TAU);
      g.arc(p1.x, p1.y, 2.2, 0, TAU);
      g.fill();
    }

    return c;
  }

  public drawCachedLabel(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baselineY: number,
    text: string,
    font: string,
    color: string,
    renderScale = this.spriteScale || 1
  ): void {
    if (typeof document === 'undefined') {
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.fillStyle = color;
      ctx.fillText(text, cx, baselineY);
      return;
    }
    const qScale = this.quantizeSpriteScale(renderScale);
    const key = `${font}|${color}|${text}`;
    let sp = this.labelSprites.get(key);
    if (!sp) {
      if (this.labelSprites.size >= MAX_TEXT_SPRITES) {
        const first = this.labelSprites.keys().next().value;
        if (first !== undefined) this.labelSprites.delete(first);
      }
      const mc = (this.measureCtx ??= document.createElement('canvas').getContext('2d'));
      let tw = text.length * 7;
      if (mc) {
        mc.font = font;
        tw = mc.measureText(text).width;
      }
      const w = Math.ceil(tw + 6);
      const h = 16;
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.ceil(w * qScale));
      c.height = Math.max(2, Math.ceil(h * qScale));
      const g = c.getContext('2d');
      if (g) {
        g.setTransform(qScale, 0, 0, qScale, 0, 0);
        g.font = font;
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.fillStyle = color;
        g.fillText(text, w * 0.5, 12);
      }
      sp = { canvas: c, w, h };
      this.labelSprites.set(key, sp);
    }
    ctx.drawImage(sp.canvas, cx - sp.w * 0.5, baselineY - 12, sp.w, sp.h);
  }

  public orbitXY(p: PlanetBody, timeSec: number, out: { x: number; y: number }): void {
    const a = p.initialAngle + p.angularSpeed * timeSec;
    const ex = Math.cos(a) * p.orbitRx, ey = Math.sin(a) * p.orbitRy;
    const ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt);
    out.x = ex * ct - ey * st;
    out.y = ex * st + ey * ct;
  }

  /**
   * Computes exact analytical orbital acceleration (d²r/dt² = -ω² · r) for any circular or
   * tilted-ellipse body at `timeSec` with zero heap allocations.
   */
  public orbitAcc(p: PlanetBody, timeSec: number, out: { x: number; y: number }): void {
    const a = p.initialAngle + p.angularSpeed * timeSec;
    const ex = Math.cos(a) * p.orbitRx;
    const ey = Math.sin(a) * p.orbitRy;
    const negW2 = -(p.angularSpeed * p.angularSpeed);
    if (p.orbitTilt === 0) {
      out.x = ex * negW2;
      out.y = ey * negW2;
    } else {
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      out.x = (ex * ct - ey * st) * negW2;
      out.y = (ex * st + ey * ct) * negW2;
    }
  }

  /**
   * Computes exact analytical position, velocity, and acceleration at `timeSec` into a pre-allocated buffer.
   */
  public orbitKinematics(p: PlanetBody, timeSec: number, out: OrbitKinematicsOut): void {
    const a = p.initialAngle + p.angularSpeed * timeSec;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ex = ca * p.orbitRx;
    const ey = sa * p.orbitRy;
    const dex = -sa * p.orbitRx * p.angularSpeed;
    const dey = ca * p.orbitRy * p.angularSpeed;
    const negW2 = -(p.angularSpeed * p.angularSpeed);
    if (p.orbitTilt === 0) {
      out.x = ex;
      out.y = ey;
      out.vx = dex;
      out.vy = dey;
    } else {
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      out.x = ex * ct - ey * st;
      out.y = ex * st + ey * ct;
      out.vx = dex * ct - dey * st;
      out.vy = dex * st + dey * ct;
    }
    out.ax = out.x * negW2;
    out.ay = out.y * negW2;
  }

  public getHomeworld(): PlanetBody {
    return this.planets[1];
  }

  public getPlanetById(id: PlanetBody['id'] | null): PlanetBody | null {
    if (!id) return null;
    for (let i = 0; i < this.planets.length; i++) {
      if (this.planets[i].id === id) return this.planets[i];
    }
    return null;
  }

  /**
   * Resolves the active space interaction target (landing / orbital scan):
   * - When a planet is locked, strictly prioritizes the locked target (only active inside its interactRadius).
   * - When unlocked, falls back to the nearest planet within its interactRadius.
   */
  public resolveInteractTarget(
    shipX: number,
    shipY: number,
    lockedId: PlanetBody['id'] | null
  ): PlanetBody | null {
    if (lockedId) {
      const locked = this.getPlanetById(lockedId);
      if (!locked) return null;
      const dx = shipX - locked.x;
      const dy = shipY - locked.y;
      return dx * dx + dy * dy <= locked.interactRadius * locked.interactRadius ? locked : null;
    }
    let best: PlanetBody | null = null;
    let bestD2 = Infinity;
    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      const dx = shipX - p.x;
      const dy = shipY - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= p.interactRadius * p.interactRadius && d2 < bestD2) {
        bestD2 = d2;
        best = p;
      }
    }
    return best;
  }

  /**
   * Computes exact tilted-ellipse orbital position & velocity at arbitrary `timeSec`.
   * Single source of truth shared by live simulation, locked lead-arc prediction, and thermal arc sampling.
   */
  public computeOrbitState(p: PlanetBody, timeSec: number): OrbitStatePoint {
    const a = p.initialAngle + p.angularSpeed * timeSec;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ex = ca * p.orbitRx;
    const ey = sa * p.orbitRy;
    const dex = -sa * p.orbitRx * p.angularSpeed;
    const dey = ca * p.orbitRy * p.angularSpeed;
    const ct = Math.cos(p.orbitTilt);
    const st = Math.sin(p.orbitTilt);
    const x = ex * ct - ey * st;
    const y = ex * st + ey * ct;
    const negW2 = -(p.angularSpeed * p.angularSpeed);
    return {
      x,
      y,
      vx: dex * ct - dey * st,
      vy: dex * st + dey * ct,
      ax: x * negW2,
      ay: y * negW2,
      angle: a,
    };
  }

  public getAmbientHeatAt(x: number, y: number): number {
    const d = Math.sqrt(x * x + y * y);
    return Math.max(0, Math.min(1, (HEAT_DIST_FAR - d) / (HEAT_DIST_FAR - HEAT_DIST_NEAR)));
  }

  /**
   * Computes normalized solar ambient heat [0, 1] for a body based on heliocentric distance.
   * Pre-wired for Ice Comet perihelion melting (ambientHeat >= 0.65 during ~1:05..2:05).
   */
  public getPlanetAmbientHeat(planetId: PlanetBody['id']): number {
    const p = this.getPlanetById(planetId);
    return p ? this.getAmbientHeatAt(p.x, p.y) : 0;
  }

  /**
   * Pure analytical heat evaluation for Ice Comet at arbitrary loop time `timeSec` (zero side effects).
   */
  public getCometHeatAtTime(timeSec: number): number {
    const comet = this.getPlanetById('comet');
    if (!comet) return 0;
    this.orbitXY(comet, timeSec, this.tmp);
    return this.getAmbientHeatAt(this.tmp.x, this.tmp.y);
  }

  /**
   * Pure macroscopic window & ScoutBeacon expectation forecast for a known body at `scrubSec`.
   */
  public getMacroForecast(planetId: PlanetBody['id'], scrubSec: number): MacroWindowProjection {
    const t = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, scrubSec));
    if (planetId === 'hourglass') {
      if (t < TIMELINE_WINDOWS.hourglassMidSec) {
        return { label: '早窗 · 下殿畅通', beaconExpected: '📡 预期：下殿畅通', hot: false };
      }
      if (t < TIMELINE_WINDOWS.hourglassLateSec) {
        return { label: '中窗 · 沙坡升起', beaconExpected: '📡 预期：中殿沙升/下殿渐埋', hot: false };
      }
      return { label: '晚窗 · 漏斗塔显露', beaconExpected: '📡 预期：漏斗塔已显露', hot: true };
    }
    if (planetId === 'comet') {
      const heat = this.getCometHeatAtTime(t);
      if (heat >= COMET_MELT_HEAT_THRESHOLD) {
        return {
          label: `☀ 融冰热区 ${Math.round(heat * 100)}%`,
          beaconExpected: '📡 预期：近星玄冰融通',
          hot: true,
        };
      }
      if (t > TIMELINE_WINDOWS.cometMeltEndSec) {
        return { label: '退离近星 · 裂隙已通', beaconExpected: '📡 预期：北裂隙保持畅通', hot: false };
      }
      return { label: '❄ 远星冰封', beaconExpected: '📡 预期：万年玄冰封锁', hot: false };
    }
    if (planetId === 'hollow') {
      if (t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec) {
        return { label: '1:45 悬桥崩塌 · 裂隙敞开', beaconExpected: '📡 预期：悬桥已崩 · 裂隙敞开', hot: true };
      }
      if (t >= 75) {
        return { label: '中窗 · 悬桥蚀裂中', beaconExpected: '📡 预期：熔岩持续蚀裂悬桥', hot: false };
      }
      return { label: '早窗 · 悬桥可通行', beaconExpected: '📡 预期：悬桥尚可护桥通行', hot: false };
    }
    if (planetId === 'debris') {
      if (t >= TIMELINE_WINDOWS.hollowDebrisOpenSec) {
        return { label: '1:52 残骸现身 · 可对接', beaconExpected: '📡 封匣已抛射至外环残骸带', hot: true };
      }
      if (t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec) {
        return { label: '封匣穿越奇点中', beaconExpected: '📡 封匣正穿越奇点隧道', hot: false };
      }
      return { label: '外环奇点带 · 待抛射', beaconExpected: '📡 尚无实体残骸抛射', hot: false };
    }
    return t >= TIMELINE_WINDOWS.redGiantStartSec
      ? { label: '红巨星警戒期', beaconExpected: '📡 预期：恒星坍缩预警', hot: true }
      : { label: '大气安全轨道', beaconExpected: '📡 预期：母星环境稳定', hot: false };
  }

  /**
   * Computes the exact orbital arc on the Ice Comet's ellipse where `ambientHeat >= 0.65`
   * during the 180s loop pass, derived directly from the live thermal formula & orbital parameters.
   */
  public getCometThermalArc(samples = 28): CometThermalArc | null {
    const comet = this.getPlanetById('comet');
    if (!comet) return null;
    const rx2 = comet.orbitRx * comet.orbitRx;
    const ry2 = comet.orbitRy * comet.orbitRy;
    const dMax = HEAT_DIST_FAR - COMET_MELT_HEAT_THRESHOLD * (HEAT_DIST_FAR - HEAT_DIST_NEAR);
    const cosLim = Math.sqrt(Math.max(0, Math.min(1, (dMax * dMax - ry2) / Math.max(1, rx2 - ry2))));
    const startAngle = Math.acos(cosLim);
    const endAngle = Math.PI - startAngle;
    const ct = Math.cos(comet.orbitTilt);
    const st = Math.sin(comet.orbitTilt);
    const points: CometThermalArc['points'] = [];
    for (let i = 0; i <= samples; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / samples;
      const ex = Math.cos(a) * comet.orbitRx;
      const ey = Math.sin(a) * comet.orbitRy;
      const x = ex * ct - ey * st;
      const y = ex * st + ey * ct;
      points.push({ x, y, heat: this.getAmbientHeatAt(x, y) });
    }
    return {
      startAngle,
      endAngle,
      startTimeSec: (startAngle - comet.initialAngle) / comet.angularSpeed,
      endTimeSec: (endAngle - comet.initialAngle) / comet.angularSpeed,
      points,
    };
  }

  public pickPlanetAtLogical(lx: number, ly: number): PlanetBody | null {
    let best: PlanetBody | null = null;
    let bestD2 = Infinity;
    for (const target of this.lastClickTargets) {
      const dx = lx - target.sx;
      const dy = ly - target.sy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= target.hitRadius * target.hitRadius && d2 < bestD2) {
        bestD2 = d2;
        best = target.planet;
      }
    }
    return best;
  }

  public update(dt: number): void {
    this.prevOrbitTime = this.orbitTime;
    this.orbitTime += dt;
    const t = this.orbitTime;
    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      const a = p.initialAngle + p.angularSpeed * t;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ex = ca * p.orbitRx;
      const ey = sa * p.orbitRy;
      const dex = -sa * p.orbitRx * p.angularSpeed;
      const dey = ca * p.orbitRy * p.angularSpeed;
      if (p.orbitTilt === 0) {
        p.x = ex;
        p.y = ey;
        p.vx = dex;
        p.vy = dey;
      } else {
        const ct = Math.cos(p.orbitTilt);
        const st = Math.sin(p.orbitTilt);
        p.x = ex * ct - ey * st;
        p.y = ex * st + ey * ct;
        p.vx = dex * ct - dey * st;
        p.vy = dex * st + dey * ct;
      }
      const negW2 = -(p.angularSpeed * p.angularSpeed);
      p.ax = p.x * negW2;
      p.ay = p.y * negW2;
      p.angle = a;
    }
  }

  public getSunRadius(loopProgress: number): number {
    // Swells as a red giant near end of loop, then contracts sharply right before supernova
    if (loopProgress < 0.65) return 26;
    if (loopProgress < 0.94) {
      const t = (loopProgress - 0.65) / 0.29;
      return 26 + t * 18;
    }
    const collapse = (loopProgress - 0.94) / 0.06;
    return Math.max(10, 44 - collapse * 32);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    camX: number,
    camY: number,
    loopProgress: number,
    nearestId: string | null,
    lockedId: PlanetBody['id'] | null,
    shipX: number,
    shipY: number,
    shipVx: number,
    shipVy: number,
    exploreBadges?: PlanetExploreBadgeMap,
    beaconBadge?: PlanetBeaconBadge | null,
    orreryPreview?: OrreryPreviewState | null,
    renderOrbitTime = this.orbitTime,
    safeInsets?: SpaceSafeInsets,
    renderScale = 1
  ): void {
    this.lastClickTargets.length = 0;
    const qScale = this.quantizeSpriteScale(renderScale);

    // 32 bright foreground parallax stars in a single fillStyle pass (zero per-star string allocs!)
    ctx.fillStyle = 'rgba(220, 238, 255, 0.78)';
    for (let i = 0; i < 32 && i < this.stars.length; i++) {
      const s = this.stars[i];
      const sx = (((s.x - camX * 0.2) % viewW) + viewW) % viewW;
      const sy = (((s.y - camY * 0.2) % viewH) + viewH) % viewH;
      ctx.fillRect(sx | 0, sy | 0, s.size, s.size);
    }

    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;
    const offX = halfW - camX;
    const offY = halfH - camY;

    // Static orbital guide paths + Ice Comet perihelion thermal arc from pre-baked offscreen sprite!
    const thermalArc = (this.cachedCometThermalArc ??= this.getCometThermalArc(28));
    const cometHeat = this.getPlanetAmbientHeat('comet');
    const isHotNow = cometHeat >= COMET_MELT_HEAT_THRESHOLD;
    const debrisOpen = this.isDebrisActive(renderOrbitTime);
    const orbitMap = this.ensureOrbitMap(lockedId, isHotNow, debrisOpen, qScale);
    if (orbitMap) {
      const omX = offX - ORBIT_MAP_HALF_W;
      const omY = offY - ORBIT_MAP_HALF_H;
      if (omX + ORBIT_MAP_W > 0 && omX < viewW && omY + ORBIT_MAP_H > 0 && omY < viewH) {
        ctx.drawImage(orbitMap, omX, omY, ORBIT_MAP_W, ORBIT_MAP_H);
      }
    } else {
      ctx.save();
      for (let pi = 0; pi < this.planets.length; pi++) {
        const p = this.planets[pi];
        const poly = this.orbits[pi];
        const isLocked = p.id === lockedId;
        ctx.strokeStyle = isLocked
          ? 'rgba(110, 245, 255, 0.42)'
          : p.id === 'homeworld'
            ? 'rgba(105, 226, 156, 0.22)'
            : 'rgba(130, 175, 225, 0.16)';
        ctx.lineWidth = isLocked ? 1.4 : 1;
        ctx.beginPath();
        for (let i = 0; i < poly.length; i += 2) {
          const sx = offX + poly[i];
          const sy = offY + poly[i + 1];
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    if (thermalArc && thermalArc.points.length >= 2) {
      const pMid = thermalArc.points[thermalArc.points.length >> 1];
      const midSX = offX + pMid.x;
      const midSY = offY + pMid.y;
      if (midSX >= 36 && midSX <= viewW - 36 && midSY >= 28 && midSY <= viewH - 24) {
        const md = Math.sqrt(pMid.x * pMid.x + pMid.y * pMid.y) || 1;
        this.drawCachedLabel(
          ctx,
          midSX + (pMid.x / md) * 14,
          midSY + (pMid.y / md) * 14,
          '☀ 融冰热区',
          'bold 7.5px sans-serif',
          isHotNow ? '#a6fbff' : 'rgba(255, 206, 138, 0.85)',
          qScale
        );
      }
    }

    // Locked target future orbital lead arc (manual segmented dashes -> zero ctx.setLineDash!)
    if (lockedId) {
      const lp = this.getPlanetById(lockedId);
      if (lp) {
        const segs = 16;
        const ct = Math.cos(lp.orbitTilt);
        const st = Math.sin(lp.orbitTilt);
        for (let i = 0; i <= segs; i++) {
          const dt = (ORBIT_LEAD_ARC_SECONDS * i) / segs;
          const a = lp.initialAngle + lp.angularSpeed * (renderOrbitTime + dt);
          const ex = Math.cos(a) * lp.orbitRx;
          const ey = Math.sin(a) * lp.orbitRy;
          this.leadX[i] = ex * ct - ey * st;
          this.leadY[i] = ex * st + ey * ct;
        }
        ctx.strokeStyle = 'rgba(116, 247, 255, 0.88)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < segs; i++) {
          const x0 = offX + this.leadX[i];
          const y0 = offY + this.leadY[i];
          const x1 = offX + this.leadX[i + 1];
          const y1 = offY + this.leadY[i + 1];
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 + (x1 - x0) * 0.62, y0 + (y1 - y0) * 0.62);
        }
        ctx.stroke();

        const ex = offX + this.leadX[segs];
        const ey = offY + this.leadY[segs];
        const dir = Math.atan2(
          this.leadY[segs] - this.leadY[segs - 1],
          this.leadX[segs] - this.leadX[segs - 1]
        );
        const dc = Math.cos(dir);
        const ds = Math.sin(dir);
        ctx.fillStyle = '#74f7ff';
        ctx.beginPath();
        ctx.moveTo(ex + 4.5 * dc, ey + 4.5 * ds);
        ctx.lineTo(ex - 2.5 * dc + 3 * ds, ey - 2.5 * ds - 3 * dc);
        ctx.lineTo(ex - dc, ey - ds);
        ctx.lineTo(ex - 2.5 * dc - 3 * ds, ey - 2.5 * ds + 3 * dc);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Central Star: Helios (uses pre-rendered 96x96 corona sprite -> 0 createRadialGradient/frame!)
    const sunSX = offX;
    const sunSY = offY;
    const sunR = this.getSunRadius(loopProgress);
    const collapsing = loopProgress >= 0.94;
    const redGiant = loopProgress >= 0.65 && !collapsing;

    const coronaR = sunR * 2.4;
    if (
      sunSX + coronaR >= 0 &&
      sunSX - coronaR <= viewW &&
      sunSY + coronaR >= 0 &&
      sunSY - coronaR <= viewH
    ) {
      if (this.coronas) {
        const sp = this.coronas[collapsing ? 2 : redGiant ? 1 : 0];
        ctx.drawImage(sp, sunSX - coronaR, sunSY - coronaR, coronaR * 2, coronaR * 2);
      }

      ctx.fillStyle = collapsing ? '#e0fcff' : redGiant ? '#ff6a3c' : '#ffe37a';
      drawCircle(ctx, sunSX, sunSY, sunR, true);
    }

    // Draw planets & track on-screen click targets
    const edgeLeft = safeInsets?.left ?? 36;
    const edgeRight = viewW - (safeInsets?.right ?? 36);
    const edgeMinY = safeInsets?.top ?? 44;
    const edgeMaxY = viewH - (safeInsets?.bottom ?? 30);
    const tmpPos = this.tmp;

    for (let pi = 0; pi < this.planets.length; pi++) {
      const p = this.planets[pi];
      this.orbitXY(p, renderOrbitTime, tmpPos);
      const pwx = tmpPos.x;
      const pwy = tmpPos.y;
      const px = offX + pwx;
      const py = offY + pwy;
      const isLocked = p.id === lockedId;
      const dShipX = pwx - shipX;
      const dShipY = pwy - shipY;
      const dist = Math.sqrt(dShipX * dShipX + dShipY * dShipY);
      const dVx = shipVx - p.vx;
      const dVy = shipVy - p.vy;
      const relV = Math.sqrt(dVx * dVx + dVy * dVy);

      // Register planet disc click hitbox (pooled -> zero GC!)
      this.pushClickTarget(p, px, py, p.radius + 16);

      // Frustum-cull planet disc/tail/ring draw calls when completely outside viewport (saves ~75% in portrait!)
      const drawMargin = p.id === 'comet' ? 76 : Math.max(p.interactRadius, p.radius + 14);
      const discVisible =
        px + drawMargin >= 0 &&
        px - drawMargin <= viewW &&
        py + drawMargin >= 0 &&
        py - drawMargin <= viewH;

      if (discVisible) {
        // Comet icy tail pointing away from Sun (2-pass solid alpha strokes -> 0 createLinearGradient!)
        if (p.id === 'comet') {
          const dSun = Math.sqrt(pwx * pwx + pwy * pwy) || 1;
          const heat = this.getAmbientHeatAt(pwx, pwy);
          const awayX = pwx / dSun;
          const awayY = pwy / dSun;
          const tailLen = 28 + heat * 36;
          ctx.lineCap = 'round';
          ctx.strokeStyle =
            heat >= 0.65 ? 'rgba(120, 232, 255, 0.32)' : 'rgba(120, 210, 255, 0.18)';
          ctx.lineWidth = heat >= 0.65 ? 9 : 6.5;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + awayX * tailLen, py + awayY * tailLen);
          ctx.stroke();

          ctx.strokeStyle =
            heat >= 0.65 ? 'rgba(215, 252, 255, 0.72)' : 'rgba(165, 246, 255, 0.48)';
          ctx.lineWidth = heat >= 0.65 ? 5 : 3.8;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + awayX * (tailLen * 0.52), py + awayY * (tailLen * 0.52));
          ctx.stroke();
          ctx.lineCap = 'butt';
        }

        if (nearestId === p.id) {
          ctx.strokeStyle = p.landable ? '#69e29c' : p.id === 'debris' && debrisOpen ? '#ffd87a' : '#5ee6e6';
          ctx.lineWidth = 1.5;
          drawDashedRing(ctx, px, py, p.interactRadius);
        }

        if (p.id === 'debris') {
          const rot = renderOrbitTime * 1.4;
          if (!debrisOpen) {
            ctx.strokeStyle = 'rgba(176, 134, 255, 0.34)';
            ctx.lineWidth = 1.1;
            drawDashedRing(ctx, px, py, p.radius + 1);
            ctx.fillStyle = 'rgba(180, 140, 255, 0.22)';
            drawCircle(ctx, px, py, p.radius * 0.52, true);
            ctx.fillStyle = 'rgba(210, 178, 255, 0.55)';
            for (let k = 0; k < 4; k++) {
              const ka = rot + k * 1.5708;
              ctx.fillRect(px + Math.cos(ka) * 8 - 1, py + Math.sin(ka) * 8 - 1, 2, 2);
            }
          } else {
            const wp = (renderOrbitTime * 0.72) % 1;
            ctx.strokeStyle = `rgba(218, 168, 255, ${((1 - wp) * 0.62).toFixed(2)})`;
            ctx.lineWidth = 1.4;
            drawCircle(ctx, px, py, p.radius + wp * 18, false);

            ctx.fillStyle = 'rgba(182, 128, 255, 0.28)';
            drawCircle(ctx, px, py, p.radius + 3.5, true);
            ctx.fillStyle = '#e8d8ff';
            drawCircle(ctx, px, py, 4.2, true);
            ctx.strokeStyle = '#ffd87a';
            ctx.lineWidth = 1.5;
            drawCircle(ctx, px, py, p.radius + 1.5, false);

            // Fractured ancient casket shards orbiting the white-hole rim
            ctx.fillStyle = '#ffe29c';
            ctx.fillRect(px + Math.cos(rot) * 6.5 - 2, py + Math.sin(rot) * 6.5 - 1.5, 4, 3);
            ctx.fillStyle = '#b988ff';
            ctx.fillRect(px - Math.cos(rot) * 6.5 - 2, py - Math.sin(rot) * 6.5 - 1.5, 4, 3);
            ctx.fillStyle = '#fff5d6';
            ctx.fillRect(px + Math.cos(rot + 1.9) * 9 - 1, py + Math.sin(rot + 1.9) * 9 - 1, 2, 2);
          }
        } else {
          ctx.fillStyle = p.colorCore;
          drawCircle(ctx, px, py, p.radius, true);

          ctx.fillStyle = p.colorAccent;
          drawCircle(ctx, px + p.radius * 0.25, py - p.radius * 0.15, p.radius * 0.45, true);

          if (p.landable) {
            ctx.strokeStyle =
              p.id === 'hourglass'
                ? 'rgba(255, 214, 118, 0.68)'
                : p.id === 'comet'
                  ? 'rgba(126, 246, 255, 0.78)'
                  : p.id === 'hollow'
                    ? 'rgba(184, 138, 255, 0.78)'
                    : 'rgba(130, 238, 255, 0.55)';
            ctx.lineWidth = 2;
            drawCircle(ctx, px, py, p.radius + 2.5, false);
          }
        }

        // Locked target corner reticle brackets (uses interpolated renderOrbitTime for 120Hz fluidity)
        if (isLocked) {
          const br = p.radius + 7 + Math.sin(renderOrbitTime * 6) * 1.2;
          const arm = 5;
          ctx.strokeStyle = '#6ef2ff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          // Top-left
          ctx.moveTo(px - br, py - br + arm);
          ctx.lineTo(px - br, py - br);
          ctx.lineTo(px - br + arm, py - br);
          // Top-right
          ctx.moveTo(px + br - arm, py - br);
          ctx.lineTo(px + br, py - br);
          ctx.lineTo(px + br, py - br + arm);
          // Bottom-left
          ctx.moveTo(px - br, py + br - arm);
          ctx.lineTo(px - br, py + br);
          ctx.lineTo(px - br + arm, py + br);
          // Bottom-right
          ctx.moveTo(px + br - arm, py + br);
          ctx.lineTo(px + br, py + br);
          ctx.lineTo(px + br, py + br - arm);
          ctx.stroke();
        }
      }

      // Crisp planet label, exploration status badge & telemetry when on-screen
      const onScreen = px >= 14 && px <= viewW - 14 && py >= 20 && py <= viewH - 14;
      const badgeInfo =
        p.landable || (p.id === 'debris' && debrisOpen) ? exploreBadges?.[p.id] : undefined;
      if (onScreen) {
        const displayName = p.id === 'debris' && !debrisOpen ? '外环奇点带' : p.name;
        if (badgeInfo) {
          this.drawTagPill(
            ctx,
            px,
            py - p.radius - 23,
            badgeInfo.completed ? '✓ 已全破' : p.id === 'debris' ? '✦ 封匣现身' : '✦ 待探明',
            'bold 7.5px sans-serif',
            11,
            badgeInfo.completed ? 'rgba(10, 32, 24, 0.86)' : 'rgba(32, 24, 12, 0.86)',
            badgeInfo.completed ? 'rgba(105, 226, 156, 0.78)' : 'rgba(245, 180, 84, 0.78)',
            badgeInfo.completed ? '#9ef5c2' : '#ffe29c',
            0.9,
            true,
            qScale
          );
        }

        this.drawCachedLabel(
          ctx,
          px,
          py - p.radius - 8,
          isLocked ? `◎ ${displayName}` : displayName,
          'bold 9.5px sans-serif',
          isLocked
            ? '#74f7ff'
            : nearestId === p.id
              ? '#fff4d2'
              : p.id === 'debris' && !debrisOpen
                ? 'rgba(185, 165, 225, 0.62)'
                : 'rgba(210, 228, 248, 0.88)',
          qScale
        );
        if (isLocked) {
          this.drawLockedTelemetrySprite(ctx, px, py + p.radius + 15, p.id, dist, relV, qScale);
        }
        if (beaconBadge && beaconBadge.planetId === p.id) {
          const by = py + p.radius + (isLocked ? 27 : 15);
          this.drawTagPill(
            ctx,
            px,
            by,
            beaconBadge.text,
            'bold 7.5px sans-serif',
            12,
            beaconBadge.alert ? 'rgba(48, 26, 12, 0.9)' : 'rgba(8, 28, 42, 0.9)',
            beaconBadge.alert ? 'rgba(255, 180, 76, 0.85)' : 'rgba(94, 240, 245, 0.82)',
            beaconBadge.alert ? '#ffe2a6' : '#a6fbff',
            0.95,
            true,
            qScale
          );
        }
      } else if (p.id !== 'debris' || debrisOpen || isLocked) {
        // Off-screen edge directional waypoint for active bodies!
        const dx = px - halfW;
        const dy = py - halfH;
        const ang = Math.atan2(dy, dx);
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const maxDxLeft = Math.max(8, halfW - edgeLeft);
        const maxDxRight = Math.max(8, edgeRight - halfW);
        const maxDyTop = Math.max(8, halfH - edgeMinY);
        const maxDyBot = Math.max(8, edgeMaxY - halfH);

        let t = Infinity;
        if (dx < -0.001) {
          t = Math.min(t, Math.abs(maxDxLeft / dx));
        } else if (dx > 0.001) {
          t = Math.min(t, Math.abs(maxDxRight / dx));
        }
        if (dy < -0.001) {
          t = Math.min(t, Math.abs(maxDyTop / dy));
        } else if (dy > 0.001) {
          t = Math.min(t, Math.abs(maxDyBot / dy));
        }
        if (!Number.isFinite(t)) t = 0;

        const ix = Math.max(edgeLeft, Math.min(edgeRight, halfW + dx * t));
        const iy = Math.max(edgeMinY, Math.min(edgeMaxY, halfH + dy * t));

        // Allow clicking edge indicator directly to lock onto this planet (pooled -> zero GC!)
        this.pushClickTarget(p, ix, iy, 18);

        // Directional arrow pointing toward off-screen body (inline rotated -> zero ctx.save/restore!)
        ctx.fillStyle = isLocked ? '#6ef2ff' : p.colorCore;
        ctx.strokeStyle = isLocked ? '#fff5c4' : 'rgba(5, 10, 22, 0.9)';
        ctx.lineWidth = isLocked ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(ix + 8 * ca, iy + 8 * sa);
        ctx.lineTo(ix - 4 * ca + 5 * sa, iy - 4 * sa - 5 * ca);
        ctx.lineTo(ix - 2 * ca, iy - 2 * sa);
        ctx.lineTo(ix - 4 * ca - 5 * sa, iy - 4 * sa + 5 * ca);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Compact readable pill slightly inward from arrow (reusable per-planet sprite cache -> zero per-frame fillText!)
        const labelPadX = Math.max(40, edgeLeft);
        const labelMaxX = Math.min(viewW - 40, edgeRight);
        const labelX = Math.max(labelPadX, Math.min(labelMaxX, ix - ca * 16));
        const labelY = Math.max(edgeMinY + 6, Math.min(edgeMaxY - 4, iy - sa * 14));
        const statusCode = badgeInfo ? (badgeInfo.completed ? 2 : 1) : 0;
        const hasBeaconHere = beaconBadge?.planetId === p.id;
        this.drawOffscreenWaypointPill(
          ctx,
          pi,
          p,
          labelX,
          labelY,
          dist,
          isLocked,
          statusCode,
          qScale
        );
        if (hasBeaconHere && beaconBadge) {
          const preferAbove = labelY > edgeMaxY - 18;
          const subY = Math.max(
            edgeMinY + 6,
            Math.min(edgeMaxY - 4, labelY + (preferAbove ? -14 : 14))
          );
          this.drawTagPill(
            ctx,
            labelX,
            subY,
            beaconBadge.text,
            'bold 7px sans-serif',
            11,
            beaconBadge.alert ? 'rgba(48, 26, 12, 0.92)' : 'rgba(8, 28, 42, 0.92)',
            beaconBadge.alert ? 'rgba(255, 180, 76, 0.85)' : 'rgba(94, 240, 245, 0.82)',
            beaconBadge.alert ? '#ffe2a6' : '#a6fbff',
            0.9,
            true,
            qScale
          );
        }
      }
    }

    // v0.35 Knowledge-Gated Holographic Orrery Time-Scrub Projection (pure analytical computeOrbitState)
    if (orreryPreview) {
      this.renderSpaceOrreryGhosts(
        ctx,
        viewW,
        viewH,
        offX,
        offY,
        orreryPreview,
        renderOrbitTime,
        qScale
      );
    }
  }

  private renderSpaceOrreryGhosts(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    offX: number,
    offY: number,
    preview: OrreryPreviewState,
    renderOrbitTime: number,
    qScale: number
  ): void {
    const scrubSec = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, preview.scrubSec));
    const scrubProg = scrubSec / TIMELINE_WINDOWS.durationSec;

    // Preview Sun radius halo when scrubbing into red-giant / collapse window (zero setLineDash!)
    const sunSX = offX;
    const sunSY = offY;
    const projSunR = this.getSunRadius(scrubProg);
    ctx.save();
    ctx.strokeStyle =
      scrubSec >= TIMELINE_WINDOWS.redGiantStartSec
        ? 'rgba(255, 118, 92, 0.72)'
        : 'rgba(130, 236, 255, 0.42)';
    ctx.lineWidth = 1.4;
    drawDashedRing(ctx, sunSX, sunSY, projSunR + 2);

    for (let pi = 0; pi < this.planets.length; pi++) {
      const p = this.planets[pi];
      const unlocked = Boolean(preview.knowledge[p.id]);
      this.orbitXY(p, scrubSec, this.tmp);
      const gx = offX + this.tmp.x;
      const gy = offY + this.tmp.y;

      if (!unlocked) {
        ctx.strokeStyle = 'rgba(120, 146, 186, 0.28)';
        ctx.fillStyle = 'rgba(90, 110, 148, 0.14)';
        ctx.lineWidth = 1;
        drawCircle(ctx, gx, gy, p.radius, true);
        drawDashedRing(ctx, gx, gy, p.radius);
        if (gx >= 16 && gx <= viewW - 16 && gy >= 18 && gy <= viewH - 16) {
          this.drawCachedLabel(
            ctx,
            gx,
            gy - p.radius - 5,
            '? 未探明',
            'bold 7.5px sans-serif',
            'rgba(155, 178, 212, 0.55)',
            qScale
          );
        }
        continue;
      }

      const forecast = this.getMacroForecast(p.id, scrubSec);
      this.orbitXY(p, renderOrbitTime, this.tmpLive);
      const liveSX = offX + this.tmpLive.x;
      const liveSY = offY + this.tmpLive.y;

      ctx.strokeStyle = forecast.hot
        ? 'rgba(255, 188, 92, 0.55)'
        : 'rgba(110, 242, 255, 0.48)';
      ctx.lineWidth = 1.1;
      drawDashedLine(ctx, liveSX, liveSY, gx, gy, 3, 3);

      ctx.globalAlpha = 0.48;
      ctx.fillStyle = p.colorCore;
      drawCircle(ctx, gx, gy, p.radius, true);
      ctx.globalAlpha = 1;

      ctx.strokeStyle = forecast.hot ? '#ffbe5c' : '#78f5ff';
      ctx.lineWidth = 1.5;
      drawCircle(ctx, gx, gy, p.radius + 2.5, false);

      if (p.id === 'comet' && forecast.hot) {
        ctx.strokeStyle = 'rgba(255, 152, 62, 0.65)';
        ctx.lineWidth = 3;
        drawCircle(ctx, gx, gy, p.radius + 6, false);
      }

      if (gx >= 24 && gx <= viewW - 24 && gy >= 22 && gy <= viewH - 20) {
        this.drawTagPill(
          ctx,
          gx,
          gy - p.radius - 11,
          `${p.shortName} · ${forecast.label}`,
          'bold 7.2px sans-serif',
          11,
          forecast.hot ? 'rgba(44, 24, 10, 0.88)' : 'rgba(8, 24, 42, 0.86)',
          forecast.hot ? 'rgba(255, 178, 76, 0.82)' : 'rgba(110, 242, 255, 0.72)',
          forecast.hot ? '#ffe3a8' : '#bdfcff',
          0.9,
          true,
          qScale
        );

        if (preview.beaconPlanetId === p.id) {
          this.drawTagPill(
            ctx,
            gx,
            gy + p.radius + 11,
            forecast.beaconExpected,
            'bold 7px sans-serif',
            11,
            'rgba(10, 32, 46, 0.92)',
            'rgba(105, 244, 188, 0.82)',
            '#a8ffdd',
            0.9,
            true,
            qScale
          );
        }
      }
    }
    ctx.restore();
  }

  /**
   * Renders a compact knowledge-gated holographic solar system orrery (used inside ShipLog time-scrub view).
   * Purely reads `computeOrbitState(p, timeSec)` without mutating live simulation state.
   */
  public renderMiniOrrery(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    liveElapsed: number,
    preview: OrreryPreviewState
  ): void {
    const scrubSec = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, preview.scrubSec));
    const cx = w * 0.5;
    const cy = h * 0.52;
    const scale = Math.min((w - 36) / 610, (h - 28) / 610);
    const sx = (wx: number) => cx + wx * scale;
    const sy = (wy: number) => cy + wy * scale;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#070e20';
    ctx.fillRect(0, 0, w, h);

    // Subtle concentric grid rings
    ctx.save();
    for (let pi = 0; pi < this.planets.length; pi++) {
      const p = this.planets[pi];
      const poly = this.orbits[pi];
      const unlocked = Boolean(preview.knowledge[p.id]);
      ctx.strokeStyle = unlocked ? 'rgba(120, 192, 240, 0.34)' : 'rgba(110, 130, 165, 0.14)';
      ctx.lineWidth = unlocked ? 1.1 : 0.8;
      ctx.setLineDash(unlocked ? [] : [3, 4]);
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) {
        const px = sx(poly[i]);
        const py = sy(poly[i + 1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Knowledge-gated Ice Comet perihelion thermal arc (ONLY rendered if comet is unlocked!)
    if (preview.knowledge.comet) {
      const thermalArc = (this.cachedCometThermalArc ??= this.getCometThermalArc(28));
      if (thermalArc && thermalArc.points.length >= 2) {
        ctx.beginPath();
        for (let i = 0; i < thermalArc.points.length; i++) {
          const px = sx(thermalArc.points[i].x);
          const py = sy(thermalArc.points[i].y);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(255, 164, 72, 0.85)';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }

    // Central Star Helios at scrubSec
    const scrubProg = scrubSec / TIMELINE_WINDOWS.durationSec;
    const sunR = Math.max(5, this.getSunRadius(scrubProg) * scale * 0.85);
    ctx.fillStyle = scrubSec >= TIMELINE_WINDOWS.redGiantStartSec ? '#ff6a3c' : '#ffe37a';
    drawCircle(ctx, cx, cy, sunR, true);

    for (const p of this.planets) {
      const unlocked = Boolean(preview.knowledge[p.id]);
      this.orbitXY(p, scrubSec, this.tmp);
      const gx = sx(this.tmp.x);
      const gy = sy(this.tmp.y);
      const r = Math.max(3.5, p.radius * scale * 1.15);

      if (!unlocked) {
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(130, 152, 190, 0.34)';
        ctx.fillStyle = 'rgba(85, 105, 140, 0.2)';
        ctx.lineWidth = 1;
        drawCircle(ctx, gx, gy, r, true);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(155, 178, 212, 0.55)';
        ctx.fillText('???', gx, gy - r - 3);
        continue;
      }

      this.orbitXY(p, liveElapsed, this.tmp);
      const lx = sx(this.tmp.x);
      const ly = sy(this.tmp.y);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      drawCircle(ctx, lx, ly, 2, true);

      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = 'rgba(110, 242, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(gx, gy);
      ctx.stroke();
      ctx.setLineDash([]);

      const fc = this.getMacroForecast(p.id, scrubSec);
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = p.colorCore;
      drawCircle(ctx, gx, gy, r, true);
      ctx.globalAlpha = 1;

      ctx.strokeStyle = fc.hot ? '#ffbe5c' : '#74f7ff';
      ctx.lineWidth = 1.4;
      drawCircle(ctx, gx, gy, r + 1.5, false);

      const hasBeacon = preview.beaconPlanetId === p.id;
      ctx.font = 'bold 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = fc.hot ? '#ffe09c' : '#c6fbff';
      ctx.fillText(`${p.shortName} · ${fc.label}`, gx, gy - r - 4);
      if (hasBeacon) {
        ctx.font = '8.5px sans-serif';
        ctx.fillStyle = '#8ef5c8';
        ctx.fillText(fc.beaconExpected, gx, gy + r + 10);
      }
    }
    ctx.restore();
  }

  /**
   * Reusable grow-only offscreen canvas pill for dynamic off-screen planet waypoints.
   * Quantizes distance to 2m steps and checks integer state BEFORE any string formatting,
   * eliminating per-frame CJK ctx.fillText() rasterization and canvas reallocation churn.
   */
  private drawOffscreenWaypointPill(
    ctx: CanvasRenderingContext2D,
    planetIdx: number,
    p: PlanetBody,
    cx: number,
    cy: number,
    dist: number,
    isLocked: boolean,
    statusCode: number,
    qScale: number
  ): void {
    const distQ = Math.round(dist * 0.5) * 2;
    const flags = (isLocked ? 1 : 0) | (statusCode << 1);
    const slot = this.offscreenPillSlots[planetIdx];

    if (typeof document === 'undefined' || !slot) {
      const statusGlyph = statusCode === 2 ? ' ✓' : statusCode === 1 ? ' ✦' : '';
      this.drawTagPill(
        ctx,
        cx,
        cy,
        `${isLocked ? '◎ ' : ''}${p.shortName}${statusGlyph} ${distQ}m`,
        isLocked ? 'bold 8.5px sans-serif' : '8px sans-serif',
        13,
        isLocked ? 'rgba(10, 32, 52, 0.92)' : 'rgba(7, 13, 26, 0.84)',
        isLocked ? '#6ef2ff' : p.colorCore,
        isLocked ? '#b8fbff' : '#e6f0ff',
        isLocked ? 1.2 : 0.8,
        false,
        qScale
      );
      return;
    }

    if (
      !slot.canvas ||
      !slot.ctx ||
      slot.distQ !== distQ ||
      slot.flags !== flags ||
      slot.qScale !== qScale
    ) {
      const font = isLocked ? 'bold 8.5px sans-serif' : '8px sans-serif';
      const statusGlyph = statusCode === 2 ? ' ✓' : statusCode === 1 ? ' ✦' : '';
      const text = `${isLocked ? '◎ ' : ''}${p.shortName}${statusGlyph} ${distQ}m`;
      const mc = (this.measureCtx ??= document.createElement('canvas').getContext('2d'));
      let tw = text.length * 6;
      if (mc) {
        mc.font = font;
        tw = mc.measureText(text).width;
      }
      const h = 13;
      const pw = tw + 8;
      const pad = 2;
      const usedPW = Math.max(2, Math.ceil((pw + pad * 2) * qScale));
      const usedPH = Math.max(2, Math.ceil((h + pad * 2) * qScale));
      if (!slot.canvas) {
        slot.canvas = document.createElement('canvas');
      }
      if (usedPW > slot.pw || usedPH > slot.ph || !slot.ctx) {
        slot.pw = Math.max(slot.pw, (usedPW + 31) & ~15);
        slot.ph = Math.max(slot.ph, (usedPH + 15) & ~7);
        slot.canvas.width = slot.pw;
        slot.canvas.height = slot.ph;
        slot.ctx = slot.canvas.getContext('2d');
      }
      const g = slot.ctx;
      if (!g) return;

      const sw = usedPW / qScale;
      const sh = usedPH / qScale;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, usedPW, usedPH);
      g.setTransform(qScale, 0, 0, qScale, 0, 0);

      const rx = (sw - pw) * 0.5;
      const ry = (sh - h) * 0.5;
      g.fillStyle = isLocked ? 'rgba(10, 32, 52, 0.92)' : 'rgba(7, 13, 26, 0.84)';
      g.fillRect(rx, ry, pw, h);
      g.strokeStyle = isLocked ? '#6ef2ff' : p.colorCore;
      g.lineWidth = isLocked ? 1.2 : 0.8;
      g.strokeRect(rx, ry, pw, h);
      g.font = font;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = isLocked ? '#b8fbff' : '#e6f0ff';
      g.fillText(text, sw * 0.5, sh * 0.5 + 0.5);

      slot.usedPW = usedPW;
      slot.usedPH = usedPH;
      slot.w = sw;
      slot.h = sh;
      slot.distQ = distQ;
      slot.flags = flags;
      slot.qScale = qScale;
    }

    ctx.drawImage(
      slot.canvas,
      0,
      0,
      slot.usedPW,
      slot.usedPH,
      cx - slot.w * 0.5,
      cy - slot.h * 0.5,
      slot.w,
      slot.h
    );
  }

  /**
   * Reusable grow-only offscreen sprite for on-screen locked target telemetry (`dist · Δv`).
   * Quantizes distance (2m) and relative speed (0.2 m/s) to eliminate 120Hz ctx.fillText() churn.
   */
  private drawLockedTelemetrySprite(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baselineY: number,
    planetId: PlanetBody['id'],
    dist: number,
    relV: number,
    qScale: number
  ): void {
    const distQ = Math.round(dist * 0.5) * 2;
    const relVQ = Math.round(relV * 5); // 0.2 m/s steps
    const slot = this.lockedTelemetrySlot;

    if (typeof document === 'undefined') {
      ctx.font = 'bold 8.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd880';
      ctx.fillText(`${distQ}m · Δv ${(relVQ * 0.2).toFixed(1)}`, cx, baselineY);
      return;
    }

    if (
      !slot.canvas ||
      !slot.ctx ||
      slot.planetId !== planetId ||
      slot.distQ !== distQ ||
      slot.relVQ !== relVQ ||
      slot.qScale !== qScale
    ) {
      const font = 'bold 8.5px monospace';
      const text = `${distQ}m · Δv ${(relVQ * 0.2).toFixed(1)}`;
      const mc = (this.measureCtx ??= document.createElement('canvas').getContext('2d'));
      let tw = text.length * 6;
      if (mc) {
        mc.font = font;
        tw = mc.measureText(text).width;
      }
      const wLog = Math.ceil(tw + 6);
      const hLog = 15;
      const usedPW = Math.max(2, Math.ceil(wLog * qScale));
      const usedPH = Math.max(2, Math.ceil(hLog * qScale));
      if (!slot.canvas) {
        slot.canvas = document.createElement('canvas');
      }
      if (usedPW > slot.pw || usedPH > slot.ph || !slot.ctx) {
        slot.pw = Math.max(slot.pw, (usedPW + 31) & ~15);
        slot.ph = Math.max(slot.ph, (usedPH + 15) & ~7);
        slot.canvas.width = slot.pw;
        slot.canvas.height = slot.ph;
        slot.ctx = slot.canvas.getContext('2d');
      }
      const g = slot.ctx;
      if (!g) return;

      const sw = usedPW / qScale;
      const sh = usedPH / qScale;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, usedPW, usedPH);
      g.setTransform(qScale, 0, 0, qScale, 0, 0);
      g.font = font;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillStyle = '#ffd880';
      g.fillText(text, sw * 0.5, 11.5);

      slot.usedPW = usedPW;
      slot.usedPH = usedPH;
      slot.w = sw;
      slot.h = sh;
      slot.planetId = planetId;
      slot.distQ = distQ;
      slot.relVQ = relVQ;
      slot.qScale = qScale;
    }

    ctx.drawImage(
      slot.canvas,
      0,
      0,
      slot.usedPW,
      slot.usedPH,
      cx - slot.w * 0.5,
      baselineY - 11.5,
      slot.w,
      slot.h
    );
  }

  private drawTagPill(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    font: string,
    h: number,
    bg: string,
    border: string,
    fg: string,
    lineW: number,
    cacheSprite = false,
    qScale = this.spriteScale || 1
  ): void {
    if (cacheSprite && typeof document !== 'undefined') {
      const spKey = `${font}|${h}|${bg}|${border}|${fg}|${lineW}|${text}`;
      let sp = this.pillSprites.get(spKey);
      if (!sp) {
        if (this.pillSprites.size >= MAX_TEXT_SPRITES) {
          const first = this.pillSprites.keys().next().value;
          if (first !== undefined) this.pillSprites.delete(first);
        }
        const mc = (this.measureCtx ??= document.createElement('canvas').getContext('2d'));
        let tw = text.length * 6;
        if (mc) {
          mc.font = font;
          tw = mc.measureText(text).width;
        }
        const pw = tw + 8;
        const pad = 2;
        const sw = Math.ceil(pw + pad * 2);
        const sh = Math.ceil(h + pad * 2);
        const c = document.createElement('canvas');
        c.width = Math.max(2, Math.ceil(sw * qScale));
        c.height = Math.max(2, Math.ceil(sh * qScale));
        const g = c.getContext('2d');
        if (g) {
          g.setTransform(qScale, 0, 0, qScale, 0, 0);
          const rx = (sw - pw) * 0.5;
          const ry = (sh - h) * 0.5;
          g.fillStyle = bg;
          g.fillRect(rx, ry, pw, h);
          g.strokeStyle = border;
          g.lineWidth = lineW;
          g.strokeRect(rx, ry, pw, h);
          g.font = font;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillStyle = fg;
          g.fillText(text, sw * 0.5, sh * 0.5 + 0.5);
        }
        sp = { canvas: c, w: sw, h: sh };
        this.pillSprites.set(spKey, sp);
      }
      ctx.drawImage(sp.canvas, cx - sp.w * 0.5, cy - sp.h * 0.5, sp.w, sp.h);
      return;
    }

    ctx.font = font;
    // Fast width cache keyed by font + text length + first 4 chars (avoids per-frame RegExp allocation)
    const cacheKey = `${font}|${text.length}|${text.slice(0, 4)}`;
    let tw = this.twCache.get(cacheKey);
    if (tw === undefined) {
      if (this.twCache.size > 160) this.twCache.clear();
      tw = ctx.measureText(text).width;
      this.twCache.set(cacheKey, tw);
    }
    const pw = tw + 8;
    const rx = cx - pw * 0.5;
    const ry = cy - h * 0.5;
    ctx.fillStyle = bg;
    ctx.fillRect(rx, ry, pw, h);
    ctx.strokeStyle = border;
    ctx.lineWidth = lineW;
    ctx.strokeRect(rx, ry, pw, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.fillText(text, cx, cy + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  private generateStarfield(count: number): SpaceStar[] {
    const out: SpaceStar[] = [];
    let s = 4242;
    const rnd = () => {
      s = (s * 48271) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      out.push({
        x: rnd() * 1400,
        y: rnd() * 900,
        size: rnd() > 0.82 ? 2 : 1,
        alpha: 0.3 + rnd() * 0.65,
      });
    }
    return out;
  }
}
