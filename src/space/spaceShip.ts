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
    if (distSun > 20) {
      const pull = Math.min(34, 240000 / (distSun * distSun + 3500));
      this.vx -= (this.x / distSun) * pull * dt;
      this.vy -= (this.y / distSun) * pull * dt;
    }

    // Soft outer system tether so player never drifts infinitely off-map
    if (distSun > 390) {
      this.vx -= (this.x / distSun) * 65 * dt;
      this.vy -= (this.y / distSun) * 65 * dt;
    }

    // Pure Newtonian integration (NO artificial air drag!)
    this.x += this.vx * dt;
    this.y += this.vy * dt;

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
    lockedPlanet: PlanetBody | null
  ): void {
    const toSX = (wx: number) => viewW * 0.5 + (wx - camX);
    const toSY = (wy: number) => viewH * 0.5 + (wy - camY);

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
