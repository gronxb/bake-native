// A Pressable stands for a <button> whatever its role, so a press gives it focus. The compiled
// templates run through the same session a device uses, against the recording host.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost, createSignalSession, HANDLER_BUTTON } from '@bake-native/core/host';
import { createTestRoot } from '../test/host-commands.js';
import { bundleNative } from '../test/native-bundle.ts';

async function load(entry: string) {
  const code = (await bundleNative(entry, 'ios'))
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
    assert.ok(!attrs.includes('data-bake-button'));
  }
  for (const props of [{ onClick: onPress }, { role: 'button', onClick: onPress }, { role: 'button' }]) {
    const { masks, attrs } = mounted(View, props);
    assert.ok(masks.every((mask) => !(mask & HANDLER_BUTTON)));
    assert.ok(!attrs.includes('data-bake-button'));
  }
});
