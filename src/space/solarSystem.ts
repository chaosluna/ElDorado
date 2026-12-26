import { ClueId, TIMELINE_WINDOWS } from '../core/types';
import { OrreryKnowledgeState } from '../core/shipLog';

const TAU = Math.PI * 2;
const drawCircle = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: boolean) => {
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); if (fill) ctx.fill(); else ctx.stroke();
};

const DASH_SEGS = 16;
const DASH_COS = new Float32Array(DASH_SEGS * 2), DASH_SIN = new Float32Array(DASH_SEGS * 2);
for (let i = 0; i < DASH_SEGS; i++) {
  const a0 = (i / DASH_SEGS) * TAU, a1 = ((i + 0.56) / DASH_SEGS) * TAU;
  DASH_COS[i * 2] = Math.cos(a0); DASH_SIN[i * 2] = Math.sin(a0);
  DASH_COS[i * 2 + 1] = Math.cos(a1); DASH_SIN[i * 2 + 1] = Math.sin(a1);
}
const drawDashedRing = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) => {
  ctx.beginPath();
  for (let i = 0; i < DASH_SEGS * 2; i += 2) { ctx.moveTo(cx + DASH_COS[i] * r, cy + DASH_SIN[i] * r); ctx.lineTo(cx + DASH_COS[i + 1] * r, cy + DASH_SIN[i + 1] * r); }
  ctx.stroke();
};
const drawDashedLine = (ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, dl = 4, gl = 3) => {
  const dx = x1 - x0, dy = y1 - y0, dist = Math.hypot(dx, dy);
  if (dist < 0.5) return;
  const ux = dx / dist, uy = dy / dist, step = dl + gl;
  ctx.beginPath();
  for (let d = 0; d < dist; d += step) { const e = Math.min(dist, d + dl); ctx.moveTo(x0 + ux * d, y0 + uy * d); ctx.lineTo(x0 + ux * e, y0 + uy * e); }
  ctx.stroke();
};

const OMAP_HALF = 304, OMAP_SZ = 608, MAX_SPRITES = 96;
export const COMET_MELT_HEAT_THRESHOLD = 0.65;
export const ORBIT_LEAD_ARC_SECONDS = 10;
const HEAT_FAR = 190, HEAT_NEAR = 118;

interface TextSprite { canvas: HTMLCanvasElement; w: number; h: number }
interface DynSlot { canvas: HTMLCanvasElement | null; ctx: CanvasRenderingContext2D | null; pw: number; ph: number; usedPW: number; usedPH: number; w: number; h: number }
interface PillSlot extends DynSlot { distQ: number; flags: number; qScale: number }
interface TelSlot extends DynSlot { planetId: PlanetBody['id'] | null; distQ: number; relVQ: number; qScale: number }

export interface PlanetExploreBadge { hasMoreToExplore: boolean; completed: boolean; coreSealDone?: boolean }
export type PlanetExploreBadgeMap = Partial<Record<PlanetBody['id'], PlanetExploreBadge>>;
export interface PlanetBeaconBadge { planetId: PlanetBody['id']; text: string; alert?: boolean }
export interface OrreryPreviewState { scrubSec: number; knowledge: OrreryKnowledgeState; beaconPlanetId?: PlanetBody['id'] | null }
export interface MacroWindowProjection { label: string; beaconExpected: string; hot: boolean }
export interface OrbitStatePoint { x: number; y: number; vx: number; vy: number; ax: number; ay: number; angle: number }
export interface OrbitKinematicsOut { x: number; y: number; vx: number; vy: number; ax: number; ay: number }
export interface CometThermalArc { startAngle: number; endAngle: number; startTimeSec: number; endTimeSec: number; points: Array<{ x: number; y: number; heat: number }> }
export interface PlanetBody {
  id: 'homeworld' | 'hourglass' | 'comet' | 'hollow' | 'debris';
  name: string; shortName: string; subtitle: string;
  orbitRx: number; orbitRy: number; orbitTilt: number; angularSpeed: number; initialAngle: number;
  radius: number; interactRadius: number; colorCore: string; colorAccent: string; landable: boolean;
  gravityG?: number; scanClue?: ClueId;
  x: number; y: number; vx: number; vy: number; ax: number; ay: number; angle: number;
}
export interface SpaceWaypointHitbox { planet: PlanetBody; sx: number; sy: number; hitRadius: number }
export interface SpaceSafeInsets { top?: number; bottom?: number; left?: number; right?: number }
interface SpaceStar { x: number; y: number; size: number; alpha: number }

const PLANET_SPECS: ReadonlyArray<readonly [PlanetBody['id'], string, string, string, number, number, number, number, number, number, number, string, string, boolean, number | undefined, ClueId | undefined]> = [
  ['hourglass', '沙漏星', '沙漏星', '1.38G · 流沙神殿随时间倾泻 · 可着陆', 98, 98, 0, 0.16, 0.7, 10, 36, '#e2b25e', '#b06d2e', true, 1.38, 'hourglass_surface'],
  ['homeworld', '壁炉星（母星）', '壁炉星', '1.00G · 可再入大气层着陆', 158, 158, 0, 0.095, -0.65, 13, 42, '#45a87a', '#3d8bc9', true, 1.0, undefined],
  ['hollow', '碎空星', '碎空星', '0.62G · 熔核悬桥与奇点圣殿 · 可着陆', 222, 222, 0, 0.062, 2.3, 12, 38, '#6b4d96', '#ff6f3d', true, 0.62, 'orbit_hollow'],
  ['comet', '冰彗星', '冰彗星', '0.35G · 近星点 (1:05–2:05) 融冰 · 可着陆', 255, 118, 0.35, 0.01223, 0.409, 8, 34, '#8eeeff', '#d9fbff', true, 0.35, 'comet_surface'],
  ['debris', '白洞漂流残骸', '白洞残骸', '1:52 封匣抛射现身 · 可对接扫描', 292, 292, 0, 0.062, 2.3 + Math.PI, 9, 36, '#c896ff', '#ffe29c', false, undefined, 'hollow_debris'],
];

const mkDynSlot = (): DynSlot => ({ canvas: null, ctx: null, pw: 0, ph: 0, usedPW: 0, usedPH: 0, w: 0, h: 0 });
function prepSlot(s: DynSlot, wL: number, hL: number, qs: number): CanvasRenderingContext2D | null {
  const pw = Math.max(2, Math.ceil(wL * qs)), ph = Math.max(2, Math.ceil(hL * qs));
  if (!s.canvas) s.canvas = document.createElement('canvas');
  if (pw > s.pw || ph > s.ph || !s.ctx) {
    s.pw = Math.max(s.pw, (pw + 31) & ~15); s.ph = Math.max(s.ph, (ph + 15) & ~7);
    s.canvas.width = s.pw; s.canvas.height = s.ph; s.ctx = s.canvas.getContext('2d');
  }
  const g = s.ctx; if (!g) return null;
  s.usedPW = pw; s.usedPH = ph; s.w = pw / qs; s.h = ph / qs;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, pw, ph); g.setTransform(qs, 0, 0, qs, 0, 0);
  return g;
}

function strokePoly(ctx: CanvasRenderingContext2D, poly: Float32Array, ox = 0, oy = 0, sc = 1): void {
  ctx.beginPath();
  for (let i = 0; i < poly.length; i += 2) { const x = ox + poly[i] * sc, y = oy + poly[i + 1] * sc; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
}

function drawPtsPath(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, i0: number, i1: number, sx = (v: number) => v, sy = (v: number) => v): void {
  ctx.beginPath();
  for (let i = i0; i < i1; i++) { const x = sx(pts[i].x), y = sy(pts[i].y); i === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.stroke();
}

export class SolarSystem {
  public readonly planets: PlanetBody[];
  public orbitTime = 0;
  public prevOrbitTime = 0;
  public lastClickTargets: SpaceWaypointHitbox[] = [];
  private readonly stars: SpaceStar[] = [];
  public readonly orbits: Float32Array[] = [];
  private readonly leadX = new Float32Array(20);
  private readonly leadY = new Float32Array(20);
  private readonly clickPool: SpaceWaypointHitbox[] = [];
  private readonly twCache = new Map<string, number>();
  private readonly tmp = { x: 0, y: 0 };
  private readonly tmpLive = { x: 0, y: 0 };
  private cachedArc: CometThermalArc | null = null;
  private bgC: HTMLCanvasElement | null = null; private bgW = 0; private bgH = 0;
  private coronas: HTMLCanvasElement[] | null = null;
  private oMapC: HTMLCanvasElement | null = null;
  private oMapKey = '';
  private spriteScale = 0;
  private readonly pillSprites = new Map<string, TextSprite>();
  private readonly labelSprites = new Map<string, TextSprite>();
  private readonly offSlots: PillSlot[] = [];
  private readonly telSlot: TelSlot = { ...mkDynSlot(), planetId: null, distQ: -1, relVQ: -1, qScale: 0 };
  private mCtx: CanvasRenderingContext2D | null = null;

  constructor() {
    this.planets = PLANET_SPECS.map(([id, name, shortName, subtitle, orbitRx, orbitRy, orbitTilt, angularSpeed, initialAngle, radius, interactRadius, colorCore, colorAccent, landable, gravityG, scanClue]) => ({
      id, name, shortName, subtitle, orbitRx, orbitRy, orbitTilt, angularSpeed, initialAngle, radius, interactRadius, colorCore, colorAccent, landable,
      ...(gravityG !== undefined ? { gravityG } : {}), ...(scanClue !== undefined ? { scanClue } : {}),
      x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, angle: initialAngle,
    }));
    let s = 4242;
    const rnd = () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 160; i++) this.stars.push({ x: rnd() * 1400, y: rnd() * 900, size: rnd() > 0.82 ? 2 : 1, alpha: 0.3 + rnd() * 0.65 });
    this.cachedArc = this.getCometThermalArc(28);
    for (let i = 0; i < 8; i++) this.clickPool.push({ planet: this.planets[0], sx: 0, sy: 0, hitRadius: 0 });
    for (let i = 0; i < this.planets.length; i++) this.offSlots.push({ ...mkDynSlot(), distQ: -1, flags: -1, qScale: 0 });
    this.initCaches();
    this.update(0);
    this.syncPrev();
  }

  public syncPrev(): void { this.prevOrbitTime = this.orbitTime; }
  public reset(): void { this.orbitTime = this.prevOrbitTime = 0; this.update(0); this.syncPrev(); }
  public isDebrisActive(t = this.orbitTime): boolean { return t >= TIMELINE_WINDOWS.hollowDebrisOpenSec; }
  public getHomeworld(): PlanetBody { return this.planets[1]; }
  public getPlanetById(id: PlanetBody['id'] | null): PlanetBody | null { return id ? this.planets.find((p) => p.id === id) ?? null : null; }
  public getAmbientHeatAt(x: number, y: number): number { return Math.max(0, Math.min(1, (HEAT_FAR - Math.hypot(x, y)) / (HEAT_FAR - HEAT_NEAR))); }
  public getPlanetAmbientHeat(id: PlanetBody['id']): number { const p = this.getPlanetById(id); return p ? this.getAmbientHeatAt(p.x, p.y) : 0; }
  public getCometHeatAtTime(t: number): number { const c = this.getPlanetById('comet'); if (!c) return 0; this.orbitXY(c, t, this.tmp); return this.getAmbientHeatAt(this.tmp.x, this.tmp.y); }

  private initCaches(): void {
    for (const p of this.planets) {
      const buf = new Float32Array(146), ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt);
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU, ex = Math.cos(a) * p.orbitRx, ey = Math.sin(a) * p.orbitRy;
        buf[i * 2] = ex * ct - ey * st; buf[i * 2 + 1] = ex * st + ey * ct;
      }
      this.orbits.push(buf);
    }
    if (typeof document === 'undefined') return;
    this.coronas = (
      [['rgba(255,244,170,1)', 'rgba(255,175,58,.42)', 0.5, 'rgba(255,120,20,0)'],
       ['rgba(255,155,72,1)', 'rgba(230,60,42,.45)', 0.5, 'rgba(180,20,20,0)'],
       ['rgba(220,252,255,1)', 'rgba(110,210,255,.65)', 0.4, 'rgba(60,120,255,0)']] as const
    ).map(([c0, c1, s1, c2]) => {
      const c = document.createElement('canvas'); c.width = c.height = 96;
      const g = c.getContext('2d');
      if (g) { const rg = g.createRadialGradient(48, 48, 6, 48, 48, 48); rg.addColorStop(0, c0); rg.addColorStop(s1, c1); rg.addColorStop(1, c2); g.fillStyle = rg; g.fillRect(0, 0, 96, 96); }
      return c;
    });
    this.mCtx = document.createElement('canvas').getContext('2d');
  }

  private pushClick(p: PlanetBody, sx: number, sy: number, r: number): void {
    const i = this.lastClickTargets.length;
    const sl = this.clickPool[i] ?? (this.clickPool[i] = { planet: p, sx, sy, hitRadius: r });
    sl.planet = p; sl.sx = sx; sl.sy = sy; sl.hitRadius = r;
    this.lastClickTargets.push(sl);
  }

  private qScale(s: number): number {
    const q = Math.round(Math.max(1, Math.min(2.5, s)) * 4) * 0.25;
    if (q !== this.spriteScale) { this.spriteScale = q; this.pillSprites.clear(); this.labelSprites.clear(); }
    return q;
  }

  public ensureBg(cw: number, ch: number): HTMLCanvasElement | null {
    const iw = cw | 0, ih = ch | 0;
    if (typeof document === 'undefined' || iw <= 0 || ih <= 0) return null;
    if (this.bgC && this.bgW === iw && this.bgH === ih) return this.bgC;
    const c = (this.bgC ??= document.createElement('canvas')); c.width = this.bgW = iw; c.height = this.bgH = ih;
    const g = c.getContext('2d', { alpha: false }); if (!g) return null;
    g.fillStyle = '#050814'; g.fillRect(0, 0, iw, ih);
    const nb = g.createRadialGradient(iw * 0.5, ih * 0.5, 10, iw * 0.5, ih * 0.5, Math.max(iw, ih) * 0.65);
    nb.addColorStop(0, 'rgba(22,34,68,.45)'); nb.addColorStop(0.55, 'rgba(10,16,36,.25)'); nb.addColorStop(1, 'rgba(5,8,20,0)');
    g.fillStyle = nb; g.fillRect(0, 0, iw, ih);
    const ps = Math.max(1, Math.round(Math.min(iw, ih) / 480));
    for (let i = 32; i < this.stars.length; i++) {
      const s = this.stars[i]; g.fillStyle = `rgba(210,228,255,${(s.alpha * 0.85).toFixed(2)})`;
      g.fillRect((s.x * iw / 1400) | 0, (s.y * ih / 900) | 0, s.size * ps, s.size * ps);
    }
    return c;
  }

  public drawBg(ctx: CanvasRenderingContext2D, cw: number, ch: number, dx = 0, dy = 0): void {
    const bg = this.ensureBg(cw, ch);
    if (bg) ctx.drawImage(bg, dx, dy); else { ctx.fillStyle = '#050814'; ctx.fillRect(dx, dy, cw | 0, ch | 0); }
  }

  public prewarmSpaceCaches(vpW: number, vpH: number, sc: number, lockedId: PlanetBody['id'] | null): void {
    this.ensureBg(vpW, vpH);
    this.ensureOrbitMap(lockedId, this.getPlanetAmbientHeat('comet') >= COMET_MELT_HEAT_THRESHOLD, this.isDebrisActive(), this.qScale(sc));
  }

  private ensureOrbitMap(lockedId: PlanetBody['id'] | null, hot: boolean, deb: boolean, qs: number): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const key = `${lockedId ?? ''}|${hot ? 1 : 0}|${deb ? 1 : 0}|${qs}`;
    if (this.oMapC && this.oMapKey === key) return this.oMapC;
    this.oMapKey = key;
    const c = (this.oMapC ??= document.createElement('canvas')), pw = Math.ceil(OMAP_SZ * qs);
    if (c.width !== pw || c.height !== pw) c.width = c.height = pw;
    const g = c.getContext('2d'); if (!g) return null;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, pw, pw);
    g.setTransform(qs, 0, 0, qs, OMAP_HALF * qs, OMAP_HALF * qs);

    this.planets.forEach((p, i) => {
      const lk = p.id === lockedId;
      g.strokeStyle = lk ? (p.id === 'debris' ? 'rgba(218,178,255,.5)' : 'rgba(110,245,255,.42)') : p.id === 'homeworld' ? 'rgba(105,226,156,.22)' : p.id === 'debris' ? (deb ? 'rgba(196,146,255,.24)' : 'rgba(155,124,210,.1)') : 'rgba(130,175,225,.16)';
      g.lineWidth = lk ? 1.4 : 1;
      strokePoly(g, this.orbits[i]);
    });
    const arc = (this.cachedArc ??= this.getCometThermalArc(28));
    if (arc && arc.points.length >= 2) {
      const pts = arc.points, q1 = pts.length >> 2;
      g.lineCap = 'round';
      g.strokeStyle = hot ? 'rgba(255,158,66,.34)' : 'rgba(255,148,62,.2)'; g.lineWidth = hot ? 6.5 : 5;
      drawPtsPath(g, pts, 0, pts.length);
      g.strokeStyle = '#ff983c'; g.lineWidth = hot ? 2.6 : 2; g.stroke();
      g.strokeStyle = '#58e4ff'; g.lineWidth = hot ? 2.4 : 1.8;
      drawPtsPath(g, pts, q1, pts.length - q1);
      g.fillStyle = '#ffc978'; g.beginPath();
      g.arc(pts[0].x, pts[0].y, 2.2, 0, TAU); g.arc(pts[pts.length - 1].x, pts[pts.length - 1].y, 2.2, 0, TAU); g.fill();
    }
    return c;
  }

  public drawCachedLabel(ctx: CanvasRenderingContext2D, cx: number, by: number, text: string, font: string, color: string, rs = this.spriteScale || 1): void {
    if (typeof document === 'undefined') { ctx.font = font; ctx.textAlign = 'center'; ctx.fillStyle = color; ctx.fillText(text, cx, by); return; }
    const qs = this.qScale(rs), key = `${font}|${color}|${text}`;
    let sp = this.labelSprites.get(key);
    if (!sp) {
      if (this.labelSprites.size >= MAX_SPRITES) this.labelSprites.delete(this.labelSprites.keys().next().value!);
      const w = Math.ceil(this.mW(font, text, 7) + 6), h = 16, c = document.createElement('canvas');
      c.width = Math.max(2, Math.ceil(w * qs)); c.height = Math.max(2, Math.ceil(h * qs));
      const g = c.getContext('2d');
      if (g) { g.setTransform(qs, 0, 0, qs, 0, 0); g.font = font; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = color; g.fillText(text, w * 0.5, 12); }
      sp = { canvas: c, w, h }; this.labelSprites.set(key, sp);
    }
    ctx.drawImage(sp.canvas, cx - sp.w * 0.5, by - 12, sp.w, sp.h);
  }

  public orbitXY(p: PlanetBody, t: number, o: { x: number; y: number }): void {
    const a = p.initialAngle + p.angularSpeed * t, ex = Math.cos(a) * p.orbitRx, ey = Math.sin(a) * p.orbitRy;
    if (!p.orbitTilt) { o.x = ex; o.y = ey; return; }
    const ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt);
    o.x = ex * ct - ey * st; o.y = ex * st + ey * ct;
  }
  public orbitAcc(p: PlanetBody, t: number, o: { x: number; y: number }): void {
    this.orbitXY(p, t, o);
    const nw2 = -(p.angularSpeed * p.angularSpeed);
    o.x *= nw2; o.y *= nw2;
  }
  public orbitKinematics(p: PlanetBody, t: number, o: OrbitKinematicsOut): void {
    const a = p.initialAngle + p.angularSpeed * t, ca = Math.cos(a), sa = Math.sin(a);
    const ex = ca * p.orbitRx, ey = sa * p.orbitRy, dex = -sa * p.orbitRx * p.angularSpeed, dey = ca * p.orbitRy * p.angularSpeed;
    if (!p.orbitTilt) { o.x = ex; o.y = ey; o.vx = dex; o.vy = dey; }
    else { const ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt); o.x = ex * ct - ey * st; o.y = ex * st + ey * ct; o.vx = dex * ct - dey * st; o.vy = dex * st + dey * ct; }
    const nw2 = -(p.angularSpeed * p.angularSpeed); o.ax = o.x * nw2; o.ay = o.y * nw2;
  }

  public resolveInteractTarget(sx: number, sy: number, lockedId: PlanetBody['id'] | null): PlanetBody | null {
    if (lockedId) {
      const p = this.getPlanetById(lockedId);
      return p && (sx - p.x) ** 2 + (sy - p.y) ** 2 <= p.interactRadius ** 2 ? p : null;
    }
    let best: PlanetBody | null = null, bd2 = Infinity;
    for (const p of this.planets) {
      const d2 = (sx - p.x) ** 2 + (sy - p.y) ** 2;
      if (d2 <= p.interactRadius ** 2 && d2 < bd2) { bd2 = d2; best = p; }
    }
    return best;
  }

  public computeOrbitState(p: PlanetBody, t: number): OrbitStatePoint {
    const o: OrbitStatePoint = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, angle: p.initialAngle + p.angularSpeed * t };
    this.orbitKinematics(p, t, o);
    return o;
  }

  public getMacroForecast(id: PlanetBody['id'], scrubSec: number): MacroWindowProjection {
    const t = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, scrubSec));
    if (id === 'hourglass') return t < TIMELINE_WINDOWS.hourglassMidSec ? { label: '早窗 · 下殿畅通', beaconExpected: '📡 预期：下殿畅通', hot: false } : t < TIMELINE_WINDOWS.hourglassLateSec ? { label: '中窗 · 沙坡升起', beaconExpected: '📡 预期：中殿沙升/下殿渐埋', hot: false } : { label: '晚窗 · 漏斗塔显露', beaconExpected: '📡 预期：漏斗塔已显露', hot: true };
    if (id === 'comet') {
      const h = this.getCometHeatAtTime(t);
      return h >= COMET_MELT_HEAT_THRESHOLD ? { label: `☀ 融冰热区 ${Math.round(h * 100)}%`, beaconExpected: '📡 预期：近星玄冰融通', hot: true } : t > TIMELINE_WINDOWS.cometMeltEndSec ? { label: '退离近星 · 裂隙已通', beaconExpected: '📡 预期：北裂隙保持畅通', hot: false } : { label: '❄ 远星冰封', beaconExpected: '📡 预期：万年玄冰封锁', hot: false };
    }
    if (id === 'hollow') return t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec ? { label: '1:45 悬桥崩塌 · 裂隙敞开', beaconExpected: '📡 预期：悬桥已崩 · 裂隙敞开', hot: true } : t >= 75 ? { label: '中窗 · 悬桥蚀裂中', beaconExpected: '📡 预期：熔岩持续蚀裂悬桥', hot: false } : { label: '早窗 · 悬桥可通行', beaconExpected: '📡 预期：悬桥尚可护桥通行', hot: false };
    if (id === 'debris') return t >= TIMELINE_WINDOWS.hollowDebrisOpenSec ? { label: '1:52 残骸现身 · 可对接', beaconExpected: '📡 封匣已抛射至外环残骸带', hot: true } : t >= TIMELINE_WINDOWS.hollowBridgeCollapseSec ? { label: '封匣穿越奇点中', beaconExpected: '📡 封匣正穿越奇点隧道', hot: false } : { label: '外环奇点带 · 待抛射', beaconExpected: '📡 尚无实体残骸抛射', hot: false };
    return t >= TIMELINE_WINDOWS.redGiantStartSec ? { label: '红巨星警戒期', beaconExpected: '📡 预期：恒星坍缩预警', hot: true } : { label: '大气安全轨道', beaconExpected: '📡 预期：母星环境稳定', hot: false };
  }

  public getCometThermalArc(samples = 28): CometThermalArc | null {
    const c = this.getPlanetById('comet'); if (!c) return null;
    const rx2 = c.orbitRx ** 2, ry2 = c.orbitRy ** 2, dMax = HEAT_FAR - COMET_MELT_HEAT_THRESHOLD * (HEAT_FAR - HEAT_NEAR);
    const startAngle = Math.acos(Math.sqrt(Math.max(0, Math.min(1, (dMax * dMax - ry2) / Math.max(1, rx2 - ry2))))), endAngle = Math.PI - startAngle;
    const ct = Math.cos(c.orbitTilt), st = Math.sin(c.orbitTilt), points: CometThermalArc['points'] = [];
    for (let i = 0; i <= samples; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / samples, ex = Math.cos(a) * c.orbitRx, ey = Math.sin(a) * c.orbitRy;
      const x = ex * ct - ey * st, y = ex * st + ey * ct;
      points.push({ x, y, heat: this.getAmbientHeatAt(x, y) });
    }
    return { startAngle, endAngle, startTimeSec: (startAngle - c.initialAngle) / c.angularSpeed, endTimeSec: (endAngle - c.initialAngle) / c.angularSpeed, points };
  }

  public pickPlanetAtLogical(lx: number, ly: number): PlanetBody | null {
    let best: PlanetBody | null = null, bd2 = Infinity;
    for (const t of this.lastClickTargets) {
      const d2 = (lx - t.sx) ** 2 + (ly - t.sy) ** 2;
      if (d2 <= t.hitRadius ** 2 && d2 < bd2) { bd2 = d2; best = t.planet; }
    }
    return best;
  }

  public update(dt: number): void {
    this.prevOrbitTime = this.orbitTime; this.orbitTime += dt;
    for (const p of this.planets) { this.orbitKinematics(p, this.orbitTime, p); p.angle = p.initialAngle + p.angularSpeed * this.orbitTime; }
  }

  public getSunRadius(p: number): number {
    return p < 0.7 ? 26 : p < 0.95 ? 26 + ((p - 0.7) / 0.25) * 18 : Math.max(10, 44 - ((p - 0.95) / 0.05) * 32);
  }

  public render(
    ctx: CanvasRenderingContext2D, viewW: number, viewH: number, camX: number, camY: number, loopProgress: number,
    nearestId: string | null, lockedId: PlanetBody['id'] | null, shipX: number, shipY: number, shipVx: number, shipVy: number,
    exploreBadges?: PlanetExploreBadgeMap, beaconBadge?: PlanetBeaconBadge | null, orreryPreview?: OrreryPreviewState | null,
    renderOrbitTime = this.orbitTime, safeInsets?: SpaceSafeInsets, renderScale = 1
  ): void {
    this.lastClickTargets.length = 0;
    const qs = this.qScale(renderScale), halfW = viewW * 0.5, halfH = viewH * 0.5, offX = halfW - camX, offY = halfH - camY;

    ctx.fillStyle = 'rgba(220,238,255,.78)';
    for (let i = 0; i < 32 && i < this.stars.length; i++) {
      const s = this.stars[i];
      ctx.fillRect(((((s.x - camX * 0.2) % viewW) + viewW) % viewW) | 0, ((((s.y - camY * 0.2) % viewH) + viewH) % viewH) | 0, s.size, s.size);
    }

    const arc = (this.cachedArc ??= this.getCometThermalArc(28)), hot = this.getPlanetAmbientHeat('comet') >= COMET_MELT_HEAT_THRESHOLD;
    const debOpen = this.isDebrisActive(renderOrbitTime), oMap = this.ensureOrbitMap(lockedId, hot, debOpen, qs);
    if (oMap && offX + OMAP_HALF > 0 && offX - OMAP_HALF < viewW && offY + OMAP_HALF > 0 && offY - OMAP_HALF < viewH) {
      ctx.drawImage(oMap, offX - OMAP_HALF, offY - OMAP_HALF, OMAP_SZ, OMAP_SZ);
    }
    if (arc && arc.points.length >= 2) {
      const pm = arc.points[arc.points.length >> 1], mx = offX + pm.x, my = offY + pm.y;
      if (mx >= 36 && mx <= viewW - 36 && my >= 28 && my <= viewH - 24) {
        const md = Math.hypot(pm.x, pm.y) || 1;
        this.drawCachedLabel(ctx, mx + (pm.x / md) * 14, my + (pm.y / md) * 14, '☀ 融冰热区', 'bold 7.5px sans-serif', hot ? '#a6fbff' : 'rgba(255,206,138,.85)', qs);
      }
    }

    if (lockedId) {
      const lp = this.getPlanetById(lockedId);
      if (lp) {
        const segs = 16, ct = Math.cos(lp.orbitTilt), st = Math.sin(lp.orbitTilt);
        for (let i = 0; i <= segs; i++) {
          const a = lp.initialAngle + lp.angularSpeed * (renderOrbitTime + (ORBIT_LEAD_ARC_SECONDS * i) / segs);
          const ex = Math.cos(a) * lp.orbitRx, ey = Math.sin(a) * lp.orbitRy;
          this.leadX[i] = ex * ct - ey * st; this.leadY[i] = ex * st + ey * ct;
        }
        ctx.strokeStyle = 'rgba(116,247,255,.88)'; ctx.lineWidth = 1.6; ctx.beginPath();
        for (let i = 0; i < segs; i++) {
          const x0 = offX + this.leadX[i], y0 = offY + this.leadY[i];
          ctx.moveTo(x0, y0); ctx.lineTo(x0 + (this.leadX[i + 1] - this.leadX[i]) * 0.62, y0 + (this.leadY[i + 1] - this.leadY[i]) * 0.62);
        }
        ctx.stroke();
        const ex = offX + this.leadX[segs], ey = offY + this.leadY[segs];
        const dir = Math.atan2(this.leadY[segs] - this.leadY[segs - 1], this.leadX[segs] - this.leadX[segs - 1]), dc = Math.cos(dir), ds = Math.sin(dir);
        ctx.fillStyle = '#74f7ff'; ctx.beginPath();
        ctx.moveTo(ex + 4.5 * dc, ey + 4.5 * ds); ctx.lineTo(ex - 2.5 * dc + 3 * ds, ey - 2.5 * ds - 3 * dc);
        ctx.lineTo(ex - dc, ey - ds); ctx.lineTo(ex - 2.5 * dc - 3 * ds, ey - 2.5 * ds + 3 * dc); ctx.closePath(); ctx.fill();
      }
    }

    const sunR = this.getSunRadius(loopProgress), col = loopProgress >= 0.95, rg = !col && loopProgress >= TIMELINE_WINDOWS.redGiantStartSec / TIMELINE_WINDOWS.durationSec, corR = sunR * 2.4;
    if (offX + corR >= 0 && offX - corR <= viewW && offY + corR >= 0 && offY - corR <= viewH) {
      if (this.coronas) ctx.drawImage(this.coronas[col ? 2 : rg ? 1 : 0], offX - corR, offY - corR, corR * 2, corR * 2);
      ctx.fillStyle = col ? '#e0fcff' : rg ? '#ff6a3c' : '#ffe37a';
      drawCircle(ctx, offX, offY, sunR, true);
    }

    const eL = safeInsets?.left ?? 36, eR = viewW - (safeInsets?.right ?? 36), eT = safeInsets?.top ?? 44, eB = viewH - (safeInsets?.bottom ?? 30);
    for (let pi = 0; pi < this.planets.length; pi++) {
      const p = this.planets[pi];
      this.orbitXY(p, renderOrbitTime, this.tmp);
      const pwx = this.tmp.x, pwy = this.tmp.y, px = offX + pwx, py = offY + pwy, lk = p.id === lockedId;
      const dist = Math.hypot(pwx - shipX, pwy - shipY), relV = Math.hypot(shipVx - p.vx, shipVy - p.vy);
      this.pushClick(p, px, py, p.radius + 16);

      const m = p.id === 'comet' ? 76 : Math.max(p.interactRadius, p.radius + 14);
      if (px + m >= 0 && px - m <= viewW && py + m >= 0 && py - m <= viewH) {
        if (p.id === 'comet') {
          const dS = Math.hypot(pwx, pwy) || 1, ht = this.getAmbientHeatAt(pwx, pwy), ax = pwx / dS, ay = pwy / dS, tl = 28 + ht * 36;
          ctx.lineCap = 'round';
          for (const [st, lw, sc] of [[ht >= 0.65 ? 'rgba(120,232,255,.32)' : 'rgba(120,210,255,.18)', ht >= 0.65 ? 9 : 6.5, 1], [ht >= 0.65 ? 'rgba(215,252,255,.72)' : 'rgba(165,246,255,.48)', ht >= 0.65 ? 5 : 3.8, 0.52]] as const) {
            ctx.strokeStyle = st; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + ax * tl * sc, py + ay * tl * sc); ctx.stroke();
          }
          ctx.lineCap = 'butt';
        }
        if (nearestId === p.id) { ctx.strokeStyle = p.landable ? '#69e29c' : p.id === 'debris' && debOpen ? '#ffd87a' : '#5ee6e6'; ctx.lineWidth = 1.5; drawDashedRing(ctx, px, py, p.interactRadius); }
        if (p.id === 'debris') {
          const rot = renderOrbitTime * 1.4;
          if (!debOpen) {
            ctx.strokeStyle = 'rgba(176,134,255,.34)'; ctx.lineWidth = 1.1; drawDashedRing(ctx, px, py, p.radius + 1);
            ctx.fillStyle = 'rgba(180,140,255,.22)'; drawCircle(ctx, px, py, p.radius * 0.52, true);
            ctx.fillStyle = 'rgba(210,178,255,.55)';
            for (let k = 0; k < 4; k++) { const ka = rot + k * 1.5708; ctx.fillRect(px + Math.cos(ka) * 8 - 1, py + Math.sin(ka) * 8 - 1, 2, 2); }
          } else {
            const wp = (renderOrbitTime * 0.72) % 1;
            ctx.strokeStyle = `rgba(218,168,255,${((1 - wp) * 0.62).toFixed(2)})`; ctx.lineWidth = 1.4; drawCircle(ctx, px, py, p.radius + wp * 18, false);
            ctx.fillStyle = 'rgba(182,128,255,.28)'; drawCircle(ctx, px, py, p.radius + 3.5, true);
            ctx.fillStyle = '#e8d8ff'; drawCircle(ctx, px, py, 4.2, true);
            ctx.strokeStyle = '#ffd87a'; ctx.lineWidth = 1.5; drawCircle(ctx, px, py, p.radius + 1.5, false);
            ctx.fillStyle = '#ffe29c'; ctx.fillRect(px + Math.cos(rot) * 6.5 - 2, py + Math.sin(rot) * 6.5 - 1.5, 4, 3);
            ctx.fillStyle = '#b988ff'; ctx.fillRect(px - Math.cos(rot) * 6.5 - 2, py - Math.sin(rot) * 6.5 - 1.5, 4, 3);
            ctx.fillStyle = '#fff5d6'; ctx.fillRect(px + Math.cos(rot + 1.9) * 9 - 1, py + Math.sin(rot + 1.9) * 9 - 1, 2, 2);
          }
        } else {
          ctx.fillStyle = p.colorCore; drawCircle(ctx, px, py, p.radius, true);
          ctx.fillStyle = p.colorAccent; drawCircle(ctx, px + p.radius * 0.25, py - p.radius * 0.15, p.radius * 0.45, true);
          if (p.landable) {
            ctx.strokeStyle = p.id === 'hourglass' ? 'rgba(255,214,118,.68)' : p.id === 'comet' ? 'rgba(126,246,255,.78)' : p.id === 'hollow' ? 'rgba(184,138,255,.78)' : 'rgba(130,238,255,.55)';
            ctx.lineWidth = 2; drawCircle(ctx, px, py, p.radius + 2.5, false);
          }
        }
        if (lk) {
          const br = p.radius + 7 + Math.sin(renderOrbitTime * 6) * 1.2;
          ctx.strokeStyle = '#6ef2ff'; ctx.lineWidth = 1.6; ctx.beginPath();
          for (const sx of [-1, 1]) for (const sy of [-1, 1]) { ctx.moveTo(px + sx * br, py + sy * (br - 5)); ctx.lineTo(px + sx * br, py + sy * br); ctx.lineTo(px + sx * (br - 5), py + sy * br); }
          ctx.stroke();
        }
      }

      const badge = p.landable || (p.id === 'debris' && debOpen) ? exploreBadges?.[p.id] : undefined;
      if (px >= 14 && px <= viewW - 14 && py >= 20 && py <= viewH - 14) {
        const dName = p.id === 'debris' && !debOpen ? '外环奇点带' : p.name;
        if (badge) {
          const sp = badge.completed && badge.coreSealDone === false;
          this.drawTagPill(ctx, px, py - p.radius - 23, sp ? '⚡ 秘库未破' : badge.completed ? '✓ 已全破' : p.id === 'debris' ? '✦ 封匣现身' : '✦ 待探明', 'bold 7.5px sans-serif', 11, sp ? 'rgba(38,18,58,.9)' : badge.completed ? 'rgba(10,32,24,.86)' : 'rgba(32,24,12,.86)', sp ? 'rgba(218,158,255,.86)' : badge.completed ? 'rgba(105,226,156,.78)' : 'rgba(245,180,84,.78)', sp ? '#ffe89c' : badge.completed ? '#9ef5c2' : '#ffe29c', 0.9, true, qs);
        }
        this.drawCachedLabel(ctx, px, py - p.radius - 8, lk ? `◎ ${dName}` : dName, 'bold 9.5px sans-serif', lk ? '#74f7ff' : nearestId === p.id ? '#fff4d2' : p.id === 'debris' && !debOpen ? 'rgba(185,165,225,.62)' : 'rgba(210,228,248,.88)', qs);
        if (lk) this.drawLockedTel(ctx, px, py + p.radius + 15, p.id, dist, relV, qs, p.gravityG);
        if (beaconBadge?.planetId === p.id) {
          this.drawTagPill(ctx, px, py + p.radius + (lk ? 27 : 15), beaconBadge.text, 'bold 7.5px sans-serif', 12, beaconBadge.alert ? 'rgba(48,26,12,.9)' : 'rgba(8,28,42,.9)', beaconBadge.alert ? 'rgba(255,180,76,.85)' : 'rgba(94,240,245,.82)', beaconBadge.alert ? '#ffe2a6' : '#a6fbff', 0.95, true, qs);
        }
      } else if (p.id !== 'debris' || debOpen || lk) {
        const dx = px - halfW, dy = py - halfH, ang = Math.atan2(dy, dx), ca = Math.cos(ang), sa = Math.sin(ang);
        let t = Infinity;
        if (dx < -0.001) t = Math.min(t, Math.max(8, halfW - eL) / -dx); else if (dx > 0.001) t = Math.min(t, Math.max(8, eR - halfW) / dx);
        if (dy < -0.001) t = Math.min(t, Math.max(8, halfH - eT) / -dy); else if (dy > 0.001) t = Math.min(t, Math.max(8, eB - halfH) / dy);
        if (!Number.isFinite(t)) t = 0;
        const ix = Math.max(eL, Math.min(eR, halfW + dx * t)), iy = Math.max(eT, Math.min(eB, halfH + dy * t));
        this.pushClick(p, ix, iy, 18);
        ctx.fillStyle = lk ? '#6ef2ff' : p.colorCore; ctx.strokeStyle = lk ? '#fff5c4' : 'rgba(5,10,22,.9)'; ctx.lineWidth = lk ? 1.5 : 1;
        ctx.beginPath(); ctx.moveTo(ix + 8 * ca, iy + 8 * sa); ctx.lineTo(ix - 4 * ca + 5 * sa, iy - 4 * sa - 5 * ca); ctx.lineTo(ix - 2 * ca, iy - 2 * sa); ctx.lineTo(ix - 4 * ca - 5 * sa, iy - 4 * sa + 5 * ca); ctx.closePath(); ctx.fill(); ctx.stroke();
        const lx = Math.max(Math.max(40, eL), Math.min(Math.min(viewW - 40, eR), ix - ca * 16)), ly = Math.max(eT + 6, Math.min(eB - 4, iy - sa * 14));
        this.drawOffPill(ctx, pi, p, lx, ly, dist, lk, badge ? (badge.completed ? (badge.coreSealDone === false ? 3 : 2) : 1) : 0, qs);
        if (beaconBadge?.planetId === p.id) {
          this.drawTagPill(ctx, lx, Math.max(eT + 6, Math.min(eB - 4, ly + (ly > eB - 18 ? -14 : 14))), beaconBadge.text, 'bold 7px sans-serif', 11, beaconBadge.alert ? 'rgba(48,26,12,.92)' : 'rgba(8,28,42,.92)', beaconBadge.alert ? 'rgba(255,180,76,.85)' : 'rgba(94,240,245,.82)', beaconBadge.alert ? '#ffe2a6' : '#a6fbff', 0.9, true, qs);
        }
      }
    }
    if (orreryPreview) this.renderOrreryGhosts(ctx, viewW, viewH, offX, offY, orreryPreview, renderOrbitTime, qs);
  }

  private renderOrreryGhosts(ctx: CanvasRenderingContext2D, vw: number, vh: number, ox: number, oy: number, pr: OrreryPreviewState, liveT: number, qs: number): void {
    const sc = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, pr.scrubSec));
    ctx.save();
    ctx.strokeStyle = sc >= TIMELINE_WINDOWS.redGiantStartSec ? 'rgba(255,118,92,.72)' : 'rgba(130,236,255,.42)';
    ctx.lineWidth = 1.4; drawDashedRing(ctx, ox, oy, this.getSunRadius(sc / TIMELINE_WINDOWS.durationSec) + 2);
    for (const p of this.planets) {
      this.orbitXY(p, sc, this.tmp);
      const gx = ox + this.tmp.x, gy = oy + this.tmp.y;
      if (!pr.knowledge[p.id]) {
        ctx.strokeStyle = 'rgba(120,146,186,.28)'; ctx.fillStyle = 'rgba(90,110,148,.14)'; ctx.lineWidth = 1;
        drawCircle(ctx, gx, gy, p.radius, true); drawDashedRing(ctx, gx, gy, p.radius);
        if (gx >= 16 && gx <= vw - 16 && gy >= 18 && gy <= vh - 16) this.drawCachedLabel(ctx, gx, gy - p.radius - 5, '? 未探明', 'bold 7.5px sans-serif', 'rgba(155,178,212,.55)', qs);
        continue;
      }
      const fc = this.getMacroForecast(p.id, sc);
      this.orbitXY(p, liveT, this.tmpLive);
      ctx.strokeStyle = fc.hot ? 'rgba(255,188,92,.55)' : 'rgba(110,242,255,.48)'; ctx.lineWidth = 1.1;
      drawDashedLine(ctx, ox + this.tmpLive.x, oy + this.tmpLive.y, gx, gy, 3, 3);
      ctx.globalAlpha = 0.48; ctx.fillStyle = p.colorCore; drawCircle(ctx, gx, gy, p.radius, true); ctx.globalAlpha = 1;
      ctx.strokeStyle = fc.hot ? '#ffbe5c' : '#78f5ff'; ctx.lineWidth = 1.5; drawCircle(ctx, gx, gy, p.radius + 2.5, false);
      if (p.id === 'comet' && fc.hot) { ctx.strokeStyle = 'rgba(255,152,62,.65)'; ctx.lineWidth = 3; drawCircle(ctx, gx, gy, p.radius + 6, false); }
      if (gx >= 24 && gx <= vw - 24 && gy >= 22 && gy <= vh - 20) {
        this.drawTagPill(ctx, gx, gy - p.radius - 11, `${p.shortName} · ${fc.label}`, 'bold 7.2px sans-serif', 11, fc.hot ? 'rgba(44,24,10,.88)' : 'rgba(8,24,42,.86)', fc.hot ? 'rgba(255,178,76,.82)' : 'rgba(110,242,255,.72)', fc.hot ? '#ffe3a8' : '#bdfcff', 0.9, true, qs);
        if (pr.beaconPlanetId === p.id) this.drawTagPill(ctx, gx, gy + p.radius + 11, fc.beaconExpected, 'bold 7px sans-serif', 11, 'rgba(10,32,46,.92)', 'rgba(105,244,188,.82)', '#a8ffdd', 0.9, true, qs);
      }
    }
    ctx.restore();
  }

  public renderMiniOrrery(ctx: CanvasRenderingContext2D, w: number, h: number, liveElapsed: number, pr: OrreryPreviewState): void {
    const sc = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, pr.scrubSec)), cx = w * 0.5, cy = h * 0.52, scale = Math.min((w - 36) / 610, (h - 28) / 610);
    const sx = (x: number) => cx + x * scale, sy = (y: number) => cy + y * scale;
    ctx.fillStyle = '#070e20'; ctx.fillRect(0, 0, w, h);
    ctx.save();
    this.planets.forEach((p, i) => {
      const ok = Boolean(pr.knowledge[p.id]);
      ctx.strokeStyle = ok ? 'rgba(120,192,240,.34)' : 'rgba(110,130,165,.14)'; ctx.lineWidth = ok ? 1.1 : 0.8;
      ctx.setLineDash(ok ? [] : [3, 4]); strokePoly(ctx, this.orbits[i], cx, cy, scale);
    });
    ctx.setLineDash([]);
    if (pr.knowledge.comet) {
      const arc = (this.cachedArc ??= this.getCometThermalArc(28));
      if (arc && arc.points.length >= 2) { ctx.strokeStyle = 'rgba(255,164,72,.85)'; ctx.lineWidth = 2.6; drawPtsPath(ctx, arc.points, 0, arc.points.length, sx, sy); }
    }
    ctx.fillStyle = sc >= TIMELINE_WINDOWS.redGiantStartSec ? '#ff6a3c' : '#ffe37a';
    drawCircle(ctx, cx, cy, Math.max(5, this.getSunRadius(sc / TIMELINE_WINDOWS.durationSec) * scale * 0.85), true);
    ctx.textAlign = 'center';
    for (const p of this.planets) {
      this.orbitXY(p, sc, this.tmp);
      const gx = sx(this.tmp.x), gy = sy(this.tmp.y), r = Math.max(3.5, p.radius * scale * 1.15);
      if (!pr.knowledge[p.id]) {
        ctx.setLineDash([2, 2]); ctx.strokeStyle = 'rgba(130,152,190,.34)'; ctx.fillStyle = 'rgba(85,105,140,.2)'; ctx.lineWidth = 1;
        drawCircle(ctx, gx, gy, r, true); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = '9px sans-serif'; ctx.fillStyle = 'rgba(155,178,212,.55)'; ctx.fillText('???', gx, gy - r - 3);
        continue;
      }
      this.orbitXY(p, liveElapsed, this.tmp);
      const lx = sx(this.tmp.x), ly = sy(this.tmp.y), fc = this.getMacroForecast(p.id, sc);
      ctx.fillStyle = 'rgba(255,255,255,.32)'; drawCircle(ctx, lx, ly, 2, true);
      ctx.setLineDash([2, 2]); ctx.strokeStyle = 'rgba(110,242,255,.45)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(gx, gy); ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = 0.6; ctx.fillStyle = p.colorCore; drawCircle(ctx, gx, gy, r, true); ctx.globalAlpha = 1;
      ctx.strokeStyle = fc.hot ? '#ffbe5c' : '#74f7ff'; ctx.lineWidth = 1.4; drawCircle(ctx, gx, gy, r + 1.5, false);
      ctx.font = 'bold 9.5px sans-serif'; ctx.fillStyle = fc.hot ? '#ffe09c' : '#c6fbff'; ctx.fillText(`${p.shortName} · ${fc.label}`, gx, gy - r - 4);
      if (pr.beaconPlanetId === p.id) { ctx.font = '8.5px sans-serif'; ctx.fillStyle = '#8ef5c8'; ctx.fillText(fc.beaconExpected, gx, gy + r + 10); }
    }
    ctx.restore();
  }

  private mW(font: string, text: string, fb = 6): number {
    const mc = (this.mCtx ??= document.createElement('canvas').getContext('2d'));
    if (!mc) return text.length * fb;
    mc.font = font; return mc.measureText(text).width;
  }

  private drawOffPill(ctx: CanvasRenderingContext2D, idx: number, p: PlanetBody, cx: number, cy: number, dist: number, lk: boolean, st: number, qs: number): void {
    const dq = Math.round(dist * 0.5) * 2, fl = (lk ? 1 : 0) | (st << 1), sl = this.offSlots[idx];
    const font = lk ? 'bold 8.5px sans-serif' : '8px sans-serif';
    const text = `${lk ? '◎ ' : ''}${p.shortName}${st === 3 ? ' ⚡' : st === 2 ? ' ✓' : st === 1 ? ' ✦' : ''} ${dq}m`;
    if (typeof document === 'undefined' || !sl) {
      this.drawTagPill(ctx, cx, cy, text, font, 13, lk ? 'rgba(10,32,52,.92)' : 'rgba(7,13,26,.84)', lk ? '#6ef2ff' : p.colorCore, lk ? '#b8fbff' : '#e6f0ff', lk ? 1.2 : 0.8, false, qs);
      return;
    }
    if (!sl.canvas || !sl.ctx || sl.distQ !== dq || sl.flags !== fl || sl.qScale !== qs) {
      const pw = this.mW(font, text) + 8, g = prepSlot(sl, pw + 4, 17, qs); if (!g) return;
      const rx = (sl.w - pw) * 0.5, ry = (sl.h - 13) * 0.5;
      g.fillStyle = lk ? 'rgba(10,32,52,.92)' : 'rgba(7,13,26,.84)'; g.fillRect(rx, ry, pw, 13);
      g.strokeStyle = lk ? '#6ef2ff' : p.colorCore; g.lineWidth = lk ? 1.2 : 0.8; g.strokeRect(rx, ry, pw, 13);
      g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = lk ? '#b8fbff' : '#e6f0ff';
      g.fillText(text, sl.w * 0.5, sl.h * 0.5 + 0.5);
      sl.distQ = dq; sl.flags = fl; sl.qScale = qs;
    }
    ctx.drawImage(sl.canvas!, 0, 0, sl.usedPW, sl.usedPH, cx - sl.w * 0.5, cy - sl.h * 0.5, sl.w, sl.h);
  }

  private drawLockedTel(ctx: CanvasRenderingContext2D, cx: number, by: number, pid: PlanetBody['id'], dist: number, relV: number, qs: number, gG?: number): void {
    const dq = Math.round(dist * 0.5) * 2, rq = Math.round(relV * 5), sl = this.telSlot, font = 'bold 8.5px monospace';
    const text = `${dq}m · Δv ${(rq * 0.2).toFixed(1)}${gG !== undefined ? ` · ${gG.toFixed(2)}G` : ''}`;
    if (typeof document === 'undefined') { ctx.font = font; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd880'; ctx.fillText(text, cx, by); return; }
    if (!sl.canvas || !sl.ctx || sl.planetId !== pid || sl.distQ !== dq || sl.relVQ !== rq || sl.qScale !== qs) {
      const g = prepSlot(sl, Math.ceil(this.mW(font, text) + 6), 15, qs); if (!g) return;
      g.font = font; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#ffd880'; g.fillText(text, sl.w * 0.5, 11.5);
      sl.planetId = pid; sl.distQ = dq; sl.relVQ = rq; sl.qScale = qs;
    }
    ctx.drawImage(sl.canvas!, 0, 0, sl.usedPW, sl.usedPH, cx - sl.w * 0.5, by - 11.5, sl.w, sl.h);
  }

  private drawTagPill(ctx: CanvasRenderingContext2D, cx: number, cy: number, text: string, font: string, h: number, bg: string, border: string, fg: string, lw: number, cache = false, qs = this.spriteScale || 1): void {
    if (cache && typeof document !== 'undefined') {
      const k = `${font}|${h}|${bg}|${border}|${fg}|${lw}|${text}`;
      let sp = this.pillSprites.get(k);
      if (!sp) {
        if (this.pillSprites.size >= MAX_SPRITES) this.pillSprites.delete(this.pillSprites.keys().next().value!);
        const pw = this.mW(font, text) + 8, sw = Math.ceil(pw + 4), sh = Math.ceil(h + 4), c = document.createElement('canvas');
        c.width = Math.max(2, Math.ceil(sw * qs)); c.height = Math.max(2, Math.ceil(sh * qs));
        const g = c.getContext('2d');
        if (g) {
          g.setTransform(qs, 0, 0, qs, 0, 0);
          g.fillStyle = bg; g.fillRect((sw - pw) * 0.5, (sh - h) * 0.5, pw, h);
          g.strokeStyle = border; g.lineWidth = lw; g.strokeRect((sw - pw) * 0.5, (sh - h) * 0.5, pw, h);
          g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fg; g.fillText(text, sw * 0.5, sh * 0.5 + 0.5);
        }
        sp = { canvas: c, w: sw, h: sh }; this.pillSprites.set(k, sp);
      }
      ctx.drawImage(sp.canvas, cx - sp.w * 0.5, cy - sp.h * 0.5, sp.w, sp.h);
      return;
    }
    ctx.font = font;
    const ck = `${font}|${text.length}|${text.slice(0, 4)}`;
    let tw = this.twCache.get(ck);
    if (tw === undefined) { if (this.twCache.size > 160) this.twCache.clear(); tw = ctx.measureText(text).width; this.twCache.set(ck, tw); }
    const pw = tw + 8, rx = cx - pw * 0.5, ry = cy - h * 0.5;
    ctx.fillStyle = bg; ctx.fillRect(rx, ry, pw, h); ctx.strokeStyle = border; ctx.lineWidth = lw; ctx.strokeRect(rx, ry, pw, h);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = fg; ctx.fillText(text, cx, cy + 0.5); ctx.textBaseline = 'alphabetic';
  }
}
