import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// The documentation cards of the starter page (examples/app, src/Starter.tsrx): each
// <a class="link"> holds a title and a description in two spans. No card is blank: every title and
// its description is on the screen with a box of its own, the description under its title, the
// cards in document order.

const CARDS = [
  ['Quick start', 'Scaffold an app, mount a component, and the .tsrx essentials.'],
  ['Core APIs', 'State, events, context, effects, async UI, and server rendering.'],
  ['TSRX vs TSX', 'What the .tsrx dialect adds on top of ordinary JSX.'],
] as const;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test(
  'starter app link cards show their titles and descriptions in order',
  { tags: scenarioTags('starter-app') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'starter-app');
    const unit = await cssScale(platform, device);
    const titles: Array<{ x: number; y: number; width: number; height: number; scrolledBefore: boolean }> = [];
    for (const [title, body] of CARDS) {
      if (platform === 'ios') {
        // UIKit makes a link one accessibility element: its name is the title, then the
        // description, and its box is the card's.
        const card = screen.getByRole('link', new RegExp(`^${escapeRegExp(title)} ${escapeRegExp(body)}$`));
        const needsScroll = isMobile(platform) && !(await card.isVisible());
        if (needsScroll) await scrollPageUntilVisible(screen, true, card);
        await expect(card).toBeVisible();
        const box = cssBox((await card.boundingBox())!, unit);
        expect(box.width, `${title} has a width`).toBeGreaterThan(50);
        expect(box.height, `${title} has a height`).toBeGreaterThan(10);
        titles.push({ ...box, scrolledBefore: needsScroll });
        continue;
      }
      const heading = screen.getByText(title, { exact: true });
      const description = screen.getByText(body, { exact: true });
      const needsScroll = isMobile(platform) && (!(await heading.isVisible()) || !(await description.isVisible()));
      if (needsScroll) await scrollPageUntilVisible(screen, true, description);
      await expect(heading).toBeVisible();
      await expect(description).toBeVisible();
      const box = cssBox((await heading.boundingBox())!, unit);
      expect(box.width, `${title} has a width`).toBeGreaterThan(50);
      expect(box.height, `${title} has a height`).toBeGreaterThan(10);
      const text = cssBox((await description.boundingBox())!, unit);
      expect(text.y, `${title}: the description starts under the title's top`).toBeGreaterThan(box.y);
      titles.push({ ...box, scrolledBefore: needsScroll });
    }
    // Document order: left to right inside a row of the grid, top to bottom between rows.
    for (let i = 1; i < titles.length; i++) {
      const [previous, card] = [titles[i - 1], titles[i]];
      if (card.scrolledBefore) continue;
      const sameRow = Math.abs(card.y - previous.y) < 2;
      expect(sameRow ? card.x > previous.x : card.y > previous.y, `${CARDS[i][0]} follows ${CARDS[i - 1][0]}`).toBe(
        true,
      );
    }
  },
);
