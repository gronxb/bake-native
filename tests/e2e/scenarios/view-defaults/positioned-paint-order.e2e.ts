import { readFileSync } from 'node:fs';
import { expect, type Screen, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile, tapsAtPoint } from '../../support/platform.ts';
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

function inspectRegion(
  png: PNG,
  b: Box,
  pxPerCss: number,
  matchOverlay: (r: number, g: number, b: number) => boolean,
  matchUnderlay: (r: number, g: number, b: number) => boolean,
): { total: number; overlay: number; underlay: number } {
  const x0 = Math.max(0, Math.round((b.x + 6) * pxPerCss));
  const y0 = Math.max(0, Math.round((b.y + 6) * pxPerCss));
  const x1 = Math.min(png.width - 1, Math.round((b.x + b.width - 6) * pxPerCss));
  const y1 = Math.min(png.height - 1, Math.round((b.y + b.height - 6) * pxPerCss));
  let total = 0;
  let overlay = 0;
  let underlay = 0;
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const i = (y * png.width + x) * 4;
      const r = png.data[i];
      const g = png.data[i + 1];
      const bl = png.data[i + 2];
      total++;
      if (matchOverlay(r, g, bl)) overlay++;
      if (matchUnderlay(r, g, bl)) underlay++;
    }
  }
  return { total, overlay, underlay };
}

// Color predicates tolerant of sRGB / Display P3 profiles across Web, Windows, macOS, Android, iOS.
const isBlue = (r: number, g: number, b: number) => b > 175 && r < 115 && g > 50 && g < 170;
const isGreen = (r: number, g: number, b: number) => g > 125 && r < 85 && b < 115 && g > r + 55 && g > b + 35;
const isRedOrYellow = (r: number, g: number, b: number) =>
  (r > 165 && g < 110 && b < 110) || (r > 210 && g > 200 && b < 170);

test(
  'z-index:auto fixed and absolute overlays paint and hit-test above following normal-flow text',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'view-defaults-react');
    await expect(screen.getByTestId('view-stage-label')).toBeVisible();
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);

    const openBtn = screen.getByRole('button', 'Positioned order');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    if (mobile && (await openBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
      await atRest(openBtn);
    }
    await openBtn.tap();

    const status = screen.getByTestId('po-status');
    await expect(status).toBeVisible();
    await expect(screen.getByText('po:abs=0,fixed=0,under=0')).toBeVisible();

    const pageBox = await box(screen, 'view-defaults-page', unit);
    const scaleFor = (png: PNG): number =>
      platform === 'web' ? png.width / VIEWPORT.width : platform === 'android' ? unit : png.width / pageBox.width;

    const png = PNG.sync.read(readFileSync(await app.screenshot('positioned-paint-order')));
    const pxPerCss = scaleFor(png);

    // The sample and tap must be inside both boxes. An overlay in empty space cannot prove stacking.
    const checkOverlay = async (id: 'fixed' | 'abs', color: typeof isBlue) => {
      const overlay = screen.getByTestId(`po-${id}-overlay`);
      const front = await box(screen, `po-${id}-overlay`, unit);
      const back = await box(screen, `po-${id}-under`, unit);
      const left = Math.max(front.x, back.x);
      const top = Math.max(front.y, back.y);
      const width = Math.min(front.x + front.width, back.x + back.width) - left;
      const height = Math.min(front.y + front.height, back.y + back.height) - top;
      expect(width, `${id} overlap width`).toBeGreaterThan(200);
      expect(height, `${id} overlap height`).toBeGreaterThan(40);
      const stats = inspectRegion(png, { x: left, y: top, width, height }, pxPerCss, color, isRedOrYellow);
      expect(stats.total, `${id} overlap pixels`).toBeGreaterThan(20);
      expect(stats.overlay / stats.total, `${id} solid interior`).toBeGreaterThan(0.95);
      expect(stats.underlay, `${id} exposed text or background`).toBe(0);

      // Tap the center of a 24px text line, even when the flow and viewport origins differ.
      if (tapsAtPoint(platform)) {
        const lineCenter = back.y + (id === 'fixed' ? 36 : 12);
        expect(lineCenter).toBeGreaterThan(top);
        expect(lineCenter).toBeLessThan(top + height);
        await screen.tapAt({ x: (left + width / 4) * unit, y: lineCenter * unit });
      } else {
        await overlay.tap();
      }
    };
    await checkOverlay('fixed', isGreen);
    await expect(screen.getByText('po:abs=0,fixed=1,under=0')).toBeVisible();
    await checkOverlay('abs', isBlue);
    await expect(screen.getByText('po:abs=1,fixed=1,under=0')).toBeVisible();
  },
);
