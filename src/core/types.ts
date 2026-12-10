export type GameMode = 'PLANET' | 'SPACE' | 'TRANSITION' | 'SUPERNOVA';

export type LoopPhase = 'PRELUDE' | 'ACTIVE';

export type GunMode = 'vacuum' | 'spray';

export type ClueCategory = 'homeworld' | 'solar_system';

export type ClueId =
  | 'campfire_wake'
  | 'ship_locked'
  | 'launch_code'
  | 'memory_statue'
  | 'geothermal_stele'
  | 'ruin_chronicle'
  | 'orbit_hourglass'
  | 'orbit_comet'
  | 'orbit_hollow';

export interface ClueDefinition {
  id: ClueId;
  category: ClueCategory;
  title: string;
  lockedTitle: string;
  description: string;
  keyClue?: boolean;
}

export interface InteractableHint {
  id: string;
  label: string;
  touchLabel: string;
  worldX?: number;
  worldY?: number;
}

export interface DialoguePayload {
  speaker: string;
  text: string;
}

export interface TransitionState {
  from: 'PLANET' | 'SPACE';
  to: 'PLANET' | 'SPACE';
  progress: number; // 0..1
  duration: number;
  label: string;
  swapped: boolean;
}

export type OxygenStatus = 'surface' | 'vent' | 'underground' | 'water' | 'space';

export const LAUNCH_CODE = '7319';
export const LOOP_DURATION_SECONDS = 180;
