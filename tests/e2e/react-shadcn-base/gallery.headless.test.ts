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

// Every test starts its own hosts, which mostly wait on the scripts' real-time steps: they run
// concurrently (vitest's maxConcurrency at a time).
describe.skipIf(!desktopTarget)('Base UI gallery on the native desktop host', { concurrent: true }, () => {
  let bin: string, dist: string, index: Node;
  let start: Step[];
  const lists = new Map<Group, Promise<{ tree: Node; steps: Step[] }>>();
  const render = (steps: Step[]) => run(bin, dist, steps);
  const tap = (tree: Node, label: string, role = 'button') => [click(get(tree, role, label)), wait(180)];
  beforeAll(async () => {
    bin = hostBinary();
    dist = await buildExample(fileURLToPath(new URL('../../../examples/react-shadcn-base', import.meta.url)), '402x874');
    const home = await render([wait(200)]);
    start = [wait(200), ...tap(home, 'Components')];
    index = await render(start);
  }, 600000);

  async function show(id: Demo) {
    const group = categories.find((g) => (groups[g] as readonly Demo[]).includes(id))!;
    // One list page per group, shared by the concurrent tests of its demos.
    let list = lists.get(group);
    if (!list) {
      const steps = [...start, ...tap(index, group)];
      list = render(steps).then((tree) => ({ tree, steps }));
      lists.set(group, list);
    }
    const { tree, steps: listSteps } = await list;
    const steps = [...listSteps, ...tap(tree, title(id))];
    return { tree: await render(steps), steps };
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
      async () => {
        const { tree, steps } = await show(id);
        const matches = (node: Node) => node.name === outcome || node.value === outcome;
        assert.ok(!find(tree, matches), outcome + ' already visible');
        const result = await render([...steps, ...tap(tree, label, role)]);
        assert.ok(find(result, matches), 'Missing ' + outcome);
      },
      60000,
    );
  }
});
