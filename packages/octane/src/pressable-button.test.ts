// A Pressable stands for a <button> whatever its role, so a press gives it focus. The compiled
// templates run through the same session a device uses, against the recording host.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost, createSignalSession, HANDLER_BUTTON, HANDLER_PRESS } from '@bake-native/core/host';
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

/** The handler masks and attribute names the host is sent when `Component` mounts, and then gets each of `next`. */
function mounted(Component: any, props: object, ...next: object[]) {
  const masks: number[] = [];
  const attrs: string[] = [];
  const sent: Record<string, unknown> = {};
  const host = createMockHost();
  const session = createSignalSession({
    ...host,
    handlers: (h, mask) => (masks.push(mask), host.handlers(h, mask)),
    attr: (h, name, value) => (attrs.push(name), (sent[name] = value), host.attr(h, name, value)),
  });
  const { root, commands } = createTestRoot();
  for (const given of [props, ...next]) {
    root.render(Component, given);
    session.applyBatch({ commands: commands.splice(0) }, { dispatchEvent() {} }, (id) => ({ id }));
  }
  root.unmount();
  return { masks, attrs, sent };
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

test('a Pressable with accessible={false} is a box with the role none, and no button', async () => {
  const [{ Pressable }, { View }] = await Promise.all([load('components.tsrx'), load('view.tsrx')]);
  const onPress = () => {};
  for (const props of [{ accessible: false }, { role: 'none' }, { accessibilityRole: 'presentation' }]) {
    const { masks, sent } = mounted(Pressable, { ...props, onPress });
    assert.equal(sent.role, props.role ?? props.accessibilityRole ?? 'none');
    assert.ok(masks.every((mask) => !(mask & HANDLER_BUTTON)));
    // A View with a press listener takes no focus from a press either, so no tab index stands in for the mark.
    assert.ok(!('tabIndex' in sent) && !('tabindex' in sent));
  }
  // Disabled, it still takes the press from a button around it.
  const { masks, sent } = mounted(Pressable, { accessible: false, disabled: true, onPress });
  assert.equal(sent.role, 'none');
  assert.ok(masks.some((mask) => mask & HANDLER_BUTTON && mask & HANDLER_PRESS));
  // A written role wins, and what is accessible anyway stays what it is.
  assert.equal(mounted(Pressable, { accessible: false, role: 'link', onPress }).sent.role, 'link');
  assert.equal(mounted(Pressable, { accessible: true, onPress }).sent.role, 'button');
  assert.equal(mounted(View, { accessible: false }).sent.role, 'none');
  assert.equal(mounted(View, {}).sent.role, undefined);
});

test('accessible that changes at run time gives the host what a fresh mount gives', async () => {
  const { Pressable } = await load('components.tsrx');
  const onPress = () => {};
  const last = (first: boolean, ...next: boolean[]) => {
    const props = (accessible: boolean) => ({ accessible, onPress });
    const { masks, sent } = mounted(Pressable, props(first), ...next.map(props));
    return { sent, mask: masks.at(-1) ?? 0 };
  };
  assert.deepEqual([last(false).sent.role, last(false).mask & HANDLER_BUTTON], ['none', 0]);
  assert.deepEqual([last(true).sent.role, last(true).mask & HANDLER_BUTTON], ['button', HANDLER_BUTTON]);
  assert.deepEqual(last(false, true), last(true));
  assert.deepEqual(last(true, false), last(false));
});
