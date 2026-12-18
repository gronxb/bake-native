import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

test(
  'transform: translateZ(0) establishes a containing block for position: fixed descendants',
  { tags: scenarioTags('sticky-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'sticky-react');
    const card = screen.getByTestId('card-tz');
    const toast = screen.getByTestId('card-tz-toast');
    await expect(card).toBeVisible();
    await expect(toast).toBeVisible();

    const cardBox = await card.boundingBox();
    const toastBox = await toast.boundingBox();
    // CSS px -> layout units (device px on Android): `.card-tz` has fixed `height: 84px`.
    const unit = cardBox.height / 84;
    const tol = Math.max(2, 2 * unit);

    // `.card-tz-toast` is `position: fixed; left: 8px; bottom: 8px; width: 170px; height: 28px;`
    // inside `.card-tz` (`transform: translateZ(0)`). It must stay pinned to `.card-tz` rather
    // than escaping to the viewport bottom-left.
    expect(Math.abs(toastBox.x - (cardBox.x + 8 * unit))).toBeLessThanOrEqual(tol);
    expect(Math.abs(toastBox.y + toastBox.height - (cardBox.y + cardBox.height - 8 * unit))).toBeLessThanOrEqual(tol);
    expect(toastBox.y).toBeGreaterThanOrEqual(cardBox.y - tol);
    expect(toastBox.y + toastBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + tol);
  },
);
