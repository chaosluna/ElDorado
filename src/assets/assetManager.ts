import type { EllaEmotion } from '../core/types';
import type { PlanetId } from '../planet/planetTypes';

export type SpriteEntityKey = 'astronaut' | 'ella' | 'ship' | 'statue';
export type MusicTrackId = 'title' | 'surface' | 'abyss' | 'space';
export type CgArtKey = 'supernova' | 'ending_true';
export type FoleySfxId =
  | 'sfx_slice_in'
  | 'sfx_slice_out'
  | 'sfx_slice_blocked'
  | 'sfx_footstep_earth'
  | 'sfx_footstep_crystal'
  | 'sfx_seal_unlock'
  | 'sfx_jetpack_ignite'
  | 'sfx_item_pickup';

export type PropIconId =
  | 'planet_homeworld'
  | 'planet_hourglass'
  | 'planet_comet'
  | 'planet_hollow'
  | 'seal_hearth'
  | 'seal_hourglass'
  | 'seal_comet'
  | 'seal_hollow'
  | 'item_thruster'
  | 'item_fuel_cell'
  | 'item_echo_key';

export interface SpriteFrameRect { x: number; y: number; w: number; h: number }
export interface SpriteAnchor { x?: number; y?: number; nx?: number; ny?: number }
export interface SpriteAnimationDef {
  frames: ReadonlyArray<string | number | SpriteFrameRect>;
  fps?: number;
  loop?: boolean;
  mirrorable?: boolean;
  anchor?: SpriteAnchor;
}
export interface SpriteAtlasData {
  image?: string;
  size?: { w: number; h: number };
  frameSize?: { w: number; h: number };
  anchor?: SpriteAnchor;
  meta?: { image?: string; size?: { w: number; h: number } };
  frames?:
    | Record<string, SpriteFrameRect | { frame: SpriteFrameRect }>
    | ReadonlyArray<(SpriteFrameRect & { filename?: string; name?: string }) | { filename?: string; name?: string; frame: SpriteFrameRect }>;
  animations?: Record<string, ReadonlyArray<string | number | SpriteFrameRect> | SpriteAnimationDef>;
}
export interface LoadedSpriteAtlas { image: HTMLImageElement; atlas: SpriteAtlasData }
type ManifestRef = string | { path?: string; atlas?: string };
export interface AssetManifest {
  version?: string | number;
  sprites?: Record<string, ManifestRef | undefined>;
  art?: Record<string, ManifestRef | Record<string, ManifestRef> | undefined>;
  music?: Record<string, ManifestRef>;
  voice?: Record<string, ManifestRef>;
  sfx?: Record<string, ManifestRef>;
  audio?: { music?: Record<string, ManifestRef>; voice?: Record<string, ManifestRef>; sfx?: Record<string, ManifestRef> };
}

const MUSIC_KEYS: Record<MusicTrackId, string> = {
  title: 'bgm_title',
  surface: 'bgm_surface',
  abyss: 'bgm_depth',
  space: 'bgm_space',
};
const PORTRAIT_KEYS: Record<EllaEmotion, string> = {
  neutral: 'ella_portrait',
  happy: 'ella_portrait_happy',
  worried: 'ella_portrait_worried',
  ponder: 'ella_portrait_ponder',
};
const CG_KEYS: Record<CgArtKey, string> = {
  supernova: 'cg_supernova',
  ending_true: 'cg_ending_true',
};
const SPRITE_ALIASES: Record<SpriteEntityKey, readonly string[]> = {
  astronaut: ['astronaut'],
  ella: ['ella'],
  ship: ['ship', 'ship_explorer'],
  statue: ['statue', 'statue_memory'],
};
export const ALL_FOLEY_SFX_IDS: readonly FoleySfxId[] = [
  'sfx_slice_in',
  'sfx_slice_out',
  'sfx_slice_blocked',
  'sfx_footstep_earth',
  'sfx_footstep_crystal',
  'sfx_seal_unlock',
  'sfx_jetpack_ignite',
  'sfx_item_pickup',
];

const pickPath = (ref: unknown): string | undefined =>
  typeof ref === 'string'
    ? ref
    : ref && typeof ref === 'object' && typeof (ref as { path?: unknown }).path === 'string'
      ? (ref as { path: string }).path
      : undefined;

const norm = (p: string): string => {
  const cleaned = p
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/^public\//, '')
    .replace(/^\/+/, '');
  return cleaned.startsWith('assets/') ? `./${cleaned}` : `./assets/${cleaned}`;
};

const loadImg = (url: string): Promise<HTMLImageElement | null> =>
  typeof Image === 'undefined'
    ? Promise.resolve(null)
    : new Promise((res) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => res(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
        img.onerror = () => res(null);
        try { img.src = url; } catch { res(null); }
      });

const fetchSafe = async <T>(url: string, asBuf: boolean): Promise<T | null> => {
  if (typeof fetch !== 'function') return null;
  try {
    const r = await fetch(url, { cache: 'force-cache' });
    if (!r.ok) return null;
    if (asBuf) {
      const b = await r.arrayBuffer();
      return (b.byteLength > 0 ? b : null) as T | null;
    }
    return (await r.json()) as T;
  } catch {
    return null;
  }
};

export function createAssetManager() {
  let manifest: AssetManifest | null = null;
  let mfReady = false;
  let mfTask: Promise<AssetManifest | null> | null = null;

  const sprites = new Map<SpriteEntityKey, LoadedSpriteAtlas | null>();
  const spriteBusy = new Set<SpriteEntityKey>();
  const imgs = new Map<string, HTMLImageElement | null>();
  const imgBusy = new Set<string>();
  const audioBufs = new Map<string, AudioBuffer | null>();
  const audioBusy = new Map<string, Promise<AudioBuffer | null>>();

  const ensureManifest = () =>
    mfReady
      ? Promise.resolve(manifest)
      : (mfTask ??= fetchSafe<AssetManifest>('./assets/manifest.json', false).then((d) => {
          manifest = d;
          mfReady = true;
          return d;
        }));

  function reqImg(key: string, urlFn: (m: AssetManifest | null) => string): void {
    if (imgs.has(key) || imgBusy.has(key) || typeof window === 'undefined') return;
    imgBusy.add(key);
    void ensureManifest()
      .then((m) => loadImg(norm(urlFn(m))))
      .then((img) => imgs.set(key, img), () => imgs.set(key, null))
      .finally(() => imgBusy.delete(key));
  }

  function reqSprite(key: SpriteEntityKey): void {
    if (sprites.has(key) || spriteBusy.has(key) || typeof window === 'undefined') return;
    spriteBusy.add(key);
    void ensureManifest()
      .then(async (m) => {
        let ref: ManifestRef | undefined;
        for (const alias of SPRITE_ALIASES[key]) {
          if (m?.sprites?.[alias]) { ref = m.sprites[alias]; break; }
        }
        const refObj = ref && typeof ref === 'object' ? ref : undefined;
        const refStr = typeof ref === 'string' ? ref : undefined;
        const explicitAtlas = refObj?.atlas ?? (refStr?.endsWith('.json') ? refStr : undefined);
        const explicitImg = refObj?.path ?? (refStr && !refStr.endsWith('.json') ? refStr : undefined);

        if (explicitImg && !explicitAtlas) {
          const image = await loadImg(norm(explicitImg));
          if (!image) { sprites.set(key, null); return; }
          const ny = key === 'ship' ? 0.93 : key === 'statue' ? 0.95 : 0.96;
          const atlas: SpriteAtlasData = {
            image: explicitImg,
            anchor: { nx: 0.5, ny },
            animations: {
              idle: { fps: 1, loop: true, mirrorable: true, anchor: { nx: 0.5, ny }, frames: [{ x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight }] },
            },
          };
          sprites.set(key, { image, atlas });
          return;
        }

        const jsonUrl = norm(explicitAtlas ?? `./assets/sprites/${key}_atlas.json`);
        const atlas = await fetchSafe<SpriteAtlasData>(jsonUrl, false);
        const rawImg = explicitImg ?? atlas?.image ?? atlas?.meta?.image;
        if (!atlas || !rawImg) { sprites.set(key, null); return; }
        const slash = jsonUrl.lastIndexOf('/');
        const imgUrl = rawImg.includes('/') ? norm(rawImg) : `${slash >= 0 ? jsonUrl.slice(0, slash + 1) : './assets/sprites/'}${rawImg}`;
        const image = await loadImg(imgUrl);
        sprites.set(key, image ? { image, atlas } : null);
      })
      .catch(() => sprites.set(key, null))
      .finally(() => spriteBusy.delete(key));
  }

  function loadAudio(cacheKey: string, urlFn: (m: AssetManifest | null) => string, ctx: AudioContext): Promise<AudioBuffer | null> {
    if (audioBufs.has(cacheKey)) return Promise.resolve(audioBufs.get(cacheKey) ?? null);
    const pending = audioBusy.get(cacheKey);
    if (pending) return pending;
    const task = ensureManifest()
      .then(async (m) => {
        const raw = await fetchSafe<ArrayBuffer>(norm(urlFn(m)), true);
        if (!raw) return null;
        try { return await ctx.decodeAudioData(raw.slice(0)); } catch { return null; }
      })
      .catch(() => null)
      .then((buf) => { audioBufs.set(cacheKey, buf); audioBusy.delete(cacheKey); return buf; });
    audioBusy.set(cacheKey, task);
    return task;
  }

  const getImg = (key: string, urlFn: (m: AssetManifest | null) => string) => {
    if (!imgs.has(key)) { reqImg(key, urlFn); return null; }
    return imgs.get(key) ?? null;
  };

  const resolveArt = (m: AssetManifest | null, flatKey: string, nestedGroup: string, nestedKey: string, fallback: string) =>
    pickPath(m?.art?.[flatKey]) ?? pickPath((m?.art?.[nestedGroup] as Record<string, ManifestRef> | undefined)?.[nestedKey]) ?? fallback;

  function getPortrait(emotion: EllaEmotion = 'neutral'): HTMLImageElement | null {
    const artKey = PORTRAIT_KEYS[emotion] ?? 'ella_portrait';
    const primary = getImg(`p:${emotion}`, (m) => resolveArt(m, artKey, 'portraits', emotion, `./assets/art/${artKey}.webp`));
    if (primary && primary.complete && primary.naturalWidth > 0) return primary;
    if (emotion !== 'neutral') {
      const base = getImg('p:neutral', (m) => resolveArt(m, 'ella_portrait', 'portraits', 'ella', './assets/art/ella_portrait.webp'));
      if (base && base.complete && base.naturalWidth > 0) return base;
    }
    return primary;
  }

  return {
    primeAll() {
      if (typeof window === 'undefined') return;
      void ensureManifest().then(() => {
        (['astronaut', 'ella', 'ship', 'statue'] as const).forEach(reqSprite);
        (['neutral', 'happy', 'worried', 'ponder'] as const).forEach((em) => {
          const artKey = PORTRAIT_KEYS[em];
          reqImg(`p:${em}`, (m) => resolveArt(m, artKey, 'portraits', em, `./assets/art/${artKey}.webp`));
        });
        reqImg('title', (m) => resolveArt(m, 'title_bg', 'title', 'title', './assets/art/title_bg.webp'));
        reqImg('bg:homeworld', (m) => resolveArt(m, 'bg_homeworld', 'parallax', 'homeworld', './assets/art/bg_homeworld.webp'));
        reqImg('cg:supernova', (m) => resolveArt(m, 'cg_supernova', 'cg', 'supernova', './assets/art/cg_supernova.webp'));
        reqImg('cg:ending_true', (m) => resolveArt(m, 'cg_ending_true', 'cg', 'ending_true', './assets/art/cg_ending_true.webp'));
      });
    },
    ensureManifest,
    getSpriteAtlas(key: SpriteEntityKey) {
      if (!sprites.has(key)) { reqSprite(key); return null; }
      return sprites.get(key) ?? null;
    },
    getParallaxBg: (id: PlanetId) =>
      getImg(`bg:${id}`, (m) => resolveArt(m, `bg_${id}`, 'parallax', id, `./assets/art/bg_${id}.webp`)),
    getPortrait,
    getPortraitUrl: (emotion: EllaEmotion = 'neutral') => {
      const artKey = PORTRAIT_KEYS[emotion] ?? 'ella_portrait';
      return norm(resolveArt(manifest, artKey, 'portraits', emotion, `./assets/art/${artKey}.webp`));
    },
    getTitleArt: () =>
      getImg('title', (m) => resolveArt(m, 'title_bg', 'title', 'title', './assets/art/title_bg.webp')),
    getTitleArtUrl: () => norm(resolveArt(manifest, 'title_bg', 'title', 'title', './assets/art/title_bg.webp')),
    getCgArt: (key: CgArtKey) => {
      const artKey = CG_KEYS[key];
      return getImg(`cg:${key}`, (m) => resolveArt(m, artKey, 'cg', key, `./assets/art/${artKey}.webp`));
    },
    getPropIconUrl: (id: PropIconId) => `./assets/props/${id}.webp`,
    loadMusicBuffer: (t: MusicTrackId, ctx: AudioContext) =>
      loadAudio(
        `m:${t}`,
        (m) => pickPath(m?.music?.[MUSIC_KEYS[t]]) ?? pickPath(m?.audio?.music?.[t]) ?? `./assets/audio/music/${MUSIC_KEYS[t]}.mp3`,
        ctx
      ),
    loadVoiceBuffer: (id: string, ctx: AudioContext) =>
      id
        ? loadAudio(
            `v:${id}`,
            (m) => pickPath(m?.voice?.[id]) ?? pickPath(m?.audio?.voice?.[id]) ?? `./assets/audio/voice/${id}.mp3`,
            ctx
          )
        : Promise.resolve(null),
    loadSfxBuffer: (id: FoleySfxId, ctx: AudioContext) =>
      loadAudio(
        `s:${id}`,
        (m) => pickPath(m?.sfx?.[id]) ?? pickPath(m?.audio?.sfx?.[id]) ?? `./assets/audio/sfx/${id}.mp3`,
        ctx
      ),
  };
}

export type AssetManager = ReturnType<typeof createAssetManager>;
export const assets: AssetManager = createAssetManager();
