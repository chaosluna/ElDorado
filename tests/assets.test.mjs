import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const publicAssetsDir = path.join(root, 'public', 'assets');

function collectAssetPaths(obj, out = []) {
  if (typeof obj === 'string') {
    if (obj.startsWith('assets/') || obj.startsWith('/assets/') || /\.(png|webp|jpg|jpeg|mp3|wav|ogg|json)$/i.test(obj)) {
      out.push(obj);
    }
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectAssetPaths(item, out);
  } else if (obj && typeof obj === 'object') {
    for (const val of Object.values(obj)) collectAssetPaths(val, out);
  }
  return out;
}

test('Multimedia manifest integrity: all declared assets exist and are non-empty', () => {
  const manifestPath = path.join(publicAssetsDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    // Asset PR not merged yet; skip gracefully without failing CI
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const refs = collectAssetPaths(manifest);
  assert.ok(refs.length > 0, 'manifest.json should declare at least one asset');

  for (const ref of refs) {
    const clean = ref.replace(/^\/?assets\//, '');
    const fullPath = path.join(publicAssetsDir, clean);
    assert.equal(fs.existsSync(fullPath), true, `Missing asset referenced in manifest.json: ${ref}`);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 0, `Empty asset file: ${ref}`);
  }
});

test('Sprite atlas integrity: all *_atlas.json files reference existing non-empty PNGs', () => {
  const spritesDir = path.join(publicAssetsDir, 'sprites');
  if (!fs.existsSync(spritesDir)) return;

  const atlasFiles = fs.readdirSync(spritesDir).filter((f) => f.endsWith('_atlas.json'));
  for (const file of atlasFiles) {
    const atlasPath = path.join(spritesDir, file);
    const atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
    const imageName = atlas.image || atlas.meta?.image;
    if (!imageName) continue;
    const imgPath = path.join(spritesDir, path.basename(imageName));
    assert.equal(fs.existsSync(imgPath), true, `Missing sprite sheet ${imageName} for ${file}`);
    assert.ok(fs.statSync(imgPath).size > 0, `Empty sprite sheet ${imageName} for ${file}`);
  }
});
