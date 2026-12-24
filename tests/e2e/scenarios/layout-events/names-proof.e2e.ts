import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';

// Proof for #879, not for main. Expected values were written down before the run.
test('texts without an id are read with all their words, also after a change', { tags: scenarioTags('layout-events-react') }, async ({
  app,
  device,
  platform,
  screen,
}: Fixtures) => {
  await openScenario({ app, device, platform }, 'layout-events-react');
  await expect(screen.getByText('Change')).toBeVisible();
  const read = async (when: string) => {
    const words = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim();
    const { nodes } = await device!.unstable_raw.client.capture.snapshot({ raw: true });
    for (const n of nodes) if (words(n.label)) console.log(`PROOF ${when} xctest ${n.type} "${words(n.label)}" ${JSON.stringify(n.rect)}`);
    const walk = await iosAccessibility(device!);
    for (const n of walk) console.log(`PROOF ${when} app ${n.kind} "${words(n.label)}" ${n.traits.join(',')}`);
    const ui = nodes.filter((n) => /StaticText|Image|Button/i.test(n.type ?? '')).map((n) => words(n.label));
    return { ui, app: walk.map((n) => words(n.label)) };
  };
  const expected = (n: number) => [
    n ? 'Paid 40 EUR yesterday' : 'Paid 30 EUR today',
    'Card',
    'Visa',
    'ends',
    n ? '43' : '42',
    n ? 'refused' : 'accepted',
    `Held ${n}`,
    `Orders ${n}`,
  ];
  const from = (list: string[]) => list.slice(list.findIndex((s) => s.startsWith('Paid')));
  const before = await read('before');
  await screen.getByTestId('change').tap();
  await expect(screen.getByText('Held 1')).toBeVisible();
  const after = await read('after');
  // The app's own walk is the order in which UIKit offers the elements. The app's navigation bar comes after the page.
  const bar = ['Brownfield', 'Layout events'];
  expect(from(before.app).filter(Boolean)).toEqual([...expected(0), ...bar]);
  expect(from(after.app).filter(Boolean)).toEqual([...expected(1), ...bar]);
  for (const word of expected(0)) expect(before.ui.filter((s) => s === word), `XCTest: ${word}`).toHaveLength(1);
  for (const word of expected(1)) expect(after.ui.filter((s) => s === word), `XCTest: ${word}`).toHaveLength(1);
});
