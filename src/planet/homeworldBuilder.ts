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
  fillRect(grid, 272, 151, 66, 2, Material.WOOD);
  fillRect(grid, 274, 153, 4, 4, Material.RUIN_STONE);
  fillRect(grid, 332, 153, 4, 4, Material.RUIN_STONE);
  // Leave a playable gap/ramp on east end of bridge so player can drop into water or jump back out
  fillRect(grid, 322, 151, 9, 2, Material.EMPTY);

  // Carve underground Geothermal Cavern below the brook (x = 282..354, y = 174..204)
  fillRect(grid, 284, 174, 68, 29, Material.EMPTY);
  // Protect cavern shell with indestructible RUIN_STONE
  fillRect(grid, 281, 173, 3, 32, Material.RUIN_STONE);
  fillRect(grid, 352, 173, 3, 32, Material.RUIN_STONE);
  fillRect(grid, 281, 203, 74, 5, Material.BEDROCK);

  // Thin ice window in the ceiling separating the brook water above from the lava pool below!
  for (let x = 297; x <= 313; x++) {
    for (let y = 166; y <= 173; y++) {
      grid.set(x, y, Material.THIN_ICE);
    }
  }

  // Glowing Lava Pool inside west cavern basin
  fillRect(grid, 284, 195, 36, 8, Material.LAVA);
  // Raised ancient stone ledge on east side of cavern for Geothermal Stele
  fillRect(grid, 320, 189, 32, 14, Material.RUIN_STONE);

  // Sloped cavern access shaft from surface (x = 342..368), plugged neatly with diggable SAND
  for (let step = 0; step < 36; step++) {
    const sx = 365 - Math.floor(step * 0.55);
    const sy = 152 + step;
    for (let dx = -5; dx <= 5; dx++) {
      if (sy < 189) {
        grid.set(sx + dx, sy, step < 20 ? Material.SAND : Material.EMPTY);
      }
    }
  }
  // Ensure clean open mouth into stele room
  fillRect(grid, 338, 174, 14, 15, Material.EMPTY);

  // 6. Village Observatory (x = 400..544, floor y = 152)
  // Indestructible ancient stone foundation
  fillRect(grid, 398, 152, 148, 10, Material.RUIN_STONE);
  // Clear interior air space
  fillRect(grid, 405, 110, 134, 42, Material.EMPTY);

  // West wall with tall entrance doorway (y = 126..151 open)
  fillRect(grid, 401, 110, 5, 16, Material.RUIN_STONE);
  // Decorative lintel beam
  fillRect(grid, 398, 124, 11, 3, Material.WOOD);

  // East wall with exit doorway (y = 128..151 open so player can wrap through the observatory!)
  fillRect(grid, 538, 110, 5, 18, Material.RUIN_STONE);
  fillRect(grid, 535, 126, 11, 3, Material.WOOD);

  // Observatory roof + arched glass dome over main hall (x = 416..474)
  fillRect(grid, 400, 107, 144, 4, Material.RUIN_STONE);
  // Carve skylight opening & build glass dome
  fillRect(grid, 422, 107, 46, 4, Material.EMPTY);
  for (let dx = -24; dx <= 24; dx++) {
    const archH = Math.round(Math.sqrt(Math.max(0, 24 * 24 - dx * dx)) * 0.65);
    const cx = 445 + dx;
    const cy = 108 - archH;
    grid.set(cx, cy, Material.GLASS);
    grid.set(cx, cy + 1, Material.GLASS);
  }
  // Roof telescope/spire detail
  fillRect(grid, 468, 97, 3, 10, Material.RUIN_STONE);
  fillRect(grid, 470, 96, 9, 2, Material.WOOD);

  // Interior partition wall separating Main Hall from Memory Statue Sanctum
  // Solid RUIN_STONE upper wall + THIN_ICE doorway barrier!
  fillRect(grid, 480, 110, 5, 17, Material.RUIN_STONE);
  fillRect(grid, 480, 127, 5, 25, Material.THIN_ICE);

  // Elevated wooden observation shelf inside main hall
  fillRect(grid, 412, 134, 16, 2, Material.WOOD);
  // Pedestal for Memory Statue in Inner Sanctum
  fillRect(grid, 504, 148, 18, 4, Material.RUIN_STONE);

  // 7. Sand Pile blocking the Observatory West Entrance!
  // Plus a small overhang cliff feeding subtle sand trickle
  fillRect(grid, 384, 102, 15, 4, Material.RUIN_STONE);
  // Pour a substantial golden sand dune completely choking x = 382..424
  for (let y = 114; y < 152; y++) {
    const progress = (y - 114) / 38;
    const halfWidth = Math.round(4 + progress * 21);
    const cx = 401;
    for (let x = cx - halfWidth; x <= cx + halfWidth; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }
  // Extra small sand drift on the east exit threshold
  fillCircle(grid, 544, 148, 8, Material.SAND, true);

  // 8. Ancient Ruin Overlook & Wrap-Around Trail (x = 568..700 -> wraps seamlessly to 0..55)
  // Stepped ancient ruins & playable sand dune terrace
  fillRect(grid, 594, 148, 60, 6, Material.RUIN_STONE);
  // Ancient twin columns flanking Star-Chart Monolith (demonstrating indestructible ruins)
  fillRect(grid, 600, 122, 5, 26, Material.RUIN_STONE);
  fillRect(grid, 643, 122, 5, 26, Material.RUIN_STONE);
  fillRect(grid, 598, 119, 52, 4, Material.RUIN_STONE);
  // Playable golden sand heap on east slope for building ramps / testing physics
  fillCircle(grid, 672, 148, 10, Material.SAND, true);

  // Settle initial falling sand/water slightly (45 frames) so map starts looking completely natural!
  for (let i = 0; i < 45; i++) {
    grid.step();
  }

  // Re-ensure west entrance is firmly sealed by sand after settling
  for (let y = 128; y < 152; y++) {
    for (let x = 394; x <= 410; x++) {
      if (grid.get(x, y) === Material.EMPTY) {
        grid.set(x, y, Material.SAND);
      }
    }
  }

  const interactables: PlanetInteractable[] = [
    {
      id: 'campfire',
      kind: 'campfire',
      x: 104,
      y: 154,
      radius: 20,
      title: '营地篝火',
    },
    {
      id: 'npc_ela',
      kind: 'npc_ela',
      x: 126,
      y: 156,
      radius: 22,
      title: '领航员 艾拉',
    },
    {
      id: 'ship',
      kind: 'ship',
      x: 205,
      y: 148,
      radius: 28,
      title: '黄金乡号飞船',
    },
    {
      id: 'geothermal_stele',
      kind: 'geothermal_stele',
      x: 334,
      y: 189,
      radius: 20,
      title: '古代相变石碑',
    },
    {
      id: 'code_terminal',
      kind: 'code_terminal',
      x: 446,
      y: 152,
      radius: 22,
      title: '发射密码终端',
    },
    {
      id: 'memory_statue',
      kind: 'memory_statue',
      x: 513,
      y: 148,
      radius: 24,
      title: '古代记忆雕像',
    },
    {
      id: 'ruin_chronicle',
      kind: 'ruin_chronicle',
      x: 624,
      y: 148,
      radius: 22,
      title: '太阳系星图残碑',
    },
  ];

  const lanterns = [
    { x: 64, y: surfaceY[64] },
    { x: 156, y: surfaceY[156] },
    { x: 262, y: surfaceY[262] },
    { x: 374, y: surfaceY[374] },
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
