// User-facing unit & component testing utilities for BakeNative Octane apps (`@bake-native/testing-octane`).
// Runs Octane components virtually against BakeNative's real Signal Engine in Node.js —
// zero browser, zero jsdom, zero device, and zero test-runner dependencies.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createTestHarness } from '@bake-native/core/host';
import { octaneRenderer } from '@bake-native/octane/signal';

const harness = createTestHarness(octaneRenderer, {
  resolveRenderTarget(Component, options = {}) {
    return {
      Component,
      props: options.props ?? {},
    };
  },
});

const VIRTUAL_RENDERER_ID = '\0bake:renderer';

const NATIVE_TEST_RENDERER = {
  id: 'native',
  target: 'universal',
  text: 'host',
  module: 'bake:renderer',
  capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
};

/**
 * Minimal Vite / Vitest plugin that compiles `.tsrx` components to BakeNative's universal native
 * renderer (`octane/universal/native`), provides `registerUniversalStyles` for scoped `<style>`
 * blocks, and maps `@bake-native/octane` to its component entry (`src/index.js`) so Octane tests
 * can import `.tsrx` components and primitives directly.
 */
export function octaneTestPlugin() {
  let compileFn = null;
  let octaneIndexPath = null;

  function resolveOctaneIndex() {
    if (octaneIndexPath !== null) return octaneIndexPath || null;
    try {
      const req = createRequire(import.meta.url);
      const pkgPath = req.resolve('@bake-native/octane/package.json');
      octaneIndexPath = join(dirname(pkgPath), 'src/index.js');
    } catch {
      octaneIndexPath = '';
    }
    return octaneIndexPath || null;
  }

  return {
    name: 'bake-octane-test',
    enforce: 'pre',
    config() {
      return {
        test: {
          server: {
            deps: {
              inline: [/@bake-native\/octane/, /^octane$/],
            },
          },
        },
      };
    },
    resolveId(source) {
      if (source === 'bake:renderer' || source === 'octane') return VIRTUAL_RENDERER_ID;
      if (source === '@bake-native/octane') return resolveOctaneIndex();
      return null;
    },
    load(id) {
      if (id === VIRTUAL_RENDERER_ID) {
        return [
          "export * from 'octane/universal/native';",
          "import { createUniversalStyleRegistry } from 'octane/universal/native';",
          'export const registerUniversalStyles = createUniversalStyleRegistry(() => {});',
        ].join('\n');
      }
      return null;
    },
    async transform(code, id) {
      const cleanId = id.split('?')[0];
      if (!cleanId.endsWith('.tsrx')) return null;
      if (!compileFn) {
        const mod = await import('octane/compiler');
        compileFn = mod.compile;
      }
      const result = compileFn(code, cleanId, {
        mode: 'client',
        hmr: false,
        renderer: NATIVE_TEST_RENDERER,
      });
      return {
        code: result.code,
        map: result.map ?? null,
      };
    },
  };
}

export const {
  render,
  screen,
  within,
  fireEvent,
  waitFor,
  flushMicrotasks,
  cleanup,
  mockNativeModule,
  restoreNativeMocks,
  emitHostEvent,
} = harness;
