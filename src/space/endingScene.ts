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
    elapsed: number
  ): void {
    const cx = cw * 0.5;
    // Shift cosmic focal point slightly higher so the completion panel sits harmoniously below/around it
    const cy = ch * 0.44;
    const minDim = Math.min(cw, ch);
    const orbitScale = minDim / 560;

    // 1. Deep cosmos gradient warming softly as resonance blooms
    const bloom = Math.min(1, Math.max(0, (elapsed - 1.4) / 2.6));
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(cw, ch) * 0.72);
    bg.addColorStop(0, bloom > 0.1 ? `rgba(38, 34, 62, 1)` : '#11152b');
    bg.addColorStop(0.45, '#090e22');
    bg.addColorStop(1, '#040610');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);

    // 2. Blooming golden-cyan Echo Nebula clouds behind solar system
    if (bloom > 0) {
      const nebR = minDim * (0.28 + bloom * 0.34);
      const neb1 = ctx.createRadialGradient(cx, cy, nebR * 0.05, cx, cy, nebR);
      neb1.addColorStop(0, `rgba(255, 236, 158, ${(0.42 * bloom).toFixed(3)})`);
      neb1.addColorStop(0.35, `rgba(110, 236, 255, ${(0.24 * bloom).toFixed(3)})`);
      neb1.addColorStop(0.68, `rgba(150, 118, 255, ${(0.14 * bloom).toFixed(3)})`);
      neb1.addColorStop(1, 'rgba(20, 30, 70, 0)');
      ctx.fillStyle = neb1;
      ctx.beginPath();
      ctx.arc(cx, cy, nebR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Draw 4 planetary orbital resonance ellipses
    ctx.save();
    for (const p of solar.planets) {
      const isTriad = p.id !== 'hollow';
      const ringAlpha = isTriad ? 0.28 + bloom * 0.35 : 0.14;
      ctx.strokeStyle =
        p.id === 'homeworld'
          ? `rgba(105, 226, 156, ${ringAlpha.toFixed(2)})`
          : p.id === 'hourglass'
            ? `rgba(245, 180, 84, ${ringAlpha.toFixed(2)})`
            : p.id === 'comet'
              ? `rgba(110, 242, 255, ${ringAlpha.toFixed(2)})`
              : `rgba(180, 140, 255, ${ringAlpha.toFixed(2)})`;
      ctx.lineWidth = isTriad ? 1.5 : 1;
      ctx.beginPath();
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const ex = Math.cos(a) * p.orbitRx * orbitScale;
        const ey = Math.sin(a) * p.orbitRy * orbitScale;
        const wx = ex * ct - ey * st;
        const wy = ex * st + ey * ct;
        if (i === 0) ctx.moveTo(cx + wx, cy + wy);
        else ctx.lineTo(cx + wx, cy + wy);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 4. Expanding concentric golden-cyan resonance shockwaves from Helios
    for (let k = 0; k < 3; k++) {
      const waveT = ((elapsed * 0.36 + k * 0.33) % 1);
      const wr = waveT * minDim * 0.56;
      const wa = Math.sin(waveT * Math.PI) * (0.28 + bloom * 0.25);
      ctx.strokeStyle =
        k === 0
          ? `rgba(105, 226, 156, ${wa.toFixed(3)})`
          : k === 1
            ? `rgba(255, 212, 110, ${wa.toFixed(3)})`
            : `rgba(110, 242, 255, ${wa.toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, wr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Planets & converging harmonic resonance beams (Homeworld ▲, Hourglass ◆, Ice Comet ✦ -> Helios)
    const beamProgress = Math.min(1, elapsed / 1.8);
    const orbitDrift = elapsed * 0.25;
    for (const p of solar.planets) {
      const a = p.angle + p.angularSpeed * orbitDrift;
      const ex = Math.cos(a) * p.orbitRx * orbitScale;
      const ey = Math.sin(a) * p.orbitRy * orbitScale;
      const ct = Math.cos(p.orbitTilt);
      const st = Math.sin(p.orbitTilt);
      const px = cx + (ex * ct - ey * st);
      const py = cy + (ex * st + ey * ct);

      // Harmonic beam from the 3 tuned planets into Helios
      if (p.id !== 'hollow') {
        const bx = px + (cx - px) * beamProgress;
        const by = py + (cy - py) * beamProgress;
        const beamGrad = ctx.createLinearGradient(px, py, bx, by);
        const col =
          p.id === 'homeworld'
            ? '105, 226, 156'
            : p.id === 'hourglass'
              ? '255, 206, 102'
              : '110, 242, 255';
        beamGrad.addColorStop(0, `rgba(${col}, 0.85)`);
        beamGrad.addColorStop(1, `rgba(255, 248, 210, ${(0.35 + bloom * 0.45).toFixed(2)})`);
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = 2.4 + Math.sin(elapsed * 4 + a) * 0.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Planet resonance halo
        ctx.strokeStyle = `rgba(${col}, 0.72)`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(6, p.radius * orbitScale * 1.65), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Planet body
      ctx.fillStyle = p.colorCore;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(4, p.radius * orbitScale * 0.95), 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Central Helios transforming from swollen crimson Red Giant -> Radiant Golden Echo Star!
    const pulse = 1 + Math.sin(elapsed * 2.8) * 0.06;
    const coreR = Math.max(18, 34 * orbitScale * (1.15 - bloom * 0.18) * pulse);
    const coronaR = coreR * (2.6 + bloom * 1.4);
    const starGrad = ctx.createRadialGradient(cx, cy, coreR * 0.15, cx, cy, coronaR);
    if (bloom < 0.35) {
      starGrad.addColorStop(0, 'rgba(255, 198, 130, 1)');
      starGrad.addColorStop(0.45, 'rgba(255, 96, 62, 0.75)');
      starGrad.addColorStop(1, 'rgba(180, 30, 40, 0)');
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

    ctx.fillStyle = bloom > 0.35 ? '#fff8d6' : '#ff8c52';
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 0.62, 0, Math.PI * 2);
    ctx.fill();

    // 7. Swirling Stardust Nebula Particles (pixel-crisp rects for aesthetic consistency)
    for (const pt of this.particles) {
      const ang = pt.angle + elapsed * pt.speed;
      const radialWave = 1 + Math.sin(elapsed * 1.4 + pt.phase) * 0.08;
      const dist = pt.baseRadius * orbitScale * (0.45 + bloom * 0.75) * radialWave;
      const x = cx + Math.cos(ang) * dist * 1.18;
      const y = cy + Math.sin(ang) * dist * 0.86;
      const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 3.2 + pt.phase);
      ctx.globalAlpha = twinkle * (0.35 + bloom * 0.65);
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(x), Math.round(y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 8. Brief initial harmonic white-gold flash right as the 3 beams touch Helios (t ≈ 1.6s..2.5s)
    if (elapsed >= 1.45 && elapsed <= 2.65) {
      const f = Math.sin(((elapsed - 1.45) / 1.2) * Math.PI);
      ctx.fillStyle = `rgba(255, 250, 225, ${(f * 0.58).toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
    }
  }
}
