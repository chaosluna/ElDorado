import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawHollowStele, drawRadialGlow, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
import {
  GridDoor,
  OxygenVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetInteractable,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

export const COMET_W = 560;
export const COMET_H = 240;

export const COMET_THEME: PlanetRenderTheme = {
  skyTopRGB: [6, 12, 28],
  skyBotRGB: [18, 42, 74],
  skyDangerTopDeltaRGB: [62, 12, -10],
  skyDangerBotDeltaRGB: [108, 22, -24],
  caveWallRGB: [16, 28, 46],
  bedrockBackdropRGB: [14, 22, 38],
  horizonY: 98,
  starsMaxY: 94,
  starTintRGB: [-10, 15, 32],
};

function computeCometSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const theta = (x / w) * Math.PI * 2;
    let y = 96 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 1.5;
    if (x >= 46 && x <= 296) {
      y = lerpZone(x, 46, 296, 14, y, 96); // Landing pad, observatory & North Fissure plateau
    } else if (x >= 488 && x <= 540) {
      y = lerpZone(x, 488, 540, 10, y, 96); // East sanctuary return terrace
    }
    sy[x] = Math.round(y);
  }
  return sy;
}

function createCometMeta(): PlanetInstanceMeta {
  const oxygenVents: OxygenVent[] = [
    {
      id: 'vent_comet_surface',
      x: 184,
      y: 96,
      radius: 24,
      label: '古代补氧晶簇 · 冰原裂隙口',
      canDoze: true,
    },
    {
      id: 'vent_comet_mid',
      x: 230,
      y: 166,
      radius: 26,
      label: '古代补氧晶簇 · 中层冰道',
      canDoze: true,
    },
    {
      id: 'vent_comet_sanctuary',
      x: 394,
      y: 104,
      radius: 26,
      label: '古代补氧晶簇 · 寒核圣殿',
      canDoze: true,
    },
    {
      id: 'vent_comet_secret',
      x: 90,
      y: 204,
      radius: 24,
      label: '古代补氧晶簇 · 水汽密室',
      canDoze: true,
    },
    {
      id: 'vent_comet_prism',
      x: 292,
      y: 133,
      radius: 22,
      label: '古代补氧晶簇 · 寒棱光室',
      canDoze: true,
    },
  ];

  const sensors: PixelSensorRegion[] = [
    {
      id: 'comet_hydro_sensor',
      x: 151,
      y: 205,
      w: 27,
      h: 7,
      targetMaterials: [Material.WATER],
      threshold: 85,
      releaseThreshold: 60,
      latch: true,
      label: '寒核水感皿',
      conduitPoints: [
        { x: 151, y: 206 },
        { x: 102, y: 206 },
        { x: 102, y: 204 },
      ],
      gaugeX: 181,
      gaugeY: 204,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'comet_steam_sensor',
      x: 114,
      y: 177,
      w: 29,
      h: 18,
      targetMaterials: [Material.STEAM],
      threshold: 18,
      releaseThreshold: 10,
      holdSeconds: 4.5,
      latch: false,
      label: '寒核汽压皿',
      conduitPoints: [
        { x: 114, y: 186 },
        { x: 102, y: 186 },
        { x: 102, y: 176 },
      ],
      gaugeX: 108,
      gaugeY: 198,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
      holdTimer: 0,
    },
    {
      id: 'comet_light_sensor',
      x: 332,
      y: 142,
      w: 10,
      h: 10,
      targetMaterials: [],
      sensorKind: 'light',
      threshold: 100,
      releaseThreshold: 35,
      chargeSeconds: 0.5,
      dischargeSeconds: 0.7,
      latch: false,
      label: '寒棱光敏晶皿',
      conduitPoints: [
        { x: 337, y: 142 },
        { x: 337, y: 134 },
        { x: 274, y: 134 },
        { x: 274, y: 132 },
      ],
      gaugeX: 327,
      gaugeY: 154,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
  ];

  const doors: GridDoor[] = [
    {
      id: 'comet_sanctuary_exit',
      x: 482,
      y: 80,
      w: 4,
      h: 24,
      sensorIds: [],
      logic: 'AND',
      initialOpen: false,
      manualOnly: true,
      open: false,
    },
    {
      id: 'comet_hydro_steam_gate',
      x: 100,
      y: 176,
      w: 4,
      h: 28,
      sensorIds: ['comet_hydro_sensor', 'comet_steam_sensor'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
    {
      id: 'comet_light_gate',
      x: 272,
      y: 113,
      w: 4,
      h: 20,
      sensorIds: ['comet_light_sensor'],
      logic: 'AND',
      initialOpen: false,
      open: false,
    },
  ];

  const interactables: PlanetInteractable[] = [
    {
      id: 'ship',
      kind: 'ship',
      x: 82,
      y: 96,
      radius: 30,
      title: '黄金乡号飞船',
    },
    {
      id: 'comet_obs_stele',
      kind: 'comet_obs_stele',
      x: 144,
      y: 96,
      radius: 24,
      title: '冰壳观测台终端',
    },
    {
      id: 'comet_freq_stele',
      kind: 'comet_freq_stele',
      x: 418,
      y: 104,
      radius: 24,
      title: '霜轨频率碑（✦-82）',
    },
    {
      id: 'echo_core_console',
      kind: 'echo_core_console',
      x: 452,
      y: 104,
      radius: 26,
      title: '恒星回响调谐核心',
    },
    {
      id: 'comet_hollow_archive',
      kind: 'comet_hollow_archive',
      x: 72,
      y: 204,
      radius: 24,
      title: '寒核密室 · 碎空潮汐档案碑',
    },
    {
      id: 'comet_light_stele',
      kind: 'comet_light_stele',
      x: 316,
      y: 133,
      radius: 22,
      title: '寒棱光室 · 漂流星光刻铭',
    },
  ];

  return {
    planetId: 'comet',
    width: COMET_W,
    height: COMET_H,
    spawnX: 64,
    spawnY: 96,
    shipX: 82,
    shipY: 96,
    oxygenVents,
    interactables,
    sensors,
    doors,
    extras: {
      lastElapsedSec: 0,
      fissureMelted: false,
      sanctuaryUnlocked: false,
    },
  };
}

/**
 * Builds Ice Comet ("冰彗星 · 寒核裂隙", 560 x 240) at t = 0s (aphelion, frozen sealed).
 * Strictly obeys geometry redlines: horizontal headroom >= 20px, vertical shafts >= 18px, sloped >= 24px.
 */
export function buildComet(grid: CellularGrid): PlanetInstanceMeta {
  grid.clear();
  const w = grid.width;
  const h = grid.height;
  const surfaceY = computeCometSurfaceY(w);

  // 1. Base icy-slate comet body (BEDROCK crust so skeleton is indestructible & cool dark indigo)
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) {
      grid.set(x, y, Material.BEDROCK);
    }
  }

  // Decorative frost crust patches on outer plains (non-blocking)
  for (let x = 4; x < 42; x++) {
    const sy = surfaceY[x];
    if ((x & 3) !== 0) {
      grid.set(x, sy - 1, Material.THIN_ICE);
    }
  }
  for (let x = 516; x < 556; x++) {
    const sy = surfaceY[x];
    if ((x & 3) !== 0) {
      grid.set(x, sy - 1, Material.THIN_ICE);
    }
  }

  // 2. Surface Landing Pad & Ancient Observatory Terrace (x = 54..192, y = 96)
  fillRect(grid, 54, 96, 140, 6, Material.RUIN_STONE);
  fillRect(grid, 62, 95, 44, 1, Material.WOOD);
  // Subtle observatory shelter arch behind terminal (x = 132..156, headroom 24px)
  fillRect(grid, 130, 72, 28, 3, Material.RUIN_STONE);
  fillRect(grid, 130, 75, 3, 21, Material.RUIN_STONE);
  fillRect(grid, 155, 75, 3, 21, Material.RUIN_STONE);
  fillRect(grid, 133, 75, 22, 21, Material.EMPTY);

  // 3. Indestructible Ancient Core Skeleton wrapping Mid Chamber, Core Lava Sea, Steam Chimney & Sanctuary
  fillRect(grid, 192, 96, 200, 130, Material.RUIN_STONE);

  // 4. Mid-Level Ice Channel & Meltwater Reservoir (x = 198..345, y = 136..177)
  // Open cavern headroom: y = 136..171 (36px tall!)
  fillRect(grid, 198, 136, 148, 36, Material.EMPTY);
  // West Safe Terrace & O2 Crystal platform (x = 198..243, floor y = 166 -> 30px headroom)
  fillRect(grid, 198, 166, 46, 12, Material.RUIN_STONE);
  // Containment curb separating West Terrace (y=166) from Meltwater Reservoir (x=249..345, floor y=172)
  // Smooth 3px step up on west side so player walks effortlessly over curb without jumping!
  fillRect(grid, 244, 160, 5, 18, Material.RUIN_STONE);
  fillRect(grid, 240, 163, 4, 3, Material.RUIN_STONE);

  // Reservoir floor (y = 172..177, 6px thick RUIN_STONE with TWO THIN_ICE floodgate plugs!)
  fillRect(grid, 249, 172, 97, 6, Material.RUIN_STONE);
  // Central dry stone pier bridge floating 11px above basin floor (y = 157..160) so water & floating beacons glide freely underneath!
  // Headroom above pier: 157 - 136 = 21px (>= 20px redline!)
  fillRect(grid, 290, 157, 18, 4, Material.RUIN_STONE);
  // Step-stone lips on reservoir walls for easy traversal (<=4px rise per step -> effortless walk-out!)
  fillRect(grid, 249, 163, 4, 3, Material.RUIN_STONE);
  fillRect(grid, 253, 167, 4, 5, Material.RUIN_STONE);
  fillRect(grid, 341, 163, 5, 3, Material.RUIN_STONE);

  // Two Player-Meltable THIN_ICE Floodgate Grates in reservoir floor (y = 172..177)
  // Each floodgate has 5px-wide THIN_ICE slits separated by 2px ancient stone grate bars:
  // meltwater pours rapidly through once melted, while the 7px-wide astronaut can never accidentally float back up through the drain!
  // West Floodgate (x = 264..284 -> three 5px THIN_ICE slits)
  fillRect(grid, 264, 172, 5, 6, Material.THIN_ICE);
  fillRect(grid, 271, 172, 5, 6, Material.THIN_ICE);
  fillRect(grid, 278, 172, 5, 6, Material.THIN_ICE);
  // East Floodgate (x = 313..339 -> four 5px THIN_ICE slits directly feeding the east lava & Steam Chimney!)
  fillRect(grid, 313, 172, 5, 6, Material.THIN_ICE);
  fillRect(grid, 320, 172, 5, 6, Material.THIN_ICE);
  fillRect(grid, 327, 172, 5, 6, Material.THIN_ICE);
  fillRect(grid, 334, 172, 5, 6, Material.THIN_ICE);

  // 5. North Fissure Shaft (x = 244..271, width = 28px >= 18px!)
  // Carve straight shaft from surface (y=90) down into Mid-Level Reservoir (y=136)
  fillRect(grid, 244, 90, 28, 47, Material.EMPTY);
  // Protective funnel collar stones flanking the North Fissure mouth
  fillRect(grid, 232, 92, 12, 6, Material.RUIN_STONE);
  fillRect(grid, 272, 92, 12, 6, Material.RUIN_STONE);
  // Climb-out footholds along the west wall (6px wide, leaving 22px clear vertical shaft >= 18px!)
  fillRect(grid, 244, 122, 6, 3, Material.RUIN_STONE);
  fillRect(grid, 244, 138, 6, 3, Material.RUIN_STONE);

  // Eternal Thick-Ice Plug sealing North Fissure completely at aphelion (y = 96..117, 22px thick)
  fillRect(grid, 244, 96, 28, 22, Material.THICK_ICE);
  // Upper Glacial Cap of THICK_ICE nestled in the fissure funnel (y = 88..95) — melts into abundant floodwater!
  for (let y = 88; y <= 95; y++) {
    const pad = Math.floor((95 - y) * 1.4);
    const x0 = 236 + pad;
    const x1 = 279 - pad;
    for (let x = x0; x <= x1; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.THICK_ICE);
      }
    }
  }

  // 6. West Descent Stairway (Mid Terrace x=198..228, y=166 -> Core West Safe Ledge y=204)
  // Clear 27px-wide shaft (x = 198..224) with gentle climbable terraces!
  fillRect(grid, 198, 166, 28, 38, Material.EMPTY);
  fillRect(grid, 198, 180, 9, 3, Material.RUIN_STONE);
  fillRect(grid, 212, 192, 10, 3, Material.RUIN_STONE);

  // 7. Bottom Core Cavern & Molten Lava Sea (x = 198..381, y = 178..221)
  // Clear main cavern (y = 178..204, 26px+ headroom, ceiling flush at y=178 right into Steam Chimney!)
  fillRect(grid, 198, 178, 184, 27, Material.EMPTY);

  // Core West Safe Ledge (x = 198..258, y = 204..225)
  fillRect(grid, 198, 204, 61, 22, Material.RUIN_STONE);
  // Core Lava Sea Basin (x = 259..381, 123px wide, y = 205..221 -> 17px deep molten LAVA!)
  fillRect(grid, 259, 205, 123, 17, Material.LAVA);
  // Indestructible floor beneath Lava Sea
  fillRect(grid, 192, 222, 196, 18, Material.BEDROCK);

  // 8. Vertical Steam Chimney (x = 354..379, width = 26px >= 18px, height = 100px from y=204 to y=104!)
  // Left wall x=346..353 terminates flush at y=177 with the Core Cavern ceiling so rising steam & astronaut glide smoothly into chimney!
  fillRect(grid, 346, 104, 8, 74, Material.RUIN_STONE);
  fillRect(grid, 380, 104, 6, 118, Material.RUIN_STONE);
  fillRect(grid, 354, 104, 26, 101, Material.EMPTY);

  // 9. Top Level — Frost Core Sanctuary / 寒核圣殿 (x = 330..486, y = 62..109)
  // Indestructible ancient sanctuary hall shell
  fillRect(grid, 330, 62, 156, 48, Material.RUIN_STONE);
  // Interior chamber (x = 336..481, y = 68..103 -> headroom 36px!)
  fillRect(grid, 336, 68, 146, 36, Material.EMPTY);
  // Keep Steam Chimney exit open through Sanctuary floor (x = 354..379, y = 104..109)
  fillRect(grid, 354, 104, 26, 6, Material.EMPTY);

  // Exterior terraced steps over the west flank of the Sanctuary dome (for smooth circular surface walking)
  fillRect(grid, 316, 86, 14, 10, Material.RUIN_STONE);
  fillRect(grid, 322, 74, 8, 12, Material.RUIN_STONE);

  // 10. East One-Way Return Gate & Surface Exit Ramp (x = 482..516, y = 76..109)
  // Gate doorway (x = 482..485, y = 80..103 -> height 24px!)
  fillRect(grid, 482, 80, 4, 24, Material.EMPTY);
  // Exit gallery stepping gently from y=104 up to surface y=96 with >= 24px headroom everywhere
  fillRect(grid, 486, 72, 32, 32, Material.EMPTY);
  fillRect(grid, 486, 104, 8, 8, Material.RUIN_STONE);
  fillRect(grid, 494, 101, 8, 10, Material.RUIN_STONE);
  fillRect(grid, 502, 98, 8, 12, Material.RUIN_STONE);
  fillRect(grid, 510, 96, 12, 12, Material.RUIN_STONE);

  // 11. v0.35 Optional Secondary Chamber — Core-West Dual Thin-Ice Plug Hydro/Steam Split Vault (x = 52..197, y = 144..229)
  // Accessed cleanly from flat Core West Safe Ledge (x=198..258, y=204) behind a 4px THIN_ICE seal; zero mainline impact!
  fillRect(grid, 52, 144, 146, 86, Material.RUIN_STONE);
  // Main Operation Gallery (x = 104..193, y = 176..203 -> 28px headroom >= 20px!)
  fillRect(grid, 104, 176, 90, 28, Material.EMPTY);
  // Entry seal on west wall of Core West Safe Ledge (x = 195..196, y = 180..203 -> 24px tall >= 20px!)
  fillRect(grid, 194, 180, 4, 24, Material.EMPTY);
  fillRect(grid, 195, 180, 2, 24, Material.THIN_ICE);

  // Upper Twin Glacial Cistern (East water branch x=149..184, West steam branch x=114..145, y=148..170)
  fillRect(grid, 114, 148, 32, 23, Material.EMPTY);
  fillRect(grid, 149, 148, 36, 23, Material.EMPTY);
  fillRect(grid, 114, 155, 32, 16, Material.WATER); // ~512 water pixels feeding West steam branch
  fillRect(grid, 149, 155, 36, 16, Material.WATER); // ~576 water pixels feeding East hydro branch
  // Two player-meltable THIN_ICE drain plugs in cistern floor (y = 171..175)
  fillRect(grid, 158, 171, 12, 5, Material.THIN_ICE); // East plug -> drops directly into comet_hydro_sensor
  fillRect(grid, 122, 171, 13, 5, Material.THIN_ICE); // West plug -> drops onto grated Lava Pit -> rising STEAM!

  // Recessed Water Sensor Basin (`comet_hydro_sensor`: x = 151..177, y = 205..211) with smooth 3px walk ledges
  fillRect(grid, 151, 204, 27, 8, Material.EMPTY);
  fillRect(grid, 151, 208, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 175, 208, 3, 4, Material.RUIN_STONE);

  // Grated Lava Reaction Pit beneath West gallery walkway (x = 116..140, y = 207..225)
  // Walkway floor y=204..206 has 3px open slits (safe for 7px-wide astronaut, lets water drop & dense steam rise!)
  fillRect(grid, 116, 207, 25, 19, Material.EMPTY);
  fillRect(grid, 116, 216, 25, 10, Material.LAVA);
  fillRect(grid, 120, 204, 3, 3, Material.EMPTY);
  fillRect(grid, 126, 204, 3, 3, Material.EMPTY);
  fillRect(grid, 132, 204, 3, 3, Material.EMPTY);

  // AND-linked Gate doorway (`comet_hydro_steam_gate`: x = 100..103, y = 176..203 -> 28px headroom flush with ceiling!)
  fillRect(grid, 100, 176, 4, 28, Material.EMPTY);
  // Inner Secret Vault (x = 56..99, y = 176..203 -> 44px wide x 28px tall, floor y = 204)
  fillRect(grid, 56, 176, 44, 28, Material.EMPTY);

  // 11.5 Frost-Prism Light-Sensor Chamber above Mid-Level Reservoir (x = 272..343, y = 111..135)
  // Opens onto North Fissure east wall; illuminated either by high-throwing beacon to east ceiling/wall
  // OR by floating the beacon east on perihelion meltwater beneath the central pier!
  fillRect(grid, 276, 111, 68, 22, Material.EMPTY); // Inner Chamber (22px headroom >= 20px, floor y=133..135)
  fillRect(grid, 272, 113, 4, 20, Material.EMPTY); // comet_light_gate doorway (20px tall >= 20px)
  fillRect(grid, 331, 133, 11, 3, Material.GLASS); // Anti-softlock glass floor viewport directly over comet_light_sensor!

  // Create metadata & seal the Sanctuary East Exit Gate (opens once player reaches Sanctuary inside!)
  const meta = createCometMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Brief settle (20 frames) so lava pool settles smoothly before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 20; i++) {
    grid.step(0);
  }

  return meta;
}

/**
 * Macroscopic Time-Slice Injection for Ice Comet.
 * - t < 65s: aphelion frozen state (THICK_ICE plug intact, reservoir dry).
 * - 65s <= t <= 125s: melts North Fissure THICK_ICE progressively by `p = clamp((t - 65) / 22, 0, 1)`
 *   and fills Mid-Level Meltwater Reservoir with corresponding WATER (keeping THIN_ICE plugs intact!).
 * - t > 125s: preserves melted breach & reservoir water so player is never soft-locked in late loop.
 */
export function injectCometTimeSlice(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  elapsedSec: number,
  fromElapsedSec = 0
): void {
  const clampedTarget = Math.max(0, Math.min(180, elapsedSec));
  const clampedFrom = Math.max(0, Math.min(clampedTarget, fromElapsedSec));

  if (clampedTarget < 65) {
    meta.extras.lastElapsedSec = clampedTarget;
    return;
  }

  // Melt progress from t=65s..87s (22s full melt window; stays 1.0 after t=87s including t>125s!)
  const prevP = Math.max(0, Math.min(1, (clampedFrom - 65) / 22));
  const nextP = Math.max(0, Math.min(1, (clampedTarget - 65) / 22));

  if (nextP > prevP + 0.001) {
    // 1. Strip exposed layers of THICK_ICE from Glacier Cap (y=88..95) & North Fissure Plug (y=96..117)
    // Melt inward from both top (y=88) and bottom (y=117) so by nextP >= 0.65 the entire shaft is wide open!
    const topStripY = Math.round(88 + nextP * 24);
    const botStripY = Math.round(118 - nextP * 14);
    let meltedCount = 0;

    for (let y = 88; y <= 117; y++) {
      const stripRow = nextP >= 0.65 || y <= topStripY || y >= botStripY;
      if (!stripRow) continue;
      for (let x = 236; x <= 279; x++) {
        if (grid.get(x, y) === Material.THICK_ICE) {
          grid.set(x, y, Material.EMPTY);
          meltedCount++;
        }
      }
    }

    // 2. Deposit corresponding meltwater cleanly into the Mid-Level Meltwater Reservoir (x = 249..345, y = 162..171)
    // Target ~860 water pixels at full melt (enough to forge full 123px basalt bridge + shallow boiling steam pool)
    const targetWater = Math.round(860 * nextP);
    const prevWater = Math.round(860 * prevP);
    const waterToAdd = Math.max(meltedCount > 0 ? Math.min(meltedCount, 860) : 0, targetWater - prevWater);

    let added = 0;
    for (let y = 171; y >= 161 && added < waterToAdd; y--) {
      for (let x = 249; x <= 345 && added < waterToAdd; x++) {
        if (grid.get(x, y) === Material.EMPTY) {
          grid.set(x, y, Material.WATER);
          added++;
        }
      }
    }

    if (nextP >= 0.65) {
      meta.extras.fissureMelted = true;
    }

    // Silent 20-tick settle so injected meltwater levels naturally inside the reservoir (< 10ms)
    for (let i = 0; i < 20; i++) {
      grid.step(0);
    }
  }

  meta.extras.lastElapsedSec = clampedTarget;
}

function updateCometDynamic(
  grid: CellularGrid,
  meta: PlanetInstanceMeta,
  animTick: number,
  _loopActive: boolean,
  loopElapsed: number
): void {
  meta.extras.lastElapsedSec = loopElapsed;

  // Track whether North Fissure THICK_ICE plug has melted open (sample center column)
  if ((animTick & 15) === 0 && !meta.extras.fissureMelted) {
    let thickLeft = 0;
    for (let y = 96; y <= 117; y++) {
      if (grid.get(258, y) === Material.THICK_ICE) thickLeft++;
    }
    if (thickLeft === 0) {
      meta.extras.fissureMelted = true;
    }
  }
}

function renderCometProps(
  ctx: CanvasRenderingContext2D,
  meta: PlanetInstanceMeta,
  worldToScreen: WorldToScreenFn,
  state: PlanetRenderState
): void {
  const animTick = state.animTick;

  // 1. Surface Ice Shell Observatory Terminal (144, 96)
  const obs = worldToScreen(144, 96);
  if (obs.visible) {
    const ox = Math.round(obs.sx);
    const oy = Math.round(obs.sy);
    ctx.fillStyle = '#3b4e6e';
    ctx.fillRect(ox - 5, oy - 14, 10, 14);
    ctx.fillStyle = '#607ca6';
    ctx.fillRect(ox - 4, oy - 16, 8, 2);
    // Glowing cyan comet-orbit monitor screen
    ctx.fillStyle = '#0d2238';
    ctx.fillRect(ox - 3, oy - 12, 6, 5);
    ctx.fillStyle = (animTick & 20) < 12 ? '#7efcff' : '#42c4e8';
    ctx.fillRect(ox - 2, oy - 11, 4, 1);
    ctx.fillRect(ox - 1, oy - 9, 3, 1);
  }

  // 2. North Fissure Thermal Beacon Pillars (236, 92) & (278, 92)
  const beaconL = worldToScreen(236, 92);
  if (beaconL.visible) {
    const bx = Math.round(beaconL.sx);
    const by = Math.round(beaconL.sy);
    const isHot = state.loopElapsed >= 65 && state.loopElapsed <= 125;
    ctx.fillStyle = '#485e82';
    ctx.fillRect(bx - 2, by - 9, 4, 9);
    ctx.fillStyle = isHot
      ? (animTick & 15) < 8
        ? '#ffd86b'
        : '#ff9642'
      : '#66c8ff';
    ctx.fillRect(bx - 1, by - 11, 2, 2);
  }

  // 3. Frost Orbit Frequency Stele III — ✦-82 (418, 104)
  const freq = worldToScreen(418, 104);
  if (freq.visible) {
    const fx = Math.round(freq.sx);
    const fy = Math.round(freq.sy);
    drawRadialGlow(ctx, fx, fy - 9, 1, 18 + Math.sin(animTick * 0.12) * 3, 'rgba(110, 242, 255, 0.45)', 'rgba(70, 180, 255, 0)');

    ctx.fillStyle = '#4f6287';
    ctx.fillRect(fx - 5, fy - 17, 10, 17);
    ctx.fillStyle = '#7e9ac7';
    ctx.fillRect(fx - 4, fy - 19, 8, 2);
    // Glowing ✦ four-point frost star glyph
    const glow = (animTick & 15) < 8 ? '#d8ffff' : '#6ef2ff';
    ctx.fillStyle = glow;
    ctx.fillRect(fx, fy - 16, 1, 5);
    ctx.fillRect(fx - 2, fy - 14, 5, 1);
    ctx.fillStyle = '#ffd87a';
    ctx.fillRect(fx - 2, fy - 8, 5, 1);
    ctx.fillRect(fx - 1, fy - 6, 3, 1);
  }

  // 4. Stellar Echo Resonance Core Console (452, 104) — Centerpiece Endgame Pedestal!
  const core = worldToScreen(452, 104);
  if (core.visible) {
    const cx = Math.round(core.sx);
    const cy = Math.round(core.sy);

    // Radiant golden-cyan harmonic halo
    const haloR = 26 + Math.sin(animTick * 0.09) * 4;
    const halo = ctx.createRadialGradient(cx, cy - 14, 2, cx, cy - 14, haloR);
    halo.addColorStop(0, 'rgba(255, 224, 128, 0.48)');
    halo.addColorStop(0.5, 'rgba(110, 242, 255, 0.22)');
    halo.addColorStop(1, 'rgba(110, 242, 255, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(cx - haloR, cy - 14 - haloR, haloR * 2, haloR * 2);

    // Stepped ancient altar base
    ctx.fillStyle = '#475778';
    ctx.fillRect(cx - 12, cy - 4, 24, 4);
    ctx.fillStyle = '#5e7399';
    ctx.fillRect(cx - 8, cy - 13, 16, 9);
    ctx.fillStyle = '#8aa4cc';
    ctx.fillRect(cx - 9, cy - 15, 18, 2);

    // Levitating 3-ring Resonance Orb above pedestal
    const bob = Math.round(Math.sin(animTick * 0.1) * 1.6);
    const oy = cy - 22 + bob;
    ctx.strokeStyle = 'rgba(110, 242, 255, 0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, oy, 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffe58c';
    ctx.fillRect(cx - 2, oy - 2, 4, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx - 1, oy - 1, 2, 2);

    // Three frequency indicator gems along pedestal front (▲ emerald, ◆ amber, ✦ cyan)
    ctx.fillStyle = '#69e29c';
    ctx.fillRect(cx - 5, cy - 10, 2, 2);
    ctx.fillStyle = '#f5b454';
    ctx.fillRect(cx - 1, cy - 10, 2, 2);
    ctx.fillStyle = '#6ef2ff';
    ctx.fillRect(cx + 3, cy - 10, 2, 2);
  }

  // 5. Steam Chimney non-verbal rising chevron glyphs along wall (visual clue!)
  const chimneyMark = worldToScreen(350, 152);
  if (chimneyMark.visible) {
    const mx = Math.round(chimneyMark.sx);
    const my = Math.round(chimneyMark.sy);
    const blink = (animTick & 31) < 16;
    ctx.fillStyle = blink ? 'rgba(140, 245, 255, 0.72)' : 'rgba(110, 210, 240, 0.35)';
    for (let k = 0; k < 3; k++) {
      const yy = my - k * 12;
      ctx.fillRect(mx, yy, 1, 1);
      ctx.fillRect(mx - 1, yy + 1, 1, 1);
      ctx.fillRect(mx + 1, yy + 1, 1, 1);
    }
  }

  // 6. Sanctuary East Exit Gate inner beacon
  const exitDoor = meta.doors.find((d) => d.id === 'comet_sanctuary_exit');
  const gateP = worldToScreen(484, 78);
  if (exitDoor && gateP.visible) {
    ctx.fillStyle = exitDoor.open ? '#69e29c' : '#6ef2ff';
    ctx.fillRect(Math.round(gateP.sx) - 2, Math.round(gateP.sy) - 2, 4, 2);
  }

  // 7. v0.35 Core-West Secret Vault Hollow Tidal Archive Stele (72, 204)
  const arch = worldToScreen(72, 204);
  if (arch.visible) {
    const revealed = state.isStrongLit(72, 195);
    drawHollowStele(ctx, Math.round(arch.sx), Math.round(arch.sy), animTick, revealed, 'rgba(180,140,255,.48)', 'rgba(90,140,240,0)', '#4c527a', '#858ac2', '#e2caff');
  }

  // 8. Frost-Prism Light Chamber Ancient Drift-Light Stele (316, 133)
  const prismStele = worldToScreen(316, 133);
  if (prismStele.visible) {
    const px = Math.round(prismStele.sx);
    const py = Math.round(prismStele.sy);
    drawRadialGlow(ctx, px, py - 9, 1, 14 + Math.sin(animTick * 0.1) * 2, 'rgba(255, 228, 136, 0.34)', 'rgba(110, 224, 255, 0)');
    ctx.fillStyle = '#475778';
    ctx.fillRect(px - 5, py - 15, 10, 15);
    ctx.fillStyle = '#7c96bd';
    ctx.fillRect(px - 4, py - 17, 8, 2);
    const glint = (animTick & 15) < 8 ? '#fff6c8' : '#ffd25c';
    ctx.fillStyle = glint;
    ctx.fillRect(px, py - 13, 1, 5);
    ctx.fillRect(px - 2, py - 11, 5, 1);
    ctx.fillStyle = '#8efcff';
    ctx.fillRect(px - 2, py - 6, 5, 1);
    ctx.fillRect(px - 1, py - 4, 3, 1);
  }
}

export const COMET_DEF: PlanetDefinition = {
  id: 'comet',
  name: '冰彗星',
  shortName: '冰彗星',
  width: COMET_W,
  height: COMET_H,
  gravityScale: 0.65,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: COMET_THEME,
  build: buildComet,
  createMeta: createCometMeta,
  injectTimeSlice: injectCometTimeSlice,
  updateDynamic: updateCometDynamic,
  renderProps: renderCometProps,
};
