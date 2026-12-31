import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

afterEach(() => vi.unstubAllGlobals());

test('the title bar template reserves just the platform controls', async () => {
  for (const target of ['mac', 'windows', 'web']) {
    vi.stubGlobal('__bnPlatform', target === 'mac' ? 'macos' : target);
    const { Window } = await loadPrimitives(target, 'window-title-bar');
    const { commands, root } = createTestRoot();
    try {
      root.render(Window.TitleBar, { testID: 'bar', className: 'dark', style: { height: 20 } });
      const props = commands.find((cmd) => cmd.op === 'create').props;
      assert.equal(props.style.height, 34);
      assert.equal(props.style.paddingLeft, target === 'mac' ? 76 : undefined);
      assert.equal(props.style.paddingRight, target === 'windows' ? 138 : undefined);
    } finally {
      root.unmount();
    }
  }
});

test('a mounted title bar forwards presses from the leading controls', async () => {
  const { App } = await loadPrimitives('mac', '../test/window-title-bar');
  const { commands, root } = createTestRoot();
  const onBack = vi.fn();
  try {
    root.render(App, { onBack });
    const click = commands.find((cmd) => cmd.op === 'event' && cmd.type === 'onClick');
    assert.ok(click);
    root.dispatchEvent(click.listener.id, {});
    assert.equal(onBack.mock.calls.length, 1);
  } finally {
    root.unmount();
  }
});
