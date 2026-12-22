import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';
import { type Cells, type GroupName, misordered, misplaced, readCells } from '../../support/text-align/cells.ts';
import reference from '../../support/text-align/chromium.json' with { type: 'json' };

// The side text is drawn on (tests/view-defaults/app/src/TextAlign.tsx): `start` and `end` follow
// the direction, `left` and `right` never do. A text's box fills its cell whatever the alignment,
// so the drawn position is read from the screenshot, the same way on every target, and compared
// with what Chromium drew (support/text-align/record-chromium.ts writes chromium.json).

const tags = [...scenarioTags('view-defaults-react'), 'parity'];
const chromium = reference.groups as unknown as Record<GroupName, Cells>;

async function open({ app, device, platform, screen }: Fixtures) {
  await openScenario({ app, device, platform }, 'view-defaults-react');
  await expect(screen.getByTestId('view-stage-label')).toBeVisible();
  const mobile = isMobile(platform);
  const button = screen.getByRole('button', 'Text align');
  await scrollPageUntilVisible(screen, mobile, button);
  // Clear of the system bar at the bottom.
  if (mobile) await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
  await button.tap();
  await expect(screen.getByText('ta:line')).toBeVisible();
}

async function read({ app, screen }: Fixtures, group: GroupName): Promise<Cells> {
  await screen.getByRole('button', group === 'changed' ? 'Apply change' : `Show ${group}`).tap();
  await expect(screen.getByText(group === 'changed' ? 'ta:change:changed' : `ta:${group}`)).toBeVisible();
  return readCells(PNG.sync.read(readFileSync(await app.screenshot(`text-align-${group}`))), group);
}

const samples = [
  ['line', 'one line of text'],
  ['wrap', 'wrapped text'],
  ['box', 'a paragraph with an inline box'],
  ['value', 'the value of a text field'],
  ['placeholder', 'the placeholder of a text field'],
  ['style', 'text aligned by its inline style'],
] as const;

for (const [group, name] of samples) {
  test(
    `${name} is on the side Chromium draws it, in both directions`,
    { tags },
    async ({ app, device, platform, screen }: Fixtures) => {
      const fixtures = { app, device, platform, screen };
      await open(fixtures);
      expect(misplaced(await read(fixtures, group), chromium[group])).toEqual([]);
    },
  );
}

test(
  'text moves when only its direction or only its text-align changes',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const fixtures = { app, device, platform, screen };
    await open(fixtures);
    const before = misplaced(await read(fixtures, 'change'), chromium.change);
    const after = misplaced(await read(fixtures, 'changed'), chromium.changed);
    expect({ before, after }).toEqual({ before: [], after: [] });
  },
);

test(
  'the direction orders the words, not the first letter',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    const fixtures = { app, device, platform, screen };
    await open(fixtures);
    const wrong: Partial<Record<GroupName, string[]>> = {};
    for (const group of ['line', 'box', 'value', 'placeholder'] as const) {
      const cells = misordered(await read(fixtures, group), chromium[group]);
      if (cells.length) wrong[group] = cells;
    }
    expect(wrong).toEqual({});
  },
);
