import esbuild from 'esbuild';

let cachedPromise = null;

/**
 * Bundles and imports real TypeScript modules from `src/` directly into Node 20 in memory.
 * Zero temp files, zero extra npm dependencies (uses esbuild hoisted by Vite).
 */
export function loadElDoradoSrc() {
  if (!cachedPromise) {
    cachedPromise = (async () => {
      const result = await esbuild.build({
        stdin: {
          contents: `
            export * from './src/core/types.ts';
            export * from './src/core/timeLoop.ts';
            export * from './src/core/shipLog.ts';
            export * from './src/core/gameState.ts';
            export * from './src/planet/materials.ts';
            export * from './src/planet/cellularGrid.ts';
            export * from './src/planet/mechanisms.ts';
            export * from './src/planet/planetTypes.ts';
            export * from './src/planet/planetManager.ts';
            export * from './src/planet/homeworldBuilder.ts';
            export * from './src/planet/hourglassBuilder.ts';
            export * from './src/planet/cometBuilder.ts';
            export * from './src/planet/hollowBuilder.ts';
            export * from './src/planet/planetWorld.ts';
            export * from './src/entities/astronaut.ts';
            export * from './src/entities/samplingGun.ts';
            export * from './src/entities/scoutBeacon.ts';
            export * from './src/space/solarSystem.ts';
            export * from './src/space/spaceShip.ts';
          `,
          resolveDir: process.cwd(),
          loader: 'ts',
        },
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node20',
        write: false,
      });
      const code = result.outputFiles[0].text;
      return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
    })();
  }
  return cachedPromise;
}

/**
 * Installs an isolated in-memory `globalThis.window.localStorage` mock for ShipLog persistence tests.
 * Returns `{ storage, restore }` so callers cleanly restore globals after each test.
 */
export function installMockLocalStorage(initialEntries = {}) {
  const store = new Map(Object.entries(initialEntries));
  const localStorage = {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = globalThis.window;
  globalThis.window = { localStorage };
  return {
    store,
    localStorage,
    restore() {
      if (hadWindow) {
        globalThis.window = prevWindow;
      } else {
        delete globalThis.window;
      }
    },
  };
}
