import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';

type Box = { x: number; y: number; width: number; height: number };

const tags = scenarioTags('view-defaults-react');

async function cssUnit(screen: Screen): Promise<number> {
  return (await screen.getByTestId('view-stage').boundingBox()).width / 100;
}

async function box(screen: Screen, testid: string, unit: number): Promise<Box> {
  const b = await screen.getByTestId(testid).boundingBox();
  return { x: b.x / unit, y: b.y / unit, width: b.width / unit, height: b.height / unit };
}

test(
  'CSS grid items honor justify-self start, center, end, inline style, auto-width shrink-to-fit, and dynamic updates',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Justify-self');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('justify-self-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('js:end')).toBeVisible();

    const container = await box(screen, 'grid-js-container', unit);
    const startItem = await box(screen, 'grid-js-start', unit);
    const centerItem = await box(screen, 'grid-js-center', unit);
    const endItem = await box(screen, 'grid-js-end', unit);
    const inlineEndItem = await box(screen, 'grid-js-inline-end', unit);
    const autoEndItem = await box(screen, 'grid-js-auto-end', unit);
    const dynamicItem = await box(screen, 'grid-js-dynamic', unit);

    expect(Math.abs(container.width - 240)).toBeLessThanOrEqual(2);
    expect(Math.abs(startItem.x - container.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(centerItem.x - container.x - 90)).toBeLessThanOrEqual(2);
    expect(Math.abs(endItem.x - container.x - 180)).toBeLessThanOrEqual(2);
    expect(Math.abs(inlineEndItem.x - container.x - 180)).toBeLessThanOrEqual(2);
    expect(Math.abs(autoEndItem.width - 50)).toBeLessThanOrEqual(2);
    expect(Math.abs(autoEndItem.x - container.x - 190)).toBeLessThanOrEqual(2);
    expect(Math.abs(dynamicItem.x - container.x - 180)).toBeLessThanOrEqual(2);

    await app.screenshot('grid-justify-self-end');

    await screen.getByRole('button', 'Toggle justify-self').tap();
    await expect(screen.getByText('js:start')).toBeVisible();
    const toggledItem = await box(screen, 'grid-js-dynamic', unit);
    expect(Math.abs(toggledItem.x - container.x)).toBeLessThanOrEqual(2);
  },
);
