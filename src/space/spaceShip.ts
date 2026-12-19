import {
  SPACE_OVERCLOCK_SECONDS,
  UPGRADE_BIT_THERMAL,
  UPGRADE_BIT_THRUSTER,
} from '../core/types';
import { OrbitKinematicsOut, PlanetBody, SolarSystem } from './solarSystem';

export interface SpaceShipInput {
  thrustX: number;
  thrustY: number;
  brakeHeld: boolean;
  matchVelocityPressed: boolean;
}

const MAX_TRAIL_POINTS = 16; // Power of 2 for bitmask ring-buffer indexing
const TRAIL_MASK = MAX_TRAIL_POINTS - 1;
const MAX_SPARKS = 40;
const PREDICT_STEPS = 12;
const PREDICT_STEP_DT = 0.25;
const PREDICT_INTERVAL_SEC = 0.05; // 20Hz trajectory recompute when cruising
const BASE_THRUST_ACCEL = 168;
const MAX_CRUISE_SPEED = 240;
const CRUISE_TAPER_START = 185;
export const SOI_INNER_MULT = 1.45;
export const SOI_OUTER_MULT = 2.6;
export const SOI_SPEED_FULL = 22;
export const SOI_SPEED_ZERO = 42;
export const SOI_SYNC_THRESHOLD = 0.65;

function smoothFalloff(value: number, inner: number, outer: number): number {
  if (value <= inner) return 1;
  if (value >= outer) return 0;
  const t = (outer - value) / (outer - inner);
  return t * t * (3 - 2 * t);
}
const TRAIL_STYLES: ReadonlyArray<[string, number, number, number]> = [
  ['rgba(94,238,255,0.18)', 1.0, 0, 0.35],
  ['rgba(94,238,255,0.36)', 1.5, 0.35, 0.7],
  ['rgba(94,238,255,0.56)', 2.0, 0.7, 1],
];
const TRAIL_STYLES_GOLD: ReadonlyArray<[string, number, number, number]> = [
  ['rgba(255,216,107,0.2)', 1.0, 0, 0.35],
  ['rgba(255,226,136,0.4)', 1.5, 0.35, 0.7],
  ['rgba(255,242,184,0.62)', 2.1, 0.7, 1],
];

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
  public overclockTimer = 0;
  public nearestPlanet: PlanetBody | null = null;
  public soiPlanet: PlanetBody | null = null;
  public soiWeight = 0;

  private autoMatchActive = false;
  // Pre-allocated thruster spark pool (zero heap allocations / splice churn)
  private readonly sparkX = new Float32Array(MAX_SPARKS);
  private readonly sparkY = new Float32Array(MAX_SPARKS);
  private readonly sparkVx = new Float32Array(MAX_SPARKS);
  private readonly sparkVy = new Float32Array(MAX_SPARKS);
  private readonly sparkLife = new Float32Array(MAX_SPARKS);
  private readonly sparkKind = new Uint8Array(MAX_SPARKS); // 0 = thruster orange, 1 = retro cyan, 2 = overclock violet-gold
  private sparkCount = 0;

  // Pre-allocated 16-point orbital breadcrumb ring buffer (zero allocations / shift churn)
  private readonly trailX = new Float32Array(MAX_TRAIL_POINTS);
  private readonly trailY = new Float32Array(MAX_TRAIL_POINTS);
  private trailHead = 0;
  private trailCount = 0;
  private trailAccum = 0;

  // Pre-allocated intercept prediction buffers & 20Hz cache
  private readonly predX = new Float32Array(PREDICT_STEPS + 1);
  private readonly predY = new Float32Array(PREDICT_STEPS + 1);
  private predValid = false;
  private predTargetId: PlanetBody['id'] | null = null;
  private predOrbitT = -1e9;
  private predShipX = 0;
  private predShipY = 0;
  private predShipVx = 0;
  private predShipVy = 0;
  private predBestFound = false;
  private predBestWx = 0;
  private predBestWy = 0;
  private predBestT = 0;

  private readonly interpOut = { x: 0, y: 0, angle: 0 };
  private readonly tmpOrbitPos = { x: 0, y: 0 };
  private readonly tmpOrbitAcc = { x: 0, y: 0 };
  private readonly tmpOrbitKin: OrbitKinematicsOut = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };

  public clearTrail(): void {
    this.trailHead = 0;
    this.trailCount = 0;
    this.trailAccum = 0;
    this.predValid = false;
    this.soiPlanet = null;
    this.soiWeight = 0;
  }

  public get isOverclocked(): boolean {
    return this.overclockTimer > 0;
  }

  public activateOverclock(duration = SPACE_OVERCLOCK_SECONDS): void {
    this.overclockTimer = Math.max(this.overclockTimer, Math.max(0, duration));
  }

  public clearOverclock(): void {
    this.overclockTimer = 0;
  }

  private computeSoiWeight(
    shipX: number,
    shipY: number,
    shipVx: number,
    shipVy: number,
    bodyX: number,
    bodyY: number,
    bodyVx: number,
    bodyVy: number,
    interactRadius: number
  ): number {
    const outerR = interactRadius * SOI_OUTER_MULT;
    const dx = shipX - bodyX;
    const dy = shipY - bodyY;
    const distSq = dx * dx + dy * dy;
    if (distSq >= outerR * outerR) return 0;
    const rvx = shipVx - bodyVx;
    const rvy = shipVy - bodyVy;
    const relSpeedSq = rvx * rvx + rvy * rvy;
    if (relSpeedSq >= SOI_SPEED_ZERO * SOI_SPEED_ZERO) return 0;
    const distW = smoothFalloff(Math.sqrt(distSq), interactRadius * SOI_INNER_MULT, outerR);
    const speedW = smoothFalloff(Math.sqrt(relSpeedSq), SOI_SPEED_FULL, SOI_SPEED_ZERO);
    return distW * speedW;
  }

  public getTrailCount(): number {
    return this.trailCount;
  }

  private spawnSpark(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    kind: 0 | 1 | 2 | 3
  ): void {
    const idx = this.sparkCount < MAX_SPARKS ? this.sparkCount++ : MAX_SPARKS - 1;
    this.sparkX[idx] = x;
    this.sparkY[idx] = y;
    this.sparkVx[idx] = vx;
    this.sparkVy[idx] = vy;
    this.sparkLife[idx] = life;
    this.sparkKind[idx] = kind;
  }

  public launchFrom(planet: PlanetBody): void {
    const dist = Math.sqrt(planet.x * planet.x + planet.y * planet.y) || 1;
    const outX = planet.x / dist;
    const outY = planet.y / dist;
    this.x = planet.x + outX * (planet.radius + 18);
    this.y = planet.y + outY * (planet.radius + 18);
    this.prevX = this.x;
    this.prevY = this.y;
    // Inherit planet orbital velocity + crisp launch boost away from surface
    this.vx = planet.vx + outX * 34;
    this.vy = planet.vy + outY * 34;
    this.angle = Math.atan2(outY, outX);
    this.prevAngle = this.angle;
    this.fuel = 100;
    this.oxygen = 100;
    this.isMatchingVelocity = false;
    this.autoMatchActive = false;
    this.overclockTimer = 0;
    this.soiPlanet = null;
    this.soiWeight = 0;
    this.sparkCount = 0;
    this.trailHead = 0;
    this.trailCount = 1;
    this.trailX[0] = this.x;
    this.trailY[0] = this.y;
    this.trailAccum = 0;
    this.predValid = false;
  }

  public warpToWhiteHole(debris: PlanetBody): void {
    const dist = Math.hypot(debris.x, debris.y) || 1;
    const radX = debris.x / dist;
    const radY = debris.y / dist;
    // Place ~88px inward-tangential from outer debris node (stays well inside r < 340, nose aimed at debris)
    const ox = -radX * 0.65 - radY * 0.76;
    const oy = -radY * 0.65 + radX * 0.76;
    this.x = debris.x + ox * 88;
    this.y = debris.y + oy * 88;
    this.vx = debris.vx + ox * 14;
    this.vy = debris.vy + oy * 14;
    this.angle = Math.atan2(-oy, -ox);
    this.syncPrev();
    this.fuel = 100;
    this.oxygen = 100;
    this.isMatchingVelocity = false;
    this.autoMatchActive = false;
    this.overclockTimer = 0;
    this.soiPlanet = null;
    this.soiWeight = 0;
    this.sparkCount = 0;
    this.trailHead = 0;
    this.trailCount = 1;
    this.trailX[0] = this.x;
    this.trailY[0] = this.y;
    this.trailAccum = 0;
    this.predValid = false;
  }

  public syncPrev(): void {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevAngle = this.angle;
  }

  public getInterpolated(alpha: number): { x: number; y: number; angle: number } {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    let da = this.angle - this.prevAngle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    this.interpOut.x = this.prevX + (this.x - this.prevX) * t;
    this.interpOut.y = this.prevY + (this.y - this.prevY) * t;
    this.interpOut.angle = this.prevAngle + da * t;
    return this.interpOut;
  }

  public update(
    dt: number,
    input: SpaceShipInput,
    solar: SolarSystem,
    loopProgress: number,
    lockedPlanet: PlanetBody | null,
    upgradeMask = 0,
    goldenResonance = false
  ): string | null {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevAngle = this.angle;
    if (this.overclockTimer > 0) {
      this.overclockTimer = Math.max(0, this.overclockTimer - dt);
    }
    const hasThruster = (upgradeMask & UPGRADE_BIT_THRUSTER) !== 0;
    const hasThermal = (upgradeMask & UPGRADE_BIT_THERMAL) !== 0;
    const overclocked = this.overclockTimer > 0;

    const rawThrustMag = Math.sqrt(input.thrustX * input.thrustX + input.thrustY * input.thrustY);
    const thrustMag = Math.min(1, rawThrustMag);
    this.isThrusting = false;
    this.isMatchingVelocity = false;

    // Gentle cabin O2 consumption in space (~208s endurance; -25% with Thermal Coil; landing refills instantly)
    this.oxygen = Math.max(0, this.oxygen - 0.48 * (hasThermal ? 0.75 : 1) * dt);
    if (this.oxygen <= 0) {
      return '飞船维生氧气耗尽 — 记忆回溯至篝火';
    }

    // 1. Directional inertial thrusters (snappy startup & counter-thrust response, soft cruise ceiling, zero coasting drag)
    if (thrustMag > 0.12 && this.fuel > 0) {
      this.isThrusting = true;
      this.autoMatchActive = false;
      const invMag = 1 / rawThrustMag;
      const tx = input.thrustX * invMag;
      const ty = input.thrustY * invMag;
      const targetAngle = Math.atan2(ty, tx);
      let diff = targetAngle - this.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.angle += diff * (1 - Math.exp(-20 * dt));

      const refBody = lockedPlanet ?? this.nearestPlanet;
      const relVx = this.vx - (refBody ? refBody.vx : 0);
      const relVy = this.vy - (refBody ? refBody.vy : 0);
      const alongRel = relVx * tx + relVy * ty;
      const responseMult =
        alongRel < 0 ? 1.38 : alongRel < 44 ? 1 + (1 - alongRel / 44) * 0.28 : 1;
      const thrustMult =
        (hasThruster ? 1.3 : 1) * (overclocked ? 1.35 : 1) * (goldenResonance ? 1.08 : 1);
      const capMult = Math.min(
        1.45,
        (hasThruster ? 1.15 : 1) * (overclocked ? 1.2 : 1) * (goldenResonance ? 1.05 : 1)
      );
      const taperStart = CRUISE_TAPER_START * capMult;
      const maxCruise = MAX_CRUISE_SPEED * capMult;
      const speedAlong = this.vx * tx + this.vy * ty;
      const cruiseScale =
        speedAlong > taperStart
          ? Math.max(0, 1 - (speedAlong - taperStart) / (maxCruise - taperStart))
          : 1;
      const accel = BASE_THRUST_ACCEL * thrustMult * responseMult * cruiseScale;
      this.vx += tx * thrustMag * accel * dt;
      this.vy += ty * thrustMag * accel * dt;
      this.fuel = Math.max(0, this.fuel - 3.2 * dt);

      // Thruster exhaust (pooled -> zero GC!)
      if (Math.random() < (overclocked ? 0.92 : 0.75)) {
        const backX = -Math.cos(this.angle);
        const backY = -Math.sin(this.angle);
        this.spawnSpark(
          this.x + backX * 7,
          this.y + backY * 7,
          this.vx + backX * (overclocked ? 62 : 48) + (Math.random() - 0.5) * 16,
          this.vy + backY * (overclocked ? 62 : 48) + (Math.random() - 0.5) * 16,
          0.25 + Math.random() * 0.15,
          overclocked ? 2 : goldenResonance && Math.random() < 0.45 ? 3 : 0
        );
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
      const dMag = Math.sqrt(dvx * dvx + dvy * dvy);
      if (dMag > 0.6) {
        this.isMatchingVelocity = true;
        const matchMult = (hasThruster ? 1.35 : 1) * (goldenResonance ? 1.1 : 1);
        const decel = Math.min(dMag, (310 + dMag * 2.2) * matchMult * dt);
        this.vx += (dvx / dMag) * decel;
        this.vy += (dvy / dMag) * decel;

        // Cyan retro-RCS puff opposite acceleration vector
        if (Math.random() < 0.65) {
          const rx = -(dvx / dMag);
          const ry = -(dvy / dMag);
          this.spawnSpark(
            this.x + rx * 5,
            this.y + ry * 5,
            this.vx + rx * 38 + (Math.random() - 0.5) * 10,
            this.vy + ry * 38 + (Math.random() - 0.5) * 10,
            0.2 + Math.random() * 0.1,
            1
          );
        }
      } else {
        this.vx = refVx;
        this.vy = refVy;
        this.autoMatchActive = false;
      }
    }

    // 3. Central solar gravity blended smoothly with local planet SOI orbital centripetal acceleration
    const distSunSq = this.x * this.x + this.y * this.y;
    const distSun = Math.sqrt(distSunSq);
    const sunRadius = solar.getSunRadius(loopProgress);
    if (distSun <= sunRadius + 3) {
      return '飞船坠入恒星赫利俄斯 — 记忆紧急回溯';
    }
    let sunAx = 0;
    let sunAy = 0;
    if (distSun > 20) {
      const pull = Math.min(34, 240000 / (distSunSq + 3500)) + (distSun > 390 ? 65 : 0);
      const invSun = 1 / distSun;
      sunAx = -this.x * invSun * pull;
      sunAy = -this.y * invSun * pull;
    }

    // Resolve SOI companion target: prioritize locked planet; otherwise nearest planet within outer SOI
    let soiTarget: PlanetBody | null = lockedPlanet;
    if (!soiTarget) {
      let bestSoiD2 = Infinity;
      for (let i = 0; i < solar.planets.length; i++) {
        const p = solar.planets[i];
        const outerR = p.interactRadius * SOI_OUTER_MULT;
        const dx = this.x - p.x;
        const dy = this.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < outerR * outerR && d2 < bestSoiD2) {
          bestSoiD2 = d2;
          soiTarget = p;
        }
      }
    }

    let soiWeight = 0;
    if (soiTarget) {
      soiWeight = this.computeSoiWeight(
        this.x,
        this.y,
        this.vx,
        this.vy,
        soiTarget.x,
        soiTarget.y,
        soiTarget.vx,
        soiTarget.vy,
        soiTarget.interactRadius
      );
    }
    this.soiWeight = soiWeight;
    this.soiPlanet = soiWeight > 0 ? soiTarget : null;

    let envAx = sunAx;
    let envAy = sunAy;
    if (soiTarget && soiWeight > 0) {
      // Midpoint analytical orbital acceleration + trapezoidal position step eliminates drift on circular & elliptical orbits
      solar.orbitAcc(soiTarget, solar.orbitTime - 0.5 * dt, this.tmpOrbitAcc);
      const oneMinus = 1 - soiWeight;
      envAx = oneMinus * sunAx + soiWeight * this.tmpOrbitAcc.x;
      envAy = oneMinus * sunAy + soiWeight * this.tmpOrbitAcc.y;
    }

    // Pure Newtonian integration (NO artificial air drag!)
    const prevVx = this.vx;
    const prevVy = this.vy;
    this.vx += envAx * dt;
    this.vy += envAy * dt;
    this.x += (prevVx + this.vx) * 0.5 * dt;
    this.y += (prevVy + this.vy) * 0.5 * dt;

    // Record up to 16 orbital breadcrumb trail points in ring buffer (zero GC!)
    this.trailAccum += dt;
    if (this.trailAccum >= 0.08) {
      let shouldPush = this.trailCount === 0;
      if (!shouldPush) {
        const lastIdx = (this.trailHead + this.trailCount - 1) & TRAIL_MASK;
        const tdx = this.x - this.trailX[lastIdx];
        const tdy = this.y - this.trailY[lastIdx];
        shouldPush = tdx * tdx + tdy * tdy >= 4.84; // 2.2^2
      }
      if (shouldPush) {
        if (this.trailCount < MAX_TRAIL_POINTS) {
          const idx = (this.trailHead + this.trailCount) & TRAIL_MASK;
          this.trailX[idx] = this.x;
          this.trailY[idx] = this.y;
          this.trailCount++;
        } else {
          this.trailX[this.trailHead] = this.x;
          this.trailY[this.trailHead] = this.y;
          this.trailHead = (this.trailHead + 1) & TRAIL_MASK;
        }
        this.trailAccum = 0;
      }
    }

    // 4. Find nearest planet within orbit interaction zone (squared distance comparisons!)
    this.nearestPlanet = null;
    let bestD2 = Infinity;
    for (let i = 0; i < solar.planets.length; i++) {
      const p = solar.planets[i];
      const dx = this.x - p.x;
      const dy = this.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= p.interactRadius * p.interactRadius && d2 < bestD2) {
        bestD2 = d2;
        this.nearestPlanet = p;
      }
    }

    // Update exhaust sparks in-place with O(1) swap-remove
    for (let i = this.sparkCount - 1; i >= 0; i--) {
      this.sparkX[i] += this.sparkVx[i] * dt;
      this.sparkY[i] += this.sparkVy[i] * dt;
      this.sparkLife[i] -= dt;
      if (this.sparkLife[i] <= 0) {
        const last = --this.sparkCount;
        if (i !== last) {
          this.sparkX[i] = this.sparkX[last];
          this.sparkY[i] = this.sparkY[last];
          this.sparkVx[i] = this.sparkVx[last];
          this.sparkVy[i] = this.sparkVy[last];
          this.sparkLife[i] = this.sparkLife[last];
          this.sparkKind[i] = this.sparkKind[last];
        }
      }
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
    renderOrbitTime?: number,
    renderScale = 1,
    goldenResonance = false
  ): void {
    const offX = viewW * 0.5 - camX;
    const offY = viewH * 0.5 - camY;
    const interp = this.getInterpolated(alpha);
    const orbitT = renderOrbitTime ?? solar?.orbitTime ?? 0;

    const tLen = this.trailCount;
    if (tLen >= 2) {
      const styles = goldenResonance ? TRAIL_STYLES_GOLD : TRAIL_STYLES;
      for (let st = 0; st < styles.length; st++) {
        const [style, width, f0, f1] = styles[st];
        const s0 = Math.max(1, (tLen * f0) | 0);
        const s1 = Math.max(1, (tLen * f1) | 0);
        if (s0 >= s1) continue;
        ctx.strokeStyle = ctx.fillStyle = style;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (let i = s0; i < s1; i++) {
          const iPrev = (this.trailHead + i - 1) & TRAIL_MASK;
          const iCur = (this.trailHead + i) & TRAIL_MASK;
          ctx.moveTo(offX + this.trailX[iPrev], offY + this.trailY[iPrev]);
          ctx.lineTo(offX + this.trailX[iCur], offY + this.trailY[iCur]);
        }
        // Smoothly bridge latest breadcrumb to live interpolated ship pos for 90Hz/120Hz fluidity
        if (st === styles.length - 1) {
          const iLast = (this.trailHead + tLen - 1) & TRAIL_MASK;
          ctx.moveTo(offX + this.trailX[iLast], offY + this.trailY[iLast]);
          ctx.lineTo(offX + interp.x, offY + interp.y);
        }
        ctx.stroke();
        for (let i = s0; i < s1; i++) {
          const iCur = (this.trailHead + i) & TRAIL_MASK;
          ctx.fillRect(offX + this.trailX[iCur] - 1, offY + this.trailY[iCur] - 1, 2, 2);
        }
      }
    }

    // 2. 3.0s future intercept prediction (12 steps x 0.25s, pre-allocated buffers + throttled cache, zero setLineDash!)
    if (lockedPlanet && solar) {
      const activeManeuver = this.isThrusting || this.isMatchingVelocity;
      const minInterval = activeManeuver ? 0.016 : PREDICT_INTERVAL_SEC;
      const elapsedSincePred = Math.abs(orbitT - this.predOrbitT);
      const needRecompute =
        !this.predValid ||
        this.predTargetId !== lockedPlanet.id ||
        elapsedSincePred >= minInterval ||
        Math.abs(this.vx - this.predShipVx) > 2.0 ||
        Math.abs(this.vy - this.predShipVy) > 2.0;

      if (needRecompute) {
        this.predValid = true;
        this.predTargetId = lockedPlanet.id;
        this.predOrbitT = orbitT;
        this.predShipX = interp.x;
        this.predShipY = interp.y;
        this.predShipVx = this.vx;
        this.predShipVy = this.vy;

        let px = interp.x;
        let py = interp.y;
        let pvx = this.vx;
        let pvy = this.vy;
        let bestFound = false;
        let bestWx = 0;
        let bestWy = 0;
        let bestT = 0;
        let bestDistSq = Infinity;
        const interactRSq = lockedPlanet.interactRadius * lockedPlanet.interactRadius;
        const tmpPos = this.tmpOrbitPos;
        const tmpKin = this.tmpOrbitKin;
        const hs = PREDICT_STEP_DT * 0.5;
        this.predX[0] = px;
        this.predY[0] = py;

        for (let step = 1; step <= PREDICT_STEPS; step++) {
          for (let sub = 0; sub < 2; sub++) {
            const simT = orbitT + ((step - 1) * 2 + sub + 0.5) * hs;
            let sunAx = 0;
            let sunAy = 0;
            const dSunSq = px * px + py * py;
            if (dSunSq > 400) {
              const dSun = Math.sqrt(dSunSq);
              const invSun = 1 / dSun;
              const pull = Math.min(34, 240000 / (dSunSq + 3500)) + (dSun > 390 ? 65 : 0);
              sunAx = -px * invSun * pull;
              sunAy = -py * invSun * pull;
            }
            solar.orbitKinematics(lockedPlanet, simT, tmpKin);
            const soiW = this.computeSoiWeight(
              px,
              py,
              pvx,
              pvy,
              tmpKin.x,
              tmpKin.y,
              tmpKin.vx,
              tmpKin.vy,
              lockedPlanet.interactRadius
            );
            const oneMinus = 1 - soiW;
            const envAx = oneMinus * sunAx + soiW * tmpKin.ax;
            const envAy = oneMinus * sunAy + soiW * tmpKin.ay;
            const oldVx = pvx;
            const oldVy = pvy;
            pvx += envAx * hs;
            pvy += envAy * hs;
            px += (oldVx + pvx) * 0.5 * hs;
            py += (oldVy + pvy) * 0.5 * hs;
          }
          this.predX[step] = px;
          this.predY[step] = py;
          const t = step * PREDICT_STEP_DT;
          solar.orbitXY(lockedPlanet, orbitT + t, tmpPos);
          const dx = px - tmpPos.x;
          const dy = py - tmpPos.y;
          const distSq = dx * dx + dy * dy;
          if (distSq <= interactRSq && distSq < bestDistSq) {
            bestFound = true;
            bestWx = px;
            bestWy = py;
            bestT = t;
            bestDistSq = distSq;
          }
        }
        this.predBestFound = bestFound;
        this.predBestWx = bestWx;
        this.predBestWy = bestWy;
        this.predBestT = bestT;
      }

      // Draw smoothly anchored to live interpolated ship pos with manual dash segments (zero ctx.setLineDash!)
      const shiftX = interp.x - this.predShipX;
      const shiftY = interp.y - this.predShipY;
      ctx.strokeStyle = this.predBestFound ? 'rgba(105,244,188,0.86)' : 'rgba(126,240,255,0.58)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (let i = 0; i < PREDICT_STEPS; i++) {
        const x0 = offX + this.predX[i] + shiftX;
        const y0 = offY + this.predY[i] + shiftY;
        const x1 = offX + this.predX[i + 1] + shiftX;
        const y1 = offY + this.predY[i + 1] + shiftY;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + (x1 - x0) * 0.64, y0 + (y1 - y0) * 0.64);
      }
      ctx.stroke();

      if (this.predBestFound) {
        const bestSx = offX + this.predBestWx + shiftX;
        const bestSy = offY + this.predBestWy + shiftY;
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
          solar.drawCachedLabel(
            ctx,
            bestSx,
            bestSy - 13,
            `${lockedPlanet.landable ? '可切入着陆' : '可切入对接'} +${this.predBestT.toFixed(1)}s`,
            'bold 7.5px sans-serif',
            '#9effde',
            renderScale
          );
        }
      }
    }

    // Batched exhaust particles with sub-frame interpolation (max 2 fillStyle changes, silky 90Hz/120Hz!)
    if (this.sparkCount > 0) {
      const clampedAlpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
      const backDt = (1 - clampedAlpha) * (1 / 60);
      ctx.fillStyle = '#ffbc47';
      for (let i = 0; i < this.sparkCount; i++) {
        if (this.sparkKind[i] === 0) {
          const px = offX + this.sparkX[i] - this.sparkVx[i] * backDt;
          const py = offY + this.sparkY[i] - this.sparkVy[i] * backDt;
          ctx.fillRect(px, py, 2, 2);
        }
      }
      ctx.fillStyle = '#6ef2ff';
      for (let i = 0; i < this.sparkCount; i++) {
        if (this.sparkKind[i] === 1) {
          const px = offX + this.sparkX[i] - this.sparkVx[i] * backDt;
          const py = offY + this.sparkY[i] - this.sparkVy[i] * backDt;
          ctx.fillRect(px, py, 2, 2);
        }
      }
      ctx.fillStyle = '#dca4ff';
      for (let i = 0; i < this.sparkCount; i++) {
        if (this.sparkKind[i] === 2) {
          const px = offX + this.sparkX[i] - this.sparkVx[i] * backDt;
          const py = offY + this.sparkY[i] - this.sparkVy[i] * backDt;
          ctx.fillRect(px, py, 2.2, 2.2);
        }
      }
      if (goldenResonance) {
        ctx.fillStyle = '#ffe898';
        for (let i = 0; i < this.sparkCount; i++) {
          if (this.sparkKind[i] === 3) {
            const px = offX + this.sparkX[i] - this.sparkVx[i] * backDt;
            const py = offY + this.sparkY[i] - this.sparkVy[i] * backDt;
            ctx.fillRect(px, py, 2, 2);
          }
        }
      }
    }

    const sx = offX + interp.x;
    const sy = offY + interp.y;

    // Velocity vector line (relative to locked target if locked, otherwise heliocentric)
    const relVx = lockedPlanet ? this.vx - lockedPlanet.vx : this.vx;
    const relVy = lockedPlanet ? this.vy - lockedPlanet.vy : this.vy;
    if (relVx * relVx + relVy * relVy > 9) {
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

    // Space Overclock violet-gold plasma aura ring (zero GC)
    const overclocked = this.overclockTimer > 0;
    if (overclocked) {
      const ocUrgent = this.overclockTimer <= 4;
      if (!ocUrgent || Math.sin(orbitT * 28) > -0.2) {
        const ocR = 12.2 + Math.sin(orbitT * 14) * 1.1;
        ctx.strokeStyle = 'rgba(218, 152, 255, 0.72)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(0, 0, ocR, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Retro-RCS ring when matching velocity
    if (this.isMatchingVelocity) {
      ctx.strokeStyle = 'rgba(110, 242, 255, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Thruster flare (smoothly driven by interpolated orbitT for jitter-free 90Hz/120Hz motion)
    if (this.isThrusting) {
      const flareLen = (overclocked ? 19.5 : 14.5) + Math.sin(orbitT * 46) * 2.4;
      ctx.fillStyle = overclocked ? '#d89cff' : '#ffbc47';
      ctx.beginPath();
      ctx.moveTo(-6, overclocked ? -3.8 : -3);
      ctx.lineTo(-flareLen, 0);
      ctx.lineTo(-6, overclocked ? 3.8 : 3);
      ctx.closePath();
      ctx.fill();
      if (overclocked) {
        ctx.fillStyle = '#fff0a8';
        ctx.beginPath();
        ctx.moveTo(-6, -1.8);
        ctx.lineTo(-(flareLen * 0.68), 0);
        ctx.lineTo(-6, 1.8);
        ctx.closePath();
        ctx.fill();
      }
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
    ctx.fillStyle = goldenResonance ? '#ffd86b' : '#c8733c';
    ctx.fillRect(-4, -3, 5, 6);
    if (goldenResonance) {
      ctx.fillStyle = '#fff3b8';
      ctx.fillRect(-3, -1, 3, 2);
    }
    ctx.fillStyle = '#5ee6e6';
    ctx.fillRect(2, -2, 3, 4);
    ctx.restore();
  }
}
