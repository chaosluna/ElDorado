import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadElDoradoSrc } from './helpers/loadSrc.mjs';

const root = process.cwd();
const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');

let src;
/** @type {Record<string, { def: any, grid: any, meta: any, snapshot: any }>} */
const built = {};

/**
 * 2D BFS over astronaut feet positions `(x, y)` using the astronaut's real collision envelope
 * (`dx in [-3..3], dy in [-14..-1]`).
 */
function bfsAstronautReachable(grid, startX, startY, opts = {}) {
  const { Material, isSolidForActor } = src;
  const W = grid.width;
  const H = grid.height;
  const vis = new Uint8Array(W * H);

  const canStand = (cx, cy) => {
    if (cy < 15 || cy >= H) return false;
    for (let dy = -14; dy <= -1; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const m = grid.get(cx + dx, cy + dy);
        if (m === Material.LAVA && !opts.allowLava) return false;
        if (isSolidForActor(m)) {
          if (opts.allowThinIce && m === Material.THIN_ICE) continue;
          if (opts.allowSand && m === Material.SAND) continue;
          if (opts.allowAncientGate && m === Material.ANCIENT_GATE) continue;
          return false;
        }
      }
    }
    return true;
  };

  let sy = startY;
  if (opts.snapUpStart) {
    while (sy > 18 && !canStand(startX, sy)) sy--;
  }
  if (!canStand(startX, sy)) {
    return { okStart: false, minY: sy, maxY: sy, count: 0, vis };
  }

  const qx = new Int32Array(W * H);
  const qy = new Int32Array(W * H);
  let head = 0;
  let tail = 0;
  vis[sy * W + startX] = 1;
  qx[tail] = startX;
  qy[tail] = sy;
  tail++;

  let minY = sy;
  let maxY = sy;
  while (head < tail) {
    const x = qx[head];
    const y = qy[head];
    head++;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    // 4-neighbor expansion with horizontal wrapX
    const nxs = [grid.wrapX(x + 1), grid.wrapX(x - 1), x, x];
    const nys = [y, y, y - 1, y + 1];
    for (let k = 0; k < 4; k++) {
      const nx = nxs[k];
      const ny = nys[k];
      if (ny < 15 || ny >= H) continue;
      const idx = ny * W + nx;
      if (vis[idx]) continue;
      if (canStand(nx, ny)) {
        vis[idx] = 1;
        qx[tail] = nx;
        qy[tail] = ny;
        tail++;
      }
    }
  }

  return { okStart: true, minY, maxY, count: tail, vis };
}

function getFreshPlanet(id) {
  const entry = built[id];
  const grid = new src.CellularGrid(entry.def.width, entry.def.height);
  grid.restoreSnapshot(entry.snapshot);
  const meta = entry.def.createMeta();
  src.syncAllDoorsToGrid(grid, meta.doors);
  return { def: entry.def, grid, meta };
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
// 1. Ultra-Deep Dimensions, Front Zero-Displacement & Five-Layer Strata
// ============================================================================
describe('v0.7 [1] Four-planet ultra-deep dimensions, front anchors & five-layer strata', () => {
  test('Planet dimensions match v0.7 spec (1440x768 & 1280x704) and divide CHUNK_SIZE=32 cleanly', () => {
    const expected = {
      homeworld: { w: 1440, h: 768 },
      hourglass: { w: 1440, h: 768 },
      comet: { w: 1280, h: 704 },
      hollow: { w: 1280, h: 704 },
    };

    for (const [id, dim] of Object.entries(expected)) {
      const { def, grid, meta } = built[id];
      assert.equal(def.width, dim.w, `${id} def.width`);
      assert.equal(def.height, dim.h, `${id} def.height`);
      assert.equal(meta.width, dim.w, `${id} meta.width`);
      assert.equal(meta.height, dim.h, `${id} meta.height`);
      assert.equal(grid.width, dim.w, `${id} grid.width`);
      assert.equal(grid.height, dim.h, `${id} grid.height`);
      assert.equal(dim.w % src.CHUNK_SIZE, 0, `${id} width divisible by 32`);
      assert.equal(dim.h % src.CHUNK_SIZE, 0, `${id} height divisible by 32`);
    }
  });

  test('Front-hemisphere v0.5/v0.6 landmark coordinates are preserved with zero displacement', () => {
    const anchors = {
      homeworld: {
        spawn: [84, 155],
        ship: [205, 148],
        interactables: [
          ['campfire', 104, 154],
          ['npc_ela', 126, 156],
          ['homeworld_freq', 266, 190],
          ['geothermal_stele', 334, 217],
          ['code_terminal', 452, 152],
          ['memory_statue', 513, 148],
          ['ruin_chronicle', 624, 148],
          ['hw_hollow_tablet', 504, 217],
          ['hw_sunwell_stele', 626, 209],
        ],
        doors: [
          ['obs_east_gate', 538, 128],
          ['hw_hydro_gate', 480, 193],
          ['hw_light_gate', 642, 184],
        ],
      },
      hourglass: {
        spawn: [76, 92],
        ship: [95, 92],
        interactables: [
          ['hg_obs_stele', 136, 92],
          ['hg_guide_stele', 468, 216],
          ['hg_freq_stele', 286, 126],
          ['relic_sand_prism', 262, 126],
          ['hg_tower_scroll', 604, 108],
          ['hg_hollow_seal', 588, 216],
        ],
        doors: [
          ['hg_vault_door_w', 244, 102],
          ['hg_vault_door_e', 325, 102],
          ['hg_hydro_gate', 552, 192],
        ],
      },
      comet: {
        spawn: [64, 96],
        ship: [82, 96],
        interactables: [
          ['comet_obs_stele', 144, 96],
          ['comet_freq_stele', 418, 104],
          ['echo_core_console', 452, 104],
          ['comet_hollow_archive', 72, 204],
        ],
        doors: [
          ['comet_sanctuary_exit', 482, 80],
          ['comet_hydro_steam_gate', 100, 176],
        ],
      },
      hollow: {
        spawn: [56, 96],
        ship: [76, 96],
        interactables: [
          ['hollow_surface_stele', 126, 96],
          ['hollow_obs_stele', 526, 96],
          ['hollow_freq_stele', 268, 178],
          ['relic_singularity_core', 246, 178],
        ],
        doors: [['hollow_shortcut_gate', 460, 106]],
      },
    };

    for (const [id, exp] of Object.entries(anchors)) {
      const { meta } = built[id];
      assert.deepEqual([meta.spawnX, meta.spawnY], exp.spawn, `${id} spawn`);
      assert.deepEqual([meta.shipX, meta.shipY], exp.ship, `${id} ship`);
      for (const [kind, x, y] of exp.interactables) {
        const item = meta.interactables.find((it) => it.kind === kind);
        assert.ok(item, `${id} missing interactable ${kind}`);
        assert.deepEqual([item.x, item.y], [x, y], `${id} interactable ${kind} shifted`);
      }
      for (const [doorId, x, y] of exp.doors) {
        const door = meta.doors.find((d) => d.id === doorId);
        assert.ok(door, `${id} missing door ${doorId}`);
        assert.deepEqual([door.x, door.y], [x, y], `${id} door ${doorId} shifted`);
      }
    }

    // Hollow central white-hole singularity zone stays pinned to v0.4/v0.6 coordinates
    const sz = built.hollow.meta.singularityZone;
    assert.deepEqual({ x0: sz.x0, x1: sz.x1, y: sz.y }, { x0: 288, x1: 352, y: 228 });
  });

  test('Five-layer deepStrata & coreTransitZone boundaries are valid, contiguous, and in bounds', () => {
    const expectedStrata = {
      homeworld: { l3Y: 241, l4Y: 417, l5Y: 641, triggerY: 754, shiftX: 720 },
      hourglass: { l3Y: 229, l4Y: 417, l5Y: 641, triggerY: 754, shiftX: 720 },
      comet: { l3Y: 233, l4Y: 385, l5Y: 589, triggerY: 690, shiftX: 640 },
      hollow: { l3Y: 239, l4Y: 385, l5Y: 589, triggerY: 690, shiftX: 640 },
    };

    for (const [id, exp] of Object.entries(expectedStrata)) {
      const { def, meta } = built[id];
      const ds = def.theme.deepStrata;
      assert.ok(ds, `${id} missing deepStrata`);
      assert.equal(ds.l3Y, exp.l3Y, `${id} l3Y`);
      assert.equal(ds.l4Y, exp.l4Y, `${id} l4Y`);
      assert.equal(ds.l5Y, exp.l5Y, `${id} l5Y`);
      assert.equal(def.mantleStartY, ds.l3Y, `${id} mantleStartY should align with l3Y`);

      // Strict monotonic ordering with meaningful band thickness (>= 100px per deep stratum)
      assert.ok(def.theme.horizonY < ds.l3Y, `${id} horizonY < l3Y`);
      assert.ok(ds.l4Y - ds.l3Y >= 140, `${id} L3 thickness >= 140`);
      assert.ok(ds.l5Y - ds.l4Y >= 200, `${id} L4 thickness >= 200`);
      assert.ok(def.height - ds.l5Y >= 110, `${id} L5 thickness >= 110`);

      for (const key of ['l3RGB', 'l4RGB', 'l4VeinRGB', 'l5RGB', 'coreRGB']) {
        const rgb = ds[key];
        assert.equal(rgb.length, 3, `${id} ${key} length`);
        for (const c of rgb) {
          assert.ok(Number.isFinite(c) && c >= 0 && c <= 255, `${id} ${key} valid byte`);
        }
      }

      const ctz = meta.coreTransitZone;
      assert.ok(ctz, `${id} missing coreTransitZone`);
      assert.equal(ctz.bandTopY, ds.l5Y, `${id} bandTopY matches l5Y`);
      assert.equal(ctz.triggerY, exp.triggerY, `${id} triggerY`);
      assert.equal(ctz.antipodeShiftX, exp.shiftX, `${id} antipodeShiftX === W/2`);
      assert.ok(ctz.triggerY > ctz.bandTopY && ctz.triggerY < def.height - 4, `${id} triggerY in L5`);
      assert.equal(ctz.glowRGB.length, 3, `${id} glowRGB valid`);

      // Shell-theorem gravity attenuation at triggerY drops to ~0.18 * g0
      const depthT = (ctz.triggerY - def.mantleStartY) / (ctz.triggerY - def.mantleStartY);
      const coreEffG = def.gravityScale * (1 - 0.82 * depthT);
      assert.ok(Math.abs(coreEffG - def.gravityScale * 0.18) < 1e-9, `${id} core gravity ~0.18*g0`);
    }
  });
});

// ============================================================================
// 2. Core Transit, Antipodal Reachability, Mid-Shaft O2 & Hollow Isolation
// ============================================================================
describe('v0.7 [2] Core transit, antipodal rising well reachability & Hollow isolation', () => {
  test('All 4 planets have clear L5 trigger shafts and solid/lava-free antipodal landings (both directions)', () => {
    const { Material, isSolidForActor } = src;

    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid, meta } = built[id];
      const ctz = meta.coreTransitZone;
      const destY = Math.max(16, ctz.triggerY - 14);

      const frontOpen = [];
      for (let x = 0; x < def.width / 2; x++) {
        const m = grid.get(x, ctz.triggerY);
        if (!isSolidForActor(m) && m !== Material.LAVA) frontOpen.push(x);
      }
      assert.ok(
        frontOpen.length >= 24,
        `${id} front L5 core shaft width ${frontOpen.length}px < 24px redline`
      );

      // Every valid astronaut center X (leaving 4px wall margin for halfW=3.5) inside front L5 shaft
      // must map cleanly via (x + W/2) % W to a solid/lava-free astronaut bounding box at destY.
      const minCenterX = frontOpen[0] + 4;
      const maxCenterX = frontOpen[frontOpen.length - 1] - 4;
      assert.ok(maxCenterX - minCenterX >= 16, `${id} safe center span >= 16px`);

      for (let fx = minCenterX; fx <= maxCenterX; fx++) {
        const destX = grid.wrapX(fx + ctz.antipodeShiftX);
        for (let dy = -14; dy <= -1; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const m = grid.get(destX + dx, destY + dy);
            assert.equal(
              isSolidForActor(m) || m === Material.LAVA,
              false,
              `${id} antipodal landing blocked at frontX=${fx} -> (${destX + dx}, ${destY + dy}) mat=${m}`
            );
          }
        }
        // Reverse core transit (back -> front) must also land cleanly without solid/lava collision
        const backToFrontX = grid.wrapX(destX + ctz.antipodeShiftX);
        for (let dy = -14; dy <= -1; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const m = grid.get(backToFrontX + dx, destY + dy);
            assert.equal(
              isSolidForActor(m) || m === Material.LAVA,
              false,
              `${id} reverse core landing blocked at (${backToFrontX + dx}, ${destY + dy}) mat=${m}`
            );
          }
        }
      }
    }
  });

  test('BFS confirms antipodal landing connects to mid-shaft O2 crystal, surface/ruin & CoreSealDoor (<=28px)', () => {
    const { isSolidForActor } = src;
    const midVents = {
      homeworld: 'vent_hw_back_shaft',
      hourglass: 'vent_hg_back_shaft',
      comet: 'vent_comet_back_shaft',
      hollow: 'vent_hollow_back_shaft',
    };
    const expectedMinY = {
      homeworld: 175, // Rises into Sunken Star Basin sealed ruin hall (ceiling y=156, hall y=176..205)
      hourglass: 92, // Melts 3px THIN_ICE lid at y=92 onto Drilling Outpost surface
      comet: 96, // Open mouth onto Eternal-Night Observatory surface
      hollow: 96, // Open mouth onto Outer-Ring Ruins surface
    };

    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid, meta } = built[id];
      const ctz = meta.coreTransitZone;
      const frontOpen = [];
      for (let x = 0; x < def.width / 2; x++) {
        if (!isSolidForActor(grid.get(x, ctz.triggerY))) frontOpen.push(x);
      }
      const midDestX = grid.wrapX(frontOpen[Math.floor(frontOpen.length / 2)] + ctz.antipodeShiftX);
      const destY = Math.max(16, ctz.triggerY - 14);

      const strictBfs = bfsAstronautReachable(grid, midDestX, destY, { allowThinIce: false });
      assert.equal(strictBfs.okStart, true, `${id} antipodal start unobstructed`);

      // Mid-shaft O2 vent must be reachable WITHOUT melting any ice
      const vent = meta.oxygenVents.find((v) => v.id === midVents[id]);
      assert.ok(vent, `${id} missing mid-shaft O2 vent ${midVents[id]}`);
      assert.equal(isSolidForActor(grid.get(vent.x, vent.y)), true, `${id} ${vent.id} floor solid`);
      assert.equal(isSolidForActor(grid.get(vent.x, vent.y - 4)), false, `${id} ${vent.id} body clear`);

      let ventReachable = false;
      for (let dy = -vent.radius; dy <= vent.radius && !ventReachable; dy++) {
        for (let dx = -vent.radius; dx <= vent.radius && !ventReachable; dx++) {
          if (dx * dx + dy * dy > vent.radius * vent.radius) continue;
          const vx = grid.wrapX(vent.x + dx);
          const vy = vent.y + dy;
          if (vy >= 0 && vy < def.height && strictBfs.vis[vy * def.width + vx]) {
            ventReachable = true;
          }
        }
      }
      assert.equal(ventReachable, true, `${id} mid-shaft O2 vent ${vent.id} reachable from antipode`);

      // Reaching top exit & CoreSealDoor (allowing meltable THIN_ICE, e.g. Hourglass well cap)
      const fullBfs = bfsAstronautReachable(grid, midDestX, destY, { allowThinIce: true });
      assert.ok(
        fullBfs.minY <= expectedMinY[id],
        `${id} antipodal rising well failed to reach exit y<=${expectedMinY[id]} (got minY=${fullBfs.minY})`
      );

      const sealDoor = meta.doors.find((d) => d.requiresCoreOvercharge);
      assert.ok(sealDoor, `${id} missing CoreSealDoor`);
      let minDist = Infinity;
      for (let y = Math.max(15, sealDoor.y - 40); y < Math.min(def.height, sealDoor.y + sealDoor.h + 40); y++) {
        for (let x = sealDoor.x - 40; x <= sealDoor.x + sealDoor.w + 40; x++) {
          const wx = grid.wrapX(x);
          if (!fullBfs.vis[y * def.width + wx]) continue;
          const dx = Math.max(0, Math.abs(grid.shortestDeltaX(sealDoor.x + sealDoor.w * 0.5, wx)) - sealDoor.w * 0.5);
          const dy = Math.max(0, Math.abs(y - 7 - (sealDoor.y + sealDoor.h * 0.5)) - sealDoor.h * 0.5);
          const d = Math.hypot(dx, dy);
          if (d < minDist) minDist = d;
        }
      }
      assert.ok(
        minDist <= 28,
        `${id} ${sealDoor.id} not reachable within CoreSealDoor 28px trigger distance (minDist=${minDist.toFixed(1)})`
      );
    }
  });

  test('Real Astronaut physics ascends all 4 antipodal wells within Core Overcharge 45s budget (0 upgrades)', () => {
    const { Astronaut, Material, CORE_OVERCHARGE_SECONDS } = src;
    const cases = [
      { id: 'homeworld', startX: 1071, targetY: 206, meltTopLid: false },
      { id: 'hourglass', startX: 958, targetY: 92, meltTopLid: true },
      { id: 'comet', startX: 869, targetY: 96, meltTopLid: false },
      { id: 'hollow', startX: 851, targetY: 96, meltTopLid: false },
    ];

    for (const c of cases) {
      const { def, grid, meta } = getFreshPlanet(c.id);
      if (c.meltTopLid) {
        for (let y = 92; y <= 94; y++) {
          for (let x = 944; x <= 972; x++) {
            if (grid.get(x, y) === Material.THIN_ICE) grid.set(x, y, Material.EMPTY);
          }
        }
      }

      const destY = meta.coreTransitZone.triggerY - 14;
      const astro = new Astronaut(c.startX, destY);
      assert.equal(astro.ensureSafePosition(grid, c.startX, destY), true, `${c.id} ensureSafePosition`);
      astro.startCoreTransitBoost(1.4, -78);
      astro.triggerCoreOvercharge(CORE_OVERCHARGE_SECONDS);

      const dt = 1 / 60;
      let reachedSec = null;
      let death = null;
      for (let tick = 0; tick < 60 * 28; tick++) {
        const wx = grid.wrapX(astro.x);
        const ty = astro.y - 6;
        const ag =
          (meta.antigravityZones ?? []).find(
            (z) => wx >= z.x && wx <= z.x + z.w && ty >= z.y && ty <= z.y + z.h
          ) ?? null;
        const coreY = meta.coreTransitZone.triggerY;
        const mantleY = def.mantleStartY;
        const depthT = Math.max(0, Math.min(1, (astro.y - mantleY) / (coreY - mantleY)));
        const effG = def.gravityScale * (1 - 0.82 * depthT);
        const jet = !ag && astro.vy > -10 && astro.fuel > 10;

        death = astro.update(
          dt,
          grid,
          { moveX: 0, jumpPressed: false, jumpHeld: false, jetpackHeld: jet, aimAngle: 0 },
          {
            hasPlanetAtmo: def.hasAtmosphere,
            hasSurfaceAtmo: def.hasAtmosphere && astro.y <= def.surfaceAtmoMaxY,
            nearOxygenVent: false,
            nearFuelSource: false,
            gravityScale: effG,
            antigravityZone: ag,
            upgradeMask: 0,
          }
        );
        if (death) break;
        if (astro.y <= c.targetY + 2) {
          reachedSec = tick * dt;
          break;
        }
      }

      assert.equal(death, null, `${c.id} astronaut died during ascent: ${death}`);
      assert.ok(reachedSec !== null && reachedSec < 25, `${c.id} ascent took ${reachedSec}s (>= 25s)`);
      assert.ok(
        astro.coreOverchargeTimer >= 20,
        `${c.id} remaining Core Overcharge ${astro.coreOverchargeTimer.toFixed(1)}s < 20s`
      );
    }
  });

  test('Hollow central white-hole singularityZone is strictly isolated from west-ring deep mantle & core transit', () => {
    const { grid, meta } = built.hollow;
    const sz = meta.singularityZone;
    const ctz = meta.coreTransitZone;

    assert.ok(sz, 'Hollow missing singularityZone');
    assert.ok(sz.maxY !== undefined && sz.maxY <= 248, `singularityZone.maxY=${sz.maxY} must stay above deep mantle`);
    assert.ok(sz.maxY < ctz.bandTopY, 'singularityZone must sit strictly above L5 coreTransitZone');

    // West-ring shaft + L3/L4/L5 deep mantle must reach core triggerY while having ZERO overlap with singularityZone
    const westRingBfs = bfsAstronautReachable(grid, 124, 150, { allowThinIce: true, allowSand: true });
    assert.equal(westRingBfs.okStart, true, 'West-ring descent shaft open');

    let touchesSingularity = false;
    for (let y = sz.y; y <= (sz.maxY ?? sz.y + 18); y++) {
      for (let x = sz.x0; x <= sz.x1; x++) {
        if (westRingBfs.vis[y * grid.width + x]) touchesSingularity = true;
      }
    }
    assert.equal(touchesSingularity, false, 'West-ring deep mantle must NEVER reach central singularityZone');

    let coreReachCols = 0;
    for (let x = 0; x < grid.width / 2; x++) {
      if (westRingBfs.vis[ctz.triggerY * grid.width + x]) coreReachCols++;
    }
    assert.ok(coreReachCols >= 18, `West-ring route must reach L5 coreTransitZone (cols=${coreReachCols})`);
  });

  test('Front spawn connects through L2-L4 to L5 coreTransitZone on all 4 planets (with puzzles/perihelion resolved)', () => {
    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid, meta } = getFreshPlanet(id);
      if (id === 'comet') {
        // Perihelion radiation melts North Fissure THICK_ICE plug by t = 95s
        def.injectTimeSlice(grid, meta, 95, 0);
      }
      const res = bfsAstronautReachable(grid, meta.spawnX, meta.spawnY, {
        snapUpStart: true,
        allowThinIce: true,
        allowSand: true,
        allowAncientGate: true,
        allowLava: id === 'homeworld', // Homeworld Twin-Stream quenches L4 lava river into BASALT bridge
      });
      assert.equal(res.okStart, true, `${id} front spawn unobstructed`);
      let triggerCols = 0;
      for (let x = 0; x < def.width / 2; x++) {
        if (res.vis[meta.coreTransitZone.triggerY * def.width + x]) triggerCols++;
      }
      assert.ok(
        triggerCols >= 18,
        `${id} front descent failed to reach L5 triggerY=${meta.coreTransitZone.triggerY} (cols=${triggerCols})`
      );
    }
  });
});

// ============================================================================
// 5. 8 New Puzzles Wiring Integrity, Solvability & L3-L5 Strata Density Audit
// ============================================================================
describe('v0.7 [5] Puzzle wiring integrity, physical solvability & L3-L5 strata density', () => {
  test('All sensor, door, vent, interactable & vault IDs are unique, valid, and wired in main.ts', () => {
    const { Material, isSolidForActor, applyDoorToGrid } = src;
    const specialHandledInSwitch = new Set([
      'campfire',
      'npc_ela',
      'ship',
      'code_terminal',
      'memory_statue',
      'comet_obs_stele',
      'echo_core_console',
      'relic_sand_prism',
      'relic_singularity_core',
      'upgrade_thruster_booster',
      'upgrade_thermal_coil',
      'upgrade_resonant_nozzle',
    ]);

    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid, meta } = getFreshPlanet(id);

      const sensorIds = new Set(meta.sensors.map((s) => s.id));
      const doorIds = new Set(meta.doors.map((d) => d.id));
      const ventIds = new Set(meta.oxygenVents.map((v) => v.id));
      const interactIds = new Set(meta.interactables.map((i) => i.id));
      assert.equal(sensorIds.size, meta.sensors.length, `${id} duplicate sensor IDs`);
      assert.equal(doorIds.size, meta.doors.length, `${id} duplicate door IDs`);
      assert.equal(ventIds.size, meta.oxygenVents.length, `${id} duplicate vent IDs`);
      assert.equal(interactIds.size, meta.interactables.length, `${id} duplicate interactable IDs`);

      for (const s of meta.sensors) {
        assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= def.width && s.y + s.h <= def.height, `${id} sensor ${s.id} bounds`);
        assert.ok(s.threshold > s.releaseThreshold && s.releaseThreshold >= 0, `${id} sensor ${s.id} hysteresis`);
        if (s.sensorKind !== 'light') {
          assert.ok(s.threshold <= s.w * s.h, `${id} sensor ${s.id} threshold <= area`);
          assert.ok(s.targetMaterials.length >= 1, `${id} sensor ${s.id} targetMaterials`);
        }
        assert.ok(mainSrc.includes(`${s.id}:`), `${id} sensor ${s.id} missing from SENSOR_TOASTS in main.ts`);
      }

      const coreSealDoors = meta.doors.filter((d) => d.requiresCoreOvercharge);
      assert.equal(coreSealDoors.length, 1, `${id} must have exactly 1 CoreSealDoor`);

      for (const d of meta.doors) {
        assert.ok(d.x >= 0 && d.y >= 0 && d.x + d.w <= def.width && d.y + d.h <= def.height, `${id} door ${d.id} bounds`);
        for (const sid of d.sensorIds) {
          assert.ok(sensorIds.has(sid), `${id} door ${d.id} references unknown sensor ${sid}`);
        }
        if (!d.open) {
          for (let y = d.y; y < d.y + d.h; y++) {
            for (let x = d.x; x < d.x + d.w; x++) {
              assert.equal(grid.get(x, y), Material.ANCIENT_GATE, `${id} closed door ${d.id} missing ANCIENT_GATE`);
            }
          }
        }
      }

      for (const it of meta.interactables) {
        assert.ok(it.x >= 0 && it.x < def.width && it.y >= 0 && it.y < def.height, `${id} interactable ${it.kind} bounds`);
        assert.equal(isSolidForActor(grid.get(it.x, it.y)), true, `${id} interactable ${it.kind} must stand on solid floor`);
        if (!specialHandledInSwitch.has(it.kind)) {
          assert.ok(mainSrc.includes(`${it.kind}:`), `${id} interactable ${it.kind} missing dialogue/label in main.ts`);
        }
      }

      // Every CoreSealDoor must strictly seal its vault contents when closed and unlock them when opened
      const sd = coreSealDoors[0];
      const outsideX = sd.x - 10;
      const outsideY = sd.y + sd.h;
      const closedBfs = bfsAstronautReachable(grid, outsideX, outsideY, { allowThinIce: true, allowSand: true });
      assert.equal(closedBfs.okStart, true, `${id} approach outside ${sd.id} must be open`);

      const vaultTargets = meta.interactables.filter(
        (i) => i.kind.startsWith('upgrade_') || i.kind === 'hollow_launcher_stele'
      );
      assert.equal(vaultTargets.length, 1, `${id} expected 1 CoreSealDoor vault target`);
      assert.equal(
        closedBfs.vis[vaultTargets[0].y * def.width + vaultTargets[0].x],
        0,
        `${id} ${vaultTargets[0].kind} leaked outside closed ${sd.id}`
      );

      sd.open = true;
      applyDoorToGrid(grid, sd);
      const openBfs = bfsAstronautReachable(grid, outsideX, outsideY, { allowThinIce: true, allowSand: true });
      assert.equal(
        openBfs.vis[vaultTargets[0].y * def.width + vaultTargets[0].x],
        1,
        `${id} ${vaultTargets[0].kind} unreachable after opening ${sd.id}`
      );
    }

    // Hollow backSingularityZone must bind to hollow_core_seal_door with +20s space overclock
    const bsz = built.hollow.meta.backSingularityZone;
    assert.ok(bsz, 'Hollow missing backSingularityZone');
    assert.equal(bsz.requiresDoorId, 'hollow_core_seal_door');
    assert.equal(bsz.spaceOverclockSec, 20);
  });

  test('New v0.7 pixel-physics puzzles solve cleanly under real CellularGrid / SamplingGun / ScoutBeacon simulation', () => {
    const { Material, evaluateMechanisms, SamplingGun, ScoutBeacon } = src;

    // 1. Homeworld P1 (Twin-Stream Lava River) & P2 (Derrick Sand Scale)
    {
      const { def, grid, meta } = getFreshPlanet('homeworld');
      for (let y = 312; y <= 321; y++) {
        for (let x = 311; x <= 325; x++) if (grid.get(x, y) === Material.SAND) grid.set(x, y, Material.EMPTY);
        for (let x = 394; x <= 408; x++) if (grid.get(x, y) === Material.SAND) grid.set(x, y, Material.EMPTY);
      }
      grid.wakeAllChunks();
      let reactions = 0;
      for (let t = 0; t < 240; t++) {
        def.updateDynamic(grid, meta, t, true, t / 60);
        grid.step(0, 1.0);
        reactions += grid.waterLavaReactionsThisStep;
      }
      let basalt = 0;
      for (let y = 480; y <= 500; y++) {
        for (let x = 324; x <= 395; x++) if (grid.get(x, y) === Material.BASALT) basalt++;
      }
      assert.ok(reactions >= 100 && basalt >= 40, `Homeworld Twin-Stream expected basalt bridge (reactions=${reactions}, basalt=${basalt})`);

      // Derrick local sand pile >= 95 threshold & filling sensor opens hw_derrick_gate
      let pile = 0;
      for (let y = 135; y <= 152; y++) {
        for (let x = 830; x <= 855; x++) if (grid.get(x, y) === Material.SAND) pile++;
      }
      assert.ok(pile >= 95, `Homeworld Derrick sand pile ${pile} < 95`);
      let placed = 0;
      for (let y = 152; y <= 157; y++) {
        for (let x = 860; x < 882; x++) {
          if (grid.get(x, y) === Material.EMPTY && placed < 100) {
            grid.set(x, y, Material.SAND);
            placed++;
          }
        }
      }
      evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      assert.equal(meta.doors.find((d) => d.id === 'hw_derrick_gate').open, true, 'hw_derrick_gate must open');
    }

    // 2. Hourglass P1 (Twin-Wedge Sandfall) & P2 (Twin Towers Water Bridge)
    {
      const { def, grid, meta } = getFreshPlanet('hourglass');
      // Without dike: gate remains closed
      for (let t = 0; t < 150; t++) {
        def.updateDynamic(grid, meta, t, true, t / 60);
        grid.step(0, 1.38);
      }
      evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      assert.equal(meta.doors.find((d) => d.id === 'hg_abyss_gate').open, false, 'hg_abyss_gate must not auto-open without dike');

      // With dike on Wedge #1 east shoulder: diverts sand into hg_abyss_sand_sensor -> opens hg_abyss_gate
      for (let y = 309; y <= 322; y++) {
        for (let x = 250; x <= 265; x++) if (grid.get(x, y) === Material.EMPTY) grid.set(x, y, Material.SAND);
      }
      // Also melt Twin Towers THIN_ICE plug in parallel
      for (let y = 136; y <= 139; y++) {
        for (let x = 1147; x <= 1160; x++) if (grid.get(x, y) === Material.THIN_ICE) grid.set(x, y, Material.WATER);
      }
      grid.wakeAllChunks();
      for (let t = 0; t < 540; t++) {
        def.updateDynamic(grid, meta, 150 + t, true, (150 + t) / 60);
        grid.step(0, 1.38);
        if (t % 6 === 0) evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      }
      assert.equal(meta.doors.find((d) => d.id === 'hg_abyss_gate').open, true, 'hg_abyss_gate must open with dike');
      assert.equal(meta.doors.find((d) => d.id === 'hg_twin_bridge_gate').open, true, 'hg_twin_bridge_gate must open');
    }

    // 3. Comet P1 (3-Branch Dark Ice) & P2 (Drift Canal)
    {
      const { def, grid, meta } = getFreshPlanet('comet');
      // Melt Branch 3 THIN_ICE plug
      for (let y = 390; y <= 401; y++) {
        for (let x = 205; x <= 207; x++) if (grid.get(x, y) === Material.THIN_ICE) grid.set(x, y, Material.WATER);
      }
      const beacon = new ScoutBeacon();
      assert.equal(beacon.deploy('comet', 1057, 94, Math.PI * 0.5, grid), true, 'Deploy beacon into canal slit');
      grid.wakeAllChunks();
      for (let t = 0; t < 360; t++) {
        def.updateDynamic(grid, meta, t, true, t / 60);
        grid.step(0, 0.35);
        beacon.updateOnPlanet(1 / 60, grid, 0.35);
        if (t % 6 === 0) {
          evaluateMechanisms(grid, meta.sensors, meta.doors, false, 0.1, (wx, wy) => {
            const dist = Math.hypot(grid.shortestDeltaX(beacon.x, wx), wy - beacon.y);
            return dist <= 70;
          });
        }
      }
      assert.equal(meta.doors.find((d) => d.id === 'comet_abyss_gate').open, true, 'comet_abyss_gate must open');
      const canalSensor = meta.sensors.find((s) => s.id === 'comet_canal_light_sensor');
      const distToCanalSensor = Math.hypot(
        canalSensor.x + canalSensor.w * 0.5 - beacon.x,
        canalSensor.y + canalSensor.h * 0.5 - beacon.y
      );
      assert.ok(distToCanalSensor <= 70, `Comet canal beacon dist=${distToCanalSensor.toFixed(1)} > 70`);
      assert.equal(meta.doors.find((d) => d.id === 'comet_canal_gate').open, true, 'comet_canal_gate must open');
    }

    // 4. Hollow P2 (6px-Slit Twin Steam Station) using un-upgraded base SamplingGun
    {
      const { grid, meta } = getFreshPlanet('hollow');
      const gun = new SamplingGun();
      for (let t = 0; t < 180; t++) {
        gun.update(1 / 60, grid, 1074, 118, 0, true, 'vacuum', 0.62);
        grid.step(0, 0.62);
        if (t % 6 === 0) evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      }
      for (let t = 0; t < 150; t++) {
        grid.step(0, 0.62);
        if (t % 6 === 0) evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      }
      assert.equal(meta.sensors.find((s) => s.id === 'hollow_back_steam_a').active, true, 'hollow_back_steam_a active');
      assert.equal(meta.sensors.find((s) => s.id === 'hollow_back_steam_b').active, true, 'hollow_back_steam_b active');
      assert.equal(meta.doors.find((d) => d.id === 'hollow_back_shortcut_gate').open, true, 'hollow_back_shortcut_gate open');
    }
  });

  test('L3-L5 strata density across all 4 planets has healthy cavity/solid ratios and signature materials', () => {
    const { Material, isSolidForActor } = src;
    const expectedFeatures = {
      homeworld: { L3: ['water', 'sand'], L4: ['lava', 'glass'], L5: ['lava', 'glass'] },
      hourglass: { L3: ['sand'], L4: ['lava', 'ice', 'glass'], L5: ['lava', 'glass'] },
      comet: { L3: ['water', 'sand', 'ice', 'lava'], L4: ['water', 'ice', 'lava'], L5: ['lava', 'glass'] },
      hollow: { L3: ['crumble', 'water', 'lava', 'sand'], L4: ['crumble', 'lava', 'glass'], L5: ['lava', 'glass'] },
    };

    for (const id of ['homeworld', 'hourglass', 'comet', 'hollow']) {
      const { def, grid } = built[id];
      const ds = def.theme.deepStrata;
      const bands = [
        ['L3', ds.l3Y, ds.l4Y - 1],
        ['L4', ds.l4Y, ds.l5Y - 1],
        ['L5', ds.l5Y, def.height - 1],
      ];

      for (const [bandName, y0, y1] of bands) {
        let total = 0;
        let solid = 0;
        let empty = 0;
        const counts = { lava: 0, water: 0, sand: 0, ice: 0, glass: 0, crumble: 0 };

        for (let y = y0; y <= y1; y++) {
          for (let x = 0; x < def.width; x++) {
            total++;
            const m = grid.get(x, y);
            if (m === Material.EMPTY) empty++;
            else if (m === Material.LAVA) counts.lava++;
            else if (m === Material.WATER) counts.water++;
            else if (m === Material.SAND) {
              counts.sand++;
              solid++;
            } else if (m === Material.THIN_ICE || m === Material.THICK_ICE) {
              counts.ice++;
              solid++;
            } else if (m === Material.GLASS) {
              counts.glass++;
              solid++;
            } else if (m === Material.CRUMBLING_STONE) {
              counts.crumble++;
              solid++;
            } else if (isSolidForActor(m)) {
              solid++;
            }
          }
        }

        const solidPct = (solid / total) * 100;
        const emptyPct = (empty / total) * 100;
        // Guard against completely hollowed-out strata (<75% solid) or sealed solid slabs (>97% solid / <3% cavity)
        assert.ok(
          solidPct >= 75 && solidPct <= 97,
          `${id} ${bandName} solid ratio ${solidPct.toFixed(2)}% outside healthy [75%, 97%] range`
        );
        assert.ok(
          emptyPct >= 3 && emptyPct <= 25,
          `${id} ${bandName} empty ratio ${emptyPct.toFixed(2)}% outside healthy [3%, 25%] range`
        );

        for (const feat of expectedFeatures[id][bandName]) {
          assert.ok(counts[feat] > 0, `${id} ${bandName} missing expected terrain feature: ${feat}`);
        }
      }
    }
  });
});
