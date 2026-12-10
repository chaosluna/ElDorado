import { CellularGrid } from './cellularGrid';
import { Material } from './materials';

export type InteractableKind =
  | 'campfire'
  | 'npc_ela'
  | 'ship'
  | 'geothermal_stele'
  | 'code_terminal'
  | 'memory_statue'
  | 'ruin_chronicle';

export interface PlanetInteractable {
  id: string;
  kind: InteractableKind;
  x: number;
  y: number; // ground contact y
  radius: number;
  title: string;
}

export interface OxygenVent {
  id: string;
  x: number;
  y: number;
  radius: number;
  label: string;
}

export interface HomeworldMeta {
  width: number;
  height: number;
  spawnX: number;
  spawnY: number;
  campfireX: number;
  campfireY: number;
  shipX: number;
  shipY: number;
  sandFissureX: number;
  sandFissureY: number;
  springX: number;
  springY: number;
  eastGateRect: { x: number; y: number; w: number; h: number };
  oxygenVents: OxygenVent[];
  lanterns: Array<{ x: number; y: number }>;
  trees: Array<{ x: number; y: number; height: number }>;
  interactables: PlanetInteractable[];
}

export const HOMEWORLD_W = 720;
export const HOMEWORLD_H = 224;

function fillRect(
  grid: CellularGrid,
  x0: number,
  y0: number,
  w: number,
  h: number,
  mat: Material
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      grid.set(x, y, mat);
    }
  }
}

function fillCircle(
  grid: CellularGrid,
  cx: number,
  cy: number,
  r: number,
  mat: Material,
  onlyEmpty = false
): void {
  const r2 = r * r;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r2) {
        const x = cx + dx;
        const y = cy + dy;
        if (!onlyEmpty || grid.get(x, y) === Material.EMPTY) {
          grid.set(x, y, mat);
        }
      }
    }
  }
}

/**
 * Builds the seamless horizontally wrapping Homeworld ("壁炉星") pixel map.
 */
export function buildHomeworld(grid: CellularGrid): HomeworldMeta {
  grid.clear();
  const w = grid.width;
  const h = grid.height;

  // 1. Periodic seamless surface elevation function
  const surfaceY = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const theta = (x / w) * Math.PI * 2;
    let y = 155 + Math.sin(theta) * 5 + Math.cos(theta * 2) * 3.5 + Math.sin(theta * 3) * 1.5;

    // Gentle flattening around key architectural zones
    if (x >= 56 && x <= 144) {
      y = lerpZone(x, 56, 144, 14, y, 156); // Campfire meadow
    } else if (x >= 166 && x <= 246) {
      y = lerpZone(x, 166, 246, 12, y, 154); // Launch pad
    } else if (x >= 382 && x <= 558) {
      y = lerpZone(x, 382, 558, 14, y, 152); // Observatory plateau
    } else if (x >= 594 && x <= 656) {
      y = lerpZone(x, 594, 656, 12, y, 148); // Ruin overlook
    }

    surfaceY[x] = Math.round(y);
  }

  // 2. Fill planetary strata: Grass -> Soil -> Bedrock core
  for (let x = 0; x < w; x++) {
    const sy = surfaceY[x];
    for (let y = sy; y < h; y++) {
      if (y >= h - 14 + ((Math.sin((x / w) * Math.PI * 10) * 2) | 0)) {
        grid.set(x, y, Material.BEDROCK);
      } else if (y === sy || y === sy + 1) {
        grid.set(x, y, Material.GRASS);
      } else {
        grid.set(x, y, Material.SOIL);
      }
    }
  }

  // 3. Campfire Meadow details (x = 104, y = 156)
  fillRect(grid, 96, 155, 17, 3, Material.RUIN_STONE); // Hearth stone ring base
  fillRect(grid, 99, 154, 11, 2, Material.WOOD); // Campfire logs
  fillRect(grid, 72, 154, 10, 2, Material.WOOD); // Wooden bench left

  // 4. Launch Pad & Steps (x = 176..234, deck y = 149)
  fillRect(grid, 176, 149, 58, 6, Material.RUIN_STONE);
  fillRect(grid, 182, 148, 46, 1, Material.WOOD); // Timber landing deck
  // Smooth access stairs left & right
  fillRect(grid, 171, 151, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 167, 153, 4, 3, Material.RUIN_STONE);
  fillRect(grid, 234, 151, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 239, 153, 4, 3, Material.RUIN_STONE);

  // 5. Crystal Brook & Underground Geothermal Cavern (x = 274..358)
  // Carve brook basin
  for (let x = 278; x <= 332; x++) {
    const distFromCenter = Math.abs(x - 305) / 27;
    const basinDepth = Math.round((1 - distFromCenter * distFromCenter) * 14);
    const floorY = 154 + basinDepth;
    for (let y = 148; y < floorY; y++) {
      grid.set(x, y, y >= 156 ? Material.WATER : Material.EMPTY);
    }
    // Stone liner beneath brook
    grid.set(x, floorY, Material.RUIN_STONE);
    grid.set(x, floorY + 1, Material.RUIN_STONE);
  }

  // Footbridge arching over the brook so surface crossing is effortless
  fillRect(grid, 272, 151, 50, 2, Material.WOOD);
  fillRect(grid, 274, 153, 4, 4, Material.RUIN_STONE);
  fillRect(grid, 332, 153, 5, 4, Material.RUIN_STONE);
  fillRect(grid, 332, 152, 6, 1, Material.WOOD); // Smooth east landing without overhang lip

  // Carve underground Geothermal Cavern below the brook (x = 284..371, y = 173..206)
  // Ledge at y = 194 gives 21px vertical headroom (astronaut height = 14px)
  fillRect(grid, 284, 173, 88, 34, Material.EMPTY);
  // Protect cavern shell with indestructible RUIN_STONE & BEDROCK
  fillRect(grid, 281, 172, 3, 37, Material.RUIN_STONE);
  fillRect(grid, 372, 172, 3, 37, Material.RUIN_STONE);
  fillRect(grid, 281, 207, 94, 6, Material.BEDROCK);

  // Thin ice window in the ceiling separating the brook water above from the lava pool below!
  for (let x = 297; x <= 313; x++) {
    for (let y = 166; y <= 172; y++) {
      grid.set(x, y, Material.THIN_ICE);
    }
  }

  // Glowing Lava Pool inside west cavern basin
  fillRect(grid, 284, 199, 36, 8, Material.LAVA);
  // Raised ancient stone ledge on east side of cavern for Geothermal Stele & Cavern Oxygen Vent
  fillRect(grid, 320, 194, 52, 13, Material.RUIN_STONE);

  // Wide, gently sloped cavern access shaft (effective horizontal clearance >= 20px over any 14px band)
  for (let sy = 148; sy < 194; sy++) {
    const dy = Math.max(0, sy - 150);
    const leftX = 346 - Math.floor(dy * 0.2);
    const rightX = 371 - Math.floor(dy * 0.05);
    for (let x = leftX; x <= rightX; x++) {
      grid.set(x, sy, Material.EMPTY);
    }
  }
  // Ensure wide open throat into the stele chamber
  fillRect(grid, 338, 173, 28, 21, Material.EMPTY);

  // Natural climbable ancient stone ledges on the east wall of the shaft (for easy return even without jetpack)
  // Open shaft to the left of these ledges remains >= 20px wide!
  fillRect(grid, 364, 178, 8, 3, Material.RUIN_STONE); // Mid-shaft oxygen vent step (16px above cavern floor)
  fillRect(grid, 367, 164, 6, 3, Material.RUIN_STONE); // Upper shaft return step (14px above mid-step, 12px below surface)

  // Diggable golden sand drift partially plugging the cave mouth & throat (~200 grains, easy to clear)
  for (let y = 179; y < 194; y++) {
    const progress = (y - 179) / 15;
    const halfW = Math.round(4 + progress * 6);
    const cx = 353;
    for (let x = cx - halfW; x <= cx + halfW; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }
  // Light surface sand marking the cave opening rim
  fillCircle(grid, 345, 152, 4, Material.SAND, true);

  // 6. Village Observatory (x = 398..545, floor y = 152)
  // Indestructible ancient stone foundation
  fillRect(grid, 398, 152, 148, 10, Material.RUIN_STONE);
  // Clear interior air space
  fillRect(grid, 405, 111, 134, 41, Material.EMPTY);

  // West wall with tall entrance doorway (y = 126..151 open)
  fillRect(grid, 401, 110, 5, 16, Material.RUIN_STONE);
  // Decorative lintel beam
  fillRect(grid, 398, 124, 11, 3, Material.WOOD);

  // East wall: completely sealed with indestructible RUIN_STONE until unlocked from inside via Memory Statue!
  const eastGateRect = { x: 538, y: 128, w: 5, h: 24 };
  fillRect(grid, 538, 110, 5, 18, Material.RUIN_STONE);
  fillRect(grid, 535, 126, 11, 3, Material.WOOD);
  fillRect(grid, eastGateRect.x, eastGateRect.y, eastGateRect.w, eastGateRect.h, Material.RUIN_STONE);

  // Completely sealed indestructible RUIN_STONE roof (prevents any roof bypass / cheese)
  fillRect(grid, 398, 107, 148, 4, Material.RUIN_STONE);
  // Decorative arched glass dome mounted above the sealed roof
  for (let dx = -24; dx <= 24; dx++) {
    const archH = Math.round(Math.sqrt(Math.max(0, 24 * 24 - dx * dx)) * 0.65);
    const cx = 445 + dx;
    const cy = 107 - archH;
    for (let y = cy; y <= Math.min(106, cy + 2); y++) {
      grid.set(cx, y, Material.GLASS);
    }
  }
  fillRect(grid, 420, 104, 3, 4, Material.RUIN_STONE);
  fillRect(grid, 468, 104, 3, 4, Material.RUIN_STONE);
  // Roof telescope/spire detail
  fillRect(grid, 468, 97, 3, 10, Material.RUIN_STONE);
  fillRect(grid, 470, 96, 9, 2, Material.WOOD);

  // Exterior stone terrace steps on east wall so player can optionally hop over the sealed roof when circling the planet
  fillRect(grid, 546, 140, 6, 3, Material.RUIN_STONE);
  fillRect(grid, 546, 125, 6, 3, Material.RUIN_STONE);

  // Interior partition wall separating Main Hall from Memory Statue Sanctum
  // Solid RUIN_STONE upper wall + THIN_ICE doorway barrier!
  fillRect(grid, 480, 111, 5, 16, Material.RUIN_STONE);
  fillRect(grid, 480, 127, 5, 25, Material.THIN_ICE);

  // Elevated wooden observation shelf inside main hall
  fillRect(grid, 412, 134, 16, 2, Material.WOOD);
  // Pedestal for Memory Statue in Inner Sanctum with smooth 2px side steps
  fillRect(grid, 504, 148, 18, 4, Material.RUIN_STONE);
  fillRect(grid, 501, 150, 3, 2, Material.RUIN_STONE);
  fillRect(grid, 522, 150, 3, 2, Material.RUIN_STONE);

  // 7. Sand Pile blocking the Observatory West Entrance!
  // Balanced (~430-490 grains) so a single continuous vacuum pass with the 900-cap gun clears it smoothly
  fillRect(grid, 384, 102, 15, 4, Material.RUIN_STONE);
  for (let y = 123; y < 152; y++) {
    const progress = (y - 123) / 29;
    const halfWidth = Math.round(4 + progress * 11);
    const cx = 402;
    for (let x = cx - halfWidth; x <= cx + halfWidth; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  // 8. Ancient Ruin Overlook & Wrap-Around Trail (x = 568..700 -> wraps seamlessly to 0..55)
  // Open-sided ancient pavilion so Star-Chart Monolith (x = 624) is 100% walkable from both west & east!
  fillRect(grid, 594, 148, 60, 6, Material.RUIN_STONE);
  // Low decorative stone plinths (2px tall, effortless auto step-up) & elevated ancient lintel roof
  fillRect(grid, 598, 146, 6, 2, Material.RUIN_STONE);
  fillRect(grid, 644, 146, 6, 2, Material.RUIN_STONE);
  fillRect(grid, 600, 122, 5, 5, Material.RUIN_STONE); // Left upper capital (open doorway y=127..145 = 19px tall)
  fillRect(grid, 643, 122, 5, 5, Material.RUIN_STONE); // Right upper capital
  fillRect(grid, 598, 119, 52, 4, Material.RUIN_STONE);
  // Playable golden sand heap on east slope for building ramps / testing physics
  fillCircle(grid, 672, 148, 10, Material.SAND, true);

  // Settle initial falling sand/water slightly (45 frames) so map starts looking completely natural!
  for (let i = 0; i < 45; i++) {
    grid.step();
  }

  // Re-ensure west entrance is firmly sealed by sand after settling (no walking/jumping through gap)
  for (let y = 126; y < 152; y++) {
    for (let x = 399; x <= 407; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  const oxygenVents: OxygenVent[] = [
    {
      id: 'vent_shaft',
      x: 368,
      y: 178,
      radius: 24,
      label: '古代通风口 · 斜井阶台',
    },
    {
      id: 'vent_cavern',
      x: 344,
      y: 194,
      radius: 24,
      label: '古代补氧晶簇 · 地热腔',
    },
  ];

  const interactables: PlanetInteractable[] = [
    {
      id: 'campfire',
      kind: 'campfire',
      x: 104,
      y: 154,
      radius: 24,
      title: '营地篝火',
    },
    {
      id: 'npc_ela',
      kind: 'npc_ela',
      x: 126,
      y: 156,
      radius: 24,
      title: '领航员 艾拉',
    },
    {
      id: 'ship',
      kind: 'ship',
      x: 205,
      y: 148,
      radius: 30,
      title: '黄金乡号飞船',
    },
    {
      id: 'geothermal_stele',
      kind: 'geothermal_stele',
      x: 334,
      y: 194,
      radius: 24,
      title: '古代相变石碑',
    },
    {
      id: 'code_terminal',
      kind: 'code_terminal',
      x: 446,
      y: 152,
      radius: 24,
      title: '发射密码终端',
    },
    {
      id: 'memory_statue',
      kind: 'memory_statue',
      x: 513,
      y: 148,
      radius: 26,
      title: '古代记忆雕像',
    },
    {
      id: 'ruin_chronicle',
      kind: 'ruin_chronicle',
      x: 624,
      y: 148,
      radius: 24,
      title: '太阳系星图残碑',
    },
  ];

  const lanterns = [
    { x: 64, y: surfaceY[64] },
    { x: 156, y: surfaceY[156] },
    { x: 262, y: surfaceY[262] },
    { x: 378, y: surfaceY[378] },
    { x: 564, y: surfaceY[564] },
    { x: 688, y: surfaceY[688] },
    { x: 18, y: surfaceY[18] },
  ];

  const trees = [
    { x: 40, y: surfaceY[40], height: 22 },
    { x: 52, y: surfaceY[52], height: 17 },
    { x: 146, y: surfaceY[146], height: 20 },
    { x: 254, y: surfaceY[254], height: 18 },
    { x: 576, y: surfaceY[576], height: 21 },
    { x: 704, y: surfaceY[704], height: 19 },
  ];

  return {
    width: w,
    height: h,
    spawnX: 84,
    spawnY: 155,
    campfireX: 104,
    campfireY: 153,
    shipX: 205,
    shipY: 148,
    sandFissureX: 392,
    sandFissureY: 107,
    springX: 284,
    springY: 153,
    eastGateRect,
    oxygenVents,
    lanterns,
    trees,
    interactables,
  };
}

function lerpZone(
  x: number,
  start: number,
  end: number,
  blend: number,
  original: number,
  target: number
): number {
  let t = 1;
  if (x < start + blend) {
    t = Math.max(0, (x - start) / blend);
  } else if (x > end - blend) {
    t = Math.max(0, (end - x) / blend);
  }
  const smooth = t * t * (3 - 2 * t);
  return original * (1 - smooth) + target * smooth;
}
