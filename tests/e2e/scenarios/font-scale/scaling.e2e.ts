import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb } from '../../support/platform.ts';

// tests/font-scale/react: a baked first screen with rem-sized boxes, RN numeric fontSize/lineHeight
// (encoded as UNIT_REM in frame.baked), CSS rem text, and fixed px controls, plus a post-hydration
// readout of Dimensions.get('window').fontScale, PixelRatio.getFontScale(), and useWindowDimensions().

type Box = { width: number; height: number };

const ID = 'font-scale-react' as const;
const tags = scenarioTags(ID);

/** Layout units per CSS px, measured from the fixed 100×20 px reference bar. */
async function cssUnit(screen: Screen): Promise<number> {
  return (await screen.getByTestId('px-ref').boundingBox()).width / 100;
}

async function boxCss(screen: Screen, testId: string, unit: number): Promise<Box> {
  const b = await screen.getByTestId(testId).boundingBox();
  return { width: b.width / unit, height: b.height / unit };
}

async function openAtScale(fixtures: Fixtures, fontScale: number) {
  const web = isWeb(fixtures.platform);
  await openScenario(fixtures, ID, web ? undefined : { fontScale });
  await expect(fixtures.screen.getByTestId('px-ref')).toBeVisible();
  if (web && fontScale !== 1) {
    // Wait for initial mount/hydration before changing the browser root font size.
    await expect(fixtures.screen.getByTestId('font-scale-readings')).toContainText('dims=');
    // Mirror the native engine's initial root font size (16px * fontScale), as parity5 does.
    await fixtures.browser!.evaluate((scale: number) => {
      let style = document.getElementById('bake-e2e-font-scale');
      if (!style) {
        style = document.createElement('style');
        style.id = 'bake-e2e-font-scale';
        document.head.appendChild(style);
      }
      style.textContent = `:where(html) { font-size: ${16 * scale}px; }`;
      window.dispatchEvent(new Event('resize'));
    }, fontScale);
  }
  await expect(fixtures.screen.getByText(`dims=${fontScale} pr=${fontScale} hook=${fontScale}`)).toBeVisible();
}

test(
  'rem layout, RN numeric fontSize/lineHeight, and JS fontScale APIs follow the system text size while fixed px stays fixed',
  { tags },
  async ({ app, browser, device, platform, screen }: Fixtures) => {
    const fixtures: Fixtures = { app, browser, device, platform, screen };

    // 1. Default 1.0x scale
    await openAtScale(fixtures, 1);
    const unit1 = await cssUnit(screen);
    const remBox1 = await boxCss(screen, 'rem-box', unit1);
    const rnText1 = await boxCss(screen, 'rn-rem-text', unit1);
    const cssText1 = await boxCss(screen, 'css-rem-text', unit1);
    const fixedText1 = await boxCss(screen, 'fixed-px-text', unit1);

    expect(remBox1.width).toBeCloseTo(160, 0);
    expect(remBox1.height).toBeCloseTo(32, 0);
    expect(rnText1.height).toBeGreaterThanOrEqual(22);
    expect(rnText1.height).toBeLessThanOrEqual(27);
    expect(cssText1.height).toBeGreaterThanOrEqual(22);
    expect(cssText1.height).toBeLessThanOrEqual(27);
    expect(fixedText1.height).toBeGreaterThanOrEqual(22);
    expect(fixedText1.height).toBeLessThanOrEqual(27);

    // 2. Large text 1.5x scale
    await openAtScale(fixtures, 1.5);
    const unit15 = await cssUnit(screen);
    const pxRef15 = await boxCss(screen, 'px-ref', unit15);
    const remBox15 = await boxCss(screen, 'rem-box', unit15);
    const rnText15 = await boxCss(screen, 'rn-rem-text', unit15);
    const cssText15 = await boxCss(screen, 'css-rem-text', unit15);
    const fixedText15 = await boxCss(screen, 'fixed-px-text', unit15);

    expect(pxRef15.height).toBeCloseTo(20, 0);
    expect(remBox15.width).toBeCloseTo(240, 0);
    expect(remBox15.height).toBeCloseTo(48, 0);
    expect(rnText15.height / rnText1.height).toBeGreaterThan(1.35);
    expect(rnText15.height / rnText1.height).toBeLessThan(1.65);
    expect(cssText15.height / cssText1.height).toBeGreaterThan(1.35);
    expect(cssText15.height / cssText1.height).toBeLessThan(1.65);
    // Explicit px text does not grow when system text size changes.
    expect(Math.abs(fixedText15.height - fixedText1.height)).toBeLessThanOrEqual(2);
  },
);
