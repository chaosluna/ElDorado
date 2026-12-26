import { SPACE_OVERCLOCK_SECONDS, UPGRADE_BIT_THERMAL, UPGRADE_BIT_THRUSTER } from '../core/types';
import { OrbitKinematicsOut, PlanetBody, SolarSystem } from './solarSystem';

export interface SpaceShipInput { thrustX: number; thrustY: number; brakeHeld: boolean; matchVelocityPressed: boolean }

const MAX_TRAIL = 16, TRAIL_MASK = 15, MAX_SPARKS = 40, PRED_STEPS = 12, PRED_DT = 0.25;
export const SOI_INNER_MULT = 1.45, SOI_OUTER_MULT = 2.6, SOI_SPEED_FULL = 22, SOI_SPEED_ZERO = 42, SOI_SYNC_THRESHOLD = 0.65;

const TRAIL_STYLES: ReadonlyArray<[string, number, number, number]> = [
  ['rgba(94,238,255,.18)', 1, 0, 0.35], ['rgba(94,238,255,.36)', 1.5, 0.35, 0.7], ['rgba(94,238,255,.56)', 2, 0.7, 1],
];
const TRAIL_STYLES_GOLD: ReadonlyArray<[string, number, number, number]> = [
  ['rgba(255,216,107,.2)', 1, 0, 0.35], ['rgba(255,226,136,.4)', 1.5, 0.35, 0.7], ['rgba(255,242,184,.62)', 2.1, 0.7, 1],
];
const SPARK_STYLES: ReadonlyArray<readonly [string, number]> = [['#ffbc47', 2], ['#6ef2ff', 2], ['#dca4ff', 2.2], ['#ffe898', 2]];

function smoothFalloff(v: number, i: number, o: number): number {
  if (v <= i) return 1; if (v >= o) return 0;
  const t = (o - v) / (o - i); return t * t * (3 - 2 * t);
}
function calcSoiWeight(sx: number, sy: number, svx: number, svy: number, bx: number, by: number, bvx: number, bvy: number, iR: number): number {
  const oR = iR * SOI_OUTER_MULT, d2 = (sx - bx) ** 2 + (sy - by) ** 2;
  if (d2 >= oR * oR) return 0;
  const rv2 = (svx - bvx) ** 2 + (svy - bvy) ** 2;
  if (rv2 >= SOI_SPEED_ZERO ** 2) return 0;
  return smoothFalloff(Math.sqrt(d2), iR * SOI_INNER_MULT, oR) * smoothFalloff(Math.sqrt(rv2), SOI_SPEED_FULL, SOI_SPEED_ZERO);
}
function calcSunAccel(x: number, y: number, out: { x: number; y: number }): number {
  const d2 = x * x + y * y, d = Math.sqrt(d2);
  if (d > 20) { const p = (Math.min(34, 240000 / (d2 + 3500)) + (d > 390 ? 65 : 0)) / d; out.x = -x * p; out.y = -y * p; }
  else { out.x = out.y = 0; }
  return d;
}

export class SpaceShip {
  public x = 0; public y = 0; public prevX = 0; public prevY = 0; public vx = 0; public vy = 0;
  public angle = -Math.PI / 2; public prevAngle = -Math.PI / 2;
  public fuel = 100; public oxygen = 100;
  public isThrusting = false; public isMatchingVelocity = false; public overclockTimer = 0;
  public nearestPlanet: PlanetBody | null = null; public soiPlanet: PlanetBody | null = null; public soiWeight = 0;

  private autoMatch = false;
  private readonly spX = new Float32Array(MAX_SPARKS); private readonly spY = new Float32Array(MAX_SPARKS);
  private readonly spVx = new Float32Array(MAX_SPARKS); private readonly spVy = new Float32Array(MAX_SPARKS);
  private readonly spLife = new Float32Array(MAX_SPARKS); private readonly spKind = new Uint8Array(MAX_SPARKS);
  private spCount = 0;

  private readonly trX = new Float32Array(MAX_TRAIL); private readonly trY = new Float32Array(MAX_TRAIL);
  private trHead = 0; private trCount = 0; private trAcc = 0;

  private readonly prX = new Float32Array(PRED_STEPS + 1); private readonly prY = new Float32Array(PRED_STEPS + 1);
  private prValid = false; private prTarget: PlanetBody['id'] | null = null; private prT = -1e9;
  private prSX = 0; private prSY = 0; private prSVx = 0; private prSVy = 0;
  private prHit = false; private prHX = 0; private prHY = 0; private prHT = 0;

  private readonly interpOut = { x: 0, y: 0, angle: 0 };
  private readonly tmpPos = { x: 0, y: 0 }; private readonly tmpAcc = { x: 0, y: 0 }; private readonly tmpSun = { x: 0, y: 0 };
  private readonly tmpKin: OrbitKinematicsOut = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };

  public clearTrail(): void { this.trHead = this.trCount = this.trAcc = this.soiWeight = 0; this.prValid = false; this.soiPlanet = null; }
  public get isOverclocked(): boolean { return this.overclockTimer > 0; }
  public activateOverclock(d = SPACE_OVERCLOCK_SECONDS): void { this.overclockTimer = Math.max(this.overclockTimer, Math.max(0, d)); }
  public clearOverclock(): void { this.overclockTimer = 0; }
  public getTrailCount(): number { return this.trCount; }

  private spawnSpark(x: number, y: number, vx: number, vy: number, life: number, kind: 0 | 1 | 2 | 3): void {
    const i = this.spCount < MAX_SPARKS ? this.spCount++ : MAX_SPARKS - 1;
    this.spX[i] = x; this.spY[i] = y; this.spVx[i] = vx; this.spVy[i] = vy; this.spLife[i] = life; this.spKind[i] = kind;
  }

  private resetAt(x: number, y: number, vx: number, vy: number, ang: number): void {
    this.x = x; this.y = y; this.vx = vx; this.vy = vy; this.angle = ang; this.syncPrev();
    this.fuel = this.oxygen = 100; this.isMatchingVelocity = this.autoMatch = this.prValid = false;
    this.overclockTimer = this.soiWeight = this.spCount = this.trHead = this.trAcc = 0;
    this.soiPlanet = null; this.trCount = 1; this.trX[0] = x; this.trY[0] = y;
  }

  public launchFrom(p: PlanetBody): void {
    const d = Math.hypot(p.x, p.y) || 1, ox = p.x / d, oy = p.y / d;
    this.resetAt(p.x + ox * (p.radius + 18), p.y + oy * (p.radius + 18), p.vx + ox * 34, p.vy + oy * 34, Math.atan2(oy, ox));
  }
  public warpToWhiteHole(p: PlanetBody): void {
    const d = Math.hypot(p.x, p.y) || 1, rx = p.x / d, ry = p.y / d, ox = -rx * 0.65 - ry * 0.76, oy = -ry * 0.65 + rx * 0.76;
    this.resetAt(p.x + ox * 88, p.y + oy * 88, p.vx + ox * 14, p.vy + oy * 14, Math.atan2(-oy, -ox));
  }

  public syncPrev(): void { this.prevX = this.x; this.prevY = this.y; this.prevAngle = this.angle; }
  public getInterpolated(alpha: number): { x: number; y: number; angle: number } {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    let da = this.angle - this.prevAngle;
    while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
    this.interpOut.x = this.prevX + (this.x - this.prevX) * t;
    this.interpOut.y = this.prevY + (this.y - this.prevY) * t;
    this.interpOut.angle = this.prevAngle + da * t;
    return this.interpOut;
  }

  public update(dt: number, input: SpaceShipInput, solar: SolarSystem, loopProgress: number, lockedPlanet: PlanetBody | null, upgradeMask = 0, golden = false): string | null {
    this.syncPrev();
    if (this.overclockTimer > 0) this.overclockTimer = Math.max(0, this.overclockTimer - dt);
    const hasTh = (upgradeMask & UPGRADE_BIT_THRUSTER) !== 0, hasTm = (upgradeMask & UPGRADE_BIT_THERMAL) !== 0, oc = this.overclockTimer > 0;
    const rawM = Math.hypot(input.thrustX, input.thrustY), mag = Math.min(1, rawM);
    this.isThrusting = this.isMatchingVelocity = false;

    if ((this.oxygen = Math.max(0, this.oxygen - 0.48 * (hasTm ? 0.75 : 1) * dt)) <= 0) return '飞船维生氧气耗尽 — 记忆回溯至篝火';

    if (mag > 0.12 && this.fuel > 0) {
      this.isThrusting = true; this.autoMatch = false;
      const tx = input.thrustX / rawM, ty = input.thrustY / rawM;
      let diff = Math.atan2(ty, tx) - this.angle;
      while (diff > Math.PI) diff -= Math.PI * 2; while (diff < -Math.PI) diff += Math.PI * 2;
      this.angle += diff * (1 - Math.exp(-20 * dt));
      const ref = lockedPlanet ?? this.nearestPlanet;
      const along = (this.vx - (ref ? ref.vx : 0)) * tx + (this.vy - (ref ? ref.vy : 0)) * ty;
      const resp = along < 0 ? 1.38 : along < 44 ? 1 + (1 - along / 44) * 0.28 : 1;
      const tMult = (hasTh ? 1.3 : 1) * (oc ? 1.35 : 1) * (golden ? 1.08 : 1);
      const capMult = Math.min(1.45, (hasTh ? 1.15 : 1) * (oc ? 1.2 : 1) * (golden ? 1.05 : 1));
      const spA = this.vx * tx + this.vy * ty, tap = 185 * capMult, maxC = 240 * capMult;
      const acc = 168 * tMult * resp * (spA > tap ? Math.max(0, 1 - (spA - tap) / (maxC - tap)) : 1);
      this.vx += tx * mag * acc * dt; this.vy += ty * mag * acc * dt;
      this.fuel = Math.max(0, this.fuel - 3.2 * dt);
      if (Math.random() < (oc ? 0.92 : 0.75)) {
        const bx = -Math.cos(this.angle), by = -Math.sin(this.angle), spd = oc ? 62 : 48;
        this.spawnSpark(this.x + bx * 7, this.y + by * 7, this.vx + bx * spd + (Math.random() - 0.5) * 16, this.vy + by * spd + (Math.random() - 0.5) * 16, 0.25 + Math.random() * 0.15, oc ? 2 : golden && Math.random() < 0.45 ? 3 : 0);
      }
    }

    if (input.matchVelocityPressed) this.autoMatch = !this.autoMatch;
    if (input.brakeHeld || this.autoMatch) {
      const ref = lockedPlanet ?? this.nearestPlanet, rvx = ref ? ref.vx : 0, rvy = ref ? ref.vy : 0;
      const dvx = rvx - this.vx, dvy = rvy - this.vy, dm = Math.hypot(dvx, dvy);
      if (dm > 0.6) {
        this.isMatchingVelocity = true;
        const dec = Math.min(dm, (310 + dm * 2.2) * (hasTh ? 1.35 : 1) * (golden ? 1.1 : 1) * dt);
        this.vx += (dvx / dm) * dec; this.vy += (dvy / dm) * dec;
        if (Math.random() < 0.65) {
          const rx = -dvx / dm, ry = -dvy / dm;
          this.spawnSpark(this.x + rx * 5, this.y + ry * 5, this.vx + rx * 38 + (Math.random() - 0.5) * 10, this.vy + ry * 38 + (Math.random() - 0.5) * 10, 0.2 + Math.random() * 0.1, 1);
        }
      } else { this.vx = rvx; this.vy = rvy; this.autoMatch = false; }
    }

    const dSun = calcSunAccel(this.x, this.y, this.tmpSun);
    if (dSun <= solar.getSunRadius(loopProgress) + 3) return '飞船坠入恒星赫利俄斯 — 记忆紧急回溯';

    let soiT = lockedPlanet;
    if (!soiT) {
      let best = Infinity;
      for (const p of solar.planets) {
        const d2 = (this.x - p.x) ** 2 + (this.y - p.y) ** 2, oR = p.interactRadius * SOI_OUTER_MULT;
        if (d2 < oR * oR && d2 < best) { best = d2; soiT = p; }
      }
    }
    const sw = soiT ? calcSoiWeight(this.x, this.y, this.vx, this.vy, soiT.x, soiT.y, soiT.vx, soiT.vy, soiT.interactRadius) : 0;
    this.soiWeight = sw; this.soiPlanet = sw > 0 ? soiT : null;
    let eax = this.tmpSun.x, eay = this.tmpSun.y;
    if (soiT && sw > 0) {
      solar.orbitAcc(soiT, solar.orbitTime - 0.5 * dt, this.tmpAcc);
      eax = (1 - sw) * eax + sw * this.tmpAcc.x; eay = (1 - sw) * eay + sw * this.tmpAcc.y;
    }
    const pvx = this.vx, pvy = this.vy;
    this.vx += eax * dt; this.vy += eay * dt;
    this.x += (pvx + this.vx) * 0.5 * dt; this.y += (pvy + this.vy) * 0.5 * dt;

    if ((this.trAcc += dt) >= 0.08) {
      const li = (this.trHead + this.trCount - 1) & TRAIL_MASK;
      if (!this.trCount || (this.x - this.trX[li]) ** 2 + (this.y - this.trY[li]) ** 2 >= 4.84) {
        if (this.trCount < MAX_TRAIL) { const i = (this.trHead + this.trCount++) & TRAIL_MASK; this.trX[i] = this.x; this.trY[i] = this.y; }
        else { this.trX[this.trHead] = this.x; this.trY[this.trHead] = this.y; this.trHead = (this.trHead + 1) & TRAIL_MASK; }
        this.trAcc = 0;
      }
    }

    this.nearestPlanet = null;
    let bd2 = Infinity;
    for (const p of solar.planets) {
      const d2 = (this.x - p.x) ** 2 + (this.y - p.y) ** 2;
      if (d2 <= p.interactRadius ** 2 && d2 < bd2) { bd2 = d2; this.nearestPlanet = p; }
    }

    for (let i = this.spCount - 1; i >= 0; i--) {
      this.spX[i] += this.spVx[i] * dt; this.spY[i] += this.spVy[i] * dt;
      if ((this.spLife[i] -= dt) <= 0) {
        const l = --this.spCount;
        if (i !== l) { this.spX[i] = this.spX[l]; this.spY[i] = this.spY[l]; this.spVx[i] = this.spVx[l]; this.spVy[i] = this.spVy[l]; this.spLife[i] = this.spLife[l]; this.spKind[i] = this.spKind[l]; }
      }
    }
    return null;
  }

  public render(ctx: CanvasRenderingContext2D, vw: number, vh: number, camX: number, camY: number, locked: PlanetBody | null, solar?: SolarSystem, alpha = 1, renderT?: number, sc = 1, golden = false): void {
    const ox = vw * 0.5 - camX, oy = vh * 0.5 - camY, ip = this.getInterpolated(alpha), oT = renderT ?? solar?.orbitTime ?? 0;

    if (this.trCount >= 2) {
      const styles = golden ? TRAIL_STYLES_GOLD : TRAIL_STYLES;
      styles.forEach(([st, lw, f0, f1], si) => {
        const s0 = Math.max(1, (this.trCount * f0) | 0), s1 = Math.max(1, (this.trCount * f1) | 0);
        if (s0 >= s1) return;
        ctx.strokeStyle = ctx.fillStyle = st; ctx.lineWidth = lw; ctx.beginPath();
        for (let i = s0; i < s1; i++) {
          const a = (this.trHead + i - 1) & TRAIL_MASK, b = (this.trHead + i) & TRAIL_MASK;
          ctx.moveTo(ox + this.trX[a], oy + this.trY[a]); ctx.lineTo(ox + this.trX[b], oy + this.trY[b]);
        }
        if (si === styles.length - 1) { const l = (this.trHead + this.trCount - 1) & TRAIL_MASK; ctx.moveTo(ox + this.trX[l], oy + this.trY[l]); ctx.lineTo(ox + ip.x, oy + ip.y); }
        ctx.stroke();
        for (let i = s0; i < s1; i++) { const b = (this.trHead + i) & TRAIL_MASK; ctx.fillRect(ox + this.trX[b] - 1, oy + this.trY[b] - 1, 2, 2); }
      });
    }

    if (locked && solar) {
      const minI = this.isThrusting || this.isMatchingVelocity ? 0.016 : 0.05;
      if (!this.prValid || this.prTarget !== locked.id || Math.abs(oT - this.prT) >= minI || Math.abs(this.vx - this.prSVx) > 2 || Math.abs(this.vy - this.prSVy) > 2) {
        this.prValid = true; this.prTarget = locked.id; this.prT = oT;
        this.prSX = ip.x; this.prSY = ip.y; this.prSVx = this.vx; this.prSVy = this.vy;
        let px = ip.x, py = ip.y, pvx = this.vx, pvy = this.vy, hit = false, hx = 0, hy = 0, ht = 0, bd2 = Infinity;
        const iR2 = locked.interactRadius ** 2, hs = PRED_DT * 0.5;
        this.prX[0] = px; this.prY[0] = py;
        for (let s = 1; s <= PRED_STEPS; s++) {
          for (let sub = 0; sub < 2; sub++) {
            calcSunAccel(px, py, this.tmpSun);
            solar.orbitKinematics(locked, oT + ((s - 1) * 2 + sub + 0.5) * hs, this.tmpKin);
            const sw = calcSoiWeight(px, py, pvx, pvy, this.tmpKin.x, this.tmpKin.y, this.tmpKin.vx, this.tmpKin.vy, locked.interactRadius);
            const eax = (1 - sw) * this.tmpSun.x + sw * this.tmpKin.ax, eay = (1 - sw) * this.tmpSun.y + sw * this.tmpKin.ay;
            const ovx = pvx, ovy = pvy; pvx += eax * hs; pvy += eay * hs; px += (ovx + pvx) * 0.5 * hs; py += (ovy + pvy) * 0.5 * hs;
          }
          this.prX[s] = px; this.prY[s] = py;
          const t = s * PRED_DT; solar.orbitXY(locked, oT + t, this.tmpPos);
          const d2 = (px - this.tmpPos.x) ** 2 + (py - this.tmpPos.y) ** 2;
          if (d2 <= iR2 && d2 < bd2) { hit = true; hx = px; hy = py; ht = t; bd2 = d2; }
        }
        this.prHit = hit; this.prHX = hx; this.prHY = hy; this.prHT = ht;
      }
      const shX = ip.x - this.prSX, shY = ip.y - this.prSY;
      ctx.strokeStyle = this.prHit ? 'rgba(105,244,188,.86)' : 'rgba(126,240,255,.58)'; ctx.lineWidth = 1.3; ctx.beginPath();
      for (let i = 0; i < PRED_STEPS; i++) {
        const x0 = ox + this.prX[i] + shX, y0 = oy + this.prY[i] + shY;
        ctx.moveTo(x0, y0); ctx.lineTo(x0 + (this.prX[i + 1] - this.prX[i]) * 0.64, y0 + (this.prY[i + 1] - this.prY[i]) * 0.64);
      }
      ctx.stroke();
      if (this.prHit) {
        const bx = ox + this.prHX + shX, by = oy + this.prHY + shY;
        ctx.strokeStyle = '#5ef7c2'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.arc(bx, by, 8.5 * (1 + Math.sin(oT * 8) * 0.14), 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#9effde'; ctx.beginPath(); ctx.arc(bx, by, 2, 0, Math.PI * 2); ctx.fill();
        if (bx >= 34 && bx <= vw - 34 && by >= 24 && by <= vh - 20) {
          solar.drawCachedLabel(ctx, bx, by - 13, `${locked.landable ? '可切入着陆' : '可切入对接'} +${this.prHT.toFixed(1)}s`, 'bold 7.5px sans-serif', '#9effde', sc);
        }
      }
    }

    if (this.spCount > 0) {
      const bdt = (1 - Math.max(0, Math.min(1, alpha))) / 60;
      for (let k = 0; k < (golden ? 4 : 3); k++) {
        const [col, sz] = SPARK_STYLES[k]; ctx.fillStyle = col;
        for (let i = 0; i < this.spCount; i++) if (this.spKind[i] === k) ctx.fillRect(ox + this.spX[i] - this.spVx[i] * bdt, oy + this.spY[i] - this.spVy[i] * bdt, sz, sz);
      }
    }

    const sx = ox + ip.x, sy = oy + ip.y, rvx = locked ? this.vx - locked.vx : this.vx, rvy = locked ? this.vy - locked.vy : this.vy;
    if (rvx * rvx + rvy * rvy > 9) {
      ctx.strokeStyle = locked ? 'rgba(255,214,110,.55)' : 'rgba(94,230,230,.45)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + rvx * 0.35, sy + rvy * 0.35); ctx.stroke();
    }

    ctx.save(); ctx.translate(sx, sy); ctx.rotate(ip.angle);
    const oc = this.overclockTimer > 0;
    if (oc && (this.overclockTimer > 4 || Math.sin(oT * 28) > -0.2)) {
      ctx.strokeStyle = 'rgba(218,152,255,.72)'; ctx.lineWidth = 1.25; ctx.beginPath(); ctx.arc(0, 0, 12.2 + Math.sin(oT * 14) * 1.1, 0, Math.PI * 2); ctx.stroke();
    }
    if (this.isMatchingVelocity) { ctx.strokeStyle = 'rgba(110,242,255,.72)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke(); }
    if (this.isThrusting) {
      const fl = (oc ? 19.5 : 14.5) + Math.sin(oT * 46) * 2.4;
      ctx.fillStyle = oc ? '#d89cff' : '#ffbc47';
      ctx.beginPath(); ctx.moveTo(-6, oc ? -3.8 : -3); ctx.lineTo(-fl, 0); ctx.lineTo(-6, oc ? 3.8 : 3); ctx.closePath(); ctx.fill();
      if (oc) { ctx.fillStyle = '#fff0a8'; ctx.beginPath(); ctx.moveTo(-6, -1.8); ctx.lineTo(-fl * 0.68, 0); ctx.lineTo(-6, 1.8); ctx.closePath(); ctx.fill(); }
    }
    ctx.fillStyle = '#dde7f2'; ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-4, 0); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = golden ? '#ffd86b' : '#c8733c'; ctx.fillRect(-4, -3, 5, 6);
    if (golden) { ctx.fillStyle = '#fff3b8'; ctx.fillRect(-3, -1, 3, 2); }
    ctx.fillStyle = '#5ee6e6'; ctx.fillRect(2, -2, 3, 4);
    ctx.restore();
  }
}
