import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const publicAssetsDir = path.join(root, 'public', 'assets');
const manifestPath = path.join(publicAssetsDir, 'manifest.json');

// Release-grade static asset budgets (binary KiB / MiB)
export const ASSET_BUDGETS = Object.freeze({
  TOTAL_STATIC_BYTES: 15 * 1024 * 1024, // 15 MiB
  ART_MAX_BYTES: 200 * 1024,            // 200 KiB per WebP artwork
  VOICE_MAX_BYTES: 80 * 1024,           // 80 KiB per MP3 voice line
  MUSIC_MAX_BYTES: 700 * 1024,          // 700 KiB per MP3 OST track
  AMBIENT_MAX_BYTES: 220 * 1024,        // 220 KiB per MP3 seamless ambient bed
  SFX_MAX_BYTES: 40 * 1024,             // 40 KiB per MP3 Foley SFX track
  SPRITE_SHEET_MAX_BYTES: 2 * 1024 * 1024, // 2 MiB per sprite atlas sheet
  SPRITE_TOTAL_BYTES: 8 * 1024 * 1024,     // 8 MiB total sprites budget
  PROP_ICON_MAX_BYTES: 200 * 1024,         // 200 KiB per 3D UI prop icon
  PROP_TOTAL_BYTES: 3 * 1024 * 1024,       // 3 MiB total props budget
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Validates WebP binary header:
 * - offset 0..3 === 'RIFF'
 * - offset 8..11 === 'WEBP'
 * - offset 12..15 is a known WebP chunk FourCC ('VP8 ', 'VP8L', or 'VP8X')
 * - RIFF size is structurally plausible
 */
export function isValidWebP(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return false;
  if (buf.toString('ascii', 8, 12) !== 'WEBP') return false;
  const riffSize = buf.readUInt32LE(4);
  if (riffSize < 8 || riffSize + 8 > buf.length + 1) return false;
  const chunkFourCC = buf.toString('ascii', 12, 16);
  return chunkFourCC === 'VP8 ' || chunkFourCC === 'VP8L' || chunkFourCC === 'VP8X';
}

/**
 * Parses pixel width/height from a WebP container (VP8, VP8L, or VP8X).
 * Returns null if unable to parse.
 */
export function parseWebPDimensions(buf) {
  if (!isValidWebP(buf)) return null;
  const chunkFourCC = buf.toString('ascii', 12, 16);
  if (chunkFourCC === 'VP8 ' && buf.length >= 30) {
    // Lossy VP8 bitstream starts with 3-byte frame tag + 0x9d 0x01 0x2a start code at offset 23..25
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunkFourCC === 'VP8L' && buf.length >= 25) {
    if (buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  if (chunkFourCC === 'VP8X' && buf.length >= 30) {
    return {
      width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
      height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
    };
  }
  return null;
}

/**
 * Validates PNG binary header:
 * - exact 8-byte signature \x89PNG\r\n\x1a\n
 * - IHDR chunk at offset 12..15 with positive width & height
 */
export function isValidPNG(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return false;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0;
}

/**
 * Parses pixel width/height from a valid PNG IHDR chunk.
 * Returns null if unable to parse.
 */
export function parsePNGDimensions(buf) {
  if (!isValidPNG(buf)) return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

/**
 * Checks whether two bytes at `offset` form a valid MPEG audio frame sync header:
 * - byte0 === 0xFF
 * - (byte1 & 0xE0) === 0xE0 (11-bit frame sync)
 * - MPEG version bits (byte1 & 0x18) !== 0x08 (reserved)
 * - Layer bits (byte1 & 0x06) !== 0x00 (reserved)
 */
export function hasMpegFrameSync(buf, offset = 0) {
  if (!Buffer.isBuffer(buf) || offset < 0 || offset + 2 > buf.length) return false;
  const b0 = buf[offset];
  const b1 = buf[offset + 1];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return false;
  const versionBits = b1 & 0x18;
  const layerBits = b1 & 0x06;
  return versionBits !== 0x08 && layerBits !== 0x00;
}

/**
 * Validates MP3 binary header:
 * - ID3v2 tag header ('ID3' = 0x49 0x44 0x33) with valid synchsafe size and MPEG sync payload, OR
 * - Direct MPEG audio frame sync header at offset 0 (0xFF, (byte1 & 0xE0) === 0xE0).
 */
export function isValidMP3(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    if (buf.length < 10) return false;
    // Synchsafe 28-bit size bytes must each have MSB = 0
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
    // Scan first 64 bytes after ID3 tag for MPEG frame sync (allows brief zero padding)
    const scanEnd = Math.min(buf.length - 2, payloadOffset + 64);
    for (let i = payloadOffset; i <= scanEnd; i++) {
      if (hasMpegFrameSync(buf, i)) return true;
    }
    return false;
  }
  return hasMpegFrameSync(buf, 0);
}

/**
 * Validates PNG or WebP image buffer based on extension or magic header.
 */
export function isValidImageBuffer(buf, filename = '') {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return isValidPNG(buf);
  if (lower.endsWith('.webp')) return isValidWebP(buf);
  return isValidPNG(buf) || isValidWebP(buf);
}

/**
 * Parses pixel width/height from a PNG or WebP image buffer.
 */
export function parseImageDimensions(buf, filename = '') {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return parsePNGDimensions(buf);
  if (lower.endsWith('.webp')) return parseWebPDimensions(buf);
  return parsePNGDimensions(buf) || parseWebPDimensions(buf);
}

/**
 * Resolves a manifest asset path (e.g. '/assets/art/title_bg.webp' or 'sprites/hero.png')
 * safely inside `baseDir` without allowing path traversal.
 */
export function resolveAssetPath(refPath, baseDir = publicAssetsDir) {
  assert.equal(typeof refPath, 'string', 'Asset path must be a string');
  assert.ok(refPath.trim().length > 0, 'Asset path must not be empty');
  const clean = refPath.replace(/^\/?assets\//, '').replace(/^\/+/, '');
  const normalized = path.normalize(clean);
  assert.equal(
    normalized.startsWith('..') || path.isAbsolute(normalized),
    false,
    `Unsafe asset path traversal detected: ${refPath}`
  );
  return path.join(baseDir, normalized);
}

/**
 * Recursively computes total file size (bytes) under `dir`.
 */
function sumDirectoryBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += sumDirectoryBytes(full);
    } else {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

/**
 * Validates a single Blender sprite atlas definition and its backing PNG/WebP sheet.
 * Supports common atlas schemas:
 * - v2.0 PR #70 format: `{ image, size: { w, h }, frameSize: { w, h }, animations: { [name]: { fps, frames: [{ x, y, w, h }] } } }`
 * - legacy top-level `{ image, frameWidth, frameHeight, animations }`
 * - nested `{ meta: { image, frameWidth, frameHeight }, animations }`
 * - animation values as:
 *   - non-empty array of frame indices (`[0, 1, 2]`) or frame rect objects (`[{ x, y, w, h }]`)
 *   - object `{ frames: [...] | number, start?: number, count?: number, row?: number, fps?: number }`
 */
export function validateSpriteAtlas(atlas, {
  atlasName = 'atlas.json',
  imageBuffer = null,
  imageName = '',
  maxSheetBytes = ASSET_BUDGETS.SPRITE_SHEET_MAX_BYTES,
  requiredAnimations = [],
} = {}) {
  const errors = [];
  if (!atlas || typeof atlas !== 'object' || Array.isArray(atlas)) {
    return { ok: false, errors: [`${atlasName}: atlas JSON must be an object`] };
  }

  const resolvedImage = imageName || atlas.image || atlas.sheet || atlas.meta?.image || '';
  if (typeof resolvedImage !== 'string' || resolvedImage.trim().length === 0) {
    errors.push(`${atlasName}: missing image/sheet reference`);
  }

  let imgDims = null;
  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    errors.push(`${atlasName}: backing image '${resolvedImage}' is missing or empty`);
  } else {
    if (!isValidImageBuffer(imageBuffer, resolvedImage)) {
      errors.push(`${atlasName}: backing image '${resolvedImage}' failed PNG/WebP magic validation`);
    } else {
      imgDims = parseImageDimensions(imageBuffer, resolvedImage);
      if (!imgDims || imgDims.width <= 0 || imgDims.height <= 0) {
        errors.push(`${atlasName}: backing image '${resolvedImage}' dimensions are unreadable or non-positive`);
        imgDims = null;
      } else if (atlas.size && typeof atlas.size === 'object') {
        const declW = atlas.size.w ?? atlas.size.width;
        const declH = atlas.size.h ?? atlas.size.height;
        if (declW !== undefined && declW !== imgDims.width) {
          errors.push(`${atlasName}: declared size.w (${declW}) does not match image width (${imgDims.width})`);
        }
        if (declH !== undefined && declH !== imgDims.height) {
          errors.push(`${atlasName}: declared size.h (${declH}) does not match image height (${imgDims.height})`);
        }
      }
    }
    if (imageBuffer.length > maxSheetBytes) {
      errors.push(
        `${atlasName}: backing image '${resolvedImage}' (${imageBuffer.length} B) exceeds budget (${maxSheetBytes} B)`
      );
    }
  }

  const frameWidth =
    atlas.frameSize?.w ??
    atlas.frameSize?.width ??
    atlas.frameWidth ??
    atlas.meta?.frameSize?.w ??
    atlas.meta?.frameWidth ??
    atlas.grid?.frameWidth;
  const frameHeight =
    atlas.frameSize?.h ??
    atlas.frameSize?.height ??
    atlas.frameHeight ??
    atlas.meta?.frameSize?.h ??
    atlas.meta?.frameHeight ??
    atlas.grid?.frameHeight;
  if (!Number.isInteger(frameWidth) || frameWidth <= 0) {
    errors.push(`${atlasName}: frameWidth / frameSize.w must be a positive integer (got ${frameWidth})`);
  }
  if (!Number.isInteger(frameHeight) || frameHeight <= 0) {
    errors.push(`${atlasName}: frameHeight / frameSize.h must be a positive integer (got ${frameHeight})`);
  }

  const validateFrameRect = (item, animName, idx) => {
    const x = item.x;
    const y = item.y;
    const w = item.w ?? item.width;
    const h = item.h ?? item.height;
    const validRectInts =
      Number.isInteger(x) &&
      x >= 0 &&
      Number.isInteger(y) &&
      y >= 0 &&
      Number.isInteger(w) &&
      w > 0 &&
      Number.isInteger(h) &&
      h > 0;
    if (!validRectInts) {
      errors.push(
        `${atlasName}: animation '${animName}' frame[${idx}] rect must use non-negative integer x/y and positive integer w/h`
      );
      return;
    }
    if (imgDims && (x + w > imgDims.width || y + h > imgDims.height)) {
      errors.push(
        `${atlasName}: animation '${animName}' frame[${idx}] rect (${x},${y},${w}x${h}) exceeds sheet bounds (${imgDims.width}x${imgDims.height})`
      );
    }
  };

  const validateFrameList = (frames, animName) => {
    if (frames.length === 0) {
      errors.push(`${atlasName}: animation '${animName}' frame array must not be empty`);
      return;
    }
    for (let i = 0; i < frames.length; i++) {
      const item = frames[i];
      if (Number.isInteger(item) && item >= 0) {
        continue;
      }
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        validateFrameRect(item, animName, i);
        continue;
      }
      errors.push(`${atlasName}: animation '${animName}' has invalid frame entry at index ${i}`);
    }
  };

  const animations = atlas.animations;
  if (!animations || typeof animations !== 'object' || Array.isArray(animations)) {
    errors.push(`${atlasName}: animations must be a non-empty object`);
  } else {
    const animKeys = Object.keys(animations);
    if (animKeys.length === 0) {
      errors.push(`${atlasName}: animations object must not be empty`);
    }
    for (const reqAnim of requiredAnimations) {
      if (!Object.prototype.hasOwnProperty.call(animations, reqAnim)) {
        errors.push(`${atlasName}: missing required animation '${reqAnim}'`);
      }
    }
    for (const animName of animKeys) {
      const def = animations[animName];
      if (Array.isArray(def)) {
        validateFrameList(def, animName);
      } else if (def && typeof def === 'object') {
        if (Array.isArray(def.frames)) {
          validateFrameList(def.frames, animName);
        } else {
          const hasFrameCount = Number.isInteger(def.frames) && def.frames > 0;
          const hasStartCount =
            Number.isInteger(def.start) &&
            def.start >= 0 &&
            Number.isInteger(def.count) &&
            def.count > 0;
          const hasRowCount =
            Number.isInteger(def.row) &&
            def.row >= 0 &&
            ((Number.isInteger(def.count) && def.count > 0) ||
              (Number.isInteger(def.frames) && def.frames > 0));
          if (!hasFrameCount && !hasStartCount && !hasRowCount) {
            errors.push(`${atlasName}: animation '${animName}' lacks valid frame range or frame list`);
          }
        }
        const fps = def.fps ?? def.frameRate;
        if (fps !== undefined && (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0)) {
          errors.push(`${atlasName}: animation '${animName}' fps must be a positive number`);
        }
      } else {
        errors.push(`${atlasName}: animation '${animName}' definition must be an array or object`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Validates a 3D UI props manifest (from `props_manifest.json` or `manifest.json#props`).
 * Supports object maps (`{ id: { path, ... } }`) or arrays (`[{ id, path, ... }]`).
 */
export function validatePropsManifest(propsData, {
  readBuffer,
  maxPropBytes = ASSET_BUDGETS.PROP_ICON_MAX_BYTES,
  maxTotalBytes = ASSET_BUDGETS.PROP_TOTAL_BYTES,
} = {}) {
  const errors = [];
  const rawEntries = [];

  if (Array.isArray(propsData)) {
    for (let i = 0; i < propsData.length; i++) {
      const item = propsData[i];
      if (!item || typeof item !== 'object') {
        errors.push(`props[${i}]: entry must be an object`);
        continue;
      }
      rawEntries.push({ id: item.id ?? `prop_${i}`, entry: item });
    }
  } else if (propsData && typeof propsData === 'object') {
    const mapObj = propsData.props && typeof propsData.props === 'object' ? propsData.props : propsData;
    for (const [id, entry] of Object.entries(mapObj)) {
      if (id === 'version' || id === 'project' || id === 'base_path' || id === 'summary') continue;
      if (typeof entry === 'string') {
        rawEntries.push({ id, entry: { path: entry } });
      } else if (entry && typeof entry === 'object') {
        rawEntries.push({ id, entry });
      } else {
        errors.push(`props.${id}: entry must be an object or path string`);
      }
    }
  } else {
    return { ok: false, errors: ['props manifest must be an object or array'], totalBytes: 0, count: 0 };
  }

  if (rawEntries.length === 0) {
    errors.push('props manifest contains zero prop entries');
  }

  const seenIds = new Set();
  const seenPaths = new Set();
  let totalBytes = 0;

  for (const { id, entry } of rawEntries) {
    if (!id || typeof id !== 'string') {
      errors.push('prop entry missing string id');
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`duplicate prop id: ${id}`);
    }
    seenIds.add(id);

    const refPath = entry.path ?? entry.file ?? entry.image;
    if (typeof refPath !== 'string' || refPath.trim().length === 0) {
      errors.push(`prop '${id}': missing path`);
      continue;
    }
    const normPath = refPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (seenPaths.has(normPath)) {
      errors.push(`duplicate prop path: ${refPath}`);
    }
    seenPaths.add(normPath);

    const buf = typeof readBuffer === 'function' ? readBuffer(refPath, id) : null;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      errors.push(`prop '${id}' (${refPath}): file missing or empty`);
      continue;
    }
    if (!isValidImageBuffer(buf, refPath)) {
      errors.push(`prop '${id}' (${refPath}): failed PNG/WebP magic header check`);
    }
    if (buf.length > maxPropBytes) {
      errors.push(`prop '${id}' (${refPath}): size ${buf.length} B exceeds budget ${maxPropBytes} B`);
    }
    totalBytes += buf.length;
  }

  if (totalBytes > maxTotalBytes) {
    errors.push(`props total size ${totalBytes} B exceeds budget ${maxTotalBytes} B`);
  }

  return { ok: errors.length === 0, errors, totalBytes, count: rawEntries.length };
}

// ============================================================================
// 1. Release-Grade Multimedia Asset Contract (public/assets/manifest.json)
// ============================================================================
describe('v2.0 Release-grade multimedia asset contract (public/assets/manifest.json)', () => {
  test('manifest.json exists, has complete schema, exact 17 art / 18 voice / 4 music / 4 ambient / 8 sfx counts, and zero duplicate IDs or paths', () => {
    assert.equal(fs.existsSync(manifestPath), true, 'public/assets/manifest.json must exist');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(typeof manifest.version, 'string', 'manifest.version must be a string');
    assert.ok(manifest.art && typeof manifest.art === 'object', 'manifest.art must be an object');
    assert.ok(manifest.voice && typeof manifest.voice === 'object', 'manifest.voice must be an object');
    assert.ok(manifest.music && typeof manifest.music === 'object', 'manifest.music must be an object');
    assert.ok(manifest.ambient && typeof manifest.ambient === 'object', 'manifest.ambient must be an object');
    assert.ok(manifest.sfx && typeof manifest.sfx === 'object', 'manifest.sfx must be an object');

    const artEntries = Object.entries(manifest.art);
    const voiceEntries = Object.entries(manifest.voice);
    const musicEntries = Object.entries(manifest.music);
    const ambientEntries = Object.entries(manifest.ambient);
    const sfxEntries = Object.entries(manifest.sfx);
    const spriteEntries = manifest.sprites && typeof manifest.sprites === 'object'
      ? Object.entries(manifest.sprites)
      : [];

    assert.equal(artEntries.length, 17, `Expected 17 art assets, found ${artEntries.length}`);
    assert.equal(voiceEntries.length, 18, `Expected 18 voice assets, found ${voiceEntries.length}`);
    assert.equal(musicEntries.length, 4, `Expected 4 music OST assets, found ${musicEntries.length}`);
    assert.equal(ambientEntries.length, 4, `Expected 4 ambient bed assets, found ${ambientEntries.length}`);
    assert.equal(sfxEntries.length, 8, `Expected 8 Foley SFX assets, found ${sfxEntries.length}`);

    if (manifest.summary) {
      assert.equal(manifest.summary.art_count, artEntries.length);
      assert.equal(manifest.summary.voice_count, voiceEntries.length);
      assert.equal(manifest.summary.music_count, musicEntries.length);
      if (manifest.summary.ambient_count !== undefined) {
        assert.equal(manifest.summary.ambient_count, ambientEntries.length);
      }
      if (manifest.summary.sfx_count !== undefined) {
        assert.equal(manifest.summary.sfx_count, sfxEntries.length);
      }
      if (manifest.summary.sprite_count !== undefined) {
        assert.equal(manifest.summary.sprite_count, spriteEntries.length);
      }
      assert.equal(
        manifest.summary.total_media_files,
        artEntries.length + voiceEntries.length + musicEntries.length + ambientEntries.length + sfxEntries.length + spriteEntries.length
      );
    }

    const seenIds = new Set();
    const seenPaths = new Set();
    for (const [group, entries] of [
      ['art', artEntries],
      ['voice', voiceEntries],
      ['music', musicEntries],
      ['ambient', ambientEntries],
      ['sfx', sfxEntries],
      ['sprites', spriteEntries],
    ]) {
      for (const [id, entry] of entries) {
        assert.ok(id.trim().length > 0, `${group}: empty asset ID`);
        assert.equal(seenIds.has(id), false, `Duplicate asset ID across manifest: ${id}`);
        seenIds.add(id);

        assert.equal(typeof entry.path, 'string', `${group}.${id}: missing string path`);
        const fullPath = resolveAssetPath(entry.path);
        const normKey = path.relative(publicAssetsDir, fullPath).replace(/\\/g, '/').toLowerCase();
        assert.equal(seenPaths.has(normKey), false, `Duplicate asset path in manifest: ${entry.path}`);
        seenPaths.add(normKey);
        assert.equal(fs.existsSync(fullPath), true, `Broken manifest link (${group}.${id}): ${entry.path}`);
        if (entry.atlas) {
          const atlasPath = resolveAssetPath(entry.atlas);
          assert.equal(fs.existsSync(atlasPath), true, `Broken sprite atlas link (${group}.${id}): ${entry.atlas}`);
        }
      }
    }
  });

  test('art assets (17 WebP): non-empty, valid RIFF+WEBP magic & dimensions, each <= 200 KiB', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const artEntries = Object.entries(manifest.art);
    assert.equal(artEntries.length, 17);

    for (const [id, entry] of artEntries) {
      const fullPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(fullPath), true, `Missing art file: ${entry.path}`);
      const buf = fs.readFileSync(fullPath);

      assert.ok(buf.length > 0, `Empty art file: ${id}`);
      assert.equal(entry.format, 'webp', `art.${id} format should be 'webp'`);
      assert.equal(
        isValidWebP(buf),
        true,
        `art.${id} (${entry.path}) failed RIFF/WEBP magic header check`
      );

      const dims = parseWebPDimensions(buf);
      assert.ok(dims && dims.width > 0 && dims.height > 0, `art.${id}: unreadable WebP dimensions`);
      if (Number.isInteger(entry.width)) {
        assert.equal(dims.width, entry.width, `art.${id}: WebP width mismatch`);
      }
      if (Number.isInteger(entry.height)) {
        assert.equal(dims.height, entry.height, `art.${id}: WebP height mismatch`);
      }
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(buf.length, entry.size_bytes, `art.${id}: disk size mismatch vs manifest.size_bytes`);
      }

      assert.ok(
        buf.length <= ASSET_BUDGETS.ART_MAX_BYTES,
        `art.${id} (${buf.length} B / ${(buf.length / 1024).toFixed(2)} KiB) exceeds 200 KiB budget`
      );
    }
  });

  test('voice assets (18 MP3): non-empty, valid ID3/MPEG frame sync magic, each <= 80 KiB', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const voiceEntries = Object.entries(manifest.voice);
    assert.equal(voiceEntries.length, 18);

    for (const [id, entry] of voiceEntries) {
      const fullPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(fullPath), true, `Missing voice file: ${entry.path}`);
      const buf = fs.readFileSync(fullPath);

      assert.ok(buf.length > 0, `Empty voice file: ${id}`);
      assert.equal(entry.format, 'mp3', `voice.${id} format should be 'mp3'`);
      assert.equal(
        isValidMP3(buf),
        true,
        `voice.${id} (${entry.path}) failed ID3/MPEG sync magic check`
      );
      assert.ok(
        typeof entry.transcript === 'string' && entry.transcript.trim().length > 0,
        `voice.${id} must declare a non-empty transcript`
      );
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(buf.length, entry.size_bytes, `voice.${id}: disk size mismatch vs manifest.size_bytes`);
      }

      assert.ok(
        buf.length <= ASSET_BUDGETS.VOICE_MAX_BYTES,
        `voice.${id} (${buf.length} B / ${(buf.length / 1024).toFixed(2)} KiB) exceeds 80 KiB budget`
      );
    }
  });

  test('music OST assets (4 MP3): non-empty, valid ID3/MPEG frame sync magic, each <= 700 KiB', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const musicEntries = Object.entries(manifest.music);
    assert.equal(musicEntries.length, 4);

    for (const [id, entry] of musicEntries) {
      const fullPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(fullPath), true, `Missing music file: ${entry.path}`);
      const buf = fs.readFileSync(fullPath);

      assert.ok(buf.length > 0, `Empty music file: ${id}`);
      assert.equal(entry.format, 'mp3', `music.${id} format should be 'mp3'`);
      assert.equal(
        isValidMP3(buf),
        true,
        `music.${id} (${entry.path}) failed ID3/MPEG sync magic check`
      );
      assert.equal(entry.loop, true, `music.${id} OST must be marked loop: true`);
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(buf.length, entry.size_bytes, `music.${id}: disk size mismatch vs manifest.size_bytes`);
      }

      assert.ok(
        buf.length <= ASSET_BUDGETS.MUSIC_MAX_BYTES,
        `music.${id} (${buf.length} B / ${(buf.length / 1024).toFixed(2)} KiB) exceeds 700 KiB budget`
      );
    }
  });

  test('ambient bed assets (4 MP3): non-empty, valid ID3/MPEG frame sync magic, loop: true, each <= 220 KiB', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const ambientEntries = Object.entries(manifest.ambient);
    assert.equal(ambientEntries.length, 4);

    for (const [id, entry] of ambientEntries) {
      const fullPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(fullPath), true, `Missing ambient file: ${entry.path}`);
      const buf = fs.readFileSync(fullPath);

      assert.ok(buf.length > 0, `Empty ambient file: ${id}`);
      assert.equal(entry.format, 'mp3', `ambient.${id} format should be 'mp3'`);
      assert.equal(
        isValidMP3(buf),
        true,
        `ambient.${id} (${entry.path}) failed ID3/MPEG sync magic check`
      );
      assert.equal(entry.loop, true, `ambient.${id} must be marked loop: true`);
      assert.equal(entry.seamless, true, `ambient.${id} must be marked seamless: true`);
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(buf.length, entry.size_bytes, `ambient.${id}: disk size mismatch vs manifest.size_bytes`);
      }

      assert.ok(
        buf.length <= ASSET_BUDGETS.AMBIENT_MAX_BYTES,
        `ambient.${id} (${buf.length} B / ${(buf.length / 1024).toFixed(2)} KiB) exceeds 220 KiB budget`
      );
    }
  });

  test('sfx assets (8 MP3): non-empty, valid ID3/MPEG frame sync magic, each <= 40 KiB', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const sfxEntries = Object.entries(manifest.sfx);
    assert.equal(sfxEntries.length, 8);

    for (const [id, entry] of sfxEntries) {
      const fullPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(fullPath), true, `Missing sfx file: ${entry.path}`);
      const buf = fs.readFileSync(fullPath);

      assert.ok(buf.length > 0, `Empty sfx file: ${id}`);
      assert.equal(entry.format, 'mp3', `sfx.${id} format should be 'mp3'`);
      assert.equal(
        isValidMP3(buf),
        true,
        `sfx.${id} (${entry.path}) failed ID3/MPEG sync magic check`
      );
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(buf.length, entry.size_bytes, `sfx.${id}: disk size mismatch vs manifest.size_bytes`);
      }

      assert.ok(
        buf.length <= ASSET_BUDGETS.SFX_MAX_BYTES,
        `sfx.${id} (${buf.length} B / ${(buf.length / 1024).toFixed(2)} KiB) exceeds 40 KiB budget`
      );
    }
  });

  test('total static asset package size <= 15 MiB and matches manifest summary byte total', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    let declaredMediaBytes = 0;
    for (const group of ['art', 'voice', 'music', 'ambient', 'sfx', 'sprites']) {
      if (!manifest[group] || typeof manifest[group] !== 'object') continue;
      for (const entry of Object.values(manifest[group])) {
        declaredMediaBytes += fs.statSync(resolveAssetPath(entry.path)).size;
      }
    }

    if (manifest.summary && Number.isInteger(manifest.summary.total_size_bytes)) {
      assert.equal(
        declaredMediaBytes,
        manifest.summary.total_size_bytes,
        `Declared media bytes (${declaredMediaBytes}) must match manifest.summary.total_size_bytes (${manifest.summary.total_size_bytes})`
      );
    }

    const totalStaticBytes = sumDirectoryBytes(publicAssetsDir);
    assert.ok(totalStaticBytes > 0, 'public/assets total size must be positive');
    assert.ok(
      totalStaticBytes <= ASSET_BUDGETS.TOTAL_STATIC_BYTES,
      `Total static assets (${totalStaticBytes} B / ${(totalStaticBytes / (1024 * 1024)).toFixed(2)} MiB) exceed 15 MiB budget`
    );
  });
});

// ============================================================================
// 2. Adaptive Extension Hooks (Blender Sprites & 3D UI Props — Non-blocking until merged)
// ============================================================================
describe('v2.0 Adaptive extension hooks for Blender sprites & 3D UI props', () => {
  test('Adaptive hook [sprites]: validates public/assets/sprites/ atlases & manifest.sprites when present', () => {
    const manifest = fs.existsSync(manifestPath)
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : {};
    const spritesDir = path.join(publicAssetsDir, 'sprites');

    const atlasDescriptors = [];
    const standaloneSprites = [];
    if (manifest.sprites && typeof manifest.sprites === 'object') {
      for (const [id, entry] of Object.entries(manifest.sprites)) {
        const atlasRef = typeof entry === 'string' ? entry : (entry.atlas || entry.path);
        if (atlasRef && atlasRef.endsWith('.json')) {
          atlasDescriptors.push({ id, atlasPath: resolveAssetPath(atlasRef) });
        } else if (entry && typeof entry === 'object' && typeof entry.path === 'string') {
          standaloneSprites.push({ id, entry });
        }
      }
    }
    if (fs.existsSync(spritesDir)) {
      for (const file of fs.readdirSync(spritesDir)) {
        if (file.endsWith('_atlas.json')) {
          const full = path.join(spritesDir, file);
          if (!atlasDescriptors.some((d) => path.resolve(d.atlasPath) === path.resolve(full))) {
            atlasDescriptors.push({ id: file, atlasPath: full });
          }
        }
      }
    }

    if (atlasDescriptors.length === 0) {
      // Blender sprite PR not merged yet; pass gracefully without blocking CI
      return;
    }

    let totalSpriteBytes = 0;
    for (const { id, atlasPath } of atlasDescriptors) {
      assert.equal(fs.existsSync(atlasPath), true, `Missing sprite atlas JSON: ${atlasPath}`);
      const atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
      const imageRef = atlas.image || atlas.sheet || atlas.meta?.image;
      assert.ok(imageRef, `Sprite atlas ${id} must declare an image path`);
      const imgPath = imageRef.includes('/')
        ? resolveAssetPath(imageRef)
        : path.join(path.dirname(atlasPath), path.basename(imageRef));
      assert.equal(fs.existsSync(imgPath), true, `Missing sprite sheet ${imageRef} for ${id}`);
      const imgBuf = fs.readFileSync(imgPath);
      totalSpriteBytes += imgBuf.length;

      const isAstronautAtlas = path.basename(atlasPath) === 'astronaut_atlas.json';
      const result = validateSpriteAtlas(atlas, {
        atlasName: id,
        imageBuffer: imgBuf,
        imageName: path.basename(imgPath),
        requiredAnimations: isAstronautAtlas ? ['walk_into_z', 'walk_out_z'] : [],
      });
      assert.equal(result.ok, true, `Sprite atlas validation failed:\n${result.errors.join('\n')}`);
    }

    for (const { id, entry } of standaloneSprites) {
      const imgPath = resolveAssetPath(entry.path);
      assert.equal(fs.existsSync(imgPath), true, `Missing standalone sprite ${entry.path} for ${id}`);
      const imgBuf = fs.readFileSync(imgPath);
      assert.equal(
        isValidImageBuffer(imgBuf, entry.path),
        true,
        `Standalone sprite ${id} (${entry.path}) failed PNG/WebP magic validation`
      );
      if (Number.isInteger(entry.size_bytes)) {
        assert.equal(imgBuf.length, entry.size_bytes, `sprites.${id}: disk size mismatch vs manifest.size_bytes`);
      }
      assert.ok(
        imgBuf.length <= ASSET_BUDGETS.SPRITE_SHEET_MAX_BYTES,
        `sprites.${id} (${imgBuf.length} B) exceeds single sprite budget`
      );
      totalSpriteBytes += imgBuf.length;
    }

    assert.ok(
      totalSpriteBytes <= ASSET_BUDGETS.SPRITE_TOTAL_BYTES,
      `Sprites total size (${totalSpriteBytes} B) exceeds 8 MiB budget`
    );
  });

  test('Adaptive hook [props]: validates public/assets/props/props_manifest.json or manifest.props when present', () => {
    const manifest = fs.existsSync(manifestPath)
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : {};
    const propsDir = path.join(publicAssetsDir, 'props');
    const propsManifestPath = path.join(propsDir, 'props_manifest.json');

    const hasManifestProps = Boolean(manifest.props && Object.keys(manifest.props).length > 0);
    const hasPropsFile = fs.existsSync(propsManifestPath);

    if (!hasManifestProps && !hasPropsFile) {
      // 3D UI props PR not merged yet; pass gracefully without blocking CI
      return;
    }

    if (hasManifestProps) {
      const res = validatePropsManifest(manifest.props, {
        readBuffer: (refPath) => {
          const full = resolveAssetPath(refPath);
          return fs.existsSync(full) ? fs.readFileSync(full) : null;
        },
      });
      assert.equal(res.ok, true, `manifest.props validation failed:\n${res.errors.join('\n')}`);
    }

    if (hasPropsFile) {
      const propsJson = JSON.parse(fs.readFileSync(propsManifestPath, 'utf8'));
      const res = validatePropsManifest(propsJson, {
        readBuffer: (refPath) => {
          const full = refPath.includes('/')
            ? resolveAssetPath(refPath)
            : path.join(propsDir, path.basename(refPath));
          return fs.existsSync(full) ? fs.readFileSync(full) : null;
        },
      });
      assert.equal(res.ok, true, `props_manifest.json validation failed:\n${res.errors.join('\n')}`);
    }
  });
});

// ============================================================================
// 3. Pure In-Memory Self-Tests for Magic Header & Adaptive Hook Validators
// ============================================================================
describe('v2.0 Asset validator & adaptive hook self-tests (in-memory fixtures)', () => {
  function makeSyntheticPNG(width = 64, height = 64, extraBytes = 32) {
    const buf = Buffer.alloc(33 + extraBytes);
    PNG_SIGNATURE.copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write('IHDR', 12, 'ascii');
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    return buf;
  }

  function makeSyntheticWebP(width = 128, height = 128) {
    const buf = Buffer.alloc(30);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(22, 4);
    buf.write('WEBP', 8, 'ascii');
    buf.write('VP8X', 12, 'ascii');
    buf.writeUInt32LE(10, 16);
    const wMinus1 = width - 1;
    const hMinus1 = height - 1;
    buf[24] = wMinus1 & 0xff;
    buf[25] = (wMinus1 >> 8) & 0xff;
    buf[26] = (wMinus1 >> 16) & 0xff;
    buf[27] = hMinus1 & 0xff;
    buf[28] = (hMinus1 >> 8) & 0xff;
    buf[29] = (hMinus1 >> 16) & 0xff;
    return buf;
  }

  function makeSyntheticMP3({ withId3 = true, syncB1 = 0xfb } = {}) {
    if (!withId3) {
      return Buffer.from([0xff, syncB1, 0x90, 0x00, 0x00, 0x00]);
    }
    // 10-byte ID3 header + 4-byte tag body + 4-byte MPEG frame
    return Buffer.from([
      0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04,
      0x00, 0x00, 0x00, 0x00,
      0xff, syncB1, 0x90, 0x00,
    ]);
  }

  test('binary magic validators accept valid WebP/PNG/MP3 and reject spoofed or corrupt buffers', () => {
    const validWebP = makeSyntheticWebP(256, 128);
    assert.equal(isValidWebP(validWebP), true);
    assert.deepEqual(parseWebPDimensions(validWebP), { width: 256, height: 128 });

    // Spoofed WAVE container or HTML 404 masquerading as WebP
    const fakeRiffWave = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00', 'binary');
    assert.equal(isValidWebP(fakeRiffWave), false);
    assert.equal(isValidWebP(Buffer.from('<html>404 Not Found</html>')), false);
    assert.equal(isValidWebP(Buffer.alloc(0)), false);

    // Valid & corrupt PNG
    assert.equal(isValidPNG(makeSyntheticPNG(64, 64)), true);
    assert.equal(isValidPNG(makeSyntheticPNG(0, 64)), false);
    assert.equal(isValidPNG(validWebP), false);

    // Valid ID3+MPEG sync & raw MPEG sync; reject bad sync or empty ID3
    assert.equal(isValidMP3(makeSyntheticMP3({ withId3: true })), true);
    assert.equal(isValidMP3(makeSyntheticMP3({ withId3: false, syncB1: 0xf3 })), true);
    assert.equal(isValidMP3(Buffer.from([0xff, 0x00, 0x90, 0x00])), false);
    assert.equal(isValidMP3(Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])), false);
    assert.equal(isValidMP3(Buffer.from('not an mp3 file')), false);
  });

  test('validateSpriteAtlas accepts valid Blender atlas schemas and catches invalid metadata, corrupt image & budget overflow', () => {
    const goodAtlas = {
      image: 'astronaut_sheet.png',
      frameWidth: 64,
      frameHeight: 64,
      animations: {
        idle_side: { row: 0, frames: 4, fps: 8 },
        walk_into_z: [4, 5, 6, 7],
        walk_out_z: { start: 8, count: 4, fps: 10 },
      },
    };
    const goodPng = makeSyntheticPNG(256, 256);
    const okRes = validateSpriteAtlas(goodAtlas, {
      atlasName: 'astronaut_atlas.json',
      imageBuffer: goodPng,
      requiredAnimations: ['walk_into_z', 'walk_out_z'],
    });
    assert.equal(okRes.ok, true, okRes.errors.join('; '));

    // Accept v2.0 PR #70 frameSize + rect frames schema & enforce bounds/required depth animations
    const v2RectAtlas = {
      version: '2.0',
      image: 'astronaut_sheet.png',
      size: { w: 256, h: 256 },
      frameSize: { w: 64, h: 64 },
      animations: {
        idle_side: { fps: 6, frames: [{ x: 0, y: 0, w: 64, h: 64 }] },
        walk_into_z: { fps: 12, frames: [{ x: 64, y: 0, w: 64, h: 64 }] },
        walk_out_z: { fps: 12, frames: [{ x: 128, y: 0, w: 64, h: 64 }] },
      },
    };
    const v2OkRes = validateSpriteAtlas(v2RectAtlas, {
      atlasName: 'astronaut_atlas.json',
      imageBuffer: goodPng,
      requiredAnimations: ['walk_into_z', 'walk_out_z'],
    });
    assert.equal(v2OkRes.ok, true, v2OkRes.errors.join('; '));

    // Reject out-of-bounds frame rects & missing required depth animations
    const outOfBoundsRes = validateSpriteAtlas(
      {
        image: 'astronaut_sheet.png',
        frameSize: { w: 64, h: 64 },
        animations: {
          idle_side: { fps: 6, frames: [{ x: 224, y: 0, w: 64, h: 64 }] },
        },
      },
      {
        atlasName: 'astronaut_atlas.json',
        imageBuffer: goodPng,
        requiredAnimations: ['walk_into_z', 'walk_out_z'],
      }
    );
    assert.equal(outOfBoundsRes.ok, false);
    assert.ok(outOfBoundsRes.errors.some((e) => e.includes('exceeds sheet bounds')));
    assert.ok(outOfBoundsRes.errors.some((e) => e.includes('walk_into_z')));
    assert.ok(outOfBoundsRes.errors.some((e) => e.includes('walk_out_z')));

    // Reject zero/negative frame dimensions & empty animations
    const badMetaRes = validateSpriteAtlas(
      { image: 'hero.png', frameWidth: 0, frameHeight: -16, animations: {} },
      { atlasName: 'bad_atlas.json', imageBuffer: goodPng }
    );
    assert.equal(badMetaRes.ok, false);
    assert.ok(badMetaRes.errors.some((e) => e.includes('frameWidth')));
    assert.ok(badMetaRes.errors.some((e) => e.includes('frameHeight')));
    assert.ok(badMetaRes.errors.some((e) => e.includes('animations')));

    // Reject corrupt backing image
    const badImgRes = validateSpriteAtlas(goodAtlas, {
      atlasName: 'corrupt_atlas.json',
      imageBuffer: Buffer.from('corrupted-png-bytes'),
    });
    assert.equal(badImgRes.ok, false);
    assert.ok(badImgRes.errors.some((e) => e.includes('magic validation')));

    // Reject over-budget sheet
    const overBudgetRes = validateSpriteAtlas(goodAtlas, {
      atlasName: 'heavy_atlas.json',
      imageBuffer: goodPng,
      maxSheetBytes: 16,
    });
    assert.equal(overBudgetRes.ok, false);
    assert.ok(overBudgetRes.errors.some((e) => e.includes('exceeds budget')));
  });

  test('validatePropsManifest accepts valid 3D UI prop packs and catches duplicates, corrupt headers & over-budget icons', () => {
    const pngBuf = makeSyntheticPNG(128, 128);
    const webpBuf = makeSyntheticWebP(128, 128);
    const files = new Map([
      ['/assets/props/memory_core.png', pngBuf],
      ['/assets/props/sand_prism.webp', webpBuf],
    ]);

    const okRes = validatePropsManifest(
      {
        memory_core: { path: '/assets/props/memory_core.png' },
        sand_prism: { path: '/assets/props/sand_prism.webp' },
      },
      { readBuffer: (p) => files.get(p) ?? null }
    );
    assert.equal(okRes.ok, true, okRes.errors.join('; '));
    assert.equal(okRes.count, 2);

    // Reject duplicate paths, missing files, corrupt headers & budget overflow
    const badFiles = new Map([
      ['/assets/props/a.png', Buffer.from('fake-png')],
      ['/assets/props/b.webp', webpBuf],
    ]);
    const badRes = validatePropsManifest(
      [
        { id: 'dup', path: '/assets/props/a.png' },
        { id: 'dup', path: '/assets/props/a.png' },
        { id: 'missing', path: '/assets/props/missing.png' },
        { id: 'heavy', path: '/assets/props/b.webp' },
      ],
      {
        readBuffer: (p) => badFiles.get(p) ?? null,
        maxPropBytes: 16,
      }
    );
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some((e) => e.includes('duplicate prop id')));
    assert.ok(badRes.errors.some((e) => e.includes('duplicate prop path')));
    assert.ok(badRes.errors.some((e) => e.includes('magic header')));
    assert.ok(badRes.errors.some((e) => e.includes('missing or empty')));
    assert.ok(badRes.errors.some((e) => e.includes('exceeds budget')));
  });
});
