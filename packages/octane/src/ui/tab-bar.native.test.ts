import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createTestRoot } from '../../test/host-commands.js';
import { loadPrimitives } from '../../test/native-templates.ts';

const tabs = [
  { id: 'home', title: 'Home', icon: 'home' },
  { id: 'inbox', title: 'Inbox', label: 'Mail', icon: 'inbox', disabled: true },
];

// The React version: packages/react/src/ui/tab-bar.native.test.ts.
test('a TabBar without labels gives the host each name, and which tab is disabled', async () => {
  const { NativeTabBar } = await loadPrimitives('ios', './ui/native-tab-bar');
  const { root, commands } = createTestRoot();
  onTestFinished(() => root.unmount());
  root.render(NativeTabBar, { tabs, selected: 'inbox', labeled: false });
  const [{ props }] = commands.filter((c) => c.op === 'create' && c.type === 'bake-tabbar');
  assert.equal(props.labeled, false);
  assert.equal(props.selected, 'inbox');
  assert.deepEqual(
    props.items.map(({ title, disabled }) => [title, disabled]),
    [
      ['Home', false],
      ['Mail', true],
    ],
  );
});
