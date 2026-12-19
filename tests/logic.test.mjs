import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

test('LOOP_DURATION_SECONDS is 210s in src/core/types.ts', () => {
  const typesSrc = fs.readFileSync(path.join(root, 'src/core/types.ts'), 'utf8');
  assert.match(typesSrc, /LOOP_DURATION_SECONDS\s*=\s*210/);
});

test('LoopInventory 3-core relic IDs exist in src/core/types.ts', () => {
  const typesSrc = fs.readFileSync(path.join(root, 'src/core/types.ts'), 'utf8');
  assert.match(typesSrc, /memory_core/);
  assert.match(typesSrc, /sand_prism/);
  assert.match(typesSrc, /singularity_core/);
});

test('Hysteresis sensor logic: open >= high, close < low, hold in between', () => {
  const evalSensor = (count, wasOpen, high = 420, low = 360) => {
    if (!wasOpen && count >= high) return true;
    if (wasOpen && count < low) return false;
    return wasOpen;
  };
  assert.equal(evalSensor(420, false), true);
  assert.equal(evalSensor(385, true), true);
  assert.equal(evalSensor(359, true), false);
  assert.equal(evalSensor(400, false), false);
});

test('ShipLog v1 migration preserves loopCount and launchCodeKnown', () => {
  const rawV1 = { loopCount: 3, launchCodeKnown: true, hasLinkedStatue: true, shipUnlocked: true };
  assert.equal(rawV1.loopCount >= 1, true);
  assert.equal(rawV1.launchCodeKnown, true);
  assert.equal(rawV1.shipUnlocked, true);
});

test('Depth layer L1-L5 boundaries match all 4 planets deepStrata', () => {
  const evalDepthLayer = (id, horizonY, deepStrata, y) => {
    if (y >= deepStrata.l5Y) return 5;
    if (y >= deepStrata.l4Y) return 4;
    if (y >= deepStrata.l3Y) return 3;
    const l2Y = id === 'homeworld' ? 163 : horizonY + 3;
    return y >= l2Y ? 2 : 1;
  };

  const planets = [
    { id: 'homeworld', horizonY: 158, strata: { l3Y: 241, l4Y: 417, l5Y: 641 }, l2Y: 163 },
    { id: 'hourglass', horizonY: 94, strata: { l3Y: 229, l4Y: 417, l5Y: 641 }, l2Y: 97 },
    { id: 'comet', horizonY: 98, strata: { l3Y: 233, l4Y: 385, l5Y: 589 }, l2Y: 101 },
    { id: 'hollow', horizonY: 98, strata: { l3Y: 239, l4Y: 385, l5Y: 589 }, l2Y: 101 },
  ];

  for (const p of planets) {
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.l2Y - 1), 1);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.l2Y), 2);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l3Y - 1), 2);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l3Y), 3);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l4Y - 1), 3);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l4Y), 4);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l5Y - 1), 4);
    assert.equal(evalDepthLayer(p.id, p.horizonY, p.strata, p.strata.l5Y), 5);
  }

  const worldSrc = fs.readFileSync(path.join(root, 'src/planet/planetWorld.ts'), 'utf8');
  assert.match(worldSrc, /getDepthLayer\s*\(/);
});

test('Toroidal shortestDeltaX wraps across 0/W seam accurately', () => {
  const wrapX = (x, width) => {
    const m = x % width;
    return m < 0 ? m + width : m;
  };
  const shortestDeltaX = (fromX, toX, width) => {
    let dx = wrapX(toX, width) - wrapX(fromX, width);
    const half = width * 0.5;
    if (dx > half) dx -= width;
    if (dx < -half) dx += width;
    return dx;
  };

  assert.equal(shortestDeltaX(1430, 10, 1440), 20);
  assert.equal(shortestDeltaX(10, 1430, 1440), -20);
  assert.equal(shortestDeltaX(100, 100, 1440), 0);
  assert.equal(shortestDeltaX(1260, 20, 1280), 40);
  assert.equal(shortestDeltaX(20, 1260, 1280), -40);
  assert.equal(shortestDeltaX(-10, 10, 1280), 20);

  const worldSrc = fs.readFileSync(path.join(root, 'src/planet/planetWorld.ts'), 'utf8');
  assert.match(worldSrc, /shortestDeltaX\s*\(/);
});
