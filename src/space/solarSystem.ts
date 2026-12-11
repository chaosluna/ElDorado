import { ClueId, TIMELINE_WINDOWS } from '../core/types';
import { OrreryKnowledgeState } from '../core/shipLog';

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
  angle: number;
}

export interface CometThermalArc {
  startAngle: number;
  endAngle: number;
  startTimeSec: number;
  endTimeSec: number;
  points: Array<{ x: number; y: number; heat: number }>;
}

export interface PlanetBody {
  id: 'homeworld' | 'hourglass' | 'comet' | 'hollow';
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
  // Live computed position & orbital velocity
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
}

export interface SpaceWaypointHitbox {
  planet: PlanetBody;
  sx: number;
  sy: number;
  hitRadius: number;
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
  public lastClickTargets: SpaceWaypointHitbox[] = [];
  private readonly stars: SpaceStar[];
  private cachedCometThermalArc: CometThermalArc | null = null;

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
        angle: -0.65,
      },
      {
        id: 'hollow',
        name: '碎空星',
        shortName: '碎空星',
        subtitle: '熔岩侵蚀与引力奇点',
        orbitRx: 222,
        orbitRy: 222,
        orbitTilt: 0,
        angularSpeed: 0.062,
        initialAngle: 2.3,
        radius: 12,
        interactRadius: 38,
        colorCore: '#6b4d96',
        colorAccent: '#ff6f3d',
        landable: false,
        scanClue: 'orbit_hollow',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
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
        angle: 0.409,
      },
    ];

    this.stars = this.generateStarfield(160);
    this.update(0);
  }

  public reset(): void {
    this.orbitTime = 0;
    this.update(0);
  }

  public getHomeworld(): PlanetBody {
    return this.planets[1];
  }

  public getPlanetById(id: PlanetBody['id'] | null): PlanetBody | null {
    if (!id) return null;
    return this.planets.find((p) => p.id === id) ?? null;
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
    return {
      x: ex * ct - ey * st,
      y: ex * st + ey * ct,
      vx: dex * ct - dey * st,
      vy: dex * st + dey * ct,
      angle: a,
    };
  }

  public getAmbientHeatAt(x: number, y: number): number {
    const d = Math.hypot(x, y);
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
    const st = this.computeOrbitState(comet, timeSec);
    return this.getAmbientHeatAt(st.x, st.y);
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
      return t >= TIMELINE_WINDOWS.redGiantStartSec
        ? { label: '红巨星潮汐扰动', beaconExpected: '📡 预期：奇点潮汐增强', hot: true }
        : { label: '奇点休眠', beaconExpected: '📡 预期：外环奇点休眠', hot: false };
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

  /**
   * Computes exact future orbital trajectory points over the next `durationSec` seconds (8-10s lead arc).
   */
  public getOrbitLeadArc(
    planetId: PlanetBody['id'],
    durationSec = ORBIT_LEAD_ARC_SECONDS,
    segments = 16
  ): Array<{ x: number; y: number; t: number }> {
    const p = this.getPlanetById(planetId);
    if (!p) return [];
    const pts: Array<{ x: number; y: number; t: number }> = [];
    for (let i = 0; i <= segments; i++) {
      const dt = (durationSec * i) / segments;
      const st = this.computeOrbitState(p, this.orbitTime + dt);
      pts.push({ x: st.x, y: st.y, t: dt });
    }
    return pts;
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
    this.orbitTime += dt;
    for (const p of this.planets) {
      const st = this.computeOrbitState(p, this.orbitTime);
      p.angle = st.angle;
      p.x = st.x;
      p.y = st.y;
      p.vx = st.vx;
      p.vy = st.vy;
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
    orreryPreview?: OrreryPreviewState | null
  ): void {
    this.lastClickTargets.length = 0;

    // Deep space background
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, viewW, viewH);

    // Parallax starfield
    for (const s of this.stars) {
      const sx = (((s.x - camX * 0.2) % viewW) + viewW) % viewW;
      const sy = (((s.y - camY * 0.2) % viewH) + viewH) % viewH;
      ctx.fillStyle = `rgba(215, 232, 255, ${s.alpha})`;
      ctx.fillRect(Math.floor(sx), Math.floor(sy), s.size, s.size);
    }

    const toScreenX = (wx: number) => viewW * 0.5 + (wx - camX);
    const toScreenY = (wy: number) => viewH * 0.5 + (wy - camY);

    // Draw orbital guide paths
    ctx.save();
    for (const p of this.planets) {
      const isLocked = p.id === lockedId;
      ctx.strokeStyle = isLocked
        ? 'rgba(110, 245, 255, 0.42)'
        : p.id === 'homeworld'
          ? 'rgba(105, 226, 156, 0.22)'
          : 'rgba(130, 175, 225, 0.16)';
      ctx.lineWidth = isLocked ? 1.4 : 1;
      ctx.beginPath();
      const steps = 72;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const ex = Math.cos(a) * p.orbitRx;
        const ey = Math.sin(a) * p.orbitRy;
        const wx = ex * ct - ey * st;
        const wy = ex * st + ey * ct;
        const sx = toScreenX(wx);
        const sy = toScreenY(wy);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }

    // Ice Comet perihelion melting thermal arc (exact ambientHeat >= 0.65 zone, orange-cyan highlight)
    const thermalArc = (this.cachedCometThermalArc ??= this.getCometThermalArc(28));
    if (thermalArc && thermalArc.points.length >= 2) {
      const pts = thermalArc.points;
      const p0 = pts[0];
      const pMid = pts[pts.length >> 1];
      const p1 = pts[pts.length - 1];
      const sx0 = toScreenX(p0.x);
      const sy0 = toScreenY(p0.y);
      const sx1 = toScreenX(p1.x);
      const sy1 = toScreenY(p1.y);
      const cometHeat = this.getPlanetAmbientHeat('comet');
      const isHotNow = cometHeat >= COMET_MELT_HEAT_THRESHOLD;

      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const sx = toScreenX(pts[i].x);
        const sy = toScreenY(pts[i].y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.strokeStyle = isHotNow ? 'rgba(255, 158, 66, 0.34)' : 'rgba(255, 148, 62, 0.2)';
      ctx.lineWidth = isHotNow ? 6.5 : 5;
      ctx.lineCap = 'round';
      ctx.stroke();

      const arcGrad = ctx.createLinearGradient(sx0, sy0, sx1, sy1);
      arcGrad.addColorStop(0, '#ff983c');
      arcGrad.addColorStop(0.5, '#72f6ff');
      arcGrad.addColorStop(1, '#ff983c');
      ctx.strokeStyle = arcGrad;
      ctx.lineWidth = isHotNow ? 2.6 : 2;
      ctx.stroke();

      // Crisp thermal window entry/exit pips
      ctx.fillStyle = '#ffc978';
      ctx.beginPath();
      ctx.arc(sx0, sy0, 2.2, 0, Math.PI * 2);
      ctx.arc(sx1, sy1, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Subtle micro-tag slightly outward from perihelion midpoint when visible on screen
      const midSX = toScreenX(pMid.x);
      const midSY = toScreenY(pMid.y);
      if (midSX >= 36 && midSX <= viewW - 36 && midSY >= 28 && midSY <= viewH - 24) {
        const md = Math.hypot(pMid.x, pMid.y) || 1;
        const lblX = midSX + (pMid.x / md) * 14;
        const lblY = midSY + (pMid.y / md) * 14;
        ctx.font = 'bold 7.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = isHotNow ? '#a6fbff' : 'rgba(255, 206, 138, 0.85)';
        ctx.fillText('☀ 融冰热区', lblX, lblY);
      }
    }

    // Locked target future orbital lead arc (exact 10s predictive dashed trajectory)
    if (lockedId) {
      const leadPts = this.getOrbitLeadArc(lockedId, ORBIT_LEAD_ARC_SECONDS, 16);
      if (leadPts.length >= 2) {
        ctx.beginPath();
        for (let i = 0; i < leadPts.length; i++) {
          const sx = toScreenX(leadPts[i].x);
          const sy = toScreenY(leadPts[i].y);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.strokeStyle = 'rgba(116, 247, 255, 0.88)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        const last = leadPts[leadPts.length - 1];
        const prev = leadPts[leadPts.length - 2];
        const ex = toScreenX(last.x);
        const ey = toScreenY(last.y);
        const dir = Math.atan2(last.y - prev.y, last.x - prev.x);

        // Directional intercept arrowhead at t + 10s tip
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(dir);
        ctx.fillStyle = '#74f7ff';
        ctx.beginPath();
        ctx.moveTo(4.5, 0);
        ctx.lineTo(-2.5, -3);
        ctx.lineTo(-1, 0);
        ctx.lineTo(-2.5, 3);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    // Central Star: Helios
    const sunSX = toScreenX(0);
    const sunSY = toScreenY(0);
    const sunR = this.getSunRadius(loopProgress);
    const collapsing = loopProgress >= 0.94;
    const redGiant = loopProgress >= 0.65 && !collapsing;

    const coronaR = sunR * 2.4;
    const corona = ctx.createRadialGradient(sunSX, sunSY, sunR * 0.3, sunSX, sunSY, coronaR);
    if (collapsing) {
      corona.addColorStop(0, 'rgba(220, 252, 255, 1)');
      corona.addColorStop(0.4, 'rgba(110, 210, 255, 0.65)');
      corona.addColorStop(1, 'rgba(60, 120, 255, 0)');
    } else if (redGiant) {
      corona.addColorStop(0, 'rgba(255, 155, 72, 1)');
      corona.addColorStop(0.5, 'rgba(230, 60, 42, 0.45)');
      corona.addColorStop(1, 'rgba(180, 20, 20, 0)');
    } else {
      corona.addColorStop(0, 'rgba(255, 244, 170, 1)');
      corona.addColorStop(0.5, 'rgba(255, 175, 58, 0.42)');
      corona.addColorStop(1, 'rgba(255, 120, 20, 0)');
    }
    ctx.fillStyle = corona;
    ctx.beginPath();
    ctx.arc(sunSX, sunSY, coronaR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = collapsing ? '#e0fcff' : redGiant ? '#ff6a3c' : '#ffe37a';
    ctx.beginPath();
    ctx.arc(sunSX, sunSY, sunR, 0, Math.PI * 2);
    ctx.fill();

    // Draw planets & track on-screen click targets
    const edgePadX = 36;
    const edgeMinY = 44;
    const edgeMaxY = viewH - 30;
    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;

    for (const p of this.planets) {
      const px = toScreenX(p.x);
      const py = toScreenY(p.y);
      const isLocked = p.id === lockedId;
      const dist = Math.hypot(p.x - shipX, p.y - shipY);
      const relV = Math.hypot(shipVx - p.vx, shipVy - p.vy);

      // Register planet disc click hitbox
      this.lastClickTargets.push({ planet: p, sx: px, sy: py, hitRadius: p.radius + 16 });

      // Comet icy tail pointing directly away from Sun (dramatically intensifies near perihelion!)
      if (p.id === 'comet') {
        const dSun = Math.hypot(p.x, p.y) || 1;
        const heat = this.getPlanetAmbientHeat('comet');
        const awayX = p.x / dSun;
        const awayY = p.y / dSun;
        const tailLen = 28 + heat * 36;
        const grad = ctx.createLinearGradient(px, py, px + awayX * tailLen, py + awayY * tailLen);
        grad.addColorStop(
          0,
          heat >= 0.65 ? 'rgba(215, 252, 255, 0.92)' : 'rgba(155, 245, 255, 0.65)'
        );
        grad.addColorStop(
          0.45,
          heat >= 0.65 ? 'rgba(120, 232, 255, 0.48)' : 'rgba(120, 210, 255, 0.25)'
        );
        grad.addColorStop(1, 'rgba(120, 210, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = heat >= 0.65 ? 9.5 : 7;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + awayX * tailLen, py + awayY * tailLen);
        ctx.stroke();
      }

      // Highlight proximity interaction ring
      if (nearestId === p.id) {
        ctx.strokeStyle = p.landable ? '#69e29c' : '#5ee6e6';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(px, py, p.interactRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Planet disc
      ctx.fillStyle = p.colorCore;
      ctx.beginPath();
      ctx.arc(px, py, p.radius, 0, Math.PI * 2);
      ctx.fill();

      // Simple surface motif band
      ctx.fillStyle = p.colorAccent;
      ctx.beginPath();
      ctx.arc(px + p.radius * 0.25, py - p.radius * 0.15, p.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();

      // Landable ring halo (emerald-cyan for Homeworld, warm gold for Hourglass, frost cyan for Ice Comet)
      if (p.landable) {
        ctx.strokeStyle =
          p.id === 'hourglass'
            ? 'rgba(255, 214, 118, 0.68)'
            : p.id === 'comet'
              ? 'rgba(126, 246, 255, 0.78)'
              : 'rgba(130, 238, 255, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, p.radius + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Locked target corner reticle brackets
      if (isLocked) {
        const br = p.radius + 7 + Math.sin(this.orbitTime * 6) * 1.2;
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

      // Crisp planet label, exploration status badge & telemetry when on-screen
      const onScreen = px >= 14 && px <= viewW - 14 && py >= 20 && py <= viewH - 14;
      const badgeInfo = p.landable ? exploreBadges?.[p.id] : undefined;
      if (onScreen) {
        if (badgeInfo) {
          this.drawTagPill(
            ctx,
            px,
            py - p.radius - 23,
            badgeInfo.completed ? '✓ 已全破' : '✦ 待探明',
            'bold 7.5px sans-serif',
            11,
            badgeInfo.completed ? 'rgba(10, 32, 24, 0.86)' : 'rgba(32, 24, 12, 0.86)',
            badgeInfo.completed ? 'rgba(105, 226, 156, 0.78)' : 'rgba(245, 180, 84, 0.78)',
            badgeInfo.completed ? '#9ef5c2' : '#ffe29c',
            0.9
          );
        }

        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = isLocked ? '#74f7ff' : nearestId === p.id ? '#fff4d2' : 'rgba(210, 228, 248, 0.88)';
        ctx.fillText(isLocked ? `◎ ${p.name}` : p.name, px, py - p.radius - 8);
        if (isLocked) {
          ctx.font = 'bold 8.5px monospace';
          ctx.fillStyle = '#ffd880';
          ctx.fillText(`${Math.round(dist)}m · Δv ${relV.toFixed(1)}`, px, py + p.radius + 15);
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
            0.95
          );
        }
      } else {
        // Off-screen edge directional waypoint for ALL 4 bodies!
        const dx = px - halfW;
        const dy = py - halfH;
        const ang = Math.atan2(dy, dx);
        const maxDx = halfW - edgePadX;
        const maxDyTop = halfH - edgeMinY;
        const maxDyBot = edgeMaxY - halfH;

        let t = Infinity;
        if (Math.abs(dx) > 0.001) {
          t = Math.min(t, Math.abs(maxDx / dx));
        }
        if (dy < -0.001) {
          t = Math.min(t, Math.abs(maxDyTop / dy));
        } else if (dy > 0.001) {
          t = Math.min(t, Math.abs(maxDyBot / dy));
        }
        if (!Number.isFinite(t)) t = 0;

        const ix = halfW + dx * t;
        const iy = halfH + dy * t;

        // Allow clicking edge indicator directly to lock onto this planet
        this.lastClickTargets.push({ planet: p, sx: ix, sy: iy, hitRadius: 18 });

        // Directional arrow pointing toward off-screen body
        ctx.save();
        ctx.translate(ix, iy);
        ctx.rotate(ang);
        ctx.fillStyle = isLocked ? '#6ef2ff' : p.colorCore;
        ctx.strokeStyle = isLocked ? '#fff5c4' : 'rgba(5, 10, 22, 0.9)';
        ctx.lineWidth = isLocked ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(-4, -5);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-4, 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // Compact readable pill slightly inward from arrow
        const labelX = Math.max(40, Math.min(viewW - 40, ix - Math.cos(ang) * 16));
        const labelY = Math.max(edgeMinY + 6, Math.min(edgeMaxY - 4, iy - Math.sin(ang) * 14));
        const statusGlyph = badgeInfo ? (badgeInfo.completed ? ' ✓' : ' ✦') : '';
        const hasBeaconHere = beaconBadge?.planetId === p.id;
        const labelText = `${isLocked ? '◎ ' : ''}${p.shortName}${statusGlyph} ${Math.round(dist)}m`;
        this.drawTagPill(
          ctx,
          labelX,
          labelY,
          labelText,
          isLocked ? 'bold 8.5px sans-serif' : '8px sans-serif',
          13,
          isLocked ? 'rgba(10, 32, 52, 0.92)' : 'rgba(7, 13, 26, 0.84)',
          isLocked ? '#6ef2ff' : p.colorCore,
          isLocked ? '#b8fbff' : '#e6f0ff',
          isLocked ? 1.2 : 0.8
        );
        if (hasBeaconHere && beaconBadge) {
          const subY = labelY + (labelY > viewH - 46 ? -14 : 14);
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
            0.9
          );
        }
      }
    }

    // v0.35 Knowledge-Gated Holographic Orrery Time-Scrub Projection (pure analytical computeOrbitState)
    if (orreryPreview) {
      this.renderSpaceOrreryGhosts(ctx, viewW, viewH, toScreenX, toScreenY, orreryPreview);
    }
  }

  private renderSpaceOrreryGhosts(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    toScreenX: (wx: number) => number,
    toScreenY: (wy: number) => number,
    preview: OrreryPreviewState
  ): void {
    const scrubSec = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, preview.scrubSec));
    const scrubProg = scrubSec / TIMELINE_WINDOWS.durationSec;

    // Preview Sun radius halo when scrubbing into red-giant / collapse window
    const sunSX = toScreenX(0);
    const sunSY = toScreenY(0);
    const projSunR = this.getSunRadius(scrubProg);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle =
      scrubSec >= TIMELINE_WINDOWS.redGiantStartSec
        ? 'rgba(255, 118, 92, 0.72)'
        : 'rgba(130, 236, 255, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(sunSX, sunSY, projSunR + 2, 0, Math.PI * 2);
    ctx.stroke();

    for (const p of this.planets) {
      const unlocked = Boolean(preview.knowledge[p.id]);
      const st = this.computeOrbitState(p, scrubSec);
      const gx = toScreenX(st.x);
      const gy = toScreenY(st.y);

      if (!unlocked) {
        // Unexplored planet: dim fogged silhouette only (zero spoilers!)
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = 'rgba(120, 146, 186, 0.28)';
        ctx.fillStyle = 'rgba(90, 110, 148, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(gx, gy, p.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (gx >= 16 && gx <= viewW - 16 && gy >= 18 && gy <= viewH - 16) {
          ctx.setLineDash([]);
          ctx.font = 'bold 7.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(155, 178, 212, 0.55)';
          ctx.fillText('? 未探明', gx, gy - p.radius - 5);
        }
        continue;
      }

      const forecast = this.getMacroForecast(p.id, scrubSec);
      const liveSX = toScreenX(p.x);
      const liveSY = toScreenY(p.y);

      // Holographic projection tether from live body to scrubSec ghost
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = forecast.hot
        ? 'rgba(255, 188, 92, 0.55)'
        : 'rgba(110, 242, 255, 0.48)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(liveSX, liveSY);
      ctx.lineTo(gx, gy);
      ctx.stroke();

      // Translucent ghost disc & holographic outer halo
      ctx.setLineDash([]);
      ctx.globalAlpha = 0.48;
      ctx.fillStyle = p.colorCore;
      ctx.beginPath();
      ctx.arc(gx, gy, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = forecast.hot ? '#ffbe5c' : '#78f5ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gx, gy, p.radius + 2.5, 0, Math.PI * 2);
      ctx.stroke();

      if (p.id === 'comet' && forecast.hot) {
        ctx.strokeStyle = 'rgba(255, 152, 62, 0.65)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(gx, gy, p.radius + 6, 0, Math.PI * 2);
        ctx.stroke();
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
          0.9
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
            0.9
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
    const scale = Math.min((w - 36) / 540, (h - 28) / 480);
    const sx = (wx: number) => cx + wx * scale;
    const sy = (wy: number) => cy + wy * scale;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#070e20';
    ctx.fillRect(0, 0, w, h);

    // Subtle concentric grid rings
    ctx.save();
    for (const p of this.planets) {
      const unlocked = Boolean(preview.knowledge[p.id]);
      ctx.strokeStyle = unlocked ? 'rgba(120, 192, 240, 0.34)' : 'rgba(110, 130, 165, 0.14)';
      ctx.lineWidth = unlocked ? 1.1 : 0.8;
      ctx.setLineDash(unlocked ? [] : [3, 4]);
      ctx.beginPath();
      const steps = 64;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const ex = Math.cos(a) * p.orbitRx;
        const ey = Math.sin(a) * p.orbitRy;
        const px = sx(ex * ct - ey * st);
        const py = sy(ex * st + ey * ct);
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
    const isRed = scrubSec >= TIMELINE_WINDOWS.redGiantStartSec;
    ctx.fillStyle = isRed ? '#ff6a3c' : '#ffe37a';
    ctx.beginPath();
    ctx.arc(cx, cy, sunR, 0, Math.PI * 2);
    ctx.fill();

    // Live markers (faint) + holographic ghost projections at scrubSec
    for (const p of this.planets) {
      const unlocked = Boolean(preview.knowledge[p.id]);
      const st = this.computeOrbitState(p, scrubSec);
      const gx = sx(st.x);
      const gy = sy(st.y);
      const r = Math.max(3.5, p.radius * scale * 1.15);

      if (!unlocked) {
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(130, 152, 190, 0.34)';
        ctx.fillStyle = 'rgba(85, 105, 140, 0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(gx, gy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(155, 178, 212, 0.55)';
        ctx.fillText('???', gx, gy - r - 3);
        continue;
      }

      const liveSt = this.computeOrbitState(p, liveElapsed);
      const lx = sx(liveSt.x);
      const ly = sy(liveSt.y);

      // Live anchor dot
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.beginPath();
      ctx.arc(lx, ly, 2, 0, Math.PI * 2);
      ctx.fill();

      // Dashed tether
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
      ctx.beginPath();
      ctx.arc(gx, gy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = fc.hot ? '#ffbe5c' : '#74f7ff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(gx, gy, r + 1.5, 0, Math.PI * 2);
      ctx.stroke();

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
    lineW: number
  ): void {
    ctx.font = font;
    const pw = ctx.measureText(text).width + 8;
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = lineW;
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.5, cy - h * 0.5, pw, h, 4);
    ctx.fill();
    ctx.stroke();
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
