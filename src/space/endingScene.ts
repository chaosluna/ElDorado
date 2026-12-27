import { assets } from '../assets/assetManager';
import { EndingKind } from '../core/types';
import { SolarSystem } from './solarSystem';

interface NebulaParticle { angle: number; baseRadius: number; speed: number; size: number; color: string; phase: number }

const CORE_STREAMS: readonly (readonly [string, number])[] = [['110,244,255', -1], ['255,212,102', 0], ['204,150,255', 1]];
const EMBER_COLORS = ['#ff9c42', '#ffd066', '#ff7638', '#ffe8a4'] as const;
const PLANET_RGB: Record<string, string> = {
  homeworld: '105,226,156', hourglass: '245,180,84', comet: '110,242,255', hollow: '198,144,255', debris: '255,214,148',
};
const WAVE_RGB = ['105,226,156', '255,212,110', '110,242,255', '198,144,255'] as const;

function drawArc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill = false): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) ctx.fill();
  else ctx.stroke();
}

function addStops(g: CanvasGradient, stops: readonly (readonly [number, string])[]): CanvasGradient {
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
  return g;
}

export function createEndingScene() {
  const particles: NebulaParticle[] = [];
  const palette = ['#ffe894', '#ffd066', '#7efcff', '#98f5c8', '#c6a8ff', '#ffffff'];
  let s = 9001;
  const rnd = () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < 190; i++) {
    particles.push({
      angle: rnd() * Math.PI * 2,
      baseRadius: 18 + Math.pow(rnd(), 0.72) * 260,
      speed: (0.08 + rnd() * 0.24) * (rnd() > 0.2 ? 1 : -1),
      size: rnd() > 0.78 ? 2.6 : rnd() > 0.35 ? 1.8 : 1.2,
      color: palette[Math.floor(rnd() * palette.length)],
      phase: rnd() * Math.PI * 2,
    });
  }

  function drawCoverCg(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    cw: number,
    ch: number,
    scale: number,
    alpha: number,
    focusY = 0.5
  ): void {
    if (alpha <= 0.005 || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    const baseScale = Math.max(cw / img.naturalWidth, ch / img.naturalHeight) * scale;
    const dw = img.naturalWidth * baseScale;
    const dh = img.naturalHeight * baseScale;
    const dx = (cw - dw) * 0.5;
    const dy = (ch - dh) * focusY;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function render(ctx: CanvasRenderingContext2D, cw: number, ch: number, solar: SolarSystem, elapsed: number, kind: EndingKind = 'triad', reducedMotion = false): void {
    const isTrue = kind === 'true', isTetrad = kind === 'tetrad', isFour = kind !== 'triad';
    const cx = cw * 0.5, cy = ch * 0.44, minDim = Math.min(cw, ch);
    const orbitScale = minDim / (isFour ? 620 : 560);
    const bloom = Math.min(1, Math.max(0, (elapsed - (isTrue ? 1.85 : 1.4)) / (isTrue ? 1.8 : 2.6)));
    const rgba = (rgb: string, a: number) => `rgba(${rgb},${a.toFixed(3)})`;

    ctx.fillStyle = addStops(ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(cw, ch) * 0.72), [
      [0, bloom > 0.1 ? (isTrue ? '#16345c' : isTetrad ? '#362256' : '#26223e') : '#11152b'],
      [0.45, isTrue && bloom > 0.1 ? '#09142b' : '#090e22'],
      [1, '#040610'],
    ]);
    ctx.fillRect(0, 0, cw, ch);

    if (isTrue && bloom > 0.05) {
      ctx.fillStyle = addStops(ctx.createLinearGradient(0, ch * 0.62, 0, ch), [[0, 'rgba(255,148,58,0)'], [1, rgba('255,148,58', 0.24 * bloom)]]);
      ctx.fillRect(0, ch * 0.62, cw, ch * 0.38);
    }

    // Act 1 Supernova CG atmospheric blend for True Ending (gentle Ken Burns + vignette)
    if (isTrue && elapsed < 2.2) {
      const snImg = assets.getCgArt('supernova');
      if (snImg) {
        const fadeIn = Math.min(1, elapsed / 0.45);
        const fadeOut = elapsed > 1.5 ? Math.max(0, 1 - (elapsed - 1.5) / 0.55) : 1;
        const kb = reducedMotion ? 1.0 : 1.0 + Math.min(1, elapsed / 2.0) * 0.07;
        drawCoverCg(ctx, snImg, cw, ch, kb, fadeIn * fadeOut * 0.52, 0.44);
      }
    }

    if (bloom > 0) {
      const nebR = minDim * (0.28 + bloom * (isFour ? 0.42 : 0.34));
      ctx.fillStyle = addStops(
        ctx.createRadialGradient(cx, cy, nebR * 0.05, cx, cy, nebR),
        isTrue
          ? [[0, rgba('242,252,255', 0.56 * bloom)], [0.32, rgba('134,224,255', 0.34 * bloom)], [0.68, rgba('96,174,255', 0.18 * bloom)], [1, 'rgba(14,34,72,0)']]
          : isTetrad
            ? [[0, rgba('255,250,232', 0.52 * bloom)], [0.28, rgba('255,218,126', 0.34 * bloom)], [0.56, rgba('110,240,255', 0.24 * bloom)], [0.78, rgba('182,124,255', 0.22 * bloom)], [1, 'rgba(20,24,68,0)']]
            : [[0, rgba('255,236,158', 0.42 * bloom)], [0.35, rgba('110,236,255', 0.24 * bloom)], [0.68, rgba('150,118,255', 0.14 * bloom)], [1, 'rgba(20,30,70,0)']]
      );
      drawArc(ctx, cx, cy, nebR, true);

      if (isTetrad) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(elapsed * 0.08);
        const haloR = minDim * (0.19 + bloom * 0.14);
        for (const [col, lw, rx, ry, rot] of [
          [rgba('255,224,146', 0.34 * bloom), 2.6, haloR * 1.35, haloR * 0.56, 0.28],
          [rgba('196,144,255', 0.32 * bloom), 2, haloR * 1.32, haloR * 0.54, -0.34],
        ] as const) {
          ctx.strokeStyle = col;
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, rot, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (isTrue) {
        const len = minDim * (0.18 + bloom * 0.16), a = rgba('240,252,255', 0.58 * bloom);
        ctx.fillStyle = addStops(ctx.createLinearGradient(cx - len, cy, cx + len, cy), [[0, 'rgba(180,238,255,0)'], [0.5, a], [1, 'rgba(180,238,255,0)']]);
        ctx.fillRect(cx - len, cy - 1.5, len * 2, 3);
        ctx.fillStyle = addStops(ctx.createLinearGradient(cx, cy - len, cx, cy + len), [[0, 'rgba(180,238,255,0)'], [0.5, a], [1, 'rgba(180,238,255,0)']]);
        ctx.fillRect(cx - 1.5, cy - len, 3, len * 2);
      }
    }

    ctx.save();
    for (let pi = 0; pi < solar.planets.length; pi++) {
      const p = solar.planets[pi], poly = solar.orbits[pi];
      const activeRing = isFour || (p.id !== 'hollow' && p.id !== 'debris');
      const ringAlpha = activeRing ? (p.id === 'debris' ? 0.24 : 0.28) + bloom * (isFour ? 0.44 : 0.35) : p.id === 'debris' ? 0.07 : 0.14;
      ctx.strokeStyle = rgba(PLANET_RGB[p.id] ?? PLANET_RGB.debris, ringAlpha);
      ctx.lineWidth = activeRing ? (isFour && p.id === 'hollow' ? 2 : 1.5) : 1;
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) {
        const x = cx + poly[i] * orbitScale, y = cy + poly[i + 1] * orbitScale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    const waveCount = isFour ? 4 : 3;
    for (let k = 0; k < waveCount; k++) {
      const waveT = (elapsed * 0.36 + k / waveCount) % 1;
      const wa = Math.sin(waveT * Math.PI) * (0.28 + bloom * 0.28);
      ctx.strokeStyle = isTrue && bloom > 0.1
        ? rgba(k & 1 ? '255,216,146' : '176,240,255', wa * (k & 1 ? 0.85 : 1))
        : rgba(WAVE_RGB[k], wa);
      ctx.lineWidth = k === 3 ? 2.4 : 2;
      drawArc(ctx, cx, cy, waveT * minDim * (isFour ? 0.62 : 0.56));
    }

    const beamProgress = Math.min(1, elapsed / 1.8), orbitDrift = elapsed * 0.25;
    let cometX = cx, cometY = cy, hollowX = 0, hollowY = 0, debrisX = 0, debrisY = 0;

    for (const p of solar.planets) {
      const a = p.angle + p.angularSpeed * orbitDrift;
      const ex = Math.cos(a) * p.orbitRx * orbitScale, ey = Math.sin(a) * p.orbitRy * orbitScale;
      const ct = Math.cos(p.orbitTilt), st = Math.sin(p.orbitTilt);
      const px = cx + (ex * ct - ey * st), py = cy + (ex * st + ey * ct);
      if (p.id === 'comet') { cometX = px; cometY = py; }
      else if (p.id === 'hollow') { hollowX = px; hollowY = py; }
      else if (p.id === 'debris') { debrisX = px; debrisY = py; }

      if (p.id !== 'debris' && (isFour || p.id !== 'hollow') && (!isTrue || elapsed < 2.2)) {
        const bx = px + (cx - px) * beamProgress, by = py + (cy - py) * beamProgress;
        const col = PLANET_RGB[p.id] ?? PLANET_RGB.hollow;
        ctx.strokeStyle = addStops(ctx.createLinearGradient(px, py, bx, by), [[0, rgba(col, 0.88)], [1, rgba('255,248,210', 0.38 + bloom * 0.48)]]);
        ctx.lineWidth = (p.id === 'hollow' ? 3.2 : 2.4) + Math.sin(elapsed * 4 + a) * 0.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.strokeStyle = rgba(col, 0.78);
        ctx.lineWidth = 1.6;
        drawArc(ctx, px, py, Math.max(6, p.radius * orbitScale * 1.65));
      }

      if (p.id === 'debris') {
        if (isFour) {
          ctx.strokeStyle = rgba('255,222,138', 0.45 + bloom * 0.5);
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

    if (isTrue && elapsed < 2.1) {
      const sp = Math.min(1, elapsed / 1.62), dx = cx - cometX, dy = cy - cometY, dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist, ny = dx / dist, midX = (cometX + cx) * 0.5, midY = (cometY + cy) * 0.5;
      for (const [col, side] of CORE_STREAMS) {
        const bend = side * Math.min(46, dist * 0.32), ctrlX = midX + nx * bend, ctrlY = midY + ny * bend;
        ctx.strokeStyle = rgba(col, 0.88 - sp * 0.25);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        let tipX = cometX, tipY = cometY;
        for (let k = 0; k <= 14; k++) {
          const u = (k / 14) * sp, inv = 1 - u;
          tipX = inv * inv * cometX + 2 * inv * u * ctrlX + u * u * cx;
          tipY = inv * inv * cometY + 2 * inv * u * ctrlY + u * u * cy;
          if (k === 0) ctx.moveTo(tipX, tipY);
          else ctx.lineTo(tipX, tipY);
        }
        ctx.stroke();
        ctx.fillStyle = rgba(col, 0.96);
        drawArc(ctx, tipX, tipY, 4.4, true);
        ctx.fillStyle = '#fff';
        drawArc(ctx, tipX, tipY, 2.1, true);
      }
    }

    if (isTetrad && beamProgress > 0.2) {
      const ba = Math.min(1, (beamProgress - 0.2) / 0.8) * (0.45 + bloom * 0.55);
      const dx = hollowX - cx, dy = hollowY - cy, dist = Math.hypot(dx, dy) || 1, nx = -dy / dist, ny = dx / dist;
      for (let strand = 0; strand < 2; strand++) {
        ctx.strokeStyle = strand === 0 ? rgba('202,142,255', ba * 0.85) : rgba('255,224,132', ba * 0.82);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        const sign = strand === 0 ? 1 : -1;
        for (let k = 0; k <= 18; k++) {
          const u = k / 18;
          const wave = Math.sin(u * Math.PI) * Math.sin(u * 10 - elapsed * 6 + strand * Math.PI) * 9 * sign;
          const sx = cx + dx * u + nx * wave, sy = cy + dy * u + ny * wave;
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = addStops(ctx.createLinearGradient(cx, cy, debrisX, debrisY), [
        [0, rgba('255,232,162', ba * 0.55)], [0.55, rgba('196,136,255', ba * 0.5)], [1, rgba('255,250,232', ba * 0.82)],
      ]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(debrisX, debrisY);
      ctx.stroke();
    }

    const coreR = Math.max(18, 34 * orbitScale * (1.15 - bloom * 0.22) * (1 + Math.sin(elapsed * 2.8) * 0.06));
    const coronaR = coreR * (2.6 + bloom * (isFour ? 1.85 : 1.4));
    ctx.fillStyle = addStops(
      ctx.createRadialGradient(cx, cy, coreR * 0.15, cx, cy, coronaR),
      isTrue && bloom >= 0.05
        ? [[0, '#fff'], [0.24, 'rgba(206,246,255,.96)'], [0.52, 'rgba(104,206,255,.54)'], [0.8, 'rgba(128,178,255,.24)'], [1, 'rgba(40,96,190,0)']]
        : bloom < 0.35
          ? [[0, '#ffc682'], [0.45, 'rgba(255,96,62,.75)'], [1, 'rgba(180,30,40,0)']]
          : isTetrad
            ? [[0, '#fff'], [0.24, 'rgba(255,234,152,.95)'], [0.52, 'rgba(124,244,255,.52)'], [0.78, 'rgba(196,136,255,.34)'], [1, 'rgba(90,60,190,0)']]
            : [[0, '#fffff2'], [0.28, 'rgba(255,224,128,.92)'], [0.62, 'rgba(110,240,255,.42)'], [1, 'rgba(80,130,255,0)']]
    );
    drawArc(ctx, cx, cy, coronaR, true);
    ctx.fillStyle = isTrue && bloom >= 0.05 ? '#f4fcff' : bloom > 0.35 ? (isTetrad ? '#fffdf2' : '#fff8d6') : '#ff8c52';
    drawArc(ctx, cx, cy, coreR * 0.62, true);

    // Act 3 True Ending Dawn CG crossfade + Ken Burns pull + vignette fusion
    if (isTrue && elapsed >= 4.2) {
      const dawnImg = assets.getCgArt('ending_true');
      if (dawnImg) {
        const tIn = Math.min(1, (elapsed - 4.2) / 1.35);
        const eased = tIn * tIn * (3 - 2 * tIn);
        const pullT = Math.min(1, (elapsed - 4.2) / 6.2);
        const kb = reducedMotion ? 1.0 : 1.06 - pullT * 0.06;
        drawCoverCg(ctx, dawnImg, cw, ch, kb, eased * 0.88, 0.52);
        ctx.fillStyle = addStops(ctx.createRadialGradient(cx, cy, minDim * 0.18, cx, cy, Math.max(cw, ch) * 0.78), [
          [0, 'rgba(6,10,22,0)'],
          [0.7, rgba('6,10,22', 0.24 * eased)],
          [1, rgba('4,6,16', 0.72 * eased)],
        ]);
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = addStops(ctx.createLinearGradient(0, ch * 0.55, 0, ch), [
          [0, 'rgba(6,10,22,0)'],
          [1, rgba('6,10,22', 0.78 * eased)],
        ]);
        ctx.fillRect(0, ch * 0.55, cw, ch * 0.45);
      }
    }

    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      if (isTrue && bloom > 0.05 && i >= 130) {
        const riseBand = ch * 0.44, rawY = (elapsed * (22 + Math.abs(pt.speed) * 95) + pt.baseRadius * 2.3) % riseBand;
        const ex = (((pt.angle / (Math.PI * 2)) * cw + Math.sin(elapsed * 1.9 + pt.phase) * 18) % cw + cw) % cw;
        ctx.globalAlpha = Math.sin((rawY / riseBand) * Math.PI) * bloom * 0.92;
        ctx.fillStyle = EMBER_COLORS[i & 3];
        ctx.fillRect(Math.round(ex), Math.round(ch - rawY), pt.size + 0.6, pt.size + 0.6);
        continue;
      }
      const dist = pt.baseRadius * orbitScale * (0.45 + bloom * (isFour ? 0.85 : 0.75)) * (1 + Math.sin(elapsed * 1.4 + pt.phase) * 0.08);
      let ang = pt.angle + elapsed * pt.speed;
      if (isTetrad && bloom > 0.05) {
        const targetAng = (i & 1) * Math.PI + elapsed * 0.22 + pt.baseRadius / 90 + (pt.phase - Math.PI) * 0.22;
        ang += (targetAng - ang) * (bloom * 0.72);
      }
      ctx.globalAlpha = (0.45 + 0.55 * Math.sin(elapsed * 3.2 + pt.phase)) * (0.35 + bloom * 0.65);
      ctx.fillStyle = isTrue && bloom > 0.1 && (i & 1) === 0 ? '#d8f6ff' : pt.color;
      ctx.fillRect(Math.round(cx + Math.cos(ang) * dist * 1.18), Math.round(cy + Math.sin(ang) * dist * 0.86), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    if (isTrue) {
      let wf = 0;
      if (elapsed >= 1.5 && elapsed < 1.65) wf = (elapsed - 1.5) / 0.15;
      else if (elapsed >= 1.65 && elapsed <= 2.05) wf = 1;
      else if (elapsed > 2.05 && elapsed <= 2.65) { const out = (elapsed - 2.05) / 0.6; wf = 1 - out * out * (3 - 2 * out); }
      if (wf > 0.002) {
        ctx.fillStyle = reducedMotion ? rgba('255,228,168', Math.min(0.55, wf * 0.55)) : rgba('255,255,255', wf);
        ctx.fillRect(0, 0, cw, ch);
      }
    } else if (elapsed >= 1.45 && elapsed <= 2.65) {
      const f = Math.sin(((elapsed - 1.45) / 1.2) * Math.PI);
      ctx.fillStyle = isTetrad ? rgba('250,238,255', f * 0.66) : rgba('255,250,225', f * 0.58);
      ctx.fillRect(0, 0, cw, ch);
    }
  }

  return { render };
}
