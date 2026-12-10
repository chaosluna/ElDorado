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

interface TrailPoint {
  x: number;
  y: number;
}

export class SpaceShip {
  public x = 0;
  public y = 0;
  public vx = 0;
  public vy = 0;
  public angle = -Math.PI / 2;
  public fuel = 100;
  public oxygen = 100;
  public isThrusting = false;
  public isMatchingVelocity = false;
  public nearestPlanet: PlanetBody | null = null;

  private autoMatchActive = false;
  private sparks: ThrusterSpark[] = [];
  private trail: TrailPoint[] = [];
  private trailAccum = 0;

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
    // Inherit planet orbital velocity + gentle launch boost away from surface
    this.vx = planet.vx + outX * 26;
    this.vy = planet.vy + outY * 26;
    this.angle = Math.atan2(outY, outX);
    this.fuel = 100;
    this.oxygen = 100;
    this.isMatchingVelocity = false;
    this.autoMatchActive = false;
    this.sparks = [];
    this.trail = [{ x: this.x, y: this.y }];
    this.trailAccum = 0;
  }

  private applyGravityStep(
    px: number,
    py: number,
    vx: number,
    vy: number,
    dt: number
  ): { vx: number; vy: number } {
    const distSun = Math.hypot(px, py);
    if (distSun > 20) {
      const pull = Math.min(34, 240000 / (distSun * distSun + 3500));
      vx -= (px / distSun) * pull * dt;
      vy -= (py / distSun) * pull * dt;
    }
    if (distSun > 390) {
      vx -= (px / distSun) * 65 * dt;
      vy -= (py / distSun) * 65 * dt;
    }
    return { vx, vy };
  }

  /**
   * Zero-drag Newtonian 2D flight with subtle solar gravity and locked-target Match Velocity.
   * Returns fatal message string if ship flies directly into the Sun or runs out of life-support O2.
   */
  public update(
    dt: number,
    input: SpaceShipInput,
    solar: SolarSystem,
    loopProgress: number,
    lockedPlanet: PlanetBody | null
  ): string | null {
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
    const grav = this.applyGravityStep(this.x, this.y, this.vx, this.vy, dt);
    this.vx = grav.vx;
    this.vy = grav.vy;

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
    solar?: SolarSystem
  ): void {
    const toSX = (wx: number) => viewW * 0.5 + (wx - camX);
    const toSY = (wy: number) => viewH * 0.5 + (wy - camY);

    // 1. Orbital breadcrumb trail (16 points, cyan fading gradient)
    const tLen = this.trail.length;
    if (tLen >= 2) {
      ctx.save();
      for (let i = 1; i < tLen; i++) {
        const f = i / tLen;
        const p0 = this.trail[i - 1];
        const p1 = this.trail[i];
        const x1 = toSX(p1.x);
        const y1 = toSY(p1.y);
        ctx.strokeStyle = `rgba(94,238,255,${(0.08 + f * 0.48).toFixed(2)})`;
        ctx.lineWidth = 0.8 + f * 1.4;
        ctx.beginPath();
        ctx.moveTo(toSX(p0.x), toSY(p0.y));
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(x1 - 1, y1 - 1, 2, 2);
      }
      ctx.restore();
    }

    // 2. 3.0s future intercept prediction (12 steps x 0.25s) when locked
    if (lockedPlanet && solar) {
      let px = this.x;
      let py = this.y;
      let pvx = this.vx;
      let pvy = this.vy;
      let best: { sx: number; sy: number; t: number; dist: number } | null = null;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(toSX(px), toSY(py));
      const hs = PREDICT_STEP_DT * 0.5;
      for (let step = 1; step <= PREDICT_STEPS; step++) {
        for (let sub = 0; sub < 2; sub++) {
          const g = this.applyGravityStep(px, py, pvx, pvy, hs);
          pvx = g.vx;
          pvy = g.vy;
          px += pvx * hs;
          py += pvy * hs;
        }
        const sxp = toSX(px);
        const syp = toSY(py);
        ctx.lineTo(sxp, syp);
        const t = step * PREDICT_STEP_DT;
        const ps = solar.computeOrbitState(lockedPlanet, solar.orbitTime + t);
        const dist = Math.hypot(px - ps.x, py - ps.y);
        if (dist <= lockedPlanet.interactRadius && (!best || dist < best.dist)) {
          best = { sx: sxp, sy: syp, t, dist };
        }
      }
      ctx.strokeStyle = best ? 'rgba(105,244,188,0.86)' : 'rgba(126,240,255,0.58)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (best) {
        const pulse = 1 + Math.sin(solar.orbitTime * 8) * 0.14;
        ctx.strokeStyle = '#5ef7c2';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.arc(best.sx, best.sy, 8.5 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#9effde';
        ctx.beginPath();
        ctx.arc(best.sx, best.sy, 2, 0, Math.PI * 2);
        ctx.fill();
        if (best.sx >= 34 && best.sx <= viewW - 34 && best.sy >= 24 && best.sy <= viewH - 20) {
          ctx.font = 'bold 7.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`可切入着陆 +${best.t.toFixed(1)}s`, best.sx, best.sy - 13);
        }
      }
      ctx.restore();
    }

    // Exhaust particles
    for (const s of this.sparks) {
      ctx.fillStyle = s.color;
      ctx.fillRect(Math.floor(toSX(s.x)), Math.floor(toSY(s.y)), 2, 2);
    }

    const sx = toSX(this.x);
    const sy = toSY(this.y);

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
    ctx.rotate(this.angle);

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
