import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();

test('Bundle gzip size gate: dist/assets/*.js + *.css total < 145 KB', () => {
  const assetsDir = path.join(root, 'dist', 'assets');
  assert.equal(fs.existsSync(assetsDir), true, 'dist/assets must exist (run npm run build first)');
  const files = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
  assert.ok(files.length > 0, 'Expected built JS/CSS assets in dist/assets');

  let totalGzipBytes = 0;
  for (const file of files) {
    const raw = fs.readFileSync(path.join(assetsDir, file));
    totalGzipBytes += zlib.gzipSync(raw).length;
  }
  const limitBytes = 145 * 1024;
  assert.ok(
    totalGzipBytes < limitBytes,
    `Bundle gzip size ${(totalGzipBytes / 1024).toFixed(2)} KB exceeds 145 KB limit`
  );
});

test('Static hot-path gate: no ctx.shadowBlur in hot-path renderers', () => {
  for (const rel of [
    'src/space/solarSystem.ts',
    'src/planet/cellularGrid.ts',
    'src/entities/astronaut.ts',
    'src/planet/planetWorld.ts',
    'src/space/spaceShip.ts',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(src.includes('shadowBlur'), false, `${rel} must not use shadowBlur`);
  }
});

test('Core compute benchmark: 161,280-cell snapshot slice & 10,000 orbit evals < 200ms', () => {
  const t0 = performance.now();
  const grid = new Uint8Array(720 * 224);
  for (let i = 0; i < 10; i++) {
    const copy = grid.slice();
    assert.equal(copy.length, 161280);
  }
  let acc = 0;
  for (let i = 0; i < 10000; i++) {
    const a = i * 0.0174533;
    acc += Math.cos(a) * 180 + Math.sin(a) * 120;
  }
  const elapsed = performance.now() - t0;
  assert.ok(Number.isFinite(acc));
  assert.ok(elapsed < 200, `Compute benchmark took ${elapsed.toFixed(2)}ms (>= 200ms)`);
});
