import { PlanetBody, SolarSystem } from './solarSystem';

export interface SpaceShipInput {
  thrustX: number;
  thrustY: number;
  brakeHeld: boolean;
  matchVelocityPressed: boolean;
}

interface ThrusterSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

const MAX_TRAIL_POINTS = 16;
const PREDICT_STEPS = 12;
const PREDICT_STEP_DT = 0.25;
const TRAIL_STYLES: ReadonlyArray<[string, number, number, number]> = [
  ['rgba(94,238,255,0.18)', 1.0, 0, 0.35],
  ['rgba(94,238,255,0.36)', 1.5, 0.35, 0.7],
  ['rgba(94,238,255,0.56)', 2.0, 0.7, 1],
];

interface TrailPoint {
  x: number;
  y: number;
}

export class SpaceShip {
  public x = 0;
  public y = 0;
  public prevX = 0;
  public prevY = 0;
  public vx = 0;
  public vy = 0;
  public angle = -Math.PI / 2;
  public prevAngle = -Math.PI / 2;
  public fuel = 100;
  public oxygen = 100;
  public isThrusting = false;
  public isMatchingVelocity = false;
  public nearestPlanet: PlanetBody | null = null;

  private autoMatchActive = false;
  private sparks: ThrusterSpark[] = [];
  private trail: TrailPoint[] = [];
  private trailAccum = 0;
  private readonly tmpOrbitPos = { x: 0, y: 0 };

  public clearTrail(): void {
    this.trail.length = 0;
    this.trailAccum = 0;
  }

  public getTrailCount(): number {
    return this.trail.length;
  }

  public launchFrom(planet: PlanetBody): void {
    const dist = Math.hypot(planet.x, planet.y) || 1;
    const outX = planet.x / dist;
    const outY = planet.y / dist;
    this.x = planet.x + outX * (planet.radius + 18);
    this.y = planet.y + outY * (planet.radius + 18);
    this.prevX = this.x;
    this.prevY = this.y;
    // Inherit planet orbital velocity + gentle launch boost away from surface
    this.vx = planet.vx + outX * 26;
    this.vy = planet.vy + outY * 26;
    this.angle = Math.atan2(outY, outX);
    this.prevAngle = this.angle;
    this.fuel = 100;
    this.oxygen = 100;
    this.isMatchingVelocity = false;
    this.autoMatchActive = false;
    this.sparks = [];
    this.trail = [{ x: this.x, y: this.y }];
    this.trailAccum = 0;
  }

  public getInterpolated(alpha: number): { x: number; y: number; angle: number } {
    const t = Math.max(0, Math.min(1, alpha));
    let da = this.angle - this.prevAngle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    return {
      x: this.prevX + (this.x - this.prevX) * t,
      y: this.prevY + (this.y - this.prevY) * t,
      angle: this.prevAngle + da * t,
    };
  }

  public update(
    dt: number,
    input: SpaceShipInput,
    solar: SolarSystem,
    loopProgress: number,
    lockedPlanet: PlanetBody | null
  ): string | null {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevAngle = this.angle;
    const thrustMag = Math.min(1, Math.hypot(input.thrustX, input.thrustY));
    this.isThrusting = false;
    this.isMatchingVelocity = false;

    // Gentle cabin O2 consumption in space (~180s endurance; landing on Homeworld refills instantly)
    this.oxygen = Math.max(0, this.oxygen - 0.55 * dt);
    if (this.oxygen <= 0) {
      return '飞船维生氧气耗尽 — 记忆回溯至篝火';
    }

    // 1. Directional inertial thrusters
    if (thrustMag > 0.12 && this.fuel > 0) {
      this.isThrusting = true;
      this.autoMatchActive = false;
      const targetAngle = Math.atan2(input.thrustY, input.thrustX);
      let diff = targetAngle - this.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.angle += diff * Math.min(1, dt * 11);

      const accel = 96;
      this.vx += (input.thrustX / thrustMag) * thrustMag * accel * dt;
      this.vy += (input.thrustY / thrustMag) * thrustMag * accel * dt;
      this.fuel = Math.max(0, this.fuel - 3.2 * dt);

      // Thruster exhaust
      if (Math.random() < 0.75) {
        const backX = -Math.cos(this.angle);
        const backY = -Math.sin(this.angle);
        this.sparks.push({
          x: this.x + backX * 7,
          y: this.y + backY * 7,
          vx: this.vx + backX * 48 + (Math.random() - 0.5) * 16,
          vy: this.vy + backY * 48 + (Math.random() - 0.5) * 16,
          life: 0.25 + Math.random() * 0.15,
          color: '#ffbc47',
        });
      }
    }

    // Toggle one-tap Match Velocity autopilot
    if (input.matchVelocityPressed) {
      this.autoMatchActive = !this.autoMatchActive;
    }

    // 2. Match Velocity to locked target (or nearest planet, or heliocentric inertial brake)
    if (input.brakeHeld || this.autoMatchActive) {
      const refBody = lockedPlanet ?? this.nearestPlanet;
      const refVx = refBody ? refBody.vx : 0;
      const refVy = refBody ? refBody.vy : 0;
      const dvx = refVx - this.vx;
      const dvy = refVy - this.vy;
      const dMag = Math.hypot(dvx, dvy);
      if (dMag > 0.6) {
        this.isMatchingVelocity = true;
        const decel = Math.min(dMag, 165 * dt);
        this.vx += (dvx / dMag) * decel;
        this.vy += (dvy / dMag) * decel;

        // Cyan retro-RCS puff opposite acceleration vector
        if (Math.random() < 0.65) {
          const rx = -(dvx / dMag);
          const ry = -(dvy / dMag);
          this.sparks.push({
            x: this.x + rx * 5,
            y: this.y + ry * 5,
            vx: this.vx + rx * 38 + (Math.random() - 0.5) * 10,
            vy: this.vy + ry * 38 + (Math.random() - 0.5) * 10,
            life: 0.2 + Math.random() * 0.1,
            color: '#6ef2ff',
          });
        }
      } else {
        this.vx = refVx;
        this.vy = refVy;
        this.autoMatchActive = false;
      }
    }

    // 3. Subtle central solar gravity (keeps space authentic without feeling punishing)
    const distSun = Math.hypot(this.x, this.y);
    const sunRadius = solar.getSunRadius(loopProgress);
    if (distSun <= sunRadius + 3) {
      return '飞船坠入恒星赫利俄斯 — 记忆紧急回溯';
    }
    if (distSun > 20) {
      const pull = Math.min(34, 240000 / (distSun * distSun + 3500)) + (distSun > 390 ? 65 : 0);
      this.vx -= (this.x / distSun) * pull * dt;
      this.vy -= (this.y / distSun) * pull * dt;
    }

    // Pure Newtonian integration (NO artificial air drag!)
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Record up to 16 orbital breadcrumb trail points
    this.trailAccum += dt;
    if (this.trailAccum >= 0.08) {
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.hypot(this.x - last.x, this.y - last.y) >= 2.2) {
        this.trail.push({ x: this.x, y: this.y });
        if (this.trail.length > MAX_TRAIL_POINTS) {
          this.trail.shift();
        }
        this.trailAccum = 0;
      }
    }

    // 4. Find nearest planet within orbit interaction zone
    this.nearestPlanet = null;
    let bestD = Infinity;
    for (const p of solar.planets) {
      const d = Math.hypot(this.x - p.x, this.y - p.y);
      if (d <= p.interactRadius && d < bestD) {
        bestD = d;
        this.nearestPlanet = p;
      }
    }

    // Update exhaust sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }

    return null;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    camX: number,
    camY: number,
    lockedPlanet: PlanetBody | null,
    solar?: SolarSystem,
    alpha = 1,
    renderOrbitTime?: number
  ): void {
    const offX = viewW * 0.5 - camX;
    const offY = viewH * 0.5 - camY;
    const interp = this.getInterpolated(alpha);
    const orbitT = renderOrbitTime ?? solar?.orbitTime ?? 0;

    const tLen = this.trail.length;
    if (tLen >= 2) {
      ctx.save();
      for (const [style, width, f0, f1] of TRAIL_STYLES) {
        const s0 = Math.max(1, (tLen * f0) | 0);
        const s1 = Math.max(1, (tLen * f1) | 0);
        if (s0 >= s1) continue;
        ctx.strokeStyle = ctx.fillStyle = style;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (let i = s0; i < s1; i++) {
          ctx.moveTo(offX + this.trail[i - 1].x, offY + this.trail[i - 1].y);
          ctx.lineTo(offX + this.trail[i].x, offY + this.trail[i].y);
        }
        ctx.stroke();
        for (let i = s0; i < s1; i++) {
          ctx.fillRect(offX + this.trail[i].x - 1, offY + this.trail[i].y - 1, 2, 2);
        }
      }
      ctx.restore();
    }

    // 2. 3.0s future intercept prediction (12 steps x 0.25s, zero heap allocations!)
    if (lockedPlanet && solar) {
      let px = interp.x;
      let py = interp.y;
      let pvx = this.vx;
      let pvy = this.vy;
      let bestFound = false;
      let bestSx = 0;
      let bestSy = 0;
      let bestT = 0;
      let bestDist = Infinity;
      const tmpPos = this.tmpOrbitPos;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(offX + px, offY + py);
      const hs = PREDICT_STEP_DT * 0.5;
      for (let step = 1; step <= PREDICT_STEPS; step++) {
        for (let sub = 0; sub < 2; sub++) {
          const dSun = Math.hypot(px, py);
          if (dSun > 20) {
            const pull = Math.min(34, 240000 / (dSun * dSun + 3500));
            pvx -= (px / dSun) * pull * hs;
            pvy -= (py / dSun) * pull * hs;
          }
          if (dSun > 390) {
            pvx -= (px / dSun) * 65 * hs;
            pvy -= (py / dSun) * 65 * hs;
          }
          px += pvx * hs;
          py += pvy * hs;
        }
        const sxp = offX + px;
        const syp = offY + py;
        ctx.lineTo(sxp, syp);
        const t = step * PREDICT_STEP_DT;
        solar.orbitXY(lockedPlanet, orbitT + t, tmpPos);
        const dist = Math.hypot(px - tmpPos.x, py - tmpPos.y);
        if (dist <= lockedPlanet.interactRadius && dist < bestDist) {
          bestFound = true;
          bestSx = sxp;
          bestSy = syp;
          bestT = t;
          bestDist = dist;
        }
      }
      ctx.strokeStyle = bestFound ? 'rgba(105,244,188,0.86)' : 'rgba(126,240,255,0.58)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (bestFound) {
        const pulse = 1 + Math.sin(orbitT * 8) * 0.14;
        ctx.strokeStyle = '#5ef7c2';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.arc(bestSx, bestSy, 8.5 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#9effde';
        ctx.beginPath();
        ctx.arc(bestSx, bestSy, 2, 0, Math.PI * 2);
        ctx.fill();
        if (bestSx >= 34 && bestSx <= viewW - 34 && bestSy >= 24 && bestSy <= viewH - 20) {
          ctx.font = 'bold 7.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`可切入着陆 +${bestT.toFixed(1)}s`, bestSx, bestSy - 13);
        }
      }
      ctx.restore();
    }

    // Exhaust particles
    for (const s of this.sparks) {
      ctx.fillStyle = s.color;
      ctx.fillRect(Math.floor(offX + s.x), Math.floor(offY + s.y), 2, 2);
    }

    const sx = offX + interp.x;
    const sy = offY + interp.y;

    // Velocity vector line (relative to locked target if locked, otherwise heliocentric)
    const relVx = lockedPlanet ? this.vx - lockedPlanet.vx : this.vx;
    const relVy = lockedPlanet ? this.vy - lockedPlanet.vy : this.vy;
    const speed = Math.hypot(relVx, relVy);
    if (speed > 3) {
      ctx.strokeStyle = lockedPlanet ? 'rgba(255, 214, 110, 0.55)' : 'rgba(94, 230, 230, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + relVx * 0.35, sy + relVy * 0.35);
      ctx.stroke();
    }

    // Ship crisp pixel-triangle silhouette
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(interp.angle);

    // Retro-RCS ring when matching velocity
    if (this.isMatchingVelocity) {
      ctx.strokeStyle = 'rgba(110, 242, 255, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Thruster flare
    if (this.isThrusting) {
      ctx.fillStyle = '#ffbc47';
      ctx.beginPath();
      ctx.moveTo(-6, -3);
      ctx.lineTo(-13 - Math.random() * 4, 0);
      ctx.lineTo(-6, 3);
      ctx.closePath();
      ctx.fill();
    }

    // Ship hull
    ctx.fillStyle = '#dde7f2';
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();

    // Accent stripe & cockpit
    ctx.fillStyle = '#c8733c';
    ctx.fillRect(-4, -3, 5, 6);
    ctx.fillStyle = '#5ee6e6';
    ctx.fillRect(2, -2, 3, 4);
    ctx.restore();
  }
}
