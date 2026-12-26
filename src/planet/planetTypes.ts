import { CellularGrid, PlanetRenderTheme } from './cellularGrid';
import type { CrossSlicePortal } from './depthSlices';
import { Material } from './materials';

export type PlanetId = 'homeworld' | 'hourglass' | 'comet' | 'hollow';

export type InteractableKind =
  | 'campfire'
  | 'npc_ela'
  | 'ship'
  | 'geothermal_stele'
  | 'homeworld_freq'
  | 'code_terminal'
  | 'memory_statue'
  | 'ruin_chronicle'
  | 'obs_sensor_stele'
  | 'hg_obs_stele'
  | 'hg_guide_stele'
  | 'hg_freq_stele'
  | 'hg_tower_scroll'
  | 'comet_obs_stele'
  | 'comet_freq_stele'
  | 'echo_core_console'
  | 'comet_exit_switch'
  | 'hw_hollow_tablet'
  | 'comet_hollow_archive'
  | 'hg_hollow_seal'
  | 'hw_sunwell_stele'
  | 'hw_slice_corridor_stele'
  | 'hw_deep_stele'
  | 'hw_derrick_stele'
  | 'hg_deep_stele'
  | 'hg_twin_stele'
  | 'comet_deep_stele'
  | 'comet_canal_stele'
  | 'comet_starchart_stele'
  | 'hollow_deep_stele'
  | 'hollow_launcher_stele'
  | 'hollow_station_stele'
  | 'hollow_station_archive'
  | 'hollow_surface_stele'
  | 'hollow_obs_stele'
  | 'hollow_freq_stele'
  | 'hw_core_stele'
  | 'hg_core_stele'
  | 'comet_core_stele'
  | 'hollow_core_stele'
  | 'relic_sand_prism'
  | 'relic_singularity_core'
  | 'upgrade_thruster_booster'
  | 'upgrade_thermal_coil'
  | 'upgrade_resonant_nozzle';

export function isHiddenHollowInteractable(kind: InteractableKind): boolean {
  return (
    kind === 'hw_hollow_tablet' ||
    kind === 'hg_hollow_seal' ||
    kind === 'comet_hollow_archive'
  );
}

export interface PlanetInteractable {
  id: string;
  kind: InteractableKind;
  x: number;
  y: number; // ground contact y
  radius: number;
  title: string;
}

export const mkInteract = (
  kind: InteractableKind,
  x: number,
  y: number,
  radius: number,
  title: string
): PlanetInteractable => ({ id: kind, kind, x, y, radius, title });

export interface OxygenVent {
  id: string;
  x: number;
  y: number;
  radius: number;
  label: string;
  /** Whether this oxygen crystal is in a safe zone where portable +30s dozing is permitted */
  canDoze?: boolean;
}

export const mkVent = (
  id: string,
  x: number,
  y: number,
  radius: number,
  label: string,
  canDoze = true
): OxygenVent => ({ id, x, y, radius, label, canDoze });

export interface ThermalCrystal {
  id: string;
  x: number;
  y: number;
  collected: boolean;
}

export const mkThermalCrystal = (id: string, x: number, y: number): ThermalCrystal => ({
  id,
  x,
  y,
  collected: false,
});

export type SensorMediumKind = 'sand' | 'water' | 'steam' | 'light';

export interface PixelSensorRegion {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  targetMaterials: Material[];
  /** Optional explicit sensor mode; defaults to material detection ('sand' | 'water' | 'steam') */
  sensorKind?: 'material' | 'light';
  threshold: number;
  releaseThreshold: number;
  /** Optional dwell hold buffer (seconds) keeping active state stable after count dips below releaseThreshold */
  holdSeconds?: number;
  /** Optional smooth charge duration (seconds) for light sensors (default 0.5s) */
  chargeSeconds?: number;
  /** Optional smooth discharge duration (seconds) for light sensors (default 0.7s) */
  dischargeSeconds?: number;
  latch?: boolean;
  label?: string;
  /** Optional polyline connecting sensor to its driven door/lamp for visual feedback */
  conduitPoints?: Array<{ x: number; y: number }>;
  /** Where to draw the 5-bar energy gauge (defaults to left of basin) */
  gaugeX?: number;
  gaugeY?: number;
  // Runtime state
  count: number;
  ratio: number;
  active: boolean;
  lastStepBucket: number;
  /** Remaining dwell hold buffer in seconds (for non-latched transient media such as STEAM) */
  holdTimer?: number;
}

export const mkSensor = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  targetMaterials: Material[],
  threshold: number,
  releaseThreshold: number,
  label: string,
  conduitPts: ReadonlyArray<readonly [number, number]>,
  gaugeX?: number,
  gaugeY?: number,
  opts?: Partial<
    Pick<
      PixelSensorRegion,
      | 'sensorKind'
      | 'holdSeconds'
      | 'chargeSeconds'
      | 'dischargeSeconds'
      | 'latch'
      | 'holdTimer'
    >
  >
): PixelSensorRegion => ({
  id,
  x,
  y,
  w,
  h,
  targetMaterials,
  threshold,
  releaseThreshold,
  latch: true,
  label,
  conduitPoints: conduitPts.map(([px, py]) => ({ x: px, y: py })),
  gaugeX,
  gaugeY,
  count: 0,
  ratio: 0,
  active: false,
  lastStepBucket: 0,
  ...opts,
});

export interface GridDoor {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sensorIds: string[];
  logic: 'AND' | 'OR';
  initialOpen?: boolean;
  /** If true, door is opened/closed programmatically (e.g., Memory Statue East Gate) */
  manualOnly?: boolean;
  /** If true, Core Seal Door (星核共鸣锁): unseals exclusively when an astronaut carrying Core Overcharge approaches (<= 28px) */
  requiresCoreOvercharge?: boolean;
  // Runtime state
  open: boolean;
}

export const mkDoor = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  sensorIds: string[],
  logic: 'AND' | 'OR' = 'AND',
  manualOnly = false
): GridDoor => ({ id, x, y, w, h, sensorIds, logic, initialOpen: false, manualOnly, open: false });

export const mkCoreSealDoor = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number
): GridDoor => ({
  id,
  x,
  y,
  w,
  h,
  sensorIds: [],
  logic: 'AND',
  initialOpen: false,
  manualOnly: true,
  requiresCoreOvercharge: true,
  open: false,
});

export interface AntigravityZone {
  x: number;
  y: number;
  w: number;
  h: number;
  accelY: number;
  maxUpVy: number;
}

export interface SingularityZone {
  x0: number;
  x1: number;
  y: number;
  /** Optional lower vertical bound so deep-mantle L3/L4 tunnels underneath never misfire white-hole warp */
  maxY?: number;
  /** Optional space overclock duration (seconds) granted on white-hole launch */
  spaceOverclockSec?: number;
  /** Optional door ID that must be open before this launcher activates */
  requiresDoorId?: string;
}

export interface CoreTransitZone {
  bandTopY: number;
  triggerY: number;
  antipodeShiftX: number;
  glowRGB: [number, number, number];
}

export interface PlanetInstanceMeta {
  planetId: PlanetId;
  width: number;
  height: number;
  spawnX: number;
  spawnY: number;
  shipX: number;
  shipY: number;
  campfireX?: number;
  campfireY?: number;
  oxygenVents: OxygenVent[];
  thermalCrystals?: ThermalCrystal[];
  interactables: PlanetInteractable[];
  sensors: PixelSensorRegion[];
  doors: GridDoor[];
  antigravityZones?: AntigravityZone[];
  singularityZone?: SingularityZone;
  backSingularityZone?: SingularityZone;
  coreTransitZone?: CoreTransitZone;
  /** Optional 2.5D cross-slice material transport portals (Z = 0..4) */
  portals?: CrossSlicePortal[];
  /** Planet-specific auxiliary data (trees, lanterns, fissure coords, etc.) */
  extras: Record<string, unknown>;
}

export interface PlanetRenderState {
  loopProgress: number;
  loopElapsed: number;
  shipUnlocked: boolean;
  statueLinked: boolean;
  memoryPulse: number;
  relicMask: number;
  upgradeMask: number;
  animTick: number;
  isStrongLit: (wx: number, wy: number) => boolean;
}

export interface WorldToScreenFn {
  (wx: number, wy: number): { sx: number; sy: number; visible: boolean };
}

export interface PlanetDefinition {
  id: PlanetId;
  name: string;
  shortName: string;
  width: number;
  height: number;
  gravityScale: number;
  /** L3 deep mantle start Y for shell-theorem depth gravity reduction (effG = g0 * (1 - 0.82 * depthT)) */
  mantleStartY?: number;
  hasAtmosphere: boolean;
  /** When hasAtmosphere is true, y <= surfaceAtmoMaxY is breathable surface atmosphere */
  surfaceAtmoMaxY: number;
  theme: PlanetRenderTheme;
  /** Builds fresh planet geometry + metadata (runs initial settle once before snapshot caching) */
  build: (grid: CellularGrid) => PlanetInstanceMeta;
  /** Optional bespoke 2.5D depth-slice sculpting (Z = 0,1,3,4) after generic slice derivation */
  buildDepthSlices?: (
    slices: CellularGrid[],
    mainGrid: CellularGrid,
    meta: PlanetInstanceMeta
  ) => void;
  /** Creates fresh metadata matching the clean initial snapshot without re-running grid generation */
  createMeta: () => PlanetInstanceMeta;
  /** Injects macroscopic world state at `elapsedSec` (0..180) on landing or fast-forward */
  injectTimeSlice?: (
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    elapsedSec: number,
    fromElapsedSec?: number
  ) => void;
  /** Per-tick dynamic emitters (campfire, spring, sandfall, funnel drain, etc.) */
  updateDynamic?: (
    grid: CellularGrid,
    meta: PlanetInstanceMeta,
    animTick: number,
    loopActive: boolean,
    loopElapsed: number
  ) => void;
  /** Renders planet-specific crisp pixel props (trees, ship, steles, statues, temple accents) */
  renderProps?: (
    ctx: CanvasRenderingContext2D,
    meta: PlanetInstanceMeta,
    worldToScreen: WorldToScreenFn,
    state: PlanetRenderState
  ) => void;
}
