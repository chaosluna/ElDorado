import { LOOP_DURATION_SECONDS, UPGRADE_BIT_NOZZLE } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import {
  drawHollowStele,
  drawRadialGlow,
  drawUpgradePedestal,
  evaluateMechanisms,
  fillGridRect as fillRect,
  lerpZone,
  syncAllDoorsToGrid,
} from './mechanisms';
import {
  mkCoreSealDoor,
  mkDoor,
  mkInteract,
  mkVent,
  PixelSensorRegion,
  PlanetDefinition,
  PlanetInstanceMeta,
  PlanetRenderState,
  WorldToScreenFn,
} from './planetTypes';

export const COMET_W = 1280;
export const COMET_H = 704;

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
  deepStrata: {
    l3Y: 233,
    l4Y: 385,
    l5Y: 589,
    l3RGB: [12, 22, 38],
    l4RGB: [10, 28, 48],
    l4VeinRGB: [8, 34, 46],
    l5RGB: [16, 48, 76],
    coreRGB: [52, 148, 198],
  },
};

function computeCometSurfaceY(w: number): Int16Array {
  const sy = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    // Front [0, 560) keeps exact v0.5 wave (0px displacement); back [560, 1280) spans 720px with matched value & slope at 560 and 1280 <-> 0
    const theta = x < 560 ? (x / 560) * Math.PI * 2 : ((x - 560) / (w - 560)) * Math.PI * 2;
    let y = 96 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 1.5;
    if (x >= 46 && x <= 296) {
      y = lerpZone(x, 46, 296, 14, y, 96); // Landing pad, observatory & North Fissure plateau
    } else if (x >= 488 && x <= 540) {
      y = lerpZone(x, 488, 540, 10, y, 96); // East sanctuary return terrace
    } else if (x >= 816 && x <= 1228) {
      y = lerpZone(x, 816, 1228, 16, y, 96); // Back continent: Observatory, Core Seal Vault, Drift Canal & glide plain
    }
    sy[x] = Math.round(y);
  }
  return sy;
}

function createCometMeta(): PlanetInstanceMeta {
  const oxygenVents = [
    mkVent('vent_comet_surface', 184, 96, 24, '古代补氧晶簇 · 冰原裂隙口'),
    mkVent('vent_comet_mid', 230, 166, 26, '古代补氧晶簇 · 中层冰道'),
    mkVent('vent_comet_sanctuary', 394, 104, 26, '古代补氧晶簇 · 寒核圣殿'),
    mkVent('vent_comet_secret', 90, 204, 24, '古代补氧晶簇 · 水汽密室'),
    mkVent('vent_comet_mantle', 188, 304, 24, '深地补氧晶簇 · 寒渊三岔口'),
    mkVent('vent_comet_l4_abyss', 258, 582, 24, '深地补氧晶簇 · 极寒晶窟'),
    mkVent('vent_comet_back_shaft', 840, 420, 24, '深地补氧晶簇 · 冰升井中段'),
    mkVent('vent_comet_back', 896, 96, 24, '古代补氧晶簇 · 暗面星象台'),
    mkVent('vent_comet_canal', 1180, 140, 24, '古代补氧晶簇 · 冰渠秘室'),
  ];

  const sensors: PixelSensorRegion[] = [
    {
      id: 'comet_hydro_sensor',
      x: 144,
      y: 205,
      w: 27,
      h: 7,
      targetMaterials: [Material.WATER],
      threshold: 85,
      releaseThreshold: 60,
      latch: true,
      label: '寒核水感皿',
      conduitPoints: [
        { x: 144, y: 206 },
        { x: 102, y: 206 },
        { x: 102, y: 204 },
      ],
      gaugeX: 174,
      gaugeY: 204,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'comet_steam_sensor',
      x: 116,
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
        { x: 116, y: 186 },
        { x: 102, y: 186 },
        { x: 102, y: 176 },
      ],
      gaugeX: 110,
      gaugeY: 198,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
      holdTimer: 0,
    },
    {
      id: 'comet_abyss_hydro_sensor',
      x: 210,
      y: 434,
      w: 39,
      h: 8,
      targetMaterials: [Material.WATER],
      threshold: 140,
      releaseThreshold: 95,
      latch: true,
      label: '寒渊水感皿',
      conduitPoints: [
        { x: 249, y: 436 },
        { x: 268, y: 436 },
        { x: 268, y: 426 },
      ],
      gaugeX: 254,
      gaugeY: 436,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
    {
      id: 'comet_canal_light_sensor',
      x: 1116,
      y: 114,
      w: 23,
      h: 13,
      targetMaterials: [],
      sensorKind: 'light',
      threshold: 100,
      releaseThreshold: 60,
      chargeSeconds: 0.45,
      dischargeSeconds: 0.7,
      latch: true,
      label: '星图磷光晶皿',
      conduitPoints: [
        { x: 1139, y: 120 },
        { x: 1152, y: 120 },
        { x: 1194, y: 120 },
        { x: 1194, y: 116 },
      ],
      gaugeX: 1142,
      gaugeY: 126,
      count: 0,
      ratio: 0,
      active: false,
      lastStepBucket: 0,
    },
  ];

  const doors = [
    mkDoor('comet_sanctuary_exit', 482, 80, 4, 24, [], 'AND', true),
    mkDoor('comet_hydro_steam_gate', 100, 176, 4, 28, ['comet_hydro_sensor', 'comet_steam_sensor']),
    mkDoor('comet_abyss_gate', 266, 414, 4, 24, ['comet_abyss_hydro_sensor']),
    mkCoreSealDoor('comet_core_seal_door', 948, 72, 4, 24),
    mkDoor('comet_canal_gate', 1192, 116, 4, 24, ['comet_canal_light_sensor']),
  ];

  const interactables = [
    mkInteract('ship', 82, 96, 30, '黄金乡号飞船'),
    mkInteract('comet_obs_stele', 144, 96, 24, '冰壳观测台终端'),
    mkInteract('comet_freq_stele', 418, 104, 24, '霜轨频率碑（✦-82）'),
    mkInteract('echo_core_console', 452, 104, 26, '恒星回响调谐核心'),
    mkInteract('comet_hollow_archive', 72, 204, 24, '寒核密室 · 碎空潮汐档案碑'),
    mkInteract('comet_deep_stele', 206, 304, 22, '寒渊三岔 · 莱拉勘探碑'),
    mkInteract('comet_core_stele', 936, 96, 24, '永夜暗面星象台 · 索伦暗面碑'),
    mkInteract('upgrade_resonant_nozzle', 976, 96, 24, '高频采样核心（永久强化）'),
    mkInteract('comet_canal_stele', 1026, 96, 22, '暗面星渠 · 索伦勘测碑'),
    mkInteract('comet_starchart_stele', 1166, 140, 22, '冰渠秘室 · 磷光星图碑'),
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
    antigravityZones: [
      { x: 856, y: 540, w: 27, h: 150, accelY: -220, maxUpVy: -62 },
      { x: 856, y: 390, w: 27, h: 142, accelY: -235, maxUpVy: -58 },
      { x: 856, y: 240, w: 27, h: 142, accelY: -245, maxUpVy: -56 },
      { x: 856, y: 92, w: 27, h: 140, accelY: -255, maxUpVy: -54 },
    ],
    coreTransitZone: {
      bandTopY: 589,
      triggerY: 690,
      antipodeShiftX: COMET_W * 0.5,
      glowRGB: [110, 224, 255],
    },
    extras: {
      lastElapsedSec: 0,
      fissureMelted: false,
      sanctuaryUnlocked: false,
    },
  };
}

/**
 * Builds Ice Comet ("冰彗星 · 寒核裂隙", 1280 x 704, 0.35G) at t = 0s (aphelion, frozen sealed).
 * Front hemisphere [0, 560) x [0, 232] is 100% zero-displacement; five-layer abyss (L3 233..384, L4 385..588, L5 589..704)
 * connects through the 3-branch dark ice conduit puzzle and L5 ice-blue core to back continent "永夜暗面星象台",
 * resonant_nozzle Core Seal Vault, and drifting-beacon meltwater canal.
 */
export function buildComet(grid: CellularGrid): PlanetInstanceMeta {
  const fr = (x: number, y: number, rw: number, rh: number, m: Material) => fillRect(grid, x, y, rw, rh, m);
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
  fr(54, 96, 140, 6, Material.RUIN_STONE);
  fr(62, 95, 44, 1, Material.WOOD);
  // Subtle observatory shelter arch behind terminal (x = 132..156, headroom 24px)
  fr(130, 72, 28, 3, Material.RUIN_STONE);
  fr(130, 75, 3, 21, Material.RUIN_STONE);
  fr(155, 75, 3, 21, Material.RUIN_STONE);
  fr(133, 75, 22, 21, Material.EMPTY);

  // 3. Indestructible Ancient Core Skeleton wrapping Mid Chamber, Core Lava Sea, Steam Chimney & Sanctuary
  fr(192, 96, 200, 130, Material.RUIN_STONE);

  // 4. Mid-Level Ice Channel & Meltwater Reservoir (x = 198..345, y = 136..177)
  // Open cavern headroom: y = 136..171 (36px tall!)
  fr(198, 136, 148, 36, Material.EMPTY);
  // West Safe Terrace & O2 Crystal platform (x = 198..243, floor y = 166 -> 30px headroom)
  fr(198, 166, 46, 12, Material.RUIN_STONE);
  // Containment curb separating West Terrace (y=166) from Meltwater Reservoir (x=249..345, floor y=172)
  // Smooth 3px step up on west side so player walks effortlessly over curb without jumping!
  fr(244, 160, 5, 18, Material.RUIN_STONE);
  fr(240, 163, 4, 3, Material.RUIN_STONE);

  // Reservoir floor (y = 172..177, 6px thick RUIN_STONE with TWO THIN_ICE floodgate plugs!)
  fr(249, 172, 97, 6, Material.RUIN_STONE);
  // Central dry stone pier bridge floating 11px above basin floor (y = 157..160) so water & floating beacons glide freely underneath!
  // Headroom above pier: 157 - 136 = 21px (>= 20px redline!)
  fr(290, 157, 18, 4, Material.RUIN_STONE);
  // Step-stone lips on reservoir walls for easy traversal (<=4px rise per step -> effortless walk-out!)
  fr(249, 163, 4, 3, Material.RUIN_STONE);
  fr(253, 167, 4, 5, Material.RUIN_STONE);
  fr(341, 163, 5, 3, Material.RUIN_STONE);

  // Two Player-Meltable THIN_ICE Floodgate Grates in reservoir floor (y = 172..177)
  // Each floodgate has 5px-wide THIN_ICE slits separated by 2px ancient stone grate bars:
  // meltwater pours rapidly through once melted, while the 7px-wide astronaut can never accidentally float back up through the drain!
  // West Floodgate (x = 264..284 -> three 5px THIN_ICE slits)
  fr(264, 172, 5, 6, Material.THIN_ICE);
  fr(271, 172, 5, 6, Material.THIN_ICE);
  fr(278, 172, 5, 6, Material.THIN_ICE);
  // East Floodgate (x = 313..339 -> four 5px THIN_ICE slits directly feeding the east lava & Steam Chimney!)
  fr(313, 172, 5, 6, Material.THIN_ICE);
  fr(320, 172, 5, 6, Material.THIN_ICE);
  fr(327, 172, 5, 6, Material.THIN_ICE);
  fr(334, 172, 5, 6, Material.THIN_ICE);

  // 5. North Fissure Shaft (x = 244..271, width = 28px >= 18px!)
  // Carve straight shaft from surface (y=90) down into Mid-Level Reservoir (y=136)
  fr(244, 90, 28, 47, Material.EMPTY);
  // Protective funnel collar stones flanking the North Fissure mouth
  fr(232, 92, 12, 6, Material.RUIN_STONE);
  fr(272, 92, 12, 6, Material.RUIN_STONE);
  // Climb-out footholds along the west wall (6px wide, leaving 22px clear vertical shaft >= 18px!)
  fr(244, 122, 6, 3, Material.RUIN_STONE);
  fr(244, 138, 6, 3, Material.RUIN_STONE);

  // Eternal Thick-Ice Plug sealing North Fissure completely at aphelion (y = 96..117, 22px thick)
  fr(244, 96, 28, 22, Material.THICK_ICE);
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
  fr(198, 166, 28, 38, Material.EMPTY);
  fr(198, 180, 9, 3, Material.RUIN_STONE);
  fr(212, 192, 10, 3, Material.RUIN_STONE);

  // 7. Bottom Core Cavern & Molten Lava Sea (x = 198..381, y = 178..221)
  // Clear main cavern (y = 178..204, 26px+ headroom, ceiling flush at y=178 right into Steam Chimney!)
  fr(198, 178, 184, 27, Material.EMPTY);

  // Core West Safe Ledge (x = 198..258, y = 204..225)
  fr(198, 204, 61, 22, Material.RUIN_STONE);
  // Core Lava Sea Basin (x = 259..381, 123px wide, y = 205..221 -> 17px deep molten LAVA!)
  fr(259, 205, 123, 17, Material.LAVA);
  // Indestructible floor beneath Lava Sea
  fr(192, 222, 196, 18, Material.BEDROCK);

  // 8. Vertical Steam Chimney (x = 354..379, width = 26px >= 18px, height = 100px from y=204 to y=104!)
  // Left wall x=346..353 terminates flush at y=177 with the Core Cavern ceiling so rising steam & astronaut glide smoothly into chimney!
  fr(346, 104, 8, 74, Material.RUIN_STONE);
  fr(380, 104, 6, 118, Material.RUIN_STONE);
  fr(354, 104, 26, 101, Material.EMPTY);

  // 9. Top Level — Frost Core Sanctuary / 寒核圣殿 (x = 330..486, y = 62..109)
  // Indestructible ancient sanctuary hall shell
  fr(330, 62, 156, 48, Material.RUIN_STONE);
  // Interior chamber (x = 336..481, y = 68..103 -> headroom 36px!)
  fr(336, 68, 146, 36, Material.EMPTY);
  // Keep Steam Chimney exit open through Sanctuary floor (x = 354..379, y = 104..109)
  fr(354, 104, 26, 6, Material.EMPTY);

  // Exterior terraced steps over the west flank of the Sanctuary dome (for smooth circular surface walking)
  fr(316, 86, 14, 10, Material.RUIN_STONE);
  fr(322, 74, 8, 12, Material.RUIN_STONE);

  // 10. East One-Way Return Gate & Surface Exit Ramp (x = 482..516, y = 76..109)
  // Gate doorway (x = 482..485, y = 80..103 -> height 24px!)
  fr(482, 80, 4, 24, Material.EMPTY);
  // Exit gallery stepping gently from y=104 up to surface y=96 with >= 24px headroom everywhere
  fr(486, 72, 32, 32, Material.EMPTY);
  fr(486, 104, 8, 8, Material.RUIN_STONE);
  fr(494, 101, 8, 10, Material.RUIN_STONE);
  fr(502, 98, 8, 12, Material.RUIN_STONE);
  fr(510, 96, 12, 12, Material.RUIN_STONE);

  // 11. Core-West Dark Cistern & Narrow-Slit Probe Hydro/Steam Vault (x = 52..197, y = 144..229)
  // Accessed cleanly from flat Core West Safe Ledge (x=198..258, y=204) behind a 2px THIN_ICE seal; zero mainline impact!
  fr(52, 144, 146, 86, Material.RUIN_STONE);
  // Main Operation Gallery (x = 104..193, y = 176..203 -> 28px headroom >= 20px!)
  fr(104, 176, 90, 28, Material.EMPTY);
  // East vertical operation bay (x = 174..193, y = 148..175 -> 20px wide >= 18px!) facing the cistern's 8x8px beacon slit
  fr(174, 148, 20, 28, Material.EMPTY);
  // Entry seal on west wall of Core West Safe Ledge (x = 195..196, y = 180..203 -> 24px tall >= 20px!)
  fr(194, 180, 4, 24, Material.EMPTY);
  fr(195, 180, 2, 24, Material.THIN_ICE);

  // Upper 3-Compartment Pitch-Dark Sealed Cistern (y = 148..170, separated by watertight transparent GLASS partitions)
  // Above y=148 is 52px of solid bedrock/ruin stone (zero skylight, zero self-glowing materials inside!).
  // Cell 1 (West): Decoy SAND compartment (x = 93..116, y = 148..170) — melting blindly spills sand over west walkway & grates!
  fr(93, 148, 24, 23, Material.EMPTY);
  fr(93, 157, 24, 14, Material.SAND);
  // GLASS Partition 1 (transparent to 2D beacon light, impermeable to sand/water)
  fr(117, 148, 2, 23, Material.GLASS);
  // Cell 2 (Middle): Steam-supply WATER compartment (x = 119..141, y = 148..170) with sloped guide bevels over Lava Pit
  fr(119, 148, 23, 23, Material.EMPTY);
  fr(119, 157, 23, 14, Material.WATER);
  for (let r = 0; r < 5; r++) {
    fr(119, 166 + r, 2 + r, 1, Material.RUIN_STONE);
    fr(140 - r, 166 + r, 2 + r, 1, Material.RUIN_STONE);
  }
  // GLASS Partition 2 (transparent to 2D beacon light, impermeable to water)
  fr(142, 148, 2, 23, Material.GLASS);
  // Cell 3 (East): Hydro-supply WATER compartment (x = 144..165, y = 148..170; water top y=159 strictly below slit floor!)
  fr(144, 148, 22, 23, Material.EMPTY);
  fr(144, 159, 22, 12, Material.WATER);

  // 8x8px narrow probe slit in cistern east wall (x = 166..173, y = 151..158):
  // 7x14px astronaut cannot fit, 3x3px Scout Beacon flies cleanly inside & shines through GLASS partitions across all 3 cells!
  fr(166, 151, 8, 8, Material.EMPTY);

  // Three visually identical 10x5px THIN_ICE plugs in the gallery ceiling (y = 171..175, evenly spaced every 21px!)
  fr(105, 171, 10, 5, Material.THIN_ICE); // Plug 1 -> Decoy SAND trap!
  fr(126, 171, 10, 5, Material.THIN_ICE); // Plug 2 -> Steam WATER onto Grated Lava Pit!
  fr(147, 171, 10, 5, Material.THIN_ICE); // Plug 3 -> Hydro WATER directly into comet_hydro_sensor!

  // Recessed Water Sensor Basin (`comet_hydro_sensor`: x = 144..170, y = 205..211) with smooth 3px walk ledges
  fr(144, 204, 27, 8, Material.EMPTY);
  fr(144, 208, 3, 4, Material.RUIN_STONE);
  fr(168, 208, 3, 4, Material.RUIN_STONE);

  // Grated Lava Reaction Pit beneath Middle gallery walkway (x = 118..142, y = 207..225)
  // Walkway floor y=204..206 has 3px open slits (safe for 7px-wide astronaut, lets water drop & dense steam rise!)
  fr(118, 207, 25, 19, Material.EMPTY);
  fr(118, 216, 25, 10, Material.LAVA);
  fr(122, 204, 3, 3, Material.EMPTY);
  fr(128, 204, 3, 3, Material.EMPTY);
  fr(134, 204, 3, 3, Material.EMPTY);

  // AND-linked Gate doorway (`comet_hydro_steam_gate`: x = 100..103, y = 176..203 -> 28px headroom flush with ceiling!)
  fr(100, 176, 4, 28, Material.EMPTY);
  // Inner Secret Vault (x = 56..99, y = 176..203 -> 44px wide x 28px tall, floor y = 204)
  fr(56, 176, 44, 28, Material.EMPTY);

  // 12. v0.7 Front Deep Ice Abyss (L3 233..384, L4 385..588, L5 589..704)
  // Meltable THIN_ICE hatch flush in Core West Safe Ledge floor (x = 216..240, y = 204..208 -> 25px wide; 18px stone barrier from Lava Sea x=259!)
  fr(216, 204, 25, 5, Material.THIN_ICE);
  // Protective indestructible lining flanking the upper ice well throat (insulates from Lava Sea)
  fr(212, 209, 4, 28, Material.RUIN_STONE);
  fr(241, 209, 4, 28, Material.RUIN_STONE);
  // Open upper deep-ice shaft (x = 216..240, y = 209..271 -> 25px wide >= 18px!)
  fr(216, 209, 25, 63, Material.EMPTY);
  fr(216, 236, 5, 2, Material.RUIN_STONE); // Climb ledge 1 (20px clear shaft)
  fr(236, 256, 5, 2, Material.RUIN_STONE); // Climb ledge 2 (20px clear shaft)

  // 12.1 v0.7 Puzzle #1: "寒渊三岔暗冰道" (x = 166..298, y = 272..441)
  // Three stacked pitch-dark horizontal conduits off the east descent shaft (x=270..298):
  // Branch 1 = Decoy Frozen SAND trap; Branch 2 = Sealed LAVA hazard alcove; Branch 3 = True Meltwater Conduit feeding `comet_abyss_hydro_sensor`!
  fr(164, 268, 138, 178, Material.RUIN_STONE); // Protective chamber shell
  fr(216, 264, 25, 10, Material.EMPTY); // Re-open upper shaft throat
  // L3 Entry Hall (x = 170..298, y = 272..303 -> 32px headroom, floor y = 304 holds `vent_comet_mantle` & `comet_deep_stele`)
  fr(170, 272, 129, 32, Material.EMPTY);
  // Shallow catch pan on west edge so hatch meltwater never puddles deep
  fr(170, 304, 10, 3, Material.EMPTY);
  // East vertical descent shaft serving all 3 branches + L4 Abyssal Gate Hall (x = 270..298, y = 304..437 -> 29px wide >= 24px!)
  fr(270, 304, 29, 134, Material.EMPTY);
  fr(293, 332, 6, 2, Material.RUIN_STONE);
  fr(293, 364, 6, 2, Material.RUIN_STONE);
  fr(293, 396, 6, 2, Material.RUIN_STONE);
  fr(293, 422, 6, 2, Material.RUIN_STONE);

  // Branch 1 (Top, y = 310..335, 26px headroom): Decoy Frozen SAND Trap
  fr(208, 310, 62, 26, Material.EMPTY);
  fr(170, 312, 35, 24, Material.SAND);
  fr(205, 312, 3, 12, Material.GLASS); // Beacon-lit glass viewport revealing golden sand
  fr(205, 324, 3, 12, Material.THIN_ICE); // Decoy meltable plug

  // Branch 2 (Middle, y = 342..367, 26px headroom): Sealed LAVA Hazard Decoy (8px air gap keeps LAVA clear of THIN_ICE at t=0!)
  fr(208, 342, 62, 26, Material.EMPTY);
  fr(208, 342, 3, 26, Material.THIN_ICE); // Frost curtain hiding inner lava pit
  fr(200, 342, 8, 26, Material.EMPTY);
  fr(170, 342, 30, 12, Material.EMPTY);
  fr(170, 354, 28, 14, Material.LAVA);
  fr(198, 354, 2, 14, Material.RUIN_STONE); // 2px curb retaining lava safely inside decoy alcove

  // Branch 3 (Bottom, y = 374..401, 28px headroom): True Glacial Meltwater Reservoir (~910 WATER cells!)
  fr(208, 374, 62, 28, Material.EMPTY);
  fr(170, 376, 35, 26, Material.WATER);
  fr(205, 376, 3, 14, Material.GLASS); // Beacon-lit glass viewport revealing cyan meltwater
  fr(205, 390, 3, 12, Material.THIN_ICE); // Correct meltable plug -> floods grated drain into `comet_abyss_hydro_sensor`!
  // Five 3px-wide grated drain chutes (x = 213..239, y = 402..409): 7px astronaut walks over cleanly while water pours straight down!
  for (let gx = 213; gx <= 237; gx += 6) {
    fr(gx, 402, 3, 8, Material.EMPTY);
  }

  // L4 Abyssal Gate Hall (x = 180..298, y = 410..437 -> 28px headroom, floor y = 438)
  fr(180, 410, 119, 28, Material.EMPTY);
  fr(266, 410, 4, 4, Material.RUIN_STONE); // Gate lintel above `comet_abyss_gate` (266..269, y = 414..437)
  // Recessed Hydro Sensor Basin (`comet_abyss_hydro_sensor`: x = 210..248, y = 434..441) with smooth <=3px walk lips
  fr(210, 434, 39, 8, Material.EMPTY);
  fr(210, 439, 3, 3, Material.RUIN_STONE);
  fr(246, 439, 3, 3, Material.RUIN_STONE);

  // 12.2 L4 West Descent Shaft & High-Pressure Glacial Phase Gallery (y = 438..588)
  fr(180, 438, 27, 102, Material.EMPTY); // 27px wide >= 24px
  fr(180, 460, 5, 2, Material.RUIN_STONE);
  fr(202, 482, 5, 2, Material.RUIN_STONE);
  // Mid L4 Phase Gallery (x = 180..268, y = 486..517 -> 32px headroom) with meltable frost veil & glass-sealed magma vein
  fr(180, 486, 89, 32, Material.EMPTY);
  fr(222, 486, 3, 32, Material.THIN_ICE);
  fr(252, 492, 12, 22, Material.LAVA);
  fr(250, 490, 2, 26, Material.GLASS);
  // Lower L4 Deep O2 Sanctuary (x = 180..274, y = 540..581; floor y = 582 holds `vent_comet_l4_abyss` at 258, 582)
  fr(180, 540, 95, 42, Material.EMPTY);
  fr(180, 582, 36, 6, Material.RUIN_STONE);
  fr(243, 582, 32, 6, Material.RUIN_STONE);

  // 12.3 L5 High-Pressure Ice-Blue Core Antechamber & Cavity (x = 216..242, y = 582..703 -> 27px wide >= 24px!)
  // Maps cleanly via +640 antipode shift directly into back rising ice well x = 856..882!
  fr(216, 582, 27, 122, Material.EMPTY);
  fr(198, 622, 63, 38, Material.EMPTY); // L5 Core Antechamber
  fr(198, 642, 12, 2, Material.RUIN_STONE);
  fr(249, 642, 12, 2, Material.RUIN_STONE);
  // Flanking glass-encased deep geothermal veins framing core entry
  fr(192, 626, 4, 30, Material.LAVA);
  fr(196, 626, 2, 30, Material.GLASS);
  fr(263, 626, 4, 30, Material.LAVA);
  fr(261, 626, 2, 30, Material.GLASS);

  // 13. v0.7 Back Continent "永夜暗面星象台" (x = 640..1279) — Antipodal Rising Well, resonant_nozzle Vault & Drift Canal
  // 13.1 L5–L2 Antipodal Rising Ice Well (x = 856..882 exact antipode of 216..242; 29px clear center!)
  fr(856, 620, 27, 84, Material.EMPTY);
  fr(850, 96, 39, 525, Material.EMPTY);
  for (let ly = 608, side = 0; ly >= 124; ly -= 34, side ^= 1) {
    fr(side === 0 ? 850 : 884, ly, 5, 2, Material.RUIN_STONE);
  }
  // 3 Geological Milestone Chambers along 600px ascent (eliminates vertical monotony + mid-shaft O2)
  fr(840, 540, 59, 36, Material.EMPTY);
  fr(840, 562, 8, 2, Material.RUIN_STONE);
  fr(891, 562, 8, 2, Material.RUIN_STONE);
  fr(830, 398, 69, 36, Material.EMPTY); // L4 Mid-Shaft O2 Chamber
  fr(830, 420, 20, 4, Material.RUIN_STONE); // Safe O2 platform holding `vent_comet_back_shaft` (840, 420)
  fr(840, 228, 59, 36, Material.EMPTY);
  fr(840, 250, 8, 2, Material.RUIN_STONE);
  fr(891, 250, 8, 2, Material.RUIN_STONE);
  // Keep well mouth crisp & open at surface y = 96 (x = 856..882)
  fr(856, 94, 27, 8, Material.EMPTY);

  // Eternal-Night Dark-Side Star Observatory terraces flanking well mouth (y = 96)
  fr(832, 96, 24, 6, Material.RUIN_STONE); // West terrace pad
  fr(828, 98, 4, 4, Material.RUIN_STONE);
  fr(883, 96, 130, 6, Material.RUIN_STONE); // East observatory pad holding vent_comet_back, comet_core_stele & Core Seal Vault

  // 13.2 Back Core Seal Vault (x = 948..1000, y = 64..96) — unlocked ONLY with active Core Overcharge!
  fr(883, 64, 140, 32, Material.EMPTY); // Clean surface approach
  fr(948, 64, 53, 32, Material.RUIN_STONE);
  fr(952, 68, 45, 28, Material.EMPTY); // Vault interior (floor y = 96 holds `upgrade_resonant_nozzle` at 976, 96)
  fr(948, 72, 4, 24, Material.EMPTY); // Doorway for `comet_core_seal_door` (24px tall)
  fr(964, 64, 24, 4, Material.GLASS); // Viewing skylight teasing `resonant_nozzle` inside!
  fr(1001, 80, 8, 16, Material.RUIN_STONE); // Smooth east step-down toward Drift Canal

  // 13.3 v0.7 Puzzle #2: "暗面星象台 · 漂流送光冰渠" (x = 1018..1234, y = 96..152)
  // 6x10px surface intake slit admits floating Scout Beacon (blocks 7x14px astronaut); stepped meltwater current carries
  // the beacon eastward into the pitch-dark phosphorescent star-chart sump to charge `comet_canal_light_sensor`!
  fr(1010, 96, 224, 6, Material.RUIN_STONE);
  fr(1036, 96, 168, 56, Material.RUIN_STONE); // Subterranean canal & secret vault shell
  fr(1054, 96, 6, 10, Material.EMPTY); // 6x10px narrow beacon intake slit (zero skylight reaches east sump!)
  // Stepped subterranean meltwater canal (x = 1044..1105) sloping gently east into sump
  fr(1044, 106, 62, 16, Material.EMPTY);
  fr(1044, 117, 25, 5, Material.RUIN_STONE);
  fr(1069, 119, 19, 3, Material.RUIN_STONE);
  fr(1088, 121, 18, 1, Material.RUIN_STONE);
  fr(1044, 111, 25, 6, Material.WATER);
  fr(1069, 113, 19, 6, Material.WATER);
  fr(1088, 115, 18, 6, Material.WATER);
  // Pitch-dark East Phosphorescent Star-Chart Sump (x = 1106..1148, y = 108..140; houses `comet_canal_light_sensor`)
  fr(1106, 108, 43, 33, Material.EMPTY);
  fr(1106, 128, 43, 13, Material.WATER);
  fr(1149, 108, 2, 33, Material.GLASS); // Watertight viewing wall into secret vault
  // Secret Star-Chart Vault (x = 1151..1191, y = 112..139 -> 28px headroom, floor y = 140)
  fr(1151, 112, 41, 28, Material.EMPTY);
  fr(1192, 116, 4, 24, Material.EMPTY); // Doorway for `comet_canal_gate` (24px tall)
  // East diagonal entry ramp (x = 1196..1234, y = 140 -> 96, 26px vertical clearance >= 24px!)
  for (let x = 1196; x <= 1234; x++) {
    const t = (x - 1196) / 38;
    const floorY = Math.round(140 - t * 44);
    fr(x, floorY - 26, 1, 26, Material.EMPTY);
    fr(x, floorY, 1, 5, Material.RUIN_STONE);
  }
  // Ensure canal roof above vault & gate lintel stay solid
  fr(1192, 112, 4, 4, Material.RUIN_STONE);

  // Scenic 0.35G floating ice stepping terraces east of vault (all >= 23px headroom above y=96 surface -> smooth glide OR ground walk to x=1280->0!)
  const floatSteps: readonly [number, number, number][] = [
    [1044, 72, 24],
    [1096, 66, 28],
    [1150, 68, 28],
    [1204, 73, 24],
  ];
  for (const [fx, fy, fw] of floatSteps) {
    fr(fx, fy, fw, 3, Material.RUIN_STONE);
    fr(fx + 2, fy - 1, fw - 4, 1, Material.THIN_ICE);
  }

  // Subtle frost crust decor on back outer plains (non-blocking)
  for (let x = 660; x < 790; x++) {
    const sy = surfaceY[x];
    if ((x & 3) !== 0) grid.set(x, sy - 1, Material.THIN_ICE);
  }
  for (let x = 1242; x < 1274; x++) {
    const sy = surfaceY[x];
    if ((x & 3) !== 0) grid.set(x, sy - 1, Material.THIN_ICE);
  }

  // Create metadata & seal doors
  const meta = createCometMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Brief settle (16 frames at 0.35G) so lava & canal pools settle smoothly before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) {
    grid.step(0, 0.35);
  }
  evaluateMechanisms(grid, meta.sensors, meta.doors, false);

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
  const clampedTarget = Math.max(0, Math.min(LOOP_DURATION_SECONDS, elapsedSec));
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

    // Silent 14-tick settle at 0.35G so injected meltwater levels naturally inside the reservoir (< 8ms on 1280x704)
    grid.wakeRect(230, 84, 125, 100);
    for (let i = 0; i < 14; i++) {
      grid.step(0, 0.35);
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

  // Gentle west-to-east meltwater trickle in Back Continent Drift Canal (carries floating beacon smoothly to star-chart sump)
  if (animTick % 20 === 0) {
    if (grid.get(1046, 112) === Material.EMPTY && grid.get(1046, 108) === Material.EMPTY) {
      grid.set(1046, 108, Material.WATER);
    }
    if (grid.get(1144, 128) === Material.WATER && grid.get(1144, 139) === Material.WATER) {
      grid.set(1144, 139, Material.EMPTY);
    }
  }
}

function drawCometMiniStele(
  ctx: CanvasRenderingContext2D,
  worldToScreen: WorldToScreenFn,
  animTick: number,
  wx: number,
  wy: number,
  glow: boolean
): void {
  const p = worldToScreen(wx, wy);
  if (!p.visible) return;
  const sx = Math.round(p.sx);
  const sy = Math.round(p.sy);
  if (glow) drawRadialGlow(ctx, sx, sy - 9, 1, 14, 'rgba(110, 242, 255, 0.38)', 'rgba(60, 160, 240, 0)');
  ctx.fillStyle = '#3f5478';
  ctx.fillRect(sx - 4, sy - 14, 8, 14);
  ctx.fillStyle = '#7395c7';
  ctx.fillRect(sx - 3, sy - 16, 6, 2);
  ctx.fillStyle = (animTick & 15) < 8 ? '#a8f6ff' : '#ffd87a';
  ctx.fillRect(sx - 2, sy - 11, 4, 1);
  ctx.fillRect(sx - 1, sy - 8, 3, 1);
  ctx.fillRect(sx - 2, sy - 5, 4, 1);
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

  // 8. Subtle carved stone trim beside the Core-West 8x8px dark-cistern probe slit (non-luminous affordance)
  const slitMark = worldToScreen(175, 155);
  if (slitMark.visible) {
    const sx = Math.round(slitMark.sx);
    const sy = Math.round(slitMark.sy);
    ctx.fillStyle = '#7c96bd';
    ctx.fillRect(sx, sy - 1, 1, 3);
    ctx.fillRect(sx + 1, sy - 2, 1, 1);
    ctx.fillRect(sx + 1, sy + 2, 1, 1);
  }

  // 9. v0.6 Back Continent "永夜暗面星象台" — Ancient Celestial Astrolabe Arch (916, 96) & Soren Dark-Side Stele (936, 96)
  const astro = worldToScreen(916, 96);
  if (astro.visible) {
    const ax = Math.round(astro.sx);
    const ay = Math.round(astro.sy);
    // Open twin stone observatory pillars & overhead celestial ring (background visual landmark, zero collision)
    ctx.fillStyle = '#384c6e';
    ctx.fillRect(ax - 14, ay - 26, 3, 26);
    ctx.fillRect(ax + 11, ay - 26, 3, 26);
    ctx.fillStyle = '#5c7aa8';
    ctx.fillRect(ax - 15, ay - 28, 30, 2);
    ctx.fillRect(ax - 13, ay - 26, 1, 24);
    ctx.fillRect(ax + 12, ay - 26, 1, 24);
    // Levitating frost astrolabe armillary ring
    const bob = Math.round(Math.sin(animTick * 0.08) * 1.2);
    const ry = ay - 35 + bob;
    ctx.strokeStyle = 'rgba(126, 242, 255, 0.72)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(ax, ry, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = (animTick & 24) < 12 ? '#e4ffff' : '#74e8ff';
    ctx.fillRect(ax - 1, ry - 1, 2, 2);
  }

  const coreStele = worldToScreen(936, 96);
  if (coreStele.visible) {
    const cx = Math.round(coreStele.sx);
    const cy = Math.round(coreStele.sy);
    drawRadialGlow(ctx, cx, cy - 10, 1, 16 + Math.sin(animTick * 0.1) * 2, 'rgba(110, 236, 255, 0.44)', 'rgba(64, 168, 255, 0)');
    ctx.fillStyle = '#485c80';
    ctx.fillRect(cx - 5, cy - 16, 10, 16);
    ctx.fillStyle = '#7ea0cf';
    ctx.fillRect(cx - 4, cy - 18, 8, 2);
    // Frost-core star & transit ring glyph
    const glint = (animTick & 15) < 8 ? '#e2ffff' : '#6ef2ff';
    ctx.fillStyle = glint;
    ctx.fillRect(cx, cy - 14, 1, 5);
    ctx.fillRect(cx - 2, cy - 12, 5, 1);
    ctx.fillStyle = '#ffd87a';
    ctx.fillRect(cx - 2, cy - 7, 5, 1);
    ctx.fillRect(cx - 1, cy - 5, 3, 1);
  }

  // 10. v0.7 L3 Stele (206, 304), Back Drift Canal Stele (1026, 96) & Secret Star-Chart Stele (1166, 140)
  drawCometMiniStele(ctx, worldToScreen, animTick, 206, 304, false);
  drawCometMiniStele(ctx, worldToScreen, animTick, 1026, 96, false);
  drawCometMiniStele(ctx, worldToScreen, animTick, 1166, 140, true);

  // 11. v0.7 Subtle animated cyan core-resonance updraft ribbons in Back Antipodal Rising Ice Well (x = 869)
  const shaftMid = worldToScreen(869, 390);
  if (shaftMid.sx >= -32 && shaftMid.sx <= ctx.canvas.width + 32) {
    const sx = Math.round(shaftMid.sx);
    const phase = (animTick * 1.45) % 44;
    ctx.fillStyle = 'rgba(110, 232, 255, 0.28)';
    for (let wy = 674; wy >= 112; wy -= 44) {
      const p = worldToScreen(869, wy - phase);
      if (!p.visible) continue;
      const py = Math.round(p.sy);
      ctx.fillRect(sx - 6, py, 1, 7);
      ctx.fillRect(sx + 5, py + 5, 1, 7);
    }
  }

  // 12. v0.7 Back Core Seal Vault Upgrade Pedestal: resonant_nozzle (976, 96)
  const nozzlePed = worldToScreen(976, 96);
  if (nozzlePed.visible) {
    drawUpgradePedestal(
      ctx,
      Math.round(nozzlePed.sx),
      Math.round(nozzlePed.sy),
      animTick,
      (state.upgradeMask & UPGRADE_BIT_NOZZLE) !== 0,
      'resonant_nozzle'
    );
  }

  // 13. v0.7 Back Drift Canal Intake Trim (1057, 96) & Phosphorescent Star Map (1127, 120)
  const intakeTrim = worldToScreen(1057, 96);
  if (intakeTrim.visible) {
    const ix = Math.round(intakeTrim.sx);
    const iy = Math.round(intakeTrim.sy);
    ctx.fillStyle = '#7ea4d4';
    ctx.fillRect(ix - 5, iy - 2, 2, 2);
    ctx.fillRect(ix + 4, iy - 2, 2, 2);
    ctx.fillStyle = (animTick & 31) < 16 ? '#7efcff' : '#4fa8d6';
    ctx.fillRect(ix - 5, iy - 3, 2, 1);
    ctx.fillRect(ix + 4, iy - 3, 2, 1);
  }
  const starMap = worldToScreen(1127, 120);
  if (starMap.visible && state.isStrongLit(1127, 120)) {
    const mx = Math.round(starMap.sx);
    const my = Math.round(starMap.sy);
    ctx.fillStyle = (animTick & 15) < 8 ? '#c4ffff' : '#6ef2ff';
    ctx.fillRect(mx - 8, my - 3, 2, 2);
    ctx.fillRect(mx, my - 5, 2, 2);
    ctx.fillRect(mx + 7, my - 2, 2, 2);
    ctx.fillRect(mx - 4, my + 2, 2, 2);
    ctx.fillRect(mx + 4, my + 3, 2, 2);
    ctx.fillStyle = 'rgba(126, 252, 255, 0.45)';
    ctx.fillRect(mx - 6, my - 3, 6, 1);
    ctx.fillRect(mx + 2, my - 4, 5, 1);
    ctx.fillRect(mx - 2, my + 2, 6, 1);
  }
}

export const COMET_DEF: PlanetDefinition = {
  id: 'comet',
  name: '冰彗星',
  shortName: '冰彗星',
  width: COMET_W,
  height: COMET_H,
  gravityScale: 0.35,
  mantleStartY: 233,
  hasAtmosphere: false,
  surfaceAtmoMaxY: -1,
  theme: COMET_THEME,
  build: buildComet,
  createMeta: createCometMeta,
  injectTimeSlice: injectCometTimeSlice,
  updateDynamic: updateCometDynamic,
  renderProps: renderCometProps,
};
