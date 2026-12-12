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
  ANCIENT_GATE = 14,
  THICK_ICE = 15,
  CRUMBLING_STONE = 16,
}

export function isSolidForActor(m: Material): boolean {
  return (
    m === Material.BEDROCK ||
    m === Material.RUIN_STONE ||
    m === Material.SOIL ||
    m === Material.WOOD ||
    m === Material.SAND ||
    m === Material.THIN_ICE ||
    m === Material.THICK_ICE ||
    m === Material.GRASS ||
    m === Material.GLASS ||
    m === Material.BASALT ||
    m === Material.ANCIENT_GATE ||
    m === Material.CRUMBLING_STONE
  );
}

export function isAncientProtected(m: Material): boolean {
  return m === Material.BEDROCK || m === Material.RUIN_STONE || m === Material.ANCIENT_GATE;
}

export function isVacuumable(m: Material): boolean {
  return m === Material.SAND;
}

export function isMeltable(m: Material): boolean {
  return m === Material.THIN_ICE;
}

export function isThickIce(m: Material): boolean {
  return m === Material.THICK_ICE;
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
  const n = (v & 31) - 16; // -16..15 subtle pixel grain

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
      const brickEdge = wy % 6 === 0 || (wx + ((wy / 6) | 0) * 5) % 10 === 0;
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
      const grain = (wx + (v & 3)) % 7 === 0 ? -12 : 0;
      return packABGR(
        clampByte(132 + (n >> 1) + grain),
        clampByte(88 + (n >> 1) + grain),
        clampByte(54 + (n >> 2) + grain)
      );
    }
    case Material.SAND: {
      const sparkle = v > 242 ? 22 : 0;
      const char = life > 0 ? life >> 1 : 0;
      return packABGR(
        clampByte(222 + n + sparkle - (char >> 1)),
        clampByte(184 + n + sparkle - char),
        clampByte(104 + (n >> 1) - char)
      );
    }
    case Material.WATER: {
      const shimmer = ((wx + (tick >> 2) + wy * 3) & 15) === 0 ? 26 : 0;
      return packABGR(
        clampByte(42 + (n >> 2) + shimmer),
        clampByte(152 + (n >> 1) + shimmer),
        clampByte(218 + (n >> 1) + (shimmer >> 1))
      );
    }
    case Material.LAVA: {
      const pulse = Math.sin(tick * 0.12 + wx * 0.25 + wy * 0.2) * 24;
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
    case Material.THICK_ICE: {
      // Dense indigo-azure ancient ice; brightens with cyan melt fissures as `life` rises
      const crack = ((wx * 3 + wy * 5 + (v & 7)) & 15) === 0;
      const meltGlow = (life * 1.1) | 0;
      if (crack && life > 10) {
        return packABGR(
          clampByte(115 + meltGlow),
          clampByte(218 + (meltGlow >> 1)),
          255
        );
      }
      const crystal = ((wx - wy) & 7) === 0 ? 18 : 0;
      return packABGR(
        clampByte(64 + (n >> 2) + crystal + (meltGlow >> 1)),
        clampByte(116 + (n >> 1) + crystal + (meltGlow >> 1)),
        clampByte(192 + (n >> 2) + (crystal >> 1))
      );
    }
    case Material.STEAM: {
      const fade = Math.min(1, life / 120);
      const c = clampByte(155 + fade * 82 + (n >> 1));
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
      const glint = (wx + wy) % 11 === 0 ? 40 : 0;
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
    case Material.ANCIENT_GATE: {
      // Luminous cyan-gold ancient energy lattice with subtle vertical harmonic wave
      const wave = Math.sin(tick * 0.14 + wy * 0.32) * 28;
      const bar = wy % 4 === 0 || (wx + ((tick >> 3) & 1)) % 3 === 0;
      if (bar) {
        return packABGR(
          clampByte(110 + (wave >> 1)),
          clampByte(230 + (wave >> 2)),
          clampByte(245)
        );
      }
      return packABGR(
        clampByte(48 + (wave >> 2)),
        clampByte(138 + (wave >> 1)),
        clampByte(178 + (wave >> 2))
      );
    }
    case Material.CRUMBLING_STONE: {
      // Deep violet ancient stone with orange-white glowing lava-erosion fractures as `life` rises 0..100
      const heat = life > 100 ? 100 : life;
      const crack = ((wx * 3 + wy * 5 + (v & 7)) & 15) < (heat > 45 ? 4 : 2);
      if (crack && (heat > 4 || ((wx + wy) & 3) === 0)) {
        const flash = heat >= 78 && ((tick + wx) & 3) === 0 ? 58 : 0;
        return packABGR(
          clampByte(168 + heat * 0.85 + flash),
          clampByte(66 + heat * 1.45 + flash),
          clampByte(30 + (heat > 72 ? (heat - 72) * 6 : 0) + flash)
        );
      }
      const h = heat * 0.01;
      return packABGR(
        clampByte(72 + (n >> 1) + h * 116),
        clampByte(48 + (n >> 2) + h * 48),
        clampByte(100 + (n >> 1) - h * 56)
      );
    }
    default:
      return 0;
  }
}
