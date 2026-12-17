import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// Verifies that the build-time frame.baked snapshot scales with fontScale BEFORE Hermes boots:
// holdHydration keeps Hermes off ("baked-first-frame" remains on screen), yet rem-sized boxes and
// RN numeric fontSize/lineHeight (encoded as UNIT_REM) lay out at 1.5x while fixed px stays 1x.

const ID = 'font-scale-react' as const;
const tags = scenarioTags(ID);

test(
  'frame.baked scales rem boxes and RN text at 1.5x before Hermes boots',
  {
    ...only(['ios', 'android'], 'holdHydration holds Hermes off on mobile hosts'),
    tags,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, ID, { holdHydration: true, fontScale: 1.5 });
    await expect(screen.getByText('baked-first-frame', { exact: true })).toBeVisible();

    const pxRef = await screen.getByTestId('px-ref').boundingBox();
    const unit = pxRef.width / 100;
    const remBox = await screen.getByTestId('rem-box').boundingBox();
    const rnText = await screen.getByTestId('rn-rem-text').boundingBox();
    const cssText = await screen.getByTestId('css-rem-text').boundingBox();
    const fixedText = await screen.getByTestId('fixed-px-text').boundingBox();

    expect(remBox.width / unit).toBeCloseTo(240, 0);
    expect(remBox.height / unit).toBeCloseTo(48, 0);
    expect(rnText.height / unit).toBeGreaterThanOrEqual(33);
    expect(rnText.height / unit).toBeLessThanOrEqual(39);
    expect(cssText.height / unit).toBeGreaterThanOrEqual(33);
    expect(cssText.height / unit).toBeLessThanOrEqual(39);
    expect(fixedText.height / unit).toBeGreaterThanOrEqual(22);
    expect(fixedText.height / unit).toBeLessThanOrEqual(27);
  },
);
