export type GameMode = 'PLANET' | 'SPACE' | 'TRANSITION' | 'SUPERNOVA' | 'ENDING';

export type LoopPhase = 'PRELUDE' | 'ACTIVE';

export type GunMode = 'vacuum' | 'spray';

export type ClueRegion = 'homeworld' | 'hourglass' | 'comet' | 'hollow';

export type ResonanceCode = '▲-04' | '◆-19' | '✦-82' | '●-61';

export type EndingKind = 'triad' | 'tetrad';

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
  | 'hollow_debris';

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
  progress: number; // 0..1
  duration: number;
  label: string;
  swapped: boolean;
}

export type OxygenStatus = 'surface' | 'vent' | 'underground' | 'vacuum' | 'water' | 'space';

export const LAUNCH_CODE = '7319';
export const LOOP_DURATION_SECONDS = 180;

export const TIMELINE_WINDOWS = {
  hourglassMidSec: 55,
  hourglassLateSec: 115,
  cometMeltStartSec: 65,
  cometMeltEndSec: 125,
  hollowBridgeCollapseSec: 105,
  hollowDebrisOpenSec: 112,
  redGiantStartSec: 150,
  durationSec: LOOP_DURATION_SECONDS,
} as const;
