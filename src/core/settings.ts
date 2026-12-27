import type { QualityTier } from './types';

export const SETTINGS_STORAGE_KEY = 'eldorado_settings_v1';
const LEGACY_MUTE_KEY = 'eldorado_audio_muted';

export interface ElDoradoSettingsV1 {
  version: 1;
  master: number;
  bgm: number;
  voice: number;
  sfx: number;
  muted: boolean;
  subtitleEnabled: boolean;
  subtitleSize: 'standard' | 'large';
  shakeIntensity: 1 | 0.5 | 0;
  quality: QualityTier;
  ftueDismissed: boolean;
  ftueZDone: boolean;
  ftueMoveDone: boolean;
  ftueJumpDone: boolean;
  ftueEllaDone: boolean;
  ftueWelcomePlayed: boolean;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function createDefaultSettings(): ElDoradoSettingsV1 {
  return {
    version: 1,
    master: 0.85,
    bgm: 0.7,
    voice: 1.0,
    sfx: 0.85,
    muted: false,
    subtitleEnabled: true,
    subtitleSize: 'standard',
    shakeIntensity: prefersReducedMotion() ? 0 : 1,
    quality: 'high',
    ftueDismissed: false,
    ftueZDone: false,
    ftueMoveDone: false,
    ftueJumpDone: false,
    ftueEllaDone: false,
    ftueWelcomePlayed: false,
  };
}

function clampUnit(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return Math.round(v * 20) / 20;
}

function normalizeQuality(v: unknown): QualityTier {
  if (v === 'high' || v === 'medium' || v === 'eco') return v;
  if (v === 'standard') return 'medium';
  return 'high';
}

function normalizeShake(v: unknown, fallback: 1 | 0.5 | 0): 1 | 0.5 | 0 {
  if (v === 1 || v === 0.5 || v === 0) return v;
  return fallback;
}

export function sanitizeSettings(raw: unknown): ElDoradoSettingsV1 {
  const def = createDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
  const o = raw as Record<string, unknown>;
  return {
    version: 1,
    master: clampUnit(o.master, def.master),
    bgm: clampUnit(o.bgm, def.bgm),
    voice: clampUnit(o.voice, def.voice),
    sfx: clampUnit(o.sfx, def.sfx),
    muted: typeof o.muted === 'boolean' ? o.muted : def.muted,
    subtitleEnabled: typeof o.subtitleEnabled === 'boolean' ? o.subtitleEnabled : def.subtitleEnabled,
    subtitleSize: o.subtitleSize === 'large' ? 'large' : 'standard',
    shakeIntensity: normalizeShake(o.shakeIntensity, def.shakeIntensity),
    quality: normalizeQuality(o.quality),
    ftueDismissed: typeof o.ftueDismissed === 'boolean' ? o.ftueDismissed : def.ftueDismissed,
    ftueZDone: typeof o.ftueZDone === 'boolean' ? o.ftueZDone : def.ftueZDone,
    ftueMoveDone: typeof o.ftueMoveDone === 'boolean' ? o.ftueMoveDone : def.ftueMoveDone,
    ftueJumpDone: typeof o.ftueJumpDone === 'boolean' ? o.ftueJumpDone : def.ftueJumpDone,
    ftueEllaDone: typeof o.ftueEllaDone === 'boolean' ? o.ftueEllaDone : def.ftueEllaDone,
    ftueWelcomePlayed: typeof o.ftueWelcomePlayed === 'boolean' ? o.ftueWelcomePlayed : def.ftueWelcomePlayed,
  };
}

export function loadSettings(): ElDoradoSettingsV1 {
  const def = createDefaultSettings();
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = sanitizeSettings(JSON.parse(raw));
      return parsed;
    }
    const legacyMute = window.localStorage.getItem(LEGACY_MUTE_KEY);
    if (legacyMute === '1') def.muted = true;
    return def;
  } catch {
    return def;
  }
}

export function saveSettings(settings: ElDoradoSettingsV1): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    window.localStorage.setItem(LEGACY_MUTE_KEY, settings.muted ? '1' : '0');
  } catch {
    // ignore storage quota / private mode failures
  }
}

export function getQualityDprCap(quality: QualityTier, isTouchOrPortrait: boolean): number {
  if (quality === 'eco') return 1.0;
  if (quality === 'medium') return 1.25;
  return isTouchOrPortrait ? 1.25 : 1.5;
}
