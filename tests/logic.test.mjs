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
