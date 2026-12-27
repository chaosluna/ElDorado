import { drawRects } from '../planet/mechanisms';
import { assets, LoadedSpriteAtlas, SpriteAnchor, SpriteAtlasData, SpriteEntityKey, SpriteFrameRect } from './assetManager';

export type AstronautAnimState = 'idle_side' | 'walk_side' | 'walk_into_z' | 'walk_out_z' | 'jump_jetpack' | 'aim_fire';

interface ParsedClip { frames: SpriteFrameRect[]; fps: number; loop: boolean; mirrorable: boolean; nx: number; ny: number }
interface ParsedAtlas { clips: Map<string, ParsedClip>; ordered: SpriteFrameRect[]; nx: number; ny: number }

const parsedCache = new WeakMap<SpriteAtlasData, ParsedAtlas>();

function resolveAnchor(a: SpriteAnchor | undefined, fw: number, fh: number, defNx = 0.5, defNy = 1): { nx: number; ny: number } {
  if (!a) return { nx: defNx, ny: defNy };
  const nx = typeof a.nx === 'number' && Number.isFinite(a.nx) ? a.nx : typeof a.x === 'number' && fw > 0 ? a.x / fw : defNx;
  const ny = typeof a.ny === 'number' && Number.isFinite(a.ny) ? a.ny : typeof a.y === 'number' && fh > 0 ? a.y / fh : defNy;
  return { nx, ny };
}

function readRect(e: unknown): SpriteFrameRect | null {
  if (!e || typeof e !== 'object') return null;
  const o = e as Record<string, unknown>;
  const t = (o.frame && typeof o.frame === 'object' ? o.frame : o) as Record<string, unknown>;
  const x = Number(t.x), y = Number(t.y), w = Number(t.w), h = Number(t.h);
  return Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0 ? { x, y, w, h } : null;
}

function parseAtlas(atlas: SpriteAtlasData): ParsedAtlas {
  const hit = parsedCache.get(atlas);
  if (hit) return hit;
  const byName = new Map<string, SpriteFrameRect>(), ordered: SpriteFrameRect[] = [];
  if (Array.isArray(atlas.frames)) {
    for (const raw of atlas.frames) {
      const r = readRect(raw);
      if (!r) continue;
      ordered.push(r);
      const n = (raw as { filename?: string; name?: string }).filename ?? (raw as { name?: string }).name;
      if (n) byName.set(n, r);
    }
  } else if (atlas.frames) {
    for (const [k, raw] of Object.entries(atlas.frames)) {
      const r = readRect(raw);
      if (r) { ordered.push(r); byName.set(k, r); }
    }
  }
  const fw = atlas.frameSize?.w ?? ordered[0]?.w ?? 0;
  const fh = atlas.frameSize?.h ?? ordered[0]?.h ?? 0;
  const rootAnchor = resolveAnchor(atlas.anchor, fw, fh);
  const clips = new Map<string, ParsedClip>();
  if (atlas.animations) {
    for (const [name, def] of Object.entries(atlas.animations)) {
      const isObj = !Array.isArray(def) && typeof def === 'object' && def !== null && 'frames' in def;
      const ids = isObj ? def.frames : (def as ReadonlyArray<string | number | SpriteFrameRect>);
      const frames: SpriteFrameRect[] = [];
      for (const id of ids) {
        const r = typeof id === 'number' ? ordered[id] : typeof id === 'string' ? byName.get(id) : readRect(id) ?? undefined;
        if (r) frames.push(r);
      }
      if (frames.length) {
        if (!ordered.length) ordered.push(...frames);
        const ca = resolveAnchor(isObj ? def.anchor : undefined, frames[0].w, frames[0].h, rootAnchor.nx, rootAnchor.ny);
        clips.set(name, {
          frames,
          fps: isObj && def.fps ? def.fps : 10,
          loop: !isObj || def.loop !== false,
          mirrorable: !isObj || def.mirrorable !== false,
          nx: ca.nx,
          ny: ca.ny,
        });
      }
    }
  } else if (byName.size) {
    const groups = new Map<string, SpriteFrameRect[]>();
    for (const [k, r] of byName) {
      const base = k.replace(/\.\w+$/, '').replace(/[_-]?\d+$/, '');
      const list = groups.get(base) ?? [];
      list.push(r);
      groups.set(base, list);
    }
    for (const [k, frames] of groups) clips.set(k, { frames, fps: 10, loop: true, mirrorable: true, nx: rootAnchor.nx, ny: rootAnchor.ny });
  }
  const res: ParsedAtlas = { clips, ordered, nx: rootAnchor.nx, ny: rootAnchor.ny };
  parsedCache.set(atlas, res);
  return res;
}

function drawFrameAnchored(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  r: SpriteFrameRect,
  sx: number,
  sy: number,
  h: number,
  facing: number,
  scX = 1,
  scY = 1,
  nx = 0.5,
  ny = 1,
  mirrorable = true
): void {
  const dh = h * scY, dw = h * (r.w / Math.max(1, r.h)) * scX;
  ctx.save();
  ctx.translate(sx, sy);
  if (facing < 0 && mirrorable) ctx.scale(-1, 1);
  ctx.drawImage(img, r.x, r.y, r.w, r.h, -dw * nx, -dh * ny, dw, dh);
  ctx.restore();
}

export class SpriteAnimator {
  public currentState: string;
  private elapsed = 0;
  private frameIndex = 0;

  constructor(initial = 'idle_side') { this.currentState = initial; }
  public reset(state = 'idle_side'): void { this.currentState = state; this.elapsed = 0; this.frameIndex = 0; }
  public update(dt: number, nextState: string, fps = 10): void {
    if (nextState !== this.currentState) { this.reset(nextState); return; }
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 10;
    this.elapsed += safeDt;
    this.frameIndex = Math.floor(this.elapsed * safeFps);
  }
  public draw(ctx: CanvasRenderingContext2D, loaded: LoadedSpriteAtlas | null, sx: number, sy: number, targetH: number, facing = 1, scX = 1, scY = 1): boolean {
    if (!loaded || !loaded.image.complete || !loaded.image.naturalWidth) return false;
    const p = parseAtlas(loaded.atlas);
    const clip = p.clips.get(this.currentState) ?? p.clips.get('idle_side') ?? p.clips.get('idle');
    const safeElapsed = Number.isFinite(this.elapsed) && this.elapsed > 0 ? this.elapsed : 0;
    const safeIdx = Number.isFinite(this.frameIndex) && this.frameIndex >= 0 ? this.frameIndex : 0;
    const r = clip?.frames.length
      ? clip.frames[clip.loop ? Math.floor(safeElapsed * clip.fps) % clip.frames.length : Math.min(clip.frames.length - 1, Math.floor(safeElapsed * clip.fps))]
      : p.ordered.length ? p.ordered[safeIdx % p.ordered.length] : undefined;
    if (!r) return false;
    drawFrameAnchored(ctx, loaded.image, r, sx, sy, targetH, facing, scX, scY, clip?.nx ?? p.nx, clip?.ny ?? p.ny, clip?.mirrorable ?? true);
    return true;
  }
}

export function drawContactShadow(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  rx: number,
  ry: number,
  alpha = 0.42
): void {
  if (alpha <= 0.01 || rx <= 0.2 || ry <= 0.2) return;
  ctx.fillStyle = `rgba(4,8,18,${alpha.toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

export function drawEntitySpriteIfReady(ctx: CanvasRenderingContext2D, key: Exclude<SpriteEntityKey, 'astronaut'>, animTick: number, sx: number, sy: number, targetH: number, facing = 1): boolean {
  const loaded = assets.getSpriteAtlas(key);
  if (!loaded || !loaded.image.complete || !loaded.image.naturalWidth) return false;
  const p = parseAtlas(loaded.atlas);
  const clip = p.clips.get('idle') ?? p.clips.get('default');
  const frames = clip?.frames.length ? clip.frames : p.ordered;
  if (!frames.length) return false;
  const shadowRx = key === 'ship' ? 14 : key === 'statue' ? 7 : 5;
  drawContactShadow(ctx, sx, sy, shadowRx, key === 'ship' ? 2.4 : 1.6, 0.36);
  drawFrameAnchored(ctx, loaded.image, frames[Math.floor((animTick / 60) * (clip?.fps ?? 6)) % frames.length], sx, sy, targetH, facing, 1, 1, clip?.nx ?? p.nx, clip?.ny ?? p.ny, clip?.mirrorable ?? true);
  return true;
}

export function drawAstronautStatusOverlay(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  coreOverchargeTimer: number,
  overchargeAnim: number,
  goldenResonance: boolean,
  goldenAnim: number,
  inSteamUpdraft: boolean,
  inAntigravity: boolean,
  inCoreBoost: boolean,
  depthScale: number
): void {
  if (inSteamUpdraft || inAntigravity || inCoreBoost) {
    ctx.fillStyle = inCoreBoost ? 'rgba(255,224,138,.82)' : inAntigravity ? 'rgba(210,168,255,.78)' : 'rgba(204,250,255,.72)';
    drawRects(ctx, px, py, [-6, -9, 1, 4, 6, -11, 1, 4]);
  }
  if (coreOverchargeTimer <= 0 && !goldenResonance) return;
  const needScale = Math.abs(depthScale - 1) > 0.005;
  if (needScale) { ctx.save(); ctx.translate(px, py); ctx.scale(depthScale, depthScale); px = 0; py = 0; }
  if (coreOverchargeTimer > 0) {
    const t = overchargeAnim, rem = coreOverchargeTimer, crit = rem <= 5, warn = !crit && rem <= 15;
    const flip = crit ? (((rem * 14) | 0) & 1) === 0 : ((t * 9) & 1) === 0, ph = (t * 9) | 0;
    for (let k = 0; k < 4; k++) {
      const ang = t * (3.6 + k * 0.45) + k * 1.5708, rad = (crit ? 5.5 : 6.8) + Math.sin(t * 7.5 + k * 2.1) * (crit ? 0.9 : 1.5);
      const ax = px + Math.cos(ang) * rad, ay = py - 8 + Math.sin(ang) * (rad + (crit ? 0.8 : 1.4));
      ctx.fillStyle = crit ? (((k & 1) === 0) !== flip ? '#ffe480' : '#ff8a64') : warn ? (((k & 1) === 0) !== flip ? '#ffe480' : '#a4f8ff') : (k & 1) === 0 ? '#ffe480' : '#d89eff';
      ctx.fillRect(ax - 0.5, ay - 0.5, 1.5, 1.5);
      if (((ph + k) & 3) === 0) { ctx.fillStyle = crit ? '#fff2b0' : '#a4f8ff'; ctx.fillRect(ax + (k < 2 ? 1 : -1.5), ay - 1, 1, 1); }
    }
  } else if (goldenResonance) {
    for (let k = 0; k < 2; k++) {
      const ang = goldenAnim * 1.8 + k * Math.PI;
      ctx.fillStyle = k === 0 ? '#ffe898' : '#f5c252';
      ctx.fillRect(px + Math.cos(ang) * 6 - 0.5, py - 8 + Math.sin(ang) * 7 - 0.5, 1.2, 1.2);
    }
  }
  if (needScale) ctx.restore();
}

export interface AstronautFallbackPose {
  animState: AstronautAnimState; facing: number; grounded: boolean; vx: number; walkAnim: number; depthAnim: number;
  jetpacking: boolean; inThermalCharge: boolean; thermalBoostTimer: number; coreOverchargeTimer: number;
  overchargeAnim: number; goldenAnim: number; goldenResonance: boolean; inSteamUpdraft: boolean;
  inAntigravity: boolean; inCoreBoost: boolean; aimAngle: number; depthScale: number;
}

const BACK_CMDS = ['#d8e4f0', -3, -10, 6, 6, '#c8662e', -3, -9, 6, 2, '#4e637d', -3, -10, 6, 5, '#7087a3', -2, -9, 4, 3, '#2d3b4d', -3, -5, 2, 2, 1, -5, 2, 2, '#e7f0f8', -3, -15, 6, 5, '#b9cadb', -2, -14, 4, 2];
const FRONT_CMDS = ['#536882', -4, -10, 1, 5, 3, -10, 1, 5, '#edf4fc', -3, -10, 6, 6, '#d97236', -3, -8, 6, 3, '#6ef2ff', -1, -8, 2, 2, '#f5f9fe', -3, -15, 6, 5, '#4de2f2', -2, -14, 4, 3, '#ccfaff', -1, -14, 2, 1];
const SIDE_CMDS = ['#e5eef7', -3, -10, 6, 6, '#d97236', -3, -8, 6, 3, '#f2f7fc', -3, -15, 6, 5];

export function drawAstronautProceduralFallback(ctx: CanvasRenderingContext2D, px: number, py: number, p: AstronautFallbackPose): void {
  if (p.inSteamUpdraft || p.inAntigravity || p.inCoreBoost) {
    ctx.fillStyle = p.inCoreBoost ? 'rgba(255,224,138,.82)' : p.inAntigravity ? 'rgba(210,168,255,.78)' : 'rgba(204,250,255,.72)';
    drawRects(ctx, px, py, [-6, -9, 1, 4, 6, -11, 1, 4]);
  }
  const needScale = Math.abs(p.depthScale - 1) > 0.005;
  if (needScale) { ctx.save(); ctx.translate(px, py); ctx.scale(p.depthScale, p.depthScale); px = 0; py = 0; }

  if (p.animState === 'walk_into_z' || p.animState === 'walk_out_z') {
    const into = p.animState === 'walk_into_z', step = Math.sin(p.depthAnim);
    ctx.fillStyle = into ? '#334357' : '#3c4c63';
    drawRects(ctx, px, py, [-3, -4 - (step > 0 ? 1 : 0), 2, 4, 1, -4 - (step < 0 ? 1 : 0), 2, 4]);
    drawRects(ctx, px, py, into ? BACK_CMDS : FRONT_CMDS);
    if (into) {
      ctx.fillStyle = p.coreOverchargeTimer > 0 ? '#e4adff' : p.thermalBoostTimer > 0 ? '#ff9d3b' : '#5ee6e6';
      ctx.fillRect(px - 1, py - 8, 2, 1);
    }
    if (p.goldenResonance && p.coreOverchargeTimer <= 0) {
      ctx.fillStyle = '#ffd86b';
      ctx.fillRect(px - 2, py - (into ? 15 : 10), 4, 1);
    }
  } else {
    const po = p.facing > 0 ? -5 : 2;
    ctx.fillStyle = '#536882';
    ctx.fillRect(px + po, py - 10, 3, 6);
    ctx.fillStyle = p.jetpacking ? (p.coreOverchargeTimer > 0 ? '#e4adff' : p.thermalBoostTimer > 0 ? '#ff9d3b' : '#ffd05c') : p.inThermalCharge || p.thermalBoostTimer > 0 ? '#ff9d3b' : '#859ab5';
    ctx.fillRect(px + po + 1, py - 5, 1, 2);

    const stride = p.grounded && Math.abs(p.vx) > 4 ? Math.round(Math.sin(p.walkAnim) * 1.5) : 0;
    const tuck = !p.grounded && p.jetpacking ? 1 : 0;
    ctx.fillStyle = '#3c4c63';
    drawRects(ctx, px, py, [-2 + stride, -4 - tuck, 2, 4 - tuck, 1 - stride, -4, 2, 4]);
    drawRects(ctx, px, py, SIDE_CMDS);
    if (p.goldenResonance && p.coreOverchargeTimer <= 0) { ctx.fillStyle = '#ffd86b'; ctx.fillRect(px - 3, py - 10, 6, 1); }

    const vx = p.facing > 0 ? 0 : -3;
    drawRects(ctx, px, py, ['#4de2f2', vx, -14, 3, 2, '#b9fbff', vx + (p.facing > 0 ? 1 : 0), -14, 1, 1]);

    const sx = px + p.facing * 2, sy = py - 8, gx = sx + Math.cos(p.aimAngle) * 5, gy = sy + Math.sin(p.aimAngle) * 5;
    ctx.strokeStyle = '#9db4cc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(gx, gy);
    ctx.stroke();
    ctx.fillStyle = p.animState === 'aim_fire' ? '#b8ffff' : '#5ee6e6';
    ctx.fillRect(gx - 1, gy - 1, 2, 2);
  }

  if (p.coreOverchargeTimer > 0) {
    const t = p.overchargeAnim, rem = p.coreOverchargeTimer, crit = rem <= 5, warn = !crit && rem <= 15;
    const flip = crit ? (((rem * 14) | 0) & 1) === 0 : ((t * 9) & 1) === 0, ph = (t * 9) | 0;
    ctx.fillStyle = crit ? (flip ? 'rgba(255,224,118,.92)' : 'rgba(255,118,86,.9)') : warn ? (flip ? 'rgba(255,224,118,.88)' : 'rgba(164,248,255,.85)') : (flip ? 'rgba(218,152,255,.82)' : 'rgba(255,224,118,.84)');
    drawRects(ctx, px, py, [-4, -14 + (ph & 1), 1, 3, 3, -13 - (ph & 1), 1, 3, -2, -16, 4, 1]);
    for (let k = 0; k < 4; k++) {
      const ang = t * (3.6 + k * 0.45) + k * 1.5708, rad = (crit ? 5 : 6.2) + Math.sin(t * 7.5 + k * 2.1) * (crit ? 0.9 : 1.6);
      const ax = px + Math.cos(ang) * rad, ay = py - 8 + Math.sin(ang) * (rad + (crit ? 0.8 : 1.5));
      ctx.fillStyle = crit ? (((k & 1) === 0) !== flip ? '#ffe480' : '#ff8a64') : warn ? (((k & 1) === 0) !== flip ? '#ffe480' : '#a4f8ff') : (k & 1) === 0 ? '#ffe480' : '#d89eff';
      ctx.fillRect(ax - 0.5, ay - 0.5, 1.5, 1.5);
      if (((ph + k) & 3) === 0) { ctx.fillStyle = crit ? '#fff2b0' : '#a4f8ff'; ctx.fillRect(ax + (k < 2 ? 1 : -1.5), ay - 1, 1, 1); }
    }
  } else if (p.goldenResonance) {
    for (let k = 0; k < 2; k++) {
      const ang = p.goldenAnim * 1.8 + k * Math.PI;
      ctx.fillStyle = k === 0 ? '#ffe898' : '#f5c252';
      ctx.fillRect(px + Math.cos(ang) * 5.6 - 0.5, py - 8 + Math.sin(ang) * 6.8 - 0.5, 1, 1);
    }
  }

  if (needScale) ctx.restore();
}
