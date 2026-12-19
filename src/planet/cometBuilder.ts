import { LOOP_DURATION_SECONDS } from '../core/types';
import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import { Material } from './materials';
import { drawHollowStele, drawRadialGlow, fillGridRect as fillRect, lerpZone, syncAllDoorsToGrid } from './mechanisms';
import {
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
export const COMET_H = 448;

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
    // Front [0, 560) keeps exact v0.5 wave (0px displacement); back [560, 1280) spans 720px with matched value & slope at 560 and 1280 <-> 0
    const theta = x < 560 ? (x / 560) * Math.PI * 2 : ((x - 560) / (w - 560)) * Math.PI * 2;
    let y = 96 + Math.sin(theta * 2) * 3 + Math.cos(theta * 3) * 1.5;
    if (x >= 46 && x <= 296) {
      y = lerpZone(x, 46, 296, 14, y, 96); // Landing pad, observatory & North Fissure plateau
    } else if (x >= 488 && x <= 540) {
      y = lerpZone(x, 488, 540, 10, y, 96); // East sanctuary return terrace
    } else if (x >= 816 && x <= 994) {
      y = lerpZone(x, 816, 994, 16, y, 96); // Back continent: Eternal-Night Dark-Side Star Observatory
    } else if (x >= 1010 && x <= 1220) {
      y = lerpZone(x, 1010, 1220, 14, y, 96); // Back continent: 0.35G floating-ice glide return plain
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
    mkVent('vent_comet_mantle', 228, 304, 24, '古代补氧晶簇 · 极寒深冰渊'),
    mkVent('vent_comet_back', 896, 96, 24, '古代补氧晶簇 · 暗面星象台'),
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
  ];

  const doors = [
    mkDoor('comet_sanctuary_exit', 482, 80, 4, 24, [], 'AND', true),
    mkDoor('comet_hydro_steam_gate', 100, 176, 4, 28, ['comet_hydro_sensor', 'comet_steam_sensor']),
  ];

  const interactables = [
    mkInteract('ship', 82, 96, 30, '黄金乡号飞船'),
    mkInteract('comet_obs_stele', 144, 96, 24, '冰壳观测台终端'),
    mkInteract('comet_freq_stele', 418, 104, 24, '霜轨频率碑（✦-82）'),
    mkInteract('echo_core_console', 452, 104, 26, '恒星回响调谐核心'),
    mkInteract('comet_hollow_archive', 72, 204, 24, '寒核密室 · 碎空潮汐档案碑'),
    mkInteract('comet_core_stele', 936, 96, 24, '永夜暗面星象台 · 索伦暗面碑'),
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
    coreTransitZone: {
      bandTopY: 373,
      triggerY: 434,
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
 * Builds Ice Comet ("冰彗星 · 寒核裂隙", 1280 x 448, 0.35G) at t = 0s (aphelion, frozen sealed).
 * Front hemisphere [0, 560) x [0, 232] is 100% zero-displacement; L3 deep ice abyss (y=233..372)
 * connects through L4 ice-blue core band (y=373..434) to back continent "永夜暗面星象台".
 * Strictly obeys geometry redlines: horizontal headroom >= 20px, vertical shafts >= 18px, sloped/antipode >= 24px.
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

  // 12. v0.6 Front Deep Ice Well & L3 Extreme-Cold Ice Abyss (95% dark, y = 233..372) + L4 Ice-Blue Core (y = 373..447)
  // Meltable THIN_ICE hatch flush in Core West Safe Ledge floor (x = 216..240, y = 204..208 -> 25px wide; 18px stone barrier from Lava Sea x=259!)
  fr(216, 204, 25, 5, Material.THIN_ICE);
  // Protective indestructible lining flanking the upper ice well throat (insulates from Lava Sea)
  fr(212, 209, 4, 28, Material.RUIN_STONE);
  fr(241, 209, 4, 28, Material.RUIN_STONE);
  // Open upper deep-ice shaft (x = 216..240, y = 209..279 -> 25px wide >= 18px!)
  fr(216, 209, 25, 71, Material.EMPTY);
  fr(216, 236, 5, 2, Material.RUIN_STONE); // Climb ledge 1 (20px clear shaft)
  fr(236, 260, 5, 2, Material.RUIN_STONE); // Climb ledge 2 (20px clear shaft)

  // Mid L3 Deep Ice Abyss cavern (x = 196..266, y = 280..332; 95% pitch-dark)
  fr(196, 280, 71, 53, Material.EMPTY);
  // Safe platform holding `vent_comet_mantle` (228, 304) with 24px headroom above & below, 25px open drop east!
  fr(214, 304, 28, 4, Material.RUIN_STONE);
  // Shallow recessed frost-melt catch pan on west floor so melted hatch water stays <= 2px deep
  fr(198, 333, 16, 3, Material.EMPTY);

  // Lower L3 descent shaft + L4 Ice-Blue Microgravity Core Cavity (x = 216..242, y = 332..447 -> 27px wide >= 24px!)
  // Maps cleanly via +640 antipode shift directly into back rising ice well x = 856..882 (zero solid-rock overlap!)
  fr(216, 332, 27, 116, Material.EMPTY);
  fr(216, 356, 4, 2, Material.RUIN_STONE);
  fr(239, 380, 4, 2, Material.RUIN_STONE);

  // 13. v0.6 Back Continent "永夜暗面星象台" (x = 640..1279) & Antipodal Rising Ice Well (x = 856..882)
  // L4 open antipodal receiver (x = 856..882, y = 360..447 -> 27px wide, 100% open air, exact antipode of 216..242!)
  fr(856, 360, 27, 88, Material.EMPTY);
  // Widened L3/L2 climbable rising ice well (x = 852..886, y = 96..360) with alternating 5px ledges every 28px -> 25px clear center!
  fr(852, 96, 35, 265, Material.EMPTY);
  for (let ly = 352, side = 0; ly >= 120; ly -= 28, side ^= 1) {
    fr(side === 0 ? 852 : 882, ly, 5, 2, Material.RUIN_STONE);
  }
  // Keep well mouth crisp & open at surface y = 96 (x = 856..882)
  fr(856, 94, 27, 8, Material.EMPTY);

  // Eternal-Night Dark-Side Star Observatory terraces flanking well mouth (y = 96)
  fr(832, 96, 24, 6, Material.RUIN_STONE); // West terrace pad
  fr(828, 98, 4, 4, Material.RUIN_STONE);
  fr(883, 96, 95, 6, Material.RUIN_STONE); // East observatory pad holding vent_comet_back (896,96) & comet_core_stele (936,96)
  fr(978, 98, 4, 4, Material.RUIN_STONE);

  // Scenic 0.35G floating ice stepping terraces east of observatory (all >= 23px headroom above y=96 surface -> smooth glide OR ground walk to x=1280->0!)
  const floatSteps: readonly [number, number, number][] = [
    [1008, 72, 24],
    [1062, 66, 28],
    [1120, 68, 28],
    [1178, 73, 24],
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
  for (let x = 1228; x < 1274; x++) {
    const sy = surfaceY[x];
    if ((x & 3) !== 0) grid.set(x, sy - 1, Material.THIN_ICE);
  }

  // Create metadata & seal the Sanctuary East Exit Gate (opens once player reaches Sanctuary inside!)
  const meta = createCometMeta();
  syncAllDoorsToGrid(grid, meta.doors);

  // Brief settle (16 frames at 0.35G) so lava pool settles smoothly before snapshot caching
  grid.wakeAllChunks();
  for (let i = 0; i < 16; i++) {
    grid.step(0, 0.35);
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

    // Silent 14-tick settle at 0.35G so injected meltwater levels naturally inside the reservoir (< 8ms on 1280x448)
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
