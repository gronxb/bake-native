import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { readBoxedWord } from '../../support/boxed-word.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';
import { VIEWPORT } from '../../support/viewport.ts';

test(
  'a word with a background and padding is drawn in its box, between the other words of the line',
  { tags: [...scenarioTags('view-defaults-react'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = (await screen.getByTestId('view-stage').boundingBox()).width / 100;
    const mobile = isMobile(platform);

    const open = screen.getByRole('button', 'Boxed word');
    await scrollPageUntilVisible(screen, mobile, open);
    if (mobile && (await open.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(open);
    }
    await open.tap();
    await scrollPageUntilVisible(screen, mobile, screen.getByTestId('boxed-word-status'));
    await expect(screen.getByText('boxed:ready')).toBeVisible();

    const page = await screen.getByTestId('view-defaults-page').boundingBox();
    const line = await screen.getByTestId('boxed-word').boundingBox();
    const png = PNG.sync.read(readFileSync(await app.screenshot('boxed-word')));
    const scale =
      platform === 'web' ? png.width / VIEWPORT.width : platform === 'android' ? unit : png.width / (page.width / unit);
    const css = { x: line.x / unit, y: line.y / unit, width: line.width / unit, height: line.height / unit };
    const read = readBoxedWord(png, css, scale);

    expect(read.box, `the box of the word is drawn: ${JSON.stringify(read)}`).toBeDefined();
    expect(read.before, 'letters before the box').toBeGreaterThan(0);
    expect(read.inside, 'letters in the box').toBeGreaterThan(0);
    expect(read.after, 'letters after the box').toBeGreaterThan(0);
    expect(read.padding, 'the 6px of padding before the word').toBeGreaterThanOrEqual(5);
  },
);
