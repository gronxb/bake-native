import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, vi } from 'vitest';
import { build } from 'vite';
import { compile } from 'octane/compiler';
import { flushUniversalSync } from 'octane/universal/native';
import { lowerViews } from '../compiler/lower-views.ts';
import { createTestRoot } from '../test/host-commands.js';
import {
  appLayoutPlacement,
  checkAppLayoutEvent,
  checkListRootCase,
  listRootCases,
  sendLayout,
} from '../../core/test/list-root-cases.ts';

const renderer = {
  id: 'native',
  target: 'universal',
  text: 'host',
  module: 'bake:renderer',
  capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
} as const;

/** Bundles a .tsrx entry for iOS and loads it with the core's flush from the same core instance. */
async function loadNative(entry: string, source = readFileSync(entry, 'utf8')) {
  const output = await build({
    logLevel: 'silent',
    define: { 'import.meta.env.BAKE_TARGET': '"ios"' },
    plugins: [
      {
        name: 'compile-tsrx-native',
        load: (id) => (id === entry ? source : null),
        transform(code, id) {
          if (!id.endsWith('.tsrx')) return null;
          const lowered = lowerViews(code, id, 'ios')?.code ?? code;
          return { code: compile(lowered, id, { mode: 'client', hmr: false, renderer }).code, map: null };
        },
        resolveId: (id) => (id === entry ? id : null),
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['es'] },
      rollupOptions: { external: ['octane', 'bake:renderer', '@bake-native/core', '@bake-native/core/host'] },
    },
  });
  const [chunk] = [output].flat().flatMap((o) => ('output' in o ? o.output : [])) as any[];
  const native = import.meta.resolve('octane/universal/native');
  const linked = chunk.code.replace(/(from|import) ["']([^"']+)["']/g, (_, keyword, id) => {
    const url = id === 'bake:renderer' || id === 'octane' ? native : import.meta.resolve(id);
    return keyword + ' ' + JSON.stringify(url);
  });
  const flush = JSON.stringify(new URL('../../core/src/signal/layout-events.js', import.meta.url).href);
  const code = linked + '\nexport { flushNodeLayoutListeners } from ' + flush + ';';
  return import('data:text/javascript,' + encodeURIComponent(code));
}
const listEntry = fileURLToPath(new URL('./list.tsrx', import.meta.url));

for (const listCase of listRootCases) {
  test('a page-scrolled Octane List shows the rows at the scroll position: ' + listCase.name, async () => {
    const { BakeList, flushNodeLayoutListeners } = await loadNative(listEntry);
    const hostListeners = new Map<string, Set<(viewport: unknown) => void>>();
    vi.stubGlobal('__bakeHostListeners', hostListeners);
    const { root, commands } = createTestRoot();
    const seen = new Set<number>();
    try {
      root.render(BakeList, {
        data: Array.from({ length: 100 }, (_, index) => ({ id: 'row-' + index })),
        itemHeight: 40,
        initialCount: 4,
        overscan: 0,
        renderItem({ index }: { index: number }) {
          seen.add(index);
          return null;
        },
      });
      await new Promise((r) => setImmediate(r));
      const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'onLayout').listener.id;
      checkListRootCase(listCase, {
        seen,
        layoutListener,
        flush: flushNodeLayoutListeners,
        dispatchEvent: (id, e) => flushUniversalSync(() => root.dispatchEvent(id, e)),
        scroll: (viewport) => flushUniversalSync(() => hostListeners.get('scroll').forEach((fn) => fn(viewport))),
      });
    } finally {
      root.unmount();
      vi.unstubAllGlobals();
    }
  });
}

test('an Octane onLayout handler under an offset root receives only the documented keys', async () => {
  const { App, flushNodeLayoutListeners } = await loadNative(
    fileURLToPath(new URL('./layout-app.tsrx', import.meta.url)),
    'export function App(props) @{ <bake-container onLayout={props.onLayout} /> }',
  );
  const { root, commands } = createTestRoot();
  const events = [];
  try {
    root.render(App, { onLayout: (e) => events.push(e) });
    const layoutListener = commands.find((c) => c.op === 'event' && c.type === 'onLayout').listener.id;
    sendLayout(appLayoutPlacement, layoutListener, (id, e) => root.dispatchEvent(id, e), flushNodeLayoutListeners);
    assert.equal(events.length, 1);
    checkAppLayoutEvent(events[0]);
  } finally {
    root.unmount();
  }
});
