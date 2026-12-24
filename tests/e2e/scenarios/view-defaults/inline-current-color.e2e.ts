import { readFileSync } from 'node:fs';
import { expect, type Screen, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';
import { VIEWPORT } from '../../support/viewport.ts';

type Box = { x: number; y: number; width: number; height: number };

const tags = scenarioTags('view-defaults-react');

async function cssUnit(screen: Screen): Promise<number> {
  return (await screen.getByTestId('view-stage').boundingBox()).width / 100;
}

async function box(screen: Screen, testid: string, unit: number): Promise<Box> {
  const b = await screen.getByTestId(testid).boundingBox();
  return { x: b.x / unit, y: b.y / unit, width: b.width / unit, height: b.height / unit };
}

function sampleRgb(png: PNG, x: number, y: number): [number, number, number] {
  const cx = Math.min(png.width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(png.height - 1, Math.max(0, Math.round(y)));
  const i = (cy * png.width + cx) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2]];
}

// Color predicates tolerant of sRGB and Display P3 color profiles across platforms.
const isRose = (r: number, g: number, b: number) => r > 175 && g < 95 && b > 48 && b < 135;
const isEmerald = (r: number, g: number, b: number) => r < 70 && g > 115 && g < 185 && b > 70 && b < 145 && g > b + 15;
const isBlue = (r: number, g: number, b: number) => b > 180 && r < 110 && g > 55 && g < 165;
const isWhite = (r: number, g: number, b: number) => r > 235 && g > 235 && b > 235;

test(
  'inline backgroundColor and borderColor currentColor resolve inherited, own inline, and dynamic text colors',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'CurrentColor');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('currentcolor-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('cc:rose')).toBeVisible();

    const pageBox = await box(screen, 'view-defaults-page', unit);
    const scaleFor = (png: PNG): number =>
      platform === 'web' ? png.width / VIEWPORT.width : platform === 'android' ? unit : png.width / pageBox.width;

    const checkState = async (
      png: PNG,
      expectedTint: (r: number, g: number, b: number) => boolean,
      tintName: string,
    ) => {
      const inheritedBox = await box(screen, 'cc-inherited-bg', unit);
      const ownInlineBox = await box(screen, 'cc-own-inline-bg', unit);
      const borderBox = await box(screen, 'cc-border-box', unit);
      const overrideBox = await box(screen, 'cc-override-bg', unit);

      const pxPerCss = scaleFor(png);
      const centerOf = (b: Box) => sampleRgb(png, (b.x + b.width / 2) * pxPerCss, (b.y + b.height / 2) * pxPerCss);

      const inheritedRgb = centerOf(inheritedBox);
      expect(
        expectedTint(...inheritedRgb),
        `cc-inherited-bg center must paint ${tintName}, got rgb(${inheritedRgb.join(',')})`,
      ).toBe(true);

      const ownRgb = centerOf(ownInlineBox);
      expect(
        isBlue(...ownRgb),
        `cc-own-inline-bg center must paint own inline blue (#2563eb), got rgb(${ownRgb.join(',')})`,
      ).toBe(true);

      const borderEdgeRgb = sampleRgb(
        png,
        (borderBox.x + 4) * pxPerCss,
        (borderBox.y + borderBox.height / 2) * pxPerCss,
      );
      expect(
        expectedTint(...borderEdgeRgb),
        `cc-border-box border must paint ${tintName}, got rgb(${borderEdgeRgb.join(',')})`,
      ).toBe(true);

      const borderCenterRgb = centerOf(borderBox);
      expect(
        isWhite(...borderCenterRgb),
        `cc-border-box interior must stay white, got rgb(${borderCenterRgb.join(',')})`,
      ).toBe(true);

      const overrideRgb = centerOf(overrideBox);
      expect(
        expectedTint(...overrideRgb),
        `cc-override-bg center must override CSS background-color with ${tintName}, got rgb(${overrideRgb.join(',')})`,
      ).toBe(true);
    };

    const rosePng = PNG.sync.read(readFileSync(await app.screenshot('inline-currentcolor-rose')));
    await checkState(rosePng, isRose, 'rose (#e11d48)');

    await screen.getByRole('button', 'Toggle currentColor').tap();
    await expect(screen.getByText('cc:emerald')).toBeVisible();

    // Allow 1-2 GPU presentation frames on mobile before asserting toggled pixels.
    let emeraldPng = PNG.sync.read(readFileSync(await app.screenshot('inline-currentcolor-emerald')));
    for (let attempt = 0; attempt < 5; attempt++) {
      const inheritedBox = await box(screen, 'cc-inherited-bg', unit);
      const pxPerCss = scaleFor(emeraldPng);
      const rgb = sampleRgb(
        emeraldPng,
        (inheritedBox.x + inheritedBox.width / 2) * pxPerCss,
        (inheritedBox.y + inheritedBox.height / 2) * pxPerCss,
      );
      if (isEmerald(...rgb)) break;
      await new Promise((r) => setTimeout(r, 80));
      emeraldPng = PNG.sync.read(readFileSync(await app.screenshot('inline-currentcolor-emerald')));
    }
    await checkState(emeraldPng, isEmerald, 'emerald (#059669)');
  },
);
