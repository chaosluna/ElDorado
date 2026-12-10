import { ClueId } from '../core/types';

export interface PlanetBody {
  id: 'homeworld' | 'hourglass' | 'comet' | 'hollow';
  name: string;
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

interface SpaceStar {
  x: number;
  y: number;
  size: number;
  alpha: number;
}

export class SolarSystem {
  public readonly planets: PlanetBody[];
  public orbitTime = 0;
  private readonly stars: SpaceStar[];

  constructor() {
    this.planets = [
      {
        id: 'hourglass',
        name: '沙漏星',
        subtitle: '落沙掩埋地下神殿',
        orbitRx: 98,
        orbitRy: 98,
        orbitTilt: 0,
        angularSpeed: 0.16,
        initialAngle: 0.7,
        radius: 10,
        interactRadius: 34,
        colorCore: '#e2b25e',
        colorAccent: '#b06d2e',
        landable: false,
        scanClue: 'orbit_hourglass',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0.7,
      },
      {
        id: 'homeworld',
        name: '壁炉星（母星）',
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
        subtitle: '椭圆轨道 · 近星融冰',
        orbitRx: 255,
        orbitRy: 118,
        orbitTilt: 0.35,
        angularSpeed: 0.115,
        initialAngle: -2.2,
        radius: 8,
        interactRadius: 32,
        colorCore: '#8eeeff',
        colorAccent: '#d9fbff',
        landable: false,
        scanClue: 'orbit_comet',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: -2.2,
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

  public update(dt: number): void {
    this.orbitTime += dt;
    for (const p of this.planets) {
      const prevX = p.x;
      const prevY = p.y;
      const a = p.initialAngle + p.angularSpeed * this.orbitTime;
      p.angle = a;

      // Parametric ellipse with optional tilt rotation
      const ex = Math.cos(a) * p.orbitRx;
      const ey = Math.sin(a) * p.orbitRy;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);

      p.x = ex * ct - ey * st;
      p.y = ex * st + ey * ct;

      if (dt > 0) {
        p.vx = (p.x - prevX) / dt;
        p.vy = (p.y - prevY) / dt;
      }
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
    nearestId: string | null
  ): void {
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
      ctx.strokeStyle =
        p.id === 'homeworld' ? 'rgba(105, 226, 156, 0.22)' : 'rgba(130, 175, 225, 0.16)';
      ctx.lineWidth = 1;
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

    // Draw planets
    for (const p of this.planets) {
      const px = toScreenX(p.x);
      const py = toScreenY(p.y);

      // Comet icy tail pointing directly away from Sun
      if (p.id === 'comet') {
        const dist = Math.hypot(p.x, p.y) || 1;
        const awayX = p.x / dist;
        const awayY = p.y / dist;
        const tailLen = 28 + Math.max(0, 180 - dist) * 0.25;
        const grad = ctx.createLinearGradient(px, py, px + awayX * tailLen, py + awayY * tailLen);
        grad.addColorStop(0, 'rgba(155, 245, 255, 0.65)');
        grad.addColorStop(1, 'rgba(120, 210, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 7;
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

      // Atmospheric rim for landable Homeworld
      if (p.landable) {
        ctx.strokeStyle = 'rgba(130, 238, 255, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, p.radius + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Crisp planet label
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = nearestId === p.id ? '#fff4d2' : 'rgba(210, 228, 248, 0.85)';
      ctx.fillText(p.name, px, py - p.radius - 7);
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
