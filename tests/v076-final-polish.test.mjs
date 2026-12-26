import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { installMockLocalStorage, loadElDoradoSrc } from './helpers/loadSrc.mjs';

const root = process.cwd();

let src;
/** @type {Record<string, { def: any, grid: any, meta: any, snapshot: any }>} */
const built = {};

const IDLE_INPUT = {
  moveX: 0,
  jumpPressed: false,
  jumpHeld: false,
  jetpackHeld: false,
  aimAngle: 0,
};

function fnv1aBytes(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function fnv1aUint32(arr) {
  return fnv1aBytes(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}

function makeFlatTestGrid(width = 160, height = 120, floorY = 90) {
  const { CellularGrid, Material } = src;
  const grid = new CellularGrid(width, height);
  for (let y = floorY; y < height; y++) {
    for (let x = 0; x < width; x++) {
      grid.set(x, y, Material.BEDROCK);
    }
  }
  return grid;
}

function getFreshPlanet(id) {
  const entry = built[id];
  const grid = new src.CellularGrid(entry.def.width, entry.def.height);
  grid.restoreSnapshot(entry.snapshot);
  const meta = entry.def.createMeta();
  src.syncAllDoorsToGrid(grid, meta.doors);
  return { def: entry.def, grid, meta };
}

function countMaterial(grid, mat) {
  let count = 0;
  const cells = grid.cells;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === mat) count++;
  }
  return count;
}

function makeDeterministicStars(count = 32, viewW = 240, viewH = 160) {
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: (i * 37 + 11) % viewW,
      y: (i * 23 + 7) % viewH,
      brightness: 90 + ((i * 29) % 130),
      phase: (i * 0.73) % (Math.PI * 2),
      twinkleSpeed: 0.04 + (i % 5) * 0.015,
    });
  }
  return stars;
}

function listFilesRecursive(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

before(async () => {
  src = await loadElDoradoSrc();
  for (const def of [src.HOMEWORLD_DEF, src.HOURGLASS_DEF, src.COMET_DEF, src.HOLLOW_DEF]) {
    const grid = new src.CellularGrid(def.width, def.height);
    const meta = def.build(grid);
    const snapshot = grid.createSnapshot();
    built[def.id] = { def, grid, meta, snapshot };
  }
});

// ============================================================================
// 1. Overcharge Thermal Pulse Whitelist, Sensor Exclusion & Sand Conservation
// ============================================================================
describe('v0.7.6 [1] applyOverchargeThermalPulse whitelist, sensor exclusion & sand mass conservation', () => {
  test('Melts THIN_ICE within r<=12, puffs <=6 zero-water-loss STEAM over WATER (r<=10) & never mutates protected materials', () => {
    const { CellularGrid, Material, applyOverchargeThermalPulse } = src;
    const grid = new CellularGrid(120, 100);

    // Pulse origin is (cx, cy - 7) = (60, 50)
    const cx = 60;
    const cy = 57;
    const ox = 60;
    const oy = 50;

    // Place THIN_ICE inside r<=12 and outside r>12
    const iceInside = [
      [ox, oy],
      [ox + 6, oy - 4],
      [ox - 12, oy], // d2 = 144 (exact boundary)
      [ox, oy + 12], // d2 = 144 (exact boundary)
    ];
    const iceOutside = [
      [ox + 13, oy], // d2 = 169
      [ox + 9, oy + 9], // d2 = 162
      [ox, oy - 13], // d2 = 169
    ];
    for (const [x, y] of [...iceInside, ...iceOutside]) {
      grid.set(x, y, Material.THIN_ICE);
    }

    // Place 12 surface WATER cells inside r<=10 (y = oy + 5, dx = -5..6 -> d2 <= 61)
    for (let dx = -5; dx <= 6; dx++) {
      grid.set(ox + dx, oy + 5, Material.WATER);
    }
    const waterBefore = countMaterial(grid, Material.WATER);

    // Place all 11 protected materials well inside r<=8
    const protectedMats = [
      Material.BEDROCK,
      Material.RUIN_STONE,
      Material.SOIL,
      Material.GRASS,
      Material.WOOD,
      Material.GLASS,
      Material.BASALT,
      Material.ANCIENT_GATE,
      Material.THICK_ICE,
      Material.CRUMBLING_STONE,
      Material.LAVA,
    ];
    const protectedCoords = protectedMats.map((mat, i) => {
      const px = ox - 5 + i;
      const py = oy - 6;
      grid.set(px, py, mat);
      return { px, py, mat };
    });

    const res = applyOverchargeThermalPulse(grid, cx, cy);

    // All THIN_ICE inside r<=12 melted to WATER; outside untouched
    assert.equal(res.meltedIce, iceInside.length);
    for (const [x, y] of iceInside) {
      assert.equal(grid.get(x, y), Material.WATER, `THIN_ICE at (${x},${y}) should melt to WATER`);
    }
    for (const [x, y] of iceOutside) {
      assert.equal(grid.get(x, y), Material.THIN_ICE, `THIN_ICE outside r=12 at (${x},${y}) must remain solid`);
    }

    // Steam spawned over surface WATER is strictly capped at 6 with zero water consumption
    assert.equal(res.steamSpawned, 6, 'Surface WATER steam puff cap must be exactly 6');
    const waterAfter = countMaterial(grid, Material.WATER);
    // Water count increases only by the melted THIN_ICE cells (zero water lost from steam spawning)
    assert.equal(waterAfter, waterBefore + iceInside.length, 'Steam spawning must consume 0 WATER cells');

    // Every single protected material is 100% untouched
    for (const { px, py, mat } of protectedCoords) {
      assert.equal(
        grid.get(px, py),
        mat,
        `Protected material ${mat} at (${px},${py}) must never be modified by thermal pulse`
      );
    }
  });

  test('Strictly conserves SAND mass, preserves colorVar, wraps across 0/W seam & obeys 4px sensor exclusion zones', () => {
    const { CellularGrid, Material, applyOverchargeThermalPulse, isInsideSensorZone } = src;

    // 1. Toroidal seam-wrap sand lift & exact mass conservation
    const grid = new CellularGrid(128, 80);
    const ox = 1; // wraps across 0/128 seam
    const oy = 40;
    for (let dx = -10; dx <= 10; dx++) {
      const px = grid.wrapX(ox + dx);
      grid.set(px, oy + 4, Material.SAND, (dx + 20) & 0xff);
      grid.set(px, oy + 5, Material.BEDROCK);
    }

    // Add a sensor covering x=4..10, y=42..46 (with 4px exclusion margin: x in [0..14], y in [38..49])
    const sensors = [{ id: 'test_sand_scale', x: 4, y: 42, w: 7, h: 5 }];
    const sandBefore = countMaterial(grid, Material.SAND);
    const collectSandColorVars = (g) => {
      const vars = [];
      for (let i = 0; i < g.cells.length; i++) {
        if (g.cells[i] === Material.SAND) vars.push(g.colorVar[i]);
      }
      return vars.sort((a, b) => a - b);
    };
    const sandColorVarsBefore = collectSandColorVars(grid);

    // Record exact sand pixels inside sensor exclusion zone before pulse
    const sensorZoneSandBefore = [];
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.get(x, y) === Material.SAND && isInsideSensorZone(grid, x, y, sensors)) {
          sensorZoneSandBefore.push(`${x},${y}`);
        }
      }
    }
    assert.ok(sensorZoneSandBefore.length > 0, 'Test setup must include SAND inside sensor exclusion zone');

    const res = applyOverchargeThermalPulse(grid, ox, oy + 7, sensors);
    const sandAfter = countMaterial(grid, Material.SAND);

    assert.equal(sandAfter, sandBefore, 'Total SAND grain count must be strictly conserved');
    assert.deepEqual(
      collectSandColorVars(grid),
      sandColorVarsBefore,
      'Lifted SAND grains must preserve exact colorVar multiset (no destroy/recreate)'
    );
    assert.ok(res.movedSand > 0 && res.movedSand <= 8, `Expected 1..8 moved sand grains, got ${res.movedSand}`);

    // Verify sensor exclusion zone sand set is 100% unchanged (neither removed from nor kicked into zone)
    const sensorZoneSandAfter = [];
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.get(x, y) === Material.SAND && isInsideSensorZone(grid, x, y, sensors)) {
          sensorZoneSandAfter.push(`${x},${y}`);
        }
      }
    }
    assert.deepEqual(
      sensorZoneSandAfter,
      sensorZoneSandBefore,
      'SAND inside sensor + 4px margin must be neither removed nor injected'
    );

    // Repeated pulses keep sand mass strictly invariant
    for (let i = 0; i < 6; i++) {
      applyOverchargeThermalPulse(grid, ox, oy + 7, sensors);
      assert.equal(countMaterial(grid, Material.SAND), sandBefore, `SAND mass drifted on pulse #${i + 2}`);
    }

    // 2. Real planet sensor regions (Homeworld derrick sand scale & Hourglass abyss sand scale)
    for (const [planetId, sensorId] of [
      ['homeworld', 'hw_derrick_sand_sensor'],
      ['hourglass', 'hg_abyss_sand_sensor'],
    ]) {
      const { grid: pGrid, meta } = getFreshPlanet(planetId);
      const sensor = meta.sensors.find((s) => s.id === sensorId);
      assert.ok(sensor, `Missing real sensor ${sensorId} on ${planetId}`);

      // Fill bottom row of sensor basin with SAND and fire pulse directly centered on the sensor
      for (let x = sensor.x; x < sensor.x + sensor.w; x++) {
        pGrid.set(x, sensor.y + sensor.h - 1, Material.SAND);
        pGrid.set(x, sensor.y + sensor.h - 2, Material.EMPTY);
      }
      const beforeInside = [];
      for (let y = sensor.y - 4; y < sensor.y + sensor.h + 4; y++) {
        for (let x = sensor.x - 4; x <= sensor.x + sensor.w + 4; x++) {
          beforeInside.push(pGrid.get(x, y));
        }
      }
      const totalBefore = countMaterial(pGrid, Material.SAND);

      applyOverchargeThermalPulse(
        pGrid,
        sensor.x + sensor.w * 0.5,
        sensor.y + sensor.h * 0.5 + 7,
        meta.sensors
      );

      assert.equal(countMaterial(pGrid, Material.SAND), totalBefore, `${planetId} total SAND mass must stay conserved`);
      const afterInside = [];
      for (let y = sensor.y - 4; y < sensor.y + sensor.h + 4; y++) {
        for (let x = sensor.x - 4; x <= sensor.x + sensor.w + 4; x++) {
          afterInside.push(pGrid.get(x, y));
        }
      }
      assert.deepEqual(
        afterInside,
        beforeInside,
        `${planetId} ${sensorId} sensor region pixels must not be disturbed by thermal pulse`
      );
    }
  });
});

// ============================================================================
// 2. Overcharge / Golden Jet Exhaust Physics & Overhead 3px Thin-Ice Cap Breach
// ============================================================================
describe('v0.7.6 [2] applyJetExhaustPhysics & Astronaut exhaust melt, <5 steam cap, sand kick & 3px overhead breach', () => {
  test('Heats THIN_ICE below (+28 overcharged vs +14 golden), kicks 1 non-sensor SAND with mass conservation & ignores protected mats', () => {
    const { CellularGrid, Material, applyJetExhaustPhysics } = src;

    // 1. No-op when neither overcharged nor golden
    {
      const g = new CellularGrid(64, 64);
      g.set(32, 35, Material.THIN_ICE);
      const hits = applyJetExhaustPhysics(g, 32, 30, -20, false, false, 0);
      assert.equal(hits, 0);
      assert.equal(g.get(32, 35), Material.THIN_ICE);
      assert.equal(g.life[g.index(32, 35)], 0);
    }

    // 2. Overcharged (+28) melts THIN_ICE in 4 calls; Golden-only (+14) melts in 8 calls
    {
      const gOver = new CellularGrid(64, 64);
      const gGold = new CellularGrid(64, 64);
      gOver.set(32, 34, Material.THIN_ICE);
      gGold.set(32, 34, Material.THIN_ICE);

      for (let i = 1; i <= 3; i++) {
        applyJetExhaustPhysics(gOver, 32, 30, 0, true, false, i * 3);
        assert.equal(gOver.get(32, 34), Material.THIN_ICE, `Overcharged call ${i} should heat to ${i * 28} (<100)`);
        assert.equal(gOver.life[gOver.index(32, 34)], i * 28);
      }
      applyJetExhaustPhysics(gOver, 32, 30, 0, true, false, 12);
      assert.equal(gOver.get(32, 34), Material.WATER, 'Overcharged 4th call (112>=100) must melt THIN_ICE');

      for (let i = 1; i <= 7; i++) {
        applyJetExhaustPhysics(gGold, 32, 30, 0, false, true, i * 3);
        assert.equal(gGold.get(32, 34), Material.THIN_ICE, `Golden call ${i} should heat to ${i * 14} (<100)`);
        assert.equal(gGold.life[gGold.index(32, 34)], i * 14);
      }
      applyJetExhaustPhysics(gGold, 32, 30, 0, false, true, 24);
      assert.equal(gGold.get(32, 34), Material.WATER, 'Golden 8th call (112>=100) must melt THIN_ICE');
    }

    // 3. Exhaust sand kick: max 1 grain per call, strict mass conservation & sensor exclusion
    {
      const g = new CellularGrid(64, 64);
      for (let dx = -2; dx <= 2; dx++) {
        g.set(32 + dx, 34, Material.SAND);
        g.set(32 + dx, 35, Material.BEDROCK);
      }
      const beforeSand = countMaterial(g, Material.SAND);
      const hits = applyJetExhaustPhysics(g, 32, 30, 0, false, true, 3);
      assert.equal(hits, 1, 'Exhaust should kick at most 1 SAND grain per call');
      assert.equal(countMaterial(g, Material.SAND), beforeSand, 'Exhaust sand kick must conserve SAND mass');
      let liftedCount = 0;
      for (let dx = -3; dx <= 3; dx++) {
        if (g.get(32 + dx, 33) === Material.SAND) liftedCount++;
      }
      assert.equal(liftedCount, 1, 'Exactly 1 SAND grain should be lifted up by 1px');

      // Sensor exclusion blocks sand kicking completely
      const gSens = new CellularGrid(64, 64);
      for (let dx = -2; dx <= 2; dx++) {
        gSens.set(32 + dx, 34, Material.SAND);
        gSens.set(32 + dx, 35, Material.BEDROCK);
      }
      const sensors = [{ id: 's1', x: 30, y: 33, w: 6, h: 4 }];
      const sensHits = applyJetExhaustPhysics(gSens, 32, 30, 0, true, true, 3, sensors);
      assert.equal(sensHits, 0, 'Exhaust must not kick SAND inside sensor exclusion zone');
    }

    // 4. Protected materials under exhaust are never mutated
    {
      const g = new CellularGrid(64, 64);
      const protectedMats = [
        Material.BEDROCK,
        Material.RUIN_STONE,
        Material.ANCIENT_GATE,
        Material.THICK_ICE,
        Material.CRUMBLING_STONE,
        Material.LAVA,
        Material.GLASS,
        Material.BASALT,
      ];
      protectedMats.forEach((m, i) => {
        g.set(30 + (i % 5), 32 + Math.floor(i / 5), m);
      });
      const hits = applyJetExhaustPhysics(g, 32, 30, -40, true, true, 0);
      assert.equal(hits, 0);
      protectedMats.forEach((m, i) => {
        assert.equal(g.get(30 + (i % 5), 32 + Math.floor(i / 5)), m);
      });
    }
  });

  test('Zero-water-loss short steam cap stays strictly <5 and never triggers free inSteamUpdraft while hovering over WATER', () => {
    const { CellularGrid, Material, Astronaut, applyJetExhaustPhysics, CORE_OVERCHARGE_SECONDS } = src;

    // 1. Direct unit cap check: repeated tick%6===0 calls cap local STEAM at 4 (<5) with 0 water loss
    const g = new CellularGrid(80, 80);
    for (let x = 28; x <= 52; x++) {
      g.set(x, 45, Material.WATER);
      g.set(x, 46, Material.BEDROCK);
    }
    const waterBefore = countMaterial(g, Material.WATER);

    for (let i = 0; i < 20; i++) {
      applyJetExhaustPhysics(g, 40, 40, 0, true, true, i * 6);
    }
    assert.equal(countMaterial(g, Material.WATER), waterBefore, 'Exhaust steam must consume 0 WATER');
    const steamTotal = countMaterial(g, Material.STEAM);
    assert.ok(steamTotal > 0 && steamTotal < 5, `Expected short steam count in 1..4 (<5), got ${steamTotal}`);

    // Verify steam life is short (<=28)
    for (let y = 30; y <= 46; y++) {
      for (let x = 35; x <= 45; x++) {
        if (g.get(x, y) === Material.STEAM) {
          assert.ok(g.life[g.index(x, y)] <= 28, `Expected short steam life <=28, got ${g.life[g.index(x, y)]}`);
        }
      }
    }

    // 2. Real Astronaut.update + CellularGrid.step hovering over water pool for 180 frames (3s)
    const pool = new CellularGrid(120, 100);
    for (let x = 0; x < 120; x++) {
      pool.set(x, 82, Material.BEDROCK);
      pool.set(x, 81, Material.BEDROCK);
    }
    for (let x = 30; x <= 90; x++) {
      for (let y = 76; y <= 80; y++) {
        pool.set(x, y, Material.WATER);
      }
    }
    const poolWaterBefore = countMaterial(pool, Material.WATER);
    const astro = new Astronaut(60, 72);
    astro.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
      goldenResonance: true,
    };

    let peakSteamDensity = 0;
    for (let f = 0; f < 180; f++) {
      // Keep hovering just above the water surface so exhaust hits water continuously
      astro.y = 72;
      astro.vy = 0;
      astro.fuel = 100;
      astro.grounded = false;
      const death = astro.update(1 / 60, pool, { ...IDLE_INPUT, jetpackHeld: true }, env);
      assert.equal(death, null);
      if (astro.steamDensity > peakSteamDensity) peakSteamDensity = astro.steamDensity;
      assert.equal(
        astro.inSteamUpdraft,
        false,
        `Frame ${f}: jet exhaust must NEVER trigger free inSteamUpdraft (steamDensity=${astro.steamDensity})`
      );
      pool.step(0, 1.0);
    }
    assert.ok(peakSteamDensity < 5, `Expected ambient exhaust steamDensity < 5, got ${peakSteamDensity}`);
    assert.equal(countMaterial(pool, Material.WATER), poolWaterBefore, 'Hovering over water must consume 0 WATER');
  });

  test('Overcharged rising breaches 3px overhead THIN_ICE cap in 3 calls, spares 4th row/THICK_ICE & breaks real Hourglass well cap', () => {
    const { CellularGrid, Material, Astronaut, applyJetExhaustPhysics, CORE_OVERCHARGE_SECONDS } = src;

    // 1. Controlled 3px THIN_ICE cap breaks in exactly 3 calls when overcharged && vy < -10
    const g = new CellularGrid(80, 80);
    // Astronaut feetY=50 -> headY = floor(50 - 14) = 36; overhead scan covers hy = 36, 35, 34 (3px)
    for (let x = 35; x <= 45; x++) {
      for (let y = 34; y <= 36; y++) g.set(x, y, Material.THIN_ICE);
    }

    // Golden-only or slow/falling vy >= -10 must NOT melt overhead cap
    applyJetExhaustPhysics(g, 40, 50, -30, false, true, 0);
    applyJetExhaustPhysics(g, 40, 50, -10, true, false, 3);
    for (let y = 34; y <= 36; y++) {
      assert.equal(g.get(40, y), Material.THIN_ICE, 'Non-overcharged or vy>=-10 must not heat overhead cap');
      assert.equal(g.life[g.index(40, y)], 0);
    }

    // 3 overcharged rising calls (3 * 34 = 102 >= 100) cleanly melt entire 3px cap across dx=-3..3
    for (let i = 0; i < 3; i++) {
      applyJetExhaustPhysics(g, 40, 50, -25, true, false, i * 3);
    }
    for (let x = 37; x <= 43; x++) {
      for (let y = 34; y <= 36; y++) {
        assert.notEqual(
          g.get(x, y),
          Material.THIN_ICE,
          `3px overhead THIN_ICE at (${x},${y}) should melt after 3 calls`
        );
      }
    }

    // 2. Thicker 5px THIN_ICE cap: rows beyond 3px (hy=33, 32) remain intact after 3 calls
    const gThickCap = new CellularGrid(80, 80);
    for (let x = 37; x <= 43; x++) {
      for (let y = 32; y <= 36; y++) gThickCap.set(x, y, Material.THIN_ICE);
    }
    for (let i = 0; i < 3; i++) {
      applyJetExhaustPhysics(gThickCap, 40, 50, -30, true, false, i * 3);
    }
    assert.equal(gThickCap.get(40, 33), Material.THIN_ICE, '4th THIN_ICE row above head must remain solid after 3 calls');
    assert.equal(gThickCap.get(40, 32), Material.THIN_ICE, '5th THIN_ICE row above head must remain solid after 3 calls');

    // 3. Non-THIN_ICE overhead caps (THICK_ICE / BEDROCK / RUIN_STONE) are completely immune
    const gProtected = new CellularGrid(80, 80);
    for (let x = 37; x <= 43; x++) {
      gProtected.set(x, 36, Material.THICK_ICE);
      gProtected.set(x, 35, Material.BEDROCK);
      gProtected.set(x, 34, Material.RUIN_STONE);
    }
    for (let i = 0; i < 6; i++) {
      applyJetExhaustPhysics(gProtected, 40, 50, -40, true, true, i * 3);
    }
    assert.equal(gProtected.get(40, 36), Material.THICK_ICE);
    assert.equal(gProtected.get(40, 35), Material.BEDROCK);
    assert.equal(gProtected.get(40, 34), Material.RUIN_STONE);

    // 4. Real Hourglass backside rising well 3px THIN_ICE cap (x=944..972, y=92..94) breached by real overcharged Astronaut
    const { def, grid: hgGrid, meta } = getFreshPlanet('hourglass');
    const capX = 958;
    for (let y = 92; y <= 94; y++) {
      assert.equal(hgGrid.get(capX, y), Material.THIN_ICE, `Hourglass backside well cap (${capX},${y}) must start as THIN_ICE`);
    }
    const astro = new Astronaut(capX, 118);
    astro.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
    const env = {
      hasPlanetAtmo: false,
      hasSurfaceAtmo: false,
      nearOxygenVent: true,
      nearFuelSource: false,
      gravityScale: def.gravityScale,
      upgradeMask: 0,
      goldenResonance: false,
      sensors: meta.sensors,
    };
    let clearedCap = false;
    for (let f = 0; f < 90; f++) {
      astro.fuel = 100;
      astro.update(1 / 60, hgGrid, { ...IDLE_INPUT, jetpackHeld: true }, env);
      if (astro.y < 92) {
        clearedCap = true;
        break;
      }
    }
    assert.equal(
      clearedCap,
      true,
      `Overcharged Astronaut should breach Hourglass 3px THIN_ICE well cap without switching to gun (final y=${astro.y})`
    );
  });
});

// ============================================================================
// 3. 0.10s Jump Input Pre-Buffer Boundary & Anti-Double-Jump
// ============================================================================
describe('v0.7.6 [3] 0.10s jump input pre-buffer boundary & anti-double-jump', () => {
  test('Pressing jump <=0.10s before landing (4 frames / 66.7ms and 95ms) triggers takeoff on exact touchdown frame without double-jump', () => {
    const { Astronaut } = src;
    const grid = makeFlatTestGrid(160, 120, 90);
    const dt = 1 / 60;
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: src.UPGRADE_BIT_THERMAL,
      goldenResonance: false,
    };

    // Case A: 4 frames (66.7ms) before landing
    {
      const astro = new Astronaut(80, 84.5);
      astro.grounded = false;
      astro.vy = 85; // will hit floor y=90 within ~4 frames
      astro.fuel = 50;

      // Press jump once on frame 0 while airborne, then release
      astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: true, jumpHeld: true }, env);
      assert.equal(astro.grounded, false);
      assert.ok(astro.vy > 0, 'Must still be falling on frame 0 before touching ground');

      let jumpTriggeredFrame = -1;
      for (let f = 1; f <= 6; f++) {
        astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: false, jumpHeld: true }, env);
        if (astro.vy < -70) {
          jumpTriggeredFrame = f;
          break;
        }
      }
      assert.ok(
        jumpTriggeredFrame >= 1 && jumpTriggeredFrame <= 5,
        `Buffered jump should fire on exact touchdown frame (got frame ${jumpTriggeredFrame}, vy=${astro.vy})`
      );
      assert.equal(astro.grounded, false, 'Astronaut must leave ground immediately on buffered takeoff');
      assert.ok(astro.fuel >= 68, `Thermal Coil +18 landing fuel kick should still fire before jump (fuel=${astro.fuel})`);

      // Verify buffer is consumed: let astronaut rise & fall all the way back to y=90 with jumpHeld=true, jumpPressed=false
      let landedAgain = false;
      for (let f = 0; f < 120; f++) {
        astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: false, jumpHeld: true }, env);
        if (astro.grounded) {
          landedAgain = true;
          break;
        }
      }
      assert.equal(landedAgain, true, 'Astronaut must land cleanly without an unintended second jump');
      // Stay grounded for 5 more frames with jumpHeld=true -> no bounce!
      for (let f = 0; f < 5; f++) {
        astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: false, jumpHeld: true }, env);
        assert.equal(astro.grounded, true, 'Consumed jump buffer must never cause unintended repeated jumps');
        assert.equal(astro.vy, 0);
      }
    }

    // Case B: Tight boundary inside 0.10s (0.095s elapsed between press and touchdown)
    {
      const astro = new Astronaut(80, 77);
      astro.grounded = false;
      astro.vy = 110;
      // Press jump at t=0
      astro.update(0.01, grid, { ...IDLE_INPUT, jumpPressed: true }, env);
      // Advance 0.085s airborne (total decay since press = 0.085s, remaining = 0.015s > 0)
      astro.y = 88.5;
      astro.vy = 120;
      astro.update(0.085, grid, IDLE_INPUT, env);
      assert.ok(astro.vy < -70, `Jump buffered 0.085s ago (<0.10s) must still fire on touchdown (vy=${astro.vy})`);
      assert.equal(astro.grounded, false);
    }
  });

  test('Pressing jump >0.10s before landing (0.11s & 10 frames / 166.7ms) expires without false jump, and reset/coreBoost clear buffer', () => {
    const { Astronaut } = src;
    const grid = makeFlatTestGrid(160, 120, 90);
    const dt = 1 / 60;
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
      goldenResonance: false,
    };

    // Case A: 10 frames (166.7ms) before touchdown -> expired
    {
      const astro = new Astronaut(80, 62);
      astro.grounded = false;
      astro.vy = 100;
      astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: true }, env);
      for (let f = 1; f <= 9; f++) {
        astro.update(dt, grid, IDLE_INPUT, env);
        assert.equal(astro.grounded, false, `Must stay airborne through frame ${f} (y=${astro.y})`);
      }
      // Now touch down on subsequent frames
      let landed = false;
      for (let f = 0; f < 15; f++) {
        astro.update(dt, grid, IDLE_INPUT, env);
        assert.ok(astro.vy >= -1e-6, `Expired jump buffer must NOT trigger jump (vy=${astro.vy})`);
        if (astro.grounded) {
          landed = true;
          break;
        }
      }
      assert.equal(landed, true);
      assert.equal(astro.vy, 0);
    }

    // Case B: Tight expiration boundary just past 0.10s (0.11s total decay before touchdown)
    {
      const astro = new Astronaut(80, 50);
      astro.grounded = false;
      astro.vy = 50;
      astro.update(0.01, grid, { ...IDLE_INPUT, jumpPressed: true }, env);
      // Decay 0.06s + 0.05s = 0.11s while airborne -> buffer hits 0 before landing
      astro.update(0.06, grid, IDLE_INPUT, env);
      astro.y = 88.5;
      astro.vy = 120;
      astro.update(0.05, grid, IDLE_INPUT, env);
      assert.equal(astro.grounded, true, 'Jump buffer decayed by 0.11s (>0.10s) must expire before touchdown');
      assert.equal(astro.vy, 0);
    }

    // Case C: reset() clears pending jumpBufferTimer
    {
      const astro = new Astronaut(80, 80);
      astro.grounded = false;
      astro.vy = 60;
      astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: true }, env);
      astro.reset(80, 89);
      astro.vy = 120;
      astro.update(dt, grid, IDLE_INPUT, env);
      assert.equal(astro.grounded, true, 'reset() must clear jumpBufferTimer so touchdown does not jump');
      assert.equal(astro.vy, 0);
    }

    // Case D: startCoreTransitBoost() clears pending jumpBufferTimer
    {
      const astro = new Astronaut(80, 80);
      astro.grounded = false;
      astro.vy = 60;
      astro.update(dt, grid, { ...IDLE_INPUT, jumpPressed: true }, env);
      astro.startCoreTransitBoost(0, 120); // duration=0 so boost doesn't lift, vy=120 lands immediately
      astro.y = 89;
      astro.update(dt, grid, IDLE_INPUT, env);
      assert.equal(astro.grounded, true, 'startCoreTransitBoost() must clear jumpBufferTimer');
      assert.equal(astro.vy, 0);
    }
  });
});

// ============================================================================
// 4. Zero-GC ±3px Ceiling Corner Nudge, Airborne 1-2px Duck-Slide & Anti-Tunneling
// ============================================================================
describe('v0.7.6 [4] Zero-GC ±3px ceiling nudge, airborne 1-2px duck-slide & 2px thin-wall anti-tunneling', () => {
  test('Rising ±3px ceiling corner nudge glides smoothly on both +3px and -3px lips (|vy|>12) and moveVertical has zero array allocs', () => {
    const { Material, Astronaut } = src;
    const dt = 1 / 60;
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
      goldenResonance: false,
    };

    // 1. +3px ceiling lip on left side of vertical shaft (ceiling covers x<=52 at y=50..53; open shaft x>=53)
    // Astronaut at x=53 -> hitbox left = floor(53-3) = 50 -> overlaps 50,51,52 (exact 3px overlap!)
    // Nudging +3px to x=56 puts left=53, completely clear of ceiling!
    {
      const grid = makeFlatTestGrid(120, 100, 90);
      for (let x = 20; x <= 52; x++) {
        for (let y = 50; y <= 53; y++) grid.set(x, y, Material.BEDROCK);
      }
      const astro = new Astronaut(53, 68); // head top = 55, 1px below ceiling y=53
      astro.grounded = false;
      astro.vy = -78;
      for (let f = 0; f < 10; f++) {
        astro.update(dt, grid, IDLE_INPUT, env);
      }
      assert.ok(astro.x >= 56, `Expected +3px corner nudge to x>=56, got x=${astro.x}`);
      assert.ok(astro.y < 60, `Expected smooth ascent past +3px lip, got y=${astro.y}`);
      assert.equal(astro.isOverlappingSolid(grid), false);
    }

    // 2. Mirrored -3px ceiling lip on right side of shaft (ceiling covers x>=67; open shaft x<=66)
    // Astronaut at x=67 -> hitbox right = floor(67+2.99) = 69 -> overlaps 67,68,69 (exact 3px overlap!)
    // Nudging -3px to x=64 puts right=66, completely clear!
    {
      const grid = makeFlatTestGrid(120, 100, 90);
      for (let x = 67; x <= 100; x++) {
        for (let y = 50; y <= 53; y++) grid.set(x, y, Material.BEDROCK);
      }
      const astro = new Astronaut(67, 68);
      astro.grounded = false;
      astro.vy = -78;
      for (let f = 0; f < 10; f++) {
        astro.update(dt, grid, IDLE_INPUT, env);
      }
      assert.ok(astro.x <= 64, `Expected -3px corner nudge to x<=64, got x=${astro.x}`);
      assert.ok(astro.y < 60, `Expected smooth ascent past -3px lip, got y=${astro.y}`);
      assert.equal(astro.isOverlappingSolid(grid), false);
    }

    // 3. Slow rise (|vy| <= 12): maxD is 2, so 3px lip is NOT nudged while 2px lip IS nudged
    {
      const grid = makeFlatTestGrid(120, 100, 90);
      for (let x = 20; x <= 52; x++) {
        for (let y = 50; y <= 53; y++) grid.set(x, y, Material.BEDROCK);
      }
      // 3px overlap with slow vy=-10 -> hits ceiling and must NOT nudge past 2px (stops with vy=0)
      const slow3 = new Astronaut(53, 67.05);
      slow3.grounded = false;
      slow3.vy = -10;
      slow3.update(dt, grid, IDLE_INPUT, { ...env, gravityScale: 0.06 });
      assert.equal(slow3.x, 53, `Slow rise (|vy|<=12) must not trigger 3px nudge (x=${slow3.x})`);
      assert.equal(slow3.vy, 0, 'Slow rise hitting 3px lip should stop on ceiling');

      // 2px overlap (x=54 -> left=51, overlaps 51..52) with slow vy=-10 -> SHOULD nudge +2px to 56
      const slow2 = new Astronaut(54, 67.05);
      slow2.grounded = false;
      slow2.vy = -10;
      slow2.update(dt, grid, IDLE_INPUT, { ...env, gravityScale: 0.06 });
      assert.equal(slow2.x, 56, `Slow rise (|vy|<=12) should still nudge 2px lip (x=${slow2.x})`);
      assert.ok(slow2.y < 67, `Slow rise nudging 2px lip should continue rising (y=${slow2.y})`);
    }

    // 4. Static zero-GC assertion on Astronaut.moveVertical
    const astroSrc = fs.readFileSync(path.join(root, 'src/entities/astronaut.ts'), 'utf8');
    const mvStart = astroSrc.indexOf('private moveVertical(');
    const mvEnd = astroSrc.indexOf('public render(', mvStart);
    assert.ok(mvStart > 0 && mvEnd > mvStart, 'Could not locate moveVertical in src/entities/astronaut.ts');
    const mvBody = astroSrc.slice(mvStart, mvEnd);
    assert.equal(mvBody.includes('['), false, 'moveVertical must contain zero temporary array literals (zero GC)');
    assert.equal(mvBody.includes('new Array'), false, 'moveVertical must not allocate arrays');
  });

  test('Airborne low-ceiling 1-2px duck-slide glides past dips, stops on 3px dip & refuses sliding into LAVA', () => {
    const { Material, Astronaut } = src;
    const dt = 1 / 60;
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 0.06, // minimal gravity so vertical drift stays negligible during horizontal test
      upgradeMask: 0,
      goldenResonance: false,
    };

    // Helper: corridor ceiling at y=40 for x<60, dipping by `dipPx` for x>=60
    const buildLowCorridor = (dipPx, withLavaFloor = false) => {
      const grid = makeFlatTestGrid(120, 100, 90);
      for (let x = 20; x < 60; x++) {
        for (let y = 36; y <= 40; y++) grid.set(x, y, Material.BEDROCK);
      }
      for (let x = 60; x <= 95; x++) {
        for (let y = 36; y <= 40 + dipPx; y++) grid.set(x, y, Material.BEDROCK);
      }
      if (withLavaFloor) {
        for (let x = 55; x <= 95; x++) {
          grid.set(x, 54, Material.LAVA);
          grid.set(x, 55, Material.LAVA);
        }
      }
      return grid;
    };

    // 1. 1px ceiling dip: airborne astronaut (y=54 -> top=41, clears y=40) slides smoothly under y=41 dip
    for (const dipPx of [1, 2]) {
      const grid = buildLowCorridor(dipPx);
      const astro = new Astronaut(55, 54);
      astro.grounded = false;
      astro.vx = 52;
      astro.vy = 0;
      for (let f = 0; f < 16; f++) {
        astro.vy = 0;
        astro.update(dt, grid, { ...IDLE_INPUT, moveX: 1 }, env);
      }
      assert.ok(
        astro.x > 63,
        `Airborne astronaut should duck-slide smoothly under ${dipPx}px ceiling dip (final x=${astro.x})`
      );
      assert.ok(astro.y >= 54 + dipPx, `Expected y ducked down by >=${dipPx}px, got y=${astro.y}`);
      assert.equal(astro.isOverlappingSolid(grid), false);
    }

    // 2. 3px ceiling dip exceeds dn<=2: astronaut stops cleanly in front of lip without clipping
    {
      const grid = buildLowCorridor(3);
      const astro = new Astronaut(55, 54);
      astro.grounded = false;
      astro.vx = 52;
      astro.vy = 0;
      for (let f = 0; f < 16; f++) {
        astro.vy = 0;
        astro.update(dt, grid, { ...IDLE_INPUT, moveX: 1 }, env);
      }
      assert.ok(
        Math.floor(astro.x + 3 - 0.01) < 60,
        `3px ceiling dip must NOT duck-slide through (x=${astro.x})`
      );
      assert.equal(astro.isOverlappingSolid(grid), false);
    }

    // 3. Lava safety guard: 2px dip above LAVA at feet refuses duck-slide (never dips boots into lava)
    {
      const grid = buildLowCorridor(2, true);
      const astro = new Astronaut(55, 54);
      astro.grounded = false;
      astro.vx = 52;
      astro.vy = 0;
      for (let f = 0; f < 16; f++) {
        astro.vy = 0;
        astro.update(dt, grid, { ...IDLE_INPUT, moveX: 1 }, env);
      }
      assert.ok(
        Math.floor(astro.x + 3 - 0.01) < 60,
        `Duck-slide must refuse when LAVA lies at feet (final x=${astro.x}, y=${astro.y})`
      );
      assert.equal(astro.lavaExposure, 0, 'Refused lava duck-slide must cause 0 lava exposure');
    }

    // 4. Grounded guard: grounded astronaut facing a 2px ceiling dip does NOT duck-slide downward
    {
      const grid = buildLowCorridor(2);
      // Place floor directly under astronaut's feet at y=54 so grounded=true
      for (let x = 20; x <= 95; x++) grid.set(x, 54, Material.BEDROCK);
      const astro = new Astronaut(55, 54);
      astro.grounded = true;
      astro.vx = 52;
      astro.vy = 0;
      for (let f = 0; f < 10; f++) {
        astro.update(dt, grid, { ...IDLE_INPUT, moveX: 1 }, env);
      }
      assert.equal(astro.y, 54, 'Grounded astronaut must stay at floor y=54 and not duck-slide');
      assert.ok(Math.floor(astro.x + 3 - 0.01) < 60, 'Grounded astronaut must stop cleanly before low ceiling dip');
    }
  });

  test('Full-stack high-speed + jet + corner-nudge + duck-slide combination NEVER tunnels through 2px thin BEDROCK walls or ceilings', () => {
    const {
      Material,
      Astronaut,
      CORE_OVERCHARGE_SECONDS,
      THERMAL_BOOST_SECONDS,
      UPGRADE_BIT_THRUSTER,
      UPGRADE_BIT_THERMAL,
      UPGRADE_BIT_NOZZLE,
    } = src;

    const fullEnv = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 0.08,
      upgradeMask: UPGRADE_BIT_THRUSTER | UPGRADE_BIT_THERMAL | UPGRADE_BIT_NOZZLE,
      goldenResonance: true,
    };

    // Scenario A: 2px vertical wall (x=80..81) with a 2px ceiling lip & empty space right behind the 2px wall
    // Test both rightward (+1) and mirrored leftward (-1) slams under full buffs + jetpack
    for (const dir of [1, -1]) {
      const grid = makeFlatTestGrid(160, 140, 120);
      // 2px thin vertical wall at x=80..81 from y=30..119
      for (let y = 30; y < 120; y++) {
        grid.set(80, y, Material.BEDROCK);
        grid.set(81, y, Material.BEDROCK);
      }
      // 2px thin ceiling at y=30..31 spanning x=40..120
      for (let x = 40; x <= 120; x++) {
        grid.set(x, 30, Material.BEDROCK);
        grid.set(x, 31, Material.BEDROCK);
      }
      // Add a tempting 2px ceiling tooth right in front of the 2px wall to stress duck-slide + corner nudge simultaneously
      const toothX = dir > 0 ? 78 : 83;
      grid.set(toothX, 32, Material.BEDROCK);
      grid.set(toothX, 33, Material.BEDROCK);

      const startX = dir > 0 ? 60 : 102;
      const astro = new Astronaut(startX, 118);
      astro.grounded = false;
      astro.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
      astro.triggerThermalBoost(THERMAL_BOOST_SECONDS);

      for (let tick = 0; tick < 160; tick++) {
        astro.fuel = 100;
        const death = astro.update(
          1 / 60,
          grid,
          { ...IDLE_INPUT, moveX: dir, jetpackHeld: true, jumpPressed: tick % 15 === 0 },
          fullEnv
        );
        assert.equal(death, null);
        assert.ok(
          Math.floor(astro.y - 13) >= 32,
          `dir=${dir} tick=${tick}: clipped through 2px ceiling (y=${astro.y})`
        );
        if (dir > 0) {
          assert.ok(
            Math.floor(astro.x + 3 - 0.01) < 80,
            `dir=+1 tick=${tick}: tunneled through 2px vertical wall (x=${astro.x})`
          );
        } else {
          assert.ok(
            Math.floor(astro.x - 3) > 81,
            `dir=-1 tick=${tick}: tunneled through 2px vertical wall (x=${astro.x})`
          );
        }
        assert.equal(astro.isOverlappingSolid(grid), false, `dir=${dir} tick=${tick}: embedded in solid`);
      }
    }

    // Scenario B: 2px thin vertical wall directly across the toroidal 0/W wrap seam (x=159 and x=0) with 2px ceiling
    {
      const grid = makeFlatTestGrid(160, 120, 100);
      for (let y = 20; y < 100; y++) {
        grid.set(159, y, Material.BEDROCK);
        grid.set(0, y, Material.BEDROCK);
      }
      for (let x = 135; x < 160; x++) {
        grid.set(x, 20, Material.BEDROCK);
        grid.set(x, 21, Material.BEDROCK);
      }
      const astro = new Astronaut(146, 80);
      astro.grounded = false;
      astro.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);
      astro.triggerThermalBoost(THERMAL_BOOST_SECONDS);
      for (let tick = 0; tick < 100; tick++) {
        astro.fuel = 100;
        astro.update(1 / 60, grid, { ...IDLE_INPUT, moveX: 1, jetpackHeld: true }, fullEnv);
        assert.ok(
          Math.floor(astro.y - 13) >= 22,
          `Seam ceiling tick=${tick}: clipped 2px ceiling (y=${astro.y})`
        );
        assert.ok(
          astro.x >= 140 && Math.floor(astro.x + 3 - 0.01) < 159,
          `Seam wall tick=${tick}: tunneled across 0/W 2px wall (x=${astro.x})`
        );
        assert.equal(astro.isOverlappingSolid(grid), false);
      }
    }
  });
});

// ============================================================================
// 5. ShipLog 4-Seal Vault (u-hollow) 16-State Truth Table & v7 8-Key Zero-Migration
// ============================================================================
describe('v0.7.6 [5] ShipLog 4-seal vault (u-hollow) 16-state truth table, X/4 count, missing planets & v7 8-key zero-migration', () => {
  test('Exhaustive 16-state truth table verifies coreSealBitmask, X/4 count, u-hollow 4th slot & exact missing-planet naming', () => {
    const { ShipLog, CORE_SEAL_BIT_HOLLOW, UPGRADE_LIST } = src;

    assert.equal(CORE_SEAL_BIT_HOLLOW, 8, 'CORE_SEAL_BIT_HOLLOW must be bit 3 (8)');
    assert.equal(UPGRADE_LIST.length, 3, 'UPGRADE_LIST must strictly remain 3 upgrades (bits 1,2,4)');

    const upgradeIds = ['thruster_booster', 'thermal_coil', 'resonant_nozzle'];
    const planetOrder = ['homeworld', 'hourglass', 'comet', 'hollow'];
    const planetNames = ['壁炉星', '沙漏星', '冰彗星', '碎空星'];
    const expectedClasses = ['u-thrust', 'u-coil', 'u-nozzle', 'u-hollow'];
    const expectedIcons = ['»', '☀', '❖', '◎'];

    for (let mask = 0; mask < 16; mask++) {
      const mock = installMockLocalStorage();
      try {
        const log = new ShipLog();
        for (let b = 0; b < 3; b++) {
          if ((mask & (1 << b)) !== 0) log.unlockUpgrade(upgradeIds[b]);
        }
        if ((mask & CORE_SEAL_BIT_HOLLOW) !== 0) {
          log.markHollowBackLauncherUnlocked();
        }

        const expectedCount =
          ((mask & 1) ? 1 : 0) +
          ((mask & 2) ? 1 : 0) +
          ((mask & 4) ? 1 : 0) +
          ((mask & 8) ? 1 : 0);

        assert.equal(log.coreSealBitmask, mask, `mask=${mask}: coreSealBitmask mismatch`);
        assert.equal(log.upgradeBitmask, mask & 7, `mask=${mask}: upgradeBitmask must stay 0..7`);
        assert.equal(log.coreSealCount, expectedCount, `mask=${mask}: coreSealCount mismatch`);
        assert.equal(log.hasAllUpgrades, (mask & 7) === 7, `mask=${mask}: hasAllUpgrades mismatch`);
        assert.equal(log.hasAllCoreSeals, mask === 15, `mask=${mask}: hasAllCoreSeals mismatch`);

        const seals = log.getCoreSeals();
        assert.equal(seals.length, 4, 'getCoreSeals() must always return 4 slots');
        for (let i = 0; i < 4; i++) {
          assert.equal(seals[i].planetId, planetOrder[i]);
          assert.equal(seals[i].planetName, planetNames[i]);
          assert.equal(seals[i].cls, expectedClasses[i]);
          assert.equal(seals[i].icon, expectedIcons[i]);
          assert.equal(seals[i].unlocked, Boolean(mask & (1 << i)), `mask=${mask} slot ${i} unlocked mismatch`);
          assert.ok(seals[i].hint.includes(planetNames[i]), `slot ${i} hint must name ${planetNames[i]}`);
        }
        assert.equal(seals[3].name, '背面奇点弹射井');
        assert.equal(seals[3].cls, 'u-hollow');

        const expectedMissing = planetNames.filter((_, i) => (mask & (1 << i)) === 0);
        assert.deepEqual(
          log.getMissingCoreSealPlanets(),
          expectedMissing,
          `mask=${mask}: exact missing planet list mismatch`
        );
        if (mask === 15) {
          assert.equal(log.getMissingCoreSealPlanets().length, 0, '4/4 full seals must have 0 missing planets');
        }
      } finally {
        mock.restore();
      }
    }

    // Static verification of v0.7.6 UI/HUD/StarMap wiring (zero DOM)
    const hudSrc = fs.readFileSync(path.join(root, 'src/ui/hud.ts'), 'utf8');
    const logModalSrc = fs.readFileSync(path.join(root, 'src/ui/logModal.ts'), 'utf8');
    const solarSrc = fs.readFileSync(path.join(root, 'src/space/solarSystem.ts'), 'utf8');
    assert.ok(hudSrc.includes("cls: 'u-hollow'") && hudSrc.includes('coreSealMask'), 'HUD must wire u-hollow & coreSealMask');
    assert.ok(
      logModalSrc.includes('星核秘库：${sealCount} / 4') &&
        logModalSrc.includes('距黄金共鸣还差：') &&
        logModalSrc.includes('深地与背面谜题：${pz.solved} / 8'),
      'LogModal must render X/4 seal count, missing planet names & X/8 puzzles'
    );
    assert.ok(
      solarSrc.includes('coreSealDone') && solarSrc.includes('⚡ 秘库未破'),
      'SolarSystem must display ⚡ 秘库未破 when clues complete but core seal pending'
    );
  });

  test('ShipLog v7 strictly preserves exact 8-key storage schema with zero migration write on v7 load', () => {
    const { ShipLog } = src;
    const expectedV7Keys = [
      'campIntroDismissed',
      'discovered',
      'hasLinkedStatue',
      'hollowBackLauncherUnlocked',
      'loopCount',
      'shipUnlocked',
      'upgrades',
      'version',
    ];

    // 1. Existing v7 save loads with 0 setItem calls (zero migration write) and derives 4-seal state cleanly
    {
      const existingV7 = JSON.stringify({
        version: 7,
        discovered: ['campfire_wake', 'hw_core_log', 'hollow_core_log'],
        hasLinkedStatue: true,
        shipUnlocked: true,
        loopCount: 9,
        campIntroDismissed: true,
        upgrades: ['thruster_booster'],
        hollowBackLauncherUnlocked: true,
      });
      const mock = installMockLocalStorage({ eldorado_ship_log_v1: existingV7 });
      let writes = 0;
      const origSet = mock.localStorage.setItem.bind(mock.localStorage);
      mock.localStorage.setItem = (k, v) => {
        writes++;
        origSet(k, v);
      };
      try {
        const log = new ShipLog();
        assert.equal(writes, 0, 'Loading v7 save must trigger 0 migration writes');
        assert.equal(log.coreSealCount, 2);
        assert.equal(log.coreSealBitmask, 1 | 8);
        assert.deepEqual(log.getMissingCoreSealPlanets(), ['沙漏星', '冰彗星']);

        // Subsequent mutations still write exact 8 v7 keys and no derived fields
        log.unlockUpgrade('thermal_coil');
        log.unlockUpgrade('resonant_nozzle');
        assert.equal(log.coreSealCount, 4);
        assert.equal(log.coreSealBitmask, 15);
        assert.deepEqual(log.getMissingCoreSealPlanets(), []);

        const persisted = JSON.parse(mock.store.get('eldorado_ship_log_v1'));
        assert.equal(persisted.version, 7);
        assert.deepEqual(Object.keys(persisted).sort(), expectedV7Keys);
        for (const forbidden of ['coreSealCount', 'coreSealBitmask', 'coreSeals', 'hasAllCoreSeals', 'puzzles']) {
          assert.equal(forbidden in persisted, false, `Derived field "${forbidden}" must never be persisted`);
        }
      } finally {
        mock.restore();
      }
    }

    // 2. Legacy v6 save migrates seamlessly to exact 8-key v7 format
    {
      const legacyV6 = JSON.stringify({
        version: 6,
        discovered: ['campfire_wake', 'orbit_hourglass', 'orbit_comet'],
        hasLinkedStatue: false,
        shipUnlocked: false,
        loopCount: 4,
      });
      const mock = installMockLocalStorage({ eldorado_ship_log_v1: legacyV6 });
      try {
        const log = new ShipLog();
        assert.equal(log.coreSealCount, 0);
        assert.equal(log.coreSealBitmask, 0);
        assert.deepEqual(log.getMissingCoreSealPlanets(), ['壁炉星', '沙漏星', '冰彗星', '碎空星']);
        const persisted = JSON.parse(mock.store.get('eldorado_ship_log_v1'));
        assert.equal(persisted.version, 7);
        assert.deepEqual(Object.keys(persisted).sort(), expectedV7Keys);
      } finally {
        mock.restore();
      }
    }
  });
});

// ============================================================================
// 6. 8-Puzzle World/Deep Aggregation Logic (evaluateWorldPuzzleProgress)
// ============================================================================
describe('v0.7.6 [6] evaluateWorldPuzzleProgress 8-puzzle world/deep aggregation', () => {
  test('Starts 0/8 on fresh planets, validates real door ID bindings, increments cleanly 0->8 & persists 4 deep puzzles across loops', () => {
    const { ShipLog, evaluateWorldPuzzleProgress } = src;

    const mock = installMockLocalStorage();
    try {
      const log = new ShipLog();
      const doorsByPlanet = {
        homeworld: getFreshPlanet('homeworld').meta.doors,
        hourglass: getFreshPlanet('hourglass').meta.doors,
        comet: getFreshPlanet('comet').meta.doors,
        hollow: getFreshPlanet('hollow').meta.doors,
      };
      const getDoors = (pid) => doorsByPlanet[pid];

      // 1. Initial 0/8 both with undefined doors and with real fresh 4-planet doors
      const initUndef = evaluateWorldPuzzleProgress(() => undefined, log);
      assert.equal(initUndef.total, 8);
      assert.equal(initUndef.solved, 0);
      assert.equal(initUndef.items.length, 8);
      assert.ok(initUndef.items.every((it) => it.solved === false));

      const initReal = evaluateWorldPuzzleProgress(getDoors, log);
      assert.equal(initReal.total, 8);
      assert.equal(initReal.solved, 0);
      assert.deepEqual(
        initReal.items.map((it) => it.id),
        ['hw_deep', 'hw_back', 'hg_deep', 'hg_back', 'comet_deep', 'comet_back', 'hollow_deep', 'hollow_back']
      );
      assert.deepEqual(
        initReal.items.map((it) => it.planetId),
        ['homeworld', 'homeworld', 'hourglass', 'hourglass', 'comet', 'comet', 'hollow', 'hollow']
      );

      // 2. Opening unrelated doors must NOT falsely solve any of the 8 puzzles
      for (const pid of ['homeworld', 'hourglass', 'comet', 'hollow']) {
        const sealDoor = doorsByPlanet[pid].find((d) => d.id.includes('core_seal'));
        if (sealDoor) sealDoor.open = true;
      }
      assert.equal(
        evaluateWorldPuzzleProgress(getDoors, log).solved,
        0,
        'Unrelated core_seal doors must not count as world puzzle completions'
      );

      // 3. Incrementally solve all 7 door-bound puzzles on real planet metadata + hollow_core_log -> 1..8/8
      const steps = [
        { puzzleId: 'hw_deep', planetId: 'homeworld', doorId: 'hw_antipode_gate' },
        { puzzleId: 'hw_back', planetId: 'homeworld', doorId: 'hw_derrick_gate' },
        { puzzleId: 'hg_deep', planetId: 'hourglass', doorId: 'hg_abyss_gate' },
        { puzzleId: 'hg_back', planetId: 'hourglass', doorId: 'hg_twin_bridge_gate' },
        { puzzleId: 'comet_deep', planetId: 'comet', doorId: 'comet_abyss_gate' },
        { puzzleId: 'comet_back', planetId: 'comet', doorId: 'comet_canal_gate' },
        { puzzleId: 'hollow_back', planetId: 'hollow', doorId: 'hollow_back_shortcut_gate' },
      ];

      steps.forEach((step, idx) => {
        const door = doorsByPlanet[step.planetId].find((d) => d.id === step.doorId);
        assert.ok(door, `Real planet ${step.planetId} must define door ${step.doorId}`);
        assert.equal(door.open, false, `Door ${step.doorId} must start closed`);
        door.open = true;

        const res = evaluateWorldPuzzleProgress(getDoors, log);
        assert.equal(res.solved, idx + 1, `After opening ${step.doorId}, solved should be ${idx + 1}`);
        assert.equal(res.items.find((it) => it.id === step.puzzleId)?.solved, true);
      });

      // Solve 8th puzzle (hollow_deep) via hollow_core_log -> exact 8/8
      log.discover('hollow_core_log');
      const fullRes = evaluateWorldPuzzleProgress(getDoors, log);
      assert.equal(fullRes.solved, 8);
      assert.ok(fullRes.items.every((it) => it.solved === true));

      // 4. Idempotency: adding deep core logs + hollowBackLauncher while doors are open must NOT double-count (stays 8/8)
      log.discover('hw_core_log');
      log.discover('hg_core_log');
      log.discover('comet_core_log');
      log.markHollowBackLauncherUnlocked();
      assert.equal(evaluateWorldPuzzleProgress(getDoors, log).solved, 8);

      // 5. Cross-loop persistence: simulate supernova loop reset (all live doors reset to closed / undefined)
      // All 4 deep puzzles remain solved via ShipLog core logs; 4 backside continent puzzles reset to false -> 4/8
      const nextLoopRes = evaluateWorldPuzzleProgress(() => undefined, log);
      assert.equal(nextLoopRes.solved, 4, 'Cross-loop reset must retain 4 deep puzzles and reset 4 live backside doors');
      for (const it of nextLoopRes.items) {
        const isDeep = it.id.endsWith('_deep');
        assert.equal(it.solved, isDeep, `${it.id} cross-loop solved state mismatch`);
      }

      // 6. hollow_deep also satisfies via hollowBackLauncherUnlocked alone (without hollow_core_log)
      const mock2 = installMockLocalStorage();
      try {
        const log2 = new ShipLog();
        log2.markHollowBackLauncherUnlocked();
        const res2 = evaluateWorldPuzzleProgress(() => undefined, log2);
        assert.equal(res2.solved, 1);
        assert.equal(res2.items.find((it) => it.id === 'hollow_deep')?.solved, true);
      } finally {
        mock2.restore();
      }
    } finally {
      mock.restore();
    }
  });
});

// ============================================================================
// 7. L4-L5 Deterministic buf32 Dust FNV-1a Zero Side Effects & Static/Bundle Gates
// ============================================================================
describe('v0.7.6 [7] L4-L5 deterministic buf32 dust FNV-1a zero side effects & hot-path static/bundle gates', () => {
  test('L4-L5 renderViewport dust motes are byte-deterministic (FNV-1a), draw only on EMPTY cells & cause zero grid/state side effects', () => {
    const { Material } = src;
    const viewW = 240;
    const viewH = 160;
    const stars = makeDeterministicStars(32, viewW, viewH);
    const starsSnapshot = JSON.stringify(stars);

    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid } = getFreshPlanet(id);
      const strata = def.theme.deepStrata;
      assert.ok(strata, `${id} must define deepStrata`);

      // Place camera right across L4-L5 deep mantle
      const camX = 120;
      const camY = Math.max(0, Math.min(def.height - viewH, strata.l4Y));

      // Capture byte-exact FNV-1a hashes of grid state before rendering
      const cellsHashBefore = fnv1aBytes(grid.cells);
      const colorVarHashBefore = fnv1aBytes(grid.colorVar);
      const lifeHashBefore = fnv1aBytes(grid.life);

      const bufA = new Uint32Array(viewW * viewH);
      const bufB = new Uint32Array(viewW * viewH);
      const bufNoStars = new Uint32Array(viewW * viewH);
      const bufNextTick = new Uint32Array(viewW * viewH);

      grid.renderViewport(bufA, viewW, viewH, camX, camY, 120, 0.25, stars, def.theme);
      grid.renderViewport(bufB, viewW, viewH, camX, camY, 120, 0.25, stars, def.theme);
      grid.renderViewport(bufNoStars, viewW, viewH, camX, camY, 120, 0.25, [], def.theme);
      grid.renderViewport(bufNextTick, viewW, viewH, camX, camY, 240, 0.25, stars, def.theme);

      // 1. Strict FNV-1a determinism for identical inputs
      assert.equal(
        fnv1aUint32(bufA),
        fnv1aUint32(bufB),
        `${id} L4-L5 renderViewport must produce byte-identical buf32 on repeated calls`
      );

      // 2. Dust motes actually render onto L4-L5 EMPTY pixels, and NEVER alter non-EMPTY pixels
      let emptyDiffs = 0;
      let solidDiffs = 0;
      const baseCamX = Math.floor(camX);
      const baseCamY = Math.floor(camY);
      for (let sy = 0; sy < viewH; sy++) {
        const wy = baseCamY + sy;
        if (wy < 0 || wy >= def.height) continue;
        for (let sx = 0; sx < viewW; sx++) {
          const idx = sy * viewW + sx;
          if (bufA[idx] === bufNoStars[idx]) continue;
          const wx = grid.wrapX(baseCamX + sx);
          const mat = grid.cells[wy * def.width + wx];
          if (mat === Material.EMPTY && wy >= strata.l4Y) {
            emptyDiffs++;
          } else {
            solidDiffs++;
          }
        }
      }
      assert.ok(emptyDiffs > 0, `${id} expected visible L4-L5 dust motes on EMPTY pixels (got ${emptyDiffs})`);
      assert.equal(solidDiffs, 0, `${id} L4-L5 dust motes must NEVER overwrite solid/non-EMPTY or above-L4 pixels`);

      // 3. Advancing animTick changes L4-L5 dust frame deterministically
      assert.notEqual(
        fnv1aUint32(bufA),
        fnv1aUint32(bufNextTick),
        `${id} L4-L5 dust should animate across animTick`
      );

      // 4. Zero grid / state side effects (100% byte-identical FNV-1a hashes)
      assert.equal(fnv1aBytes(grid.cells), cellsHashBefore, `${id} renderViewport mutated grid.cells`);
      assert.equal(fnv1aBytes(grid.colorVar), colorVarHashBefore, `${id} renderViewport mutated grid.colorVar`);
      assert.equal(fnv1aBytes(grid.life), lifeHashBefore, `${id} renderViewport mutated grid.life`);
      assert.equal(JSON.stringify(stars), starsSnapshot, `${id} renderViewport mutated stars array`);
    }
  });

  test('Static & bundle gates: 0 shadowBlur in src/, 0 external network resource URLs & total bundle <= 240 KiB gz', () => {
    // 1. Zero shadowBlur across ALL TypeScript files under src/
    const tsFiles = listFilesRecursive(path.join(root, 'src'), ['.ts']);
    assert.ok(tsFiles.length > 0);
    for (const file of tsFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        content.includes('shadowBlur'),
        false,
        `${path.relative(root, file)} must not reference shadowBlur`
      );
    }

    // 2. Zero external network resource URLs in src/ and index.html (allow only W3C XML namespace URI)
    const assetCheckFiles = [
      ...listFilesRecursive(path.join(root, 'src'), ['.ts', '.css']),
      path.join(root, 'index.html'),
    ];
    const urlPattern = /https?:\/\/[^\s'"`<>)]+/g;
    for (const file of assetCheckFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const matches = content.match(urlPattern) ?? [];
      const externalUrls = matches.filter((u) => u !== 'http://www.w3.org/2000/svg');
      assert.deepEqual(
        externalUrls,
        [],
        `${path.relative(root, file)} must not reference external network resources: ${externalUrls.join(', ')}`
      );
    }

    // 3. Total gzipped bundle size gate: dist/assets/*.js + *.css <= 240 KiB (245,760 bytes, aligned with PR #65)
    const assetsDir = path.join(root, 'dist', 'assets');
    assert.equal(fs.existsSync(assetsDir), true, 'dist/assets must exist (run npm run build first)');
    const bundleFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js') || f.endsWith('.css'));
    assert.ok(bundleFiles.length > 0, 'Expected built JS/CSS assets in dist/assets');

    let totalGzipBytes = 0;
    for (const f of bundleFiles) {
      totalGzipBytes += zlib.gzipSync(fs.readFileSync(path.join(assetsDir, f))).length;
    }
    const limitBytes = 240 * 1024;
    assert.ok(
      totalGzipBytes <= limitBytes,
      `Bundle gzip size ${totalGzipBytes} bytes (${(totalGzipBytes / 1024).toFixed(2)} KiB) exceeds 240 KiB limit`
    );
  });
});
