// What a press and a key give focus to, from the renderer's own component to the desktop host: `Pressable`, `View`
// and `TabBar` of React and of Octane, built by `bake build` and driven by the host's pointer and keyboard paths.
// It starts bake_gpui_check, which the CI job signal-engine-and-rust builds. The focus ring of
// tests/press-focus is 20px more height (`:focus-visible`), so the tree tells focus and ring apart.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import {
  type Node,
  type Step,
  buildExample,
  click,
  desktopTarget,
  focusedNames,
  get,
  hostBinary,
  key,
  repo,
  run,
} from '../e2e/react-shadcn-base/headless-host.ts';

/** In the order Tab visits them. A View stands for a <div>: a key can reach it, a press gives it no focus. */
const CONTROLS = [
  { role: 'tab', name: 'Tab', press: true },
  { role: 'button', name: 'No listener', press: true },
  { role: 'tab', name: 'Box', press: false },
  { role: 'tab', name: 'Home', press: true },
  { role: 'tab', name: 'Saved', press: true },
];

describe.skipIf(!desktopTarget).each(['react', 'octane'])('focus in %s', { concurrent: true }, (renderer) => {
  let render: (steps: Step[]) => Promise<Node>;
  let start: Node;
  const height = (tree: Node, c: { role: string; name: string }) => get(tree, c.role, c.name).rect[3];

  beforeAll(async () => {
    const bin = hostBinary();
    const dist = await buildExample(join(repo, 'tests/press-focus', renderer));
    render = (steps) => run(bin, dist, steps);
    start = await render([]);
    assert.deepEqual(focusedNames(start), []);
  }, 600_000);

  test.each(CONTROLS)('a press on $role "$name" takes focus ($press) and shows no ring', async (control) => {
    const tree = await render([click(get(start, control.role, control.name))]);
    assert.deepEqual(focusedNames(tree), control.press ? [`${control.role}:${control.name}`] : []);
    assert.equal(height(tree, control), height(start, control));
  });

  test.each(CONTROLS.map((c, i) => ({ ...c, tabs: i + 1 })))(
    'a key gives $role "$name" focus and a ring',
    async (c) => {
      const tree = await render(Array.from({ length: c.tabs }, () => key('tab')));
      assert.deepEqual(focusedNames(tree), [`${c.role}:${c.name}`]);
      assert.equal(height(tree, c), height(start, c) + 20);
    },
  );
});
