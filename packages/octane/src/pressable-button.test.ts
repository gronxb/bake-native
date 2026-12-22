// A Pressable stands for a <button> whatever its role, so a press gives it focus. The compiled
// templates run through the same session a device uses, against the recording host.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { build } from 'vite';
import { compile } from 'octane/compiler';
import { createMockHost, createSignalSession, HANDLER_BUTTON } from '@bake-native/core/host';
import { lowerViews } from '../compiler/lower-views.ts';
import { createTestRoot } from '../test/host-commands.js';

const here = dirname(fileURLToPath(import.meta.url));
const renderer = {
  id: 'native',
  target: 'universal' as const,
  text: 'host',
  module: 'bake:renderer',
  capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
};

async function load(entry: string) {
  const output = await build({
    logLevel: 'silent',
    define: { 'import.meta.env.BAKE_TARGET': JSON.stringify('ios') },
    plugins: [
      {
        name: 'compile-tsrx-native',
        transform(code, id) {
          if (!id.endsWith('.tsrx')) return null;
          const lowered = lowerViews(code, id, 'ios')?.code ?? code;
          return { code: compile(lowered, id, { mode: 'client', hmr: false, renderer }).code, map: null };
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry: join(here, entry), formats: ['es'] },
      rollupOptions: { external: ['octane', 'bake:renderer', /^@bake-native\//] },
    },
  });
  const [chunk] = [output].flat().flatMap((o) => ('output' in o ? o.output : []));
  assert.equal(chunk.type, 'chunk');
  const code = chunk.code
    .replace(/import ["']@bake-native\/core\/ui\.css["'];?/g, '')
    .replace(/(from|import) ["']([^"']+)["']/g, (_, keyword, id) => {
      const from = id === 'bake:renderer' || id === 'octane' ? 'octane/universal/native' : id;
      return keyword + ' ' + JSON.stringify(import.meta.resolve(from));
    });
  return import('data:text/javascript,' + encodeURIComponent(code));
}

/** The handler masks and attribute names the host is sent when `Component` mounts. */
function mounted(Component: any, props: object) {
  const masks: number[] = [];
  const attrs: string[] = [];
  const host = createMockHost();
  const session = createSignalSession({
    ...host,
    handlers: (h, mask) => (masks.push(mask), host.handlers(h, mask)),
    attr: (h, name, value) => (attrs.push(name), host.attr(h, name, value)),
  });
  const { root, commands } = createTestRoot();
  root.render(Component, props);
  session.applyBatch({ commands: [...commands] }, { dispatchEvent() {} }, (id) => ({ id }));
  root.unmount();
  return { masks, attrs };
}

test('a Pressable tells the core it is a button in its one handler call; a View never does', async () => {
  const [{ Pressable }, { View }] = await Promise.all([load('components.tsrx'), load('view.tsrx')]);
  const onPress = () => {};
  for (const props of [{ onPress }, { role: 'tab', onPress }, { role: 'checkbox', onPress }]) {
    const { masks, attrs } = mounted(Pressable, props);
    assert.equal(masks.length, 1);
    assert.ok(masks[0] & HANDLER_BUTTON);
    assert.ok(!attrs.includes('type'));
  }
  for (const props of [{ onClick: onPress }, { role: 'button', onClick: onPress }, { role: 'button' }]) {
    const { masks, attrs } = mounted(View, props);
    assert.ok(masks.every((mask) => !(mask & HANDLER_BUTTON)));
    assert.ok(!attrs.includes('type'));
  }
});
