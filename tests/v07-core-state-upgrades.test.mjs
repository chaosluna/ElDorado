import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installMockLocalStorage, loadElDoradoSrc } from './helpers/loadSrc.mjs';

const root = process.cwd();
const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');

let src;

before(async () => {
  src = await loadElDoradoSrc();
});

function makeFlatTestGrid(width = 160, height = 100, floorY = 70) {
  const { CellularGrid, Material } = src;
  const grid = new CellularGrid(width, height);
  for (let y = floorY; y < height; y++) {
    for (let x = 0; x < width; x++) {
      grid.set(x, y, Material.BEDROCK);
    }
  }
  return grid;
}

const IDLE_INPUT = {
  moveX: 0,
  jumpPressed: false,
  jumpHeld: false,
  jetpackHeld: false,
  aimAngle: 0,
};

// ============================================================================
// 3. Core Overcharge (45s), Space Overclock (15s +35% / 20s) & CoreSealDoor
// ============================================================================
describe('v0.7 [3] Core Overcharge, Space Overclock & CoreSealDoor state machine', () => {
  test('Core Overcharge grants 45s timer, +25% jetpack lift, -35% fuel drain, and refreshes cleanly', () => {
    const { Astronaut, CORE_OVERCHARGE_SECONDS } = src;
    assert.equal(CORE_OVERCHARGE_SECONDS, 45);

    const grid = makeFlatTestGrid();
    const dt = 1 / 60;
    const env = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
    };

    const baseAstro = new Astronaut(80, 40);
    baseAstro.grounded = false;
    baseAstro.vy = 0;
    baseAstro.fuel = 100;

    const ocAstro = new Astronaut(80, 40);
    ocAstro.grounded = false;
    ocAstro.vy = 0;
    ocAstro.fuel = 100;
    assert.equal(ocAstro.isCoreOvercharged, false);

    ocAstro.triggerCoreOvercharge();
    assert.equal(ocAstro.isCoreOvercharged, true);
    assert.equal(ocAstro.coreOverchargeTimer, 45);

    const jetInput = { ...IDLE_INPUT, jetpackHeld: true };
    baseAstro.update(dt, grid, jetInput, env);
    ocAstro.update(dt, grid, jetInput, env);

    // Timer decrements by dt
    assert.ok(Math.abs(ocAstro.coreOverchargeTimer - (45 - dt)) < 1e-9);

    // Lift is +25% (net upward accel 260 vs 260 * 1.25)
    assert.ok(Math.abs(ocAstro.vy / baseAstro.vy - 1.25) < 1e-6, `Expected 1.25x lift, got ${ocAstro.vy / baseAstro.vy}`);

    // Fuel drain is -35% (0.65x of base drain)
    const baseDrain = 100 - baseAstro.fuel;
    const ocDrain = 100 - ocAstro.fuel;
    assert.ok(Math.abs(ocDrain / baseDrain - 0.65) < 1e-6, `Expected 0.65x drain, got ${ocDrain / baseDrain}`);

    // Re-triggering refreshes back to 45s; clearCoreOvercharge resets to 0
    ocAstro.triggerCoreOvercharge();
    assert.equal(ocAstro.coreOverchargeTimer, 45);
    ocAstro.clearCoreOvercharge();
    assert.equal(ocAstro.isCoreOvercharged, false);
    assert.equal(ocAstro.coreOverchargeTimer, 0);
  });

  test('GameStateMachine core transit, 15s ship takeoff overclock & 20s Hollow backSingularityZone overclock', () => {
    const {
      ShipLog,
      GameStateMachine,
      SpaceShip,
      SolarSystem,
      HOLLOW_DEF,
      SPACE_OVERCLOCK_SECONDS,
    } = src;
    assert.equal(SPACE_OVERCLOCK_SECONDS, 15);

    const mock = installMockLocalStorage();
    try {
      const log = new ShipLog();
      let coreMidpoints = 0;
      const swaps = [];
      const gsm = new GameStateMachine(
        log,
        () => {},
        (target, targetPlanetId, whiteHole, spaceOverclockSec) => {
          swaps.push({ target, targetPlanetId, whiteHole, spaceOverclockSec });
        },
        () => {
          coreMidpoints++;
        }
      );

      // 1. Core transit transition fires midpoint at progress >= 0.5 (duration 0.45s) and returns to PLANET
      gsm.beginCoreTransit('穿过地心', [255, 184, 88]);
      assert.equal(gsm.mode, 'TRANSITION');
      assert.equal(gsm.transition.coreTransit, true);
      gsm.update(0.25, false); // progress = 0.555 -> midpoint fires
      assert.equal(coreMidpoints, 1);
      assert.equal(gsm.mode, 'TRANSITION');
      gsm.update(0.25, false); // progress > 1 -> completes
      assert.equal(gsm.mode, 'PLANET');

      // 2. Taking off while Core Overcharged passes 15s spaceOverclockSec to swap handler
      gsm.beginTransition('SPACE', '星核超频点火', undefined, false, SPACE_OVERCLOCK_SECONDS);
      gsm.update(0.5, false);
      gsm.update(0.5, false);
      assert.equal(gsm.mode, 'SPACE');
      assert.equal(swaps.at(-1).spaceOverclockSec, 15);
      assert.equal(swaps.at(-1).whiteHole, false);

      // 3. Hollow backSingularityZone specifies +20s spaceOverclockSec and white-hole launch
      const hollowMeta = HOLLOW_DEF.createMeta();
      const bsz = hollowMeta.backSingularityZone;
      assert.equal(bsz.spaceOverclockSec, 20);
      assert.equal(bsz.requiresDoorId, 'hollow_core_seal_door');

      gsm.mode = 'PLANET';
      gsm.beginTransition('SPACE', '背面奇点弹射', undefined, true, bsz.spaceOverclockSec);
      gsm.update(0.5, false);
      gsm.update(0.5, false);
      assert.equal(gsm.mode, 'SPACE');
      assert.equal(swaps.at(-1).whiteHole, true);
      assert.equal(swaps.at(-1).spaceOverclockSec, 20);

      // 4. SpaceShip overclock produces exact +35% thrust acceleration
      const solar = new SolarSystem();
      const makeShip = (overclockSec) => {
        const s = new SpaceShip();
        s.x = 400;
        s.y = 0;
        s.vx = 0;
        s.vy = 0;
        if (overclockSec > 0) s.activateOverclock(overclockSec);
        return s;
      };
      const baseShip = makeShip(0);
      const ocShip = makeShip(SPACE_OVERCLOCK_SECONDS);
      assert.equal(ocShip.isOverclocked, true);
      assert.equal(ocShip.overclockTimer, 15);

      const dt = 1 / 60;
      const thrustInput = { thrustX: 1, thrustY: 0, brakeHeld: false, matchVelocityPressed: false };
      baseShip.update(dt, thrustInput, solar, 0, null, 0);
      ocShip.update(dt, thrustInput, solar, 0, null, 0);

      // At (400, 0) sun gravity acts identically along -x on both ships; thrust acts along +x.
      // Compare against a coasting ship at the exact same position to isolate pure thrust dvx!
      const coastShip = makeShip(0);
      coastShip.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
      const baseThrustDv = baseShip.vx - coastShip.vx;
      const ocThrustDv = ocShip.vx - coastShip.vx;
      assert.ok(
        Math.abs(ocThrustDv / baseThrustDv - 1.35) < 1e-5,
        `Expected 1.35x SpaceShip overclock thrust, got ${ocThrustDv / baseThrustDv}`
      );
      assert.ok(Math.abs(ocShip.overclockTimer - (15 - dt)) < 1e-9);
    } finally {
      mock.restore();
    }
  });

  test('All 4 CoreSealDoors resist sensors/non-overcharged access, unseal with Core Overcharge, and persist unlock state in ShipLog', () => {
    const {
      CellularGrid,
      Material,
      ShipLog,
      GameStateMachine,
      PlanetWorld,
      HOMEWORLD_DEF,
      HOURGLASS_DEF,
      COMET_DEF,
      HOLLOW_DEF,
      evaluateMechanisms,
      applyDoorToGrid,
      syncAllDoorsToGrid,
    } = src;

    const defs = [
      { def: HOMEWORLD_DEF, doorId: 'hw_core_seal_door' },
      { def: HOURGLASS_DEF, doorId: 'hg_core_seal_door' },
      { def: COMET_DEF, doorId: 'comet_core_seal_door' },
      { def: HOLLOW_DEF, doorId: 'hollow_core_seal_door' },
    ];

    for (const { def, doorId } of defs) {
      const grid = new CellularGrid(def.width, def.height);
      const meta = def.createMeta();
      syncAllDoorsToGrid(grid, meta.doors);

      const sealDoor = meta.doors.find((d) => d.id === doorId);
      assert.ok(sealDoor, `${def.id} missing ${doorId}`);
      assert.equal(sealDoor.requiresCoreOvercharge, true);
      assert.equal(sealDoor.manualOnly, true);
      assert.equal(sealDoor.open, false);

      // Must be solid ANCIENT_GATE initially and completely immune to evaluateMechanisms()
      assert.equal(grid.get(sealDoor.x, sealDoor.y), Material.ANCIENT_GATE);
      evaluateMechanisms(grid, meta.sensors, meta.doors, false);
      assert.equal(sealDoor.open, false, `${doorId} must remain closed after mechanism evaluation`);
      assert.equal(grid.get(sealDoor.x, sealDoor.y), Material.ANCIENT_GATE);

      // Verify real PlanetWorld.prototype.findNearestClosedCoreSealDoor proximity envelope (<= 28px)
      const worldLike = { meta, grid };
      const findNearest = PlanetWorld.prototype.findNearestClosedCoreSealDoor.bind(worldLike);
      const midY = sealDoor.y + sealDoor.h * 0.5;
      assert.equal(findNearest(sealDoor.x - 28, midY, 28)?.id, doorId, `${doorId} detected at dist=28`);
      assert.equal(findNearest(sealDoor.x - 29, midY, 28), null, `${doorId} not detected at dist=29`);

      // Breaking the seal with Core Overcharge clears ANCIENT_GATE -> EMPTY and removes it from closed queries
      sealDoor.open = true;
      applyDoorToGrid(grid, sealDoor);
      for (let y = sealDoor.y; y < sealDoor.y + sealDoor.h; y++) {
        for (let x = sealDoor.x; x < sealDoor.x + sealDoor.w; x++) {
          assert.equal(grid.get(x, y), Material.EMPTY, `${doorId} cell (${x},${y}) must clear on unseal`);
        }
      }
      assert.equal(findNearest(sealDoor.x, midY, 28), null, `Open ${doorId} must not match closed query`);
    }

    // Verify ShipLog cross-loop persistence for Hollow Backside Launcher & main.ts auto-reopen wiring
    const mock = installMockLocalStorage();
    try {
      const log1 = new ShipLog();
      assert.equal(log1.hollowBackLauncherUnlocked, false);
      assert.equal(log1.markHollowBackLauncherUnlocked(), true);
      assert.equal(log1.markHollowBackLauncherUnlocked(), false); // idempotent
      assert.equal(log1.hollowBackLauncherUnlocked, true);

      // Survives time-loop supernova reset
      const gsm = new GameStateMachine(log1, () => {}, () => {});
      gsm.triggerSupernova('test reset');
      gsm.completeLoopReset();
      assert.equal(log1.loopCount, 2);
      assert.equal(log1.hollowBackLauncherUnlocked, true);

      // Survives full JSON reload into a new ShipLog instance
      const log2 = new ShipLog();
      assert.equal(log2.hollowBackLauncherUnlocked, true);
      assert.equal(log2.loopCount, 2);

      // Verify main.ts automatically re-opens hollow_core_seal_door on landing when flag is set
      assert.match(
        mainSrc,
        /if\s*\((?:this\.)?log\.hollowBackLauncherUnlocked\)\s*\{\s*(?:this\.)?planet\.openDoorById\('hollow_core_seal_door'\)/
      );
    } finally {
      mock.restore();
    }
  });
});

// ============================================================================
// 4. 3 Permanent Cross-Loop Upgrades & v0.7 Acceleration Anti-Regression
// ============================================================================
describe('v0.7 [4] 3 permanent upgrades persistence/math & v0.7 snappy acceleration anti-regression', () => {
  test('ShipLog v6 -> v7 migration & cross-loop persistence of thruster_booster, thermal_coil, resonant_nozzle', () => {
    const {
      ShipLog,
      GameStateMachine,
      UPGRADE_BIT_THRUSTER,
      UPGRADE_BIT_THERMAL,
      UPGRADE_BIT_NOZZLE,
    } = src;

    const legacyV6 = JSON.stringify({
      version: 6,
      discovered: ['campfire_wake', 'launch_code', 'hw_core_log'],
      hasLinkedStatue: true,
      shipUnlocked: true,
      loopCount: 4,
    });

    const mock = installMockLocalStorage({ eldorado_ship_log_v1: legacyV6 });
    try {
      const log = new ShipLog();
      assert.equal(log.loopCount, 4);
      assert.equal(log.hasLinkedStatue, true);
      assert.equal(log.shipUnlocked, true);
      assert.equal(log.has('hw_core_log'), true);
      assert.equal(log.hasAnyCoreLog, true);
      assert.equal(log.upgradeBitmask, 0);
      assert.equal(log.upgradeCount, 0);

      // Migrated save bumped to version 7
      const persistedAfterMigrate = JSON.parse(mock.store.get('eldorado_ship_log_v1'));
      assert.equal(persistedAfterMigrate.version, 7);

      // Unlock all 3 upgrades and verify exact bitmask progression
      assert.equal(log.unlockUpgrade('thruster_booster'), true);
      assert.equal(log.unlockUpgrade('thruster_booster'), false);
      assert.equal(log.upgradeBitmask, UPGRADE_BIT_THRUSTER);

      assert.equal(log.unlockUpgrade('thermal_coil'), true);
      assert.equal(log.upgradeBitmask, UPGRADE_BIT_THRUSTER | UPGRADE_BIT_THERMAL);

      assert.equal(log.unlockUpgrade('resonant_nozzle'), true);
      assert.equal(log.upgradeBitmask, UPGRADE_BIT_THRUSTER | UPGRADE_BIT_THERMAL | UPGRADE_BIT_NOZZLE);
      assert.equal(log.upgradeBitmask, 7);
      assert.equal(log.upgradeCount, 3);
      assert.equal(log.hasAllUpgrades, true);

      // Survives GameStateMachine loop reset (unlike LoopInventory relics which clear!)
      const gsm = new GameStateMachine(log, () => {}, () => {});
      gsm.inventory.add('memory_core');
      gsm.triggerManualReset();
      gsm.completeLoopReset();
      assert.equal(gsm.inventory.count, 0, 'LoopInventory resets on new loop');
      assert.equal(log.loopCount, 5);
      assert.equal(log.hasAllUpgrades, true, 'Permanent upgrades persist across loop reset');

      // Survives fresh ShipLog deserialization
      const reloaded = new ShipLog();
      assert.equal(reloaded.hasUpgrade('thruster_booster'), true);
      assert.equal(reloaded.hasUpgrade('thermal_coil'), true);
      assert.equal(reloaded.hasUpgrade('resonant_nozzle'), true);
      assert.equal(reloaded.upgradeBitmask, 7);

      // hardResetAll clears permanent upgrades cleanly
      gsm.hardResetAll();
      assert.equal(log.upgradeBitmask, 0);
      assert.equal(log.upgradeCount, 0);
      assert.equal(log.hollowBackLauncherUnlocked, false);
    } finally {
      mock.restore();
    }
  });

  test('thruster_booster applies exact +35% accel, +18% walk speed, +28% jet lift, +30% ship thrust & +35% velocity match', () => {
    const { Astronaut, SpaceShip, SolarSystem, UPGRADE_BIT_THRUSTER } = src;
    const grid = makeFlatTestGrid();
    const dt = 1 / 60;
    const baseEnv = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
    };
    const upEnv = { ...baseEnv, upgradeMask: UPGRADE_BIT_THRUSTER };

    // 1. Ground accel (+35%) & max speed (+18%)
    const aBase = new Astronaut(80, 70);
    aBase.grounded = true;
    const aUp = new Astronaut(80, 70);
    aUp.grounded = true;
    const runRight = { ...IDLE_INPUT, moveX: 1 };

    aBase.update(dt, grid, runRight, baseEnv);
    aUp.update(dt, grid, runRight, upEnv);
    assert.ok(Math.abs(aUp.vx / aBase.vx - 1.35) < 1e-6, `Expected 1.35x ground accel, got ${aUp.vx / aBase.vx}`);

    for (let i = 0; i < 6; i++) {
      aBase.update(dt, grid, runRight, baseEnv);
      aUp.update(dt, grid, runRight, upEnv);
    }
    assert.ok(Math.abs(aBase.vx - 52) < 1e-6);
    assert.ok(Math.abs(aUp.vx - 52 * 1.18) < 1e-6, `Expected 1.18x max walk speed, got ${aUp.vx}`);

    // 2. Jetpack net lift (+28%)
    const jBase = new Astronaut(80, 40);
    jBase.grounded = false;
    const jUp = new Astronaut(80, 40);
    jUp.grounded = false;
    jBase.update(dt, grid, { ...IDLE_INPUT, jetpackHeld: true }, baseEnv);
    jUp.update(dt, grid, { ...IDLE_INPUT, jetpackHeld: true }, upEnv);
    assert.ok(Math.abs(jUp.vy / jBase.vy - 1.28) < 1e-6, `Expected 1.28x jetpack lift, got ${jUp.vy / jBase.vy}`);

    // 3. SpaceShip main thrust (+30%) & velocity match (+35%)
    const solar = new SolarSystem();
    const makeShip = (vx = 0) => {
      const s = new SpaceShip();
      s.x = 420;
      s.y = 0;
      s.vx = vx;
      s.vy = 0;
      return s;
    };
    const sCoast = makeShip(0);
    const sBase = makeShip(0);
    const sUp = makeShip(0);
    sCoast.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    sBase.update(dt, { thrustX: 1, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    sUp.update(dt, { thrustX: 1, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, UPGRADE_BIT_THRUSTER);
    const ratioThrust = (sUp.vx - sCoast.vx) / (sBase.vx - sCoast.vx);
    assert.ok(Math.abs(ratioThrust - 1.3) < 1e-5, `Expected 1.30x ship thrust, got ${ratioThrust}`);

    // Velocity match convergence (+35%)
    const mCoast = makeShip(60);
    const mBase = makeShip(60);
    const mUp = makeShip(60);
    mCoast.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    mBase.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: true, matchVelocityPressed: false }, solar, 0, null, 0);
    mUp.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: true, matchVelocityPressed: false }, solar, 0, null, UPGRADE_BIT_THRUSTER);
    const baseDecel = mCoast.vx - mBase.vx;
    const upDecel = mCoast.vx - mUp.vx;
    assert.ok(Math.abs(upDecel / baseDecel - 1.35) < 1e-5, `Expected 1.35x velocity match decel, got ${upDecel / baseDecel}`);
  });

  test('thermal_coil applies touchdown +18 kick, +85% fuel recharge, airborne heat-source recharge & -25% O2 drain', () => {
    const { Astronaut, SpaceShip, SolarSystem, Material, UPGRADE_BIT_THERMAL } = src;
    const grid = makeFlatTestGrid();
    const dt = 1 / 60;
    const vacEnv = {
      hasPlanetAtmo: false,
      hasSurfaceAtmo: false,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
    };
    const thEnv = { ...vacEnv, upgradeMask: UPGRADE_BIT_THERMAL };

    // 1. Touchdown frame (+18 instant kick + 1.85x recharge) & -25% vacuum O2 drain
    const aBase = new Astronaut(80, 69.5);
    aBase.grounded = false;
    aBase.vy = 40;
    aBase.fuel = 20;
    aBase.oxygen = 100;

    const aTh = new Astronaut(80, 69.5);
    aTh.grounded = false;
    aTh.vy = 40;
    aTh.fuel = 20;
    aTh.oxygen = 100;

    aBase.update(dt, grid, IDLE_INPUT, vacEnv);
    aTh.update(dt, grid, IDLE_INPUT, thEnv);
    assert.equal(aBase.grounded, true);
    assert.equal(aTh.grounded, true);
    assert.ok(Math.abs(aBase.fuel - (20 + 56 * dt)) < 1e-6);
    assert.ok(Math.abs(aTh.fuel - (20 + 18 + 56 * 1.85 * dt)) < 1e-6, `Expected +18 kick + 1.85x recharge, got ${aTh.fuel}`);

    // Steady grounded recharge (+85%)
    aBase.fuel = 20;
    aTh.fuel = 20;
    aBase.update(dt, grid, IDLE_INPUT, vacEnv);
    aTh.update(dt, grid, IDLE_INPUT, thEnv);
    assert.ok(Math.abs((aTh.fuel - 20) / (aBase.fuel - 20) - 1.85) < 1e-6);

    // Planet O2 drain (-25%)
    const baseO2Drain = 100 - aBase.oxygen;
    const thO2Drain = 100 - aTh.oxygen;
    assert.ok(Math.abs(thO2Drain / baseO2Drain - 0.75) < 1e-6, `Expected 0.75x O2 drain, got ${thO2Drain / baseO2Drain}`);

    // 2. Airborne recharge near LAVA heat source (realistic 4px-deep pool below astronaut)
    for (let y = 53; y <= 56; y++) {
      for (let x = 74; x <= 86; x++) grid.set(x, y, Material.LAVA);
    }
    const airBase = new Astronaut(80, 42);
    airBase.grounded = false;
    airBase.fuel = 30;
    const airTh = new Astronaut(80, 42);
    airTh.grounded = false;
    airTh.fuel = 30;
    airBase.update(dt, grid, IDLE_INPUT, vacEnv);
    airTh.update(dt, grid, IDLE_INPUT, thEnv);
    assert.equal(airBase.inThermalCharge, false);
    assert.equal(airBase.fuel, 30);
    assert.equal(airTh.inThermalCharge, true);
    assert.ok(airTh.fuel > 30 + 1.5, `Expected airborne thermal fuel recharge, got ${airTh.fuel}`);

    // 3. SpaceShip cabin O2 drain (-25%)
    const solar = new SolarSystem();
    const sBase = new SpaceShip();
    const sTh = new SpaceShip();
    sBase.x = sTh.x = 400;
    sBase.y = sTh.y = 0;
    sBase.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    sTh.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, UPGRADE_BIT_THERMAL);
    assert.ok(Math.abs((100 - sTh.oxygen) / (100 - sBase.oxygen) - 0.75) < 1e-6);
  });

  test('resonant_nozzle applies 1200 sand cap, 60px range, +60% vacuum, +50% spray & 2.0x THIN_ICE melt rate', () => {
    const { SamplingGun, CellularGrid, Material } = src;

    const baseGun = new SamplingGun();
    const upGun = new SamplingGun();
    upGun.setResonantNozzle(true);

    assert.equal(baseGun.maxSand, 800);
    assert.equal(upGun.maxSand, 1200);
    assert.equal(baseGun.effectiveRange, 48);
    assert.equal(upGun.effectiveRange, 60);

    // 1. Vacuum rate (+60%: 10 vs 16 grains/frame)
    const makeSandWall = () => {
      const g = new CellularGrid(120, 60);
      for (let y = 20; y <= 40; y++) {
        for (let x = 25; x <= 45; x++) g.set(x, y, Material.SAND);
      }
      return g;
    };
    const evBaseVac = baseGun.update(1 / 60, makeSandWall(), 20, 30, 0, true, 'vacuum', 1.0);
    const evUpVac = upGun.update(1 / 60, makeSandWall(), 20, 30, 0, true, 'vacuum', 1.0);
    assert.equal(evBaseVac.vacuumed, 10);
    assert.equal(evUpVac.vacuumed, 16);

    // 2. Spray rate (+50%: 115 vs 172.5 grains/sec over 1.0s)
    const emptyGrid = new CellularGrid(120, 60);
    baseGun.sandStored = 500;
    upGun.sandStored = 500;
    let baseSprayed = 0;
    let upSprayed = 0;
    for (let i = 0; i < 60; i++) {
      baseSprayed += baseGun.update(1 / 60, emptyGrid, 20, 30, 0, true, 'spray', 1.0).sprayed;
      upSprayed += upGun.update(1 / 60, emptyGrid, 20, 30, 0, true, 'spray', 1.0).sprayed;
    }
    assert.ok(baseSprayed >= 114 && baseSprayed <= 116, `Expected ~115 base sprayed/sec, got ${baseSprayed}`);
    assert.ok(upSprayed >= 171 && upSprayed <= 174, `Expected ~172.5 upgraded sprayed/sec, got ${upSprayed}`);
    assert.ok(Math.abs(upSprayed / baseSprayed - 1.5) < 0.03);

    // 3. THIN_ICE melt speed (2.0x heat per hit: single cone hit adds 14 vs 28 heat, melting in half the frames)
    const gIceBase = new CellularGrid(120, 60);
    const gIceUp = new CellularGrid(120, 60);
    // Place THIN_ICE on outer edge of cone (30, 32) so 1 ray sample touches it per frame -> clean 14 vs 28 heat
    gIceBase.set(30, 32, Material.THIN_ICE);
    gIceUp.set(30, 32, Material.THIN_ICE);
    baseGun.update(1 / 60, gIceBase, 20, 30, 0, true, 'vacuum', 1.0);
    upGun.update(1 / 60, gIceUp, 20, 30, 0, true, 'vacuum', 1.0);
    const baseHeat = gIceBase.life[gIceBase.index(30, 32)];
    const upHeat = gIceUp.life[gIceUp.index(30, 32)];
    assert.ok(baseHeat > 0, 'Base gun heats THIN_ICE');
    assert.equal(upHeat, baseHeat * 2, `Resonant Nozzle must heat THIN_ICE at exact 2.0x rate (${upHeat} vs ${baseHeat})`);

    // Full melt frame comparison on centerline cell (30, 30)
    gIceBase.set(30, 30, Material.THIN_ICE);
    gIceUp.set(30, 30, Material.THIN_ICE);
    let baseFrames = 0;
    let upFrames = 0;
    while (gIceBase.get(30, 30) === Material.THIN_ICE && baseFrames < 20) {
      baseGun.update(1 / 60, gIceBase, 20, 30, 0, true, 'vacuum', 1.0);
      baseFrames++;
    }
    while (gIceUp.get(30, 30) === Material.THIN_ICE && upFrames < 20) {
      upGun.update(1 / 60, gIceUp, 20, 30, 0, true, 'vacuum', 1.0);
      upFrames++;
    }
    assert.equal(baseFrames, 2, 'Base gun melts centerline THIN_ICE in 2 frames');
    assert.equal(upFrames, 1, 'Resonant Nozzle melts centerline THIN_ICE in 1 frame (2.0x)');
  });

  test('v0.7 snappy ground, jetpack & spaceship acceleration parameters do not regress to pre-v0.7 sluggish values', () => {
    const { Astronaut, SpaceShip, SolarSystem } = src;
    const grid = makeFlatTestGrid(160, 120, 90);
    const dt = 1 / 60;
    const env1G = {
      hasPlanetAtmo: true,
      hasSurfaceAtmo: true,
      nearOxygenVent: false,
      nearFuelSource: false,
      gravityScale: 1.0,
      upgradeMask: 0,
    };

    // 1. Ground takeoff hits full 52 px/s within 3 frames (v0.7 accel 1180 vs sluggish v0.6 420 which took 8 frames)
    const astro = new Astronaut(80, 90);
    astro.grounded = true;
    for (let f = 0; f < 3; f++) {
      astro.update(dt, grid, { ...IDLE_INPUT, moveX: 1 }, env1G);
    }
    assert.equal(astro.vx, 52, 'Ground takeoff must reach max walk speed within 3 frames');

    // 2. Decisive turnaround (accel 1680) & stop friction (1150 -> stops in <= 3 frames, vs old 460 taking 7 frames)
    astro.update(dt, grid, { ...IDLE_INPUT, moveX: -1 }, env1G);
    assert.ok(astro.vx <= 25, `Turnaround must brake decisively in 1 frame (got vx=${astro.vx.toFixed(2)})`);

    astro.vx = 52;
    for (let f = 0; f < 3; f++) {
      astro.update(dt, grid, IDLE_INPUT, env1G);
    }
    assert.equal(astro.vx, 0, 'Ground friction must halt astronaut within 3 frames');

    // 3. Snappy jetpack fall-braking (vy=+80 reverses to upward <= 8 frames; old gravity+64 took >70 frames!)
    const fallAstro = new Astronaut(80, 40);
    fallAstro.grounded = false;
    fallAstro.vy = 80;
    fallAstro.fuel = 100;
    let framesToBrake = 0;
    while (fallAstro.vy > 0 && framesToBrake < 20) {
      fallAstro.update(dt, grid, { ...IDLE_INPUT, jetpackHeld: true }, env1G);
      framesToBrake++;
    }
    assert.ok(framesToBrake <= 8, `Jetpack fall-braking regressed: took ${framesToBrake} frames`);

    // 4. 1.38G full-tank jetpack climb stays strictly inside anti-cheese envelope (>16px stairs, <46px cliff)
    const hgAstro = new Astronaut(80, 90);
    hgAstro.grounded = true;
    hgAstro.fuel = 100;
    let minY = 90;
    for (let f = 0; f < 120; f++) {
      hgAstro.update(
        dt,
        grid,
        { ...IDLE_INPUT, jetpackHeld: hgAstro.fuel > 0.5 },
        { ...env1G, gravityScale: 1.38 }
      );
      if (hgAstro.y < minY) minY = hgAstro.y;
    }
    const climb138 = 90 - minY;
    assert.ok(
      climb138 > 16 && climb138 < 44,
      `1.38G pure jetpack climb ${climb138.toFixed(1)}px outside safe (16, 44) anti-cheese envelope`
    );

    // 5. SpaceShip snappy launch boost (+34 px/s vs old 26), startup thrust (>= 168 vs old 96), and velocity match (>= 310 vs old 165)
    const solar = new SolarSystem();
    const hw = solar.getHomeworld();
    const ship = new SpaceShip();
    ship.launchFrom(hw);
    const relLaunchSpeed = Math.hypot(ship.vx - hw.vx, ship.vy - hw.vy);
    assert.ok(relLaunchSpeed >= 33.9, `SpaceShip launch boost regressed: ${relLaunchSpeed.toFixed(2)} < 34`);

    const coast = new SpaceShip();
    const thrust = new SpaceShip();
    coast.x = thrust.x = 400;
    coast.y = thrust.y = 0;
    coast.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    thrust.update(dt, { thrustX: 1, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    const effAccel = (thrust.vx - coast.vx) / dt;
    assert.ok(effAccel >= 168, `SpaceShip base thrust accel regressed: ${effAccel.toFixed(1)} < 168`);

    const brakeCoast = new SpaceShip();
    const brakeShip = new SpaceShip();
    brakeCoast.x = brakeShip.x = 400;
    brakeCoast.vx = brakeShip.vx = 80;
    brakeCoast.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: false, matchVelocityPressed: false }, solar, 0, null, 0);
    brakeShip.update(dt, { thrustX: 0, thrustY: 0, brakeHeld: true, matchVelocityPressed: false }, solar, 0, null, 0);
    const effMatchDecel = (brakeCoast.vx - brakeShip.vx) / dt;
    assert.ok(effMatchDecel >= 450, `SpaceShip velocity match decel regressed: ${effMatchDecel.toFixed(1)} < 450`);
  });
});
