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

function expectApprox(actual: number, expected: number, label: string, tolerance = 1.5) {
  expect(
    Math.abs(actual - expected),
    `${label}: expected ${expected} (±${tolerance}), got ${actual}`,
  ).toBeLessThanOrEqual(tolerance);
}

test(
  'inline CSS logical properties apply in LTR and RTL and update dynamically',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Logical props');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('lp-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('lp:wide')).toBeVisible();

    // 1. Two-value `paddingInline: '8px 24px'` + `marginBlock: 12` in LTR and RTL
    const ltrGroup = await box(screen, 'lp-ltr-group', unit);
    const ltrPadBox = await box(screen, 'lp-ltr-pad-box', unit);
    const ltrPadChild = await box(screen, 'lp-ltr-pad-child', unit);
    const ltrStartBox = await box(screen, 'lp-ltr-start-box', unit);
    const ltrStartChild = await box(screen, 'lp-ltr-start-child', unit);

    const rtlGroup = await box(screen, 'lp-rtl-group', unit);
    const rtlPadBox = await box(screen, 'lp-rtl-pad-box', unit);
    const rtlPadChild = await box(screen, 'lp-rtl-pad-child', unit);
    const rtlStartBox = await box(screen, 'lp-rtl-start-box', unit);
    const rtlStartChild = await box(screen, 'lp-rtl-start-child', unit);

    // marginBlock: 12 adds 12px top and 12px bottom margin around pad-box
    expectApprox(ltrPadBox.y - ltrGroup.y, 12, 'LTR marginBlock start');
    expectApprox(ltrStartBox.y - (ltrPadBox.y + ltrPadBox.height), 12, 'LTR marginBlock end');
    expectApprox(rtlPadBox.y - rtlGroup.y, 12, 'RTL marginBlock start');
    expectApprox(rtlStartBox.y - (rtlPadBox.y + rtlPadBox.height), 12, 'RTL marginBlock end');

    // LTR paddingInline: '8px 24px' -> left=8, right=24, width=168
    expectApprox(ltrPadChild.x - ltrPadBox.x, 8, 'LTR paddingInline start (left)');
    expectApprox(
      ltrPadBox.x + ltrPadBox.width - (ltrPadChild.x + ltrPadChild.width),
      24,
      'LTR paddingInline end (right)',
    );
    expectApprox(ltrPadChild.width, 168, 'LTR paddingInline child width');

    // RTL paddingInline: '8px 24px' -> right=8, left=24, width=168
    expectApprox(rtlPadChild.x - rtlPadBox.x, 24, 'RTL paddingInline end (left)');
    expectApprox(
      rtlPadBox.x + rtlPadBox.width - (rtlPadChild.x + rtlPadChild.width),
      8,
      'RTL paddingInline start (right)',
    );
    expectApprox(rtlPadChild.width, 168, 'RTL paddingInline child width');

    // LTR paddingInlineStart: 28 overrides stylesheet `.lp-phys-left { padding-left: 4px }`
    expectApprox(ltrStartChild.x - ltrStartBox.x, 28, 'LTR paddingInlineStart (left)');
    expectApprox(
      ltrStartBox.x + ltrStartBox.width - (ltrStartChild.x + ltrStartChild.width),
      0,
      'LTR paddingInlineStart right',
    );

    // RTL paddingInlineStart: 28 sets right=28 while keeping `.lp-phys-left { padding-left: 4px }`
    expectApprox(rtlStartChild.x - rtlStartBox.x, 4, 'RTL physical padding-left preserved');
    expectApprox(
      rtlStartBox.x + rtlStartBox.width - (rtlStartChild.x + rtlStartChild.width),
      28,
      'RTL paddingInlineStart (right)',
    );

    // 2. `insetInlineStart: 16`, `insetBlockStart: 10`, `inlineSize: 32`, `blockSize: 24`
    const ltrStage = await box(screen, 'lp-ltr-stage', unit);
    const ltrPin = await box(screen, 'lp-ltr-pin', unit);
    const rtlStage = await box(screen, 'lp-rtl-stage', unit);
    const rtlPin = await box(screen, 'lp-rtl-pin', unit);

    expectApprox(ltrPin.x - ltrStage.x, 16, 'LTR insetInlineStart (left)');
    expectApprox(ltrPin.y - ltrStage.y, 10, 'LTR insetBlockStart (top)');
    expectApprox(ltrPin.width, 32, 'LTR inlineSize');
    expectApprox(ltrPin.height, 24, 'LTR blockSize');

    expectApprox(rtlStage.x + rtlStage.width - (rtlPin.x + rtlPin.width), 16, 'RTL insetInlineStart (right)');
    expectApprox(rtlPin.y - rtlStage.y, 10, 'RTL insetBlockStart (top)');
    expectApprox(rtlPin.width, 32, 'RTL inlineSize');
    expectApprox(rtlPin.height, 24, 'RTL blockSize');

    await app.screenshot('inline-logical-props-wide');

    // 3. Dynamic update: toggle `paddingInlineStart` (28 -> 10) and `insetInlineStart` (16 -> 44)
    const toggleBtn = screen.getByRole('button', 'Toggle logical');
    await scrollPageUntilVisible(screen, mobile, toggleBtn);
    await toggleBtn.tap();
    await expect(screen.getByText('lp:narrow')).toBeVisible();

    const ltrStartBox2 = await box(screen, 'lp-ltr-start-box', unit);
    const ltrStartChild2 = await box(screen, 'lp-ltr-start-child', unit);
    const rtlStartBox2 = await box(screen, 'lp-rtl-start-box', unit);
    const rtlStartChild2 = await box(screen, 'lp-rtl-start-child', unit);
    const ltrStage2 = await box(screen, 'lp-ltr-stage', unit);
    const ltrPin2 = await box(screen, 'lp-ltr-pin', unit);
    const rtlStage2 = await box(screen, 'lp-rtl-stage', unit);
    const rtlPin2 = await box(screen, 'lp-rtl-pin', unit);

    expectApprox(ltrStartChild2.x - ltrStartBox2.x, 10, 'LTR updated paddingInlineStart');
    expectApprox(
      rtlStartBox2.x + rtlStartBox2.width - (rtlStartChild2.x + rtlStartChild2.width),
      10,
      'RTL updated paddingInlineStart',
    );
    expectApprox(ltrPin2.x - ltrStage2.x, 44, 'LTR updated insetInlineStart');
    expectApprox(rtlStage2.x + rtlStage2.width - (rtlPin2.x + rtlPin2.width), 44, 'RTL updated insetInlineStart');

    await app.screenshot('inline-logical-props-narrow');
  },
);
