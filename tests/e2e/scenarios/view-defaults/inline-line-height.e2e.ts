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
  'inline unitless lineHeight matches explicit px height, inherits as a multiplier, and resets on normal',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Line-height');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('lh-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('lh:ready')).toBeVisible();

    const numBox = await box(screen, 'lh-unitless-num', unit);
    const strBox = await box(screen, 'lh-unitless-str', unit);
    const pxBox = await box(screen, 'lh-explicit-px', unit);
    const inheritedChildBox = await box(screen, 'lh-inherited-child', unit);
    const fixedChildBox = await box(screen, 'lh-fixed-child', unit);
    const normalChildBox = await box(screen, 'lh-normal-child', unit);

    // Multi-line wrapped paragraph at 16px font with lineHeight: 1.5 (24px/line + 12px padding)
    // must be >= 2 lines (>= 60px total box height), never collapsed to ~3px.
    expect(pxBox.height, `lh-explicit-px height (${pxBox.height}) must be multi-line`).toBeGreaterThanOrEqual(60);
    expect(
      numBox.height,
      `lh-unitless-num height (${numBox.height}) must be multi-line, not collapsed`,
    ).toBeGreaterThanOrEqual(60);
    expect(
      Math.abs(numBox.height - pxBox.height),
      `lh-unitless-num (${numBox.height}) must match lh-explicit-px (${pxBox.height})`,
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(strBox.height - pxBox.height),
      `lh-unitless-str (${strBox.height}) must match lh-explicit-px (${pxBox.height})`,
    ).toBeLessThanOrEqual(1.5);

    // Multiplier inheritance: 28px child under lineHeight: 1.5 gets 42px/line, while the same
    // 28px child under fixed lineHeight: '24px' stays at 24px/line (+18px per wrapped line).
    expect(
      inheritedChildBox.height - fixedChildBox.height,
      `lh-inherited-child (${inheritedChildBox.height}) must be much taller than lh-fixed-child (${fixedChildBox.height})`,
    ).toBeGreaterThanOrEqual(30);

    // Explicit `lineHeight: 'normal'` resets inherited `lineHeight: '48px'` on a single-line <p>.
    expect(
      normalChildBox.height,
      `lh-normal-child (${normalChildBox.height}) must reset inherited 48px line-height`,
    ).toBeLessThan(36);

    await app.screenshot('inline-line-height');
  },
);
