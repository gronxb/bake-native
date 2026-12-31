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
  'vertical-align: middle centers boxes after 2-line wrapped text and boxes containing svg below baseline',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Vertical-align');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('va-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('va:ready')).toBeVisible();

    // 1. After 2+ lines of wrapped text: CSS `vertical-align: middle` and inline
    //    `style={{ verticalAlign: 'middle' }}` both sit on the wrapped line AND noticeably lower
    //    than `vertical-align: baseline` (CSS 2.2 §10.8.1: midpoint at baseline + x-height/2).
    const wrapBaseP = await box(screen, 'va-wrap-base-p', unit);
    const wrapBaseBox = await box(screen, 'va-wrap-base-box', unit);
    const wrapMidP = await box(screen, 'va-wrap-mid-p', unit);
    const wrapMidBox = await box(screen, 'va-wrap-mid-box', unit);
    const wrapInlineP = await box(screen, 'va-wrap-inline-p', unit);
    const wrapInlineBox = await box(screen, 'va-wrap-inline-box', unit);

    expect(
      wrapBaseP.height,
      `wrapped baseline paragraph height >= 2 lines: ${JSON.stringify(wrapBaseP)}`,
    ).toBeGreaterThanOrEqual(44);
    expect(
      wrapMidP.height,
      `wrapped middle paragraph height >= 2 lines: ${JSON.stringify(wrapMidP)}`,
    ).toBeGreaterThanOrEqual(44);

    const wrapBaseRelY = wrapBaseBox.y - wrapBaseP.y;
    const wrapMidRelY = wrapMidBox.y - wrapMidP.y;
    const wrapInlineRelY = wrapInlineBox.y - wrapInlineP.y;

    expect(
      wrapMidRelY,
      `wrapped middle box sits on line 2+: ${JSON.stringify({ wrapMidP, wrapMidBox })}`,
    ).toBeGreaterThanOrEqual(22);
    expect(
      wrapMidRelY,
      `wrapped middle box sits lower than baseline box: ${JSON.stringify({ wrapBaseRelY, wrapMidRelY })}`,
    ).toBeGreaterThan(wrapBaseRelY + 1.5);
    expect(
      wrapInlineRelY,
      `wrapped inline style verticalAlign: middle sits lower than baseline box: ${JSON.stringify({ wrapBaseRelY, wrapInlineRelY })}`,
    ).toBeGreaterThan(wrapBaseRelY + 1.5);
    expect(
      Math.abs(wrapInlineRelY - wrapMidRelY),
      `wrapped inline style matches CSS class vertical-align: middle: ${JSON.stringify({ wrapInlineRelY, wrapMidRelY })}`,
    ).toBeLessThanOrEqual(1.5);

    // 2. Single-line paragraph with <svg>-containing inline-block and inline-flex boxes:
    //    `vertical-align: middle` sits distinctly lower than `vertical-align: baseline` and
    //    vertically centered within the 24px line box.
    const singleP = await box(screen, 'va-svg-single-p', unit);
    const svgBase = await box(screen, 'va-svg-base-box', unit);
    const svgMid = await box(screen, 'va-svg-mid-box', unit);
    const ifxBase = await box(screen, 'va-ifx-base-box', unit);
    const ifxMid = await box(screen, 'va-ifx-mid-box', unit);

    expect(
      svgMid.y,
      `inline-block <svg> box middle sits lower than baseline: ${JSON.stringify({ singleP, svgBase, svgMid })}`,
    ).toBeGreaterThan(svgBase.y + 1.5);
    expect(
      ifxMid.y,
      `inline-flex <svg> box middle sits lower than baseline: ${JSON.stringify({ singleP, ifxBase, ifxMid })}`,
    ).toBeGreaterThan(ifxBase.y + 1.5);

    // Midpoint of the 16px middle-aligned boxes sits near the vertical center of the 24px line
    // (baseline - x-height/2 ~= 12..14px from line top).
    const svgMidCenter = svgMid.y + svgMid.height / 2 - singleP.y;
    const ifxMidCenter = ifxMid.y + ifxMid.height / 2 - singleP.y;
    expect(
      Math.abs(svgMidCenter - singleP.height / 2),
      `inline-block <svg> middle center near line center: ${JSON.stringify({ svgMidCenter, singleP })}`,
    ).toBeLessThanOrEqual(3);
    expect(
      Math.abs(ifxMidCenter - singleP.height / 2),
      `inline-flex <svg> middle center near line center: ${JSON.stringify({ ifxMidCenter, singleP })}`,
    ).toBeLessThanOrEqual(3);

    await app.screenshot('vertical-align-middle');
  },
);
