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

// Color predicates tolerant of sRGB / Display P3 profiles across Web, Windows, macOS, Android, iOS.
const isSlate = (r: number, g: number, b: number) => r > 220 && g > 225 && b > 230 && Math.abs(r - g) < 15 && b >= r;
const isRed = (r: number, g: number, b: number) => r > 180 && g < 115 && b < 115;
const isBlue = (r: number, g: number, b: number) => b > 175 && r < 115 && g > 50 && g < 170;
const isEmerald = (r: number, g: number, b: number) => g > 125 && r < 85 && b < 115 && g > r + 55 && g > b + 35;

test(
  'gradient background-size, background-position, and background-repeat paint only the sized tile over background-color',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Gradient size');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('grad-size-status');
    await scrollPageUntilVisible(screen, mobile, status);
    await expect(screen.getByText('grad:top')).toBeVisible();

    const pageBox = await box(screen, 'view-defaults-page', unit);
    const scaleFor = (png: PNG): number =>
      platform === 'web' ? png.width / VIEWPORT.width : platform === 'android' ? unit : png.width / pageBox.width;

    const initialPng = PNG.sync.read(readFileSync(await app.screenshot('gradient-bg-size-initial')));
    const pxPerCss = scaleFor(initialPng);
    const sample = (png: PNG, b: Box, dx: number, dy: number) =>
      sampleRgb(png, (b.x + dx) * pxPerCss, (b.y + dy) * pxPerCss);

    // 1. Top 4px strip (background-size: 100% 4px; background-position: top; background-repeat: no-repeat).
    const topBox = await box(screen, 'grad-size-top', unit);
    const topLeft = sample(initialPng, topBox, 6, 2);
    const topRight = sample(initialPng, topBox, topBox.width - 6, 2);
    const topMid = sample(initialPng, topBox, topBox.width / 2, topBox.height / 2);
    const topLower = sample(initialPng, topBox, topBox.width / 2, topBox.height - 4);
    expect(isRed(...topLeft), `grad-size-top top-left (6,2) must be red, got rgb(${topLeft.join(',')})`).toBe(true);
    expect(isBlue(...topRight), `grad-size-top top-right must be blue, got rgb(${topRight.join(',')})`).toBe(true);
    expect(
      isSlate(...topMid),
      `grad-size-top center must reveal slate bg (#f1f5f9), got rgb(${topMid.join(',')})`,
    ).toBe(true);
    expect(
      isSlate(...topLower),
      `grad-size-top bottom must reveal slate bg (#f1f5f9), got rgb(${topLower.join(',')})`,
    ).toBe(true);

    // 2. Bottom 4px strip (background-size: 100% 4px; background-position: bottom; background-repeat: no-repeat; border-radius: 6px).
    const botBox = await box(screen, 'grad-size-bottom', unit);
    const botUpper = sample(initialPng, botBox, botBox.width / 2, 6);
    const botMid = sample(initialPng, botBox, botBox.width / 2, botBox.height / 2);
    const botLeft = sample(initialPng, botBox, 10, botBox.height - 2);
    const botRight = sample(initialPng, botBox, botBox.width - 10, botBox.height - 2);
    expect(isSlate(...botUpper), `grad-size-bottom top must reveal slate bg, got rgb(${botUpper.join(',')})`).toBe(
      true,
    );
    expect(isSlate(...botMid), `grad-size-bottom center must reveal slate bg, got rgb(${botMid.join(',')})`).toBe(true);
    expect(isRed(...botLeft), `grad-size-bottom bottom-left must be red, got rgb(${botLeft.join(',')})`).toBe(true);
    expect(isBlue(...botRight), `grad-size-bottom bottom-right must be blue, got rgb(${botRight.join(',')})`).toBe(
      true,
    );

    // 3. Inline-style centered 26x16 no-repeat emerald gradient tile over #f1f5f9.
    const tileBox = await box(screen, 'grad-size-center-tile', unit);
    const tileCenter = sample(initialPng, tileBox, tileBox.width / 2, tileBox.height / 2);
    const tileLeft = sample(initialPng, tileBox, 10, tileBox.height / 2);
    const tileRight = sample(initialPng, tileBox, tileBox.width - 10, tileBox.height / 2);
    const tileTop = sample(initialPng, tileBox, tileBox.width / 2, 5);
    const tileBot = sample(initialPng, tileBox, tileBox.width / 2, tileBox.height - 5);
    expect(isEmerald(...tileCenter), `center tile must be emerald, got rgb(${tileCenter.join(',')})`).toBe(true);
    expect(isSlate(...tileLeft), `left of centered tile must be slate, got rgb(${tileLeft.join(',')})`).toBe(true);
    expect(isSlate(...tileRight), `right of centered tile must be slate, got rgb(${tileRight.join(',')})`).toBe(true);
    expect(isSlate(...tileTop), `above centered tile must be slate, got rgb(${tileTop.join(',')})`).toBe(true);
    expect(isSlate(...tileBot), `below centered tile must be slate, got rgb(${tileBot.join(',')})`).toBe(true);

    // 4. Dynamic background-position toggle (top -> bottom) invalidates cached gradient surface.
    const dynBoxBefore = await box(screen, 'grad-size-dynamic', unit);
    const dynTopBefore = sample(initialPng, dynBoxBefore, 10, 2);
    const dynBotBefore = sample(initialPng, dynBoxBefore, 10, dynBoxBefore.height - 2);
    expect(isRed(...dynTopBefore), `dynamic box starts with top red strip, got rgb(${dynTopBefore.join(',')})`).toBe(
      true,
    );
    expect(isSlate(...dynBotBefore), `dynamic box starts with slate bottom, got rgb(${dynBotBefore.join(',')})`).toBe(
      true,
    );

    await screen.getByRole('button', 'Toggle grad pos').tap();
    await expect(screen.getByText('grad:bottom')).toBeVisible();

    let toggledPng = PNG.sync.read(readFileSync(await app.screenshot('gradient-bg-size-toggled')));
    for (let attempt = 0; attempt < 5; attempt++) {
      const dynBox = await box(screen, 'grad-size-dynamic', unit);
      const rgb = sampleRgb(
        toggledPng,
        (dynBox.x + 10) * scaleFor(toggledPng),
        (dynBox.y + dynBox.height - 2) * scaleFor(toggledPng),
      );
      if (isRed(...rgb)) break;
      await new Promise((r) => setTimeout(r, 80));
      toggledPng = PNG.sync.read(readFileSync(await app.screenshot('gradient-bg-size-toggled')));
    }
    const dynBoxAfter = await box(screen, 'grad-size-dynamic', unit);
    const pxAfter = scaleFor(toggledPng);
    const dynTopAfter = sampleRgb(toggledPng, (dynBoxAfter.x + 10) * pxAfter, (dynBoxAfter.y + 2) * pxAfter);
    const dynBotAfter = sampleRgb(
      toggledPng,
      (dynBoxAfter.x + 10) * pxAfter,
      (dynBoxAfter.y + dynBoxAfter.height - 2) * pxAfter,
    );
    expect(isSlate(...dynTopAfter), `after toggle top must be slate, got rgb(${dynTopAfter.join(',')})`).toBe(true);
    expect(isRed(...dynBotAfter), `after toggle bottom must be red, got rgb(${dynBotAfter.join(',')})`).toBe(true);
  },
);
