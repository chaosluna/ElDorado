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

/**
 * Procedural full-screen Stellar Echo Nebula ending spectacle.
 * Shows the 4-body solar system harmonizing into a radiant golden-cyan echo nebula.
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
    const isTetrad = kind === 'tetrad';
    const cx = cw * 0.5;
    // Shift cosmic focal point slightly higher so the completion panel sits harmoniously below/around it
    const cy = ch * 0.44;
    const minDim = Math.min(cw, ch);
    const orbitScale = minDim / (isTetrad ? 620 : 560);

    // 1. Deep cosmos gradient warming softly as resonance blooms
    const bloom = Math.min(1, Math.max(0, (elapsed - 1.4) / 2.6));
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(cw, ch) * 0.72);
    bg.addColorStop(
      0,
      bloom > 0.1 ? (isTetrad ? 'rgba(54, 34, 86, 1)' : 'rgba(38, 34, 62, 1)') : '#11152b'
    );
    bg.addColorStop(0.45, '#090e22');
    bg.addColorStop(1, '#040610');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);

    // 2. Blooming Echo Nebula (triad: golden-cyan; tetrad: four-color ElDorado Halo)
    if (bloom > 0) {
      const nebR = minDim * (0.28 + bloom * (isTetrad ? 0.42 : 0.34));
      const neb1 = ctx.createRadialGradient(cx, cy, nebR * 0.05, cx, cy, nebR);
      if (isTetrad) {
        neb1.addColorStop(0, `rgba(255, 250, 232, ${(0.52 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.24, `rgba(255, 218, 126, ${(0.34 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.5, `rgba(110, 240, 255, ${(0.24 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.76, `rgba(182, 124, 255, ${(0.22 * bloom).toFixed(3)})`);
        neb1.addColorStop(1, 'rgba(20, 24, 68, 0)');
      } else {
        neb1.addColorStop(0, `rgba(255, 236, 158, ${(0.42 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.35, `rgba(110, 236, 255, ${(0.24 * bloom).toFixed(3)})`);
        neb1.addColorStop(0.68, `rgba(150, 118, 255, ${(0.14 * bloom).toFixed(3)})`);
        neb1.addColorStop(1, 'rgba(20, 30, 70, 0)');
      }
      ctx.fillStyle = neb1;
      ctx.beginPath();
      ctx.arc(cx, cy, nebR, 0, Math.PI * 2);
      ctx.fill();

      // Tetrad ElDorado Halo: glowing tilted twin-ring aureole around Helios
      if (isTetrad) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(elapsed * 0.08);
        const haloR = minDim * (0.19 + bloom * 0.14);
        ctx.strokeStyle = `rgba(255, 224, 146, ${(0.34 * bloom).toFixed(3)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, haloR * 1.35, haloR * 0.56, 0.28, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(196, 144, 255, ${(0.32 * bloom).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, haloR * 1.32, haloR * 0.54, -0.34, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Draw planetary orbital resonance ellipses (triad: inner 3 glow; tetrad: all 4 + outer debris glow!)
    ctx.save();
    for (let pi = 0; pi < solar.planets.length; pi++) {
      const p = solar.planets[pi];
      const poly = solar.orbits[pi];
      const activeRing = isTetrad || (p.id !== 'hollow' && p.id !== 'debris');
      const ringAlpha = activeRing
        ? (p.id === 'debris' ? 0.24 : 0.28) + bloom * (isTetrad ? 0.44 : 0.35)
        : p.id === 'debris'
          ? 0.07
          : 0.14;
      ctx.strokeStyle =
        p.id === 'homeworld'
          ? `rgba(105, 226, 156, ${ringAlpha.toFixed(2)})`
          : p.id === 'hourglass'
            ? `rgba(245, 180, 84, ${ringAlpha.toFixed(2)})`
            : p.id === 'comet'
              ? `rgba(110, 242, 255, ${ringAlpha.toFixed(2)})`
              : p.id === 'hollow'
                ? `rgba(198, 144, 255, ${ringAlpha.toFixed(2)})`
                : `rgba(255, 214, 148, ${ringAlpha.toFixed(2)})`;
      ctx.lineWidth = activeRing ? (isTetrad && p.id === 'hollow' ? 2 : 1.5) : 1;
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

    // 4. Expanding concentric harmonic shockwaves from Helios (3 waves for triad, 4 for tetrad)
    const waveCount = isTetrad ? 4 : 3;
    for (let k = 0; k < waveCount; k++) {
      const waveT = (elapsed * 0.36 + k / waveCount) % 1;
      const wr = waveT * minDim * (isTetrad ? 0.62 : 0.56);
      const wa = Math.sin(waveT * Math.PI) * (0.28 + bloom * 0.28);
      ctx.strokeStyle =
        k === 0
          ? `rgba(105, 226, 156, ${wa.toFixed(3)})`
          : k === 1
            ? `rgba(255, 212, 110, ${wa.toFixed(3)})`
            : k === 2
              ? `rgba(110, 242, 255, ${wa.toFixed(3)})`
              : `rgba(198, 144, 255, ${wa.toFixed(3)})`;
      ctx.lineWidth = k === 3 ? 2.4 : 2;
      ctx.beginPath();
      ctx.arc(cx, cy, wr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Planets, harmonic resonance beams & Tetrad violet-gold Gravitational Siphon Bridge
    const beamProgress = Math.min(1, elapsed / 1.8);
    const orbitDrift = elapsed * 0.25;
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

      if (p.id === 'hollow') {
        hollowX = px;
        hollowY = py;
      } else if (p.id === 'debris') {
        debrisX = px;
        debrisY = py;
      }

      const emitBeam = p.id !== 'debris' && (isTetrad || p.id !== 'hollow');
      if (emitBeam) {
        const bx = px + (cx - px) * beamProgress;
        const by = py + (cy - py) * beamProgress;
        const beamGrad = ctx.createLinearGradient(px, py, bx, by);
        const col =
          p.id === 'homeworld'
            ? '105, 226, 156'
            : p.id === 'hourglass'
              ? '255, 206, 102'
              : p.id === 'comet'
                ? '110, 242, 255'
                : '198, 142, 255';
        beamGrad.addColorStop(0, `rgba(${col}, 0.88)`);
        beamGrad.addColorStop(1, `rgba(255, 248, 210, ${(0.38 + bloom * 0.48).toFixed(2)})`);
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = (p.id === 'hollow' ? 3.2 : 2.4) + Math.sin(elapsed * 4 + a) * 0.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Planet resonance halo
        ctx.strokeStyle = `rgba(${col}, 0.78)`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(6, p.radius * orbitScale * 1.65), 0, Math.PI * 2);
        ctx.stroke();
      }

      if (p.id === 'debris') {
        if (isTetrad) {
          ctx.strokeStyle = `rgba(255, 222, 138, ${(0.45 + bloom * 0.5).toFixed(2)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(px, py, Math.max(5.5, p.radius * orbitScale * 1.45), 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#f2e2ff';
          ctx.beginPath();
          ctx.arc(px, py, Math.max(3, p.radius * orbitScale * 0.72), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = p.colorCore;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(4, p.radius * orbitScale * 0.95), 0, Math.PI * 2);
        ctx.fill();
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

    // 6. Central Helios transforming from swollen crimson Red Giant -> Radiant Golden/Violet-White Halo Star!
    const pulse = 1 + Math.sin(elapsed * 2.8) * 0.06;
    const coreR = Math.max(18, 34 * orbitScale * (1.15 - bloom * 0.18) * pulse);
    const coronaR = coreR * (2.6 + bloom * (isTetrad ? 1.8 : 1.4));
    const starGrad = ctx.createRadialGradient(cx, cy, coreR * 0.15, cx, cy, coronaR);
    if (bloom < 0.35) {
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
    ctx.beginPath();
    ctx.arc(cx, cy, coronaR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = bloom > 0.35 ? (isTetrad ? '#fffdf2' : '#fff8d6') : '#ff8c52';
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 0.62, 0, Math.PI * 2);
    ctx.fill();

    // 7. Swirling Stardust Nebula Particles (tetrad shapes twin spiral arms of the ElDorado Halo!)
    for (let i = 0; i < this.particles.length; i++) {
      const pt = this.particles[i];
      const radialWave = 1 + Math.sin(elapsed * 1.4 + pt.phase) * 0.08;
      const dist = pt.baseRadius * orbitScale * (0.45 + bloom * (isTetrad ? 0.85 : 0.75)) * radialWave;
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
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(x), Math.round(y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 8. Brief initial harmonic flash right as the resonance beams converge on Helios (t ≈ 1.45s..2.65s)
    if (elapsed >= 1.45 && elapsed <= 2.65) {
      const f = Math.sin(((elapsed - 1.45) / 1.2) * Math.PI);
      ctx.fillStyle = isTetrad
        ? `rgba(250, 238, 255, ${(f * 0.66).toFixed(3)})`
        : `rgba(255, 250, 225, ${(f * 0.58).toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
    }
  }
}
