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
  'inline siblings flow horizontally beside block siblings and in overflow: auto without centering inline-flex buttons',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Inline mixed');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('imo-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('imo:left')).toBeVisible();

    // 1. Mixed block + inline container: consecutive inline siblings share one horizontal row
    //    between the top and bottom block siblings, aligned to the left side.
    const mixedBox = await box(screen, 'imo-mixed-box', unit);
    const mixedTop = await box(screen, 'imo-mixed-top', unit);
    const mixedSpan1 = await box(screen, 'imo-mixed-span1', unit);
    const mixedSpan2 = await box(screen, 'imo-mixed-span2', unit);
    const mixedBtn = await box(screen, 'imo-mixed-btn', unit);
    const mixedBottom = await box(screen, 'imo-mixed-bottom', unit);

    expect(
      Math.abs(mixedSpan1.x - (mixedBox.x + 8)),
      `mixed span1 left edge: ${JSON.stringify({ mixedBox, mixedSpan1 })}`,
    ).toBeLessThanOrEqual(3);
    expect(mixedSpan2.x, `mixed span2 right of span1: ${JSON.stringify({ mixedSpan1, mixedSpan2 })}`).toBeGreaterThan(
      mixedSpan1.x,
    );
    expect(mixedBtn.x, `mixed button right of span2: ${JSON.stringify({ mixedSpan2, mixedBtn })}`).toBeGreaterThan(
      mixedSpan2.x,
    );
    expect(
      Math.abs(mixedSpan1.y - mixedSpan2.y),
      `mixed span1/span2 same row: ${JSON.stringify({ mixedSpan1, mixedSpan2 })}`,
    ).toBeLessThan(4);
    expect(
      Math.abs(mixedBtn.y - mixedSpan1.y),
      `mixed button/span1 same row: ${JSON.stringify({ mixedSpan1, mixedBtn })}`,
    ).toBeLessThan(6);
    expect(mixedSpan1.y, 'inline run sits below top block').toBeGreaterThanOrEqual(mixedTop.y + mixedTop.height - 2);
    expect(mixedBottom.y, 'bottom block sits below inline run').toBeGreaterThanOrEqual(
      mixedBtn.y + mixedBtn.height - 2,
    );

    // 2. overflow: auto block container: consecutive inline siblings share one horizontal row.
    const ovBox = await box(screen, 'imo-overflow-box', unit);
    const ovSpan1 = await box(screen, 'imo-ov-span1', unit);
    const ovSpan2 = await box(screen, 'imo-ov-span2', unit);
    const ovBtn = await box(screen, 'imo-ov-btn', unit);

    expect(
      Math.abs(ovSpan1.x - (ovBox.x + 8)),
      `overflow span1 left edge: ${JSON.stringify({ ovBox, ovSpan1 })}`,
    ).toBeLessThanOrEqual(3);
    expect(ovSpan2.x, `overflow span2 right of span1: ${JSON.stringify({ ovSpan1, ovSpan2 })}`).toBeGreaterThan(
      ovSpan1.x,
    );
    expect(ovBtn.x, `overflow button right of span2: ${JSON.stringify({ ovSpan2, ovBtn })}`).toBeGreaterThan(ovSpan2.x);
    expect(
      Math.abs(ovSpan1.y - ovSpan2.y),
      `overflow span1/span2 same row: ${JSON.stringify({ ovSpan1, ovSpan2 })}`,
    ).toBeLessThan(4);
    expect(
      Math.abs(ovBtn.y - ovSpan1.y),
      `overflow button/span1 same row: ${JSON.stringify({ ovSpan1, ovBtn })}`,
    ).toBeLessThan(6);

    // 3. Solo inline-flex button after block sibling aligns LEFT (NOT centered by UA text-align: center).
    const soloBox = await box(screen, 'imo-solo-box', unit);
    const soloBtn = await box(screen, 'imo-solo-btn', unit);
    expect(
      Math.abs(soloBtn.x - (soloBox.x + 8)),
      `solo inline-flex button left-aligned: ${JSON.stringify({ soloBox, soloBtn })}`,
    ).toBeLessThanOrEqual(3);

    await app.screenshot('inline-mixed-overflow-left');

    // 4. Toggling parent text-align: center moves the inline-flex button to the horizontal center.
    await screen.getByRole('button', 'Toggle align').tap();
    await expect(screen.getByText('imo:center')).toBeVisible();
    const soloBoxCentered = await box(screen, 'imo-solo-box', unit);
    const soloBtnCentered = await box(screen, 'imo-solo-btn', unit);
    const expectedCenterX = soloBoxCentered.x + 8 + (soloBoxCentered.width - 16 - soloBtnCentered.width) / 2;
    expect(
      Math.abs(soloBtnCentered.x - expectedCenterX),
      `centered solo inline-flex button: expected ~${expectedCenterX}, got ${soloBtnCentered.x}`,
    ).toBeLessThanOrEqual(4);

    await app.screenshot('inline-mixed-overflow-center');
  },
);
