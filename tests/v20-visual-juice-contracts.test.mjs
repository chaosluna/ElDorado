import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const PUBLIC_ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'manifest.json');
const LANDMARKS_MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'landmarks', 'landmarks_manifest.json');
const PROPS_MANIFEST_PATH = path.join(PUBLIC_ASSETS_DIR, 'props', 'props_manifest.json');

// ============================================================================
// Shared Pure-Node Utilities (Zero third-party imports)
// ============================================================================
export function listFilesRecursive(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, predicate));
    } else if (!predicate || predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Strips JS/TS `//` line comments and `/* ... *\/` block comments while preserving
 * single-, double-, and backtick-quoted string literals.
 */
export function stripTsComments(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let quote = null;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

// ============================================================================
// 1. Pure buf32 Integer Terrain Shading, Normal Lighting, AO & Shimmer Contract
//    Strictly aligned with docs/v2.0-visual-juice-and-feel-spec.md (§0, §1.1–1.3)
//    & src/planet/materials.ts (17 exact Material enum values 0..16)
// ============================================================================
export const MATERIAL = Object.freeze({
  EMPTY: 0,
  BEDROCK: 1,
  RUIN_STONE: 2,
  SOIL: 3,
  WOOD: 4,
  SAND: 5,
  WATER: 6,
  LAVA: 7,
  THIN_ICE: 8,
  STEAM: 9,
  FIRE: 10,
  GRASS: 11,
  GLASS: 12,
  BASALT: 13,
  ANCIENT_GATE: 14,
  THICK_ICE: 15,
  CRUMBLING_STONE: 16,
});

export const MATERIAL_COUNT = 17;

// Static precomputed integer LUTs (module-load allocation, strictly < 1.2 KiB total)
export const MAT_OPAQUE_MASK = new Uint8Array(24);
export const MAT_TOP_LUT = new Int8Array(24 * 3);
export const MAT_DIAG_LUT = new Int8Array(24 * 3);
export const MAT_AO_BOT_LUT = new Int8Array(24 * 3);
export const MAT_AO_DEEP_SHIFT = new Uint8Array(24);
export const SIN_INT8_64 = new Int8Array(64);

function setMatLUT(mat, opaque, topRGB, diagRGB, botRGB, deepShift) {
  MAT_OPAQUE_MASK[mat] = opaque ? 1 : 0;
  const base = mat * 3;
  MAT_TOP_LUT[base] = topRGB[0];
  MAT_TOP_LUT[base + 1] = topRGB[1];
  MAT_TOP_LUT[base + 2] = topRGB[2];
  MAT_DIAG_LUT[base] = diagRGB[0];
  MAT_DIAG_LUT[base + 1] = diagRGB[1];
  MAT_DIAG_LUT[base + 2] = diagRGB[2];
  MAT_AO_BOT_LUT[base] = botRGB[0];
  MAT_AO_BOT_LUT[base + 1] = botRGB[1];
  MAT_AO_BOT_LUT[base + 2] = botRGB[2];
  MAT_AO_DEEP_SHIFT[mat] = deepShift;
}

// Exact §1.3 table covering all 17 Material enum values
setMatLUT(MATERIAL.EMPTY, false, [0, 0, 0], [0, 0, 0], [0, 0, 0], 0);
setMatLUT(MATERIAL.BEDROCK, true, [16, 18, 24], [9, 10, 14], [-14, -14, -16], 3);
setMatLUT(MATERIAL.RUIN_STONE, true, [26, 24, 16], [14, 13, 8], [-20, -20, -22], 1);
setMatLUT(MATERIAL.SOIL, true, [18, 14, 10], [10, 8, 6], [-22, -18, -14], 2);
setMatLUT(MATERIAL.WOOD, true, [16, 12, 8], [8, 6, 4], [-18, -14, -10], 1);
setMatLUT(MATERIAL.SAND, true, [22, 18, 10], [12, 10, 6], [-16, -14, -10], 1);
setMatLUT(MATERIAL.WATER, false, [48, 52, 34], [0, 0, 0], [-8, -16, -12], 0);
setMatLUT(MATERIAL.LAVA, false, [13, 68, 32], [0, 0, 0], [-26, -24, -10], 0);
setMatLUT(MATERIAL.THIN_ICE, true, [38, 42, 20], [20, 24, 12], [-14, -10, -4], 0);
setMatLUT(MATERIAL.STEAM, false, [0, 0, 0], [0, 0, 0], [0, 0, 0], 0);
setMatLUT(MATERIAL.FIRE, false, [0, 0, 0], [0, 0, 0], [0, 0, 0], 0);
setMatLUT(MATERIAL.GRASS, true, [24, 34, 18], [14, 20, 10], [-18, -22, -14], 1);
setMatLUT(MATERIAL.GLASS, false, [22, 28, 20], [0, 0, 0], [0, 0, 0], 0);
setMatLUT(MATERIAL.BASALT, true, [18, 18, 22], [9, 10, 14], [-14, -14, -16], 2);
setMatLUT(MATERIAL.ANCIENT_GATE, true, [24, 22, 10], [12, 16, 10], [0, 0, 0], 0);
setMatLUT(MATERIAL.THICK_ICE, true, [30, 36, 40], [16, 20, 24], [-18, -14, -8], 2);
setMatLUT(MATERIAL.CRUMBLING_STONE, true, [22, 12, 28], [9, 10, 14], [-14, -14, -16], 2);

// One-time module-load 64-step integer sine table (-24..+24) replacing per-pixel Math.sin
for (let i = 0; i < 64; i++) {
  SIN_INT8_64[i] = Math.round(Math.sin((i / 64) * Math.PI * 2) * 24);
}

export const TERRAIN_LUT_TOTAL_BYTES =
  MAT_OPAQUE_MASK.byteLength +
  MAT_TOP_LUT.byteLength +
  MAT_DIAG_LUT.byteLength +
  MAT_AO_BOT_LUT.byteLength +
  MAT_AO_DEEP_SHIFT.byteLength +
  SIN_INT8_64.byteLength;

export function packABGR(r, g, b, a = 255) {
  const cr = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  const cg = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  const cb = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  const ca = a < 0 ? 0 : a > 255 ? 255 : a | 0;
  return ((ca << 24) | (cb << 16) | (cg << 8) | cr) >>> 0;
}

export function unpackABGR(packed) {
  return {
    r: packed & 255,
    g: (packed >>> 8) & 255,
    b: (packed >>> 16) & 255,
    a: (packed >>> 24) & 255,
  };
}

export function integerLuma(packed) {
  const r = packed & 255;
  const g = (packed >>> 8) & 255;
  const b = (packed >>> 16) & 255;
  // Pure integer Rec.601 approximation (77*R + 150*G + 29*B) >> 8
  return (77 * r + 150 * g + 29 * b) >>> 8;
}

export function deterministicPixelHash(wx, wy) {
  return ((Math.imul(wx | 0, 73856093) ^ Math.imul(wy | 0, 19349663)) >>> 0);
}

/**
 * Pure integer base color LUT + single-pass normal highlight, AO & deterministic shimmer
 * matching docs/v2.0-visual-juice-and-feel-spec.md (§1.2 & §1.3).
 * Zero Math.sin, zero Math.random, zero heap allocation.
 */
export function shadeTerrainPixelABGR({
  mat,
  basePacked,
  wx,
  wy,
  tick = 0,
  colorVar = 128,
  life = 0,
  upMat = MATERIAL.EMPTY,
  dnMat = MATERIAL.EMPTY,
  ltMat = MATERIAL.EMPTY,
  rtMat = MATERIAL.EMPTY,
  upLMat = MATERIAL.EMPTY,
  up3Mat = MATERIAL.EMPTY,
  dn3Mat = MATERIAL.EMPTY,
  lt3Mat = MATERIAL.EMPTY,
  rt3Mat = MATERIAL.EMPTY,
  qualityHigh = true,
}) {
  let r = basePacked & 255;
  let g = (basePacked >>> 8) & 255;
  let b = (basePacked >>> 16) & 255;

  const isOpaque = MAT_OPAQUE_MASK[mat] !== 0;
  const upEmpty = MAT_OPAQUE_MASK[upMat] === 0;
  const dnEmpty = MAT_OPAQUE_MASK[dnMat] === 0;
  const ltEmpty = MAT_OPAQUE_MASK[ltMat] === 0;
  const rtEmpty = MAT_OPAQUE_MASK[rtMat] === 0;
  const lutBase = mat * 3;

  if (isOpaque) {
    // Layer A: Normal-lit top edge & upper-left diagonal bevel highlight
    if (upEmpty) {
      r += MAT_TOP_LUT[lutBase];
      g += MAT_TOP_LUT[lutBase + 1];
      b += MAT_TOP_LUT[lutBase + 2];
    } else if (qualityHigh && ltEmpty && MAT_OPAQUE_MASK[upLMat] === 0) {
      r += MAT_DIAG_LUT[lutBase];
      g += MAT_DIAG_LUT[lutBase + 1];
      b += MAT_DIAG_LUT[lutBase + 2];
    }

    // Layer B: Rock ambient occlusion (overhang bottom shadow + >=3-cell deep shift AO)
    if (dnEmpty) {
      r += MAT_AO_BOT_LUT[lutBase];
      g += MAT_AO_BOT_LUT[lutBase + 1];
      b += MAT_AO_BOT_LUT[lutBase + 2];
    } else if (!upEmpty && !ltEmpty && !rtEmpty && qualityHigh) {
      const deepSolid =
        MAT_OPAQUE_MASK[up3Mat] &
        MAT_OPAQUE_MASK[dn3Mat] &
        MAT_OPAQUE_MASK[lt3Mat] &
        MAT_OPAQUE_MASK[rt3Mat];
      if (deepSolid) {
        const shift = MAT_AO_DEEP_SHIFT[mat];
        if (shift === 1) {
          r -= r >> 3;
          g -= g >> 3;
          b -= b >> 3;
        } else if (shift === 2) {
          r -= (r >> 3) + (r >> 4);
          g -= (g >> 3) + (g >> 4);
          b -= (b >> 3) + (b >> 4);
        } else if (shift === 3) {
          r -= r >> 2;
          g -= g >> 2;
          b -= b >> 2;
        }
      }
    }
  } else if (mat === MATERIAL.WATER) {
    if (upMat === MATERIAL.EMPTY) {
      r += MAT_TOP_LUT[lutBase];
      g += MAT_TOP_LUT[lutBase + 1];
      b += MAT_TOP_LUT[lutBase + 2];
    } else if (upMat === MATERIAL.WATER && up3Mat === MATERIAL.WATER) {
      r += MAT_AO_BOT_LUT[lutBase];
      g += MAT_AO_BOT_LUT[lutBase + 1];
      b += MAT_AO_BOT_LUT[lutBase + 2];
    }
  } else if (mat === MATERIAL.LAVA) {
    // Integer SIN_INT8_64 thermal pulse (replaces legacy Math.sin)
    const pulse = SIN_INT8_64[((tick >> 2) + (wx >> 1) + wy) & 63];
    r += pulse >> 1;
    g += pulse;
    if (upMat === MATERIAL.EMPTY) {
      r += MAT_TOP_LUT[lutBase];
      g += MAT_TOP_LUT[lutBase + 1];
      b += MAT_TOP_LUT[lutBase + 2];
    } else if (MAT_OPAQUE_MASK[dnMat] || MAT_OPAQUE_MASK[ltMat] || MAT_OPAQUE_MASK[rtMat]) {
      r += MAT_AO_BOT_LUT[lutBase];
      g += MAT_AO_BOT_LUT[lutBase + 1];
      b += MAT_AO_BOT_LUT[lutBase + 2];
    }
  } else if (mat === MATERIAL.GLASS && upMat === MATERIAL.EMPTY) {
    r += MAT_TOP_LUT[lutBase];
    g += MAT_TOP_LUT[lutBase + 1];
    b += MAT_TOP_LUT[lutBase + 2];
  }

  // Layer C: Deterministic integer-phase shimmer (zero Math.sin / zero Math.random)
  const h = deterministicPixelHash(wx, wy);
  if (mat === MATERIAL.RUIN_STONE) {
    if (colorVar > 246 && (((h + (tick >> 4)) & 63) === 0)) {
      r += 26; g += 22; b += 10;
    }
  } else if (mat === MATERIAL.SAND) {
    if (upEmpty && (((h + (tick >> 3)) & 31) === 0)) {
      r += 20; g += 18; b += 14;
    }
  } else if (mat === MATERIAL.THIN_ICE || mat === MATERIAL.THICK_ICE) {
    const mask = life > 10 ? 31 : 63;
    if (((h + (tick >> 3)) & mask) === 0) {
      r += 44; g += 44; b += 32;
    }
  } else if (mat === MATERIAL.GLASS) {
    if (((h + (tick >> 3)) & 31) === 0) {
      r += 36; g += 42; b += 30;
    }
  } else if (mat === MATERIAL.WATER) {
    const mask = upMat === MATERIAL.EMPTY ? 15 : 31;
    if (((h + (tick >> 2)) & mask) === 0) {
      r += 24; g += 32; b += 22;
    }
  } else if (mat === MATERIAL.LAVA) {
    if (((h + (tick >> 2)) & 31) === 0) {
      r += 13; g += 92; b += 56;
    }
  } else if (mat === MATERIAL.ANCIENT_GATE) {
    const wave = SIN_INT8_64[((tick >> 2) + (wy << 1)) & 63];
    r += wave >> 2; g += wave >> 1; b += wave >> 2;
    if (((h + (tick >> 2)) & 15) === 0) {
      r += 32; g += 24; b += 10;
    }
  }

  // Branchless-style integer byte clamp & little-endian ABGR (Alpha=255)
  r = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  b = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

/**
 * Full-viewport zero-allocation integer buf32 terrain pass (torus-wrapped X, no `%` in inner loop).
 */
export function renderTerrainViewportInt(cells, w, h, buf32, viewW, viewH, camX, camY, tick, baseColorByMat, qualityHigh = true) {
  const baseCamX = Math.floor(camX);
  const baseCamY = Math.floor(camY);
  const skyColor = 0xff221408;

  for (let sy = 0; sy < viewH; sy++) {
    const wy = baseCamY + sy;
    const rowOut = sy * viewW;
    if (wy < 0 || wy >= h) {
      buf32.fill(skyColor, rowOut, rowOut + viewW);
      continue;
    }
    const gridRow = wy * w;
    const rowUp = (wy > 0 ? wy - 1 : 0) * w;
    const rowDn = (wy + 1 < h ? wy + 1 : h - 1) * w;
    const rowUp3 = (wy >= 3 ? wy - 3 : 0) * w;
    const rowDn3 = (wy + 3 < h ? wy + 3 : h - 1) * w;

    let wx = ((baseCamX % w) + w) % w;
    for (let sx = 0; sx < viewW; sx++) {
      const mat = cells[gridRow + wx];
      if (mat === MATERIAL.EMPTY) {
        buf32[rowOut + sx] = skyColor;
      } else {
        const wxL = wx === 0 ? w - 1 : wx - 1;
        const wxR = wx + 1 === w ? 0 : wx + 1;
        const wxL3 = wx >= 3 ? wx - 3 : wx - 3 + w;
        const wxR3 = wx + 3 < w ? wx + 3 : wx + 3 - w;

        let packed = baseColorByMat[mat];
        let r = packed & 255;
        let g = (packed >>> 8) & 255;
        let b = (packed >>> 16) & 255;

        if (MAT_OPAQUE_MASK[mat]) {
          const upEmpty = MAT_OPAQUE_MASK[cells[rowUp + wx]] === 0;
          const dnEmpty = MAT_OPAQUE_MASK[cells[rowDn + wx]] === 0;
          const ltEmpty = MAT_OPAQUE_MASK[cells[gridRow + wxL]] === 0;
          const rtEmpty = MAT_OPAQUE_MASK[cells[gridRow + wxR]] === 0;
          const lutBase = mat * 3;

          if (upEmpty) {
            r += MAT_TOP_LUT[lutBase];
            g += MAT_TOP_LUT[lutBase + 1];
            b += MAT_TOP_LUT[lutBase + 2];
          } else if (qualityHigh && ltEmpty && MAT_OPAQUE_MASK[cells[rowUp + wxL]] === 0) {
            r += MAT_DIAG_LUT[lutBase];
            g += MAT_DIAG_LUT[lutBase + 1];
            b += MAT_DIAG_LUT[lutBase + 2];
          }

          if (dnEmpty) {
            r += MAT_AO_BOT_LUT[lutBase];
            g += MAT_AO_BOT_LUT[lutBase + 1];
            b += MAT_AO_BOT_LUT[lutBase + 2];
          } else if (!upEmpty && !ltEmpty && !rtEmpty && qualityHigh) {
            if (
              MAT_OPAQUE_MASK[cells[rowUp3 + wx]] &
              MAT_OPAQUE_MASK[cells[rowDn3 + wx]] &
              MAT_OPAQUE_MASK[cells[gridRow + wxL3]] &
              MAT_OPAQUE_MASK[cells[gridRow + wxR3]]
            ) {
              const shift = MAT_AO_DEEP_SHIFT[mat];
              if (shift === 1) { r -= r >> 3; g -= g >> 3; b -= b >> 3; }
              else if (shift === 2) { r -= (r >> 3) + (r >> 4); g -= (g >> 3) + (g >> 4); b -= (b >> 3) + (b >> 4); }
              else if (shift === 3) { r -= r >> 2; g -= g >> 2; b -= b >> 2; }
            }
          }
        }

        const hash = ((Math.imul(wx, 73856093) ^ Math.imul(wy, 19349663)) >>> 0);
        if (mat === MATERIAL.WATER && (((hash + (tick >> 2)) & 31) === 0)) {
          r += 24; g += 32; b += 22;
        }

        r = r < 0 ? 0 : r > 255 ? 255 : r;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        b = b < 0 ? 0 : b > 255 ? 255 : b;
        buf32[rowOut + sx] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      }

      wx++;
      if (wx === w) wx = 0;
    }
  }
}

/**
 * Extracts the pixel-terrain main `for (let sy = 0; sy < viewH; sy++)` loop body containing
 * the per-pixel `buf32` write (skipping the earlier skyRow precomputation loop) using balanced braces.
 */
export function extractTerrainRenderMainLoop(strippedCellularGridSrc) {
  const rvIdx = strippedCellularGridSrc.indexOf('renderViewport(');
  if (rvIdx < 0) return null;
  const slice = strippedCellularGridSrc.slice(rvIdx);
  const re = /for\s*\(\s*let\s+sy\s*=\s*0\s*;\s*sy\s*<\s*viewH\s*;\s*sy\+\+\s*\)\s*\{/g;
  let match;
  while ((match = re.exec(slice)) !== null) {
    const openBraceIdx = rvIdx + match.index + match[0].length - 1;
    let depth = 0;
    for (let i = openBraceIdx; i < strippedCellularGridSrc.length; i++) {
      const ch = strippedCellularGridSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const block = strippedCellularGridSrc.slice(rvIdx + match.index, i + 1);
          if (block.includes('buf32')) {
            return block;
          }
          break;
        }
      }
    }
  }
  return null;
}

/**
 * Static visual-juice hot-path hygiene scanner:
 * - Zero `shadowBlur` in any scanned TS source (after comment stripping)
 * - Zero `Math.sin` inside the `CellularGrid.renderViewport` per-pixel `buf32` main loop
 * - No new `Math.sin` regressions above the origin/main baseline in `cellularGrid.ts` (<=2)
 *   and `materials.ts` (<=2 legacy LAVA/ANCIENT_GATE pending SIN_INT8_64 replacement)
 */
export function scanVisualJuiceStaticHygiene(sourcesByRelPath) {
  const violations = [];
  for (const [rel, raw] of Object.entries(sourcesByRelPath)) {
    const stripped = stripTsComments(raw);
    if (/\bshadowBlur\b/.test(stripped)) {
      violations.push(`${rel}: forbidden shadowBlur detected in pixel/render pipeline`);
    }

    if (rel === 'src/planet/cellularGrid.ts') {
      const mainLoop = extractTerrainRenderMainLoop(stripped);
      if (!mainLoop) {
        violations.push(`${rel}: unable to locate renderViewport() sy/viewH pixel main loop`);
      } else {
        const loopSinHits = mainLoop.match(/\bMath\.sin\s*\(/g) ?? [];
        if (loopSinHits.length > 0) {
          violations.push(
            `${rel}: forbidden Math.sin() inside buf32 pixel-terrain main loop (${loopSinHits.length} hit(s))`
          );
        }
      }
      const totalSinHits = stripped.match(/\bMath\.sin\s*\(/g) ?? [];
      if (totalSinHits.length > 2) {
        violations.push(
          `${rel}: Math.sin() count (${totalSinHits.length}) exceeded baseline ceiling (2: star twinkle + 28 dust motes)`
        );
      }
    }

    if (rel === 'src/planet/materials.ts') {
      const matSinHits = stripped.match(/\bMath\.sin\s*\(/g) ?? [];
      if (matSinHits.length > 2) {
        violations.push(
          `${rel}: Math.sin() count (${matSinHits.length}) exceeded legacy baseline (2); new material rules must use SIN_INT8_64`
        );
      }
    }

    if (rel === 'src/planet/ecologyParticles.ts') {
      if (/\.splice\s*\(/.test(stripped)) {
        violations.push(`${rel}: forbidden Array.prototype.splice() in zero-GC SoA particle pool`);
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

// ============================================================================
// 2. 64-Slot Zero-GC SoA Ecology Particle Pool & ΔZ ∈ {-2,-1,0,+1,+2} DoF Blending
//    Strictly aligned with docs/v2.0-visual-juice-and-feel-spec.md (§2.1–2.4)
// ============================================================================
export const MAX_ECO_PARTICLES = 64;

export const ECO_QUALITY_BUDGETS = Object.freeze({
  high: Object.freeze({
    maxActiveParticles: 64,
    emitRateScale: 1.0,
    minDeltaZ: -2,
    maxDeltaZ: 2,
    maxGrassBlades: 36,
    pulseRingPoints: 24,
  }),
  auto_high: Object.freeze({
    maxActiveParticles: 48,
    emitRateScale: 0.8,
    minDeltaZ: -1,
    maxDeltaZ: 2,
    maxGrassBlades: 28,
    pulseRingPoints: 24,
  }),
  auto_throttled: Object.freeze({
    maxActiveParticles: 24,
    emitRateScale: 0.45,
    minDeltaZ: -1,
    maxDeltaZ: 1,
    maxGrassBlades: 12,
    pulseRingPoints: 16,
  }),
  eco: Object.freeze({
    maxActiveParticles: 24,
    emitRateScale: 0.45,
    minDeltaZ: -1,
    maxDeltaZ: 1,
    maxGrassBlades: 0,
    pulseRingPoints: 12,
  }),
});

export const PLANET_ECOLOGY_PROFILES = Object.freeze({
  homeworld: Object.freeze({
    planetId: 'homeworld',
    particles: Object.freeze([
      Object.freeze({
        kindId: 1,
        name: 'hw_ember',
        usesPool: true,
        layers: ['L1', 'L2'],
        emitRateHigh: 5.0,
        lifeRangeSec: [1.4, 2.6],
        vxRange: [-6, 6],
        vyRange: [-22, -12],
        gravity: -4,
        windAmp: 9,
        colors: ['#fff2a8', '#ffaa44', '#ff6e2a'],
      }),
      Object.freeze({
        kindId: 2,
        name: 'hw_firefly',
        usesPool: true,
        layers: ['L1'],
        emitRateHigh: 2.5,
        nightEmitRateHigh: 4.5,
        lifeRangeSec: [3.2, 5.4],
        vxRange: [-5, 5],
        vyRange: [-3, 3],
        gravity: 0,
        windAmp: 8,
        colors: ['#d8ff98', '#9ef2b8', '#ffe88c'],
      }),
      Object.freeze({
        kindId: 3,
        name: 'hw_grass_blade',
        usesPool: false, // anchored to GRASS surface pixels, does not consume 64-slot pool
        layers: ['L1'],
        maxVisibleHigh: 36,
        lifeRangeSec: [Infinity, Infinity],
        vxRange: [0, 0],
        vyRange: [0, 0],
        gravity: 0,
        windAmp: 1,
        colors: ['#74c478', '#9ce08c'],
      }),
    ]),
  }),
  hourglass: Object.freeze({
    planetId: 'hourglass',
    particles: Object.freeze([
      Object.freeze({
        kindId: 4,
        name: 'hg_sand_streak',
        usesPool: true,
        layers: ['L1', 'L2'],
        emitRateHigh: 8.5,
        surgeMultiplier: 1.4,
        lifeRangeSec: [1.1, 2.0],
        vxRange: [28, 46],
        vyRange: [6, 14],
        gravity: 18,
        eastWindAccel: 12,
        colors: ['#ffe8ad', '#f5c878', '#d99e4e'],
      }),
      Object.freeze({
        kindId: 5,
        name: 'hg_heat_shimmer',
        usesPool: true,
        layers: ['L1', 'L4', 'L5'],
        emitRateHigh: 3.5,
        lifeRangeSec: [1.6, 2.5],
        vxRange: [-4, 4],
        vyRange: [-18, -10],
        gravity: -6,
        windAmp: 6,
        colors: ['#fff2c4', '#ffd070'],
      }),
    ]),
  }),
  comet: Object.freeze({
    planetId: 'comet',
    particles: Object.freeze([
      Object.freeze({
        kindId: 6,
        name: 'cm_aurora_mote',
        usesPool: true,
        layers: ['L1', 'L2'],
        emitRateHigh: 4.0,
        lifeRangeSec: [2.8, 4.6],
        vxRange: [-6, 6],
        vyRange: [-9, -4],
        gravity: 0,
        windAmp: 7,
        colors: ['#6ef2ff', '#7affcf', '#b89eff'],
      }),
      Object.freeze({
        kindId: 7,
        name: 'cm_snow_crystal',
        usesPool: true,
        layers: ['L1', 'L2'],
        emitRateHigh: 7.5,
        lifeRangeSec: [2.4, 4.2],
        vxRange: [-10, -2],
        vyRange: [6, 14],
        gravity: 4,
        windAmp: 8,
        colors: ['#f0ffff', '#a8eeff', '#cce2ff'],
      }),
    ]),
  }),
  hollow: Object.freeze({
    planetId: 'hollow',
    particles: Object.freeze([
      Object.freeze({
        kindId: 8,
        name: 'hl_rune_spark',
        usesPool: true,
        layers: ['L1', 'L2', 'L3', 'L4', 'L5'],
        emitRateHigh: 6.0,
        collapseMultiplier: 1.5,
        lifeRangeSec: [2.0, 3.8],
        vxRange: [-5, 5],
        vyRange: [-20, -10],
        gravity: -12,
        windAmp: 0,
        colors: ['#ffe48a', '#d69eff', '#ff9648'],
      }),
      Object.freeze({
        kindId: 9,
        name: 'hl_core_pulse_ring',
        usesPool: true,
        layers: ['L2', 'L5'],
        emitRateHigh: 0.65,
        lifeRangeSec: [1.4, 1.4],
        vxRange: [0, 0],
        vyRange: [0, 0],
        gravity: 0,
        ringRadiusRange: [4, 34],
        colors: ['#d69eff', '#ffe480', '#9cf8ff'],
      }),
    ]),
  }),
});

export const ECO_DOF_TABLE = Object.freeze({
  '-2': Object.freeze({ deltaZ: -2, alpha: 0.36, nearAlpha: 0.08, parallax: 1.16, sizeScale: 1.25, fogMix: 0.0, pass: 5 }),
  '-1': Object.freeze({ deltaZ: -1, alpha: 0.62, nearAlpha: 0.15, parallax: 1.08, sizeScale: 1.12, fogMix: 0.0, pass: 4 }),
  '0': Object.freeze({ deltaZ: 0, alpha: 1.0, nearAlpha: 1.0, parallax: 1.0, sizeScale: 1.0, fogMix: 0.0, pass: 3 }),
  '1': Object.freeze({ deltaZ: 1, alpha: 0.58, nearAlpha: 0.58, parallax: 0.92, sizeScale: 0.94, fogMix: 0.32, pass: 2 }),
  '2': Object.freeze({ deltaZ: 2, alpha: 0.3, nearAlpha: 0.3, parallax: 0.84, sizeScale: 0.88, fogMix: 0.58, pass: 1 }),
});

export function computeEcoParticleDepthBlend(particleZ, activeZ, playerDistPx = Infinity, qualityKey = 'high') {
  const budget = ECO_QUALITY_BUDGETS[qualityKey] ?? ECO_QUALITY_BUDGETS.high;
  const deltaZ = Math.round(particleZ - activeZ);
  if (deltaZ < budget.minDeltaZ || deltaZ > budget.maxDeltaZ) {
    return { visible: false, deltaZ, alpha: 0, parallax: 0, sizeScale: 0, fogMix: 0, pass: 0 };
  }
  const spec = ECO_DOF_TABLE[String(deltaZ)];
  if (!spec) {
    return { visible: false, deltaZ, alpha: 0, parallax: 0, sizeScale: 0, fogMix: 0, pass: 0 };
  }

  let alpha = spec.alpha;
  if (deltaZ < 0) {
    const dist = Math.max(0, Number.isFinite(playerDistPx) ? playerDistPx : Infinity);
    const t = Math.min(1, dist / 56);
    alpha = spec.nearAlpha + (spec.alpha - spec.nearAlpha) * t;
  }

  return {
    visible: true,
    deltaZ,
    alpha,
    parallax: spec.parallax,
    sizeScale: spec.sizeScale,
    fogMix: spec.fogMix,
    pass: spec.pass,
  };
}

export function createEcologyParticlePool({ quality = 'high' } = {}) {
  const buffers = {
    x: new Float32Array(MAX_ECO_PARTICLES),
    y: new Float32Array(MAX_ECO_PARTICLES),
    vx: new Float32Array(MAX_ECO_PARTICLES),
    vy: new Float32Array(MAX_ECO_PARTICLES),
    z: new Uint8Array(MAX_ECO_PARTICLES),
    life: new Float32Array(MAX_ECO_PARTICLES),
    maxLife: new Float32Array(MAX_ECO_PARTICLES),
    kind: new Uint8Array(MAX_ECO_PARTICLES),
    colorIdx: new Uint8Array(MAX_ECO_PARTICLES),
    size: new Uint8Array(MAX_ECO_PARTICLES),
    phase: new Uint8Array(MAX_ECO_PARTICLES),
  };

  let count = 0;
  let qualityKey = ECO_QUALITY_BUDGETS[quality] ? quality : 'high';
  let activeCap = ECO_QUALITY_BUDGETS[qualityKey].maxActiveParticles;
  let totalSpawned = 0;
  let totalRecycled = 0;

  function setQuality(nextQuality) {
    const key = ECO_QUALITY_BUDGETS[nextQuality] ? nextQuality : 'high';
    qualityKey = key;
    activeCap = ECO_QUALITY_BUDGETS[key].maxActiveParticles;
    if (count > activeCap) {
      totalRecycled += count - activeCap;
      count = activeCap;
    }
    return getState();
  }

  function spawn({ x, y, vx = 0, vy = 0, z = 2, life = 1.5, kind = 1, colorIdx = 0, size = 1, phase = 0 }) {
    if (count >= activeCap || count >= MAX_ECO_PARTICLES) {
      return false;
    }
    const i = count++;
    buffers.x[i] = Number.isFinite(x) ? x : 0;
    buffers.y[i] = Number.isFinite(y) ? y : 0;
    buffers.vx[i] = Number.isFinite(vx) ? vx : 0;
    buffers.vy[i] = Number.isFinite(vy) ? vy : 0;
    buffers.z[i] = Math.max(0, Math.min(4, Math.round(Number.isFinite(z) ? z : 2)));
    const safeLife = Math.max(0.05, Number.isFinite(life) ? life : 1.0);
    buffers.life[i] = safeLife;
    buffers.maxLife[i] = safeLife;
    buffers.kind[i] = kind & 0xff;
    buffers.colorIdx[i] = colorIdx & 0xff;
    buffers.size[i] = Math.max(1, size | 0) & 0xff;
    buffers.phase[i] = phase & 0xff;
    totalSpawned++;
    return true;
  }

  function swapRemove(i) {
    const last = --count;
    if (i !== last) {
      buffers.x[i] = buffers.x[last];
      buffers.y[i] = buffers.y[last];
      buffers.vx[i] = buffers.vx[last];
      buffers.vy[i] = buffers.vy[last];
      buffers.z[i] = buffers.z[last];
      buffers.life[i] = buffers.life[last];
      buffers.maxLife[i] = buffers.maxLife[last];
      buffers.kind[i] = buffers.kind[last];
      buffers.colorIdx[i] = buffers.colorIdx[last];
      buffers.size[i] = buffers.size[last];
      buffers.phase[i] = buffers.phase[last];
    }
    totalRecycled++;
  }

  function update(dtSec, gravity = 0) {
    const dt = Math.max(0, Math.min(0.05, Number.isFinite(dtSec) ? dtSec : 0));
    let i = 0;
    while (i < count) {
      const rem = buffers.life[i] - dt;
      if (rem <= 1e-6) {
        swapRemove(i);
        continue;
      }
      buffers.life[i] = rem;
      buffers.vy[i] += gravity * dt;
      buffers.x[i] += buffers.vx[i] * dt;
      buffers.y[i] += buffers.vy[i] * dt;
      i++;
    }
  }

  function renderIntoOverlayCommands(activeZ, playerX, playerY, outCommands) {
    let written = 0;
    for (let pass = 1; pass <= 5; pass++) {
      for (let i = 0; i < count; i++) {
        const dx = buffers.x[i] - playerX;
        const dy = buffers.y[i] - playerY;
        const dist = Math.hypot(dx, dy);
        const blend = computeEcoParticleDepthBlend(buffers.z[i], activeZ, dist, qualityKey);
        if (!blend.visible || blend.pass !== pass) continue;
        const lifeRatio = buffers.maxLife[i] > 0 ? buffers.life[i] / buffers.maxLife[i] : 0;
        const cmd = outCommands[written];
        if (cmd) {
          cmd.x = buffers.x[i];
          cmd.y = buffers.y[i];
          cmd.alpha = blend.alpha * Math.min(1, lifeRatio * 2);
          cmd.parallax = blend.parallax;
          cmd.sizeScale = blend.sizeScale;
          cmd.pass = pass;
          cmd.kind = buffers.kind[i];
          written++;
        }
      }
    }
    return written;
  }

  function getState() {
    return {
      capacity: MAX_ECO_PARTICLES,
      qualityKey,
      activeCap,
      count,
      totalSpawned,
      totalRecycled,
      budget: ECO_QUALITY_BUDGETS[qualityKey],
    };
  }

  return { buffers, spawn, update, setQuality, renderIntoOverlayCommands, getState };
}

// ============================================================================
// 3. Release-Grade Game Feel (Juice) & Micro-Interaction State Machines
//    Strictly aligned with docs/v2.0-visual-juice-and-feel-spec.md (§3.1–3.3)
// ============================================================================
export const FOOTSTEP_MATERIAL_TABLE = Object.freeze({
  [MATERIAL.GRASS]: Object.freeze({
    group: 'grass',
    sfxId: 'sfx_footstep_earth',
    rateMin: 0.96,
    rateMax: 1.06,
    gain: 0.3,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 8 }),
    colors: Object.freeze(['#7cd882', '#4ea658', '#8a6c52']),
  }),
  [MATERIAL.SOIL]: Object.freeze({
    group: 'soil_wood',
    sfxId: 'sfx_footstep_earth',
    rateMin: 0.88,
    rateMax: 0.98,
    gain: 0.32,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 8 }),
    colors: Object.freeze(['#a68268', '#785c48', '#c49a6c']),
  }),
  [MATERIAL.WOOD]: Object.freeze({
    group: 'soil_wood',
    sfxId: 'sfx_footstep_earth',
    rateMin: 1.04,
    rateMax: 1.12,
    gain: 0.34,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 8 }),
    colors: Object.freeze(['#a68268', '#785c48', '#c49a6c']),
  }),
  [MATERIAL.SAND]: Object.freeze({
    group: 'sand',
    sfxId: 'sfx_footstep_earth',
    rateMin: 0.82,
    rateMax: 0.92,
    gain: 0.32,
    particles: Object.freeze({ step: 3, medium: 6, heavy: 10 }),
    colors: Object.freeze(['#ffe498', '#e6b85c', '#c49042']),
  }),
  [MATERIAL.THIN_ICE]: Object.freeze({
    group: 'ice',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 1.08,
    rateMax: 1.2,
    gain: 0.38,
    particles: Object.freeze({ step: 3, medium: 6, heavy: 10 }),
    colors: Object.freeze(['#f0ffff', '#8ef0ff', '#7cb8e8']),
  }),
  [MATERIAL.THICK_ICE]: Object.freeze({
    group: 'ice',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 1.08,
    rateMax: 1.2,
    gain: 0.38,
    particles: Object.freeze({ step: 3, medium: 6, heavy: 10 }),
    colors: Object.freeze(['#f0ffff', '#8ef0ff', '#7cb8e8']),
  }),
  [MATERIAL.BEDROCK]: Object.freeze({
    group: 'stone',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 0.92,
    rateMax: 1.04,
    gain: 0.36,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 9 }),
    colors: Object.freeze(['#9aa8c4', '#6c7894', '#ffd87a']),
  }),
  [MATERIAL.RUIN_STONE]: Object.freeze({
    group: 'stone',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 0.92,
    rateMax: 1.04,
    gain: 0.36,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 9 }),
    colors: Object.freeze(['#9aa8c4', '#6c7894', '#ffd87a']),
  }),
  [MATERIAL.BASALT]: Object.freeze({
    group: 'stone',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 0.92,
    rateMax: 1.04,
    gain: 0.36,
    particles: Object.freeze({ step: 2, medium: 5, heavy: 9 }),
    colors: Object.freeze(['#9aa8c4', '#6c7894', '#ffd87a']),
  }),
  [MATERIAL.CRUMBLING_STONE]: Object.freeze({
    group: 'crumbling',
    sfxId: 'sfx_footstep_crystal',
    rateMin: 0.82,
    rateMax: 0.92,
    gain: 0.36,
    particles: Object.freeze({ step: 3, medium: 7, heavy: 12 }),
    colors: Object.freeze(['#a878d8', '#ff9642', '#ffe088']),
  }),
  [MATERIAL.WATER]: Object.freeze({
    group: 'water',
    sfxId: 'sfx_footstep_earth',
    rateMin: 1.08,
    rateMax: 1.18,
    gain: 0.34,
    particles: Object.freeze({ step: 3, medium: 7, heavy: 11 }),
    colors: Object.freeze(['#d8ffff', '#68d8ff', '#38a8e8']),
  }),
});

export function resolveFootstepFeedback(material, { impact = 'step', jitterUnit = 0.5 } = {}) {
  const entry = FOOTSTEP_MATERIAL_TABLE[material] ?? FOOTSTEP_MATERIAL_TABLE[MATERIAL.BEDROCK];
  const u = Number.isFinite(jitterUnit) ? Math.max(0, Math.min(1, jitterUnit)) : 0.5;
  const playbackRate = entry.rateMin + (entry.rateMax - entry.rateMin) * u;
  const tier = impact === 'heavy' || impact === 'medium' ? impact : 'step';
  return {
    group: entry.group,
    sfxId: entry.sfxId,
    playbackRate,
    gain: entry.gain,
    particleCount: entry.particles[tier],
    colors: entry.colors,
  };
}

export const JUICE_CONSTANTS = Object.freeze({
  SEAL_UNLOCK_HITSTOP_MS: 40,
  SEAL_UNLOCK_HITSTOP_REDUCED_MS: 24,
  HEAVY_LAND_HITSTOP_MS: 16,
  SLICE_RIPPLE_DURATION_MS: 160,
  SLICE_RIPPLE_RADIUS_START: 3,
  SLICE_RIPPLE_RADIUS_END: 20,
  SLICE_RIPPLE_ALPHA_START: 0.85,
  SLICE_SCALE_DELTA: 0.06,
  SLICE_ZOOM_DELTA: 0.022,
  BLOCKED_PROBE_LIMIT: 0.22,
  BLOCKED_SPRING_K: 18,
  BLOCKED_OMEGA: 28,
  BLOCKED_REBOUND_MS: 180,
  BLOCKED_SFX_COOLDOWN_MS: 260,
  SUPERNOVA_VIGNETTE_WINDOW_SEC: 20,
  SUPERNOVA_BPM_MIN: 66,
  SUPERNOVA_BPM_MAX: 132,
  SUPERNOVA_LUB_DUB_GAP_MS: 140,
  SUPERNOVA_DUB_RATIO: 0.62,
  SUPERNOVA_SHAKE_WINDOW_SEC: 6,
});

export function createHitstopController({ reducedMotion = false } = {}) {
  let remainingMs = 0;
  let triggerCount = 0;
  const maxCeilingMs = reducedMotion
    ? JUICE_CONSTANTS.SEAL_UNLOCK_HITSTOP_REDUCED_MS
    : JUICE_CONSTANTS.SEAL_UNLOCK_HITSTOP_MS;

  function trigger(kind = 'seal_unlock') {
    let dur = 0;
    if (kind === 'seal_unlock') {
      dur = reducedMotion
        ? JUICE_CONSTANTS.SEAL_UNLOCK_HITSTOP_REDUCED_MS
        : JUICE_CONSTANTS.SEAL_UNLOCK_HITSTOP_MS;
    } else if (kind === 'heavy_land') {
      dur = reducedMotion ? 0 : JUICE_CONSTANTS.HEAVY_LAND_HITSTOP_MS;
    }
    if (dur <= 0) return { accepted: false, remainingMs };
    // Strict non-stacking cap: never accumulates past single-event duration
    remainingMs = Math.min(maxCeilingMs, Math.max(remainingMs, dur));
    triggerCount++;
    return { accepted: true, remainingMs };
  }

  function step(rawDtMs) {
    const dt = Math.max(0, Number.isFinite(rawDtMs) ? rawDtMs : 0);
    if (remainingMs <= 0) {
      return { frozen: false, physicsDtMs: dt, visualDtMs: dt, remainingMs: 0 };
    }
    if (dt < remainingMs) {
      remainingMs -= dt;
      return { frozen: true, physicsDtMs: 0, visualDtMs: dt, remainingMs };
    }
    const leftover = dt - remainingMs;
    remainingMs = 0;
    return { frozen: false, physicsDtMs: leftover, visualDtMs: dt, remainingMs: 0 };
  }

  return { trigger, step, getState: () => ({ remainingMs, triggerCount, maxCeilingMs }) };
}

export function createSliceFeedbackController({ reducedMotion = false, shakeIntensity = 1 } = {}) {
  const effectiveShake = reducedMotion ? 0 : Math.max(0, Math.min(1, Number.isFinite(shakeIntensity) ? shakeIntensity : 1));
  let rippleActive = false;
  let rippleElapsedMs = 0;
  let rippleDir = 1; // +1 = Z+ inward, -1 = Z- outward

  let blockedActive = false;
  let blockedElapsedMs = 0;
  let blockedDir = 1;
  let blockedSfxCooldownMs = 0;
  let probeOffset = 0;

  function triggerSuccessShift(zDir) {
    const dir = zDir >= 0 ? 1 : -1;
    rippleActive = true;
    rippleElapsedMs = 0;
    rippleDir = dir;
    return {
      sfxId: dir > 0 ? 'sfx_slice_in' : 'sfx_slice_out',
      particles: 8,
      shakePx: 0.6 * effectiveShake,
      shakeMs: 120,
      durationMs: JUICE_CONSTANTS.SLICE_RIPPLE_DURATION_MS,
    };
  }

  function pushBlockedProbe(zDir, dtSec) {
    const dir = zDir >= 0 ? 1 : -1;
    const dt = Math.max(0, Math.min(0.05, Number.isFinite(dtSec) ? dtSec : 0));
    blockedActive = false;
    blockedDir = dir;
    const next = probeOffset + dir * 1.45 * dt;
    const lim = JUICE_CONSTANTS.BLOCKED_PROBE_LIMIT;
    probeOffset = Math.max(-lim, Math.min(lim, next));
    return { probeOffset, clamped: Math.abs(probeOffset) >= lim - 1e-9 };
  }

  function triggerBlockedRebound(zDir) {
    const dir = zDir >= 0 ? 1 : -1;
    blockedActive = true;
    blockedElapsedMs = 0;
    blockedDir = dir;
    probeOffset = dir * JUICE_CONSTANTS.BLOCKED_PROBE_LIMIT;
    const sfxPlayed = blockedSfxCooldownMs <= 0;
    if (sfxPlayed) {
      blockedSfxCooldownMs = JUICE_CONSTANTS.BLOCKED_SFX_COOLDOWN_MS;
    }
    return {
      sfxId: 'sfx_slice_blocked',
      sfxPlayed,
      flashColor: '#ff5c6e',
      flashDurationMs: JUICE_CONSTANTS.BLOCKED_REBOUND_MS,
      shakePx: 1.2 * effectiveShake,
      shakeMs: 90,
    };
  }

  function evaluateBlockedReboundOffset(elapsedMs, dir = 1) {
    if (elapsedMs >= JUICE_CONSTANTS.BLOCKED_REBOUND_MS) return 0;
    const tSec = Math.max(0, elapsedMs) / 1000;
    return (
      dir *
      JUICE_CONSTANTS.BLOCKED_PROBE_LIMIT *
      Math.exp(-JUICE_CONSTANTS.BLOCKED_SPRING_K * tSec) *
      Math.cos(JUICE_CONSTANTS.BLOCKED_OMEGA * tSec)
    );
  }

  function step(dtMs) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    blockedSfxCooldownMs = Math.max(0, blockedSfxCooldownMs - dt);

    let ripple = { active: false, radiusPx: 0, alpha: 0, actorScale: 1, zoomDelta: 0 };
    if (rippleActive) {
      rippleElapsedMs += dt;
      if (rippleElapsedMs >= JUICE_CONSTANTS.SLICE_RIPPLE_DURATION_MS) {
        rippleActive = false;
        rippleElapsedMs = JUICE_CONSTANTS.SLICE_RIPPLE_DURATION_MS;
      } else {
        const u = rippleElapsedMs / JUICE_CONSTANTS.SLICE_RIPPLE_DURATION_MS;
        const easeOutQuad = 1 - (1 - u) * (1 - u);
        const radiusPx =
          JUICE_CONSTANTS.SLICE_RIPPLE_RADIUS_START +
          (JUICE_CONSTANTS.SLICE_RIPPLE_RADIUS_END - JUICE_CONSTANTS.SLICE_RIPPLE_RADIUS_START) * easeOutQuad;
        const alpha = JUICE_CONSTANTS.SLICE_RIPPLE_ALPHA_START * (1 - u);
        // Spec §3.2: inward Z+ shrinks 1.00->0.94->1.00, outward Z- expands 1.00->1.06->1.00
        const actorScale = 1.0 - rippleDir * JUICE_CONSTANTS.SLICE_SCALE_DELTA * Math.sin(Math.PI * u);
        const zoomDelta =
          reducedMotion || effectiveShake === 0
            ? 0
            : -rippleDir * JUICE_CONSTANTS.SLICE_ZOOM_DELTA * (1 - u) * (1 - u);
        ripple = { active: true, radiusPx, alpha, actorScale, zoomDelta };
      }
    }

    let blockedFlashAlpha = 0;
    if (blockedActive) {
      blockedElapsedMs += dt;
      if (blockedElapsedMs >= JUICE_CONSTANTS.BLOCKED_REBOUND_MS) {
        blockedActive = false;
        probeOffset = 0;
        blockedFlashAlpha = 0;
      } else {
        probeOffset = evaluateBlockedReboundOffset(blockedElapsedMs, blockedDir);
        blockedFlashAlpha = 0.8 * (1 - blockedElapsedMs / JUICE_CONSTANTS.BLOCKED_REBOUND_MS);
      }
    }

    return {
      ripple,
      blocked: {
        active: blockedActive,
        offset: probeOffset,
        flashAlpha: blockedFlashAlpha,
        sfxCooldownMs: blockedSfxCooldownMs,
      },
    };
  }

  return { triggerSuccessShift, pushBlockedProbe, triggerBlockedRebound, evaluateBlockedReboundOffset, step };
}

/**
 * Evaluates Supernova last-20s heartbeat vignette BPM, lub-dub / reducedMotion alpha & shake.
 */
export function evaluateSupernovaVignette({
  loopState = 'ACTIVE',
  remainingSec = 20,
  beatPhaseMs = 0,
  reducedMotion = false,
  shakeIntensity = 1,
}) {
  if (loopState !== 'ACTIVE' || !Number.isFinite(remainingSec) || remainingSec > JUICE_CONSTANTS.SUPERNOVA_VIGNETTE_WINDOW_SEC) {
    return { active: false, bpm: 0, beatPeriodMs: 0, alpha: 0, shakePx: 0, pulsing: false };
  }

  const rem = Math.max(0, Math.min(JUICE_CONSTANTS.SUPERNOVA_VIGNETTE_WINDOW_SEC, remainingSec));
  const urgency = 1 - rem / JUICE_CONSTANTS.SUPERNOVA_VIGNETTE_WINDOW_SEC; // 0 at 20s -> 1 at 0s
  const bpm =
    JUICE_CONSTANTS.SUPERNOVA_BPM_MIN +
    urgency * (JUICE_CONSTANTS.SUPERNOVA_BPM_MAX - JUICE_CONSTANTS.SUPERNOVA_BPM_MIN);
  const beatPeriodMs = 60000 / bpm;

  if (reducedMotion) {
    // Spec §3.3 photosensitivity protection: zero periodic pulse, smooth linear 0.06 -> 0.24 ramp, zero shake
    const alpha = 0.06 + urgency * (0.24 - 0.06);
    return { active: true, bpm, beatPeriodMs, alpha, shakePx: 0, pulsing: false };
  }

  const aMax = 0.14 + urgency * (0.38 - 0.14);
  const localMs = ((beatPhaseMs % beatPeriodMs) + beatPeriodMs) % beatPeriodMs;

  // Dual-peak lub-dub envelope: primary peak at 0ms (decay 110ms), secondary peak at 140ms (0.62*aMax, decay 100ms)
  const lub = localMs < 110 ? aMax * (1 - localMs / 110) : 0;
  const dubDelta = localMs - JUICE_CONSTANTS.SUPERNOVA_LUB_DUB_GAP_MS;
  const dub = dubDelta >= 0 && dubDelta < 100 ? aMax * JUICE_CONSTANTS.SUPERNOVA_DUB_RATIO * (1 - dubDelta / 100) : 0;
  const alpha = Math.max(lub, dub);

  const effShake = Math.max(0, Math.min(1, Number.isFinite(shakeIntensity) ? shakeIntensity : 1));
  let shakePx = 0;
  if (rem <= JUICE_CONSTANTS.SUPERNOVA_SHAKE_WINDOW_SEC && localMs < 110) {
    const finalUrgency = 1 - rem / JUICE_CONSTANTS.SUPERNOVA_SHAKE_WINDOW_SEC;
    const peakShake = 0.8 + finalUrgency * (1.8 - 0.8);
    const decay = 1 - localMs / 110;
    shakePx = peakShake * decay * decay * effShake;
  }

  return { active: true, bpm, beatPeriodMs, alpha, aMax, shakePx, pulsing: true };
}

export function evaluateLandingSquash({ impact = 'light', reducedMotion = false, shakeIntensity = 1 }) {
  const effShake = reducedMotion ? 0 : Math.max(0, Math.min(1, Number.isFinite(shakeIntensity) ? shakeIntensity : 1));
  if (impact === 'heavy') {
    return {
      scaleX: reducedMotion ? 1.08 : 1.24,
      scaleY: reducedMotion ? 0.92 : 0.78,
      recoverMs: 160,
      hitstopMs: reducedMotion ? 0 : JUICE_CONSTANTS.HEAVY_LAND_HITSTOP_MS,
      shakePx: 2.5 * effShake,
      shakeMs: 130,
    };
  }
  if (impact === 'medium') {
    return {
      scaleX: reducedMotion ? 1.08 : 1.16,
      scaleY: reducedMotion ? 0.92 : 0.84,
      recoverMs: 120,
      hitstopMs: 0,
      shakePx: 1.0 * effShake,
      shakeMs: 75,
    };
  }
  return {
    scaleX: reducedMotion ? 1.04 : 1.08,
    scaleY: reducedMotion ? 0.96 : 0.92,
    recoverMs: 90,
    hitstopMs: 0,
    shakePx: 0,
    shakeMs: 0,
  };
}

// ============================================================================
// 4. Wave 3 Reactive Voice Cooldown Scheduler & Landmark / Audio Adaptive Hooks
//    Strictly aligned with docs/v2.0-visual-juice-and-feel-spec.md (§4.1–4.3)
// ============================================================================
export const REACTIVE_VOICE_COOLDOWN_MS = 45_000;
export const REACTIVE_VOICE_MAX_PER_LOOP = 3;

export const WAVE3_REACTIVE_VOICE_IDS = Object.freeze([
  'ella_react_abyss',
  'radio_react_overcharge',
  'ella_react_z_shortcut',
  'radio_react_hazard_shift',
  'echo_react_hollow_collapse',
  'ella_react_golden_resonance',
]);

export const WAVE3_AMBIENT_IDS = Object.freeze([
  'amb_campfire',
  'amb_desert_wind',
  'amb_ice_cavern',
  'amb_core_hum',
]);

export const WAVE3_LANDMARK_IDS = Object.freeze([
  'prop_landmark_campfire_altar',
  'prop_landmark_obs_telescope',
  'prop_landmark_hourglass_stele',
  'prop_landmark_frost_gate',
  'prop_landmark_core_ring_pedestal',
  'prop_landmark_z_portal_arch',
]);

export const WAVE3_ASSET_BUDGETS = Object.freeze({
  LANDMARK_COUNT: 6,
  LANDMARK_MAX_BYTES: 180 * 1024,      // 180 KiB per landmark PNG/WebP (§4.1)
  LANDMARK_TOTAL_MAX_BYTES: 800 * 1024, // 800 KiB total for 6 landmarks (§4.1)
  LANDMARK_MAX_DIM_PX: 1024,
  AMBIENT_COUNT: 4,
  AMBIENT_MAX_BYTES: 220 * 1024,       // 220 KiB per ambient bed (§4.2)
  REACTIVE_VOICE_COUNT: 6,
  REACTIVE_VOICE_MAX_BYTES: 80 * 1024, // 80 KiB hard budget aligned with assets.test.mjs
});

export const REACTIVE_VOICE_CATALOG = Object.freeze({
  // High-priority main voices for non-conflict verification
  ending_true: { priority: 0, reactive: false, durationMs: 6870, lockChannel: true },
  radio_supernova: { priority: 1, reactive: false, durationMs: 5020 },
  radio_core: { priority: 2, reactive: false, durationMs: 4960 },
  echo_statue: { priority: 3, reactive: false, durationMs: 5530 },
  ella_welcome: { priority: 4, reactive: false, durationMs: 4290 },
  // Wave 3 reactive short voices (§4.3)
  ella_react_abyss: { priority: 3.5, reactive: true, durationMs: 4600, perLoopCap: 1 },
  radio_react_overcharge: { priority: 3.5, reactive: true, durationMs: 4800, perLoopCap: 1 },
  ella_react_z_shortcut: { priority: 3.5, reactive: true, durationMs: 4800, crossLoopOnce: true },
  radio_react_hazard_shift: { priority: 3.5, reactive: true, durationMs: 4700, perLoopCap: 1 },
  echo_react_hollow_collapse: { priority: 3.0, reactive: true, durationMs: 5100, perLoopCap: 1 },
  ella_react_golden_resonance: { priority: 3.5, reactive: true, durationMs: 5400, crossLoopOnce: true },
});

export function createReactiveVoiceScheduler({
  initialLoopId = 1,
  globalCooldownMs = REACTIVE_VOICE_COOLDOWN_MS,
  maxReactivePerLoop = REACTIVE_VOICE_MAX_PER_LOOP,
} = {}) {
  let loopId = initialLoopId;
  let nowMs = 0;
  let currentVoice = null;
  let lastReactiveTriggerMs = -Infinity;
  let reactivePlayedThisLoop = 0;
  const playedThisLoop = new Set();
  const playedCrossLoopMilestones = new Set();

  function tick(dtMs) {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    nowMs += dt;
    if (currentVoice && nowMs >= currentVoice.endMs) {
      currentVoice = null;
    }
    return getState();
  }

  function trigger(voiceId) {
    const spec = REACTIVE_VOICE_CATALOG[voiceId];
    if (!spec) {
      return { accepted: false, reason: 'unknown_voice', activeVoiceId: currentVoice?.id ?? null };
    }

    // Priority check against currently playing voice BEFORE burning any reactive quota/cooldown
    if (currentVoice) {
      if (currentVoice.lockChannel) {
        return { accepted: false, reason: 'channel_locked', activeVoiceId: currentVoice.id };
      }
      if (spec.priority >= currentVoice.priority) {
        return { accepted: false, reason: 'lower_priority_rejected', activeVoiceId: currentVoice.id };
      }
    }

    if (spec.reactive) {
      if (spec.crossLoopOnce && playedCrossLoopMilestones.has(voiceId)) {
        return { accepted: false, reason: 'cross_loop_milestone_consumed', activeVoiceId: currentVoice?.id ?? null };
      }
      if (spec.perLoopCap && playedThisLoop.has(voiceId)) {
        return { accepted: false, reason: 'duplicate_in_loop', activeVoiceId: currentVoice?.id ?? null };
      }
      if (reactivePlayedThisLoop >= maxReactivePerLoop) {
        return { accepted: false, reason: 'loop_reactive_cap_reached', activeVoiceId: currentVoice?.id ?? null };
      }
      if (nowMs - lastReactiveTriggerMs < globalCooldownMs) {
        return {
          accepted: false,
          reason: 'global_reactive_cooldown',
          cooldownRemainingMs: globalCooldownMs - (nowMs - lastReactiveTriggerMs),
          activeVoiceId: currentVoice?.id ?? null,
        };
      }
    }

    const preemptedId = currentVoice?.id ?? null;
    currentVoice = {
      id: voiceId,
      priority: spec.priority,
      reactive: spec.reactive,
      startMs: nowMs,
      endMs: nowMs + spec.durationMs,
      lockChannel: Boolean(spec.lockChannel),
    };

    if (spec.reactive) {
      reactivePlayedThisLoop++;
      lastReactiveTriggerMs = nowMs;
      playedThisLoop.add(voiceId);
      if (spec.crossLoopOnce) {
        playedCrossLoopMilestones.add(voiceId);
      }
    }

    return {
      accepted: true,
      reason: 'playing',
      activeVoiceId: voiceId,
      preemptedId,
      fadeOutPrevMs: preemptedId ? 60 : 0,
    };
  }

  function resetLoop(nextLoopId = loopId + 1) {
    loopId = nextLoopId;
    currentVoice = null;
    reactivePlayedThisLoop = 0;
    lastReactiveTriggerMs = -Infinity;
    playedThisLoop.clear();
  }

  function getState() {
    return {
      loopId,
      nowMs,
      activeVoiceId: currentVoice?.id ?? null,
      activePriority: currentVoice?.priority ?? null,
      reactivePlayedThisLoop,
      remainingReactiveQuota: Math.max(0, maxReactivePerLoop - reactivePlayedThisLoop),
      globalCooldownRemainingMs:
        Number.isFinite(lastReactiveTriggerMs)
          ? Math.max(0, globalCooldownMs - (nowMs - lastReactiveTriggerMs))
          : 0,
      crossLoopMilestones: [...playedCrossLoopMilestones],
    };
  }

  return { trigger, tick, resetLoop, getState };
}

// ============================================================================
// Binary Format Header Validators (PNG / WebP / MP3) for Adaptive Hooks
// ============================================================================
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isValidPNG(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return false;
  if (!buf.subarray(0, 8).equals(PNG_SIG)) return false;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return false;
  return buf.readUInt32BE(16) > 0 && buf.readUInt32BE(20) > 0;
}

export function parsePNGDimensions(buf) {
  if (!isValidPNG(buf)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export function isValidWebP(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return false;
  if (buf.toString('ascii', 8, 12) !== 'WEBP') return false;
  const riffSize = buf.readUInt32LE(4);
  if (riffSize < 8 || riffSize + 8 > buf.length + 1) return false;
  const fourCC = buf.toString('ascii', 12, 16);
  return fourCC === 'VP8 ' || fourCC === 'VP8L' || fourCC === 'VP8X';
}

export function parseWebPDimensions(buf) {
  if (!isValidWebP(buf)) return null;
  const fourCC = buf.toString('ascii', 12, 16);
  if (fourCC === 'VP8 ' && buf.length >= 30) {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (fourCC === 'VP8L' && buf.length >= 25) {
    if (buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (fourCC === 'VP8X' && buf.length >= 30) {
    return {
      width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
      height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
    };
  }
  return null;
}

export function isValidImage(buf, filename = '') {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return isValidPNG(buf);
  if (lower.endsWith('.webp')) return isValidWebP(buf);
  return isValidPNG(buf) || isValidWebP(buf);
}

export function parseImageDims(buf, filename = '') {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return parsePNGDimensions(buf);
  if (lower.endsWith('.webp')) return parseWebPDimensions(buf);
  return parsePNGDimensions(buf) || parseWebPDimensions(buf);
}

export function hasMpegFrameSync(buf, offset = 0) {
  if (!Buffer.isBuffer(buf) || offset < 0 || offset + 2 > buf.length) return false;
  const b0 = buf[offset];
  const b1 = buf[offset + 1];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return false;
  return (b1 & 0x18) !== 0x08 && (b1 & 0x06) !== 0x00;
}

export function isValidMP3(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    if (buf.length < 10) return false;
    if ((buf[6] & 0x80) || (buf[7] & 0x80) || (buf[8] & 0x80) || (buf[9] & 0x80)) {
      return false;
    }
    const tagSize =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    const hasFooter = (buf[5] & 0x10) !== 0;
    const payloadOffset = 10 + tagSize + (hasFooter ? 10 : 0);
    if (payloadOffset >= buf.length) return false;
    const scanEnd = Math.min(buf.length - 2, payloadOffset + 64);
    for (let i = payloadOffset; i <= scanEnd; i++) {
      if (hasMpegFrameSync(buf, i)) return true;
    }
    return false;
  }
  return hasMpegFrameSync(buf, 0);
}

function resolveSafeAssetPath(refPath, fallbackDir = PUBLIC_ASSETS_DIR) {
  if (typeof refPath !== 'string' || refPath.trim().length === 0) return null;
  if (refPath.includes('\\') || /(^|\/)\.\.(\/|$)/.test(refPath) || /^[a-zA-Z]+:/.test(refPath)) {
    return null;
  }
  if (refPath.startsWith('/assets/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.slice('/assets/'.length));
  }
  if (refPath.startsWith('assets/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.slice('assets/'.length));
  }
  if (refPath.includes('/')) {
    return path.join(PUBLIC_ASSETS_DIR, refPath.replace(/^\/+/, ''));
  }
  return path.join(fallbackDir, refPath);
}

/**
 * Validates Wave 3 landmarks manifest (6 landmarks: non-empty, PNG/WebP magic,
 * positive & bounded dimensions, per-file <= 180 KiB, total <= 800 KiB).
 */
export function validateLandmarksManifest(manifestData, {
  readBuffer,
  expectedCount = WAVE3_ASSET_BUDGETS.LANDMARK_COUNT,
  maxBytesPerFile = WAVE3_ASSET_BUDGETS.LANDMARK_MAX_BYTES,
  maxTotalBytes = WAVE3_ASSET_BUDGETS.LANDMARK_TOTAL_MAX_BYTES,
  maxDimPx = WAVE3_ASSET_BUDGETS.LANDMARK_MAX_DIM_PX,
} = {}) {
  const errors = [];
  const entries = [];

  if (Array.isArray(manifestData)) {
    for (let i = 0; i < manifestData.length; i++) {
      const item = manifestData[i];
      if (!item || typeof item !== 'object') {
        errors.push(`landmarks[${i}]: entry must be an object`);
        continue;
      }
      entries.push({ id: item.id ?? `landmark_${i}`, entry: item });
    }
  } else if (manifestData && typeof manifestData === 'object') {
    const mapObj =
      manifestData.landmarks && typeof manifestData.landmarks === 'object'
        ? manifestData.landmarks
        : manifestData.props && typeof manifestData.props === 'object'
          ? manifestData.props
          : manifestData;
    const metaKeys = new Set(['version', 'project', 'generator', 'blenderVersion', 'base_path', 'summary', 'assets']);
    if (Array.isArray(mapObj)) {
      for (let i = 0; i < mapObj.length; i++) {
        entries.push({ id: mapObj[i]?.id ?? `landmark_${i}`, entry: mapObj[i] });
      }
    } else {
      for (const [id, val] of Object.entries(mapObj)) {
        if (metaKeys.has(id)) continue;
        entries.push({ id, entry: typeof val === 'string' ? { path: val } : val });
      }
    }
  } else {
    return { ok: false, errors: ['landmarks manifest must be an object or array'], count: 0, totalBytes: 0 };
  }

  if (entries.length !== expectedCount) {
    errors.push(`expected ${expectedCount} landmarks, found ${entries.length}`);
  }

  const seenIds = new Set();
  const seenPaths = new Set();
  let totalBytes = 0;

  for (const { id, entry } of entries) {
    if (!id || typeof id !== 'string') {
      errors.push('landmark entry missing string id');
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`duplicate landmark id: ${id}`);
    }
    seenIds.add(id);

    const refPath = entry?.path ?? entry?.file ?? entry?.image;
    if (typeof refPath !== 'string' || refPath.trim().length === 0) {
      errors.push(`landmark '${id}': missing path`);
      continue;
    }
    if (refPath.includes('\\') || /(^|\/)\.\.(\/|$)/.test(refPath)) {
      errors.push(`landmark '${id}': unsafe path '${refPath}'`);
      continue;
    }
    const normPath = refPath.replace(/^\/+/, '').toLowerCase();
    if (seenPaths.has(normPath)) {
      errors.push(`duplicate landmark path: ${refPath}`);
    }
    seenPaths.add(normPath);

    const buf = typeof readBuffer === 'function' ? readBuffer(refPath, id) : null;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      errors.push(`landmark '${id}' (${refPath}): file missing or empty`);
      continue;
    }
    if (!isValidImage(buf, refPath)) {
      errors.push(`landmark '${id}' (${refPath}): invalid PNG/WebP magic header`);
    } else {
      const dims = parseImageDims(buf, refPath);
      if (!dims || dims.width <= 0 || dims.height <= 0) {
        errors.push(`landmark '${id}' (${refPath}): unreadable image dimensions`);
      } else {
        if (dims.width > maxDimPx || dims.height > maxDimPx) {
          errors.push(`landmark '${id}': dimensions ${dims.width}x${dims.height} exceed ${maxDimPx}px cap`);
        }
        if (Number.isInteger(entry.width) && entry.width !== dims.width) {
          errors.push(`landmark '${id}': declared width ${entry.width} != actual ${dims.width}`);
        }
        if (Number.isInteger(entry.height) && entry.height !== dims.height) {
          errors.push(`landmark '${id}': declared height ${entry.height} != actual ${dims.height}`);
        }
      }
    }

    if (buf.length > maxBytesPerFile) {
      errors.push(`landmark '${id}' (${refPath}): size ${buf.length} B exceeds budget ${maxBytesPerFile} B`);
    }
    totalBytes += buf.length;
  }

  if (totalBytes > maxTotalBytes) {
    errors.push(`landmarks total size ${totalBytes} B exceeds budget ${maxTotalBytes} B`);
  }

  return { ok: errors.length === 0, errors, count: entries.length, totalBytes };
}

/**
 * Validates Wave 3 ambient sound beds (4 `amb_*`) & 6 reactive voice lines when present
 * in `public/assets/manifest.json` (either under `manifest.voice` or `manifest.voice_reactive`).
 */
export function validateWave3AudioEntries(manifest, {
  readBuffer,
  maxAmbientBytes = WAVE3_ASSET_BUDGETS.AMBIENT_MAX_BYTES,
  maxReactiveVoiceBytes = WAVE3_ASSET_BUDGETS.REACTIVE_VOICE_MAX_BYTES,
} = {}) {
  const errors = [];
  let ambientChecked = 0;
  let reactiveVoiceChecked = 0;

  // 1. Ambient beds (`manifest.ambient`)
  if (manifest?.ambient && typeof manifest.ambient === 'object' && Object.keys(manifest.ambient).length > 0) {
    for (const ambId of WAVE3_AMBIENT_IDS) {
      if (!Object.prototype.hasOwnProperty.call(manifest.ambient, ambId)) {
        errors.push(`ambient: missing expected bed '${ambId}'`);
      }
    }
    for (const [id, entry] of Object.entries(manifest.ambient)) {
      ambientChecked++;
      if (!id.startsWith('amb_')) {
        errors.push(`ambient.${id}: ID must start with 'amb_'`);
      }
      const refPath = typeof entry === 'string' ? entry : entry?.path;
      if (typeof refPath !== 'string' || refPath.trim().length === 0) {
        errors.push(`ambient.${id}: missing path`);
        continue;
      }
      const buf = typeof readBuffer === 'function' ? readBuffer(refPath, id) : null;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        errors.push(`ambient.${id} (${refPath}): file missing or empty`);
        continue;
      }
      if (!isValidMP3(buf)) {
        errors.push(`ambient.${id} (${refPath}): failed MP3 ID3/MPEG frame sync magic validation`);
      }
      if (buf.length > maxAmbientBytes) {
        errors.push(`ambient.${id}: size ${buf.length} B exceeds ${maxAmbientBytes} B budget`);
      }
    }
  }

  // 2. Reactive short voices (in `manifest.voice_reactive` or merged into `manifest.voice`)
  const reactivePool = {};
  if (manifest?.voice_reactive && typeof manifest.voice_reactive === 'object') {
    Object.assign(reactivePool, manifest.voice_reactive);
  }
  if (manifest?.voice && typeof manifest.voice === 'object') {
    for (const id of WAVE3_REACTIVE_VOICE_IDS) {
      if (Object.prototype.hasOwnProperty.call(manifest.voice, id)) {
        reactivePool[id] = manifest.voice[id];
      }
    }
  }

  const foundReactiveIds = Object.keys(reactivePool);
  if (foundReactiveIds.length > 0) {
    for (const reqId of WAVE3_REACTIVE_VOICE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(reactivePool, reqId)) {
        errors.push(`reactive voice: missing expected line '${reqId}'`);
      }
    }
    for (const [id, entry] of Object.entries(reactivePool)) {
      reactiveVoiceChecked++;
      const refPath = typeof entry === 'string' ? entry : entry?.path;
      if (typeof refPath !== 'string' || refPath.trim().length === 0) {
        errors.push(`reactive voice.${id}: missing path`);
        continue;
      }
      const buf = typeof readBuffer === 'function' ? readBuffer(refPath, id) : null;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        errors.push(`reactive voice.${id} (${refPath}): file missing or empty`);
        continue;
      }
      if (!isValidMP3(buf)) {
        errors.push(`reactive voice.${id} (${refPath}): failed MP3 ID3/MPEG frame sync magic validation`);
      }
      if (buf.length > maxReactiveVoiceBytes) {
        errors.push(`reactive voice.${id}: size ${buf.length} B exceeds ${maxReactiveVoiceBytes} B budget`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    ambientChecked,
    reactiveVoiceChecked,
    skippedAll: ambientChecked === 0 && reactiveVoiceChecked === 0,
  };
}

// ============================================================================
// Synthetic Binary Fixture Builders (Pure Node, Zero External Dependencies)
// ============================================================================
function makeMinimalPNG(width = 256, height = 192, padBytes = 0) {
  const buf = Buffer.alloc(33 + padBytes);
  PNG_SIG.copy(buf, 0);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return buf;
}

function makeMinimalWebPVP8L(width = 256, height = 256, padBytes = 0) {
  const totalLen = 28 + padBytes;
  const buf = Buffer.alloc(totalLen);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(totalLen - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(totalLen - 20, 16);
  buf[20] = 0x2f; // VP8L signature
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

function makeMinimalMP3({ withID3 = true, padBytes = 64 } = {}) {
  if (!withID3) {
    const buf = Buffer.alloc(4 + padBytes);
    buf[0] = 0xff;
    buf[1] = 0xfb; // MPEG-1 Layer III frame sync
    buf[2] = 0x90;
    buf[3] = 0x00;
    return buf;
  }
  const tagPayloadLen = 12;
  const buf = Buffer.alloc(10 + tagPayloadLen + 4 + padBytes);
  buf.write('ID3', 0, 'ascii');
  buf[3] = 3; // ID3v2.3
  buf[4] = 0;
  buf[5] = 0;
  buf[6] = 0;
  buf[7] = 0;
  buf[8] = 0;
  buf[9] = tagPayloadLen & 0x7f;
  const mpegOff = 10 + tagPayloadLen;
  buf[mpegOff] = 0xff;
  buf[mpegOff + 1] = 0xfb;
  buf[mpegOff + 2] = 0x90;
  buf[mpegOff + 3] = 0x00;
  return buf;
}

// ============================================================================
// TEST SUITES
// ============================================================================

describe('Wave 3 Contract [1] Pure buf32 integer terrain normal lighting, AO, shimmer & static hygiene', () => {
  test('aligns all 17 Material enum values with src/planet/materials.ts and keeps integer LUTs < 1.2 KiB', () => {
    const matSrc = fs.readFileSync(path.join(SRC_DIR, 'planet', 'materials.ts'), 'utf8');
    const enumEntries = [...matSrc.matchAll(/^\s*([A-Z_]+)\s*=\s*(\d+)\s*,/gm)];
    assert.equal(enumEntries.length, MATERIAL_COUNT, `Expected ${MATERIAL_COUNT} Material enum entries in src/planet/materials.ts`);
    for (const [, name, valStr] of enumEntries) {
      assert.equal(MATERIAL[name], Number(valStr), `Material.${name} enum value mismatch`);
    }

    // Spec §1.1: total static LUT memory strictly < 1.2 KiB (1228 bytes)
    assert.ok(TERRAIN_LUT_TOTAL_BYTES < 1228, `LUT footprint ${TERRAIN_LUT_TOTAL_BYTES} B must be < 1228 B`);

    // SIN_INT8_64 stays cleanly in [-24, +24] with zero drift at quarter-waves
    assert.equal(SIN_INT8_64.length, 64);
    assert.equal(SIN_INT8_64[0], 0);
    assert.equal(SIN_INT8_64[16], 24);
    assert.equal(SIN_INT8_64[32], 0);
    assert.equal(SIN_INT8_64[48], -24);
    for (let i = 0; i < 64; i++) {
      assert.ok(SIN_INT8_64[i] >= -24 && SIN_INT8_64[i] <= 24);
    }

    // Exact opaque vs transparent/fluid classification
    const transparentMats = [
      MATERIAL.EMPTY,
      MATERIAL.WATER,
      MATERIAL.LAVA,
      MATERIAL.STEAM,
      MATERIAL.FIRE,
      MATERIAL.GLASS,
    ];
    for (let m = 0; m < MATERIAL_COUNT; m++) {
      const expectedOpaque = transparentMats.includes(m) ? 0 : 1;
      assert.equal(MAT_OPAQUE_MASK[m], expectedOpaque, `MAT_OPAQUE_MASK mismatch for material ${m}`);
    }
  });

  test('enforces monotonic top/diagonal lighting, bottom overhang AO, >=3-cell deep shift AO & [0,255] alpha=255 byte clamping', () => {
    const midBase = packABGR(120, 120, 120);
    const opaqueWithDeepAO = [
      MATERIAL.BEDROCK,
      MATERIAL.RUIN_STONE,
      MATERIAL.SOIL,
      MATERIAL.WOOD,
      MATERIAL.SAND,
      MATERIAL.GRASS,
      MATERIAL.BASALT,
      MATERIAL.THICK_ICE,
      MATERIAL.CRUMBLING_STONE,
    ];

    for (const mat of opaqueWithDeepAO) {
      const topLit = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: MATERIAL.EMPTY,
        dnMat: mat,
        ltMat: mat,
        rtMat: mat,
        upLMat: MATERIAL.EMPTY,
        qualityHigh: true,
      });
      const diagLit = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: mat,
        ltMat: MATERIAL.EMPTY,
        rtMat: mat,
        upLMat: MATERIAL.EMPTY,
        qualityHigh: true,
      });
      const shallowInterior = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: mat,
        ltMat: mat,
        rtMat: mat,
        upLMat: mat,
        up3Mat: MATERIAL.EMPTY, // < 3 cells deep
        dn3Mat: mat,
        lt3Mat: mat,
        rt3Mat: mat,
        qualityHigh: true,
      });
      const deepBuried = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: mat,
        ltMat: mat,
        rtMat: mat,
        upLMat: mat,
        up3Mat: mat,
        dn3Mat: mat,
        lt3Mat: mat,
        rt3Mat: mat,
        qualityHigh: true,
      });
      const bottomOverhang = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: MATERIAL.EMPTY,
        ltMat: mat,
        rtMat: mat,
        upLMat: mat,
        qualityHigh: true,
      });

      assert.ok(integerLuma(topLit) > integerLuma(diagLit), `mat=${mat}: top highlight must exceed diagonal bevel`);
      assert.ok(integerLuma(diagLit) > integerLuma(shallowInterior), `mat=${mat}: diagonal bevel must exceed interior`);
      assert.ok(integerLuma(shallowInterior) > integerLuma(deepBuried), `mat=${mat}: deep >=3-cell AO must darken interior`);
      assert.ok(integerLuma(shallowInterior) > integerLuma(bottomOverhang), `mat=${mat}: bottom overhang AO must darken interior`);

      // Eco mode keeps top highlight but skips diagonal bevel & deep >=3-cell AO
      const ecoDiag = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: mat,
        ltMat: MATERIAL.EMPTY,
        rtMat: mat,
        upLMat: MATERIAL.EMPTY,
        qualityHigh: false,
      });
      const ecoDeep = shadeTerrainPixelABGR({
        mat,
        basePacked: midBase,
        wx: 10,
        wy: 10,
        upMat: mat,
        dnMat: mat,
        ltMat: mat,
        rtMat: mat,
        upLMat: mat,
        up3Mat: mat,
        dn3Mat: mat,
        lt3Mat: mat,
        rt3Mat: mat,
        qualityHigh: false,
      });
      assert.equal(ecoDiag, shallowInterior, `mat=${mat}: Eco mode must skip diagonal bevel`);
      assert.equal(ecoDeep, shallowInterior, `mat=${mat}: Eco mode must skip >=3-cell deep probe`);
    }

    // Deep AO shift tier ordering: shift 0 (THIN_ICE) > shift 1 (GRASS) > shift 2 (SOIL) > shift 3 (BEDROCK)
    const deepTierMats = [MATERIAL.THIN_ICE, MATERIAL.GRASS, MATERIAL.SOIL, MATERIAL.BEDROCK];
    const deepLumas = deepTierMats.map((m) =>
      integerLuma(
        shadeTerrainPixelABGR({
          mat: m,
          basePacked: packABGR(160, 160, 160),
          wx: 3,
          wy: 7,
          tick: 1,
          upMat: m,
          dnMat: m,
          ltMat: m,
          rtMat: m,
          upLMat: m,
          up3Mat: m,
          dn3Mat: m,
          lt3Mat: m,
          rt3Mat: m,
          qualityHigh: true,
        })
      )
    );
    assert.ok(
      deepLumas[0] > deepLumas[1] && deepLumas[1] > deepLumas[2] && deepLumas[2] > deepLumas[3],
      `Expected strict deep AO shift progression (0 > 1 > 2 > 3), got [${deepLumas.join(', ')}]`
    );

    // Exhaustive clamping & alpha=255 stress test on extreme [0,0,0] and [255,255,255] + 1px thin ledge
    for (const extremeBase of [packABGR(0, 0, 0), packABGR(255, 255, 255), packABGR(1, 254, 128)]) {
      for (let m = 0; m < MATERIAL_COUNT; m++) {
        for (const [upMat, dnMat] of [
          [MATERIAL.EMPTY, MATERIAL.EMPTY], // 1px thin ledge
          [MATERIAL.EMPTY, MATERIAL.BEDROCK],
          [MATERIAL.BEDROCK, MATERIAL.EMPTY],
          [MATERIAL.BEDROCK, MATERIAL.BEDROCK],
        ]) {
          const px = shadeTerrainPixelABGR({
            mat: m,
            basePacked: extremeBase,
            wx: 17,
            wy: 29,
            tick: 44,
            colorVar: 250,
            life: 20,
            upMat,
            dnMat,
            ltMat: MATERIAL.EMPTY,
            rtMat: MATERIAL.BEDROCK,
            upLMat: MATERIAL.EMPTY,
            up3Mat: MATERIAL.BEDROCK,
            dn3Mat: MATERIAL.BEDROCK,
            lt3Mat: MATERIAL.BEDROCK,
            rt3Mat: MATERIAL.BEDROCK,
            qualityHigh: true,
          });
          const { r, g, b, a } = unpackABGR(px);
          assert.ok(Number.isInteger(r) && r >= 0 && r <= 255);
          assert.ok(Number.isInteger(g) && g >= 0 && g <= 255);
          assert.ok(Number.isInteger(b) && b >= 0 && b <= 255);
          assert.equal(a, 255, `mat=${m}: alpha channel must remain strictly opaque 255`);
        }
      }
    }
  });

  test('produces deterministic integer-phase shimmer with zero Math.sin/Math.random and zero-allocation 322x182 viewport blit', () => {
    const shimmerMats = [
      { mat: MATERIAL.WATER, base: packABGR(42, 152, 218), upMat: MATERIAL.EMPTY, mask: 15, shift: 2 },
      { mat: MATERIAL.THIN_ICE, base: packABGR(148, 220, 250), upMat: MATERIAL.THIN_ICE, mask: 63, shift: 3 },
      { mat: MATERIAL.GLASS, base: packABGR(120, 192, 226), upMat: MATERIAL.GLASS, mask: 31, shift: 3 },
      { mat: MATERIAL.LAVA, base: packABGR(200, 88, 24), upMat: MATERIAL.LAVA, mask: 31, shift: 2 },
      { mat: MATERIAL.ANCIENT_GATE, base: packABGR(48, 138, 178), upMat: MATERIAL.ANCIENT_GATE, mask: 15, shift: 2 },
      { mat: MATERIAL.SAND, base: packABGR(200, 170, 96), upMat: MATERIAL.EMPTY, mask: 31, shift: 3 },
      { mat: MATERIAL.RUIN_STONE, base: packABGR(198, 166, 98), upMat: MATERIAL.RUIN_STONE, mask: 63, shift: 4, colorVar: 250 },
    ];

    for (const tc of shimmerMats) {
      const wx = 41;
      const wy = 23;
      const h = deterministicPixelHash(wx, wy);
      // Compute exact tick that triggers `(h + (tick >> shift)) & mask === 0`
      const phaseRem = (tc.mask + 1 - (h & tc.mask)) & tc.mask;
      const hitTick = phaseRem << tc.shift;
      const missTick = ((phaseRem + 1) & tc.mask) << tc.shift;

      const args = {
        mat: tc.mat,
        basePacked: tc.base,
        wx,
        wy,
        colorVar: tc.colorVar ?? 128,
        upMat: tc.upMat,
        dnMat: MATERIAL.BEDROCK,
        ltMat: MATERIAL.BEDROCK,
        rtMat: MATERIAL.BEDROCK,
        upLMat: MATERIAL.BEDROCK,
        qualityHigh: true,
      };
      const p1 = shadeTerrainPixelABGR({ ...args, tick: hitTick });
      const p2 = shadeTerrainPixelABGR({ ...args, tick: hitTick });
      const pMiss = shadeTerrainPixelABGR({ ...args, tick: missTick });

      // Determinism: identical inputs always produce identical packed ABGR
      assert.equal(p1, p2, `mat=${tc.mat}: shimmer must be strictly deterministic`);
      assert.ok(integerLuma(p1) > integerLuma(pMiss), `mat=${tc.mat}: shimmer hit tick must brighten pixel`);
    }

    // Zero-allocation 322x182 viewport integer blit benchmark & determinism check
    const w = 360;
    const h = 200;
    const cells = new Uint8Array(w * h);
    for (let y = 80; y < h; y++) {
      for (let x = 0; x < w; x++) {
        cells[y * w + x] = y === 80 ? MATERIAL.GRASS : y < 110 ? MATERIAL.SOIL : MATERIAL.BEDROCK;
      }
    }
    const baseByMat = new Uint32Array(24);
    baseByMat[MATERIAL.GRASS] = packABGR(68, 142, 78);
    baseByMat[MATERIAL.SOIL] = packABGR(88, 66, 52);
    baseByMat[MATERIAL.BEDROCK] = packABGR(38, 42, 56);

    const bufA = new Uint32Array(322 * 182);
    const bufB = new Uint32Array(322 * 182);
    renderTerrainViewportInt(cells, w, h, bufA, 322, 182, 12, 10, 120, baseByMat, true);
    renderTerrainViewportInt(cells, w, h, bufB, 322, 182, 12, 10, 120, baseByMat, true);
    assert.deepEqual(bufA, bufB, 'Repeated viewport render at same tick/camera must be bit-for-bit identical');
    // Verify all written pixels have opaque alpha 0xFF
    for (let i = 0; i < bufA.length; i += 97) {
      assert.equal(bufA[i] >>> 24, 0xff);
    }
  });

  test('static src/**/*.ts hygiene gate: bans shadowBlur globally, bans Math.sin in buf32 terrain loop & passes negative fixture self-test', () => {
    const tsFiles = listFilesRecursive(SRC_DIR, (full) => full.endsWith('.ts'));
    assert.ok(tsFiles.length > 0, 'Expected TypeScript files under src/');

    const sourcesByRel = {};
    for (const full of tsFiles) {
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      sourcesByRel[rel] = fs.readFileSync(full, 'utf8');
    }

    const realScan = scanVisualJuiceStaticHygiene(sourcesByRel);
    assert.equal(realScan.ok, true, `Static visual-juice hygiene violations on src/:\n${realScan.violations.join('\n')}`);

    // Confirm extractTerrainRenderMainLoop actually extracted cellularGrid.ts renderViewport pixel loop
    const cgStripped = stripTsComments(sourcesByRel['src/planet/cellularGrid.ts']);
    const loopBody = extractTerrainRenderMainLoop(cgStripped);
    assert.ok(loopBody && loopBody.includes('buf32[rowOut + sx]'), 'Extracted main loop must cover buf32 pixel write');
    assert.equal(/\bMath\.sin\s*\(/.test(loopBody), false, 'Real cellularGrid.ts buf32 main loop must have 0 Math.sin');

    // Negative fixture self-test: comments must NOT false-trigger, while real violations MUST be caught
    const cleanCommented = {
      'src/planet/cellularGrid.ts': `
        // Never use ctx.shadowBlur = 12 or Math.sin(wx) in buf32 main loop
        /* ctx.shadowBlur = 8; Math.sin(wy); */
        renderViewport() {
          for (let sy = 0; sy < viewH; sy++) {
            for (let sx = 0; sx < viewW; sx++) {
              buf32[rowOut + sx] = 0xff000000;
            }
          }
          const tw = Math.sin(animTick);
        }
      `,
      'src/planet/materials.ts': `
        // legacy 2 calls max
        const a = Math.sin(1);
        const b = Math.sin(2);
      `,
    };
    assert.equal(scanVisualJuiceStaticHygiene(cleanCommented).ok, true);

    const badShadowBlur = scanVisualJuiceStaticHygiene({
      'src/planet/planetWorld.ts': 'function render(ctx) { ctx.shadowBlur = 10; }',
    });
    assert.equal(badShadowBlur.ok, false);
    assert.ok(badShadowBlur.violations.some((v) => v.includes('shadowBlur')));

    const badHotLoopSin = scanVisualJuiceStaticHygiene({
      'src/planet/cellularGrid.ts': `
        renderViewport() {
          for (let sy = 0; sy < viewH; sy++) {
            for (let sx = 0; sx < viewW; sx++) {
              const bad = Math.sin(sx * 0.2 + animTick);
              buf32[rowOut + sx] = bad | 0;
            }
          }
        }
      `,
    });
    assert.equal(badHotLoopSin.ok, false);
    assert.ok(badHotLoopSin.violations.some((v) => v.includes('buf32 pixel-terrain main loop')));

    const badExtraMaterialSin = scanVisualJuiceStaticHygiene({
      'src/planet/materials.ts': 'const a = Math.sin(1); const b = Math.sin(2); const c = Math.sin(3);',
    });
    assert.equal(badExtraMaterialSin.ok, false);
    assert.ok(badExtraMaterialSin.violations.some((v) => v.includes('SIN_INT8_64')));

    const badEcoSplice = scanVisualJuiceStaticHygiene({
      'src/planet/ecologyParticles.ts': 'export function step(arr) { arr.splice(0, 1); }',
    });
    assert.equal(badEcoSplice.ok, false);
    assert.ok(badEcoSplice.violations.some((v) => v.includes('splice')));
  });
});

describe('Wave 3 Contract [2] 64-slot zero-GC SoA ecology particle pool & ΔZ ∈ {-2..+2} DoF blending', () => {
  test('enforces 64-slot hard cap, O(1) swap-remove slot recycling & zero TypedArray reallocation', () => {
    const pool = createEcologyParticlePool({ quality: 'high' });
    const initialRefs = { ...pool.buffers };

    // All 11 SoA TypedArrays have exact length 64
    for (const [field, arr] of Object.entries(pool.buffers)) {
      assert.equal(arr.length, MAX_ECO_PARTICLES, `SoA buffer '${field}' must have fixed length 64`);
    }

    // Attempt to spawn 120 particles: first 64 succeed, remaining 56 rejected cleanly without overflow
    let accepted = 0;
    let rejected = 0;
    for (let i = 0; i < 120; i++) {
      const ok = pool.spawn({
        x: i * 2,
        y: 100,
        vx: 4,
        vy: -8,
        z: i % 5,
        life: i < 20 ? 0.05 : 2.0,
        kind: (i % 8) + 1,
      });
      if (ok) accepted++;
      else rejected++;
    }
    assert.equal(accepted, 64);
    assert.equal(rejected, 56);
    assert.equal(pool.getState().count, 64);

    // Expire the 20 short-lived particles and recycle their slots without growing or reallocating buffers
    pool.update(0.05, 0);
    assert.equal(pool.getState().count, 44);
    assert.equal(pool.getState().totalRecycled, 20);

    for (let i = 0; i < 25; i++) {
      const ok = pool.spawn({ x: 300 + i, y: 120, life: 1.5, z: 2, kind: 1 });
      assert.equal(ok, i < 20, `Slot ${i} should ${i < 20 ? 'reuse freed slot' : 'hit 64-slot hard cap'}`);
    }
    assert.equal(pool.getState().count, 64);

    // Zero dynamic reallocation: every single TypedArray reference is strictly identical
    for (const [field, ref] of Object.entries(initialRefs)) {
      assert.equal(pool.buffers[field], ref, `SoA buffer '${field}' was reallocated (GC violation)`);
    }
  });

  test('differentiates all 4 planets ecology particle parameters cleanly with valid bounds', () => {
    const planetIds = Object.keys(PLANET_ECOLOGY_PROFILES);
    assert.deepEqual(planetIds, ['homeworld', 'hourglass', 'comet', 'hollow']);

    const seenKinds = new Set();
    const seenNames = new Set();

    for (const pid of planetIds) {
      const prof = PLANET_ECOLOGY_PROFILES[pid];
      assert.ok(prof.particles.length >= 2, `${pid} must define >= 2 distinct ecology particle types`);
      for (const p of prof.particles) {
        assert.equal(seenKinds.has(p.kindId), false, `Duplicate kindId ${p.kindId}`);
        assert.equal(seenNames.has(p.name), false, `Duplicate particle name ${p.name}`);
        seenKinds.add(p.kindId);
        seenNames.add(p.name);

        assert.ok(p.colors.length >= 2, `${p.name} must define >= 2 hex LUT colors`);
        for (const c of p.colors) {
          assert.match(c, /^#[0-9a-f]{6}$/i, `${p.name}: invalid hex color ${c}`);
        }
        assert.ok(p.lifeRangeSec[0] > 0 && p.lifeRangeSec[1] >= p.lifeRangeSec[0]);
        assert.ok(p.vxRange[0] <= p.vxRange[1] && p.vyRange[0] <= p.vyRange[1]);
        if (p.usesPool) {
          assert.ok(p.emitRateHigh > 0, `${p.name} pool particle must have positive emit rate`);
        }
      }
    }

    // Distinct per-planet environmental physics signatures
    const hwEmber = PLANET_ECOLOGY_PROFILES.homeworld.particles[0];
    const hgSand = PLANET_ECOLOGY_PROFILES.hourglass.particles[0];
    const cmSnow = PLANET_ECOLOGY_PROFILES.comet.particles[1];
    const hlRune = PLANET_ECOLOGY_PROFILES.hollow.particles[0];
    const hlRing = PLANET_ECOLOGY_PROFILES.hollow.particles[1];

    assert.ok(hwEmber.gravity < 0 && hwEmber.vyRange[1] < 0, 'Homeworld embers rise');
    assert.ok(hgSand.gravity > 10 && hgSand.vxRange[0] > 20, 'Hourglass sand streaks blow hard eastward under 1.38G');
    assert.ok(cmSnow.gravity > 0 && cmSnow.gravity < hgSand.gravity, 'Comet snow drifts gently under 0.35G');
    assert.ok(hlRune.gravity < 0, 'Hollow rune sparks float upward under low/anti-gravity');
    assert.deepEqual(hlRing.ringRadiusRange, [4, 34], 'Hollow core pulse ring expands 4->34px');
  });

  test('maintains strict non-conflict isolation with existing 28-mote L4-L5 deterministic buf32 deep dust', () => {
    // Verify real src/planet/cellularGrid.ts still owns the 28-mote L4-L5 buf32 pass
    const cgSrc = fs.readFileSync(path.join(SRC_DIR, 'planet', 'cellularGrid.ts'), 'utf8');
    assert.ok(cgSrc.includes('Math.min(28, stars.length)'), 'cellularGrid.ts must keep existing 28-mote L4-L5 buf32 dust');

    // Simulate side-by-side execution on isolated scopes: buf32 vs SoA overlay commands
    const buf32 = new Uint32Array(320 * 180).fill(0xff181822);
    const stars = Array.from({ length: 28 }, (_, i) => ({ x: i * 11, y: i * 5 }));
    for (let i = 0; i < 28; i++) {
      buf32[(120 + (i % 40)) * 320 + (stars[i].x % 320)] = 0xff99ccff;
    }
    const buf32Snapshot = buf32.slice();

    const pool = createEcologyParticlePool({ quality: 'high' });
    for (let i = 0; i < 16; i++) {
      pool.spawn({ x: 50 + i * 8, y: 110, z: i % 5, life: 2.0, kind: 1 });
    }
    const preallocatedCmds = Array.from({ length: MAX_ECO_PARTICLES }, () => ({
      x: 0,
      y: 0,
      alpha: 0,
      parallax: 1,
      sizeScale: 1,
      pass: 0,
      kind: 0,
    }));

    pool.update(1 / 60, -4);
    const emitted = pool.renderIntoOverlayCommands(2, 100, 110, preallocatedCmds);
    assert.equal(emitted, 16, 'All 16 ecology particles in Z=0..4 (ΔZ ∈ [-2,+2] for activeZ=2) emit overlay draw cmds');
    assert.deepEqual(buf32, buf32Snapshot, 'Ecology particle pool must never mutate or overwrite L4-L5 buf32 dust buffer');
  });

  test('enforces ΔZ ∈ {-2, -1, 0, +1, +2} depth-of-field parallax, sizeScale, alpha peak, proximity fade & back-to-front draw order', () => {
    const deltas = [-2, -1, 0, 1, 2];
    const samples = deltas.map((dz) => computeEcoParticleDepthBlend(2 + dz, 2, Infinity, 'high'));

    // Strictly decreasing parallax and sizeScale from foreground (-2) to far background (+2)
    for (let i = 1; i < samples.length; i++) {
      assert.equal(samples[i].visible, true);
      assert.ok(samples[i].parallax < samples[i - 1].parallax, `parallax must strictly decrease at ΔZ=${deltas[i]}`);
      assert.ok(samples[i].sizeScale < samples[i - 1].sizeScale, `sizeScale must strictly decrease at ΔZ=${deltas[i]}`);
      // Back-to-front pass order: +2 (pass 1) -> +1 (pass 2) -> 0 (pass 3) -> -1 (pass 4) -> -2 (pass 5)
      assert.ok(samples[i].pass < samples[i - 1].pass, `foreground ΔZ must draw after background ΔZ`);
    }

    // Alpha peaks at ΔZ=0 (1.00) and decays strictly symmetrically outward
    assert.equal(samples[2].alpha, 1.0);
    assert.ok(samples[2].alpha > samples[1].alpha && samples[1].alpha > samples[0].alpha);
    assert.ok(samples[2].alpha > samples[3].alpha && samples[3].alpha > samples[4].alpha);

    // Foreground proximity fade within r <= 56px around astronaut
    const fg1Far = computeEcoParticleDepthBlend(1, 2, 80, 'high').alpha;
    const fg1Mid = computeEcoParticleDepthBlend(1, 2, 28, 'high').alpha;
    const fg1Near = computeEcoParticleDepthBlend(1, 2, 0, 'high').alpha;
    assert.ok(fg1Far > fg1Mid && fg1Mid > fg1Near && Math.abs(fg1Near - 0.15) < 1e-9);

    const fg2Near = computeEcoParticleDepthBlend(0, 2, 0, 'high').alpha;
    assert.ok(Math.abs(fg2Near - 0.08) < 1e-9);

    // Out-of-range |ΔZ| > 2 is culled cleanly
    assert.equal(computeEcoParticleDepthBlend(0, 4, Infinity, 'high').visible, false);
    assert.equal(computeEcoParticleDepthBlend(4, 0, Infinity, 'high').visible, false);
  });

  test('enforces High / Auto / Eco monotonic particle cap degradation (all <= 64) with zero reallocation on live downgrade', () => {
    const h = ECO_QUALITY_BUDGETS.high;
    const ah = ECO_QUALITY_BUDGETS.auto_high;
    const at = ECO_QUALITY_BUDGETS.auto_throttled;
    const e = ECO_QUALITY_BUDGETS.eco;

    // Monotonic particle caps <= 64
    assert.equal(h.maxActiveParticles, 64);
    assert.equal(ah.maxActiveParticles, 48);
    assert.equal(at.maxActiveParticles, 24);
    assert.equal(e.maxActiveParticles, 24);
    assert.ok(h.maxActiveParticles >= ah.maxActiveParticles && ah.maxActiveParticles >= at.maxActiveParticles && at.maxActiveParticles >= e.maxActiveParticles);
    assert.ok(h.maxActiveParticles <= MAX_ECO_PARTICLES);

    // Emit rates, grass blades, pulse ring points & ΔZ culling tighten monotonically
    assert.ok(h.emitRateScale > ah.emitRateScale && ah.emitRateScale > e.emitRateScale);
    assert.ok(h.maxGrassBlades > ah.maxGrassBlades && ah.maxGrassBlades > at.maxGrassBlades && at.maxGrassBlades > e.maxGrassBlades);
    assert.equal(e.maxGrassBlades, 0);
    assert.ok(h.pulseRingPoints >= ah.pulseRingPoints && ah.pulseRingPoints > at.pulseRingPoints && at.pulseRingPoints > e.pulseRingPoints);
    assert.equal(computeEcoParticleDepthBlend(4, 2, Infinity, 'eco').visible, false, 'Eco culls ΔZ=+2');
    assert.equal(computeEcoParticleDepthBlend(0, 2, Infinity, 'eco').visible, false, 'Eco culls ΔZ=-2');
    assert.equal(computeEcoParticleDepthBlend(1, 2, Infinity, 'eco').visible, true, 'Eco retains ΔZ=-1');

    // Live runtime High -> Eco downgrade truncates active count to 24 without reallocating buffers
    const pool = createEcologyParticlePool({ quality: 'high' });
    const xRef = pool.buffers.x;
    for (let i = 0; i < 64; i++) pool.spawn({ x: i, y: 0, life: 3.0 });
    assert.equal(pool.getState().count, 64);

    pool.setQuality('eco');
    assert.equal(pool.getState().count, 24);
    assert.equal(pool.spawn({ x: 999, y: 0, life: 2.0 }), false, 'Eco cap blocks 25th particle');
    assert.equal(pool.buffers.x, xRef, 'Quality switch must never reallocate SoA buffers');
  });
});

describe('Wave 3 Contract [3] Release-grade Game Feel & micro-interaction state machines', () => {
  test('maps all 7 footstep material groups to real manifest.sfx keys with bounded pitch perturbation & monotonic impact counts', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const testedMats = [
      MATERIAL.GRASS,
      MATERIAL.SOIL,
      MATERIAL.WOOD,
      MATERIAL.SAND,
      MATERIAL.THIN_ICE,
      MATERIAL.THICK_ICE,
      MATERIAL.BEDROCK,
      MATERIAL.RUIN_STONE,
      MATERIAL.BASALT,
      MATERIAL.CRUMBLING_STONE,
      MATERIAL.WATER,
    ];

    for (const mat of testedMats) {
      const spec = FOOTSTEP_MATERIAL_TABLE[mat];
      assert.ok(manifest.sfx[spec.sfxId], `Footstep SFX '${spec.sfxId}' must exist in public/assets/manifest.json`);

      const stepLow = resolveFootstepFeedback(mat, { impact: 'step', jitterUnit: 0 });
      const stepHigh = resolveFootstepFeedback(mat, { impact: 'step', jitterUnit: 1 });
      const med = resolveFootstepFeedback(mat, { impact: 'medium', jitterUnit: 0.5 });
      const heavy = resolveFootstepFeedback(mat, { impact: 'heavy', jitterUnit: NaN });

      assert.equal(stepLow.playbackRate, spec.rateMin);
      assert.equal(stepHigh.playbackRate, spec.rateMax);
      assert.ok(stepLow.playbackRate < stepHigh.playbackRate);
      assert.ok(Number.isFinite(heavy.playbackRate) && heavy.playbackRate >= spec.rateMin && heavy.playbackRate <= spec.rateMax);
      assert.ok(stepLow.particleCount < med.particleCount && med.particleCount < heavy.particleCount);

      // Out-of-bounds jitter seeds clamp strictly within [rateMin, rateMax]
      assert.equal(resolveFootstepFeedback(mat, { jitterUnit: -5 }).playbackRate, spec.rateMin);
      assert.equal(resolveFootstepFeedback(mat, { jitterUnit: 99 }).playbackRate, spec.rateMax);
    }

    // Ice & water sound brighter (higher pitch) than muffled sand & crumbling stone
    assert.ok(
      resolveFootstepFeedback(MATERIAL.THIN_ICE, { jitterUnit: 0.5 }).playbackRate >
        resolveFootstepFeedback(MATERIAL.SAND, { jitterUnit: 0.5 }).playbackRate
    );
    assert.ok(
      resolveFootstepFeedback(MATERIAL.WATER, { jitterUnit: 0.5 }).playbackRate >
        resolveFootstepFeedback(MATERIAL.CRUMBLING_STONE, { jitterUnit: 0.5 }).playbackRate
    );
  });

  test('enforces 40ms Seal Unlock Hitstop with non-stacking cap and automatic normal-dt recovery', () => {
    const hs = createHitstopController({ reducedMotion: false });
    assert.equal(hs.step(16).physicsDtMs, 16);

    // Trigger 40ms hitstop -> freezes physics while keeping visual dt alive
    assert.equal(hs.trigger('seal_unlock').remainingMs, 40);
    const f1 = hs.step(16);
    assert.equal(f1.frozen, true);
    assert.equal(f1.physicsDtMs, 0);
    assert.equal(f1.visualDtMs, 16);
    assert.equal(f1.remainingMs, 24);

    // Repeated re-trigger while active must NOT stack beyond 40ms (40+40=80 forbidden)
    hs.trigger('seal_unlock');
    hs.trigger('seal_unlock');
    hs.trigger('heavy_land');
    assert.equal(hs.getState().remainingMs, 40);

    // Step through 40ms cleanly -> releases freeze and forwards residual physicsDt
    assert.equal(hs.step(20).frozen, true);
    const release = hs.step(25);
    assert.equal(release.frozen, false);
    assert.equal(release.remainingMs, 0);
    assert.equal(release.physicsDtMs, 5);
    assert.equal(release.visualDtMs, 25);

    // Next frame resumes normal dt cleanly, resilient to negative/NaN dt
    assert.equal(hs.step(16).physicsDtMs, 16);
    assert.equal(hs.step(-10).physicsDtMs, 0);
    assert.equal(hs.step(NaN).physicsDtMs, 0);
  });

  test('verifies W/S 160ms gold-ring ripple lifecycle & blocked-wall ±0.22 (k=18) damped oscillation rebound', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const ctrl = createSliceFeedbackController({ reducedMotion: false, shakeIntensity: 1 });

    // 1. Success slice shift (Z+1 inward): 160ms gold ring expansion (3 -> 20px), alpha decay (0.85 -> 0) & scale pulse
    const startIn = ctrl.triggerSuccessShift(+1);
    assert.equal(startIn.sfxId, 'sfx_slice_in');
    assert.ok(manifest.sfx[startIn.sfxId]);
    assert.equal(startIn.particles, 8);

    let prevR = 0;
    let prevAlpha = 1.0;
    for (let t = 16; t < 160; t += 16) {
      const st = ctrl.step(16);
      assert.equal(st.ripple.active, true);
      assert.ok(st.ripple.radiusPx > prevR && st.ripple.radiusPx <= 20, `radius must grow monotonically at t=${t}ms`);
      assert.ok(st.ripple.alpha < prevAlpha && st.ripple.alpha > 0, `alpha must decay monotonically at t=${t}ms`);
      if (t === 80) {
        // Midpoint of inward Z+ shift compresses scale to ~0.94
        assert.ok(Math.abs(st.ripple.actorScale - 0.94) < 1e-6);
      }
      prevR = st.ripple.radiusPx;
      prevAlpha = st.ripple.alpha;
    }
    const settledRipple = ctrl.step(16);
    assert.equal(settledRipple.ripple.active, false);
    assert.equal(settledRipple.ripple.alpha, 0);

    // Outward Z-1 shift uses sfx_slice_out and expands scale to ~1.06 at midpoint
    const startOut = ctrl.triggerSuccessShift(-1);
    assert.equal(startOut.sfxId, 'sfx_slice_out');
    assert.ok(manifest.sfx[startOut.sfxId]);
    const midOut = ctrl.step(80);
    assert.ok(Math.abs(midOut.ripple.actorScale - 1.06) < 1e-6);
    ctrl.step(100);

    // 2. Blocked-wall elastic probe clamps strictly to ±0.22 (never clips/crosses 0.5)
    for (let i = 0; i < 30; i++) {
      const p = ctrl.pushBlockedProbe(+1, 1 / 60);
      assert.ok(p.probeOffset >= 0 && p.probeOffset <= 0.22 + 1e-9);
    }

    // 3. Blocked-wall damped oscillation rebound: offset(t) = dir * 0.22 * exp(-18*t) * cos(28*t)
    const blk1 = ctrl.triggerBlockedRebound(+1);
    assert.equal(blk1.sfxId, 'sfx_slice_blocked');
    assert.ok(manifest.sfx[blk1.sfxId]);
    assert.equal(blk1.sfxPlayed, true);
    // Immediate spam within 260ms cooldown suppresses duplicate SFX
    assert.equal(ctrl.triggerBlockedRebound(+1).sfxPlayed, false);

    let sawNegativeUndershoot = false;
    let maxAbsOffset = 0;
    for (let tMs = 0; tMs <= 180; tMs += 5) {
      const off = ctrl.evaluateBlockedReboundOffset(tMs, +1);
      const env = 0.22 * Math.exp(-18 * (tMs / 1000));
      assert.ok(Math.abs(off) <= 0.22 + 1e-9, `amplitude must stay <= 0.22 at t=${tMs}ms`);
      assert.ok(Math.abs(off) <= env + 1e-9, `offset must stay inside exp(-18*t) envelope at t=${tMs}ms`);
      assert.ok(Math.abs(off) < 0.5, 'must never cross 0.5 wall-clipping boundary');
      if (off < -0.005) sawNegativeUndershoot = true;
      if (Math.abs(off) > maxAbsOffset) maxAbsOffset = Math.abs(off);
    }
    assert.equal(sawNegativeUndershoot, true, 'underdamped spring (k=18, ω=28) must exhibit damped rebound oscillation');
    assert.ok(Math.abs(maxAbsOffset - 0.22) < 1e-9);
    assert.equal(ctrl.evaluateBlockedReboundOffset(180, +1), 0, 'rebound must converge cleanly to 0 at 180ms');

    // Step controller through 180ms + remaining cooldown
    const endRebound = ctrl.step(180);
    assert.equal(endRebound.blocked.active, false);
    assert.equal(endRebound.blocked.offset, 0);
    assert.equal(endRebound.blocked.flashAlpha, 0);
    ctrl.step(90);
    assert.equal(ctrl.triggerBlockedRebound(-1).sfxPlayed, true, 'SFX unlocks after 260ms cooldown');
  });

  test('accelerates Supernova last-20s heartbeat vignette BPM monotonically (66 -> 132 BPM) with lub-dub envelope', () => {
    // Inactive outside last 20s or non-ACTIVE state
    assert.equal(evaluateSupernovaVignette({ loopState: 'ACTIVE', remainingSec: 20.1 }).active, false);
    assert.equal(evaluateSupernovaVignette({ loopState: 'SUPERNOVA', remainingSec: 5 }).active, false);

    // Strictly monotonic BPM & peak alpha acceleration from 20s down to 0s
    const remSamples = [20, 15, 10, 6, 3, 0];
    let prevBpm = 0;
    let prevMaxAlpha = 0;
    for (const rem of remSamples) {
      const v = evaluateSupernovaVignette({ loopState: 'ACTIVE', remainingSec: rem, beatPhaseMs: 0 });
      assert.equal(v.active, true);
      assert.ok(v.bpm > prevBpm, `BPM must strictly increase as remainingSec drops (${rem}s)`);
      assert.ok(v.aMax > prevMaxAlpha, `peak vignette alpha must strictly increase (${rem}s)`);
      assert.ok(v.alpha >= 0 && v.alpha <= 0.38 + 1e-9);
      prevBpm = v.bpm;
      prevMaxAlpha = v.aMax;
    }

    assert.equal(evaluateSupernovaVignette({ remainingSec: 20, beatPhaseMs: 0 }).bpm, 66);
    assert.equal(evaluateSupernovaVignette({ remainingSec: 0, beatPhaseMs: 0 }).bpm, 132);

    // Lub-dub double-peak ratio (dub at +140ms === 0.62 * lub peak)
    const lubPeak = evaluateSupernovaVignette({ remainingSec: 10, beatPhaseMs: 0 }).alpha;
    const midValley = evaluateSupernovaVignette({ remainingSec: 10, beatPhaseMs: 120 }).alpha;
    const dubPeak = evaluateSupernovaVignette({ remainingSec: 10, beatPhaseMs: 140 }).alpha;
    assert.equal(midValley, 0);
    assert.ok(Math.abs(dubPeak - lubPeak * 0.62) < 1e-9);

    // Bottom shake appears ONLY in last 6s and scales with shakeIntensity
    assert.equal(evaluateSupernovaVignette({ remainingSec: 6.1, beatPhaseMs: 0, shakeIntensity: 1 }).shakePx, 0);
    const shakeFull = evaluateSupernovaVignette({ remainingSec: 0, beatPhaseMs: 0, shakeIntensity: 1 }).shakePx;
    const shakeHalf = evaluateSupernovaVignette({ remainingSec: 0, beatPhaseMs: 0, shakeIntensity: 0.5 }).shakePx;
    assert.ok(Math.abs(shakeFull - 1.8) < 1e-9);
    assert.ok(Math.abs(shakeHalf - 0.9) < 1e-9);
  });

  test('enforces reducedMotion photosensitivity-safe degradation (zero strobe, zero shake, gentle vignette & softened squash/hitstop)', () => {
    // 1. Supernova vignette: zero periodic strobe across beat phases, strictly smooth monotonic 0.06 -> 0.24 ramp, zero shake
    const at20a = evaluateSupernovaVignette({ remainingSec: 20, beatPhaseMs: 0, reducedMotion: true });
    const at20b = evaluateSupernovaVignette({ remainingSec: 20, beatPhaseMs: 120, reducedMotion: true });
    const at20c = evaluateSupernovaVignette({ remainingSec: 20, beatPhaseMs: 140, reducedMotion: true });
    assert.equal(at20a.pulsing, false);
    assert.equal(at20a.alpha, at20b.alpha);
    assert.equal(at20b.alpha, at20c.alpha);
    assert.ok(Math.abs(at20a.alpha - 0.06) < 1e-9);

    const at10 = evaluateSupernovaVignette({ remainingSec: 10, beatPhaseMs: 50, reducedMotion: true });
    const at0 = evaluateSupernovaVignette({ remainingSec: 0, beatPhaseMs: 0, reducedMotion: true });
    assert.ok(at20a.alpha < at10.alpha && at10.alpha < at0.alpha);
    assert.ok(Math.abs(at0.alpha - 0.24) < 1e-9);
    assert.equal(at0.shakePx, 0);

    // 2. Z-shift & blocked wall: zero camera shake & zero zoom pulse while preserving gold ring readability
    const rmSlice = createSliceFeedbackController({ reducedMotion: true, shakeIntensity: 1 });
    const shiftRes = rmSlice.triggerSuccessShift(+1);
    assert.equal(shiftRes.shakePx, 0);
    const mid = rmSlice.step(80);
    assert.equal(mid.ripple.active, true);
    assert.equal(mid.ripple.zoomDelta, 0);
    assert.equal(rmSlice.triggerBlockedRebound(+1).shakePx, 0);

    // 3. Landing squash & hitstop softening
    const heavyRM = evaluateLandingSquash({ impact: 'heavy', reducedMotion: true, shakeIntensity: 1 });
    assert.equal(heavyRM.shakePx, 0);
    assert.equal(heavyRM.hitstopMs, 0);
    assert.ok(heavyRM.scaleX <= 1.08 && heavyRM.scaleY >= 0.92);

    const rmHitstop = createHitstopController({ reducedMotion: true });
    assert.equal(rmHitstop.trigger('heavy_land').accepted, false);
    assert.equal(rmHitstop.trigger('seal_unlock').remainingMs, 24);
  });
});

describe('Wave 3 Contract [4] Reactive voice cooldown (45s / 3-per-loop) & Landmark / Audio Adaptive Hooks', () => {
  test('enforces 45s global cooldown, 3-per-loop cap, new-loop reset & zero conflict with P0/P1/P2 main voices', () => {
    const sched = createReactiveVoiceScheduler({ initialLoopId: 1 });

    // 1st reactive line succeeds at t=0
    assert.equal(sched.trigger('ella_react_abyss').accepted, true);
    sched.tick(5000); // finishes 4.6s voice; now t=5s (40s cooldown remaining)

    // Within 45s global cooldown: another reactive line is blocked
    const blockedCd = sched.trigger('radio_react_overcharge');
    assert.equal(blockedCd.accepted, false);
    assert.equal(blockedCd.reason, 'global_reactive_cooldown');
    assert.equal(blockedCd.cooldownRemainingMs, 40_000);

    // P1 radio_supernova is NEVER blocked by reactive 45s cooldown and does NOT consume reactive quota!
    const p1 = sched.trigger('radio_supernova');
    assert.equal(p1.accepted, true);
    assert.equal(sched.getState().reactivePlayedThisLoop, 1);

    // While P1 is playing, reactive line (P3.5) is rejected by priority without burning cooldown or quota
    sched.tick(40_000); // t=45s (cooldown expired), wait: finish P1 first -> let's test during P1 at t=6s!
    const schedPriority = createReactiveVoiceScheduler({ initialLoopId: 1 });
    assert.equal(schedPriority.trigger('radio_supernova').accepted, true);
    const lowerDuringP1 = schedPriority.trigger('ella_react_abyss');
    assert.equal(lowerDuringP1.accepted, false);
    assert.equal(lowerDuringP1.reason, 'lower_priority_rejected');
    assert.equal(schedPriority.getState().reactivePlayedThisLoop, 0);

    // P1/P2 preempts an active P3.5 reactive voice cleanly with 60ms fadeout
    schedPriority.tick(6000);
    assert.equal(schedPriority.trigger('ella_react_abyss').accepted, true);
    const preempt = schedPriority.trigger('radio_core');
    assert.equal(preempt.accepted, true);
    assert.equal(preempt.preemptedId, 'ella_react_abyss');
    assert.equal(preempt.fadeOutPrevMs, 60);

    // P0 ending_true locks channel against reactive lines (including P3 echo_react_hollow_collapse)
    assert.equal(schedPriority.trigger('ending_true').accepted, true);
    assert.equal(schedPriority.trigger('echo_react_hollow_collapse').reason, 'channel_locked');

    // Back to sched: t=45s -> 2nd reactive line succeeds
    assert.equal(sched.trigger('radio_react_overcharge').accepted, true);
    assert.equal(sched.getState().reactivePlayedThisLoop, 2);

    // Advance 44.9s -> still blocked by 100ms
    sched.tick(44_900);
    assert.equal(sched.trigger('radio_react_hazard_shift').reason, 'global_reactive_cooldown');

    // Advance final 100ms (45s elapsed) -> 3rd reactive line succeeds (hits loop cap = 3)
    sched.tick(100);
    assert.equal(sched.trigger('ella_react_z_shortcut').accepted, true);
    assert.equal(sched.getState().reactivePlayedThisLoop, 3);
    assert.equal(sched.getState().remainingReactiveQuota, 0);

    // Even after waiting 60s (> 45s cooldown), 4th reactive line in same loop is blocked by 3-per-loop cap
    sched.tick(60_000);
    const capBlocked = sched.trigger('echo_react_hollow_collapse');
    assert.equal(capBlocked.accepted, false);
    assert.equal(capBlocked.reason, 'loop_reactive_cap_reached');

    // New loop resets per-loop count & 45s cooldown, while keeping cross-loop milestone (ella_react_z_shortcut) consumed
    sched.resetLoop(2);
    assert.equal(sched.getState().loopId, 2);
    assert.equal(sched.getState().reactivePlayedThisLoop, 0);
    assert.equal(sched.getState().remainingReactiveQuota, 3);
    assert.equal(sched.trigger('ella_react_z_shortcut').reason, 'cross_loop_milestone_consumed');
    assert.equal(sched.trigger('echo_react_hollow_collapse').accepted, true);
  });

  test('Adaptive hook [landmarks]: validates public/assets/landmarks/landmarks_manifest.json when present (graceful skip before merge)', () => {
    if (!fs.existsSync(LANDMARKS_MANIFEST_PATH)) {
      // Also confirm props_manifest.json (if present) has not silently shipped corrupt landmark_* entries
      if (fs.existsSync(PROPS_MANIFEST_PATH)) {
        const propsJson = JSON.parse(fs.readFileSync(PROPS_MANIFEST_PATH, 'utf8'));
        const propsMap = propsJson.props && typeof propsJson.props === 'object' ? propsJson.props : {};
        const landmarkEntries = Object.fromEntries(
          Object.entries(propsMap).filter(([id]) => id.includes('landmark'))
        );
        if (Object.keys(landmarkEntries).length > 0) {
          const res = validateLandmarksManifest(landmarkEntries, {
            readBuffer: (refPath) => {
              const full = resolveSafeAssetPath(refPath, path.dirname(PROPS_MANIFEST_PATH));
              return full && fs.existsSync(full) ? fs.readFileSync(full) : null;
            },
          });
          assert.equal(res.ok, true, `Wave 3 props_manifest landmark validation failed:\n${res.errors.join('\n')}`);
        }
      }
      // landmarks_manifest.json not landed yet — gracefully skip without blocking parallel PRs
      return;
    }

    const manifestData = JSON.parse(fs.readFileSync(LANDMARKS_MANIFEST_PATH, 'utf8'));
    const landmarksDir = path.dirname(LANDMARKS_MANIFEST_PATH);
    const res = validateLandmarksManifest(manifestData, {
      readBuffer: (refPath) => {
        const full = resolveSafeAssetPath(refPath, landmarksDir);
        return full && fs.existsSync(full) ? fs.readFileSync(full) : null;
      },
    });
    assert.equal(res.ok, true, `landmarks_manifest.json validation failed:\n${res.errors.join('\n')}`);
  });

  test('Adaptive hook [landmarks] self-test: accepts valid 6-landmark PNG/WebP pack and catches corrupt/missing/oversized/bad-dim inputs', () => {
    const validFiles = new Map([
      ['/assets/landmarks/landmark_campfire_altar.png', makeMinimalPNG(256, 192, 4096)],
      ['/assets/landmarks/landmark_obs_telescope.png', makeMinimalPNG(256, 256, 4096)],
      ['/assets/landmarks/landmark_hourglass_stele.png', makeMinimalPNG(192, 256, 4096)],
      ['/assets/landmarks/landmark_frost_gate.webp', makeMinimalWebPVP8L(320, 256, 4096)],
      ['/assets/landmarks/landmark_core_ring_pedestal.png', makeMinimalPNG(320, 192, 4096)],
      ['/assets/landmarks/landmark_z_portal_arch.webp', makeMinimalWebPVP8L(224, 256, 4096)],
    ]);

    const validManifest = {
      version: '2.0.0',
      landmarks: {
        prop_landmark_campfire_altar: { path: '/assets/landmarks/landmark_campfire_altar.png', width: 256, height: 192 },
        prop_landmark_obs_telescope: { path: '/assets/landmarks/landmark_obs_telescope.png', width: 256, height: 256 },
        prop_landmark_hourglass_stele: { path: '/assets/landmarks/landmark_hourglass_stele.png', width: 192, height: 256 },
        prop_landmark_frost_gate: { path: '/assets/landmarks/landmark_frost_gate.webp', width: 320, height: 256 },
        prop_landmark_core_ring_pedestal: { path: '/assets/landmarks/landmark_core_ring_pedestal.png', width: 320, height: 192 },
        prop_landmark_z_portal_arch: { path: '/assets/landmarks/landmark_z_portal_arch.webp', width: 224, height: 256 },
      },
    };

    const okRes = validateLandmarksManifest(validManifest, {
      readBuffer: (p) => validFiles.get(p) ?? null,
    });
    assert.equal(okRes.ok, true, `Expected valid 6-landmark pack to pass: ${okRes.errors.join('; ')}`);
    assert.equal(okRes.count, 6);

    // Invalid fixture: wrong count + corrupt magic + empty file + oversized file + dimension mismatch + path traversal
    const badFiles = new Map([
      ['/assets/landmarks/corrupt.png', Buffer.from('NOT_A_PNG_HEADER_1234567890')],
      ['/assets/landmarks/empty.png', Buffer.alloc(0)],
      ['/assets/landmarks/huge.png', makeMinimalPNG(256, 256, 190 * 1024)],
      ['/assets/landmarks/mismatch.png', makeMinimalPNG(128, 128, 1024)],
    ]);
    const badManifest = {
      landmarks: {
        a: { path: '/assets/landmarks/corrupt.png' },
        b: { path: '/assets/landmarks/empty.png' },
        c: { path: '/assets/landmarks/huge.png' },
        d: { path: '/assets/landmarks/mismatch.png', width: 256, height: 256 },
        e: { path: '../escape.png' },
      },
    };
    const badRes = validateLandmarksManifest(badManifest, {
      readBuffer: (p) => badFiles.get(p) ?? null,
    });
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e) => e.includes('expected 6 landmarks')));
    assert.ok(badRes.errors.some((e) => e.includes('invalid PNG/WebP magic')));
    assert.ok(badRes.errors.some((e) => e.includes('missing or empty')));
    assert.ok(badRes.errors.some((e) => e.includes('exceeds budget')));
    assert.ok(badRes.errors.some((e) => e.includes('declared width')));
    assert.ok(badRes.errors.some((e) => e.includes('unsafe path')));
  });

  test('Adaptive hook [ambient & reactive voice]: validates manifest.json ambient/reactive MP3s when present (graceful skip before merge)', () => {
    assert.equal(fs.existsSync(MANIFEST_PATH), true, 'public/assets/manifest.json must exist');
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

    const res = validateWave3AudioEntries(manifest, {
      readBuffer: (refPath) => {
        const full = resolveSafeAssetPath(refPath, PUBLIC_ASSETS_DIR);
        return full && fs.existsSync(full) ? fs.readFileSync(full) : null;
      },
    });
    assert.equal(res.ok, true, `Wave 3 audio validation failed:\n${res.errors.join('\n')}`);
  });

  test('Adaptive hook [ambient & reactive voice] self-test: accepts valid ID3/MPEG MP3s and catches missing/corrupt/over-budget files', () => {
    const validFiles = new Map();
    const validManifest = { ambient: {}, voice: {} };

    WAVE3_AMBIENT_IDS.forEach((id, idx) => {
      const p = `/assets/audio/ambient/${id}.mp3`;
      validManifest.ambient[id] = { path: p, format: 'mp3', loop: true };
      validFiles.set(p, makeMinimalMP3({ withID3: idx % 2 === 0, padBytes: 1024 }));
    });
    WAVE3_REACTIVE_VOICE_IDS.forEach((id, idx) => {
      const p = `/assets/audio/voice/${id}.mp3`;
      validManifest.voice[id] = { path: p, format: 'mp3', transcript: `台词 ${id}` };
      validFiles.set(p, makeMinimalMP3({ withID3: idx % 2 === 1, padBytes: 512 }));
    });

    const okRes = validateWave3AudioEntries(validManifest, {
      readBuffer: (p) => validFiles.get(p) ?? null,
    });
    assert.equal(okRes.ok, true, `Expected valid Wave 3 audio fixture to pass: ${okRes.errors.join('; ')}`);
    assert.equal(okRes.ambientChecked, 4);
    assert.equal(okRes.reactiveVoiceChecked, 6);
    assert.equal(okRes.skippedAll, false);

    // Invalid fixture: missing amb_core_hum, spoofed WAV header as MP3, corrupt ID3 synchsafe, empty file, over-budget file
    const corruptId3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x80, 0x00, 0x00, 0x01, 0xff, 0xfb]);
    const badFiles = new Map([
      ['/assets/audio/ambient/amb_campfire.mp3', Buffer.from('RIFFxxxxWAVEfmt ')],
      ['/assets/audio/ambient/amb_desert_wind.mp3', corruptId3],
      ['/assets/audio/ambient/amb_ice_cavern.mp3', makeMinimalMP3({ withID3: true, padBytes: 230 * 1024 })],
      ['/assets/audio/voice/ella_react_abyss.mp3', Buffer.alloc(0)],
      ['/assets/audio/voice/radio_react_overcharge.mp3', makeMinimalMP3({ withID3: false, padBytes: 90 * 1024 })],
    ]);
    const badManifest = {
      ambient: {
        amb_campfire: { path: '/assets/audio/ambient/amb_campfire.mp3' },
        amb_desert_wind: { path: '/assets/audio/ambient/amb_desert_wind.mp3' },
        amb_ice_cavern: { path: '/assets/audio/ambient/amb_ice_cavern.mp3' },
        // amb_core_hum intentionally omitted
      },
      voice_reactive: {
        ella_react_abyss: { path: '/assets/audio/voice/ella_react_abyss.mp3' },
        radio_react_overcharge: { path: '/assets/audio/voice/radio_react_overcharge.mp3' },
        // remaining 4 intentionally omitted
      },
    };

    const badRes = validateWave3AudioEntries(badManifest, {
      readBuffer: (p) => badFiles.get(p) ?? null,
    });
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e) => e.includes("missing expected bed 'amb_core_hum'")));
    assert.ok(badRes.errors.some((e) => e.includes('amb_campfire') && e.includes('MP3')));
    assert.ok(badRes.errors.some((e) => e.includes('amb_desert_wind') && e.includes('MP3')));
    assert.ok(badRes.errors.some((e) => e.includes('amb_ice_cavern') && e.includes('exceeds')));
    assert.ok(badRes.errors.some((e) => e.includes('ella_react_abyss') && e.includes('missing or empty')));
    assert.ok(badRes.errors.some((e) => e.includes('radio_react_overcharge') && e.includes('exceeds')));
    assert.ok(badRes.errors.some((e) => e.includes("missing expected line 'ella_react_z_shortcut'")));
  });
});
