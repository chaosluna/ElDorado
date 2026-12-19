export type GameMode = 'PLANET' | 'SPACE' | 'TRANSITION' | 'SUPERNOVA' | 'ENDING';

export type LoopPhase = 'PRELUDE' | 'ACTIVE';

export type GunMode = 'vacuum' | 'spray';

export type ClueRegion = 'homeworld' | 'hourglass' | 'comet' | 'hollow';

export type ResonanceCode = '▲-04' | '◆-19' | '✦-82' | '●-61';

export type EndingKind = 'triad' | 'tetrad' | 'true';

export type RelicId = 'memory_core' | 'sand_prism' | 'singularity_core';

export interface RelicMeta {
  id: RelicId;
  bit: number;
  icon: string;
  name: string;
  origin: string;
  cls: string;
}

export const RELIC_LIST: readonly RelicMeta[] = [
  { id: 'memory_core', bit: 1, icon: '◈', name: '记忆锚芯', origin: '壁炉星观测站', cls: 'r-mem' },
  { id: 'sand_prism', bit: 2, icon: '◫', name: '时砂棱芯', origin: '沙漏星上殿', cls: 'r-sand' },
  { id: 'singularity_core', bit: 4, icon: '◎', name: '奇点星核', origin: '碎空星圣殿', cls: 'r-sing' },
] as const;

export type ClueId =
  | 'campfire_wake'
  | 'ship_locked'
  | 'launch_code'
  | 'memory_statue'
  | 'geothermal_stele'
  | 'homeworld_freq'
  | 'ruin_chronicle'
  | 'hourglass_surface'
  | 'hourglass_hall'
  | 'hourglass_freq'
  | 'hourglass_tower'
  | 'comet_surface'
  | 'comet_core_freq'
  | 'echo_core'
  | 'orbit_hollow'
  | 'hollow_dormancy_log'
  | 'hollow_tidal_archive'
  | 'hollow_gravity_seal'
  | 'hollow_surface'
  | 'hollow_observatory'
  | 'hollow_freq'
  | 'hollow_debris'
  | 'true_ending_rite'
  | 'hw_core_log'
  | 'hg_core_log'
  | 'comet_core_log'
  | 'hollow_core_log';

export interface ClueDefinition {
  id: ClueId;
  region: ClueRegion;
  title: string;
  shortTitle: string;
  lockedTitle: string;
  description: string;
  links: ClueId[];
  keyClue?: boolean;
  frequencyCode?: ResonanceCode;
  graphX: number; // 0..760 logical graph coordinates
  graphY: number; // 0..340 logical graph coordinates
}

export interface InteractableHint {
  id: string;
  label: string;
  touchLabel: string;
  worldX?: number;
  worldY?: number;
}

export interface DialogueChoice {
  label: string;
  action: () => void;
  tone?: 'default' | 'doze' | 'close';
}

export interface DialoguePayload {
  speaker: string;
  text: string;
  choices?: DialogueChoice[];
}

export interface TransitionState {
  from: 'PLANET' | 'SPACE';
  to: 'PLANET' | 'SPACE';
  targetPlanetId?: 'homeworld' | 'hourglass' | 'comet' | 'hollow';
  whiteHole?: boolean;
  coreTransit?: boolean;
  coreGlowRGB?: [number, number, number];
  progress: number; // 0..1
  duration: number;
  label: string;
  swapped: boolean;
}

export type OxygenStatus = 'surface' | 'vent' | 'underground' | 'vacuum' | 'water' | 'space';

export const LAUNCH_CODE = '7319';
export const LOOP_DURATION_SECONDS = 210;

export const TIMELINE_WINDOWS = {
  hourglassMidSec: 55,
  hourglassLateSec: 115,
  cometMeltStartSec: 65,
  cometMeltEndSec: 125,
  hollowBridgeCollapseSec: 105,
  hollowDebrisOpenSec: 112,
  redGiantStartSec: 180,
  durationSec: LOOP_DURATION_SECONDS,
} as const;
