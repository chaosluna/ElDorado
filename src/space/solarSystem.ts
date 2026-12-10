import { ClueId } from '../core/types';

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
   * Computes normalized solar ambient heat [0, 1] for a body based on heliocentric distance.
   * Pre-wired for Ice Comet perihelion melting (ambientHeat >= 0.65 during ~1:05..2:05).
   */
  public getPlanetAmbientHeat(planetId: PlanetBody['id']): number {
    const p = this.getPlanetById(planetId);
    if (!p) return 0;
    const d = Math.hypot(p.x, p.y);
    return Math.max(0, Math.min(1, (190 - d) / (190 - 118)));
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
      const a = p.initialAngle + p.angularSpeed * this.orbitTime;
      p.angle = a;

      // Parametric ellipse with optional tilt rotation & exact analytical orbital velocity
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ex = ca * p.orbitRx;
      const ey = sa * p.orbitRy;
      const dex = -sa * p.orbitRx * p.angularSpeed;
      const dey = ca * p.orbitRy * p.angularSpeed;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);

      p.x = ex * ct - ey * st;
      p.y = ex * st + ey * ct;
      p.vx = dex * ct - dey * st;
      p.vy = dex * st + dey * ct;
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
    shipVy: number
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

      // Crisp planet label & telemetry when on-screen
      const onScreen = px >= 14 && px <= viewW - 14 && py >= 20 && py <= viewH - 14;
      if (onScreen) {
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = isLocked ? '#74f7ff' : nearestId === p.id ? '#fff4d2' : 'rgba(210, 228, 248, 0.88)';
        ctx.fillText(isLocked ? `◎ ${p.name}` : p.name, px, py - p.radius - 8);
        if (isLocked) {
          ctx.font = 'bold 8.5px monospace';
          ctx.fillStyle = '#ffd880';
          ctx.fillText(`${Math.round(dist)}m · Δv ${relV.toFixed(1)}`, px, py + p.radius + 15);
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
        const labelText = `${isLocked ? '◎ ' : ''}${p.shortName} ${Math.round(dist)}m`;

        ctx.font = isLocked ? 'bold 8.5px sans-serif' : '8px sans-serif';
        const tw = ctx.measureText(labelText).width;
        const pw = tw + 8;
        const ph = 13;

        ctx.fillStyle = isLocked ? 'rgba(10, 32, 52, 0.92)' : 'rgba(7, 13, 26, 0.84)';
        ctx.strokeStyle = isLocked ? '#6ef2ff' : p.colorCore;
        ctx.lineWidth = isLocked ? 1.2 : 0.8;
        ctx.beginPath();
        ctx.roundRect(labelX - pw * 0.5, labelY - ph * 0.5, pw, ph, 4);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isLocked ? '#b8fbff' : '#e6f0ff';
        ctx.fillText(labelText, labelX, labelY + 0.5);
        ctx.textBaseline = 'alphabetic';
      }
    }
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
