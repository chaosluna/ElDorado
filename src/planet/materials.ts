export const enum Material {
  EMPTY = 0,
  BEDROCK = 1,
  RUIN_STONE = 2,
  SOIL = 3,
  WOOD = 4,
  SAND = 5,
  WATER = 6,
  LAVA = 7,
  THIN_ICE = 8,
  STEAM = 9,
  FIRE = 10,
  GRASS = 11,
  GLASS = 12,
  BASALT = 13,
}

export function isSolidForActor(m: Material): boolean {
  return (
    m === Material.BEDROCK ||
    m === Material.RUIN_STONE ||
    m === Material.SOIL ||
    m === Material.WOOD ||
    m === Material.SAND ||
    m === Material.THIN_ICE ||
    m === Material.GRASS ||
    m === Material.GLASS ||
    m === Material.BASALT
  );
}

export function isAncientProtected(m: Material): boolean {
  return m === Material.BEDROCK || m === Material.RUIN_STONE;
}

export function isVacuumable(m: Material): boolean {
  return m === Material.SAND;
}

export function isMeltable(m: Material): boolean {
  return m === Material.THIN_ICE;
}

export function packABGR(r: number, g: number, b: number, a = 255): number {
  return (
    ((a & 0xff) << 24) |
    ((b & 0xff) << 16) |
    ((g & 0xff) << 8) |
    (r & 0xff)
  ) >>> 0;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Computes crisp packed ABGR color for a pixel cell with organic variation & animation.
 */
export function getMaterialColor(
  mat: Material,
  v: number,
  life: number,
  tick: number,
  wx: number,
  wy: number
): number {
  const n = ((v & 31) - 16); // -16..15 subtle pixel grain

  switch (mat) {
    case Material.BEDROCK: {
      const band = ((wx + wy * 2) & 7) === 0 ? -7 : 0;
      return packABGR(
        clampByte(38 + (n >> 1) + band),
        clampByte(42 + (n >> 1) + band),
        clampByte(56 + (n >> 1) + band)
      );
    }
    case Material.RUIN_STONE: {
      // Carved ancient indigo-slate masonry with faint golden mortar inlay
      const brickEdge = (wy % 6 === 0) || ((wx + ((wy / 6) | 0) * 5) % 10 === 0);
      if (brickEdge) {
        return packABGR(
          clampByte(68 + (n >> 2)),
          clampByte(76 + (n >> 2)),
          clampByte(102 + (n >> 2))
        );
      }
      const goldSpeck = v > 246;
      if (goldSpeck) {
        return packABGR(198, 166, 98);
      }
      return packABGR(
        clampByte(92 + (n >> 1)),
        clampByte(102 + (n >> 1)),
        clampByte(132 + (n >> 1))
      );
    }
    case Material.SOIL: {
      const pebble = v > 235 ? 14 : 0;
      return packABGR(
        clampByte(88 + n + pebble),
        clampByte(66 + (n >> 1) + pebble),
        clampByte(52 + (n >> 1) + pebble)
      );
    }
    case Material.GRASS: {
      return packABGR(
        clampByte(68 + (n >> 1)),
        clampByte(142 + n),
        clampByte(78 + (n >> 1))
      );
    }
    case Material.WOOD: {
      const grain = ((wx + (v & 3)) % 7 === 0) ? -12 : 0;
      return packABGR(
        clampByte(132 + (n >> 1) + grain),
        clampByte(88 + (n >> 1) + grain),
        clampByte(54 + (n >> 2) + grain)
      );
    }
    case Material.SAND: {
      const sparkle = v > 242 ? 22 : 0;
      return packABGR(
        clampByte(222 + n + sparkle),
        clampByte(184 + n + sparkle),
        clampByte(104 + (n >> 1))
      );
    }
    case Material.WATER: {
      const shimmer = (((wx + (tick >> 2) + wy * 3) & 15) === 0) ? 26 : 0;
      return packABGR(
        clampByte(42 + (n >> 2) + shimmer),
        clampByte(152 + (n >> 1) + shimmer),
        clampByte(218 + (n >> 1) + (shimmer >> 1))
      );
    }
    case Material.LAVA: {
      const pulse = Math.sin((tick * 0.12) + wx * 0.25 + wy * 0.2) * 24;
      const hot = v > 200 ? 35 : 0;
      return packABGR(
        clampByte(242 + (pulse >> 1)),
        clampByte(88 + pulse + hot),
        clampByte(24 + (hot >> 1))
      );
    }
    case Material.THIN_ICE: {
      // Brightens and glitters toward white-cyan as melt heat (`life`) rises
      const heatBoost = (life * 0.7) | 0;
      const facet = ((wx - wy + (v & 7)) & 7) === 0 ? 28 : 0;
      return packABGR(
        clampByte(148 + (n >> 2) + facet + heatBoost),
        clampByte(220 + (n >> 2) + (facet >> 1) + (heatBoost >> 1)),
        clampByte(250)
      );
    }
    case Material.STEAM: {
      const fade = Math.min(1, life / 70);
      const c = clampByte(160 + fade * 75 + (n >> 1));
      return packABGR(c, clampByte(c + 10), clampByte(c + 22));
    }
    case Material.FIRE: {
      if (life > 22) {
        return packABGR(255, 240, 145);
      }
      if (life > 11) {
        return packABGR(255, 148 + (n >> 1), 42);
      }
      return packABGR(214, 62, 26);
    }
    case Material.GLASS: {
      const glint = ((wx + wy) % 11 === 0) ? 40 : 0;
      return packABGR(
        clampByte(120 + glint),
        clampByte(192 + glint),
        clampByte(226 + (glint >> 1))
      );
    }
    case Material.BASALT: {
      return packABGR(
        clampByte(54 + (n >> 1)),
        clampByte(52 + (n >> 1)),
        clampByte(62 + (n >> 1))
      );
    }
    default:
      return 0;
  }
}
