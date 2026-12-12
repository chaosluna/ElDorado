import { EndingKind } from '../core/types';
import { SolarSystem } from './solarSystem';

interface NebulaParticle {
  angle: number;
  baseRadius: number;
  speed: number;
  size: number;
  color: string;
  phase: number;
}

const CORE_STREAMS: readonly (readonly [string, number])[] = [
  ['110,244,255', -1],
  ['255,212,102', 0],
  ['204,150,255', 1],
];
const EMBER_COLORS = ['#ff9c42', '#ffd066', '#ff7638', '#ffe8a4'] as const;
const PLANET_RGB: Record<string, string> = {
  homeworld: '105,226,156',
  hourglass: '245,180,84',
  comet: '110,242,255',
  hollow: '198,144,255',
  debris: '255,214,148',
};
const WAVE_RGB = ['105,226,156', '255,212,110', '110,242,255', '198,144,255'] as const;

function drawArc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill = false): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) ctx.fill();
  else ctx.stroke();
}

/**
 * Procedural full-screen Stellar Echo Nebula ending spectacle.
 * Supports triad (golden-cyan nebula), tetrad (violet-gold halo), and true (3-core stream -> 0.4s whiteout -> blue-white newborn star + campfire embers).
 */
export class EndingScene {
  private readonly particles: NebulaParticle[];

  constructor() {
    this.particles = this.createParticles(190);
  }

  private createParticles(count: number): NebulaParticle[] {
    const out: NebulaParticle[] = [];
    const palette = ['#ffe894', '#ffd066', '#7efcff', '#98f5c8', '#c6a8ff', '#ffffff'];
    let s = 9001;
    const rnd = () => {
      s = (s * 48271) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      out.push({
        angle: rnd() * Math.PI * 2,
        baseRadius: 18 + Math.pow(rnd(), 0.72) * 260,
        speed: (0.08 + rnd() * 0.24) * (rnd() > 0.2 ? 1 : -1),
        size: rnd() > 0.78 ? 2.6 : rnd() > 0.35 ? 1.8 : 1.2,
        color: palette[Math.floor(rnd() * palette.length)],
        phase: rnd() * Math.PI * 2,
      });
    }
    return out;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    solar: SolarSystem,
    elapsed: number,
    kind: EndingKind = 'triad'
  ): void {
    const isTrue = kind === 'true';
    const isTetrad = kind === 'tetrad';
    const isFour = kind !== 'triad';
    const cx = cw * 0.5;
    // Shift cosmic focal point slightly higher so the completion panel sits harmoniously below/around it
    const cy = ch * 0.44;
    const minDim = Math.min(cw, ch);
    const orbitScale = minDim / (isFour ? 620 : 560);

    // 1. Deep cosmos gradient warming softly as resonance blooms
    const bloom = isTrue
      ? Math.min(1, Math.max(0, (elapsed - 1.85) / 1.8))
      : Math.min(1, Math.max(0, (elapsed - 1.4) / 2.6));
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(cw, ch) * 0.72);
    bg.addColorStop(
      0,
      bloom > 0.1
        ? isTrue
          ? 'rgba(22, 52, 92, 1)'
          : isTetrad
            ? 'rgba(54, 34, 86, 1)'
            : 'rgba(38, 34, 62, 1)'
        : '#11152b'
    );
    bg.addColorStop(0.45, isTrue && bloom > 0.1 ? '#09142b' : '#090e22');
    bg.addColorStop(1, '#040610');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);

    // Warm Hearthstone campfire horizon glow along bottom edge in True Ending
    if (isTrue && bloom > 0.05) {
      const campGlow = ctx.createLinearGradient(0, ch * 0.62, 0, ch);
      campGlow.addColorStop(0, 'rgba(255,148,58,0)');
      campGlow.addColorStop(1, `rgba(255,148,58,${(0.24 * bloom).toFixed(3)})`);
      ctx.fillStyle = campGlow;
      ctx.fillRect(0, ch * 0.62, cw, ch * 0.38);
    }

    // 2. Blooming Echo Nebula
    if (bloom > 0) {
      const nebR = minDim * (0.28 + bloom * (isFour ? 0.42 : 0.34));
      const neb1 = ctx.createRadialGradient(cx, cy, nebR * 0.05, cx, cy, nebR);
      if (isTrue) {
        neb1.addColorStop(0, `rgba(242,252,255,${(0.56 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.32, `rgba(134,224,255,${(0.34 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.68, `rgba(96,174,255,${(0.18 * bloom).toFixed(3)})`);
        neb1.addColorStop(1, 'rgba(14,34,72,0)');
      } else if (isTetrad) {
        neb1.addColorStop(0, `rgba(255,250,232,${(0.52 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.28, `rgba(255,218,126,${(0.34 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.56, `rgba(110,240,255,${(0.24 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.78, `rgba(182,124,255,${(0.22 * bloom).toFixed(3)})`);
        neb1.addColorStop(1, 'rgba(20,24,68,0)');
      } else {
        neb1.addColorStop(0, `rgba(255,236,158,${(0.42 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.35, `rgba(110,236,255,${(0.24 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.68, `rgba(150,118,255,${(0.14 * bloom).toFixed(3)})`);
        neb1.addColorStop(1, 'rgba(20,30,70,0)');
      }
      ctx.fillStyle = neb1;
      drawArc(ctx, cx, cy, nebR, true);

      if (isTetrad) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(elapsed * 0.08);
        const haloR = minDim * (0.19 + bloom * 0.14);
        ctx.strokeStyle = `rgba(255,224,146,${(0.34 * bloom).toFixed(3)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, haloR * 1.35, haloR * 0.56, 0.28, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(196,144,255,${(0.32 * bloom).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, haloR * 1.32, haloR * 0.54, -0.34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (isTrue) {
        const len = minDim * (0.18 + bloom * 0.16);
        const a = (0.58 * bloom).toFixed(3);
        const hg = ctx.createLinearGradient(cx - len, cy, cx + len, cy);
        hg.addColorStop(0, 'rgba(180,238,255,0)');
        hg.addColorStop(0.5, `rgba(240,252,255,${a})`);
        hg.addColorStop(1, 'rgba(180,238,255,0)');
        ctx.fillStyle = hg;
        ctx.fillRect(cx - len, cy - 1.5, len * 2, 3);
        const vg = ctx.createLinearGradient(cx, cy - len, cx, cy + len);
        vg.addColorStop(0, 'rgba(180,238,255,0)');
        vg.addColorStop(0.5, `rgba(240,252,255,${a})`);
        vg.addColorStop(1, 'rgba(180,238,255,0)');
        ctx.fillStyle = vg;
        ctx.fillRect(cx - 1.5, cy - len, 3, len * 2);
      }
    }

    // 3. Draw planetary orbital resonance ellipses (triad: inner 3 glow; tetrad/true: all 4 + outer debris glow!)
    ctx.save();
    for (let pi = 0; pi < solar.planets.length; pi++) {
      const p = solar.planets[pi];
      const poly = solar.orbits[pi];
      const activeRing = isFour || (p.id !== 'hollow' && p.id !== 'debris');
      const ringAlpha = activeRing
        ? (p.id === 'debris' ? 0.24 : 0.28) + bloom * (isFour ? 0.44 : 0.35)
        : p.id === 'debris'
          ? 0.07
          : 0.14;
      ctx.strokeStyle = `rgba(${PLANET_RGB[p.id] ?? PLANET_RGB.debris},${ringAlpha.toFixed(2)})`;
      ctx.lineWidth = activeRing ? (isFour && p.id === 'hollow' ? 2 : 1.5) : 1;
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) {
        const x = cx + poly[i] * orbitScale;
        const y = cy + poly[i + 1] * orbitScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 4. Expanding concentric harmonic shockwaves from Helios (3 waves for triad, 4 for tetrad/true)
    const waveCount = isFour ? 4 : 3;
    for (let k = 0; k < waveCount; k++) {
      const waveT = (elapsed * 0.36 + k / waveCount) % 1;
      const wr = waveT * minDim * (isFour ? 0.62 : 0.56);
      const wa = Math.sin(waveT * Math.PI) * (0.28 + bloom * 0.28);
      ctx.strokeStyle = isTrue && bloom > 0.1
        ? `rgba(${k & 1 ? '255,216,146' : '176,240,255'},${(wa * (k & 1 ? 0.85 : 1)).toFixed(3)})`
        : `rgba(${WAVE_RGB[k]},${wa.toFixed(3)})`;
      ctx.lineWidth = k === 3 ? 2.4 : 2;
      drawArc(ctx, cx, cy, wr);
    }

    // 5. Planets, harmonic resonance beams, Tetrad siphon bridge & True Ending 3-core convergence streams
    const beamProgress = Math.min(1, elapsed / 1.8);
    const orbitDrift = elapsed * 0.25;
    let cometX = cx;
    let cometY = cy;
    let hollowX = 0;
    let hollowY = 0;
    let debrisX = 0;
    let debrisY = 0;

    for (const p of solar.planets) {
      const a = p.angle + p.angularSpeed * orbitDrift;
      const ex = Math.cos(a) * p.orbitRx * orbitScale;
      const ey = Math.sin(a) * p.orbitRy * orbitScale;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      const px = cx + (ex * ct - ey * st);
      const py = cy + (ex * st + ey * ct);

      if (p.id === 'comet') {
        cometX = px;
        cometY = py;
      } else if (p.id === 'hollow') {
        hollowX = px;
        hollowY = py;
      } else if (p.id === 'debris') {
        debrisX = px;
        debrisY = py;
      }

      const emitBeam = p.id !== 'debris' && (isFour || p.id !== 'hollow') && (!isTrue || elapsed < 2.2);
      if (emitBeam) {
        const bx = px + (cx - px) * beamProgress;
        const by = py + (cy - py) * beamProgress;
        const beamGrad = ctx.createLinearGradient(px, py, bx, by);
        const col = PLANET_RGB[p.id] ?? PLANET_RGB.hollow;
        beamGrad.addColorStop(0, `rgba(${col},0.88)`);
        beamGrad.addColorStop(1, `rgba(255,248,210,${(0.38 + bloom * 0.48).toFixed(2)})`);
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = (p.id === 'hollow' ? 3.2 : 2.4) + Math.sin(elapsed * 4 + a) * 0.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Planet resonance halo
        ctx.strokeStyle = `rgba(${col},0.78)`;
        ctx.lineWidth = 1.6;
        drawArc(ctx, px, py, Math.max(6, p.radius * orbitScale * 1.65));
      }

      if (p.id === 'debris') {
        if (isFour) {
          ctx.strokeStyle = `rgba(255,222,138,${(0.45 + bloom * 0.5).toFixed(2)})`;
          ctx.lineWidth = 1.6;
          drawArc(ctx, px, py, Math.max(5.5, p.radius * orbitScale * 1.45));
          ctx.fillStyle = '#f2e2ff';
          drawArc(ctx, px, py, Math.max(3, p.radius * orbitScale * 0.72), true);
        }
      } else {
        ctx.fillStyle = p.colorCore;
        drawArc(ctx, px, py, Math.max(4, p.radius * orbitScale * 0.95), true);
      }
    }

    // True Ending exclusive: Cyan / Gold / Violet 3 physical core streams converging from Ice Comet -> Helios
    if (isTrue && elapsed < 2.1) {
      const sp = Math.min(1, elapsed / 1.62);
      const dx = cx - cometX;
      const dy = cy - cometY;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist;
      const ny = dx / dist;
      const midX = (cometX + cx) * 0.5;
      const midY = (cometY + cy) * 0.5;
      for (let i = 0; i < CORE_STREAMS.length; i++) {
        const [col, side] = CORE_STREAMS[i];
        const bend = side * Math.min(46, dist * 0.32);
        const ctrlX = midX + nx * bend;
        const ctrlY = midY + ny * bend;
        ctx.strokeStyle = `rgba(${col},${(0.88 - sp * 0.25).toFixed(3)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        let tipX = cometX;
        let tipY = cometY;
        for (let s = 0; s <= 14; s++) {
          const u = (s / 14) * sp;
          const inv = 1 - u;
          tipX = inv * inv * cometX + 2 * inv * u * ctrlX + u * u * cx;
          tipY = inv * inv * cometY + 2 * inv * u * ctrlY + u * u * cy;
          if (s === 0) ctx.moveTo(tipX, tipY);
          else ctx.lineTo(tipX, tipY);
        }
        ctx.stroke();

        ctx.fillStyle = `rgba(${col},0.96)`;
        drawArc(ctx, tipX, tipY, 4.4, true);
        ctx.fillStyle = '#ffffff';
        drawArc(ctx, tipX, tipY, 2.1, true);
      }
    }

    // Tetrad exclusive: Violet-Gold Gravitational Siphon Bridge (Helios <-> Hollow -> Outer White-Hole Debris)
    if (isTetrad && beamProgress > 0.2) {
      const bridgeAlpha = Math.min(1, (beamProgress - 0.2) / 0.8) * (0.45 + bloom * 0.55);
      const dx = hollowX - cx;
      const dy = hollowY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist;
      const ny = dx / dist;

      // Twin braided violet & gold siphon filaments between Helios and The Hollow
      for (let strand = 0; strand < 2; strand++) {
        ctx.strokeStyle =
          strand === 0
            ? `rgba(202, 142, 255, ${(bridgeAlpha * 0.85).toFixed(3)})`
            : `rgba(255, 224, 132, ${(bridgeAlpha * 0.82).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        const sign = strand === 0 ? 1 : -1;
        for (let s = 0; s <= 18; s++) {
          const u = s / 18;
          const wave = Math.sin(u * Math.PI) * Math.sin(u * 10 - elapsed * 6 + strand * Math.PI) * 9 * sign;
          const sx = cx + dx * u + nx * wave;
          const sy = cy + dy * u + ny * wave;
          if (s === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }

      // Outer white-hole equilibrium echo stream from Helios out to White-Hole Debris
      const dGrad = ctx.createLinearGradient(cx, cy, debrisX, debrisY);
      dGrad.addColorStop(0, `rgba(255, 232, 162, ${(bridgeAlpha * 0.55).toFixed(3)})`);
      dGrad.addColorStop(0.55, `rgba(196, 136, 255, ${(bridgeAlpha * 0.5).toFixed(3)})`);
      dGrad.addColorStop(1, `rgba(255, 250, 232, ${(bridgeAlpha * 0.82).toFixed(3)})`);
      ctx.strokeStyle = dGrad;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(debrisX, debrisY);
      ctx.stroke();
    }

    // 6. Central Helios transforming from swollen crimson Red Giant -> Newborn Blue-White Star (true) / Golden-Violet Halo (tetrad) / Echo Star (triad)
    const pulse = 1 + Math.sin(elapsed * 2.8) * 0.06;
    const coreR = Math.max(18, 34 * orbitScale * (1.15 - bloom * 0.22) * pulse);
    const coronaR = coreR * (2.6 + bloom * (isFour ? 1.85 : 1.4));
    const starGrad = ctx.createRadialGradient(cx, cy, coreR * 0.15, cx, cy, coronaR);
    if (isTrue && bloom >= 0.05) {
      starGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      starGrad.addColorStop(0.24, 'rgba(206, 246, 255, 0.96)');
      starGrad.addColorStop(0.52, 'rgba(104, 206, 255, 0.54)');
      starGrad.addColorStop(0.8, 'rgba(128, 178, 255, 0.24)');
      starGrad.addColorStop(1, 'rgba(40, 96, 190, 0)');
    } else if (bloom < 0.35) {
      starGrad.addColorStop(0, 'rgba(255, 198, 130, 1)');
      starGrad.addColorStop(0.45, 'rgba(255, 96, 62, 0.75)');
      starGrad.addColorStop(1, 'rgba(180, 30, 40, 0)');
    } else if (isTetrad) {
      starGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      starGrad.addColorStop(0.24, 'rgba(255, 234, 152, 0.95)');
      starGrad.addColorStop(0.52, 'rgba(124, 244, 255, 0.52)');
      starGrad.addColorStop(0.78, 'rgba(196, 136, 255, 0.34)');
      starGrad.addColorStop(1, 'rgba(90, 60, 190, 0)');
    } else {
      starGrad.addColorStop(0, 'rgba(255, 255, 242, 1)');
      starGrad.addColorStop(0.28, 'rgba(255, 224, 128, 0.92)');
      starGrad.addColorStop(0.62, 'rgba(110, 240, 255, 0.42)');
      starGrad.addColorStop(1, 'rgba(80, 130, 255, 0)');
    }
    ctx.fillStyle = starGrad;
    drawArc(ctx, cx, cy, coronaR, true);

    ctx.fillStyle =
      isTrue && bloom >= 0.05
        ? '#f4fcff'
        : bloom > 0.35
          ? isTetrad
            ? '#fffdf2'
            : '#fff8d6'
          : '#ff8c52';
    drawArc(ctx, cx, cy, coreR * 0.62, true);

    // 7. Reused Particle Pool (0 allocations): stardust nebula + True Ending warm Hearthstone campfire embers
    for (let i = 0; i < this.particles.length; i++) {
      const pt = this.particles[i];
      if (isTrue && bloom > 0.05 && i >= 130) {
        const riseBand = ch * 0.44;
        const speedY = 22 + Math.abs(pt.speed) * 95;
        const rawY = (elapsed * speedY + pt.baseRadius * 2.3) % riseBand;
        const life = rawY / riseBand;
        const ex = (((pt.angle / (Math.PI * 2)) * cw + Math.sin(elapsed * 1.9 + pt.phase) * 18) % cw + cw) % cw;
        const ey = ch - rawY;
        const fade = Math.sin(life * Math.PI);
        ctx.globalAlpha = fade * bloom * 0.92;
        ctx.fillStyle = EMBER_COLORS[i & 3];
        ctx.fillRect(Math.round(ex), Math.round(ey), pt.size + 0.6, pt.size + 0.6);
        continue;
      }
      const radialWave = 1 + Math.sin(elapsed * 1.4 + pt.phase) * 0.08;
      const dist = pt.baseRadius * orbitScale * (0.45 + bloom * (isFour ? 0.85 : 0.75)) * radialWave;
      let ang = pt.angle + elapsed * pt.speed;
      if (isTetrad && bloom > 0.05) {
        const armBase = (i & 1) * Math.PI + elapsed * 0.22 + (pt.baseRadius / 90);
        const scatter = (pt.phase - Math.PI) * 0.22;
        const targetAng = armBase + scatter;
        ang = ang + (targetAng - ang) * (bloom * 0.72);
      }
      const x = cx + Math.cos(ang) * dist * 1.18;
      const y = cy + Math.sin(ang) * dist * 0.86;
      const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 3.2 + pt.phase);
      ctx.globalAlpha = twinkle * (0.35 + bloom * 0.65);
      ctx.fillStyle = isTrue && bloom > 0.1 && (i & 1) === 0 ? '#d8f6ff' : pt.color;
      ctx.fillRect(Math.round(x), Math.round(y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 8. Pure white breath-hold (0.4s exact hold 1.65s..2.05s for true) or brief harmonic flash (triad/tetrad)
    if (isTrue) {
      let wf = 0;
      if (elapsed >= 1.5 && elapsed < 1.65) {
        wf = (elapsed - 1.5) / 0.15;
      } else if (elapsed >= 1.65 && elapsed <= 2.05) {
        wf = 1;
      } else if (elapsed > 2.05 && elapsed <= 2.65) {
        const out = (elapsed - 2.05) / 0.6;
        wf = 1 - out * out * (3 - 2 * out);
      }
      if (wf > 0.002) {
        ctx.fillStyle = `rgba(255, 255, 255, ${wf.toFixed(3)})`;
        ctx.fillRect(0, 0, cw, ch);
      }
    } else if (elapsed >= 1.45 && elapsed <= 2.65) {
      const f = Math.sin(((elapsed - 1.45) / 1.2) * Math.PI);
      ctx.fillStyle = isTetrad
        ? `rgba(250, 238, 255, ${(f * 0.66).toFixed(3)})`
        : `rgba(255, 250, 225, ${(f * 0.58).toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
    }
  }
}
