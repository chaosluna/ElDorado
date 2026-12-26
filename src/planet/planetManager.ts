import { CellularGrid, GridSnapshot } from './cellularGrid';
import { COMET_DEF } from './cometBuilder';
import { createDepthSliceStack, DEFAULT_SLICE_Z, DepthSliceStack, derivePlanetDepthSlices } from './depthSlices';
import { HOLLOW_DEF } from './hollowBuilder';
import { HOMEWORLD_DEF } from './homeworldBuilder';
import { HOURGLASS_DEF } from './hourglassBuilder';
import { evaluateMechanisms, syncAllDoorsToGrid } from './mechanisms';
import { PlanetDefinition, PlanetId, PlanetInstanceMeta } from './planetTypes';

export interface ActivePlanetState {
  def: PlanetDefinition;
  grid: CellularGrid;
  slices: DepthSliceStack;
  meta: PlanetInstanceMeta;
  visitedInCurrentLoop: boolean;
  lastSyncedElapsed: number;
}

interface CachedPlanetEntry {
  def: PlanetDefinition;
  snapshot: GridSnapshot;
  sliceSnapshots: GridSnapshot[];
  liveGrid: CellularGrid;
  sliceStack: DepthSliceStack;
  liveMeta: PlanetInstanceMeta;
  visitedInCurrentLoop: boolean;
  lastSyncedElapsed: number;
}

/**
 * Manages multiple configurable planets with millisecond binary snapshot restoration
 * and macroscopic time-slice injection (`injectTimeSlice`) upon landing or dozing.
 */
export class PlanetManager {
  private readonly registry = new Map<PlanetId, PlanetDefinition>();
  private readonly cache = new Map<PlanetId, CachedPlanetEntry>();
  private currentId: PlanetId = 'homeworld';

  constructor(definitions: PlanetDefinition[] = [HOMEWORLD_DEF, HOURGLASS_DEF, COMET_DEF, HOLLOW_DEF]) {
    for (const def of definitions) {
      this.register(def);
    }
    // Pre-warm Homeworld immediately on boot; Hourglass builds lazily on first landing (or warm-up)
    this.ensureEntry('homeworld');
  }

  public register(def: PlanetDefinition): void {
    this.registry.set(def.id, def);
  }

  public isLandable(id: PlanetId): boolean {
    return this.registry.has(id);
  }

  public getDefinition(id: PlanetId): PlanetDefinition | undefined {
    return this.registry.get(id);
  }

  public get currentPlanetId(): PlanetId {
    return this.currentId;
  }

  public getActive(): ActivePlanetState {
    const entry = this.ensureEntry(this.currentId);
    return {
      def: entry.def,
      grid: entry.sliceStack.activeGrid,
      slices: entry.sliceStack,
      meta: entry.liveMeta,
      visitedInCurrentLoop: entry.visitedInCurrentLoop,
      lastSyncedElapsed: entry.lastSyncedElapsed,
    };
  }

  /**
   * Switches active surface planet.
   * - First visit in a loop restores all 5 depth slices from cached binary snapshots & injects time slice at `elapsedSec`.
   * - Returning within the same loop preserves player edits (cleared sand, dams, open doors) and applies delta time slice!
   */
  public activatePlanet(id: PlanetId, elapsedSec: number): ActivePlanetState {
    const entry = this.ensureEntry(id);
    this.currentId = id;
    entry.sliceStack.setActiveZ(DEFAULT_SLICE_Z);

    if (!entry.visitedInCurrentLoop) {
      entry.sliceStack.restoreSnapshots(entry.sliceSnapshots);
      entry.liveMeta = entry.def.createMeta();
      entry.sliceStack.setPortals(entry.liveMeta.portals);
      syncAllDoorsToGrid(entry.liveGrid, entry.liveMeta.doors);
      if (entry.def.injectTimeSlice && elapsedSec > 0) {
        entry.def.injectTimeSlice(entry.liveGrid, entry.liveMeta, elapsedSec, 0);
      } else {
        evaluateMechanisms(entry.liveGrid, entry.liveMeta.sensors, entry.liveMeta.doors, false);
      }
      entry.visitedInCurrentLoop = true;
      entry.lastSyncedElapsed = elapsedSec;
    } else if (entry.def.injectTimeSlice && elapsedSec > entry.lastSyncedElapsed + 0.5) {
      entry.def.injectTimeSlice(
        entry.liveGrid,
        entry.liveMeta,
        elapsedSec,
        entry.lastSyncedElapsed
      );
      entry.lastSyncedElapsed = elapsedSec;
    }

    return {
      def: entry.def,
      grid: entry.sliceStack.activeGrid,
      slices: entry.sliceStack,
      meta: entry.liveMeta,
      visitedInCurrentLoop: entry.visitedInCurrentLoop,
      lastSyncedElapsed: entry.lastSyncedElapsed,
    };
  }

  /**
   * Keeps active planet's synced elapsed timestamp aligned with live simulation ticks,
   * preventing double-injection of macroscopic time slices on subsequent doze or re-entry.
   */
  public syncActiveElapsed(elapsedSec: number): void {
    const entry = this.cache.get(this.currentId);
    if (!entry) return;
    if (elapsedSec > entry.lastSyncedElapsed) {
      entry.lastSyncedElapsed = elapsedSec;
    }
  }

  /**
   * Advances macroscopic state on the active planet (e.g. when player dozes +30s by campfire, ship, or safe oxygen crystal).
   */
  public fastForwardActivePlanet(newElapsedSec: number, ambientHeat = 0): void {
    const entry = this.cache.get(this.currentId);
    if (!entry) return;
    if (entry.def.injectTimeSlice && newElapsedSec > entry.lastSyncedElapsed) {
      entry.def.injectTimeSlice(
        entry.liveGrid,
        entry.liveMeta,
        newElapsedSec,
        entry.lastSyncedElapsed
      );
    }
    if (ambientHeat >= 0.65) {
      for (let i = 0; i < 6; i++) {
        entry.sliceStack.stepActive(ambientHeat);
      }
    }
    entry.lastSyncedElapsed = newElapsedSec;
  }

  /**
   * Read-only access to a visited planet's cached state without running injectTimeSlice or CellularGrid.step().
   * Used by 1Hz remote Scout Beacon telemetry in Space mode to prevent periodic simulation hitches.
   */
  public getCachedState(id: PlanetId): ActivePlanetState | null {
    const entry = this.cache.get(id);
    if (!entry || !entry.visitedInCurrentLoop) return null;
    return {
      def: entry.def,
      grid: entry.liveGrid,
      slices: entry.sliceStack,
      meta: entry.liveMeta,
      visitedInCurrentLoop: entry.visitedInCurrentLoop,
      lastSyncedElapsed: entry.lastSyncedElapsed,
    };
  }

  /**
   * Idempotently advances a cached planet's macroscopic state to `elapsedSec` without double-injecting.
   * Used for lightweight 1Hz / +30s-doze remote telemetry when the Scout Beacon is deployed on another planet.
   */
  public syncPlanetToElapsed(
    id: PlanetId,
    elapsedSec: number,
    ambientHeat = 0
  ): ActivePlanetState | null {
    const entry = this.cache.get(id);
    if (!entry || !entry.visitedInCurrentLoop) return null;

    if (entry.def.injectTimeSlice && elapsedSec > entry.lastSyncedElapsed + 0.25) {
      entry.def.injectTimeSlice(
        entry.liveGrid,
        entry.liveMeta,
        elapsedSec,
        entry.lastSyncedElapsed
      );
      entry.lastSyncedElapsed = elapsedSec;
      if (ambientHeat >= 0.65 && id === 'comet') {
        for (let i = 0; i < 4; i++) {
          entry.liveGrid.step(ambientHeat);
        }
      }
      if (entry.liveMeta.sensors.length > 0) {
        evaluateMechanisms(entry.liveGrid, entry.liveMeta.sensors, entry.liveMeta.doors, false);
      }
    }

    return {
      def: entry.def,
      grid: entry.liveGrid,
      slices: entry.sliceStack,
      meta: entry.liveMeta,
      visitedInCurrentLoop: entry.visitedInCurrentLoop,
      lastSyncedElapsed: entry.lastSyncedElapsed,
    };
  }

  /**
   * Marks all planets for clean binary snapshot restoration on a new 180s loop and resets Homeworld immediately.
   */
  public resetAllForNewLoop(): ActivePlanetState {
    for (const entry of this.cache.values()) {
      entry.visitedInCurrentLoop = false;
      entry.lastSyncedElapsed = 0;
    }
    return this.activatePlanet('homeworld', 0);
  }

  /**
   * Ensures a planet's initial 5-slice binary snapshots are built & cached (built only once per session!).
   */
  public ensureEntry(id: PlanetId): CachedPlanetEntry {
    const existing = this.cache.get(id);
    if (existing) return existing;

    const def = this.registry.get(id);
    if (!def) {
      throw new Error(`PlanetDefinition not registered for id: ${id}`);
    }

    const liveGrid = new CellularGrid(def.width, def.height);
    const liveMeta = def.build(liveGrid);
    const sliceStack = createDepthSliceStack(liveGrid);
    derivePlanetDepthSlices(
      sliceStack.slices,
      liveGrid,
      def.id,
      def.theme.horizonY,
      liveMeta.spawnX,
      liveMeta.shipX
    );
    if (def.buildDepthSlices) {
      def.buildDepthSlices(sliceStack.slices, liveGrid, liveMeta);
    }
    sliceStack.setPortals(liveMeta.portals);

    const sliceSnapshots = sliceStack.createSnapshots();
    const snapshot = sliceSnapshots[DEFAULT_SLICE_Z];

    const entry: CachedPlanetEntry = {
      def,
      snapshot,
      sliceSnapshots,
      liveGrid,
      sliceStack,
      liveMeta,
      visitedInCurrentLoop: id === 'homeworld',
      lastSyncedElapsed: 0,
    };
    this.cache.set(id, entry);
    return entry;
  }
}
