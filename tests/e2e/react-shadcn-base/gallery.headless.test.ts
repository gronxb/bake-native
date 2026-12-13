import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, test } from 'vitest';
import {
  groups,
  categories,
  title,
  type Group,
  type Demo,
} from '../../../examples/react-shadcn-base/src/gallery/catalog.ts';
import {
  type Node,
  type Step,
  buildExample,
  hostBinary,
  desktopTarget,
  get,
  find,
  run,
  click,
  wait,
} from '../react-shadcn/headless-host.ts';

describe.skipIf(!desktopTarget)('Base UI gallery on the native desktop host', () => {
  let bin: string, dist: string, index: Node;
  let start: Step[];
  const lists = new Map<Group, { tree: Node; steps: Step[] }>();
  const render = (steps: Step[]) => run(bin, dist, steps);
  const tap = (tree: Node, label: string, role = 'button') => [click(get(tree, role, label)), wait(180)];
  beforeAll(() => {
    bin = hostBinary();
    dist = buildExample(fileURLToPath(new URL('../../../examples/react-shadcn-base', import.meta.url)), '402x874');
    const home = render([wait(200)]);
    start = [wait(200), ...tap(home, 'Components')];
    index = render(start);
  }, 600000);

  function show(id: Demo) {
    const group = categories.find((g) => (groups[g] as readonly Demo[]).includes(id))!;
    let list = lists.get(group);
    if (!list) {
      const steps = [...start, ...tap(index, group)];
      list = { tree: render(steps), steps };
      lists.set(group, list);
    }
    const steps = [...list.steps, ...tap(list.tree, title(id))];
    return { tree: render(steps), steps };
  }
  const cases: [Demo, string, string, string?][] = [
    ['button', 'Approve design', 'Undo approval'],
    ['checkbox', 'Include source', 'Source included', 'checkbox'],
    ['switch', 'Notifications', 'Notifications on', 'switch'],
    ['slider', 'Maximum', 'Quality 100%'],
    ['progress', 'Upload next', '1 of 4 files'],
    ['tabs', 'History', 'Two completed', 'tab'],
    ['breadcrumb', 'Home', 'Browse assets'],
    ['direction', 'Reverse direction', 'Right to left'],
    ['accordion', 'Billing', 'Invoices arrive monthly'],
    ['collapsible', 'Versions', 'Revision three'],
    ['spinner', 'Finish loading', 'Load again'],
    ['aspect-ratio', 'Resize image', 'Square'],
    ['dialog', 'Show details', 'Got it'],
    ['alert-dialog', 'Archive file', 'Confirm'],
    ['dropdown-menu', 'Actions', 'Duplicate'],
    ['menubar', 'File', 'Duplicate'],
    ['sheet', 'Browse files', 'Back to preview'],
    ['popover', 'Storage', '12 GB free'],
    ['drawer', 'Open queue', 'Close queue'],
    ['hover-card', 'Mira Lee', 'Brand designer at Mosaic'],
  ];
  for (const [id, label, outcome, role] of cases) {
    test(
      title(id) + ' responds to ' + label,
      () => {
        const { tree, steps } = show(id);
        const matches = (node: Node) => node.name === outcome || node.value === outcome;
        assert.ok(!find(tree, matches), outcome + ' already visible');
        const result = render([...steps, ...tap(tree, label, role)]);
        assert.ok(find(result, matches), 'Missing ' + outcome);
      },
      60000,
    );
  }
});
